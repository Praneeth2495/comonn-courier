import { useRef, useState } from 'react';
import client from '../api/client';

function emptyItem() {
  return { itemType: 'Box', actualWeightKg: '', lengthCm: '', widthCm: '', heightCm: '', quantity: 1 };
}

function addressFromOrder(addr) {
  return {
    contactName: addr?.contactName || '',
    phone: addr?.phone || '',
    email: addr?.email || '',
    instructions: addr?.instructions || '',
    line1: addr?.line1 || '',
    line2: addr?.line2 || '',
    city: addr?.city || '',
    state: addr?.state || '',
    postcode: addr?.postcode || '',
    eircode: addr?.eircode || '',
    countryCode: addr?.countryCode || '',
  };
}

// Full re-booking-style edit (sender/receiver addresses, items, declared
// value, contents, and service/price) in a single popup on the same page,
// submitted straight to the same PATCH /orders/:id/details the
// customer-facing Quote→Details flow itself calls on save — rather than
// sending staff through that multi-step flow (which assumes a full-page
// booking session, not an in-place admin edit) just to correct a few
// fields. Service/price isn't recalculated automatically on every edit
// (that would mean a network round-trip per keystroke) — staff click
// "Recalculate price" once they're happy with the address/item changes,
// same deliberate-step shape as the booking flow's own "Choose a service"
// list (same .rate-card markup, reused as-is).
export default function EditOrderModal({ order, onClose, onSaved }) {
  const [sender, setSender] = useState(() => addressFromOrder(order.senderAddress));
  const [receiver, setReceiver] = useState(() => addressFromOrder(order.receiverAddress));
  const [items, setItems] = useState(() =>
    (order.items || []).map((it) => ({
      itemType: it.itemType || 'Box',
      actualWeightKg: it.actualWeightKg ?? '',
      lengthCm: it.lengthCm ?? '',
      widthCm: it.widthCm ?? '',
      heightCm: it.heightCm ?? '',
      quantity: it.quantity ?? 1,
    }))
  );
  const [declaredValue, setDeclaredValue] = useState(order.declaredValue != null ? String(order.declaredValue) : '0');
  const [contentsDescription, setContentsDescription] = useState(order.contentsDescription || '');
  // Seeded with the order's own current service/price so "save without
  // recalculating" still submits a valid serviceCode unchanged — only
  // overwritten once staff explicitly fetch fresh quotes below.
  const [quotes, setQuotes] = useState(null);
  const [selectedQuote, setSelectedQuote] = useState(
    order.pricingPending
      ? null
      : {
          service: { code: order.service?.code, name: order.service?.name, transitDays: order.service ? `${order.service.transitDaysMin}-${order.service.transitDaysMax}` : '' },
          pricing: { unitPrice: 0, grandTotal: Number(order.grandTotal) || 0 },
          weight: { chargeableWeightKg: Number(order.chargeableWeightKg) || 0 },
        }
  );
  const [quotesLoading, setQuotesLoading] = useState(false);
  const [quotesError, setQuotesError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showValidation, setShowValidation] = useState(false);
  const formRef = useRef(null);

  function updateAddressField(setAddr) {
    return (field, value) => setAddr((prev) => ({ ...prev, [field]: value }));
  }
  const updateSender = updateAddressField(setSender);
  const updateReceiver = updateAddressField(setReceiver);

  function updateItem(idx, field, value) {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, [field]: value } : it)));
  }
  function addItem() {
    setItems((prev) => [...prev, emptyItem()]);
  }
  function removeItem(idx) {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  }

  function toQuoteItems() {
    return items.map((it) => ({
      itemType: it.itemType,
      actualWeightKg: Number(it.actualWeightKg) || 0,
      lengthCm: it.lengthCm ? Number(it.lengthCm) : undefined,
      widthCm: it.widthCm ? Number(it.widthCm) : undefined,
      heightCm: it.heightCm ? Number(it.heightCm) : undefined,
      quantity: Number(it.quantity) || 1,
    }));
  }

  // Same POST /quote the Book page itself calls — returns every active
  // service's price for the current addresses/items, so staff pick a
  // service exactly the way a customer would, with the new price visible
  // before saving rather than guessing what an edit changed it to.
  async function fetchQuotes() {
    setQuotesLoading(true);
    setQuotesError('');
    setQuotes(null);
    try {
      const { data } = await client.post('/quote', {
        destinationCountryCode: receiver.countryCode,
        destinationPostcode: receiver.postcode,
        items: toQuoteItems(),
        originPostcode: sender.postcode || undefined,
        originState: sender.state || undefined,
      });
      setQuotes(data.quotes);
      setSelectedQuote(data.quotes.find((q) => q.service.code === selectedQuote?.service.code) || data.quotes[0] || null);
    } catch (err) {
      setQuotesError(err.response?.data?.error || 'Could not get an updated price — please check the addresses and items.');
    } finally {
      setQuotesLoading(false);
    }
  }

  function toAddressPayload(addr) {
    return {
      contactName: addr.contactName,
      phone: addr.phone,
      email: addr.email || undefined,
      instructions: addr.instructions || undefined,
      line1: addr.line1,
      line2: addr.line2 || undefined,
      city: addr.city,
      state: addr.state || undefined,
      postcode: addr.postcode,
      eircode: addr.countryCode === 'IE' ? addr.eircode : undefined,
      countryCode: addr.countryCode,
    };
  }

  async function submit(e) {
    e.preventDefault();
    if (!formRef.current.checkValidity()) {
      setShowValidation(true);
      const firstInvalid = formRef.current.querySelector(':invalid');
      firstInvalid?.focus();
      firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!order.pricingPending && !selectedQuote) {
      setError('Please choose a service — click "Recalculate price" below.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const payload = {
        serviceCode: order.pricingPending ? undefined : selectedQuote.service.code,
        sender: toAddressPayload(sender),
        receiver: toAddressPayload(receiver),
        items: toQuoteItems(),
        declaredValue: Number(declaredValue) || 0,
        contentsDescription,
        pricingPending: Boolean(order.pricingPending),
      };
      const { data } = await client.patch(`/orders/${order.id}/details`, payload);
      onSaved(data.order);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save these changes.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 720 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
          <h3>Edit order {order.orderNumber}</h3>
          <button onClick={onClose} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
        </div>
        <form ref={formRef} noValidate onSubmit={submit} className={`form-stack ${showValidation ? 'validate-shown' : ''}`}>
          <h4 style={{ marginBottom: 2 }}>Sender</h4>
          <AddressFields addr={sender} onChange={updateSender} />

          <h4 style={{ marginTop: 10, marginBottom: 2 }}>Receiver</h4>
          <AddressFields addr={receiver} onChange={updateReceiver} isReceiver />

          <h4 style={{ marginTop: 10, marginBottom: 2 }}>Items</h4>
          {items.map((it, idx) => (
            <div key={idx} className="card" style={{ padding: 12, marginBottom: 8, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div className="field" style={{ flex: '1 1 110px' }}>
                <label>Type</label>
                <input className="input" required value={it.itemType} onChange={(e) => updateItem(idx, 'itemType', e.target.value)} />
              </div>
              <div className="field" style={{ flex: '1 1 90px' }}>
                <label>Weight (kg)</label>
                <input className="input" type="number" min="0.01" step="0.01" required value={it.actualWeightKg} onChange={(e) => updateItem(idx, 'actualWeightKg', e.target.value)} />
              </div>
              <div className="field" style={{ flex: '1 1 70px' }}>
                <label>L (cm)</label>
                <input className="input" type="number" min="0" value={it.lengthCm} onChange={(e) => updateItem(idx, 'lengthCm', e.target.value)} />
              </div>
              <div className="field" style={{ flex: '1 1 70px' }}>
                <label>W (cm)</label>
                <input className="input" type="number" min="0" value={it.widthCm} onChange={(e) => updateItem(idx, 'widthCm', e.target.value)} />
              </div>
              <div className="field" style={{ flex: '1 1 70px' }}>
                <label>H (cm)</label>
                <input className="input" type="number" min="0" value={it.heightCm} onChange={(e) => updateItem(idx, 'heightCm', e.target.value)} />
              </div>
              <div className="field" style={{ flex: '1 1 70px' }}>
                <label>Qty</label>
                <input className="input" type="number" min="1" required value={it.quantity} onChange={(e) => updateItem(idx, 'quantity', e.target.value)} />
              </div>
              {items.length > 1 && (
                <button type="button" className="btn btn-outline btn-sm" onClick={() => removeItem(idx)}>Remove</button>
              )}
            </div>
          ))}
          <button type="button" className="btn btn-outline btn-sm" style={{ alignSelf: 'flex-start' }} onClick={addItem}>+ Add item</button>

          {!order.pricingPending && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
                <h4 style={{ margin: 0 }}>Service &amp; price</h4>
                <button type="button" className="btn btn-outline btn-sm" disabled={quotesLoading} onClick={fetchQuotes}>
                  {quotesLoading ? 'Fetching…' : 'Recalculate price'}
                </button>
              </div>
              {quotesError && <div className="error-text">{quotesError}</div>}
              {quotes ? (
                quotes.map((q) => {
                  const isSelected = selectedQuote?.service.code === q.service.code;
                  const isExpress = q.service.code === 'EXPRESS';
                  return (
                    <div
                      key={q.service.code}
                      className={`rate-card ${isExpress ? 'rate-card-express' : 'rate-card-economy'} ${isSelected ? 'selected' : ''}`}
                      onClick={() => setSelectedQuote(q)}
                      style={{ cursor: 'pointer' }}
                    >
                      <div className="rate-left">
                        <div className="rate-name">{q.service.name}</div>
                        <div className="rate-meta">{q.service.transitDays} business days</div>
                      </div>
                      <div className="rate-price-chip">
                        <div className="rate-price-unit">₹{q.pricing.unitPrice} <span>/ kg</span></div>
                        <div className="rate-price-total">₹{q.pricing.grandTotal.toFixed(2)}</div>
                        <div className="rate-price-note">{q.weight.chargeableWeightKg} kg billed</div>
                      </div>
                      <button type="button" className={isSelected ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}>
                        {isSelected ? 'Selected' : 'Select'}
                      </button>
                    </div>
                  );
                })
              ) : (
                selectedQuote && (
                  <p style={{ fontSize: 12.5, color: 'var(--slate-light)' }}>
                    Current: <b>{selectedQuote.service.name}</b> — ₹{selectedQuote.pricing.grandTotal.toFixed(2)}. Click "Recalculate price" after editing addresses/items to update this.
                  </p>
                )
              )}
            </>
          )}

          <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
            <div className="field" style={{ flex: 1 }}>
              <label>Declared value (₹)</label>
              <input className="input" type="number" min="0" step="0.01" value={declaredValue} onChange={(e) => setDeclaredValue(e.target.value)} />
            </div>
            <div className="field" style={{ flex: 2 }}>
              <label>Contents description</label>
              <input className="input" value={contentsDescription} onChange={(e) => setContentsDescription(e.target.value)} />
            </div>
          </div>

          {error && <div className="error-text">{error}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
            <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" style={{ flex: 1 }} disabled={submitting}>{submitting ? 'Saving…' : 'Save changes'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AddressFields({ addr, onChange, isReceiver }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 6 }}>
      <div style={{ display: 'flex', gap: 10 }}>
        <div className="field" style={{ flex: 1 }}>
          <label>Name <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
          <input className="input" required value={addr.contactName} onChange={(e) => onChange('contactName', e.target.value)} />
        </div>
        <div className="field" style={{ flex: 1 }}>
          <label>Phone <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
          <input className="input" required value={addr.phone} onChange={(e) => onChange('phone', e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label>Email</label>
        <input className="input" type="email" value={addr.email} onChange={(e) => onChange('email', e.target.value)} />
      </div>
      <div className="field">
        <label>Address line 1 <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
        <input className="input" required value={addr.line1} onChange={(e) => onChange('line1', e.target.value)} />
      </div>
      <div className="field">
        <label>Address line 2</label>
        <input className="input" value={addr.line2} onChange={(e) => onChange('line2', e.target.value)} />
      </div>
      <div style={{ display: 'flex', gap: 10 }}>
        <div className="field" style={{ flex: 1 }}>
          <label>City <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
          <input className="input" required value={addr.city} onChange={(e) => onChange('city', e.target.value)} />
        </div>
        <div className="field" style={{ flex: 1 }}>
          <label>State</label>
          <input className="input" value={addr.state} onChange={(e) => onChange('state', e.target.value)} />
        </div>
      </div>
      <div style={{ display: 'flex', gap: 10 }}>
        <div className="field" style={{ flex: 1 }}>
          <label>Postcode <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
          <input className="input" required value={addr.postcode} onChange={(e) => onChange('postcode', e.target.value)} />
        </div>
        {addr.countryCode === 'IE' && (
          <div className="field" style={{ flex: 1 }}>
            <label>Eircode</label>
            <input className="input" value={addr.eircode} onChange={(e) => onChange('eircode', e.target.value)} />
          </div>
        )}
        <div className="field" style={{ flex: 1 }}>
          <label>Country code <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
          <input className="input" required maxLength={2} style={{ textTransform: 'uppercase' }} value={addr.countryCode} onChange={(e) => onChange('countryCode', e.target.value.toUpperCase())} />
        </div>
      </div>
      {isReceiver && (
        <div className="field">
          <label>Delivery instructions</label>
          <input className="input" value={addr.instructions} onChange={(e) => onChange('instructions', e.target.value)} />
        </div>
      )}
    </div>
  );
}
