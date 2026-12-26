const crypto = require('crypto');
const XLSX = require('xlsx');
const { prisma } = require('../config/db');
const { generateQuote, round2, totalPaidForOrder, recomputeOrderTotals, resolveZoneForCountry, resolveAirportForDestination } = require('../services/pricingEngine');
const { generateOrderNumber } = require('../utils/orderNumber');
const { generateInvoiceNumber } = require('../utils/invoiceNumber');
const { getWarrantyTiers, getFlatAddons, warrantyLabel } = require('../services/addonCatalog');
const { sendEmail } = require('../services/emailService');
const { sendReceiverBookingNotification, regenerateInvoiceIfExists, generateLabelsForNewPackages } = require('./label.controller');
const { ensureCustomerAccount, issuePasswordSetToken } = require('../services/accountProvisioning');
const { notifyOrderStatusChange } = require('../services/orderNotifications');
const { expandInState, abbreviateInState } = require('../constants/regions');
const { awardReferralRewardIfEligible } = require('../services/referralService');
const { makeCommentHandlers } = require('../utils/commentHandlers');
const { findMissingAddressField } = require('../utils/addressValidation');
const { getCountryName } = require('../utils/countryNames');
const { generateOrdersPdf } = require('../services/orderExportPdf');
const { loadRegionPostcodeMap, branchOfAddress } = require('../services/hubResolution');

// UNFINISHED: a customer created a quote + entered details but hasn't
// completed payment yet — the resting status for every newly-created order.
// PENDING_PAYMENT is now reserved for a narrower, staff-driven case: a
// pickup-booking order ("Not sure, book pickup") that's just been given a
// real price via admin/staff Edit order, ready for actual payment — these
// are tracked in the Pickup orders tab rather than Unconfirmed, since
// they're already a confirmed pickup, just awaiting payment completion.
// Both are "not yet paid" for gating purposes (editable, payable), so
// guards throughout this file and payment.controller.js check against
// this combined list rather than the single literal status.
const PAYABLE_STATUSES = ['UNFINISHED', 'PENDING_PAYMENT'];

/**
 * POST /api/orders
 * Step 2 of the flow ("Add Details"): takes the chosen service + parcel
 * details + sender/receiver addresses, re-prices server-side (never trust
 * a client-supplied price), persists an immutable pricing snapshot, and
 * creates a DRAFT/UNFINISHED order ready for the payment step.
 *
 * Works for both logged-in customers (userId attached) and guest checkout
 * (userId omitted — order still gets created, can be claimed on the
 * receipt/track page later by matching orderNumber + email). ADMIN/STAFF
 * booking on a customer's behalf also goes through here (walk-in/phone
 * orders) and is deliberately treated as guest checkout, not attached to
 * the staff member's own account — see ownerUserId below.
 */
async function createOrder(req, res, next) {
  try {
    const {
      serviceCode,
      sender,   // { contactName, phone, line1, line2, city, state, postcode, countryCode }
      receiver, // same shape
      items,    // [{ itemType, actualWeightKg, lengthCm, widthCm, heightCm, quantity }]
      declaredValue = 0,
      contentsDescription,
      taxRate = 0,
      pricingPending = false, // "Not sure, book pickup": weight unknown, no price, cash at pickup
      referralCode, // whoever referred the customer, if any — see referralService.js
    } = req.body;
    const referralCodeUsed = referralCode?.trim().toUpperCase() || null;

    if (!pricingPending && !serviceCode) {
      return res.status(400).json({ error: 'serviceCode is required' });
    }
    if (!sender || !receiver || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'sender, receiver and at least one item are required' });
    }
    for (const [label, addr] of [['sender', sender], ['receiver', receiver]]) {
      const missingFieldError = findMissingAddressField(addr, label);
      if (missingFieldError) return res.status(400).json({ error: missingFieldError });
    }

    // Only a real customer booking their own shipment should own this
    // order/address. ADMIN/STAFF routinely use this same endpoint to book a
    // walk-in/phone order on a customer's behalf — attaching their own id
    // there would silently steal the order away from the customer's actual
    // account (and, worse, from the OTP-verified email that's supposed to
    // drive guest-account linking below).
    const ownerUserId = req.user?.role === 'CUSTOMER' ? req.user.id : undefined;

    // Everything below that can fail (pricing lookups, rate-card
    // resolution) runs BEFORE any write — so a pricing failure never
    // touches the database at all, not even to consume a sequence number.
    let orderDataWithoutNumbers;
    if (pricingPending) {
      const service = await prisma.service.findUnique({ where: { code: 'PICKUP' } });
      const zone = await resolveZoneForCountry(receiver.countryCode);
      const airportCode = await resolveAirportForDestination(receiver.countryCode, receiver.postcode);
      orderDataWithoutNumbers = {
        userId: ownerUserId,
        serviceId: service.id,
        actualWeightKg: 0,
        volumetricWeightKg: 0,
        chargeableWeightKg: 0,
        declaredValue,
        contentsDescription,
        pricingPending: true,
        items: {
          create: items.map((it) => ({
            itemType: it.itemType || 'Box',
            actualWeightKg: 0,
            lengthCm: 0,
            widthCm: 0,
            heightCm: 0,
            quantity: Number(it.quantity) || 1,
            volumetricWeightKg: 0,
            chargeableWeightKg: 0,
          })),
        },
        zoneCode: zone.code,
        airportCode,
        baseFreight: 0,
        surchargesTotal: 0,
        taxRate: 0,
        taxTotal: 0,
        grandTotal: 0,
        currency: 'INR',
        status: 'UNFINISHED',
        referralCodeUsed,
      };
    } else {
      // Re-price authoritatively on the server.
      const quote = await generateQuote({
        serviceCode,
        destinationCountryCode: receiver.countryCode,
        destinationPostcode: receiver.postcode,
        items,
        declaredValue,
        taxRate,
        originCountryCode: sender.countryCode,
        originPostcode: sender.postcode,
      });
      // generateQuote already looked this service up internally (and
      // returns its id) — no need to query it again here.
      orderDataWithoutNumbers = {
        userId: ownerUserId,
        serviceId: quote.service.id,
        actualWeightKg: quote.weight.actualWeightKg,
        volumetricWeightKg: quote.weight.volumetricWeightKg,
        chargeableWeightKg: quote.weight.chargeableWeightKg,
        declaredValue,
        contentsDescription,
        items: {
          create: quote.items.map((it) => ({
            itemType: it.itemType,
            actualWeightKg: it.actualWeightKg,
            weightUnconfirmed: it.weightUnconfirmed || false,
            lengthCm: it.lengthCm,
            widthCm: it.widthCm,
            heightCm: it.heightCm,
            quantity: it.quantity,
            volumetricWeightKg: it.volumetricWeightKg,
            chargeableWeightKg: it.chargeableWeightKg,
          })),
        },
        zoneCode: quote.zone.code,
        airportCode: quote.airportCode,
        baseFreight: quote.pricing.baseFreight,
        surchargesTotal: quote.pricing.surchargesTotal,
        taxRate: quote.pricing.taxRate,
        taxTotal: quote.pricing.taxTotal,
        grandTotal: quote.pricing.grandTotal,
        currency: quote.pricing.currency,
        pricingBreakdown: quote,
        status: 'UNFINISHED',
        referralCodeUsed,
      };
    }

    // Everything that writes is atomic: sequence numbers, both addresses,
    // and the order itself either all land together or none do. A failure
    // anywhere in here — including a mid-transaction crash — rolls back the
    // sequence increments too, so a failed order never burns an order/
    // invoice number it didn't end up using.
    const order = await prisma.$transaction(async (tx) => {
      const orderNumber = await generateOrderNumber(tx);
      const invoiceNumber = await generateInvoiceNumber(tx);
      const senderAddress = await tx.address.create({ data: { userId: ownerUserId, ...sender } });
      const receiverAddress = await tx.address.create({ data: { userId: ownerUserId, ...receiver } });
      return tx.order.create({
        data: {
          ...orderDataWithoutNumbers,
          orderNumber,
          invoiceNumber,
          senderAddressId: senderAddress.id,
          receiverAddressId: receiverAddress.id,
        },
        include: { service: true, senderAddress: true, receiverAddress: true, items: true },
      });
    });

    res.status(201).json({ order });
  } catch (err) {
    next(err);
  }
}

// Resolves a list of { state, region } assignments (region=null meaning
// "the whole state") into a Prisma OR array of Address filters. Shared by
// the STAFF pickup-scope restriction and the plain originState/originRegion
// request filter, which both narrow on the same senderAddress shape.
async function resolveOriginFilters(assignments) {
  const regionNames = assignments.filter((a) => a.region).map((a) => a.region);
  const regionRows = regionNames.length
    ? await prisma.postcodeSuggestion.findMany({ where: { region: { in: regionNames } }, select: { region: true, postcode: true } })
    : [];
  const postcodesByRegion = {};
  for (const { region, postcode } of regionRows) (postcodesByRegion[region] ||= []).push(postcode);

  // The region branch deliberately omits `state` — postcode already fully
  // identifies the region, and state was (a) redundant and (b) actively
  // broken: StaffRegionAssignment.state may be a raw code ("TG") while
  // Address.state on a real order is the full expanded name ("Telangana"),
  // so ANDing in a state match here silently zeroed out every region-scoped
  // result. The whole-state branch still needs state (nothing else to
  // filter on), so it goes through expandInState to handle either an old
  // raw-code row or an already-expanded one.
  return assignments.map((a) =>
    a.region ? { postcode: { in: postcodesByRegion[a.region] || [] } } : { state: expandInState(a.state) }
  );
}

/**
 * Shared filter-building logic for both the paginated order list and the
 * Accounts summary — both need the exact same role-scoped visibility rules
 * (customers see only their own orders, staff only their assigned zones/regions).
 */
async function buildOrdersWhere(req) {
  const { status, notStatus, zoneCode, hasUser, q, from, to, originState, originRegion, scope, destinationCountryCode, airportCode } = req.query;
  const where = {};
  const andConditions = [];

  if (req.user.role === 'CUSTOMER') where.userId = req.user.id;
  // status may be a single value or a comma-separated list (for admin tab groupings)
  if (status) {
    const statuses = String(status).split(',').filter(Boolean);
    where.status = statuses.length > 1 ? { in: statuses } : statuses[0];
  }
  if (notStatus) {
    where.status = { notIn: String(notStatus).split(',').filter(Boolean) };
  }
  if (zoneCode) where.zoneCode = zoneCode;
  if (hasUser === 'true') where.userId = { not: null };
  if (hasUser === 'false') where.userId = null;

  // Pickup orders are scoped by origin (sender) state/region instead of
  // destination zone — a pickup is about where the parcel is collected
  // from, which has nothing to do with the destination-zone assignment
  // used everywhere else. Only STAFF are restricted; ADMIN sees everything.
  if (req.user.role === 'STAFF' && scope === 'pickup') {
    const assignments = await prisma.staffRegionAssignment.findMany({
      where: { userId: req.user.id },
      select: { state: true, region: true },
    });
    andConditions.push({ senderAddress: { OR: await resolveOriginFilters(assignments) } });
  } else if (req.user.role === 'STAFF' && scope === 'unconfirmed') {
    // Unconfirmed orders (UNFINISHED/CANCELLED) are leads/abandoned
    // bookings that never got far enough to have a meaningful
    // origin/destination assignment to check against — same reasoning as
    // Bookings' 'all' exemption below, just reached via a different query
    // shape (plain status=, not notStatus=) since Unconfirmed is itself a
    // status filter. Exempt from both the pickup-region and zone
    // restrictions so every STAFF member sees every unconfirmed order
    // regardless of their own zone/region assignments.
  } else if (req.user.role === 'STAFF' && !notStatus) {
    // Admin-controlled zone visibility: STAFF only ever see orders in zones
    // they've been individually assigned, regardless of what zoneCode
    // filter is requested (a staff member with no assignments sees none).
    // Bookings (identified by notStatus — see the 'all' mode comment on
    // ORDER_TABS in AdminDashboard.jsx) is deliberately exempt: every
    // booking should show there regardless of origin/destination, so a
    // staff member doesn't need zone/region assignments just to see it.
    const assignments = await prisma.staffZoneAssignment.findMany({
      where: { userId: req.user.id },
      select: { zone: { select: { code: true } } },
    });
    const visibleCodes = assignments.map((a) => a.zone.code);
    where.zoneCode = zoneCode && visibleCodes.includes(zoneCode) ? zoneCode : { in: visibleCodes };
  }
  if (q) {
    where.OR = [
      { orderNumber: { contains: q, mode: 'insensitive' } },
      { trackingNumber: { contains: q, mode: 'insensitive' } },
      { receiverAddress: { city: { contains: q, mode: 'insensitive' } } },
      { senderAddress: { city: { contains: q, mode: 'insensitive' } } },
    ];
  }
  if (from || to) {
    where.createdAt = {};
    if (from) where.createdAt.gte = new Date(`${from}T00:00:00.000Z`);
    if (to) where.createdAt.lte = new Date(`${to}T23:59:59.999Z`);
  }

  // Origin (pickup) state/region filter requested via the UI — independent
  // of (and composes with, via andConditions) the STAFF pickup-scope
  // restriction above. Region has no direct column on Order/Address, so
  // it's resolved to the set of matching postcodes via PostcodeSuggestion.region.
  if (originState || originRegion) {
    let senderFilter;
    if (originRegion) {
      // Postcode alone fully identifies the region — see resolveOriginFilters'
      // own comment for why state is deliberately left out of this branch.
      [senderFilter] = await resolveOriginFilters([{ state: originState, region: originRegion }]);
    } else {
      senderFilter = { state: expandInState(originState) };
    }
    andConditions.push({ senderAddress: senderFilter });
  }

  // Delivery-orders tab's destination country/airport chips (see
  // listDeliveryAirports below) — optional narrowing, independent of the
  // origin-side filters above.
  if (destinationCountryCode) {
    andConditions.push({ receiverAddress: { countryCode: String(destinationCountryCode).toUpperCase() } });
  }
  if (airportCode) {
    const codes = String(airportCode).split(',').map((c) => c.trim()).filter(Boolean);
    if (codes.length) where.airportCode = { in: codes };
  }

  if (andConditions.length) where.AND = andConditions;

  return where;
}

/** GET /api/orders (customer: own orders | admin/staff: all, with filters) */
async function listOrders(req, res, next) {
  try {
    const { page = 1, pageSize = 20 } = req.query;
    const where = await buildOrdersWhere(req);

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        include: {
          service: true,
          senderAddress: true,
          receiverAddress: true,
          payment: true,
          balancePayments: true,
          items: true,
          labels: true,
          assignedDriver: { select: { id: true, fullName: true, driverRegion: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (Number(page) - 1) * Number(pageSize),
        take: Number(pageSize),
      }),
      prisma.order.count({ where }),
    ]);

    // Accounts → Bookings only: per-order profit/loss, same weight-share
    // allocation as the Manifest cost sheet (ManifestCostModal/
    // computeBranchCosts) — skipped elsewhere since it's two extra queries
    // only Bookings needs.
    if (req.query.withProfitLoss) await attachProfitLoss(orders);

    res.json({ orders, total, page: Number(page), pageSize: Number(pageSize) });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/orders/export — downloads an .xlsx of every order matching the
 * current tab's filters (same query params listOrders accepts — status/
 * notStatus/zoneCode/q/from/to/originState/originRegion/scope/
 * destinationCountryCode/airportCode), NOT just whatever page happens to be
 * on screen — reuses buildOrdersWhere so this is exactly in sync with
 * whatever a tab/search/filter combination shows.
 */
// contactName + phone/email + the full postal address, all in one cell —
// matches the column the Orders export asks for ("Sender/Receiver full
// details & address"), rather than splitting name/phone/address across
// several columns.
function formatFullAddress(addr) {
  if (!addr) return '';
  const contact = [addr.contactName, addr.phone].filter(Boolean).join(', ');
  const postcode = addr.eircode || addr.postcode;
  // Only abbreviate an India state (sender is always India; a receiver's
  // own state, when set, belongs to whatever country they're in, so this
  // is a safe no-op pass-through for anything that isn't a recognized
  // full India state name).
  const line = [addr.line1, addr.line2, addr.city, abbreviateInState(addr.state), postcode].filter(Boolean).join(', ');
  return [contact, `${line}, ${getCountryName(addr.countryCode)}`].filter(Boolean).join(' — ');
}

async function exportOrders(req, res, next) {
  try {
    const format = req.query.format === 'pdf' ? 'pdf' : 'xlsx';
    const where = await buildOrdersWhere(req);
    const orders = await prisma.order.findMany({
      where,
      include: { senderAddress: true, receiverAddress: true, items: true },
      orderBy: { createdAt: 'desc' },
    });

    if (format === 'pdf') {
      // Money/weight rendered as display strings here (PDFKit's Helvetica
      // has no ₹ glyph — see pdfHelpers.money) — the .xlsx branch below
      // keeps them as real Numbers instead, for spreadsheet math.
      const pdfRows = orders.map((o) => ({
        'Order ID': o.orderNumber,
        'Sender Full Details & Address': formatFullAddress(o.senderAddress),
        'Receiver Full Details & Address': formatFullAddress(o.receiverAddress),
        'Pickup Date': o.pickupDate || '',
        'Status': o.status.replace(/_/g, ' '),
        'Weight (kg)': o.chargeableWeightKg ? Number(o.chargeableWeightKg).toFixed(2) : '',
      }));
      return generateOrdersPdf(pdfRows, res);
    }

    const rows = orders.map((o) => ({
      'Order ID': o.orderNumber,
      'Sender Full Details & Address': formatFullAddress(o.senderAddress),
      'Receiver Full Details & Address': formatFullAddress(o.receiverAddress),
      'Pickup Date': o.pickupDate || '',
      'Status': o.status.replace(/_/g, ' '),
      'Weight (kg)': o.chargeableWeightKg ? Number(o.chargeableWeightKg) : '',
    }));

    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(workbook, sheet, 'Orders');
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="orders-${new Date().toISOString().slice(0, 10)}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

/**
 * Mutates `orders` in place, adding `profitLoss` (₹, or null when the order
 * isn't manifested/costed yet so there's nothing to allocate against).
 */
async function attachProfitLoss(orders) {
  const manifestIds = [...new Set(orders.map((o) => o.manifestId).filter(Boolean))];
  if (manifestIds.length === 0) {
    for (const o of orders) o.profitLoss = null;
    return;
  }

  const [manifests, costAgg] = await Promise.all([
    prisma.manifest.findMany({ where: { id: { in: manifestIds } }, select: { id: true, totalWeightKg: true } }),
    prisma.partyInvoice.groupBy({ by: ['manifestId'], where: { manifestId: { in: manifestIds }, direction: 'PAYABLE' }, _sum: { totalAmount: true } }),
  ]);
  const weightByManifest = new Map(manifests.map((m) => [m.id, Number(m.totalWeightKg)]));
  const costByManifest = new Map(costAgg.map((c) => [c.manifestId, Number(c._sum.totalAmount || 0)]));

  for (const o of orders) {
    const manifestWeight = o.manifestId ? weightByManifest.get(o.manifestId) : null;
    if (!manifestWeight) {
      o.profitLoss = null;
      continue;
    }
    const operatingCost = costByManifest.get(o.manifestId) || 0;
    const orderRevenue = Number(o.grandTotal) - Number(o.taxTotal) + Number(o.discountTotal);
    const orderCostShare = operatingCost * (Number(o.chargeableWeightKg) / manifestWeight);
    o.profitLoss = round2(orderRevenue - orderCostShare);
  }
}

/**
 * GET /api/orders/delivery-airports — destination country/airport chips for
 * the Delivery orders tab: one entry per distinct (destination country,
 * airportCode) pair currently found among IN_TRANSIT/OUT_FOR_DELIVERY
 * orders, with a live count. Mirrors manifest.controller.js's
 * listAvailableAirports, but scoped to already-shipped orders rather than
 * manifest-eligible ones — these are past the manifest stage by definition.
 * Reuses buildOrdersWhere so STAFF only see airports within their assigned
 * zones.
 */
async function listDeliveryAirports(req, res, next) {
  try {
    const where = await buildOrdersWhere({ ...req, query: { ...req.query, status: ['ORIGIN_CUSTOMS_CLEARED', 'IN_TRANSIT', 'CLEARED_DESTINATION_CUSTOMS', 'OUT_FOR_DELIVERY'].join(',') } });
    where.airportCode = { not: null };

    const orders = await prisma.order.findMany({
      where,
      select: { airportCode: true, receiverAddress: { select: { countryCode: true } } },
    });

    const counts = new Map(); // `${countryCode}:${airportCode}` -> count
    for (const o of orders) {
      const key = `${o.receiverAddress.countryCode}:${o.airportCode}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }

    const codes = [...new Set(orders.map((o) => o.airportCode))];
    const regions = codes.length ? await prisma.manifestRegion.findMany({ where: { code: { in: codes } } }) : [];
    const regionByCode = new Map(regions.map((r) => [r.code, r]));

    const airports = [...counts.entries()].map(([key, count]) => {
      const [countryCode, airportCode] = key.split(':');
      const region = regionByCode.get(airportCode);
      return { countryCode, airportCode, count, name: region?.name || airportCode };
    });

    res.json({ airports });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/orders/summary
 * Aggregate totals for the Accounts overview — same filters/visibility as
 * listOrders, but summed across every matching order, not just the current
 * page.
 */
async function getOrdersSummary(req, res, next) {
  try {
    const where = await buildOrdersWhere(req);
    const orders = await prisma.order.findMany({
      where,
      select: {
        grandTotal: true,
        payment: { select: { status: true, amount: true } },
        balancePayments: { select: { status: true, amount: true } },
      },
    });

    let totalPaid = 0;
    let totalDue = 0;
    let totalCredit = 0;
    for (const o of orders) {
      const paid = totalPaidForOrder(o);
      const due = round2(Number(o.grandTotal) - paid);
      totalPaid += paid;
      if (due > 0) totalDue += due;
      else if (due < 0) totalCredit += Math.abs(due);
    }

    res.json({
      totalBookings: orders.length,
      totalPaid: round2(totalPaid),
      totalDue: round2(totalDue),
      totalCredit: round2(totalCredit),
    });
  } catch (err) {
    next(err);
  }
}

/** GET /api/orders/:id */
async function getOrder(req, res, next) {
  try {
    const order = await prisma.order.findUnique({
      where: { id: req.params.id },
      include: {
        service: true,
        senderAddress: true,
        receiverAddress: true,
        payment: true,
        balancePayments: true,
        labels: true,
        items: true,
        addons: true,
        trackingEvents: { orderBy: { occurredAt: 'asc' } },
        whatsappMessages: { orderBy: { createdAt: 'asc' } },
        // attachmentData is a raw Bytes blob (fetched separately via
        // whatsapp.routes.js's attachment download route) — excluded here
        // so an order-detail fetch doesn't serialize every inbound photo
        // into the response.
        whatsappReplies: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            orderId: true,
            phone: true,
            direction: true,
            body: true,
            messageType: true,
            attachmentMime: true,
            attachmentFileName: true,
            providerMessageId: true,
            status: true,
            sentById: true,
            sentBy: { select: { id: true, fullName: true } },
            createdAt: true,
          },
        },
      },
    });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (req.user.role === 'CUSTOMER' && order.userId !== req.user.id) {
      return res.status(403).json({ error: 'Not your order' });
    }
    // Delivery status of our own outbound WhatsApp sends (including any
    // Meta error text) is an internal ops detail, not something to hand a
    // customer — same treatment as comments (fetched via a separate
    // staff-only route, never included here at all).
    if (req.user.role === 'CUSTOMER') delete order.whatsappMessages;
    if (req.user.role === 'CUSTOMER') delete order.whatsappReplies;
    // Which Hub this order's pickup resolves to — internal ops routing
    // detail (the same postcode -> region resolution Accounts Overview and
    // Build Manifest use, see hubResolution.js), not something a customer
    // needs to see.
    if (req.user.role !== 'CUSTOMER') {
      const regionMap = await loadRegionPostcodeMap();
      order.hubName = branchOfAddress(order.senderAddress, regionMap);
    }
    res.json({ order });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/orders/:id/pay — public, shareable payment-link entry point.
 * Deliberately much narrower than the staff-only GET /:id: only ever
 * returns an order that's still awaiting payment, so the link stops
 * working once it's been paid, cancelled, or otherwise moved on — nothing
 * sensitive to leak via a guessed/expired link. Also serves an order past
 * its first payment if it now has a genuine balance due (staff edited it
 * after it was already paid — see BalancePayment) so the same shareable
 * link keeps working for a top-up, not just the original checkout.
 */
async function getOrderForPayment(req, res, next) {
  try {
    const order = await prisma.order.findUnique({
      where: { id: req.params.id },
      include: { service: true, senderAddress: true, receiverAddress: true, items: true, addons: true, payment: true, balancePayments: true },
    });
    if (!order) return res.status(404).json({ error: 'This payment link is no longer valid.' });

    const awaitingFirstPayment = PAYABLE_STATUSES.includes(order.status);
    const balanceDue = !awaitingFirstPayment && round2(Number(order.grandTotal) - totalPaidForOrder(order)) > 0;
    if (!awaitingFirstPayment && !balanceDue) {
      return res.status(404).json({ error: 'This payment link is no longer valid.' });
    }
    res.json({ order });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/orders/:id/password-set-link — public, order-id-scoped (same
 * trust model as GET /:id/pay: the order id is only ever known to whoever
 * actually completed that checkout). Lets the just-finished Labels page
 * send a guest straight into the "create password" screen — the same one
 * used from the account-creation email — without a separate
 * email-round-trip like /auth/forgot-password. Requires the order's email
 * to have actually been OTP-verified during checkout, so this can't be
 * used to hijack an arbitrary account by guessing an order id.
 */
async function issuePasswordSetLink(req, res, next) {
  try {
    const order = await prisma.order.findUnique({ where: { id: req.params.id }, include: { user: true } });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!order.otpEmail || !order.otpVerifiedAt) {
      return res.status(400).json({ error: 'This order has no verified email to set a password for.' });
    }

    // order.userId can point at a non-CUSTOMER account (an ADMIN/STAFF
    // member who booked this as a walk-in/phone order — see createOrder) —
    // never issue a password-set token for that account. Re-resolve to the
    // real customer via the OTP-verified email instead.
    let userId = order.user?.role === 'CUSTOMER' ? order.userId : null;
    if (!userId) {
      const accountInfo = await ensureCustomerAccount(order);
      userId = accountInfo?.user?.id;
    }
    if (!userId) return res.status(404).json({ error: 'No account found for this order.' });

    const token = await issuePasswordSetToken(userId);
    res.json({ token });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/orders/:id/status — admin/staff only, also logs a tracking event */
function titleCaseStatus(status) {
  return status.split('_').map((w) => w[0] + w.slice(1).toLowerCase()).join(' ');
}

async function updateOrderStatus(req, res, next) {
  try {
    const { status, location, note } = req.body;
    const existing = await prisma.order.findUnique({
      where: { id: req.params.id },
      include: { senderAddress: true, receiverAddress: true },
    });
    if (!existing) return res.status(404).json({ error: 'Order not found' });

    const isManualPaidMark = status === 'PAID' && existing.status !== 'PAID';
    // Covers staff setting PICKED_UP from this dropdown instead of the
    // driver app's own "picked up" button (driver.controller.js) — either
    // path needs pickedUpAt set once, so the Pickup tab's end-of-day
    // auto-removal (AdminDashboard.jsx) has a real timestamp to key off.
    const isManualPickupMark = status === 'PICKED_UP' && !existing.pickedUpAt;

    const order = await prisma.order.update({
      where: { id: req.params.id },
      data: {
        status,
        ...(isManualPaidMark ? { manualPaymentMarkedAt: new Date() } : {}),
        ...(isManualPickupMark ? { pickedUpAt: new Date() } : {}),
        trackingEvents: { create: { status, location, note } },
      },
    });

    // Auto-log a system comment so the change is visible (with who/when) in
    // the same internal comment history admins & staff already check.
    if (status !== existing.status) {
      await prisma.orderComment.create({
        data: {
          orderId: order.id,
          authorId: req.user.id,
          body: `Order status updated to ${titleCaseStatus(status)}.`,
        },
      });
    }

    // Pickup-booking orders ("Not sure, book pickup") never got a receiver
    // alert at booking time — it only goes out once payment is actually
    // confirmed. Staff manually marking cash collected as PAID is one way
    // that happens (the online payment flow's own markOrderPaid() covers
    // the other).
    if (existing.pricingPending && isManualPaidMark) {
      await sendReceiverBookingNotification({ ...order, senderAddress: existing.senderAddress, receiverAddress: existing.receiverAddress });
    }

    if (status !== existing.status) {
      notifyOrderStatusChange(order.id, status);
    }

    if (isManualPaidMark) {
      await awardReferralRewardIfEligible(order);
    }

    res.json({ order });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/orders/:id/carrier — ADMIN/STAFF/ACCOUNTS: records which
 * third-party last-mile courier a package was handed off to in the
 * destination country, and that carrier's own tracking number, for a
 * separate label generated with them. Shown to the customer on the public
 * tracking page as a direct link/fallback alongside Comonn's own timeline
 * (see tracking.routes.js). Deliberately separate from updateOrderStatus —
 * this doesn't create a TrackingEvent by itself; staff use the existing
 * status-update action (with location/note) for that whenever they check
 * the carrier's own site.
 */
async function updateOrderCarrier(req, res, next) {
  try {
    const { carrierName, carrierTrackingNumber } = req.body;
    const order = await prisma.order.update({
      where: { id: req.params.id },
      data: {
        carrierName: carrierName === undefined ? undefined : (carrierName.trim() || null),
        carrierTrackingNumber: carrierTrackingNumber === undefined ? undefined : (carrierTrackingNumber.trim() || null),
      },
    });
    res.json({ order });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/orders/assign-driver
 * ADMIN/STAFF: sends one or more pickup jobs directly to a driver account in
 * a single action. The driver then sees these in their own portal and marks
 * each PICKED_UP once collected in person.
 */
async function assignDriver(req, res, next) {
  try {
    const { orderIds, driverId, customDriverName } = req.body;
    if (!Array.isArray(orderIds) || orderIds.length === 0) {
      return res.status(400).json({ error: 'orderIds must be a non-empty array' });
    }
    if (!driverId && !customDriverName?.trim()) {
      return res.status(400).json({ error: 'driverId or customDriverName is required' });
    }

    let assignedLabel;
    let data;
    if (customDriverName?.trim()) {
      // No real DRIVER account — just a label (a local runner, a
      // third-party courier) staff want recorded against these orders. The
      // order never shows up in that "rider"'s own portal or RidersPanel,
      // since there's no account to log into or query by.
      assignedLabel = customDriverName.trim();
      data = { assignedDriverId: null, customDriverName: assignedLabel, driverAssignedAt: new Date() };
    } else {
      const driver = await prisma.user.findUnique({ where: { id: driverId } });
      if (!driver || driver.role !== 'DRIVER') {
        return res.status(400).json({ error: 'driverId must belong to a rider account' });
      }
      assignedLabel = driver.fullName;
      data = { assignedDriverId: driverId, customDriverName: null, driverAssignedAt: new Date() };
    }

    await prisma.order.updateMany({ where: { id: { in: orderIds } }, data });

    await prisma.orderComment.createMany({
      data: orderIds.map((orderId) => ({
        orderId,
        authorId: req.user.id,
        body: `Pickup job sent to rider ${assignedLabel}.`,
      })),
    });

    const orders = await prisma.order.findMany({
      where: { id: { in: orderIds } },
      select: { id: true, customDriverName: true, assignedDriver: { select: { id: true, fullName: true } } },
    });
    res.json({ orders });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/orders/remove-driver
 * ADMIN/STAFF: clears an order's rider assignment so it can be sent to a
 * different driver — assignDriver is deliberately NOT a reassign-in-place,
 * so the UI calls this first and only then lets the order be picked again.
 */
async function removeDriver(req, res, next) {
  try {
    const { orderIds } = req.body;
    if (!Array.isArray(orderIds) || orderIds.length === 0) {
      return res.status(400).json({ error: 'orderIds must be a non-empty array' });
    }

    const existing = await prisma.order.findMany({
      where: { id: { in: orderIds } },
      select: { id: true, customDriverName: true, assignedDriver: { select: { fullName: true } } },
    });

    await prisma.order.updateMany({
      where: { id: { in: orderIds } },
      data: { assignedDriverId: null, customDriverName: null, driverAssignedAt: null },
    });

    await prisma.orderComment.createMany({
      data: existing.map((o) => ({
        orderId: o.id,
        authorId: req.user.id,
        body: `Removed from rider ${o.assignedDriver?.fullName || o.customDriverName || 'assignment'}.`,
      })),
    });

    const orders = await prisma.order.findMany({
      where: { id: { in: orderIds } },
      select: { id: true, customDriverName: true, assignedDriver: { select: { id: true, fullName: true } } },
    });
    res.json({ orders });
  } catch (err) {
    next(err);
  }
}

/** POST /api/orders/:id/cancel */
async function cancelOrder(req, res, next) {
  try {
    const order = await prisma.order.findUnique({ where: { id: req.params.id } });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (req.user.role === 'CUSTOMER' && order.userId !== req.user.id) {
      return res.status(403).json({ error: 'Not your order' });
    }
    if (['PICKED_UP', 'ORIGIN_CUSTOMS_CLEARED', 'IN_TRANSIT', 'CLEARED_DESTINATION_CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED'].includes(order.status)) {
      return res.status(409).json({ error: 'Order already in transit — cannot cancel. Contact support.' });
    }
    const updated = await prisma.order.update({
      where: { id: req.params.id },
      data: {
        status: 'CANCELLED',
        trackingEvents: { create: { status: 'CANCELLED', note: 'Order cancelled' } },
      },
    });
    notifyOrderStatusChange(updated.id, 'CANCELLED');

    // Refund whatever wallet balance was applied — this shipment isn't
    // happening, so that money was never actually "spent". Razorpay's
    // portion (if any) isn't auto-refunded here, same as before this
    // feature existed; that's handled manually/outside the app.
    if (order.userId && Number(order.walletAmountUsed) > 0) {
      const refundAmount = Number(order.walletAmountUsed);
      await prisma.$transaction([
        prisma.user.update({ where: { id: order.userId }, data: { walletBalance: { increment: refundAmount } } }),
        prisma.walletTransaction.create({
          data: { userId: order.userId, amount: refundAmount, type: 'ORDER_PAYMENT', note: `Refund — order ${order.orderNumber} cancelled`, orderId: order.id },
        }),
        prisma.order.update({ where: { id: order.id }, data: { walletAmountUsed: 0 } }),
      ]);
    }

    res.json({ order: updated });
  } catch (err) {
    next(err);
  }
}

/** GET/POST /api/orders/:id/comments — internal admin/staff notes, never exposed publicly */
const { listComments: listOrderComments, addComment: addOrderComment } = makeCommentHandlers({
  commentModel: 'orderComment',
  parentModel: 'order',
  fkField: 'orderId',
  notFoundError: 'Order not found',
});

/**
 * PATCH /api/orders/:id/details
 * Edits an order's service/items/destination/addresses and re-prices it
 * server-side. Two callers:
 *  - The booking flow itself (Details.jsx), when a customer navigates back
 *    to Quote/Details and resubmits — this updates the in-progress order in
 *    place instead of creating a duplicate. Only allowed pre-payment.
 *  - Staff/admin "Edit order" action on an existing booking, at any status
 *    (per business decision — orders can be corrected even after pickup).
 * Existing add-ons/promo carry over; recomputeOrderTotals folds them into
 * the new grandTotal. Never touches order.status or payment records — the
 * caller (frontend) is responsible for surfacing any balance due/credit
 * against what was already paid.
 */
async function updateOrderDetails(req, res, next) {
  try {
    const order = await prisma.order.findUnique({
      where: { id: req.params.id },
      include: { payment: true, balancePayments: true },
    });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const isStaff = req.user && ['ADMIN', 'STAFF', 'ACCOUNTS'].includes(req.user.role);
    if (!PAYABLE_STATUSES.includes(order.status) && !isStaff) {
      return res.status(409).json({ error: 'This order can no longer be edited from the booking flow. Contact support.' });
    }

    const {
      serviceCode,
      sender,
      receiver,
      items,
      declaredValue = 0,
      contentsDescription,
      pricingPending = false,
    } = req.body;

    if (!pricingPending && !serviceCode) {
      return res.status(400).json({ error: 'serviceCode is required' });
    }
    if (!sender || !receiver || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'sender, receiver and at least one item are required' });
    }
    for (const [label, addr] of [['sender', sender], ['receiver', receiver]]) {
      const missingFieldError = findMissingAddressField(addr, label);
      if (missingFieldError) return res.status(400).json({ error: missingFieldError });
    }

    let orderData;
    let newItems;
    if (pricingPending) {
      const service = await prisma.service.findUnique({ where: { code: 'PICKUP' } });
      const zone = await resolveZoneForCountry(receiver.countryCode);
      const airportCode = await resolveAirportForDestination(receiver.countryCode, receiver.postcode);
      orderData = {
        serviceId: service.id,
        actualWeightKg: 0,
        volumetricWeightKg: 0,
        chargeableWeightKg: 0,
        declaredValue,
        contentsDescription,
        pricingPending: true,
        zoneCode: zone.code,
        airportCode,
        baseFreight: 0,
        surchargesTotal: 0,
        taxTotal: 0,
        grandTotal: 0,
      };
      newItems = items.map((it) => ({
        itemType: it.itemType || 'Box',
        actualWeightKg: 0,
        lengthCm: 0,
        widthCm: 0,
        heightCm: 0,
        quantity: Number(it.quantity) || 1,
        volumetricWeightKg: 0,
        chargeableWeightKg: 0,
      }));
    } else {
      const quote = await generateQuote({
        serviceCode,
        destinationCountryCode: receiver.countryCode,
        destinationPostcode: receiver.postcode,
        items,
        declaredValue,
        taxRate: Number(order.taxRate) || 0,
        originCountryCode: sender.countryCode,
        originPostcode: sender.postcode,
      });
      // generateQuote already looked this service up internally (and
      // returns its id) — no need to query it again here.
      orderData = {
        serviceId: quote.service.id,
        actualWeightKg: quote.weight.actualWeightKg,
        volumetricWeightKg: quote.weight.volumetricWeightKg,
        chargeableWeightKg: quote.weight.chargeableWeightKg,
        declaredValue,
        contentsDescription,
        pricingPending: false,
        zoneCode: quote.zone.code,
        airportCode: quote.airportCode,
        baseFreight: quote.pricing.baseFreight,
        surchargesTotal: quote.pricing.surchargesTotal,
        taxTotal: quote.pricing.taxTotal,
        grandTotal: quote.pricing.grandTotal,
        currency: quote.pricing.currency,
        pricingBreakdown: quote,
      };
      // A pickup-booking order ("Not sure, book pickup") just getting a real
      // price for the first time (staff assessed the parcel and priced it)
      // needs to go through actual payment — not be treated as a
      // post-payment edit of an already-settled order.
      if (order.pricingPending) {
        orderData.status = 'PENDING_PAYMENT';
      }
      newItems = quote.items.map((it) => ({
        itemType: it.itemType,
        actualWeightKg: it.actualWeightKg,
        weightUnconfirmed: it.weightUnconfirmed || false,
        lengthCm: it.lengthCm,
        widthCm: it.widthCm,
        heightCm: it.heightCm,
        quantity: it.quantity,
        volumetricWeightKg: it.volumetricWeightKg,
        chargeableWeightKg: it.chargeableWeightKg,
      }));
    }

    const previousTotal = Number(order.grandTotal);

    await prisma.$transaction([
      prisma.address.update({ where: { id: order.senderAddressId }, data: sender }),
      prisma.address.update({ where: { id: order.receiverAddressId }, data: receiver }),
      prisma.orderItem.deleteMany({ where: { orderId: order.id } }),
      prisma.orderItem.createMany({ data: newItems.map((it) => ({ ...it, orderId: order.id })) }),
      prisma.order.update({ where: { id: order.id }, data: orderData }),
    ]);

    const updated = await recomputeOrderTotals(order.id);

    // The invoice PDF (if this order already has one) was generated with
    // the pre-edit pricing — ensureInvoice (label.controller.js) only ever
    // regenerates when the file is missing from disk, not when the price
    // has simply changed, so it needs to be forced here. Also covers
    // generating a label for any package(s) a staff edit just added to an
    // already-labeled order — silently, no customer email, just another
    // document attached to the order for staff to print.
    const fullOrder = await prisma.order.findUnique({
      where: { id: order.id },
      include: { senderAddress: true, receiverAddress: true, service: true, addons: true, payment: true, user: true, items: true, labels: true },
    });
    if (previousTotal !== Number(updated.grandTotal)) {
      await regenerateInvoiceIfExists(fullOrder);
    }
    await generateLabelsForNewPackages(fullOrder);

    const amountPaid = totalPaidForOrder(order);
    const balance = round2(Number(updated.grandTotal) - amountPaid);

    if (isStaff) {
      await prisma.orderComment.create({
        data: {
          orderId: order.id,
          authorId: req.user.id,
          body: `Order details edited — total changed from ₹${previousTotal.toFixed(2)} to ₹${Number(updated.grandTotal).toFixed(2)}.${amountPaid > 0 ? ` Already paid ₹${amountPaid.toFixed(2)} — ${balance > 0 ? `₹${balance.toFixed(2)} due` : balance < 0 ? `₹${Math.abs(balance).toFixed(2)} credit owed to customer` : 'fully settled'}.` : ''}`,
        },
      });
    }

    res.json({ order: updated, amountPaid, balance });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/orders/:id/addons
 * Payment page: selects transit-warranty tier + flat add-ons (heavy-duty
 * cardboard/packing/wrapping), pickup date, and the dangerous-goods
 * acknowledgment. Replaces the order's add-on selection wholesale each
 * call (simplest way to handle toggling) and recomputes totals.
 */
async function updateAddons(req, res, next) {
  try {
    const order = await prisma.order.findUnique({ where: { id: req.params.id }, include: { items: true } });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!PAYABLE_STATUSES.includes(order.status)) {
      return res.status(409).json({ error: 'Order is no longer awaiting payment' });
    }

    const { warrantyCoverage, addons = [], pickupDate, dgAcknowledged, whatsappOptIn, hubId } = req.body;
    const totalBoxQty = order.items.reduce((sum, it) => sum + it.quantity, 0) || 1;

    // "In store" (staff-only — see Payment.jsx) has no real pickup to
    // resolve a branch from, so the hub has to be picked explicitly instead.
    // Checked against whichever value is effective after this request (the
    // one just submitted if given, otherwise whatever's already on the
    // order), so toggling other fields on an already-in-store order doesn't
    // need hubId resent every time, but it can never end up in-store with
    // no hub at all.
    const effectivePickupDate = pickupDate !== undefined ? pickupDate : order.pickupDate;
    const effectiveHubId = hubId !== undefined ? hubId : order.hubId;
    if (effectivePickupDate === 'In store' && !effectiveHubId) {
      return res.status(400).json({ error: 'Select a hub for an in-store drop-off' });
    }
    if (hubId !== undefined) {
      if (hubId) {
        const hub = await prisma.hub.findUnique({ where: { id: hubId } });
        if (!hub) return res.status(400).json({ error: 'Unknown hub' });
      }
    }

    const rows = [];
    if (warrantyCoverage !== undefined && warrantyCoverage !== null) {
      const warrantyTiers = await getWarrantyTiers();
      const tier = warrantyTiers.find((t) => t.coverage === Number(warrantyCoverage));
      if (!tier) return res.status(400).json({ error: 'Unknown warranty tier' });
      rows.push({ orderId: order.id, code: 'WARRANTY', label: warrantyLabel(tier.coverage), quantity: 1, unitPrice: tier.price, amount: tier.price });
    }
    const flatAddons = addons.length ? await getFlatAddons() : null;
    for (const code of addons) {
      const def = flatAddons[code];
      if (!def) return res.status(400).json({ error: `Unknown addon "${code}"` });
      const quantity = def.perBox ? totalBoxQty : 1;
      rows.push({ orderId: order.id, code, label: def.label, quantity, unitPrice: def.unitPrice, amount: round2(def.unitPrice * quantity) });
    }

    await prisma.$transaction([
      prisma.orderAddon.deleteMany({ where: { orderId: order.id } }),
      ...(rows.length ? [prisma.orderAddon.createMany({ data: rows })] : []),
    ]);

    const dataUpdate = {};
    if (pickupDate !== undefined) dataUpdate.pickupDate = pickupDate;
    if (dgAcknowledged !== undefined) dataUpdate.dgAcknowledged = Boolean(dgAcknowledged);
    if (whatsappOptIn !== undefined) dataUpdate.whatsappOptIn = Boolean(whatsappOptIn);
    if (hubId !== undefined) dataUpdate.hubId = hubId || null;
    if (Object.keys(dataUpdate).length) await prisma.order.update({ where: { id: order.id }, data: dataUpdate });

    const updated = await recomputeOrderTotals(order.id);
    res.json({ order: updated });
  } catch (err) {
    next(err);
  }
}

/** POST /api/orders/:id/send-otp — emails a 6-digit code, valid for 10 minutes */
async function sendOtp(req, res, next) {
  try {
    const { email: rawEmail } = req.body;
    if (!rawEmail) return res.status(400).json({ error: 'email is required' });
    const email = rawEmail.toLowerCase().trim();

    const order = await prisma.order.findUnique({ where: { id: req.params.id } });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!PAYABLE_STATUSES.includes(order.status)) {
      return res.status(409).json({ error: 'Order is no longer awaiting payment' });
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await prisma.order.update({
      where: { id: order.id },
      data: { otpEmail: email, otpCode: code, otpExpiresAt, otpVerifiedAt: null },
    });

    await sendEmail({
      to: email,
      from: process.env.EMAIL_FROM_VERIFY || 'Comonn Verification <verify@comonn.in>',
      subject: 'Your Comonn verification code',
      html: `<div style="font-family:sans-serif;"><p>Your Comonn verification code is:</p><p style="font-size:28px;font-weight:700;letter-spacing:4px;">${code}</p><p style="color:#8A93A6;font-size:13px;">This code expires in 10 minutes.</p></div>`,
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/** POST /api/orders/:id/verify-otp */
async function verifyOtp(req, res, next) {
  try {
    const { code } = req.body;
    const order = await prisma.order.findUnique({ where: { id: req.params.id } });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!order.otpCode || !order.otpExpiresAt) {
      return res.status(400).json({ error: 'No verification code was sent for this order' });
    }
    if (order.otpExpiresAt < new Date()) {
      return res.status(400).json({ error: 'Verification code expired — please resend' });
    }
    if (order.otpCode !== String(code)) {
      return res.status(400).json({ error: 'Incorrect verification code' });
    }

    await prisma.order.update({ where: { id: order.id }, data: { otpVerifiedAt: new Date(), otpCode: null } });
    res.json({ ok: true, verified: true });
  } catch (err) {
    next(err);
  }
}

// Mirrors the quote/booking-confirmation email card style (rounded white
// cards on a paper background) — just an order summary and a pay button,
// since by the time staff send this the customer has nothing left to fill
// in (DG ack/add-ons/email verification are already done).
// `balance` is only passed for a top-up (an already-paid order whose price
// went up after a staff edit) — shows "Balance due: ₹X" instead of the
// full order total, so the customer isn't misled into thinking they owe
// the whole amount again.
function renderPaymentLinkEmailHtml(order, link, balance = null) {
  const itemRows = order.items
    .map(
      (it) =>
        `<tr><td style="padding:6px 10px;border-bottom:1px solid #EDEAE2;font-size:13px;">${it.itemType} x${it.quantity}</td><td style="padding:6px 10px;border-bottom:1px solid #EDEAE2;font-size:13px;">${it.actualWeightKg ? `${it.actualWeightKg} kg each` : 'Weighed at pickup'}</td></tr>`
    )
    .join('');

  const addonRows = order.addons
    .map((a) => `<div style="display:flex;justify-content:space-between;font-size:13px;padding:4px 0;"><span>${a.label}</span><span>₹${Number(a.amount).toFixed(2)}</span></div>`)
    .join('');

  return `
    <div style="font-family:sans-serif;max-width:480px;margin:0 auto;color:#171C2C;background:#F7F5F0;padding:22px;">
      <div style="background:#fff;border-radius:14px;padding:22px;border:1px solid #E7E3DA;">
        <table style="width:100%;border-collapse:collapse;margin-bottom:16px;">
          <tr>
            <td style="font-size:17px;font-weight:700;color:#171C2C;">${balance !== null ? 'Additional payment needed' : 'Ready for payment'}</td>
            <td style="text-align:right;">
              <span style="background:#EAF0FF;color:#2451FF;font-size:11px;font-weight:700;padding:4px 10px;border-radius:20px;">Order ${order.orderNumber}</span>
            </td>
          </tr>
        </table>
        ${balance !== null ? `<p style="font-size:13px;color:#5B6478;margin:0 0 14px;">Your shipment's details were updated, which changed the price. Here's what's still due:</p>` : ''}
        <table style="width:100%;border-collapse:collapse;border-top:1px dashed #E7E3DA;padding-top:10px;">
          <thead><tr style="text-align:left;color:#8A93A6;font-size:11px;text-transform:uppercase;">
            <th style="padding:8px 10px 6px;">Item</th><th style="padding:8px 10px 6px;">Weight</th>
          </tr></thead>
          <tbody>${itemRows}</tbody>
        </table>
      </div>

      <div style="background:#fff;border-radius:14px;padding:20px 22px;margin-top:16px;border:1px solid #E7E3DA;">
        <div style="display:flex;justify-content:space-between;font-size:13.5px;padding:4px 0;"><span>${order.service?.name || 'Shipping'} (incl. GST)</span><span>₹${(Number(order.baseFreight) + Number(order.surchargesTotal)).toFixed(2)}</span></div>
        ${addonRows}
        ${Number(order.discountTotal) > 0 ? `<div style="display:flex;justify-content:space-between;font-size:13px;padding:4px 0;color:#1E8E3E;"><span>Discount${order.promoCode ? ` (${order.promoCode})` : ''}</span><span>−₹${Number(order.discountTotal).toFixed(2)}</span></div>` : ''}
        ${balance !== null ? `<div style="display:flex;justify-content:space-between;font-size:13.5px;padding:4px 0;color:#8A93A6;"><span>Order total</span><span>₹${Number(order.grandTotal).toFixed(2)}</span></div>` : ''}
        <div style="display:flex;justify-content:space-between;font-size:16px;font-weight:700;padding:10px 0 0;margin-top:8px;border-top:1px dashed #E7E3DA;"><span>${balance !== null ? 'Balance due' : 'Total'}</span><span>₹${(balance !== null ? balance : Number(order.grandTotal)).toFixed(2)}</span></div>
      </div>

      <a href="${link}" style="display:block;text-align:center;margin-top:18px;background:#FF5A36;color:#fff;text-decoration:none;font-weight:700;padding:14px;border-radius:10px;font-size:15px;">Complete payment →</a>

      <p style="font-size:12px;color:#8A93A6;text-align:center;margin-top:16px;">Or copy this link: ${link}</p>
    </div>
  `;
}

/** POST /api/orders/:id/send-payment-link-email — ADMIN/STAFF: emails the pay-by-link URL to the customer's OTP-verified email */
async function sendPaymentLinkEmail(req, res, next) {
  try {
    const order = await prisma.order.findUnique({
      where: { id: req.params.id },
      include: { service: true, items: true, addons: true, payment: true, balancePayments: true },
    });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const awaitingFirstPayment = PAYABLE_STATUSES.includes(order.status);
    const amountPaid = totalPaidForOrder(order);
    const balance = round2(Number(order.grandTotal) - amountPaid);
    if (!awaitingFirstPayment && balance <= 0) {
      return res.status(409).json({ error: 'Order is no longer awaiting payment' });
    }
    if (!order.otpEmail || !order.otpVerifiedAt) {
      return res.status(400).json({ error: 'Verify the customer\'s email first' });
    }

    const base = (process.env.CLIENT_ORIGIN || 'https://www.comonn.in').split(',')[0].trim();
    const link = `${base}/pay/${order.id}`;

    await sendEmail({
      to: order.otpEmail,
      from: process.env.EMAIL_FROM_NOREPLY || 'Comonn <noreply@comonn.in>',
      subject: awaitingFirstPayment ? `Complete payment for order ${order.orderNumber}` : `Additional payment needed for order ${order.orderNumber}`,
      html: renderPaymentLinkEmailHtml(order, link, awaitingFirstPayment ? null : balance),
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/** POST /api/orders/:id/promo */
async function applyPromo(req, res, next) {
  try {
    const { code } = req.body;
    if (!code) return res.status(400).json({ error: 'code is required' });

    const order = await prisma.order.findUnique({ where: { id: req.params.id } });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!PAYABLE_STATUSES.includes(order.status)) {
      return res.status(409).json({ error: 'Order is no longer awaiting payment' });
    }

    const promo = await prisma.promoCode.findUnique({ where: { code: code.toUpperCase() } });
    if (!promo || !promo.isActive) return res.status(404).json({ error: 'Invalid promo code' });
    if (promo.expiresAt && promo.expiresAt < new Date()) return res.status(400).json({ error: 'Promo code has expired' });
    if (promo.maxRedemptions && promo.timesRedeemed >= promo.maxRedemptions) {
      return res.status(400).json({ error: 'Promo code has reached its redemption limit' });
    }

    if (order.promoCode !== promo.code) {
      await prisma.promoCode.update({ where: { id: promo.id }, data: { timesRedeemed: { increment: 1 } } });
    }
    await prisma.order.update({ where: { id: order.id }, data: { promoCode: promo.code } });

    const updated = await recomputeOrderTotals(order.id);
    res.json({ order: updated });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/orders/leads — Unconfirmed orders tab's "Leads" sub-tab
 * (OrdersPanel.jsx): a marketing-outreach contact list, not an order queue.
 * Combines two sources of "showed interest but never booked" — everyone
 * who's ever used "Email quote" (QuoteEmailLead, see quote.controller.js)
 * and the sender email on every UNFINISHED/CANCELLED order — grouped by
 * email (one row per person, not per quote/order) so the same address
 * requested three times doesn't look like three separate contacts, with
 * every country/order number they touched folded in for context.
 */
async function listLeads(req, res, next) {
  try {
    const [quoteLeads, unconfirmedOrders] = await Promise.all([
      prisma.quoteEmailLead.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.order.findMany({
        where: { status: { in: ['UNFINISHED', 'CANCELLED'] }, senderAddress: { email: { not: null } } },
        select: {
          orderNumber: true,
          status: true,
          createdAt: true,
          senderAddress: { select: { email: true, contactName: true } },
          receiverAddress: { select: { countryCode: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const byEmail = new Map();
    function touch(email, { source, countryCode, contactName, orderNumber, at }) {
      const key = email.trim().toLowerCase();
      if (!key) return;
      let entry = byEmail.get(key);
      if (!entry) {
        entry = { email: email.trim(), contactName: null, sources: new Set(), countryCodes: new Set(), orderNumbers: [], lastSeenAt: at };
        byEmail.set(key, entry);
      }
      entry.sources.add(source);
      if (countryCode) entry.countryCodes.add(countryCode);
      if (orderNumber) entry.orderNumbers.push(orderNumber);
      if (contactName && !entry.contactName) entry.contactName = contactName;
      if (at > entry.lastSeenAt) entry.lastSeenAt = at;
    }

    for (const lead of quoteLeads) {
      touch(lead.email, { source: 'email_quote', countryCode: lead.destinationCountryCode, at: lead.createdAt });
    }
    for (const o of unconfirmedOrders) {
      touch(o.senderAddress.email, {
        source: o.status === 'CANCELLED' ? 'cancelled_order' : 'unconfirmed_order',
        countryCode: o.receiverAddress?.countryCode,
        contactName: o.senderAddress.contactName,
        orderNumber: o.orderNumber,
        at: o.createdAt,
      });
    }

    const leads = [...byEmail.values()]
      .map((e) => ({
        email: e.email,
        contactName: e.contactName,
        sources: [...e.sources],
        countryCodes: [...e.countryCodes],
        orderNumbers: e.orderNumbers,
        lastSeenAt: e.lastSeenAt,
      }))
      .sort((a, b) => new Date(b.lastSeenAt) - new Date(a.lastSeenAt));

    res.json({ leads, total: leads.length });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createOrder,
  listOrders,
  exportOrders,
  listDeliveryAirports,
  getOrdersSummary,
  getOrder,
  updateOrderStatus,
  updateOrderCarrier,
  assignDriver,
  removeDriver,
  cancelOrder,
  listOrderComments,
  addOrderComment,
  updateOrderDetails,
  updateAddons,
  sendOtp,
  verifyOtp,
  sendPaymentLinkEmail,
  applyPromo,
  getOrderForPayment,
  issuePasswordSetLink,
  listLeads,
  round2,
  PAYABLE_STATUSES,
  buildOrdersWhere,
  resolveOriginFilters,
};
