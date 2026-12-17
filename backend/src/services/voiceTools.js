const { prisma } = require('../config/db');
const { normalizePhone } = require('../controllers/whatsappInbox.controller');
const { sendSessionMessage } = require('./whatsappService');
const { quoteAllServices } = require('../controllers/quote.controller');
const { sendEmail } = require('./emailService');

// The whitelisted set of functions the voice agent's LLM is allowed to call
// — see schema.prisma's SupportCall comment and the plan this was built
// from. Nothing outside this file is ever exposed to the model; there is
// deliberately no "escape hatch" tool for arbitrary DB/API access, and no
// refund/cancellation/payment tool in any phase — those always go through
// escalateToStaff.

/**
 * Candidate recent orders for a caller-ID phone match — same last-10-digit
 * matching convention as whatsappInbox.controller.js's matchOrder, except
 * this returns several candidates (not just the most recent) since the
 * agent needs to ask the caller to confirm which one if there's more than
 * one recent order on that number.
 */
async function lookupOrdersByPhone(phone) {
  const normalized = normalizePhone(phone);
  const last10 = normalized.slice(-10);
  if (!last10) return { orders: [] };
  const orders = await prisma.order.findMany({
    where: {
      OR: [
        { senderAddress: { phone: { contains: last10 } } },
        { receiverAddress: { phone: { contains: last10 } } },
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: 5,
    select: {
      id: true,
      orderNumber: true,
      trackingNumber: true,
      status: true,
      senderAddress: { select: { contactName: true, postcode: true } },
      receiverAddress: { select: { contactName: true, city: true } },
    },
  });
  return {
    orders: orders.map((o) => ({
      orderId: o.id,
      orderNumber: o.orderNumber,
      trackingNumber: o.trackingNumber,
      status: o.status,
      senderName: o.senderAddress?.contactName,
      receiverCity: o.receiverAddress?.city,
    })),
  };
}

/**
 * Confirms a caller-claimed order actually matches, for the no-caller-ID-
 * match path (calling from a different phone than what's on file) — name
 * is matched case-insensitively against either address's contact name,
 * postcode against the sender's (pickup) postcode, since that's what the
 * caller — whoever booked the shipment — would actually know.
 */
async function verifyOrder(orderId, { name, postcode }) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      orderNumber: true,
      trackingNumber: true,
      status: true,
      senderAddress: { select: { contactName: true, postcode: true } },
      receiverAddress: { select: { contactName: true } },
    },
  });
  if (!order) return { verified: false, reason: 'No such order' };

  const nameLower = String(name || '').trim().toLowerCase();
  const nameMatches =
    nameLower &&
    (order.senderAddress?.contactName?.toLowerCase().includes(nameLower) ||
      order.receiverAddress?.contactName?.toLowerCase().includes(nameLower));
  const postcodeMatches =
    postcode && order.senderAddress?.postcode && String(postcode).trim() === order.senderAddress.postcode;

  if (!nameMatches || !postcodeMatches) {
    return { verified: false, reason: 'Name or postcode did not match our records' };
  }
  return {
    verified: true,
    order: { orderId: order.id, orderNumber: order.orderNumber, trackingNumber: order.trackingNumber, status: order.status },
  };
}

/**
 * Status + tracking history for a verified order — same shape as the
 * public GET /api/track/:trackingNumber endpoint (tracking.routes.js),
 * since that's already exactly what a customer is allowed to see about
 * their own shipment.
 */
async function getOrderStatus(orderId) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      service: true,
      receiverAddress: { select: { city: true, state: true, countryCode: true } },
      trackingEvents: { orderBy: { occurredAt: 'asc' } },
    },
  });
  if (!order) return { error: 'No such order' };
  return {
    trackingNumber: order.trackingNumber,
    orderNumber: order.orderNumber,
    status: order.status,
    service: order.service?.name,
    destination: order.receiverAddress,
    events: order.trackingEvents.map((e) => ({ status: e.status, note: e.note, occurredAt: e.occurredAt })),
    carrierName: order.carrierName,
    carrierTrackingNumber: order.carrierTrackingNumber,
  };
}

// Admin's own WhatsApp number — same env var orderNotifications.js already
// uses for the "new order placed" alert. Best-effort only: a freeform
// WhatsApp session message can only be sent within 24h of the admin's own
// last inbound message to this number (see getSessionState in
// whatsappConversation.controller.js) — same limitation staff already live
// with when replying in the WhatsApp inbox. The admin Calls tab (sorted
// escalated-first) is the reliable notification path; this is a bonus.
const ADMIN_WHATSAPP_NUMBER = process.env.ADMIN_WHATSAPP_NUMBER;

/**
 * Ends the agent's involvement in a call it can't (or shouldn't) resolve
 * itself. Does NOT write the SupportCall row directly — voiceAgent.js
 * persists the full transcript once at call-end and marks it ESCALATED
 * using the reason/summary returned here, so there's one record per call
 * instead of a partial one written mid-conversation.
 */
async function escalateToStaff({ orderId, reason, summary }) {
  if (ADMIN_WHATSAPP_NUMBER) {
    try {
      await sendSessionMessage({
        to: ADMIN_WHATSAPP_NUMBER,
        body: `Voice agent escalation${orderId ? ` (order ${orderId})` : ''}: ${reason}\n\n${summary || ''}`.trim(),
      });
    } catch (err) {
      console.error('escalateToStaff: WhatsApp alert failed:', err.message);
    }
  }
  return { escalated: true, reason, summary };
}

module.exports = { lookupOrdersByPhone, verifyOrder, getOrderStatus, escalateToStaff };
