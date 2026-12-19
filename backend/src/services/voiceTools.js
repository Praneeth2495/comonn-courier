const { prisma } = require('../config/db');
const { normalizePhone } = require('../controllers/whatsappInbox.controller');
const { sendSessionMessage } = require('./whatsappService');
const { quoteAllServices } = require('../controllers/quote.controller');
const { emailLabelsAndInvoiceForOrder } = require('../controllers/label.controller');
const { sendEmail } = require('./emailService');
const { getIstDateParts } = require('../utils/sequenceCounter');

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
 * Resolves whatever the caller/agent actually has in hand to an order —
 * the internal id (when it came from lookup_orders_by_phone's own result),
 * or the order number / tracking number a caller reads aloud over the
 * phone (nobody can read out a UUID). Same OR-match convention the public
 * GET /api/track/:trackingNumber endpoint already uses.
 */
function orderLookupWhere(orderIdOrNumber) {
  const value = String(orderIdOrNumber || '').trim();
  return { OR: [{ id: value }, { orderNumber: value }, { trackingNumber: value }] };
}

/**
 * Confirms a caller-claimed order actually matches, for the no-caller-ID-
 * match path (calling from a different phone than what's on file) — name
 * is matched case-insensitively against either address's contact name.
 * Deliberately name-only, not name+postcode: the order ID itself is already
 * confirmed to exist in a separate step before this is ever called (see
 * voiceAgent.js's system prompt), so order ID + name is the two factors.
 */
async function verifyOrder(orderIdOrNumber, name) {
  const order = await prisma.order.findFirst({
    where: orderLookupWhere(orderIdOrNumber),
    select: {
      id: true,
      orderNumber: true,
      trackingNumber: true,
      status: true,
      senderAddress: { select: { contactName: true } },
      receiverAddress: { select: { contactName: true } },
    },
  });
  if (!order) return { verified: false, reason: 'No such order' };

  const nameLower = String(name || '').trim().toLowerCase();
  const nameMatches =
    nameLower &&
    (order.senderAddress?.contactName?.toLowerCase().includes(nameLower) ||
      order.receiverAddress?.contactName?.toLowerCase().includes(nameLower));

  if (!nameMatches) {
    return { verified: false, reason: 'Name did not match our records' };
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
async function getOrderStatus(orderIdOrNumber) {
  const order = await prisma.order.findFirst({
    where: orderLookupWhere(orderIdOrNumber),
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

// Matches the pickup-date selector's own display format (see
// nextPickupDates() in Payment.jsx) — the two must stay in sync, since
// loadsheet/pickup-tab code (parsePickupDateStr) parses this string back
// into a real date assuming that exact "Weekday, D Month" shape. Formatted
// with an explicit timeZone:'UTC' because `d` here is a pure calendar-math
// vehicle (built from IST y/m/d via Date.UTC), not a real instant — reading
// it back with the server's own local timezone (which may be anything,
// not IST) would silently shift the weekday/date, same class of bug
// dailyOrderSummary.js's todayIstWindow() had before it was fixed.
const PICKUP_DATE_DISPLAY_FORMAT = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
function formatPickupDateDisplay(date) {
  return PICKUP_DATE_DISPLAY_FORMAT.format(date);
}

// Same 7-day window the website's own pickup-date dropdown offers
// (tomorrow through +7 days), anchored to IST regardless of the server
// process's own local timezone — see getIstDateParts's own comment for why
// that can't be assumed to be IST.
function nextPickupDateOptions() {
  const today = getIstDateParts(new Date());
  const istToday = new Date(Date.UTC(today.year, today.month - 1, today.day));
  const out = [];
  for (let i = 1; i <= 7; i++) {
    const d = new Date(istToday);
    d.setUTCDate(d.getUTCDate() + i);
    out.push({ iso: d.toISOString().slice(0, 10), display: formatPickupDateDisplay(d) });
  }
  return out;
}

// Once a parcel is physically collected (pickedUpAt set) or the order is
// otherwise done/cancelled, "pickup date" is no longer a meaningful thing
// to change — same real-world gate label.controller.js's cashPending
// branch uses (a timestamp, not just the status label, since a
// PICKUP_CONFIRMED order can already be picked up — see the loadsheet
// handoff rule in AdminDashboard.jsx).
function canReschedulePickup(order) {
  return !order.pickedUpAt && !['CANCELLED', 'UNFINISHED'].includes(order.status);
}

/**
 * Reschedules a verified order's pickup date to one of the next 7 days —
 * the same window and display format the booking site's own pickup-date
 * dropdown offers, so nothing downstream (loadsheet due-date parsing,
 * admin pickup-tab sorting) needs to treat an agent-set date any
 * differently from one a customer picked themselves on the site. Never
 * touches "In store" pickups (hub-based, meaningless over a phone call)
 * or an order that's already been collected.
 */
async function reschedulePickupDate(orderId, newDateIso) {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return { error: 'No such order' };
  if (!canReschedulePickup(order)) {
    return { error: 'This order has already been picked up (or is cancelled) — the pickup date can no longer be changed.' };
  }
  const options = nextPickupDateOptions();
  const match = options.find((o) => o.iso === newDateIso);
  if (!match) {
    return { error: 'Not a valid pickup date.', validOptions: options.map((o) => ({ date: o.iso, display: o.display })) };
  }

  const previousPickupDate = order.pickupDate;
  await prisma.$transaction([
    prisma.order.update({ where: { id: order.id }, data: { pickupDate: match.display } }),
    prisma.trackingEvent.create({
      data: {
        orderId: order.id,
        status: order.status,
        note: `Pickup date changed via phone support — from "${previousPickupDate || 'unset'}" to "${match.display}"`,
      },
    }),
  ]);
  return { success: true, newPickupDate: match.display };
}

/**
 * Live price for a new, not-yet-booked shipment — same pricing engine and
 * service list (Economy/Express) the public Quote page uses, reused
 * directly rather than reimplemented, so a phone quote and a website quote
 * can never silently drift apart. Dimensions aren't collected over a call
 * (chargeable weight falls back to actual weight, volumetric = 0) — close
 * enough for a verbal estimate; the real quote at booking time still
 * re-prices authoritatively either way.
 */
async function getShippingQuote({ originPostcode, destinationCountryCode, destinationPostcode, weightKg }) {
  const items = [{ itemType: 'Box', actualWeightKg: Number(weightKg), quantity: 1 }];
  const quotes = await quoteAllServices({ destinationCountryCode, destinationPostcode, items, declaredValue: 0, originPostcode });
  if (quotes.length === 0) return { error: 'No service available for that destination/weight.' };
  return {
    quotes: quotes.map((q) => ({
      service: q.service.name,
      transitDays: q.service.transitDays,
      chargeableWeightKg: q.weight.chargeableWeightKg,
      grandTotal: q.pricing.grandTotal,
      currency: q.pricing.currency,
    })),
  };
}

// Same frontend origin every other backend-generated comonn.in link uses
// (see pendingOrderReminder.js) — kept here too rather than importing that
// module, since it pulls in unrelated reminder-scheduling code.
const CLIENT_ORIGIN = (process.env.CLIENT_ORIGIN || 'https://www.comonn.in').split(',')[0].trim();

/**
 * Emails the tracking link for a verified order to whichever address is on
 * file for it — not sent over WhatsApp, deliberately: a freeform WhatsApp
 * message only delivers within an existing 24h session window (see
 * escalateToStaff's own comment below), which an inbound phone caller has
 * usually never opened, so it would silently fail to send most of the
 * time. Email has no such window.
 */
async function sendTrackingLink(orderId) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { trackingNumber: true, orderNumber: true, otpEmail: true, senderAddress: { select: { email: true } } },
  });
  if (!order) return { error: 'No such order' };
  if (!order.trackingNumber) return { error: 'This order does not have a tracking number yet.' };
  const to = order.otpEmail || order.senderAddress?.email;
  if (!to) return { error: 'No email address on file for this order.' };

  await sendEmail({
    to,
    subject: `Track your order ${order.orderNumber}`,
    html: `<p>Here's your tracking link for order <b>${order.orderNumber}</b>:</p><p><a href="${CLIENT_ORIGIN}/track?id=${order.trackingNumber}">${CLIENT_ORIGIN}/track?id=${order.trackingNumber}</a></p>`,
  });
  return { sent: true, to };
}

/**
 * Emails the shipping label(s) and invoice for a verified, already-paid
 * order to its verified email — generating them now (same as a first visit
 * to the Labels page would) if the caller is asking before anyone's
 * actually opened that page yet. See label.controller.js's
 * emailLabelsAndInvoiceForOrder for the payment/pricing gating.
 */
async function sendLabelsAndInvoice(orderId) {
  return emailLabelsAndInvoiceForOrder(orderId);
}

/**
 * New bookings aren't taken over the phone (see voiceAgent.js's menu) —
 * this just emails the booking/quote page link to whatever email address
 * the caller spoke, same CLIENT_ORIGIN every other backend email link uses.
 */
async function sendNewBookingLink(email) {
  await sendEmail({
    to: email,
    subject: 'Your Comonn Courier booking link',
    html: `<p>Thanks for calling! Here's your link to book a new shipment:</p><p><a href="${CLIENT_ORIGIN}/quote">${CLIENT_ORIGIN}/quote</a></p>`,
  });
  return { sent: true, to: email };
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

module.exports = { lookupOrdersByPhone, verifyOrder, getOrderStatus, escalateToStaff, reschedulePickupDate, getShippingQuote, sendTrackingLink, sendNewBookingLink, sendLabelsAndInvoice };
