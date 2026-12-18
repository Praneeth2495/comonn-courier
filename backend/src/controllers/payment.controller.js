const multer = require('multer');
const QRCode = require('qrcode');
const { prisma } = require('../config/db');
const {
  createOrder: createRazorpayOrder,
  verifyPaymentSignature,
  verifyWebhookSignature,
} = require('../services/paymentService');
const { PAYABLE_STATUSES } = require('./order.controller');
const { round2, totalPaidForOrder } = require('../services/pricingEngine');
const { notifyOrderStatusChange } = require('../services/orderNotifications');
const { markBoxBookingPaid } = require('./boxBooking.controller');
const { awardReferralRewardIfEligible } = require('../services/referralService');

const uploadUpiProof = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } }).single('attachment');

// The company's own current-account UPI handle — a real bank account
// identifier, kept out of source control deliberately (set as a Railway
// variable, same as RAZORPAY_KEY_ID etc.), not hardcoded here.
const COMPANY_UPI_VPA = process.env.COMPANY_UPI_VPA;
const COMPANY_UPI_PAYEE_NAME = process.env.COMPANY_UPI_PAYEE_NAME || 'COMONN';

/**
 * Idempotent: Razorpay retries webhooks at-least-once, and the client-side
 * /confirm call can race with (or duplicate) the webhook. The PAYABLE_STATUSES
 * condition on each order update is checked and applied atomically by
 * Postgres, so only the first caller — webhook or confirm — actually
 * transitions each order and writes its tracking event/number; later callers
 * just keep the payment records in sync.
 *
 * A single Razorpay order can cover MULTIPLE Comonn orders (paying for
 * several bookings from the same session in one transaction — see
 * createCombinedOrder) — every Payment row sharing this providerOrderId
 * gets marked, one order at a time, so per-order accounting (amount,
 * tracking event, receiver alert) stays correct for each.
 */
async function markOrdersPaidForProviderOrder(providerOrderId, extra = {}) {
  const payments = await prisma.payment.findMany({ where: { providerOrderId } });
  if (!payments.length) return;

  await prisma.payment.updateMany({
    where: { providerOrderId },
    data: { status: 'SUCCEEDED', ...extra },
  });

  // One batched fetch instead of one findUnique per payment — a single
  // Razorpay order can cover multiple Comonn orders (see the doc comment
  // above), so this is N round-trips collapsed into 1. The per-order
  // update + side-effects below stay exactly as before (sequential, each
  // gated by its own atomic PAYABLE_STATUSES-checked updateMany).
  const orders = await prisma.order.findMany({
    where: { id: { in: payments.map((p) => p.orderId) } },
    include: { senderAddress: true, receiverAddress: true },
  });
  const orderById = new Map(orders.map((o) => [o.id, o]));

  for (const payment of payments) {
    const order = orderById.get(payment.orderId);
    if (!order) continue;

    // "Split" payment-method tab: this payment may only be part of
    // grandTotal (the rest due in cash at pickup) — same rule as the pure
    // Cash tab for whether pickup can proceed, just arrived at via a real
    // online payment instead of none at all. Fully covered -> PAID exactly
    // as before; partial -> PICKUP_CONFIRMED, same status the Cash tab
    // already uses for "booked, balance still owed".
    const isFullyPaid = Number(payment.amount) >= Number(order.grandTotal) - 0.01;
    const newStatus = isFullyPaid ? 'PAID' : 'PICKUP_CONFIRMED';

    const { count } = await prisma.order.updateMany({
      where: { id: order.id, status: { in: PAYABLE_STATUSES } },
      data: { status: newStatus, trackingNumber: order.orderNumber },
    });

    if (count > 0) {
      const due = round2(Number(order.grandTotal) - Number(payment.amount));
      await prisma.trackingEvent.create({
        data: {
          orderId: order.id,
          status: newStatus,
          note: isFullyPaid ? 'Payment confirmed' : `Partial payment confirmed — ₹${due.toFixed(2)} to be collected in cash at pickup`,
        },
      });
      notifyOrderStatusChange(order.id, newStatus);
      if (isFullyPaid) await awardReferralRewardIfEligible(order);
    }
  }
}

/**
 * POST /api/payments/:orderId/order
 * Step 3 ("Payment"): creates (or reuses) a Razorpay Order for the order's
 * grand total (or a customer-chosen partial `splitAmount`, for the "Split"
 * payment-method tab — the rest is collected in cash at pickup, same as
 * the pure Cash tab, see confirmPayment/markOrdersPaidForProviderOrder's
 * fully-vs-partially-paid branch) and returns it for the frontend to open
 * with Razorpay Checkout.
 */
// Opt-in wallet balance, applied at most once per order — a repeat call
// (page reload, retrying Checkout, switching payment-method tabs) must
// never debit the wallet twice, so once Order.walletAmountUsed is set,
// that's final regardless of which payment method ends up being used.
// Shared by createOrder (Razorpay) and confirmUpiQrPayment (company QR) so
// the two payment methods can never compute/deduct this differently.
async function applyWalletIfRequested(order, useWallet) {
  let walletAmountUsed = Number(order.walletAmountUsed || 0);
  if (useWallet && walletAmountUsed === 0 && order.userId) {
    const walletUser = await prisma.user.findUnique({ where: { id: order.userId }, select: { walletBalance: true } });
    const available = Number(walletUser?.walletBalance || 0);
    if (available > 0) {
      walletAmountUsed = round2(Math.min(available, Number(order.grandTotal)));
      await prisma.$transaction([
        prisma.user.update({ where: { id: order.userId }, data: { walletBalance: { decrement: walletAmountUsed } } }),
        prisma.walletTransaction.create({
          data: { userId: order.userId, amount: -walletAmountUsed, type: 'ORDER_PAYMENT', note: `Applied to order ${order.orderNumber}`, orderId: order.id },
        }),
        prisma.order.update({ where: { id: order.id }, data: { walletAmountUsed } }),
      ]);
    }
  }
  return { walletAmountUsed, remainingAmount: round2(Number(order.grandTotal) - walletAmountUsed) };
}

async function createOrder(req, res, next) {
  try {
    const { useWallet, splitAmount } = req.body;
    const order = await prisma.order.findUnique({
      where: { id: req.params.orderId },
      include: { payment: true },
    });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!PAYABLE_STATUSES.includes(order.status)) {
      return res.status(409).json({ error: `Order is not awaiting payment (status: ${order.status})` });
    }
    if (!order.dgAcknowledged) {
      return res.status(409).json({ error: 'Please acknowledge the dangerous goods declaration first' });
    }
    if (!order.otpVerifiedAt) {
      return res.status(409).json({ error: 'Please verify your email before proceeding to payment' });
    }

    const { walletAmountUsed, remainingAmount } = await applyWalletIfRequested(order, useWallet);

    // "Split" payment-method tab: customer pays only part of the remaining
    // amount online now, the rest in cash at pickup. Any value strictly
    // between 0 and remainingAmount is accepted — not a fixed percentage —
    // clamped rather than rejected if it's somehow out of range (a stale
    // page reload after the total changed, say), so the customer always
    // gets a sane charge instead of a confusing error.
    const payAmount = splitAmount != null
      ? round2(Math.min(Math.max(Number(splitAmount), 0.01), remainingAmount))
      : remainingAmount;

    // Wallet balance covered the whole order — no Razorpay charge needed at
    // all, mark it paid the same way the webhook/confirm path would.
    if (remainingAmount <= 0) {
      const { count } = await prisma.order.updateMany({
        where: { id: order.id, status: { in: PAYABLE_STATUSES } },
        data: { status: 'PAID', trackingNumber: order.orderNumber },
      });
      if (count > 0) {
        const paidOrder = await prisma.order.findUnique({ where: { id: order.id }, include: { senderAddress: true, receiverAddress: true } });
        await prisma.trackingEvent.create({ data: { orderId: order.id, status: 'PAID', note: 'Paid in full using wallet balance' } });
        notifyOrderStatusChange(order.id, 'PAID');
        await awardReferralRewardIfEligible(paidOrder);
      }
      return res.json({ paidByWallet: true, walletAmountUsed });
    }

    // Reuse an existing unpaid Razorpay order rather than creating duplicates
    // — but only if the amount still matches (add-ons/promo/wallet/a changed
    // split choice can all change the amount after one was first created).
    if (
      order.payment?.providerOrderId &&
      order.payment.status === 'REQUIRES_PAYMENT' &&
      Number(order.payment.amount) === payAmount
    ) {
      return res.json({ payment: order.payment, keyId: process.env.RAZORPAY_KEY_ID, walletAmountUsed });
    }

    const rzpOrder = await createRazorpayOrder({
      amount: payAmount,
      currency: order.currency,
      orderId: order.id,
      orderNumber: order.orderNumber,
    });

    const payment = await prisma.payment.upsert({
      where: { orderId: order.id },
      update: {
        providerOrderId: rzpOrder.id,
        amount: payAmount,
        currency: order.currency,
        status: 'REQUIRES_PAYMENT',
      },
      create: {
        orderId: order.id,
        providerOrderId: rzpOrder.id,
        amount: payAmount,
        currency: order.currency,
        status: 'REQUIRES_PAYMENT',
      },
    });

    res.json({ payment, keyId: process.env.RAZORPAY_KEY_ID, walletAmountUsed });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/payments/combined/order
 * Pays for several bookings saved in the same session (see BookingContext's
 * savedBookings) in a single Razorpay transaction — one Razorpay Order for
 * the combined total; one Payment row per Comonn order (all sharing the
 * same providerOrderId), each keeping its own individual amount so
 * per-order accounting/refunds stay correct. DG ack + OTP verification only
 * need to have happened on ONE of the orders (whichever the customer
 * actually completed them on) — that gets propagated to the rest of the
 * group here, since it's one combined checkout. Pickup date rides along
 * too: the other orders in the group never individually load the Payment
 * page (so never get their own default pickup-date sync), and they're
 * being collected on the same visit as the verified order anyway.
 */
async function createCombinedOrder(req, res, next) {
  try {
    const { orderIds } = req.body;
    if (!Array.isArray(orderIds) || orderIds.length < 2) {
      return res.status(400).json({ error: 'At least two orderIds are required for a combined payment' });
    }

    const orders = await prisma.order.findMany({
      where: { id: { in: orderIds } },
      include: { payment: true },
    });
    if (orders.length !== orderIds.length) {
      return res.status(404).json({ error: 'One or more orders were not found' });
    }
    for (const o of orders) {
      if (!PAYABLE_STATUSES.includes(o.status)) {
        return res.status(409).json({ error: `Order ${o.orderNumber} is not awaiting payment (status: ${o.status})` });
      }
    }

    const verified = orders.find((o) => o.dgAcknowledged && o.otpVerifiedAt);
    if (!verified) {
      return res.status(409).json({ error: 'Please acknowledge the dangerous goods declaration and verify your email first' });
    }
    const unverifiedIds = orders.filter((o) => o.id !== verified.id && (!o.dgAcknowledged || !o.otpVerifiedAt)).map((o) => o.id);
    if (unverifiedIds.length) {
      await prisma.order.updateMany({
        where: { id: { in: unverifiedIds } },
        data: { dgAcknowledged: true, otpVerifiedAt: verified.otpVerifiedAt, otpEmail: verified.otpEmail },
      });
    }
    const noPickupDateIds = orders.filter((o) => o.id !== verified.id && !o.pickupDate).map((o) => o.id);
    if (verified.pickupDate && noPickupDateIds.length) {
      await prisma.order.updateMany({
        where: { id: { in: noPickupDateIds } },
        data: { pickupDate: verified.pickupDate },
      });
    }

    const combinedTotal = round2(orders.reduce((sum, o) => sum + Number(o.grandTotal), 0));
    const currency = orders[0].currency;

    // Reuse an existing unpaid combined Razorpay order for this exact same
    // group + amounts rather than creating duplicates.
    const existingProviderOrderId = orders[0].payment?.providerOrderId;
    const canReuse = existingProviderOrderId && orders.every((o) =>
      o.payment?.providerOrderId === existingProviderOrderId &&
      o.payment?.status === 'REQUIRES_PAYMENT' &&
      Number(o.payment.amount) === Number(o.grandTotal)
    );
    const orderSummaries = orders.map((o) => ({ id: o.id, orderNumber: o.orderNumber, invoiceNumber: o.invoiceNumber, grandTotal: o.grandTotal }));
    if (canReuse) {
      return res.json({
        payment: { providerOrderId: existingProviderOrderId, amount: combinedTotal, currency },
        keyId: process.env.RAZORPAY_KEY_ID,
        orders: orderSummaries,
      });
    }

    const rzpOrder = await createRazorpayOrder({
      amount: combinedTotal,
      currency,
      orderId: orders.map((o) => o.id).join(','),
      orderNumber: orders.map((o) => o.orderNumber).join(','),
    });

    await Promise.all(orders.map((o) => prisma.payment.upsert({
      where: { orderId: o.id },
      update: { providerOrderId: rzpOrder.id, amount: o.grandTotal, currency: o.currency, status: 'REQUIRES_PAYMENT' },
      create: { orderId: o.id, providerOrderId: rzpOrder.id, amount: o.grandTotal, currency: o.currency, status: 'REQUIRES_PAYMENT' },
    })));

    res.json({
      payment: { providerOrderId: rzpOrder.id, amount: combinedTotal, currency },
      keyId: process.env.RAZORPAY_KEY_ID,
      orders: orderSummaries,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/payments/:orderId/confirm
 * Called by the frontend immediately after Razorpay Checkout's handler fires.
 * Verifies the HMAC SHA256 signature Razorpay returns before trusting the
 * client's "payment succeeded" claim. The webhook remains the authoritative
 * source of truth in case this call is skipped (e.g. tab closed).
 */
async function confirmPayment(req, res, next) {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing Razorpay payment fields' });
    }

    const valid = verifyPaymentSignature({ razorpay_order_id, razorpay_payment_id, razorpay_signature });
    if (!valid) return res.status(400).json({ error: 'Invalid payment signature' });

    const payment = await prisma.payment.findFirst({ where: { orderId: req.params.orderId, providerOrderId: razorpay_order_id } });
    if (!payment) return res.status(404).json({ error: 'No matching payment found for this order' });

    if (payment.status !== 'SUCCEEDED') {
      await markOrdersPaidForProviderOrder(razorpay_order_id, { providerPaymentId: razorpay_payment_id, method: 'razorpay' });
    }

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/payments/webhook (Razorpay webhook — raw body required, see index.js)
 * Marks the payment/order as PAID/FAILED once Razorpay confirms the event.
 * This is the source of truth for payment status — never trust the client
 * confirm call alone.
 */
async function handleWebhook(req, res, next) {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const valid = verifyWebhookSignature(req.body, signature);
    if (!valid) return res.status(400).json({ error: 'Invalid webhook signature' });

    const event = JSON.parse(req.body);

    if (event.event === 'payment.captured') {
      const entity = event.payload.payment.entity;
      // entity.order_id (Razorpay's own field) rather than notes.orderId —
      // works uniformly whether this Razorpay order covers one Comonn order
      // or several combined into one payment (see createCombinedOrder).
      if (entity.order_id) {
        await markOrdersPaidForProviderOrder(entity.order_id, {
          providerPaymentId: entity.id,
          rawWebhookPayload: event,
          method: entity.method,
        });
        // Box Storage payments live entirely outside Payment/Order (see
        // boxBooking.controller.js) — providerOrderId is globally unique
        // (assigned by Razorpay), so this can never collide with the order
        // lookup above; it's just an additive branch for the other kind of
        // payment this same webhook now needs to cover.
        const boxPayment = await prisma.boxPayment.findUnique({ where: { providerOrderId: entity.order_id } });
        if (boxPayment) await markBoxBookingPaid(entity.order_id, entity.id);
        // Same additive-branch pattern for an order-balance top-up (see
        // createBalanceOrder) — providerOrderId is globally unique, so
        // this never collides with the lookups above.
        const balancePayment = await prisma.balancePayment.findUnique({ where: { providerOrderId: entity.order_id } });
        if (balancePayment) {
          await markBalancePaymentByProviderOrderId(entity.order_id, {
            providerPaymentId: entity.id,
            rawWebhookPayload: event,
            method: entity.method,
          });
        }
      }
    }

    if (event.event === 'payment.failed') {
      const entity = event.payload.payment.entity;
      if (entity.order_id) {
        await prisma.payment.updateMany({
          where: { providerOrderId: entity.order_id },
          data: { status: 'FAILED', rawWebhookPayload: event },
        });
      }
    }

    // Merchant consolidated invoice paid via its Razorpay Payment Link
    // (see merchantInvoiceGenerator.js) — separate from the order-level
    // payment.captured event above, since a payment link isn't tied to a
    // single Comonn order/Razorpay order.
    if (event.event === 'payment_link.paid') {
      const linkEntity = event.payload.payment_link.entity;
      await prisma.merchantInvoice.updateMany({
        where: { paymentLinkId: linkEntity.id, status: 'UNPAID' },
        data: { status: 'PAID', paymentMethod: 'razorpay_link', paidAt: new Date() },
      });
    }

    res.json({ received: true });
  } catch (err) {
    next(err);
  }
}

/** GET /api/payments/:orderId — poll payment status (used by frontend after Checkout) */
async function getPaymentStatus(req, res, next) {
  try {
    const payment = await prisma.payment.findUnique({ where: { orderId: req.params.orderId } });
    if (!payment) return res.status(404).json({ error: 'No payment found for this order' });
    res.json({ payment });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/payments/:orderId/balance?providerOrderId=... — poll a specific
 * top-up's status (used by the frontend the same way getPaymentStatus is
 * for the original payment). Scoped by providerOrderId, not just orderId,
 * since an order can have more than one BalancePayment over time.
 */
async function getBalancePaymentStatus(req, res, next) {
  try {
    const { providerOrderId } = req.query;
    if (!providerOrderId) return res.status(400).json({ error: 'providerOrderId is required' });
    const payment = await prisma.balancePayment.findFirst({ where: { orderId: req.params.orderId, providerOrderId } });
    if (!payment) return res.status(404).json({ error: 'No balance payment found for this order' });
    res.json({ payment });
  } catch (err) {
    next(err);
  }
}

/**
 * Confirms one order for pickup with cash instead of an online payment —
 * no Razorpay involved. Used both for the original "not sure, book pickup"
 * flow (price unknown, amount collected is whatever the courier assesses
 * in person — Payment.amount stays 0 since there's nothing to quote yet)
 * and, now, for a normally-priced order where the customer simply chose to
 * pay cash at pickup instead of online (Payment.amount is the real,
 * already-known grandTotal — the rider knows exactly what to collect).
 * Same DG/OTP gates as the online flow either way.
 */
async function confirmOrderCash(order) {
  if (!PAYABLE_STATUSES.includes(order.status)) {
    const err = new Error(`Order ${order.orderNumber} is not awaiting payment (status: ${order.status})`);
    err.status = 409;
    throw err;
  }
  if (!order.dgAcknowledged) {
    const err = new Error(`Please acknowledge the dangerous goods declaration for order ${order.orderNumber} first`);
    err.status = 409;
    throw err;
  }
  if (!order.otpVerifiedAt) {
    const err = new Error('Please verify your email before proceeding to payment');
    err.status = 409;
    throw err;
  }

  const amount = order.pricingPending ? 0 : order.grandTotal;
  await prisma.payment.upsert({
    where: { orderId: order.id },
    update: { provider: 'cash', method: 'cash', amount, currency: order.currency, status: 'CASH_PENDING' },
    create: { orderId: order.id, provider: 'cash', method: 'cash', amount, currency: order.currency, status: 'CASH_PENDING' },
  });

  // Distinct from PAID: no money has actually changed hands yet — cash is
  // only collected at pickup (either the courier's in-person weight/price
  // assessment, for a pricingPending order, or simply handing over the
  // already-known grandTotal). Tracking number is just the order number —
  // one identifier for the customer to remember instead of two
  // unrelated-looking ones.
  const { count } = await prisma.order.updateMany({
    where: { id: order.id, status: { in: PAYABLE_STATUSES } },
    data: { status: 'PICKUP_CONFIRMED', trackingNumber: order.orderNumber },
  });
  if (count > 0) {
    const note = order.pricingPending
      ? 'Cash pickup booking confirmed — amount to be collected at pickup'
      : `Cash pickup booking confirmed — ₹${Number(order.grandTotal).toFixed(2)} to be collected at pickup`;
    await prisma.trackingEvent.create({ data: { orderId: order.id, status: 'PICKUP_CONFIRMED', note } });
    notifyOrderStatusChange(order.id, 'PICKUP_CONFIRMED');
  }

  return prisma.order.findUnique({ where: { id: order.id }, include: { payment: true } });
}

/**
 * POST /api/payments/:orderId/cash
 */
async function confirmCashBooking(req, res, next) {
  try {
    const order = await prisma.order.findUnique({ where: { id: req.params.orderId } });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const updated = await confirmOrderCash(order);
    res.json({ order: updated });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
}

/**
 * POST /api/payments/:orderId/cash-paid — ADMIN/STAFF only. Distinct from
 * confirmCashBooking above: that one defers collection to pickup
 * (CASH_PENDING, status stays PICKUP_CONFIRMED); this is for when the
 * customer paid cash in person right now — e.g. a walk-in, or staff
 * editing an order while the customer is still there — so it goes straight
 * to PAID, the same end state a completed Razorpay payment reaches in
 * markOrdersPaidForProviderOrder above.
 */
async function confirmCashPaidNow(req, res, next) {
  try {
    const order = await prisma.order.findUnique({ where: { id: req.params.orderId } });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!PAYABLE_STATUSES.includes(order.status)) {
      return res.status(409).json({ error: `Order ${order.orderNumber} is not awaiting payment (status: ${order.status})` });
    }
    if (order.pricingPending) {
      return res.status(409).json({ error: 'This order has no fixed price yet — use "Confirm — pay cash at pickup" instead.' });
    }
    if (!order.dgAcknowledged) {
      return res.status(409).json({ error: 'Please acknowledge the dangerous goods declaration first' });
    }
    if (!order.otpVerifiedAt) {
      return res.status(409).json({ error: 'Please verify your email before proceeding to payment' });
    }

    await prisma.payment.upsert({
      where: { orderId: order.id },
      update: { provider: 'cash', method: 'cash', amount: order.grandTotal, currency: order.currency, status: 'SUCCEEDED' },
      create: { orderId: order.id, provider: 'cash', method: 'cash', amount: order.grandTotal, currency: order.currency, status: 'SUCCEEDED' },
    });

    const { count } = await prisma.order.updateMany({
      where: { id: order.id, status: { in: PAYABLE_STATUSES } },
      data: { status: 'PAID', trackingNumber: order.orderNumber },
    });
    if (count > 0) {
      await prisma.trackingEvent.create({
        data: { orderId: order.id, status: 'PAID', note: `Cash payment of ₹${Number(order.grandTotal).toFixed(2)} collected and confirmed by staff` },
      });
      notifyOrderStatusChange(order.id, 'PAID');
      await awardReferralRewardIfEligible(order);
    }

    const updated = await prisma.order.findUnique({ where: { id: order.id }, include: { payment: true } });
    res.json({ order: updated });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
}

/**
 * GET /api/payments/:orderId/upi-qr — the QR + VPA to show on the Payment
 * page's UPI tab. Amount is baked into the QR (am= param) so the customer's
 * UPI app pre-fills it — same reasoning as a Razorpay Checkout amount being
 * fixed, not editable. Needs a known price, same as confirmCashPaidNow's
 * own pricingPending gate — nothing to put on a QR for an unpriced pickup
 * booking.
 */
async function getUpiQrInfo(req, res, next) {
  try {
    if (!COMPANY_UPI_VPA) return res.status(500).json({ error: 'UPI payments are not configured yet.' });
    const order = await prisma.order.findUnique({ where: { id: req.params.orderId } });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!PAYABLE_STATUSES.includes(order.status)) {
      return res.status(409).json({ error: `Order ${order.orderNumber} is not awaiting payment (status: ${order.status})` });
    }
    if (order.pricingPending) {
      return res.status(409).json({ error: 'This order has no fixed price yet — use cash at pickup instead.' });
    }

    // Read-only preview of what wallet balance would leave owing — never
    // actually deducts (that only happens for real in confirmUpiQrPayment,
    // at the moment the customer actually submits payment, same timing
    // createOrder's Razorpay path uses). If walletAmountUsed is already
    // set from an earlier attempt (e.g. the customer toggled "use wallet"
    // on the card/UPI Razorpay tab, then switched to this tab), that
    // committed amount is used as-is — it can't be un-deducted.
    const alreadyApplied = Number(order.walletAmountUsed || 0);
    let previewWalletAmount = alreadyApplied;
    if (req.query.useWallet === 'true' && alreadyApplied === 0 && order.userId) {
      const walletUser = await prisma.user.findUnique({ where: { id: order.userId }, select: { walletBalance: true } });
      previewWalletAmount = round2(Math.min(Number(walletUser?.walletBalance || 0), Number(order.grandTotal)));
    }
    const remainingAmount = round2(Number(order.grandTotal) - previewWalletAmount);

    const amount = remainingAmount.toFixed(2);
    const upiUri = `upi://pay?pa=${encodeURIComponent(COMPANY_UPI_VPA)}&pn=${encodeURIComponent(COMPANY_UPI_PAYEE_NAME)}&am=${amount}&cu=${order.currency}&tn=${encodeURIComponent(`Order ${order.orderNumber}`)}`;
    const qrDataUrl = remainingAmount > 0 ? await QRCode.toDataURL(upiUri, { margin: 1, width: 280 }) : null;

    res.json({ vpa: COMPANY_UPI_VPA, payeeName: COMPANY_UPI_PAYEE_NAME, amount: Number(amount), walletAmountUsed: previewWalletAmount, currency: order.currency, qrDataUrl });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/payments/:orderId/upi-qr (multipart/form-data: referenceId
 * required, `attachment` file optional) — customer submits proof of having
 * already paid via the QR above. Leaves the order in the exact same
 * PICKUP_CONFIRMED / "awaiting verification" state confirmOrderCash does
 * for a cash booking — Payment.status UPI_PENDING (not SUCCEEDED) is what
 * actually gates it, not the order status, so staff still have to verify
 * via confirmUpiQrPaidVerified below before anything treats this as paid.
 */
async function confirmUpiQrPayment(req, res, next) {
  uploadUpiProof(req, res, async (uploadErr) => {
    if (uploadErr) return res.status(400).json({ error: uploadErr.message });
    try {
      const referenceId = req.body.referenceId?.trim();
      if (!referenceId) return res.status(400).json({ error: 'A UPI reference/UTR number is required.' });

      const order = await prisma.order.findUnique({ where: { id: req.params.orderId } });
      if (!order) return res.status(404).json({ error: 'Order not found' });
      if (!PAYABLE_STATUSES.includes(order.status)) {
        return res.status(409).json({ error: `Order ${order.orderNumber} is not awaiting payment (status: ${order.status})` });
      }
      if (order.pricingPending) {
        return res.status(409).json({ error: 'This order has no fixed price yet — use cash at pickup instead.' });
      }
      if (!order.dgAcknowledged) {
        return res.status(409).json({ error: `Please acknowledge the dangerous goods declaration for order ${order.orderNumber} first` });
      }
      if (!order.otpVerifiedAt) {
        return res.status(409).json({ error: 'Please verify your email before proceeding to payment' });
      }

      // Real wallet deduction happens here, not in getUpiQrInfo's preview —
      // same "deduct at the moment payment is actually committed" timing
      // createOrder uses for Razorpay.
      const { remainingAmount } = await applyWalletIfRequested(order, req.body.useWallet === 'true');
      if (remainingAmount <= 0) {
        const { count: walletCount } = await prisma.order.updateMany({
          where: { id: order.id, status: { in: PAYABLE_STATUSES } },
          data: { status: 'PAID', trackingNumber: order.orderNumber },
        });
        if (walletCount > 0) {
          await prisma.trackingEvent.create({ data: { orderId: order.id, status: 'PAID', note: 'Paid in full using wallet balance' } });
          notifyOrderStatusChange(order.id, 'PAID');
          const paidOrder = await prisma.order.findUnique({ where: { id: order.id } });
          await awardReferralRewardIfEligible(paidOrder);
        }
        const updated = await prisma.order.findUnique({ where: { id: order.id }, include: { payment: true } });
        return res.json({ order: updated });
      }

      await prisma.payment.upsert({
        where: { orderId: order.id },
        update: {
          provider: 'upi_qr', method: 'upi_qr', amount: remainingAmount, currency: order.currency, status: 'UPI_PENDING',
          referenceId, attachmentName: req.file?.originalname || null, attachmentMime: req.file?.mimetype || null, attachmentData: req.file?.buffer || null,
        },
        create: {
          orderId: order.id, provider: 'upi_qr', method: 'upi_qr', amount: remainingAmount, currency: order.currency, status: 'UPI_PENDING',
          referenceId, attachmentName: req.file?.originalname || null, attachmentMime: req.file?.mimetype || null, attachmentData: req.file?.buffer || null,
        },
      });

      const { count } = await prisma.order.updateMany({
        where: { id: order.id, status: { in: PAYABLE_STATUSES } },
        data: { status: 'PICKUP_CONFIRMED', trackingNumber: order.orderNumber },
      });
      if (count > 0) {
        await prisma.trackingEvent.create({
          data: { orderId: order.id, status: 'PICKUP_CONFIRMED', note: `UPI payment of ₹${remainingAmount.toFixed(2)} submitted for verification — ref ${referenceId}` },
        });
        notifyOrderStatusChange(order.id, 'PICKUP_CONFIRMED');
      }

      const updated = await prisma.order.findUnique({ where: { id: order.id }, include: { payment: true } });
      res.json({ order: updated });
    } catch (err) {
      next(err);
    }
  });
}

/**
 * POST /api/payments/:orderId/upi-qr/verify — ADMIN/STAFF/ACCOUNTS only.
 * Staff checked the referenceId (+ screenshot, if any) against the real
 * bank statement and confirm the money actually arrived — only then does
 * this flip to PAID, same end state a completed Razorpay payment or
 * confirmCashPaidNow reaches. Gated on Payment.status itself (not just
 * order.status) so this can't be called twice and double-award a referral.
 */
async function confirmUpiQrPaidVerified(req, res, next) {
  try {
    const order = await prisma.order.findUnique({ where: { id: req.params.orderId }, include: { payment: true } });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (order.payment?.method !== 'upi_qr' || order.payment?.status !== 'UPI_PENDING') {
      return res.status(409).json({ error: 'This order has no UPI payment awaiting verification.' });
    }

    await prisma.payment.update({ where: { orderId: order.id }, data: { status: 'SUCCEEDED' } });

    const { count } = await prisma.order.updateMany({
      where: { id: order.id, status: { not: 'PAID' } },
      data: { status: 'PAID' },
    });
    if (count > 0) {
      await prisma.trackingEvent.create({
        data: { orderId: order.id, status: 'PAID', note: `UPI payment of ₹${Number(order.payment.amount).toFixed(2)} verified by staff (ref ${order.payment.referenceId})` },
      });
      notifyOrderStatusChange(order.id, 'PAID');
      await awardReferralRewardIfEligible(order);
    }

    const updated = await prisma.order.findUnique({ where: { id: order.id }, include: { payment: true } });
    res.json({ order: updated });
  } catch (err) {
    next(err);
  }
}

/** GET /api/payments/:orderId/upi-qr/attachment — ADMIN/STAFF/ACCOUNTS only, the screenshot a customer attached as payment proof. */
async function downloadUpiAttachment(req, res, next) {
  try {
    const payment = await prisma.payment.findUnique({ where: { orderId: req.params.orderId } });
    if (!payment?.attachmentData) return res.status(404).json({ error: 'No attachment on this payment' });
    res.setHeader('Content-Type', payment.attachmentMime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${payment.attachmentName || 'payment-proof'}"`);
    res.send(payment.attachmentData);
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/payments/combined/cash
 * Same "several saved bookings paid together" grouping as
 * createCombinedOrder, except there's no Razorpay order to share — cash is
 * collected per-order at pickup, so this just confirms every order in the
 * list via confirmOrderCash in turn. Picking Cash for a multi-booking
 * session applies to the whole session (every saved booking goes to cash),
 * not a per-order choice — keeps the pickup visit a single consistent
 * "cash due" collection for the rider instead of a mix of paid/unpaid.
 */
async function confirmCombinedCashBooking(req, res, next) {
  try {
    const { orderIds } = req.body;
    if (!Array.isArray(orderIds) || orderIds.length < 2) {
      return res.status(400).json({ error: 'At least two orderIds are required for a combined cash booking' });
    }
    let orders = await prisma.order.findMany({ where: { id: { in: orderIds } } });
    if (orders.length !== orderIds.length) {
      return res.status(404).json({ error: 'One or more orders were not found' });
    }

    // DG acknowledgment + OTP verification only ever happen once per
    // session, on whichever order the customer actually completed them on
    // (Details/Payment only ask once, not per saved booking) — propagate
    // to the rest of the group exactly like createCombinedOrder's Razorpay
    // path already does, so confirmOrderCash below doesn't reject every
    // sibling order for a declaration the customer already made. Same for
    // pickupDate: the other orders in the group never individually visit
    // a pickup-date step, so inherit the verified order's.
    const verified = orders.find((o) => o.dgAcknowledged && o.otpVerifiedAt);
    if (!verified) {
      return res.status(409).json({ error: 'Please acknowledge the dangerous goods declaration and verify your email first' });
    }
    const needsCatchUpIds = orders.filter((o) => o.id !== verified.id && (!o.dgAcknowledged || !o.otpVerifiedAt)).map((o) => o.id);
    if (needsCatchUpIds.length) {
      await prisma.order.updateMany({
        where: { id: { in: needsCatchUpIds } },
        data: { dgAcknowledged: true, otpVerifiedAt: verified.otpVerifiedAt, otpEmail: verified.otpEmail },
      });
    }
    const noPickupDateIds = orders.filter((o) => o.id !== verified.id && !o.pickupDate).map((o) => o.id);
    if (verified.pickupDate && noPickupDateIds.length) {
      await prisma.order.updateMany({ where: { id: { in: noPickupDateIds } }, data: { pickupDate: verified.pickupDate } });
    }
    if (needsCatchUpIds.length || (verified.pickupDate && noPickupDateIds.length)) {
      orders = await prisma.order.findMany({ where: { id: { in: orderIds } } });
    }

    const updated = [];
    for (const order of orders) {
      updated.push(await confirmOrderCash(order));
    }
    res.json({ orders: updated });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
}

// ------------------------------------------------------------
// Balance top-up payments — for when staff edit an order that's already
// been paid once (weight/qty/etc changed via "Edit order") and the price
// goes up. Kept on a separate BalancePayment table rather than the 1:1
// Payment record (see schema.prisma) so the original checkout payment
// stays a clean, untouched record, and an order can be topped up more
// than once over time.

/**
 * POST /api/payments/:orderId/balance-order — same public, order-id-scoped
 * trust model as createOrder/getOrderForPayment: reachable by staff
 * (initiating from the admin Payment page) or the customer themselves via
 * a shared /pay/:orderId link. Not gated by PAYABLE_STATUSES — that's only
 * for an order's first payment; this fires whenever there's a genuine
 * balance due, regardless of how far the order has otherwise progressed.
 */
async function createBalanceOrder(req, res, next) {
  try {
    const order = await prisma.order.findUnique({
      where: { id: req.params.orderId },
      include: { payment: true, balancePayments: true },
    });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const amountPaid = totalPaidForOrder(order);
    const balance = round2(Number(order.grandTotal) - amountPaid);
    if (balance <= 0) return res.status(409).json({ error: 'No balance due on this order.' });

    // Reuse an existing unpaid top-up for this exact amount rather than
    // creating duplicates (same idea as createOrder above).
    const existing = order.balancePayments.find((p) => p.status === 'REQUIRES_PAYMENT' && Number(p.amount) === balance);
    if (existing) {
      return res.json({ payment: existing, keyId: process.env.RAZORPAY_KEY_ID, balance });
    }

    const rzpOrder = await createRazorpayOrder({
      amount: balance,
      currency: order.currency,
      orderId: order.id,
      orderNumber: `${order.orderNumber}-BAL`,
    });

    const balancePayment = await prisma.balancePayment.create({
      data: { orderId: order.id, providerOrderId: rzpOrder.id, amount: balance, currency: order.currency, status: 'REQUIRES_PAYMENT' },
    });

    res.json({ payment: balancePayment, keyId: process.env.RAZORPAY_KEY_ID, balance });
  } catch (err) {
    next(err);
  }
}

/** Idempotent — shared by confirmBalancePayment and the webhook's BalancePayment branch. */
async function markBalancePaymentByProviderOrderId(providerOrderId, extra = {}) {
  const balancePayment = await prisma.balancePayment.findUnique({ where: { providerOrderId } });
  if (!balancePayment || balancePayment.status === 'SUCCEEDED') return;

  await prisma.balancePayment.update({
    where: { id: balancePayment.id },
    data: { status: 'SUCCEEDED', ...extra },
  });

  // No TrackingEvent or OrderComment here: OrderComment.authorId is a
  // required real User — there's no human author for an automated online
  // payment (many orders are guest checkouts with no linked account at
  // all), and a TrackingEvent would need a status value, which would
  // either duplicate the order's current one on the customer's public
  // tracking timeline or invent a status that doesn't exist. The
  // BalancePayment row itself, reflected immediately in the order's
  // updated Paid/To-pay figures, is the record of what happened.
}

/** POST /api/payments/:orderId/balance-confirm — same signature-verification pattern as confirmPayment. */
async function confirmBalancePayment(req, res, next) {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing Razorpay payment fields' });
    }
    const valid = verifyPaymentSignature({ razorpay_order_id, razorpay_payment_id, razorpay_signature });
    if (!valid) return res.status(400).json({ error: 'Invalid payment signature' });

    const balancePayment = await prisma.balancePayment.findFirst({ where: { orderId: req.params.orderId, providerOrderId: razorpay_order_id } });
    if (!balancePayment) return res.status(404).json({ error: 'No matching balance payment found for this order' });

    if (balancePayment.status !== 'SUCCEEDED') {
      await markBalancePaymentByProviderOrderId(razorpay_order_id, { providerPaymentId: razorpay_payment_id, method: 'razorpay' });
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/payments/:orderId/balance-manual — ADMIN/STAFF only. Records a
 * balance collected outside Razorpay (staff took a phone call, customer
 * paid by UPI/bank transfer directly, cash, etc). No signature to verify
 * here — the record just is what staff say it is, same trust level as
 * manually setting an order to PAID via the status dropdown.
 */
async function markBalancePaymentManual(req, res, next) {
  try {
    const { method } = req.body;
    if (!method?.trim()) return res.status(400).json({ error: 'method is required (e.g. "Phone/UPI", "Bank transfer", "Cash")' });

    const order = await prisma.order.findUnique({
      where: { id: req.params.orderId },
      include: { payment: true, balancePayments: true },
    });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const amountPaid = totalPaidForOrder(order);
    const balance = round2(Number(order.grandTotal) - amountPaid);
    if (balance <= 0) return res.status(409).json({ error: 'No balance due on this order.' });

    await prisma.balancePayment.create({
      data: { orderId: order.id, provider: 'manual', amount: balance, currency: order.currency, status: 'SUCCEEDED', method: method.trim() },
    });
    await prisma.orderComment.create({
      data: {
        orderId: order.id,
        authorId: req.user.id,
        body: `Additional payment of ₹${balance.toFixed(2)} recorded as received via ${method.trim()}. Order now fully settled.`,
      },
    });

    res.json({ ok: true, amountCollected: balance });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createOrder,
  createCombinedOrder,
  confirmPayment,
  handleWebhook,
  getPaymentStatus,
  confirmCashBooking,
  confirmCashPaidNow,
  confirmCombinedCashBooking,
  getUpiQrInfo,
  confirmUpiQrPayment,
  confirmUpiQrPaidVerified,
  downloadUpiAttachment,
  createBalanceOrder,
  confirmBalancePayment,
  markBalancePaymentManual,
  getBalancePaymentStatus,
  totalPaidForOrder,
};
