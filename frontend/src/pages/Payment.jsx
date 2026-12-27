import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import client from '../api/client';
import { useBooking } from '../api/BookingContext';
import { useAuth } from '../api/AuthContext';
import Stepper from '../components/Stepper';
import { getCountryName } from '../utils/countryNames';
import { razorpayAvailable, openRazorpayCheckout, loadRazorpayScript } from '../utils/razorpayCheckout';

// UNFINISHED: fresh order, not yet paid. PENDING_PAYMENT: a pickup-booking
// order staff have just priced, ready for actual payment. Both mean "still
// awaiting payment" for gating purposes here.
const PAYABLE_STATUSES = ['UNFINISHED', 'PENDING_PAYMENT'];

// Prefers live `payment`/`balancePayments` relations (present when this
// order came from GET /orders/:id or /orders/:id/pay) — falls back to the
// flat amountPaid/balance snapshot Details.jsx attaches right after an
// edit-and-resubmit round trip, where recomputeOrderTotals's response
// doesn't include those relations.
function computeAmountPaidAndBalance(order) {
  if (order.payment !== undefined || order.balancePayments !== undefined) {
    const original = order.payment?.status === 'SUCCEEDED' ? Number(order.payment.amount) : 0;
    const topUps = (order.balancePayments || [])
      .filter((p) => p.status === 'SUCCEEDED')
      .reduce((sum, p) => sum + Number(p.amount), 0);
    const amountPaid = Math.round((original + topUps) * 100) / 100;
    return { amountPaid, balance: Math.round((Number(order.grandTotal) - amountPaid) * 100) / 100 };
  }
  const amountPaid = Number(order.amountPaid || 0);
  const balance = order.balance !== undefined && order.balance !== null ? Number(order.balance) : Number(order.grandTotal) - amountPaid;
  return { amountPaid, balance };
}

// Label built client-side from the live {coverage, price} pairs fetched
// from /quote/warranty-tiers — same "₹25,000 cover — ₹300" / "— Free"
// format as before, just no longer a hardcoded list (see WarrantyTier in
// schema.prisma — admin-editable from Service Fees now).
function warrantyTierLabel(coverage, price) {
  const coverStr = `₹${coverage.toLocaleString('en-IN')} cover`;
  return price === 0 ? `${coverStr} — Free` : `${coverStr} — ₹${price.toLocaleString('en-IN')}`;
}

const DG_ITEMS = [
  ['🔋', 'Spare batteries'], ['🧪', 'Flammable liquids'], ['💨', 'Gases'], ['⚠️', 'Corrosives'],
  ['🔴', 'Oxygen'], ['📋', 'Miscellaneous'], ['💥', 'Explosives'], ['🦠', 'Infectious substances'],
  ['🧫', 'Oxidizing materials'], ['☠️', 'Toxic substances'], ['🧴', 'Organic peroxides'],
  ['🔥', 'Flammable solids'], ['🧲', 'Magnetized materials'], ['☢️', 'Radioactive materials'],
];

function nextPickupDates() {
  const out = [];
  const d = new Date();
  d.setDate(d.getDate() + 1);
  for (let i = 0; i < 7; i++) {
    out.push(d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

export default function Payment() {
  const { order: bookingOrder, savedBookings, setBooking, clearBooking } = useBooking();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [combinedSubmitting, setCombinedSubmitting] = useState(false);
  const [combinedResults, setCombinedResults] = useState(null);

  const [order, setOrder] = useState(bookingOrder);
  const [pickupDates] = useState(nextPickupDates);

  const [dgAcknowledged, setDgAcknowledged] = useState(false);
  const [showDgModal, setShowDgModal] = useState(false);
  const [warrantyCoverage, setWarrantyCoverage] = useState(10000);
  // Tracks the tier actually synced to the order, separate from the
  // dropdown's current selection — lets the button read "Add" the moment
  // the customer picks a different tier, rather than auto-applying it.
  const [appliedWarrantyCoverage, setAppliedWarrantyCoverage] = useState(10000);
  const [selectedAddons, setSelectedAddons] = useState([]);
  const [addonPricing, setAddonPricing] = useState({});
  const [warrantyTiers, setWarrantyTiers] = useState([]);
  const [pickupDate, setPickupDate] = useState(pickupDates[0]);
  const [hubId, setHubId] = useState('');
  const [hubs, setHubs] = useState([]);

  // Showing combinedResults swaps this whole page's content in place — no
  // route change, so App.jsx's global ScrollToTop (which only fires on
  // pathname change) never runs here. Without this, picking Cash while
  // scrolled down near the submit button left the confirmation screen
  // rendered starting mid-page instead of from its own top.
  useEffect(() => {
    if (combinedResults) window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [combinedResults]);

  useEffect(() => {
    client.get('/quote/addon-pricing').then(({ data }) => {
      const map = {};
      for (const a of data.addons) map[a.code] = a;
      setAddonPricing(map);
    }).catch(() => {});
    client.get('/quote/warranty-tiers').then(({ data }) => setWarrantyTiers(data.tiers)).catch(() => {});
    loadRazorpayScript().catch(() => {});
  }, []);

  // Only staff/admin/accounts ever see the "In store" pickup option (and
  // the hub it requires) — no need to fetch the hub list for a customer.
  useEffect(() => {
    if (!['ADMIN', 'STAFF', 'ACCOUNTS'].includes(user?.role)) return;
    client.get('/admin/hubs').then(({ data }) => setHubs(data.hubs.filter((h) => h.isActive))).catch(() => {});
  }, [user?.role]);

  const [otpEmail, setOtpEmail] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCodeInput, setOtpCodeInput] = useState('');
  const [otpVerified, setOtpVerified] = useState(false);
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpError, setOtpError] = useState('');

  const [promoInput, setPromoInput] = useState('');
  const [promoApplying, setPromoApplying] = useState(false);
  const [promoError, setPromoError] = useState('');

  const [payMethodTab, setPayMethodTab] = useState('card');
  const [useWallet, setUseWallet] = useState(false);
  const [splitAmount, setSplitAmount] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [linkCopied, setLinkCopied] = useState(false);
  const [sendLinkStatus, setSendLinkStatus] = useState('');
  const [paymentJustConfirmed, setPaymentJustConfirmed] = useState(false);

  // Direct-to-our-own-account UPI (company QR), single order only — not
  // offered on the combined multi-booking screen, where one QR/reference
  // couldn't map cleanly to several orders at once.
  const [upiQrInfo, setUpiQrInfo] = useState(null);
  const [upiQrError, setUpiQrError] = useState('');
  const [upiReferenceId, setUpiReferenceId] = useState('');
  const [upiAttachment, setUpiAttachment] = useState(null);
  const [upiSubmitting, setUpiSubmitting] = useState(false);

  // Balance top-up (an already-paid order's price went up after a staff
  // edit) — see the !PAYABLE_STATUSES.includes(order.status) branch below.
  const [balanceSubmitting, setBalanceSubmitting] = useState(false);
  const [balanceError, setBalanceError] = useState('');
  const [manualMethod, setManualMethod] = useState('Phone/UPI');
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [manualError, setManualError] = useState('');
  const [balanceJustSettled, setBalanceJustSettled] = useState(false);

  const didInitialSync = useRef(false);
  const addonsSeqRef = useRef(0);

  // While staff are on this same order screen after sending (or about to
  // send) a payment link, poll for the customer actually completing
  // payment elsewhere — so they see it confirmed here without needing to
  // navigate away and back. Stops as soon as the order moves past
  // "awaiting payment" (whether via this Razorpay webhook or any other
  // route, e.g. staff marking it paid manually).
  useEffect(() => {
    if (!['ADMIN', 'STAFF'].includes(user?.role)) return;
    if (!order?.id || !PAYABLE_STATUSES.includes(order.status)) return;
    const interval = setInterval(async () => {
      try {
        const { data } = await client.get(`/orders/${order.id}`);
        if (!PAYABLE_STATUSES.includes(data.order.status)) {
          setOrder(data.order);
          setPaymentJustConfirmed(true);
          clearInterval(interval);
        }
      } catch {
        // transient network error — just try again next tick
      }
    }, 10000);
    return () => clearInterval(interval);
  }, [order?.id, order?.status, user?.role]);

  // Sync default add-on state (free warranty tier, today's DG ack, first pickup date) to the order.
  async function syncDefaultAddons(orderId) {
    const seq = ++addonsSeqRef.current;
    try {
      const { data } = await client.patch(`/orders/${orderId}/addons`, {
        warrantyCoverage: 10000,
        addons: [],
        pickupDate: pickupDates[0],
        dgAcknowledged: false,
      });
      if (seq === addonsSeqRef.current) {
        setOrder(data.order);
        setAppliedWarrantyCoverage(10000);
      }
    } catch {
      // best-effort — the customer can still set these manually below
    }
  }

  useEffect(() => {
    if (!bookingOrder || didInitialSync.current) return;
    didInitialSync.current = true;
    setOtpEmail(bookingOrder.senderAddress?.email || bookingOrder.receiverAddress?.email || user?.email || '');
    // An order already past the payment step (edited by staff via "Edit
    // order") is shown as a read-only updated invoice further down — don't
    // reset its live add-ons/DG-ack back to defaults.
    if (!PAYABLE_STATUSES.includes(bookingOrder.status)) return;
    // Already prepped by staff (DG ack + add-ons + email verification done
    // before sending the customer a payment link) — load the real values
    // instead of resetting to defaults, so the customer visiting via that
    // link goes straight to order summary + payment, not back through DG/
    // add-ons/verification staff already handled.
    if (bookingOrder.otpVerifiedAt && bookingOrder.dgAcknowledged) {
      setDgAcknowledged(true);
      setOtpVerified(true);
      setOtpSent(true);
      if (bookingOrder.otpEmail) setOtpEmail(bookingOrder.otpEmail);
      if (bookingOrder.pickupDate) setPickupDate(bookingOrder.pickupDate);
      if (bookingOrder.hubId) setHubId(bookingOrder.hubId);
      return;
    }
    syncDefaultAddons(bookingOrder.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingOrder?.id]);

  // The DG/Add-ons/Verification cards are for staff to fill in while
  // preparing an order before sending the customer a payment link — once
  // that's done (dgAcknowledged + otpVerifiedAt both set) and it's the
  // customer viewing via that link (not staff themselves), skip straight
  // to order summary + payment options.
  const isPreppedForCustomer = Boolean(bookingOrder?.otpVerifiedAt && bookingOrder?.dgAcknowledged) && !['ADMIN', 'STAFF'].includes(user?.role);
  // Staff booking on a customer's behalf (walk-in/phone order) can mark the
  // parcel as dropped off in-store instead of picking a future pickup date.
  const isStaffUser = ['ADMIN', 'STAFF', 'ACCOUNTS'].includes(user?.role);

  // When paying for several saved bookings together (payableSavedBookings
  // below), warranty/add-on selection used to only ever PATCH the primary
  // `order` — the other bookings in the batch silently kept zero addons,
  // so e.g. picking ₹1,50,000 insurance or wrapping only charged it once
  // for the whole group instead of once per order. Broadcasting the same
  // selection to every order id in the batch fixes that; each order still
  // computes its own per-box quantity server-side (updateAddons reads that
  // order's own `items`), so cardboard/wrapping still scale correctly per
  // order, not just duplicated flatly. For a single (non-combined) booking
  // this is unchanged — targetIds is just [order.id].
  async function syncAddons(overrides) {
    const payload = {
      warrantyCoverage,
      addons: selectedAddons,
      pickupDate,
      dgAcknowledged,
      ...overrides,
    };
    const seq = ++addonsSeqRef.current;
    const targetIds = [order.id, ...(savedBookings || []).filter((b) => !b.pricingPending).map((b) => b.id)];
    const responses = await Promise.all(targetIds.map((id) => client.patch(`/orders/${id}/addons`, payload)));
    // Ignore out-of-order responses — only the latest fired request may update state.
    if (seq !== addonsSeqRef.current) return;
    const [primary, ...siblings] = responses.map((r) => r.data.order);
    setOrder(primary);
    if (siblings.length) {
      setBooking({ savedBookings: (savedBookings || []).map((b) => siblings.find((s) => s.id === b.id) || b) });
    }
  }

  function changeWarranty(coverage) {
    setWarrantyCoverage(coverage);
  }

  async function applyWarranty() {
    await syncAddons({ warrantyCoverage });
    setAppliedWarrantyCoverage(warrantyCoverage);
  }

  function toggleAddon(code) {
    const next = selectedAddons.includes(code) ? selectedAddons.filter((c) => c !== code) : [...selectedAddons, code];
    setSelectedAddons(next);
    syncAddons({ addons: next });
  }

  function changePickupDate(date) {
    setPickupDate(date);
    if (date === 'In store') {
      // No hub picked yet — the server would reject this (hub is
      // mandatory for "In store") and nothing else here actually changed,
      // so wait for changeHub below to send both together.
      setHubId('');
      return;
    }
    // Leaving "In store" clears the hub along with it — it's only ever
    // meaningful for that option, and leaving a stale one set would let a
    // later switch back to "In store" skip picking one again.
    setHubId('');
    syncAddons({ pickupDate: date, hubId: '' });
  }

  function changeHub(id) {
    setHubId(id);
    syncAddons({ pickupDate, hubId: id });
  }

  function toggleDg(checked) {
    setDgAcknowledged(checked);
    syncAddons({ dgAcknowledged: checked });
  }

  async function copyPaymentLink() {
    const link = `${window.location.origin}/pay/${order.id}`;
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      window.prompt('Copy this payment link:', link);
      return;
    }
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 2500);
  }

  async function sendPaymentLinkEmail() {
    setSendLinkStatus('sending');
    try {
      await client.post(`/orders/${order.id}/send-payment-link-email`);
      setSendLinkStatus('sent');
    } catch (err) {
      setSendLinkStatus(err.response?.data?.error || 'Could not send the email.');
    }
  }

  async function sendOtp() {
    setOtpSending(true);
    setOtpError('');
    try {
      await client.post(`/orders/${order.id}/send-otp`, { email: otpEmail });
      setOtpSent(true);
    } catch (err) {
      setOtpError(err.response?.data?.error || 'Could not send verification code.');
    } finally {
      setOtpSending(false);
    }
  }

  async function verifyOtp(code) {
    setOtpVerifying(true);
    setOtpError('');
    try {
      await client.post(`/orders/${order.id}/verify-otp`, { code });
      setOtpVerified(true);
    } catch (err) {
      setOtpError(err.response?.data?.error || 'Incorrect code.');
    } finally {
      setOtpVerifying(false);
    }
  }

  function handleOtpInput(v) {
    const digits = v.replace(/\D/g, '').slice(0, 6);
    setOtpCodeInput(digits);
    if (digits.length === 6) verifyOtp(digits);
  }

  async function applyPromo() {
    setPromoApplying(true);
    setPromoError('');
    try {
      const { data } = await client.post(`/orders/${order.id}/promo`, { code: promoInput });
      setOrder(data.order);
    } catch (err) {
      setPromoError(err.response?.data?.error || 'Invalid promo code.');
    } finally {
      setPromoApplying(false);
    }
  }

  async function pollForSuccess() {
    for (let i = 0; i < 8; i++) {
      const { data } = await client.get(`/payments/${order.id}`);
      if (data.payment.status === 'SUCCEEDED') return true;
      await new Promise((r) => setTimeout(r, 1200));
    }
    return false;
  }

  async function handlePay() {
    setError('');
    if (!dgAcknowledged) {
      setError('Please acknowledge the dangerous goods declaration.');
      return;
    }
    if (!otpVerified) {
      setError('Please verify your email before paying.');
      return;
    }
    if (!razorpayAvailable()) {
      setError('Payment checkout failed to load. Please refresh and try again.');
      return;
    }

    setSubmitting(true);
    let checkoutData;
    try {
      const { data } = await client.post(`/payments/${order.id}/order`, {
        useWallet,
        splitAmount: payMethodTab === 'split' ? Number(splitAmount) : undefined,
      });
      checkoutData = data;
    } catch (err) {
      setError(err.response?.data?.error || 'Could not start payment.');
      setSubmitting(false);
      return;
    }

    // Wallet balance covered the whole order — nothing left to charge via
    // Razorpay at all, so skip straight to the same "paid" landing the
    // Checkout.js handler below reaches after a real payment.
    if (checkoutData.paidByWallet) {
      try {
        const { data } = await client.get(`/orders/${order.id}`);
        setBooking({ order: { ...order, ...data.order } });
      } catch {
        setBooking({ order: { ...order, status: 'PAID', trackingNumber: order.orderNumber } });
      }
      navigate('/labels');
      return;
    }

    openRazorpayCheckout({
      keyId: checkoutData.keyId,
      providerOrderId: checkoutData.payment.providerOrderId,
      description: `Order ${order.orderNumber}`,
      onSuccess: async (response) => {
        try {
          await client.post(`/payments/${order.id}/confirm`, response);
          const succeeded = await pollForSuccess();
          if (succeeded) {
            // Merge in the now-PAID status (and anything else that
            // changed) rather than discarding it — `setBooking({})` here
            // used to be a no-op (spreading {} onto existing state changes
            // nothing), silently leaving the order's stale pre-payment
            // status in context. If the customer then navigated back to
            // Details, it still looked editable client-side even though
            // the server had already moved past that — producing "This
            // order can no longer be edited" on resubmit. Keep the
            // richer address/items/service data already in context
            // (this endpoint's response doesn't include those).
            try {
              const { data } = await client.get(`/orders/${order.id}`);
              setBooking({ order: { ...order, ...data.order } });
            } catch {
              // GET /orders/:id requires a logged-in session — guest
              // checkout has no token, so this refetch 401s. Fall back to
              // a local merge; pollForSuccess() above already confirmed
              // (via the guest-accessible /payments/:id endpoint) that this
              // payment succeeded server-side. A Split payment covering less
              // than the full total only moves the order to PICKUP_CONFIRMED
              // (balance due in cash at pickup), not PAID — same status the
              // server-side markOrdersPaidForProviderOrder would have set.
              const wasFullPayment = payMethodTab !== 'split' || !splitValid || Number(splitAmount) >= payableTotal;
              setBooking({ order: { ...order, status: wasFullPayment ? 'PAID' : 'PICKUP_CONFIRMED', trackingNumber: order.orderNumber } });
            }
            navigate('/labels');
          } else {
            setError('Payment is processing — refresh in a moment or check your order status.');
            setSubmitting(false);
          }
        } catch (err) {
          setError(err.response?.data?.error || 'Could not confirm payment.');
          setSubmitting(false);
        }
      },
      onFailure: () => { setError('Payment failed. Please try again.'); setSubmitting(false); },
      onDismiss: () => setSubmitting(false),
    });
  }

  // "Cash" payment-method tab, single order — same confirm-for-pickup
  // endpoint handleConfirmCashBooking below uses for a pricingPending
  // order, just for a normally-priced one: no Razorpay at all, the known
  // grandTotal is simply collected at pickup instead.
  async function handleCashPay() {
    setError('');
    if (!dgAcknowledged) {
      setError('Please acknowledge the dangerous goods declaration.');
      return;
    }
    if (!otpVerified) {
      setError('Please verify your email before paying.');
      return;
    }
    setSubmitting(true);
    try {
      const { data } = await client.post(`/payments/${order.id}/cash`);
      setBooking({ order: { ...order, ...data.order } });
      navigate('/labels');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not confirm the booking.');
      setSubmitting(false);
    }
  }

  // Fetches the QR + amount the instant the UPI tab is selected (not
  // eagerly on page load) — avoids generating a QR nobody's going to look at
  // for every single visit to this page.
  useEffect(() => {
    if (payMethodTab !== 'upi' || payableSavedBookings.length > 0 || pricingPending) return;
    setUpiQrInfo(null);
    setUpiQrError('');
    client.get(`/payments/${order.id}/upi-qr`, { params: { useWallet } })
      .then(({ data }) => setUpiQrInfo(data))
      .catch((err) => setUpiQrError(err.response?.data?.error || 'Could not load the payment QR.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payMethodTab, order.id, useWallet]);

  // Customer scanned the company's own QR, paid in their own UPI app, and
  // is now submitting the reference/UTR number as proof — no webhook exists
  // for this (unlike Razorpay), so staff verify it against the bank
  // statement separately before it counts as actually paid (see
  // confirmUpiQrPaidVerified, payment.controller.js).
  async function handleUpiQrSubmit() {
    setError('');
    if (!dgAcknowledged) {
      setError('Please acknowledge the dangerous goods declaration.');
      return;
    }
    if (!otpVerified) {
      setError('Please verify your email before paying.');
      return;
    }
    if (!upiReferenceId.trim()) {
      setError('Enter the UPI reference/UTR number from your payment app.');
      return;
    }
    setUpiSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('referenceId', upiReferenceId.trim());
      formData.append('useWallet', String(useWallet));
      if (upiAttachment) formData.append('attachment', upiAttachment);
      const { data } = await client.post(`/payments/${order.id}/upi-qr`, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
      setBooking({ order: { ...order, ...data.order } });
      navigate('/labels');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not submit this payment for verification.');
      setUpiSubmitting(false);
    }
  }

  // Staff-only: the customer already paid cash in person (e.g. a walk-in,
  // or mid-edit while they're still there) — distinct from handleCashPay
  // above, which defers collection to a future pickup visit.
  async function handleMarkCashPaidNow() {
    setError('');
    if (!dgAcknowledged) {
      setError('Please acknowledge the dangerous goods declaration.');
      return;
    }
    if (!otpVerified) {
      setError('Please verify your email before paying.');
      return;
    }
    setSubmitting(true);
    try {
      const { data } = await client.post(`/payments/${order.id}/cash-paid`);
      setBooking({ order: { ...order, ...data.order } });
      navigate('/labels');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not mark this order as paid.');
      setSubmitting(false);
    }
  }

  async function pollForBalanceSuccess(providerOrderId) {
    for (let i = 0; i < 8; i++) {
      const { data } = await client.get(`/payments/${order.id}/balance`, { params: { providerOrderId } });
      if (data.payment.status === 'SUCCEEDED') return true;
      await new Promise((r) => setTimeout(r, 1200));
    }
    return false;
  }

  // Pays the outstanding balance on an order that was already paid once —
  // staff edited it (weight/qty/etc) and the price went up. Same
  // Checkout.js flow as handlePay above, just pointed at the balance-order/
  // balance-confirm endpoints so the original payment record stays untouched.
  async function handlePayBalance() {
    setBalanceError('');
    if (!razorpayAvailable()) {
      setBalanceError('Payment checkout failed to load. Please refresh and try again.');
      return;
    }
    setBalanceSubmitting(true);
    let checkoutData;
    try {
      const { data } = await client.post(`/payments/${order.id}/balance-order`);
      checkoutData = data;
    } catch (err) {
      setBalanceError(err.response?.data?.error || 'Could not start payment.');
      setBalanceSubmitting(false);
      return;
    }

    openRazorpayCheckout({
      keyId: checkoutData.keyId,
      providerOrderId: checkoutData.payment.providerOrderId,
      description: `Balance due — order ${order.orderNumber}`,
      onSuccess: async (response) => {
        try {
          await client.post(`/payments/${order.id}/balance-confirm`, response);
          const succeeded = await pollForBalanceSuccess(checkoutData.payment.providerOrderId);
          if (succeeded) {
            try {
              const { data } = await client.get(`/orders/${order.id}`);
              setOrder({ ...order, ...data.order });
            } catch {
              // Guest paying via a shared /pay/:orderId link has no token
              // — GET /orders/:id 401s. pollForBalanceSuccess already
              // confirmed the payment server-side via the guest-accessible
              // balance-status endpoint, so merge locally instead.
              setOrder({ ...order, balancePayments: [...(order.balancePayments || []), { status: 'SUCCEEDED', amount: checkoutData.balance }] });
            }
            setBalanceJustSettled(true);
          } else {
            setBalanceError('Payment is processing — refresh in a moment to confirm.');
          }
        } catch (err) {
          setBalanceError(err.response?.data?.error || 'Could not confirm payment.');
        } finally {
          setBalanceSubmitting(false);
        }
      },
      onFailure: () => { setBalanceError('Payment failed. Please try again.'); setBalanceSubmitting(false); },
      onDismiss: () => setBalanceSubmitting(false),
    });
  }

  // Staff-only fallback for a balance collected outside Razorpay (customer
  // paid by phone-directed UPI, bank transfer, or cash).
  async function handleMarkBalanceManual() {
    setManualError('');
    setManualSubmitting(true);
    try {
      await client.post(`/payments/${order.id}/balance-manual`, { method: manualMethod });
      const { data } = await client.get(`/orders/${order.id}`).catch(() => ({ data: null }));
      if (data?.order) setOrder(data.order);
      setBalanceJustSettled(true);
    } catch (err) {
      setManualError(err.response?.data?.error || 'Could not record this payment.');
    } finally {
      setManualSubmitting(false);
    }
  }

  // Pays for the current order plus every booking saved this session (via
  // "New booking" on the Details page) in a single Razorpay transaction.
  async function handleCombinedPay() {
    setError('');
    if (!dgAcknowledged) {
      setError('Please acknowledge the dangerous goods declaration.');
      return;
    }
    if (!otpVerified) {
      setError('Please verify your email before paying.');
      return;
    }
    if (!razorpayAvailable()) {
      setError('Payment checkout failed to load. Please refresh and try again.');
      return;
    }

    const allOrders = [order, ...savedBookings];
    setCombinedSubmitting(true);
    let checkoutData;
    try {
      const { data } = await client.post('/payments/combined/order', { orderIds: allOrders.map((o) => o.id) });
      checkoutData = data;
    } catch (err) {
      setError(err.response?.data?.error || 'Could not start payment.');
      setCombinedSubmitting(false);
      return;
    }

    openRazorpayCheckout({
      keyId: checkoutData.keyId,
      providerOrderId: checkoutData.payment.providerOrderId,
      description: `${allOrders.length} bookings`,
      onSuccess: async (response) => {
        try {
          await client.post(`/payments/${order.id}/confirm`, response);
          const succeeded = await pollForSuccess();
          if (!succeeded) {
            setError('Payment is processing — refresh in a moment or check your order status.');
            setCombinedSubmitting(false);
            return;
          }
          const results = await Promise.all(allOrders.map(async (o) => {
            const destination = o.receiverAddress ? `${o.receiverAddress.city}, ${getCountryName(o.receiverAddress.countryCode)}` : '—';
            try {
              const { data } = await client.post(`/labels/${o.id}/generate`);
              return { orderId: o.id, orderNumber: o.orderNumber, destination, labels: data.labels, invoice: data.invoice, pricingPending: data.pricingPending };
            } catch (err) {
              return { orderId: o.id, orderNumber: o.orderNumber, destination, error: err.response?.data?.error || 'Could not generate this label.' };
            }
          }));
          setCombinedResults(results);
          setBooking({ quoteInput: null, selectedQuote: null, order: null, savedBookings: [] });
        } catch (err) {
          setError(err.response?.data?.error || 'Could not confirm payment.');
          setCombinedSubmitting(false);
        }
      },
      onFailure: () => { setError('Payment failed. Please try again.'); setCombinedSubmitting(false); },
      onDismiss: () => setCombinedSubmitting(false),
    });
  }

  // "Cash" payment-method tab, combined session — applies to every saved
  // booking in the session, not just the current order (a consistent
  // single choice for the one pickup visit, rather than mixing paid and
  // cash-due parcels). Includes pricingPending siblings too — the backend
  // handles each order's own amount (0 if still unpriced, real grandTotal
  // otherwise) via the same confirmOrderCash path /payments/:orderId/cash
  // uses.
  async function handleCombinedCashConfirm() {
    setError('');
    if (!dgAcknowledged) {
      setError('Please acknowledge the dangerous goods declaration.');
      return;
    }
    if (!otpVerified) {
      setError('Please verify your email before paying.');
      return;
    }

    const allOrders = [order, ...savedBookings];
    setCombinedSubmitting(true);
    try {
      await client.post('/payments/combined/cash', { orderIds: allOrders.map((o) => o.id) });
      const results = await Promise.all(allOrders.map(async (o) => {
        const destination = o.receiverAddress ? `${o.receiverAddress.city}, ${getCountryName(o.receiverAddress.countryCode)}` : '—';
        try {
          const { data } = await client.post(`/labels/${o.id}/generate`);
          return { orderId: o.id, orderNumber: o.orderNumber, destination, labels: data.labels, invoice: data.invoice, pricingPending: data.pricingPending, cashPending: data.cashPending, grandTotal: o.grandTotal };
        } catch (err) {
          return { orderId: o.id, orderNumber: o.orderNumber, destination, error: err.response?.data?.error || 'Could not generate this label.' };
        }
      }));
      setCombinedResults(results);
      setBooking({ quoteInput: null, selectedQuote: null, order: null, savedBookings: [] });
    } catch (err) {
      setError(err.response?.data?.error || 'Could not confirm these bookings.');
      setCombinedSubmitting(false);
    }
  }

  async function handleConfirmCashBooking() {
    setError('');
    if (!dgAcknowledged) {
      setError('Please acknowledge the dangerous goods declaration.');
      return;
    }
    if (!otpVerified) {
      setError('Please verify your email before confirming.');
      return;
    }
    setSubmitting(true);
    try {
      // When other bookings were saved this session (book pickup, more
      // than once, without confirming weights), confirm all of them
      // together — previously only `order` itself got confirmed here,
      // silently leaving every other saved booking stuck in UNFINISHED
      // forever (nothing else in the app ever revisits them). Reuses the
      // same /payments/combined/cash path the Cash payment-method tab
      // uses, which already handles a mix of pricingPending and priced
      // siblings correctly. Shows the same multi-order combinedResults
      // confirmation screen as the Cash tab (below), instead of navigating
      // to /labels with only the current order — otherwise the other
      // confirmed orders' numbers never surface to the customer.
      if (savedBookings && savedBookings.length > 0) {
        const allOrders = [order, ...savedBookings];
        await client.post('/payments/combined/cash', { orderIds: allOrders.map((o) => o.id) });
        const results = await Promise.all(allOrders.map(async (o) => {
          const destination = o.receiverAddress ? `${o.receiverAddress.city}, ${getCountryName(o.receiverAddress.countryCode)}` : '—';
          try {
            const { data } = await client.post(`/labels/${o.id}/generate`);
            return { orderId: o.id, orderNumber: o.orderNumber, destination, labels: data.labels, invoice: data.invoice, pricingPending: data.pricingPending, cashPending: data.cashPending, grandTotal: o.grandTotal };
          } catch (err) {
            return { orderId: o.id, orderNumber: o.orderNumber, destination, error: err.response?.data?.error || 'Could not generate this label.' };
          }
        }));
        setCombinedResults(results);
        setBooking({ quoteInput: null, selectedQuote: null, order: null, savedBookings: [] });
        return;
      }

      // Merge in the now-PICKUP_CONFIRMED status (and trackingNumber, etc.)
      // rather than discarding it — `setBooking({})` here used to be a
      // no-op (spreading {} onto existing state changes nothing), silently
      // leaving the order's stale pre-confirmation status in context. If
      // the customer then navigated back to Details, it still looked
      // editable client-side even though the server had already moved
      // past that — producing "This order can no longer be edited" on
      // resubmit. Keep the richer address/items/service data already in
      // context (this endpoint's response doesn't include those).
      const { data } = await client.post(`/payments/${order.id}/cash`);
      setBooking({ order: { ...order, ...data.order } });
      navigate('/labels');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not confirm the booking.');
      setSubmitting(false);
    }
  }

  if (!order) {
    return (
      <div className="wrap section-narrow" style={{ textAlign: 'center' }}>
        <p className="lead">No order in progress yet.</p>
        <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={() => navigate('/quote')}>Get a quote</button>
      </div>
    );
  }

  if (combinedResults) {
    return (
      <div className="wrap section-narrow" style={{ paddingTop: 20 }}>
        <div style={{ textAlign: 'center', marginBottom: 8 }}>
          <span className="pill pill-success" style={{ marginBottom: 14 }}>✓ Payment confirmed</span>
          <h2 className="h-lg" style={{ marginTop: 10 }}>{combinedResults.length} bookings paid</h2>
          <p className="lead" style={{ marginTop: 8 }}>Print and attach labels to each package before pickup.</p>
        </div>
        {combinedResults.map((r) => (
          <div className="card" key={r.orderId} style={{ padding: 22, marginTop: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
              <h4>Order {r.orderNumber}</h4>
              <span style={{ fontSize: 12.5, color: 'var(--slate-light)' }}>→ {r.destination}</span>
            </div>
            {r.error ? (
              <p className="error-text">{r.error}</p>
            ) : r.pricingPending ? (
              <p style={{ fontSize: 13.5, color: 'var(--slate)' }}>We'll weigh and price this at pickup, then collect payment in cash — no label to print yet.</p>
            ) : r.cashPending ? (
              <p style={{ fontSize: 13.5, color: 'var(--slate)' }}>₹{Number(r.grandTotal).toFixed(2)} will be collected in cash at pickup — labels and invoice will be available once that's confirmed.</p>
            ) : (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {r.labels?.map((l) => (
                  <a key={l.id} className="btn btn-dark btn-sm" href={`${import.meta.env.VITE_API_BASE_URL || '/api'}${l.downloadUrl}`} target="_blank" rel="noreferrer">
                    ⬇ Download label{r.labels.length > 1 ? ` (${l.packageIndex}/${r.labels.length})` : ''}
                  </a>
                ))}
                {r.invoice && (
                  <a className="btn btn-outline btn-sm" href={`${import.meta.env.VITE_API_BASE_URL || '/api'}${r.invoice.downloadUrl}`} target="_blank" rel="noreferrer">
                    ⬇ Download invoice
                  </a>
                )}
              </div>
            )}
          </div>
        ))}
        <button className="btn btn-primary block" style={{ marginTop: 24, padding: 14 }} onClick={() => { clearBooking(); navigate('/dashboard'); }}>
          Go to my orders
        </button>
      </div>
    );
  }

  // Reached via an admin/staff "Edit order" on a booking that already moved
  // past the payment step, or a customer/staff visiting a shared
  // /pay/:orderId link for such an order — show the recalculated invoice,
  // and if the price increase left a real balance due, a full payment flow
  // for just that difference (not the normal DG/OTP/full-checkout UI,
  // since those were already done for the order's original payment).
  if (!PAYABLE_STATUSES.includes(order.status)) {
    const { amountPaid, balance } = computeAmountPaidAndBalance(order);
    const isStaffViewer = ['ADMIN', 'STAFF'].includes(user?.role);
    const settled = balance <= 0 || balanceJustSettled;
    return (
      <div>
        <div id="stepper-payment"><Stepper activeKey="payment" /></div>
        <div className="section" style={{ paddingTop: 20 }}>
          <div className="wrap" style={{ maxWidth: 560, margin: '0 auto' }}>
            <button type="button" className="btn btn-outline btn-sm" style={{ marginBottom: 16 }} onClick={() => navigate('/details')}>← Back</button>
            {(paymentJustConfirmed || balanceJustSettled) && (
              <div className="card" style={{ padding: '16px 22px', marginBottom: 16, background: '#E9F9EE', border: '1px solid #BEE8CB' }}>
                <p style={{ fontSize: 14, fontWeight: 700, color: '#1E8E3E' }}>
                  {balanceJustSettled ? '✓ Balance received — this order is now fully settled.' : '✓ Payment received — the customer just completed payment for this order.'}
                </p>
              </div>
            )}
            <div className="card" style={{ padding: 26 }}>
              <h3 style={{ marginBottom: 4 }}>{settled ? 'Updated invoice' : 'Additional payment needed'}</h3>
              <p className="lead" style={{ fontSize: 13.5, marginBottom: 18 }}>
                {settled
                  ? "This booking's details were edited. Totals below reflect the updated information."
                  : "This booking's details were edited, which increased the price. Here's what's still due."}
              </p>
              <div className="sum-line"><span>{order.service?.name || 'Shipping'} (incl. GST)</span><span className="v">₹{(Number(order.baseFreight) + Number(order.surchargesTotal)).toFixed(2)}</span></div>
              {order.addons?.map((a) => (
                <div className="sum-line" key={a.id}><span>{a.label}</span><span className="v">₹{Number(a.amount).toFixed(2)}</span></div>
              ))}
              {Number(order.discountTotal) > 0 && (
                <div className="sum-line"><span>Discount ({order.promoCode})</span><span className="v" style={{ color: 'var(--success)' }}>−₹{Number(order.discountTotal).toFixed(2)}</span></div>
              )}
              <div className="sum-line total"><span>New total</span><span className="v">₹{Number(order.grandTotal).toFixed(2)}</span></div>
              <div className="sum-line"><span>Already paid</span><span className="v">₹{amountPaid.toFixed(2)}</span></div>
              <div className="sum-line total" style={{ marginTop: 8 }}>
                <span>{settled ? (balance < 0 ? 'Credit owed to customer' : 'Settled') : 'Balance due'}</span>
                <span className="v" style={{ color: balance > 0 && !settled ? 'var(--danger)' : balance < 0 ? 'var(--success)' : undefined }}>
                  {balance === 0 || (settled && balance > 0) ? '—' : `₹${Math.abs(balance).toFixed(2)}`}
                </span>
              </div>

              {balance < 0 && (
                <p style={{ fontSize: 12.5, color: 'var(--slate)', marginTop: 12 }}>
                  This customer is owed a credit — settle it with them directly and note it in the order's comments.
                </p>
              )}

              {!settled && (
                <div style={{ marginTop: 20, paddingTop: 20, borderTop: '1px solid var(--line-2)' }}>
                  <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 16, fontSize: 12.5 }}>
                    <span style={{ color: order.dgAcknowledged ? 'var(--success)' : 'var(--danger)' }}>
                      {order.dgAcknowledged ? '✓ Dangerous goods declaration on file' : '⚠ Dangerous goods declaration missing'}
                    </span>
                    <span style={{ color: order.otpVerifiedAt ? 'var(--success)' : 'var(--danger)' }}>
                      {order.otpVerifiedAt ? `✓ Email verified — ${order.otpEmail}` : '⚠ Email not verified'}
                    </span>
                  </div>

                  <button type="button" className="btn btn-primary block" style={{ padding: 14 }} disabled={balanceSubmitting} onClick={handlePayBalance}>
                    {balanceSubmitting ? 'Processing…' : `Pay ₹${balance.toFixed(2)} now`}
                  </button>
                  {balanceError && <div className="error-text" style={{ marginTop: 8 }}>{balanceError}</div>}

                  <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-outline btn-sm" onClick={copyPaymentLink}>
                      {linkCopied ? 'Copied ✓' : 'Copy payment link'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={!order.otpVerifiedAt || sendLinkStatus === 'sending'}
                      onClick={sendPaymentLinkEmail}
                    >
                      {sendLinkStatus === 'sending' ? 'Sending…' : 'Share via email'}
                    </button>
                  </div>
                  {sendLinkStatus === 'sent' && <p style={{ fontSize: 12.5, color: 'var(--success)', marginTop: 6 }}>✓ Emailed to {order.otpEmail}</p>}
                  {sendLinkStatus && sendLinkStatus !== 'sent' && sendLinkStatus !== 'sending' && <p className="error-text" style={{ marginTop: 6 }}>{sendLinkStatus}</p>}

                  {isStaffViewer && (
                    <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px dashed var(--line-2)' }}>
                      <p style={{ fontSize: 12.5, color: 'var(--slate)', marginBottom: 8 }}>Or record it as collected directly — customer paid by phone call, UPI, bank transfer, or cash:</p>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <select className="select" style={{ maxWidth: 200 }} value={manualMethod} onChange={(e) => setManualMethod(e.target.value)}>
                          <option value="Phone/UPI">Phone/UPI</option>
                          <option value="Bank transfer">Bank transfer</option>
                          <option value="Cash">Cash</option>
                        </select>
                        <button type="button" className="btn btn-outline btn-sm" disabled={manualSubmitting} onClick={handleMarkBalanceManual}>
                          {manualSubmitting ? 'Saving…' : `Mark ₹${balance.toFixed(2)} received`}
                        </button>
                      </div>
                      {manualError && <div className="error-text" style={{ marginTop: 8 }}>{manualError}</div>}
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                className="btn btn-outline block"
                style={{ padding: 14, marginTop: 20 }}
                onClick={() => { if (isStaffViewer) { clearBooking(); navigate('/admin'); } else { navigate('/labels'); } }}
              >
                {isStaffViewer ? 'Done — back to Bookings' : 'View my labels & invoice'}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const totalBoxQty = order.items?.reduce((sum, it) => sum + it.quantity, 0) || 1;
  const addonAmount = (code) => order.addons?.find((a) => a.code === code)?.amount;
  // Same addon amount, summed across every order in a combined payment —
  // syncAddons above now applies each selection to the whole batch, so the
  // summary must add up the same way instead of only showing the primary
  // order's own share.
  const combinedAddonAmount = (code) => {
    const siblings = (savedBookings || []).filter((b) => !b.pricingPending);
    return siblings.reduce((sum, b) => sum + Number(b.addons?.find((a) => a.code === code)?.amount || 0), Number(addonAmount(code) || 0));
  };
  const selectedWarrantyPrice = warrantyTiers.find((t) => t.coverage === warrantyCoverage)?.price || 0;
  const canPay = dgAcknowledged && otpVerified;
  const pricingPending = Boolean(order.pricingPending);
  // What's actually left to charge via Razorpay once the opt-in wallet
  // checkbox is applied — mirrors payment.controller.js's own
  // walletAmountUsed/remainingAmount math so the displayed total always
  // matches what the backend will actually do.
  const walletApplied = useWallet ? Math.min(Number(user?.walletBalance || 0), Number(order.grandTotal)) : 0;
  const payableTotal = Math.max(0, Number(order.grandTotal) - walletApplied);
  const splitValid = splitAmount !== '' && Number(splitAmount) > 0 && Number(splitAmount) <= payableTotal;

  // Pricing-pending ("Not sure, book pickup") saved bookings have no real
  // amount to charge — they're confirmed separately (cash at pickup), so
  // only real priced bookings go into the combined payment.
  const payableSavedBookings = (savedBookings || []).filter((b) => !b.pricingPending);
  const pendingCashBookings = (savedBookings || []).filter((b) => b.pricingPending);
  const combinedTotal = Number(order.grandTotal) + payableSavedBookings.reduce((sum, b) => sum + Number(b.grandTotal), 0);

  return (
    <div>
      <div id="stepper-payment"><Stepper activeKey="payment" /></div>
      <div className="section payment-form-section" style={{ paddingTop: 20 }}>
        <div className="wrap" style={{ maxWidth: 1080 }}>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            style={{ marginBottom: 16 }}
            onClick={() => navigate('/details')}
          >
            ← Back
          </button>
        </div>
        <div className="wrap payment-layout" style={{ maxWidth: 1080 }}>
          <div>
            {!isPreppedForCustomer && (
            <>
            <div className="card" style={{ padding: 26 }}>
              <h3 style={{ marginBottom: 4 }}>Dangerous goods declaration <span style={{ color: 'var(--warn, #D9534F)' }}>*</span></h3>
              <p className="lead" style={{ fontSize: 13.5, marginBottom: 18 }}>
                Some goods are restricted across our network —{' '}
                <a href="#" style={{ color: 'var(--cobalt)', fontWeight: 700 }} onClick={(e) => { e.preventDefault(); setShowDgModal(true); }}>see examples →</a>
              </p>
              <label className="dg-ack">
                <input type="checkbox" checked={dgAcknowledged} onChange={(e) => toggleDg(e.target.checked)} />
                <p><b>Yes</b> — I acknowledge that all contents of my freight are void of any dangerous goods. Lithium-ion batteries cannot be sent via air freight. All fluids must be drained from machine parts. Penalties apply.</p>
              </label>
            </div>

            <div className="card" style={{ padding: 26, marginTop: 22 }}>
              <h3 style={{ marginBottom: 6 }}>Add extra protection</h3>
                <div className="addon-row">
                  <div className="txt">
                    <h4>Transit warranty</h4>
                    <select className="select addon-select" value={warrantyCoverage} onChange={(e) => changeWarranty(Number(e.target.value))}>
                      {warrantyTiers.map((t) => <option key={t.coverage} value={t.coverage}>{warrantyTierLabel(t.coverage, t.price)}</option>)}
                    </select>
                  </div>
                  <div className="right">
                    <span className="price-tag" style={{ color: 'var(--success)' }}>{selectedWarrantyPrice > 0 ? `₹${selectedWarrantyPrice.toFixed(2)}` : 'Free'}</span>
                    {warrantyCoverage === appliedWarrantyCoverage ? (
                      <button type="button" className="btn btn-outline btn-sm" disabled>Added ✓</button>
                    ) : (
                      <button type="button" className="btn btn-outline btn-sm" onClick={applyWarranty}>Add</button>
                    )}
                  </div>
                </div>
                <div className="addon-row">
                  <div className="txt"><h4>Heavy-duty cardboard</h4><p>{Number(addonPricing.CARDBOARD?.unitPrice ?? 100) === 0 ? 'Free' : `₹${Number(addonPricing.CARDBOARD?.unitPrice ?? 100).toFixed(2)} per box × Qty ${totalBoxQty}`}</p></div>
                  <div className="right">
                    <span className="price-tag">₹{Number(addonAmount('CARDBOARD') || 0).toFixed(2)}</span>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => toggleAddon('CARDBOARD')}>
                      {selectedAddons.includes('CARDBOARD') ? 'Added ✓' : 'Add'}
                    </button>
                  </div>
                </div>
                <div className="addon-row">
                  <div className="txt"><h4>Packing service</h4><p>{Number(addonPricing.PACKING?.unitPrice ?? 300) === 0 ? 'Free' : `₹${Number(addonPricing.PACKING?.unitPrice ?? 300).toFixed(2)} per order × Qty 1`}</p></div>
                  <div className="right">
                    <span className="price-tag">₹{Number(addonAmount('PACKING') || 0).toFixed(2)}</span>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => toggleAddon('PACKING')}>
                      {selectedAddons.includes('PACKING') ? 'Added ✓' : 'Add'}
                    </button>
                  </div>
                </div>
                <div className="addon-row">
                  <div className="txt"><h4>Wrapping service</h4><p>{Number(addonPricing.WRAPPING?.unitPrice ?? 100) === 0 ? 'Free' : `₹${Number(addonPricing.WRAPPING?.unitPrice ?? 100).toFixed(2)} per box × Qty ${totalBoxQty}`}</p></div>
                  <div className="right">
                    <span className="price-tag">₹{Number(addonAmount('WRAPPING') || 0).toFixed(2)}</span>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => toggleAddon('WRAPPING')}>
                      {selectedAddons.includes('WRAPPING') ? 'Added ✓' : 'Add'}
                    </button>
                  </div>
                </div>
              </div>

            <div className="card" style={{ padding: 26, marginTop: 22 }}>
              <h3 style={{ marginBottom: 16 }}>Pickup &amp; verification</h3>
              <div className="field">
                <label>Pickup collection date</label>
                <select className="select" style={{ maxWidth: 320 }} value={pickupDate} onChange={(e) => changePickupDate(e.target.value)}>
                  {pickupDates.map((d) => <option key={d}>{d}</option>)}
                  {isStaffUser && <option value="In store">In store</option>}
                </select>
                {pickupDates.indexOf(pickupDate) > 0 && (
                  <p style={{ fontSize: 12.5, color: 'var(--warn, #D9534F)', marginTop: 8 }}>
                    Your estimated delivery window was calculated for next-day pickup — since you've picked a later date, actual delivery will shift back by the same number of days.
                  </p>
                )}
              </div>
              {pickupDate === 'In store' && (
                <div className="field" style={{ marginTop: 18 }}>
                  <label>Hub <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                  <select className="select" style={{ maxWidth: 320 }} required value={hubId} onChange={(e) => changeHub(e.target.value)}>
                    <option value="">Which hub was this dropped off at?</option>
                    {hubs.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                  </select>
                </div>
              )}
              <div className="field" style={{ marginTop: 18 }}>
                <label>Email verification</label>
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                  <div style={{ width: '100%', maxWidth: 320 }}>
                    <div className="input-group">
                      <input placeholder="example@gmail.com" style={{ flex: 1 }} value={otpEmail} onChange={(e) => setOtpEmail(e.target.value)} disabled={otpVerified} />
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ flex: 'none', borderRadius: 0, height: 44, padding: '0 12px', fontSize: 11.5 }}
                        disabled={!otpEmail || otpSending || otpVerified}
                        onClick={sendOtp}
                      >
                        {otpSending ? 'Sending…' : otpSent ? 'Resend' : 'Send OTP'}
                      </button>
                    </div>
                  </div>
                  <input
                    className="input"
                    placeholder="Enter OTP"
                    style={{ maxWidth: 140 }}
                    value={otpCodeInput}
                    onChange={(e) => handleOtpInput(e.target.value)}
                    disabled={!otpSent || otpVerified}
                  />
                  {otpVerified && <span style={{ color: 'var(--success)', fontWeight: 700, fontSize: 13, alignSelf: 'center' }}>✓ Verified</span>}
                </div>
                {otpVerifying && <p style={{ fontSize: 12, color: 'var(--slate-light)', marginTop: 6 }}>Verifying…</p>}
                {otpError && <div className="error-text" style={{ marginTop: 8 }}>{otpError}</div>}
              </div>
            </div>
            </>
            )}

            {['ADMIN', 'STAFF'].includes(user?.role) && (
              <div className="card" style={{ padding: 22, marginTop: 22, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                <div>
                  <h3 style={{ marginBottom: 4 }}>Share payment link</h3>
                  <p className="lead" style={{ fontSize: 13.5 }}>Send this to the customer so they can complete payment themselves.</p>
                  {sendLinkStatus === 'sent' && <p style={{ fontSize: 12.5, color: 'var(--success)', marginTop: 6 }}>✓ Emailed to {otpEmail}</p>}
                  {sendLinkStatus && sendLinkStatus !== 'sent' && sendLinkStatus !== 'sending' && <p className="error-text" style={{ marginTop: 6 }}>{sendLinkStatus}</p>}
                </div>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-outline btn-sm" onClick={copyPaymentLink}>
                    {linkCopied ? 'Copied ✓' : 'Copy link'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!otpVerified || !dgAcknowledged || sendLinkStatus === 'sending'}
                    onClick={sendPaymentLinkEmail}
                    title={!otpVerified ? 'Verify the customer\'s email first' : !dgAcknowledged ? 'Acknowledge the dangerous goods declaration first' : ''}
                  >
                    {sendLinkStatus === 'sending' ? 'Sending…' : 'Send to verified email'}
                  </button>
                </div>
              </div>
            )}

            {!pricingPending && (
              <div className="card" style={{ padding: 26, marginTop: 22 }}>
                <h3 style={{ marginBottom: 16 }}>Payment method</h3>
                {dgAcknowledged ? (
                  <>
                    <div className="pay-method-row">
                      <div className={`pay-method ${payMethodTab === 'card' ? 'active' : ''}`} onClick={() => setPayMethodTab('card')}>💳 Credit Card</div>
                      <div className={`pay-method ${payMethodTab === 'upi' ? 'active' : ''}`} onClick={() => setPayMethodTab('upi')}>📱 UPI</div>
                      <div className={`pay-method ${payMethodTab === 'cash' ? 'active' : ''}`} onClick={() => setPayMethodTab('cash')}>💵 Cash</div>
                      {/* Split only makes sense against one order's own total — not offered on the combined (multiple saved bookings) screen. Staff-only: a customer self-checking-out has no reason to part-pay online and leave a cash balance for the courier to collect — that's an internal ops call, not a customer-facing payment option. */}
                      {payableSavedBookings.length === 0 && ['ADMIN', 'STAFF', 'ACCOUNTS'].includes(user?.role) && (
                        <div className={`pay-method ${payMethodTab === 'split' ? 'active' : ''}`} onClick={() => setPayMethodTab('split')}>➗ Split</div>
                      )}
                    </div>
                    <p style={{ fontSize: 12.5, color: 'var(--slate)' }}>
                      {payMethodTab === 'cash'
                        ? "No payment happens now — the order is confirmed for pickup and the total is collected in cash when our courier arrives."
                        : payMethodTab === 'split'
                        ? 'Pay part of the total now, the rest in cash when our courier arrives at pickup.'
                        : payMethodTab === 'upi' && payableSavedBookings.length === 0
                        ? 'Scan the QR with any UPI app and pay directly — then enter the reference number below so we can confirm it.'
                        : `You'll enter your ${payMethodTab === 'card' ? 'card' : 'UPI'} details securely in Razorpay's checkout window — Comonn never stores your payment details.`}
                    </p>
                    {payMethodTab === 'split' && (
                      <div style={{ display: 'flex', gap: 14, marginTop: 12, flexWrap: 'wrap' }}>
                        <div className="field" style={{ maxWidth: 200 }}>
                          <label>Cash (₹)</label>
                          <input
                            className="input"
                            type="number"
                            min="0"
                            max={payableTotal}
                            step="1"
                            placeholder="0"
                            value={splitAmount === '' ? '' : Math.max(0, payableTotal - Number(splitAmount)).toFixed(2)}
                            onChange={(e) => {
                              const cash = e.target.value;
                              setSplitAmount(cash === '' ? '' : String(Math.max(0, payableTotal - Number(cash))));
                            }}
                          />
                        </div>
                        <div className="field" style={{ maxWidth: 200 }}>
                          <label>Card / UPI (₹)</label>
                          <input
                            className="input"
                            type="number"
                            min="1"
                            max={payableTotal}
                            step="1"
                            placeholder={`e.g. ${Math.floor(payableTotal / 2)}`}
                            value={splitAmount}
                            onChange={(e) => setSplitAmount(e.target.value)}
                          />
                        </div>
                        <p className="hint" style={{ width: '100%', margin: 0 }}>
                          {splitValid
                            ? `₹${Number(splitAmount).toFixed(2)} charged now via Razorpay, ₹${(payableTotal - Number(splitAmount)).toFixed(2)} due in cash at pickup.`
                            : `Enter a Card/UPI amount between ₹1 and ₹${payableTotal.toFixed(2)} — Cash fills in the rest automatically.`}
                        </p>
                      </div>
                    )}
                  </>
                ) : (
                  <p style={{ fontSize: 12.5, color: 'var(--slate)' }}>
                    Acknowledge the dangerous goods declaration above to see payment options.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="card summary-sidebar" style={{ padding: 26 }}>
            {!pricingPending && payableSavedBookings.length > 0 ? (
              <>
                <h4 style={{ marginBottom: 4 }}>Payment summary</h4>
                <p style={{ fontSize: 12.5, color: 'var(--slate)', marginBottom: 14 }}>
                  Pay for all {payableSavedBookings.length + 1} bookings from this session in one payment.
                </p>
                <div className="sum-line"><span>Order {order.orderNumber}</span><span className="v">₹{Number(order.grandTotal).toFixed(2)}</span></div>
                {payableSavedBookings.map((b) => (
                  <div className="sum-line" key={b.id}><span>Order {b.orderNumber}</span><span className="v">₹{Number(b.grandTotal).toFixed(2)}</span></div>
                ))}
                {/* Warranty/add-on selection applies to every order in the
                    batch (see syncAddons) — shown here as one combined line
                    per add-on so it's visible that it's N orders × the
                    per-order price, not a single flat charge. */}
                {combinedAddonAmount('WARRANTY') > 0 && (
                  <div className="sum-line"><span>Warranty ({payableSavedBookings.length + 1} orders)</span><span className="v">₹{combinedAddonAmount('WARRANTY').toFixed(2)}</span></div>
                )}
                {combinedAddonAmount('CARDBOARD') > 0 && (
                  <div className="sum-line"><span>Cardboard ({payableSavedBookings.length + 1} orders)</span><span className="v">₹{combinedAddonAmount('CARDBOARD').toFixed(2)}</span></div>
                )}
                {combinedAddonAmount('PACKING') > 0 && (
                  <div className="sum-line"><span>Packing ({payableSavedBookings.length + 1} orders)</span><span className="v">₹{combinedAddonAmount('PACKING').toFixed(2)}</span></div>
                )}
                {combinedAddonAmount('WRAPPING') > 0 && (
                  <div className="sum-line"><span>Wrapping ({payableSavedBookings.length + 1} orders)</span><span className="v">₹{combinedAddonAmount('WRAPPING').toFixed(2)}</span></div>
                )}
                <div className="sum-line total" style={{ marginTop: 8 }}>
                  <span>Combined total</span>
                  <span className="v">₹{combinedTotal.toFixed(2)}</span>
                </div>

                {payMethodTab === 'cash' ? (
                  pendingCashBookings.length > 0 && (
                    <p style={{ fontSize: 12, color: 'var(--slate-light)', marginTop: 10 }}>
                      {pendingCashBookings.length} pickup booking{pendingCashBookings.length > 1 ? 's' : ''} ({pendingCashBookings.map((b) => b.orderNumber).join(', ')}) already priced in cash at pickup — included here too.
                    </p>
                  )
                ) : (
                  pendingCashBookings.length > 0 && (
                    <p style={{ fontSize: 12, color: 'var(--slate-light)', marginTop: 10 }}>
                      {pendingCashBookings.length} pickup booking{pendingCashBookings.length > 1 ? 's' : ''} ({pendingCashBookings.map((b) => b.orderNumber).join(', ')}) will need separate confirmation — priced in cash at pickup, not part of this payment.
                    </p>
                  )
                )}

                {error && <div className="error-text" style={{ marginTop: 12 }}>{error}</div>}

                {payMethodTab === 'cash' ? (
                  <button className="btn btn-primary block" style={{ padding: 14, marginTop: 16 }} disabled={!canPay || combinedSubmitting} onClick={handleCombinedCashConfirm}>
                    {combinedSubmitting ? 'Confirming…' : 'Confirm — pay cash at pickup'}
                  </button>
                ) : (
                  <button className="btn btn-primary block" style={{ padding: 14, marginTop: 16 }} disabled={!canPay || combinedSubmitting} onClick={handleCombinedPay}>
                    {combinedSubmitting ? 'Processing…' : `Pay ₹${combinedTotal.toFixed(2)} now`}
                  </button>
                )}
                {!canPay && <p style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--slate-light)', marginTop: 8 }}>Acknowledge the declaration and verify your email to pay.</p>}
                <p style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--slate-light)', marginTop: 12 }}>🔒 Secured by 256-bit SSL encryption</p>
              </>
            ) : (
              <>
            <h4 style={{ marginBottom: 14 }}>Order summary</h4>
            {pricingPending ? (
              <>
                <p style={{ fontSize: 13.5, color: 'var(--slate)', lineHeight: 1.6 }}>
                  This is a pickup booking — weight and dimensions will be assessed by our courier in person, and the shipping price will be confirmed at that time.
                </p>

                {error && <div className="error-text" style={{ marginTop: 12 }}>{error}</div>}

                <button className="btn btn-primary block" style={{ padding: 14, marginTop: 16 }} disabled={!canPay || submitting} onClick={handleConfirmCashBooking}>
                  {submitting ? 'Confirming…' : 'Confirm pickup booking'}
                </button>
              </>
            ) : (
              <>
                <div className="sum-line"><span>{order.service?.name || 'Shipping'} (incl. GST)</span><span className="v">₹{(Number(order.baseFreight) + Number(order.surchargesTotal)).toFixed(2)}</span></div>
                <div className="sum-line"><span>Warranty</span><span className="v" style={{ color: addonAmount('WARRANTY') > 0 ? undefined : 'var(--success)' }}>{addonAmount('WARRANTY') > 0 ? `₹${Number(addonAmount('WARRANTY')).toFixed(2)}` : 'Free'}</span></div>
                <div className="sum-line"><span>Cardboard</span><span className="v">₹{Number(addonAmount('CARDBOARD') || 0).toFixed(2)}</span></div>
                <div className="sum-line"><span>Packing</span><span className="v">₹{Number(addonAmount('PACKING') || 0).toFixed(2)}</span></div>
                <div className="sum-line"><span>Wrapping</span><span className="v">₹{Number(addonAmount('WRAPPING') || 0).toFixed(2)}</span></div>
                {Number(order.discountTotal) > 0 && (
                  <div className="sum-line"><span>Discount ({order.promoCode})</span><span className="v" style={{ color: 'var(--success)' }}>−₹{Number(order.discountTotal).toFixed(2)}</span></div>
                )}

                <div style={{ display: 'flex', gap: 8, margin: '14px 0' }}>
                  <input className="input" placeholder="Promo code" style={{ flex: 1 }} value={promoInput} onChange={(e) => setPromoInput(e.target.value)} />
                  <button type="button" className="btn btn-outline btn-sm" disabled={!promoInput || promoApplying} onClick={applyPromo}>
                    {promoApplying ? '…' : 'Apply'}
                  </button>
                </div>
                {promoError && <div className="error-text" style={{ marginBottom: 8 }}>{promoError}</div>}

                {payMethodTab !== 'cash' && user?.role === 'CUSTOMER' && Number(user?.walletBalance) > 0 && (() => {
                  const walletAvailable = Math.min(Number(user.walletBalance), Number(order.grandTotal));
                  return (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, margin: '10px 0', cursor: 'pointer' }}>
                      <input type="checkbox" checked={useWallet} onChange={(e) => setUseWallet(e.target.checked)} />
                      Use wallet balance (₹{Number(user.walletBalance).toFixed(2)} available — up to ₹{walletAvailable.toFixed(2)} applied here)
                    </label>
                  );
                })()}
                {payMethodTab !== 'cash' && useWallet && Number(user?.walletBalance) > 0 && (
                  <div className="sum-line"><span>Wallet balance applied</span><span className="v" style={{ color: 'var(--success)' }}>−₹{Math.min(Number(user.walletBalance), Number(order.grandTotal)).toFixed(2)}</span></div>
                )}

                <div className="sum-line total"><span>Total</span><span className="v">₹{(payMethodTab === 'cash' ? Number(order.grandTotal) : payableTotal).toFixed(2)}</span></div>

                {error && <div className="error-text" style={{ marginTop: 12 }}>{error}</div>}

                {payMethodTab === 'cash' ? (
                  <>
                    <button className="btn btn-primary block" style={{ padding: 14, marginTop: 16 }} disabled={!canPay || submitting} onClick={handleCashPay}>
                      {submitting ? 'Confirming…' : 'Confirm — pay cash at pickup'}
                    </button>
                    {isStaffUser && (
                      <button
                        type="button"
                        className="btn btn-outline block"
                        style={{ padding: 14, marginTop: 10 }}
                        disabled={!canPay || submitting || pricingPending}
                        title={pricingPending ? 'Price not yet set — not available until this order has a fixed total.' : 'Customer already paid cash in person'}
                        onClick={handleMarkCashPaidNow}
                      >
                        {submitting ? 'Saving…' : '✓ Paid — collected in person'}
                      </button>
                    )}
                  </>
                ) : payMethodTab === 'split' ? (
                  <button className="btn btn-primary block" style={{ padding: 14, marginTop: 16 }} disabled={!canPay || !splitValid || submitting} onClick={handlePay}>
                    {submitting ? 'Processing…' : splitValid ? `Pay ₹${Number(splitAmount).toFixed(2)} now` : 'Enter an amount to pay now'}
                  </button>
                ) : payMethodTab === 'upi' ? (
                  <div>
                    {upiQrError ? (
                      <div className="error-text">{upiQrError}</div>
                    ) : !upiQrInfo ? (
                      <p style={{ fontSize: 13, color: 'var(--slate-light)', textAlign: 'center' }}>Loading QR…</p>
                    ) : upiQrInfo.amount <= 0 ? (
                      <button className="btn btn-primary block" style={{ padding: 14 }} disabled={!canPay || upiSubmitting} onClick={handleUpiQrSubmit}>
                        {upiSubmitting ? 'Processing…' : 'Pay with wallet balance'}
                      </button>
                    ) : (
                      <>
                        <div style={{ textAlign: 'center', marginBottom: 14 }}>
                          <img src={upiQrInfo.qrDataUrl} alt="UPI payment QR code" width={180} height={180} style={{ borderRadius: 10, border: '1px solid var(--line-2)' }} />
                          <p style={{ fontSize: 13, fontWeight: 700, marginTop: 8 }}>₹{upiQrInfo.amount.toFixed(2)}</p>
                          <p style={{ fontSize: 12, color: 'var(--slate-light)' }}>
                            Scan with any UPI app, or pay to <span className="mono">{upiQrInfo.vpa}</span>
                          </p>
                        </div>
                        <div className="field">
                          <label>UPI reference / UTR number <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                          <input className="input" required placeholder="e.g. 123456789012" value={upiReferenceId} onChange={(e) => setUpiReferenceId(e.target.value)} />
                        </div>
                        <div className="field" style={{ marginTop: 10 }}>
                          <label>Payment screenshot (optional)</label>
                          <input className="input" type="file" accept="image/*" onChange={(e) => setUpiAttachment(e.target.files?.[0] || null)} />
                        </div>
                        <button
                          className="btn btn-primary block"
                          style={{ padding: 14, marginTop: 14 }}
                          disabled={!canPay || upiSubmitting || !upiReferenceId.trim()}
                          onClick={handleUpiQrSubmit}
                        >
                          {upiSubmitting ? 'Submitting…' : "I've paid — submit for verification"}
                        </button>
                        <p style={{ fontSize: 11.5, color: 'var(--slate-light)', marginTop: 8 }}>
                          We'll confirm your payment against our bank statement and update this order shortly.
                        </p>
                      </>
                    )}
                  </div>
                ) : (
                  <button className="btn btn-primary block" style={{ padding: 14, marginTop: 16 }} disabled={!canPay || submitting} onClick={handlePay}>
                    {submitting ? 'Processing…' : payableTotal <= 0 ? 'Pay with wallet balance' : `Pay ₹${payableTotal.toFixed(2)} now`}
                  </button>
                )}
                {!canPay && <p style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--slate-light)', marginTop: 8 }}>Acknowledge the declaration and verify your email to pay.</p>}
              </>
            )}
            {!pricingPending && (
              <p style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--slate-light)', marginTop: 12 }}>🔒 Secured by 256-bit SSL encryption</p>
            )}
              </>
            )}
          </div>
        </div>
      </div>

      <div className={`modal-overlay ${showDgModal ? 'open' : ''}`} onClick={() => setShowDgModal(false)}>
        <div className="modal-box" onClick={(e) => e.stopPropagation()}>
          <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <h3 style={{ fontSize: 17 }}>Restricted goods — examples</h3>
            <button onClick={() => setShowDgModal(false)} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer' }}>✕</button>
          </div>
          <p style={{ fontSize: 13, color: 'var(--slate)', marginBottom: 16 }}>These items cannot be shipped through our network:</p>
          <div className="dg-chip-row">
            {DG_ITEMS.map(([icon, label]) => (
              <span className="dg-chip" key={label}><span className="ic">{icon}</span>{label}</span>
            ))}
          </div>
          <button className="btn btn-primary block" style={{ marginTop: 20, padding: 12 }} onClick={() => setShowDgModal(false)}>Got it</button>
        </div>
      </div>
    </div>
  );
}
