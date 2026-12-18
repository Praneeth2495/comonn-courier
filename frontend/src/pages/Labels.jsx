import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import client from '../api/client';
import { useBooking } from '../api/BookingContext';
import { useAuth } from '../api/AuthContext';
import Stepper from '../components/Stepper';
import { getCountryName } from '../utils/countryNames';

export default function Labels() {
  const { order, clearBooking } = useBooking();
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [labels, setLabels] = useState(null);
  const [invoice, setInvoice] = useState(null);
  const [emailedTo, setEmailedTo] = useState(null);
  const [pricingPending, setPricingPending] = useState(false);
  const [cashPending, setCashPending] = useState(false);
  const [pendingPaymentMethod, setPendingPaymentMethod] = useState(null); // 'cash' | 'upi_qr'
  const [hasPassword, setHasPassword] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const didGenerate = useRef(false);

  useEffect(() => {
    if (!order || didGenerate.current) return;
    didGenerate.current = true;
    client
      .post(`/labels/${order.id}/generate`)
      .then(({ data }) => {
        setHasPassword(Boolean(data.hasPassword));
        if (data.pricingPending) {
          setPricingPending(true);
          setEmailedTo(data.emailedTo);
        } else if (data.cashPending) {
          setCashPending(true);
          setPendingPaymentMethod(data.paymentMethod);
        } else {
          setLabels(data.labels);
          setInvoice(data.invoice);
          setEmailedTo(data.emailedTo);
        }
      })
      .catch((err) => setError(err.response?.data?.error || 'Could not generate your labels.'))
      .finally(() => setLoading(false));
  }, [order]);

  if (!order) {
    return (
      <div className="wrap section-narrow" style={{ textAlign: 'center' }}>
        <p className="lead">No order in progress yet.</p>
        <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={() => navigate('/quote')}>Get a quote</button>
      </div>
    );
  }

  return (
    <div>
      <div id="stepper-labels"><Stepper activeKey="labels" interactive={false} /></div>
      <div className="section" style={{ paddingTop: 20, maxWidth: 960, margin: '0 auto' }}>
        <div style={{ textAlign: 'center', marginBottom: 8 }}>
          <span className="pill pill-success" style={{ marginBottom: 14 }}>✓ Booking confirmed</span>
          <h2 className="h-lg" style={{ marginTop: 10 }}>
            {pricingPending ? 'Your pickup is booked' : cashPending ? 'Order confirmed' : 'Download your shipping labels'}
          </h2>
          <p className="lead" style={{ marginTop: 8 }}>
            {pricingPending
              ? "We'll weigh and price your shipment at pickup — no label to print yet."
              : cashPending
              ? 'No payment has been taken yet — here are your booking details.'
              : 'Print and attach these to each package before pickup.'}
          </p>
        </div>

        {loading && <p className="lead" style={{ textAlign: 'center' }}>Confirming your booking…</p>}
        {error && <div className="error-text" style={{ textAlign: 'center' }}>{error}</div>}

        {pricingPending && !loading && (
          <>
            <div className="card" style={{ padding: 26, marginTop: 24, textAlign: 'center' }}>
              <div className="addr-grid" style={{ margin: '0 0 18px' }}>
                <div className="addr-block"><div className="lbl">Order</div><p>{order.orderNumber}</p></div>
              </div>
              <p style={{ fontSize: 13.5, color: 'var(--slate)', lineHeight: 1.6 }}>
                Our courier will collect your shipment, weigh and measure it in person, confirm the final price, and collect payment in cash. Shipping labels will be printed and attached by the courier at pickup.
              </p>
            </div>

            {emailedTo && (
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', background: 'var(--success-bg)', borderRadius: 12, padding: '16px 18px', marginTop: 22 }}>
                <span style={{ fontSize: 18, lineHeight: 1 }}>✉️</span>
                <p style={{ fontSize: 13.5, color: 'var(--success)' }}>
                  A booking confirmation has been emailed to <b>{emailedTo}</b>.
                </p>
              </div>
            )}

            <GuestOrDashboardCta user={user} authLoading={authLoading} order={order} clearBooking={clearBooking} navigate={navigate} hasPassword={hasPassword} />
          </>
        )}

        {cashPending && !loading && (
          <div className="card" style={{ padding: 26, marginTop: 24, textAlign: 'center' }}>
            <div className="addr-grid" style={{ margin: '0 0 18px' }}>
              <div className="addr-block"><div className="lbl">Order</div><p>{order.orderNumber}</p></div>
            </div>
            <p style={{ fontSize: 13.5, color: 'var(--slate)', lineHeight: 1.6 }}>
              {pendingPaymentMethod === 'upi_qr'
                ? "Your order is confirmed for pickup — we're verifying your UPI payment against our bank statement. Shipping labels and your invoice will be available here once that's confirmed."
                : `Your order is confirmed for pickup — ₹${Number(order.grandTotal).toFixed(2)} will be collected in cash when our courier arrives. Shipping labels and your invoice will be available here once that payment is confirmed.`}
            </p>
          </div>
        )}

        {labels && (
          <>
            <div className="table-wrap" style={{ marginTop: 30 }}>
              <div className={`label-row${invoice ? ' has-invoice' : ''}`} style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--slate-light)', fontWeight: 700 }}>
                <div>Order ID</div><div>Origin</div><div>Destination</div><div>Label</div>{invoice && <div>Invoice</div>}
              </div>
              {labels.map((l) => (
                <div className={`label-row${invoice ? ' has-invoice' : ''}`} key={l.id}>
                  <div className="oid"><span className="oid-mobile-label">Order ID: </span>{order.orderNumber}{labels.length > 1 ? ` (${l.packageIndex}/${labels.length})` : ''}</div>
                  <div className="addr"><b>Pickup</b>{order.senderAddress?.city}, {getCountryName(order.senderAddress?.countryCode)}</div>
                  <div className="addr"><b>Delivery</b>{order.receiverAddress?.city}, {getCountryName(order.receiverAddress?.countryCode)}</div>
                  <div>
                    <a
                      className="btn btn-dark btn-sm"
                      href={`${import.meta.env.VITE_API_BASE_URL || '/api'}${l.downloadUrl}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      ⬇ Download label
                    </a>
                  </div>
                  {/* One invoice per order, not per package — repeated on
                      every row for multi-package orders rather than
                      singled out on just the first, so the grid's column
                      count (and the mobile stacked layout) stays identical
                      across every row. */}
                  {invoice && (
                    <div>
                      <a
                        className="btn btn-outline btn-sm"
                        href={`${import.meta.env.VITE_API_BASE_URL || '/api'}${invoice.downloadUrl}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        ⬇ Download invoice
                      </a>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {emailedTo && (
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', background: 'var(--success-bg)', borderRadius: 12, padding: '16px 18px', marginTop: 22 }}>
                <span style={{ fontSize: 18, lineHeight: 1 }}>✉️</span>
                <p style={{ fontSize: 13.5, color: 'var(--success)' }}>
                  These labels and your invoice have also been emailed to your verified address — <b>{emailedTo}</b>.
                </p>
              </div>
            )}

            <GuestOrDashboardCta user={user} authLoading={authLoading} order={order} clearBooking={clearBooking} navigate={navigate} hasPassword={hasPassword} />
          </>
        )}
      </div>
    </div>
  );
}

// Logged-in customers go to their dashboard as before. Guests have no
// dashboard to go to — a booking-time account was created for them behind
// the scenes (see accountProvisioning.js). Rather than sending them through
// the forgot-password email round-trip, jump straight to the same "create
// password" screen used from the account-creation email — the order id
// itself (see issuePasswordSetLink) is enough to prove they just completed
// this checkout with a verified email, so a fresh token is issued instantly.
function GuestOrDashboardCta({ user, authLoading, order, clearBooking, navigate, hasPassword }) {
  const [issuing, setIssuing] = useState(false);
  const [error, setError] = useState('');

  // AuthContext hydrates `user` synchronously from a locally-cached
  // localStorage value, then corrects it asynchronously via /auth/me — that
  // cached value can be stale (e.g. left over from a session that's since
  // expired or logged out elsewhere). Rendering before that revalidation
  // finishes risked showing "Go to my orders" for what's actually a guest
  // booking. Wait for it so the guest-vs-logged-in branch below is accurate.
  if (authLoading) return null;

  if (user) {
    return (
      <button className="btn btn-outline block" style={{ marginTop: 22 }} onClick={() => { clearBooking(); navigate('/dashboard'); }}>
        Go to my orders
      </button>
    );
  }

  // The order's email already belongs to an account with a real,
  // user-chosen password (either self-registered, or a guest account from
  // an earlier order that already completed setup) — "Set up my password"
  // would be confusing/wrong here, so send them to log in instead.
  if (hasPassword) {
    const email = order.otpEmail;
    return (
      <div style={{ marginTop: 22 }}>
        <p style={{ fontSize: 13, color: 'var(--slate)', textAlign: 'center', marginBottom: 10 }}>
          {email ? <>Account already existed for this sender. Username: <b>{email}</b>.</> : 'Account already existed for this sender.'}
        </p>
        <button
          className="btn btn-outline block"
          onClick={() => { clearBooking(); navigate(email ? `/login?email=${encodeURIComponent(email)}` : '/login'); }}
        >
          Login
        </button>
      </div>
    );
  }

  async function setUpPassword() {
    setIssuing(true);
    setError('');
    try {
      const { data } = await client.post(`/orders/${order.id}/password-set-link`);
      clearBooking();
      navigate(`/set-password?token=${encodeURIComponent(data.token)}`);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not start account setup — please use the link from your confirmation email instead.');
      setIssuing(false);
    }
  }

  const email = order.otpEmail;
  return (
    <div style={{ marginTop: 22 }}>
      <p style={{ fontSize: 13, color: 'var(--slate)', textAlign: 'center', marginBottom: 10 }}>
        {email ? <>You can track this order any time from your account — <b>{email}</b>. Set a password to get started.</> : 'You can track this order any time by setting up a password for your account.'}
      </p>
      <button className="btn btn-outline block" disabled={issuing} onClick={setUpPassword}>
        {issuing ? 'One moment…' : 'Set up my password →'}
      </button>
      {error && <p className="error-text" style={{ marginTop: 8, textAlign: 'center' }}>{error}</p>}
    </div>
  );
}
