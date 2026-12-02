import { Suspense, useEffect, useRef, useState } from 'react';
import { lazyWithReload as lazy } from '../utils/lazyWithReload';
import client from '../api/client';
import { useAuth } from '../api/AuthContext';
import { COUNTRY_NAMES } from '../utils/countryNames';
import LoadingLogo from './LoadingLogo';
import { formatDateTime as fmtDate, formatDateShort } from '../utils/dateFormat';
import { abbreviateInState } from '../utils/regionNames';

// Mirrors backend/src/constants/pages.js's PRINTLABEL_TAB_KEYS. Empty
// allowedPrintLabelTabs = no restriction (every tab visible), same "open
// by default" convention as allowedOrderTabs/allowedAccountsTabs.
const PRINTLABEL_TAB_KEYS = ['scan', 'manual'];

// Lazy-loaded: pulls in @zxing — no reason to ship that to every visitor of
// the (mostly public) app bundle when only staff/admin ever open it.
const BarcodeCameraScanner = lazy(() => import('./BarcodeCameraScanner'));

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api';

export default function PrintLabelPanel() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const allowedPrintLabelTabs = user?.allowedPrintLabelTabs || [];
  const canSeeTab = (key) => isAdmin || allowedPrintLabelTabs.length === 0 || allowedPrintLabelTabs.includes(key);
  const [subTab, setSubTab] = useState(() => (canSeeTab('scan') ? 'scan' : PRINTLABEL_TAB_KEYS.find(canSeeTab) || 'scan'));

  return (
    <div>
      <h1 className="h-lg" style={{ marginBottom: 16 }}>Print Label</h1>

      <div className="dash-tabs" style={{ marginBottom: 16 }}>
        {canSeeTab('scan') && <button className={`dash-tab ${subTab === 'scan' ? 'active' : ''}`} onClick={() => setSubTab('scan')}>Scan &amp; Print</button>}
        {canSeeTab('manual') && <button className={`dash-tab ${subTab === 'manual' ? 'active' : ''}`} onClick={() => setSubTab('manual')}>Manual Label</button>}
      </div>

      {subTab === 'scan' && canSeeTab('scan') && <ScanAndPrintTab />}
      {subTab === 'manual' && canSeeTab('manual') && <ManualLabelTab />}
    </div>
  );
}

// Staff enter or scan a label's printed barcode (physical scanner, camera,
// or typed) to reprint it directly — no need to hunt down the order first.
// Opens the label PDF inline (same ?inline=1 pattern as the "View label"
// button elsewhere), letting the browser's own print dialog handle it.
function ScanAndPrintTab() {
  const [code, setCode] = useState('');
  const [showCamera, setShowCamera] = useState(false);
  const [history, setHistory] = useState([]); // recently printed, most recent first

  function printByCode(raw) {
    const barcodeValue = (raw || '').trim();
    if (!barcodeValue) return;
    window.open(`${API_BASE}/labels/download/barcode/${encodeURIComponent(barcodeValue)}?inline=1`, '_blank');
    setHistory((prev) => [barcodeValue, ...prev.filter((c) => c !== barcodeValue)].slice(0, 10));
    setCode('');
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      printByCode(code);
    }
  }

  return (
    <div>
      <p className="lead" style={{ marginBottom: 16, fontSize: 13.5 }}>
        Scan (physical scanner or camera) or type a label's barcode to open and print it again.
      </p>

      <div className="card" style={{ padding: 24, maxWidth: 480 }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            className="input"
            placeholder="Scan or type barcode…"
            autoFocus
            style={{ flex: 1 }}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          <button type="button" className="btn btn-outline" style={{ flex: 'none' }} onClick={() => setShowCamera(true)}>📷 Camera</button>
        </div>
        <button
          type="button"
          className="btn btn-primary block"
          style={{ marginTop: 14, padding: 12 }}
          disabled={!code.trim()}
          onClick={() => printByCode(code)}
        >
          🖨️ Print label
        </button>
      </div>

      {history.length > 0 && (
        <div className="card" style={{ padding: 20, maxWidth: 480, marginTop: 20 }}>
          <h4 style={{ marginBottom: 10, fontSize: 14 }}>Recently printed</h4>
          {history.map((c, i) => (
            <div
              key={c}
              style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, padding: '8px 0',
                borderBottom: i < history.length - 1 ? '1px solid var(--line)' : 'none',
              }}
            >
              <span className="mono">{c}</span>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => printByCode(c)}>Reprint</button>
            </div>
          ))}
        </div>
      )}

      {showCamera && (
        <Suspense fallback={null}>
          <BarcodeCameraScanner onScan={printByCode} onClose={() => setShowCamera(false)} />
        </Suspense>
      )}
    </div>
  );
}

function addressSummary(addr) {
  return [addr.city, addr.suburb, addr.countryCode].filter(Boolean).join(', ') || '—';
}

// A batch's result modal (just created, or just edited) needs these same
// five fields regardless of which action produced it — centralized so
// LabelFormModal's and EditGenerateModal's "done" handlers build an
// identical shape for `viewing`.
function toViewingState(batch, labels) {
  return {
    referenceNumber: batch.orderId || batch.referenceNumber,
    batchId: batch.id,
    hasMaster: batch.hasMaster,
    consignmentGenerated: batch.consignmentGenerated,
    loadSheetGenerated: batch.loadSheetGenerated,
    labels,
  };
}

function ManualLabelTab() {
  const [batches, setBatches] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState(null); // the batch row being edited (add missing documents)
  const [editingDetails, setEditingDetails] = useState(null); // the batch row being edited (full details, via the reference number)
  const [viewing, setViewing] = useState(null); // { referenceNumber, batchId, hasMaster, consignmentGenerated, loadSheetGenerated, labels }

  function load() {
    client.get('/labels/manual/history').then(({ data }) => setBatches(data.batches)).catch(() => setBatches([]));
  }
  useEffect(load, []);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <p className="lead" style={{ fontSize: 13.5, maxWidth: 480 }}>For a shipment with no order behind it — e.g. an internal transfer.</p>
        <button type="button" className="btn btn-primary" onClick={() => setShowCreate(true)}>+ Create Label</button>
      </div>

      <h3 className="h-md" style={{ marginBottom: 12 }}>History</h3>
      {batches === null ? <LoadingLogo /> : (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Reference (Order ID)</th><th>From</th><th>To</th><th>Qty</th><th>Created by</th><th>Created</th><th></th></tr></thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id}>
                  <td className="mono">
                    <a
                      href="#"
                      style={{ color: 'var(--cobalt)', fontWeight: 600 }}
                      onClick={(e) => { e.preventDefault(); setEditingDetails(b); }}
                      title="View and edit this batch's saved details"
                    >
                      {b.orderId || b.referenceNumber}
                    </a>
                  </td>
                  <td>{addressSummary(b.fromAddress)}</td>
                  <td>{addressSummary(b.toAddress)}</td>
                  <td>{b.quantity}</td>
                  <td>{b.createdBy?.fullName || '—'}</td>
                  <td>{fmtDate(b.createdAt)}</td>
                  <td>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {b.labels.length > 0 && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => setViewing(toViewingState(b, b.labels))}
                        >
                          Labels
                        </button>
                      )}
                      {b.hasMaster && (
                        <a className="btn btn-outline btn-sm" href={`${API_BASE}/labels/manual/${b.id}/master?inline=1`} target="_blank" rel="noreferrer">
                          Master
                        </a>
                      )}
                      {b.consignmentGenerated && (
                        <a className="btn btn-outline btn-sm" href={`${API_BASE}/labels/manual/${b.id}/consignment?inline=1`} target="_blank" rel="noreferrer">
                          Consignment sheet
                        </a>
                      )}
                      {b.loadSheetGenerated && (
                        <a className="btn btn-outline btn-sm" href={`${API_BASE}/labels/manual/${b.id}/load-sheet?inline=1`} target="_blank" rel="noreferrer">
                          Load sheet
                        </a>
                      )}
                      {(b.labels.length === 0 || !b.consignmentGenerated || !b.loadSheetGenerated) && (
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing(b)}>
                          Edit
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {batches.length === 0 && (
                <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '24px 0' }}>No manual labels created yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {showCreate && (
        <LabelFormModal
          onClose={() => setShowCreate(false)}
          onSaved={(result) => {
            setShowCreate(false);
            load();
            setViewing(toViewingState(result.batch, result.labels));
          }}
        />
      )}

      {editingDetails && (
        <LabelFormModal
          editBatch={editingDetails}
          onClose={() => setEditingDetails(null)}
          onSaved={(result) => {
            setEditingDetails(null);
            load();
            setViewing(toViewingState(result.batch, result.labels));
          }}
        />
      )}

      {editing && (
        <EditGenerateModal
          batch={editing}
          onClose={() => setEditing(null)}
          onGenerated={(result) => {
            setEditing(null);
            load();
            setViewing(toViewingState(result.batch, result.labels));
          }}
        />
      )}

      {viewing && (
        <div className="modal-overlay open" onClick={() => setViewing(null)}>
          <div className="modal-box" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
              <h3>Labels</h3>
              <button onClick={() => setViewing(null)} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--slate-light)', marginBottom: 16 }}>Order ID <span className="mono">{viewing.referenceNumber}</span></p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {viewing.consignmentGenerated && (
                <a
                  className="btn btn-outline btn-sm btn-wrap"
                  href={`${API_BASE}/labels/manual/${viewing.batchId}/consignment?inline=1`}
                  target="_blank"
                  rel="noreferrer"
                >
                  View &amp; print consignment sheet (sender + receiver copy)
                </a>
              )}
              {viewing.loadSheetGenerated && (
                <a
                  className="btn btn-outline btn-sm btn-wrap"
                  href={`${API_BASE}/labels/manual/${viewing.batchId}/load-sheet?inline=1`}
                  target="_blank"
                  rel="noreferrer"
                >
                  View &amp; print load sheet
                </a>
              )}
              {viewing.hasMaster && (
                <a
                  className="btn btn-primary btn-sm btn-wrap"
                  href={`${API_BASE}/labels/manual/${viewing.batchId}/master?inline=1`}
                  target="_blank"
                  rel="noreferrer"
                >
                  View &amp; print master label (all {viewing.labels.length} pages)
                </a>
              )}
              {viewing.labels.map((l) => (
                <a
                  key={l.id}
                  className="btn btn-outline btn-sm btn-wrap"
                  href={`${API_BASE}/labels/download/${l.id}?inline=1`}
                  target="_blank"
                  rel="noreferrer"
                >
                  View &amp; print label {viewing.labels.length > 1 ? `${l.packageIndex} of ${viewing.labels.length}` : ''}
                </a>
              ))}
            </div>
            <button type="button" className="btn btn-primary block" style={{ marginTop: 16, padding: 12 }} onClick={() => setViewing(null)}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}

function emptyAddress() {
  return { businessName: '', street: '', suburb: '', city: '', state: '', pin: '', countryCode: '' };
}

function AddressFields({ label, value, onChange }) {
  function set(field, v) {
    onChange({ ...value, [field]: v });
  }
  return (
    <div style={{ border: '1px solid var(--line-2)', borderRadius: 10, padding: 14, marginBottom: 14 }}>
      <h4 style={{ fontSize: 13.5, marginBottom: 10 }}>{label} address</h4>
      <div className="field">
        <label>Business name</label>
        <input className="input" placeholder="Optional" value={value.businessName} onChange={(e) => set('businessName', e.target.value)} />
      </div>
      <div className="field">
        <label>Street <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
        <input className="input" required value={value.street} onChange={(e) => set('street', e.target.value)} />
      </div>
      <div className="field">
        <label>Sub-urb</label>
        <input className="input" placeholder="Optional" value={value.suburb} onChange={(e) => set('suburb', e.target.value)} />
      </div>
      <div style={{ display: 'flex', gap: 10 }}>
        <div className="field" style={{ flex: 1 }}>
          <label>City</label>
          <input className="input" placeholder="Optional" value={value.city} onChange={(e) => set('city', e.target.value)} />
        </div>
        <div className="field" style={{ flex: 1 }}>
          <label>State <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
          <input className="input" required value={value.state} onChange={(e) => set('state', e.target.value)} />
        </div>
        <div className="field" style={{ flex: 1 }}>
          <label>Pin</label>
          <input className="input" placeholder="Optional" value={value.pin} onChange={(e) => set('pin', e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label>Country <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
        <select className="input" required value={value.countryCode} onChange={(e) => set('countryCode', e.target.value)}>
          <option value="" disabled>Select country</option>
          {Object.entries(COUNTRY_NAMES).map(([code, name]) => (
            <option key={code} value={code}>{name}</option>
          ))}
        </select>
      </div>
    </div>
  );
}

function emptyItem() {
  return { itemType: 'Box', quantity: '1', actualWeightKg: '', lengthCm: '', widthCm: '', heightCm: '' };
}

// Rehydrates a saved batch's items/addresses back into this form's
// (string-based, controlled-input) shape — the inverse of parseItems/
// trimAddressFields on the backend. Used only when editing — a fresh
// Create starts from emptyItem()/emptyAddress() instead.
function itemFromBatch(it) {
  return {
    itemType: it.itemType || 'Box',
    quantity: String(it.quantity ?? '1'),
    actualWeightKg: it.actualWeightKg != null ? String(it.actualWeightKg) : '',
    lengthCm: it.lengthCm ? String(it.lengthCm) : '',
    widthCm: it.widthCm ? String(it.widthCm) : '',
    heightCm: it.heightCm ? String(it.heightCm) : '',
  };
}
function addressFromBatch(addr) {
  const base = emptyAddress();
  return addr ? { ...base, ...addr } : base;
}

// Shared by "+ Create Label" (fresh, POST) and the history view's
// clickable reference number (pre-filled from `editBatch`, PUT) — same
// fields either way, just a different submit target and no generate-
// checkboxes when editing (saving an edit always refreshes whatever was
// already generated, rather than letting staff pick pieces again).
function LabelFormModal({ editBatch, onClose, onSaved }) {
  const isEdit = Boolean(editBatch);
  const [orderId, setOrderId] = useState(editBatch?.orderId || '');
  const [refNumber, setRefNumber] = useState(editBatch?.refNumber || '');
  const [service, setService] = useState(editBatch?.service || '');
  const [truckType, setTruckType] = useState(editBatch?.truckType || '');
  const [truckCustom, setTruckCustom] = useState(Boolean(editBatch?.truckType) && !['FTL', 'LCL'].includes(editBatch?.truckType));
  const [fromAddress, setFromAddress] = useState(() => addressFromBatch(editBatch?.fromAddress));
  const [toAddress, setToAddress] = useState(() => addressFromBatch(editBatch?.toAddress));
  const [items, setItems] = useState(() => (editBatch?.items?.length ? editBatch.items.map(itemFromBatch) : [emptyItem()]));
  const [instructions, setInstructions] = useState(editBatch?.instructions || '');
  // All four optional — shown (when filled) on the Consignment sheet and
  // Load sheet only; the sticker Label has no use for them.
  const [pickupDate, setPickupDate] = useState(editBatch?.pickupDate || '');
  const [pickupTime, setPickupTime] = useState(editBatch?.pickupTime || '');
  const [deliveryDate, setDeliveryDate] = useState(editBatch?.deliveryDate || '');
  const [deliveryTime, setDeliveryTime] = useState(editBatch?.deliveryTime || '');
  const [wantLabel, setWantLabel] = useState(true);
  const [wantConsignment, setWantConsignment] = useState(true);
  const [wantLoadSheet, setWantLoadSheet] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showValidation, setShowValidation] = useState(false);
  const formRef = useRef(null);

  function updateItem(idx, field, value) {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, [field]: value } : it)));
  }
  function addItem() {
    setItems((prev) => [...prev, emptyItem()]);
  }
  function removeItem(idx) {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  }

  const totalQty = items.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);

  async function submit(e) {
    e.preventDefault();
    if (!formRef.current.checkValidity()) {
      setShowValidation(true);
      const firstInvalid = formRef.current.querySelector(':invalid');
      firstInvalid?.focus();
      firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!isEdit && !wantLabel && !wantConsignment && !wantLoadSheet) {
      setError('Select at least one of Label, Consignment or Load sheet to generate.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const payload = {
        orderId, refNumber, service, truckType: truckType || undefined, fromAddress, toAddress, items, instructions,
        pickupDate: pickupDate || undefined, pickupTime: pickupTime || undefined,
        deliveryDate: deliveryDate || undefined, deliveryTime: deliveryTime || undefined,
      };
      const { data } = isEdit
        ? await client.put(`/labels/manual/${editBatch.id}`, payload)
        : await client.post('/labels/manual', { ...payload, generateLabel: wantLabel, generateConsignment: wantConsignment, generateLoadSheet: wantLoadSheet });
      onSaved(data);
    } catch (err) {
      setError(err.response?.data?.error || `Could not ${isEdit ? 'save these changes' : 'create the label(s)'}.`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 520, maxHeight: '86vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
          <h3>{isEdit ? 'Edit Label Details' : 'Create Label'}</h3>
          <button onClick={onClose} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--slate-light)', marginBottom: 16 }}>
          {isEdit
            ? 'Saving refreshes the Load sheet and Consignment sheet automatically, and reprints the Label(s) if any were already generated.'
            : totalQty > 1 ? 'Generates one label per unit, plus a combined master label with every page.' : 'For a shipment with no order behind it — e.g. an internal transfer.'}
        </p>
        <form ref={formRef} noValidate onSubmit={submit} className={`form-stack ${showValidation ? 'validate-shown' : ''}`}>
          <div style={{ display: 'flex', gap: 10 }}>
            <div className="field" style={{ flex: 1 }}>
              <label>Order ID <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
              <input className="input" required value={orderId} onChange={(e) => setOrderId(e.target.value)} />
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label>Reference number</label>
              <input className="input" placeholder="Optional" value={refNumber} onChange={(e) => setRefNumber(e.target.value)} />
            </div>
          </div>
          <div className="field">
            <label>Service <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <select className="input" required value={service} onChange={(e) => setService(e.target.value)}>
              <option value="" disabled>Select service</option>
              <option value="Express">Express</option>
              <option value="Economy">Economy</option>
            </select>
          </div>
          <div className="field">
            <label>Truck</label>
            <select
              className="input"
              value={truckCustom ? 'Custom' : truckType}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'Custom') { setTruckCustom(true); setTruckType(''); }
                else { setTruckCustom(false); setTruckType(v); }
              }}
            >
              <option value="">Optional</option>
              <option value="FTL">FTL</option>
              <option value="LCL">LCL</option>
              <option value="Custom">Custom…</option>
            </select>
            {truckCustom && (
              <input
                className="input"
                style={{ marginTop: 6 }}
                placeholder="Enter truck type"
                value={truckType}
                onChange={(e) => setTruckType(e.target.value)}
              />
            )}
          </div>

          <AddressFields label="From" value={fromAddress} onChange={setFromAddress} />
          <AddressFields label="To" value={toAddress} onChange={setToAddress} />

          {items.map((it, idx) => (
            <div key={idx} style={{ border: '1px solid var(--line-2)', borderRadius: 10, padding: 14, marginBottom: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <h4 style={{ fontSize: 13.5 }}>Item {idx + 1}</h4>
                {items.length > 1 && (
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => removeItem(idx)}>Remove</button>
                )}
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <div className="field" style={{ flex: 1 }}>
                  <label>Quantity <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                  <input className="input" type="number" min="1" max="100" step="1" required value={it.quantity} onChange={(e) => updateItem(idx, 'quantity', e.target.value)} />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Item type <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                  <select
                    className="input"
                    value={['Box', 'Pallet'].includes(it.itemType) ? it.itemType : 'Custom'}
                    onChange={(e) => updateItem(idx, 'itemType', e.target.value === 'Custom' ? '' : e.target.value)}
                  >
                    <option value="Box">Box</option>
                    <option value="Pallet">Pallet</option>
                    <option value="Custom">Custom…</option>
                  </select>
                  {!['Box', 'Pallet'].includes(it.itemType) && (
                    <input
                      className="input"
                      style={{ marginTop: 6 }}
                      placeholder="Enter item type"
                      required
                      value={it.itemType}
                      onChange={(e) => updateItem(idx, 'itemType', e.target.value)}
                    />
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 10 }}>
                <div className="field" style={{ flex: 1 }}>
                  <label>Weight (kg) <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                  <input className="input" type="number" min="0.01" step="0.01" required value={it.actualWeightKg} onChange={(e) => updateItem(idx, 'actualWeightKg', e.target.value)} />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Length (cm)</label>
                  <input className="input" type="number" min="0" step="0.1" value={it.lengthCm} onChange={(e) => updateItem(idx, 'lengthCm', e.target.value)} />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Width (cm)</label>
                  <input className="input" type="number" min="0" step="0.1" value={it.widthCm} onChange={(e) => updateItem(idx, 'widthCm', e.target.value)} />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Height (cm)</label>
                  <input className="input" type="number" min="0" step="0.1" value={it.heightCm} onChange={(e) => updateItem(idx, 'heightCm', e.target.value)} />
                </div>
              </div>
            </div>
          ))}
          <div style={{ marginTop: -6, marginBottom: 14 }}>
            <a href="#" style={{ fontSize: 13, fontWeight: 700, color: 'var(--navy)' }} onClick={(e) => { e.preventDefault(); addItem(); }}>+ Add another item</a>
          </div>

          <div className="field">
            <label>Instructions</label>
            <textarea className="input" rows={2} style={{ resize: 'vertical' }} placeholder="Optional" value={instructions} onChange={(e) => setInstructions(e.target.value)} />
          </div>

          <div style={{ display: 'flex', gap: 10 }}>
            <div className="field" style={{ flex: 1 }}>
              <label>Pickup date</label>
              <input className="input" type="date" value={pickupDate} onChange={(e) => setPickupDate(e.target.value)} />
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label>Pickup time</label>
              <input className="input" type="time" value={pickupTime} onChange={(e) => setPickupTime(e.target.value)} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <div className="field" style={{ flex: 1 }}>
              <label>Delivery date</label>
              <input className="input" type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} />
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label>Delivery time</label>
              <input className="input" type="time" value={deliveryTime} onChange={(e) => setDeliveryTime(e.target.value)} />
            </div>
          </div>

          {!isEdit && (
            <div className="field">
              <label>Generate</label>
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 400 }}>
                  <input type="checkbox" checked={wantLabel} onChange={(e) => setWantLabel(e.target.checked)} /> Label
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 400 }}>
                  <input type="checkbox" checked={wantConsignment} onChange={(e) => setWantConsignment(e.target.checked)} /> Consignment
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 400 }}>
                  <input type="checkbox" checked={wantLoadSheet} onChange={(e) => setWantLoadSheet(e.target.checked)} /> Load sheet
                </label>
              </div>
            </div>
          )}

          {error && <div className="error-text">{error}</div>}
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" style={{ flex: 1 }} disabled={submitting}>
              {submitting ? (isEdit ? 'Saving…' : 'Generating…') : (isEdit ? 'Save & Regenerate' : 'Generate')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function addressSummaryLine(addr) {
  if (!addr) return '—';
  return [addr.businessName, addr.street, addr.suburb, addr.city, abbreviateInState(addr.state), addr.pin, addr.countryCode].filter(Boolean).join(', ');
}

// The history view's "Edit" action — reopens a batch's already-saved
// details read-only, with checkboxes only for whichever of Label/
// Consignment/Load sheet it's still missing, so staff can add the piece(s)
// they skipped the first time without re-entering anything. See the
// backend's generateForExistingBatch: already-generated pieces are a
// no-op even if re-checked, so this never duplicates/re-barcodes labels.
function EditGenerateModal({ batch, onClose, onGenerated }) {
  const hasLabels = batch.labels.length > 0;
  const [wantLabel, setWantLabel] = useState(!hasLabels);
  const [wantConsignment, setWantConsignment] = useState(!batch.consignmentGenerated);
  const [wantLoadSheet, setWantLoadSheet] = useState(!batch.loadSheetGenerated);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    if (!wantLabel && !wantConsignment && !wantLoadSheet) {
      setError('Select at least one piece to generate.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const { data } = await client.patch(`/labels/manual/${batch.id}/generate`, {
        generateLabel: wantLabel, generateConsignment: wantConsignment, generateLoadSheet: wantLoadSheet,
      });
      onGenerated(data);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not generate.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
          <h3>Edit — generate remaining documents</h3>
          <button onClick={onClose} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--slate-light)', marginBottom: 16 }}>Order ID <span className="mono">{batch.orderId || batch.referenceNumber}</span> — details below are read-only.</p>

        <div style={{ fontSize: 12.5, color: 'var(--slate)', marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div><b>From:</b> {addressSummaryLine(batch.fromAddress)}</div>
          <div><b>To:</b> {addressSummaryLine(batch.toAddress)}</div>
          <div><b>Service:</b> {batch.service || '—'}</div>
          {batch.truckType && <div><b>Truck:</b> {batch.truckType}</div>}
          <div><b>Items:</b> {(batch.items || []).map((it, i) => `${it.itemType} x${it.quantity} (${it.actualWeightKg} kg)`).join(', ')}</div>
          {batch.instructions && <div><b>Instructions:</b> {batch.instructions}</div>}
          {batch.pickupDate && <div><b>Pickup:</b> {formatDateShort(batch.pickupDate)}{batch.pickupTime ? ` ${batch.pickupTime}` : ''}</div>}
          {batch.deliveryDate && <div><b>Delivery:</b> {formatDateShort(batch.deliveryDate)}{batch.deliveryTime ? ` ${batch.deliveryTime}` : ''}</div>}
        </div>

        <form onSubmit={submit} className="form-stack">
          <div className="field">
            <label>Generate</label>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 400 }}>
                <input type="checkbox" checked={hasLabels || wantLabel} disabled={hasLabels} onChange={(e) => setWantLabel(e.target.checked)} />
                Label {hasLabels && <span style={{ color: 'var(--success)', fontSize: 12 }}>(already generated)</span>}
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 400 }}>
                <input type="checkbox" checked={batch.consignmentGenerated || wantConsignment} disabled={batch.consignmentGenerated} onChange={(e) => setWantConsignment(e.target.checked)} />
                Consignment {batch.consignmentGenerated && <span style={{ color: 'var(--success)', fontSize: 12 }}>(already generated)</span>}
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 400 }}>
                <input type="checkbox" checked={batch.loadSheetGenerated || wantLoadSheet} disabled={batch.loadSheetGenerated} onChange={(e) => setWantLoadSheet(e.target.checked)} />
                Load sheet {batch.loadSheetGenerated && <span style={{ color: 'var(--success)', fontSize: 12 }}>(already generated)</span>}
              </label>
            </div>
          </div>

          {error && <div className="error-text">{error}</div>}
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" style={{ flex: 1 }} disabled={submitting}>{submitting ? 'Generating…' : 'Generate'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
