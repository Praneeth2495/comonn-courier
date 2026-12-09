require('dotenv').config();
const Sentry = require('@sentry/node');
// Lightweight error-only monitoring — no performance tracing
// (tracesSampleRate unset) to stay within the free tier. No-ops entirely
// if SENTRY_DSN isn't set (e.g. local dev without a .env entry for it).
if (process.env.SENTRY_DSN) {
  Sentry.init({ dsn: process.env.SENTRY_DSN, environment: process.env.NODE_ENV || 'production' });
}
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const path = require('path');

const { errorHandler, notFound } = require('./middleware/errorHandler');
const { handleWebhook } = require('./controllers/payment.controller');
const { verifyWebhook: verifyWhatsappWebhook, handleWebhookEvent: handleWhatsappWebhook } = require('./controllers/whatsapp.controller');
const { handleGupshupWebhook } = require('./controllers/whatsappInbox.controller');
const { attachVoiceWebSocketServer } = require('./services/voiceAgent');

const authRoutes = require('./routes/auth.routes');
const quoteRoutes = require('./routes/quote.routes');
const orderRoutes = require('./routes/order.routes');
const paymentRoutes = require('./routes/payment.routes');
const labelRoutes = require('./routes/label.routes');
const trackingRoutes = require('./routes/tracking.routes');
const adminRoutes = require('./routes/admin.routes');
const addressRoutes = require('./routes/address.routes');
const driverRoutes = require('./routes/driver.routes');
const inventoryRoutes = require('./routes/inventory.routes');
const batchRoutes = require('./routes/batch.routes');
const locationRoutes = require('./routes/location.routes');
const contactRoutes = require('./routes/contact.routes');
const v1Routes = require('./routes/v1.routes');
const merchantAdminRoutes = require('./routes/merchant.routes');
const partyInvoiceRoutes = require('./routes/partyInvoice.routes');
const customsClientRoutes = require('./routes/customsClient.routes');
const subContractorRoutes = require('./routes/subContractor.routes');
const assetRoutes = require('./routes/asset.routes');
const bookingFeedRoutes = require('./routes/bookingFeed.routes');
const attendanceRoutes = require('./routes/attendance.routes');
const boxBookingRoutes = require('./routes/boxBooking.routes');
const hubRoutes = require('./routes/hub.routes');
const manifestRegionRoutes = require('./routes/manifestRegion.routes');
const manifestRoutes = require('./routes/manifest.routes');
const loadSheetRoutes = require('./routes/loadSheet.routes');
const onboardingInviteRoutes = require('./routes/onboardingInvite.routes');
const subContractorInviteRoutes = require('./routes/subContractorInvite.routes');
const walletRoutes = require('./routes/wallet.routes');
const whatsappRoutes = require('./routes/whatsapp.routes');
const postcodeSuggestionRoutes = require('./routes/postcodeSuggestion.routes');
const postcodeZoneRoutes = require('./routes/postcodeZone.routes');
const serviceableStateRoutes = require('./routes/serviceableState.routes');
const supportCallRoutes = require('./routes/supportCall.routes');
const { startDriverAutoUnassignJob } = require('./services/driverAutoUnassign');
const { startAccountSetupFollowupJob } = require('./services/accountSetupFollowup');
const { startMerchantInvoiceGenerationJob } = require('./services/merchantInvoiceGenerator');
const { startPartyInvoiceRecurrenceJob } = require('./services/partyInvoiceRecurrence');
const { startBoxBookingExpiryJob } = require('./services/boxBookingExpiry');
const { startDailyOrderSummaryJob } = require('./services/dailyOrderSummary');
const { startPendingOrderReminderJob } = require('./services/pendingOrderReminder');

const app = express();

// Railway puts exactly one reverse proxy in front of the app — trusting
// that single hop (not `true`, which would trust the whole chain) is what
// lets express-rate-limit read X-Forwarded-For safely without becoming
// spoofable by a client-supplied header.
app.set('trust proxy', 1);

app.use(helmet());
app.use(cors({ origin: process.env.CLIENT_ORIGIN?.split(',') || '*', credentials: true }));
app.use(morgan('dev'));

// Razorpay webhook needs the RAW body for signature verification, so it must
// be mounted BEFORE express.json() and must not be JSON-parsed.
app.post('/api/payments/webhook', express.raw({ type: 'application/json' }), handleWebhook);

// Meta WhatsApp Cloud API webhook — GET is Meta's one-time verification
// handshake (query params only, no body); POST delivers events and needs
// the RAW body for signature verification, same reasoning as Razorpay above.
app.get('/api/whatsapp/webhook', verifyWhatsappWebhook);
app.post('/api/whatsapp/webhook', express.raw({ type: 'application/json' }), handleWhatsappWebhook);

app.use(express.json({ limit: '2mb' }));

// Gupshup's webhook — the actual BSP in use today (see whatsappService.js);
// unlike the Meta/Razorpay webhooks above, Gupshup doesn't sign its
// payloads here, so this is mounted after express.json() like any normal
// route instead of needing the raw body.
app.post('/api/whatsapp/gupshup-webhook', handleGupshupWebhook);
// Gupshup's "Add Webhook" dashboard form appears to probe the URL with a
// plain GET before accepting it — this route previously only handled POST,
// so that probe 404'd and the dashboard rejected the URL as "invalid".
app.get('/api/whatsapp/gupshup-webhook', (req, res) => res.sendStatus(200));

// Basic rate limiting on the public quote endpoint to prevent scraping/abuse.
// Max is env-overridable (defaults to 60, unchanged from before) so a
// load-testing environment can raise it to observe the backend/DB's real
// capacity instead of this intentional per-IP guard rail — never meant to
// be raised in production.
const quoteLimiter = rateLimit({ windowMs: 60 * 1000, max: Number(process.env.QUOTE_RATE_LIMIT_MAX) || 60 });
app.use('/api/quote', quoteLimiter);

app.get('/health', (req, res) => res.json({ ok: true, service: 'comonn-backend', commit: process.env.RAILWAY_GIT_COMMIT_SHA || null }));

app.use('/api/auth', authRoutes);
app.use('/api/quote', quoteRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/labels', labelRoutes);
app.use('/api/track', trackingRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/onboarding-invite', onboardingInviteRoutes);
app.use('/api/public/sub-contractor-invite', subContractorInviteRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/addresses', addressRoutes);
app.use('/api/driver', driverRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/batches', batchRoutes);
app.use('/api/locations', locationRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/v1', v1Routes);
app.use('/api/admin/merchants', merchantAdminRoutes);
app.use('/api/admin/party-invoices', partyInvoiceRoutes);
app.use('/api/admin/customs-clients', customsClientRoutes);
app.use('/api/admin/sub-contractors', subContractorRoutes);
app.use('/api/admin/assets', assetRoutes);
app.use('/api/public/booking-feed', bookingFeedRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/box-bookings', boxBookingRoutes);
app.use('/api/admin/hubs', hubRoutes);
app.use('/api/admin/manifest-regions', manifestRegionRoutes);
app.use('/api/admin/postcode-suggestions', postcodeSuggestionRoutes);
app.use('/api/admin/postcode-zones', postcodeZoneRoutes);
app.use('/api/admin/serviceable-states', serviceableStateRoutes);
app.use('/api/admin/support-calls', supportCallRoutes);
app.use('/api/admin/manifests', manifestRoutes);
app.use('/api/admin/loadsheets', loadSheetRoutes);
app.use('/api/admin/whatsapp', whatsappRoutes);

// Static download of generated label PDFs (also served explicitly via
// /api/labels/:orderId/download for access-controlled downloads)
app.use('/labels', express.static(path.join(__dirname, '../storage/labels')));

// Reports any error thrown/forwarded by a route handler to Sentry before
// it reaches our own errorHandler below (which still sends the response —
// this only observes, doesn't change behavior). No-ops if Sentry wasn't
// initialized (no SENTRY_DSN).
if (process.env.SENTRY_DSN) {
  Sentry.setupExpressErrorHandler(app);
}

app.use(notFound);
app.use(errorHandler);

startDriverAutoUnassignJob();
startAccountSetupFollowupJob();
startMerchantInvoiceGenerationJob();
startPartyInvoiceRecurrenceJob();
startBoxBookingExpiryJob();
startDailyOrderSummaryJob();
startPendingOrderReminderJob();

const PORT = process.env.PORT || 4000;
const server = app.listen(PORT, () => {
  console.log(`Comonn backend listening on http://localhost:${PORT}`);
});

// The AI voice agent (Exotel AgentStream) connects as a plain WebSocket,
// not a normal HTTP request — this has to attach to the same underlying
// http.Server app.listen() already created, not a separate port, since
// that's the only thing Railway actually exposes.
attachVoiceWebSocketServer(server);

module.exports = app;
