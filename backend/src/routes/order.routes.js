const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const { requireAuth, requireRole, requirePage, optionalAuth } = require('../middleware/auth');
const {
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
  applyPromo,
  getOrderForPayment,
  sendPaymentLinkEmail,
  issuePasswordSetLink,
  listLeads,
} = require('../controllers/order.controller');

// Prevents OTP-spam abuse (each call sends a real email / checks a guess).
// Keyed by order id, not IP — express-rate-limit's default IP key meant
// staff processing several walk-in bookings from the same office network
// shared one global 5-per-15-min budget across every customer's order, so
// one order's retries could silently block an unrelated order's OTP send.
const otpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 5, keyGenerator: (req) => req.params.id });

// Guest checkout allowed — optionalAuth attaches req.user if logged in
router.post('/', optionalAuth, createOrder);

router.get('/', requireAuth, listOrders);
router.get('/export', requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('orders'), exportOrders);
router.get('/summary', requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('accounts'), getOrdersSummary);
router.get('/delivery-airports', requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('orders'), listDeliveryAirports);
// Must come before the /:id catch-all below, or "leads" gets parsed as an order id.
router.get('/leads', requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('orders'), listLeads);
router.get('/:id', requireAuth, getOrder);
// Public, shareable payment-link entry point (see getOrderForPayment) —
// deliberately no auth: staff share this URL directly with the customer.
router.get('/:id/pay', getOrderForPayment);
router.post('/:id/cancel', requireAuth, cancelOrder);
router.patch('/:id/status', requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('orders'), updateOrderStatus);
router.patch('/:id/carrier', requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('orders', 'accounts'), updateOrderCarrier);
router.patch('/assign-driver', requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('orders'), assignDriver);
router.patch('/remove-driver', requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('orders'), removeDriver);
router.get('/:id/comments', requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('orders', 'accounts'), listOrderComments);
router.post('/:id/comments', requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('orders', 'accounts'), addOrderComment);

// Payment-page pre-payment steps — guest checkout allowed
router.patch('/:id/details', optionalAuth, updateOrderDetails);
router.patch('/:id/addons', optionalAuth, updateAddons);
router.post('/:id/send-otp', otpLimiter, optionalAuth, sendOtp);
router.post('/:id/verify-otp', otpLimiter, optionalAuth, verifyOtp);
router.post('/:id/promo', optionalAuth, applyPromo);
router.post('/:id/send-payment-link-email', otpLimiter, requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('orders', 'accounts'), sendPaymentLinkEmail);
// Public, order-id-scoped (see issuePasswordSetLink) — lets the just-finished
// Labels page send a guest straight into "create password" without an
// email round-trip.
router.post('/:id/password-set-link', otpLimiter, issuePasswordSetLink);

module.exports = router;
