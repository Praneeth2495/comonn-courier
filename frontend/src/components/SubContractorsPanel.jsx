import { useEffect, useRef, useState } from 'react';
import client from '../api/client';
import LoadingLogo from './LoadingLogo';
import { COUNTRY_NAMES, getCountryName } from '../utils/countryNames';
import { IN_STATES } from '../utils/regionNames';
import { useDebouncedValue } from '../utils/useDebouncedValue';

const IN_STATE_NAMES = Object.values(IN_STATES).sort();

export default function SubContractorsPanel() {
  const [subContractors, setSubContractors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const debouncedQ = useDebouncedValue(q);
  const [showCreate, setShowCreate] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [detail, setDetail] = useState(null); // { id, mode: 'view' | 'edit' }

  function load() {
    setLoading(true);
    client.get('/admin/sub-contractors', { params: { q: q || undefined } })
      .then(({ data }) => { setSubContractors(data.subContractors); setLoading(false); })
      .catch(() => setLoading(false));
  }
  useEffect(load, [debouncedQ]);

  function search(e) {
    e.preventDefault();
    load();
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
        <h1 className="h-lg">Sub Contractor</h1>
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="btn btn-outline" onClick={() => setShowShare(true)}>Share link</button>
          <button className="btn btn-primary" onClick={() => setShowCreate(true)}>+ Add sub contractor</button>
        </div>
      </div>

      <div className="dash-toolbar">
        <form className="search-box" onSubmit={search}>
          🔍<input placeholder="Search name, business, email, mobile, GST…" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
      </div>

      {loading ? <LoadingLogo /> : (
        <div className="table-wrap">
          <table className="data-table" style={{ minWidth: 820 }}>
            <thead><tr><th>Name</th><th>Business</th><th>Mobile 1</th><th>City/Town</th><th>State</th><th>Country</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {subContractors.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td>{s.businessName}</td>
                  <td className="mono">{s.mobile1}</td>
                  <td>{s.cityTown}</td>
                  <td>{s.state}</td>
                  <td>{getCountryName(s.countryCode)}</td>
                  <td><span className={`pill ${s.approved ? 'pill-success' : 'pill-warn'}`}>{s.approved ? 'Approved' : 'Not approved'}</span></td>
                  <td style={{ display: 'flex', gap: 6 }}>
                    <button className="btn btn-outline btn-sm" onClick={() => setDetail({ id: s.id, mode: 'view' })}>View</button>
                    <button className="btn btn-outline btn-sm" onClick={() => setDetail({ id: s.id, mode: 'edit' })}>Edit</button>
                  </td>
                </tr>
              ))}
              {subContractors.length === 0 && (
                <tr><td colSpan={8} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '24px 0' }}>No sub contractors yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {showCreate && (
        <CreateSubContractorModal
          onClose={() => setShowCreate(false)}
          onCreated={() => { setShowCreate(false); load(); }}
        />
      )}

      {showShare && <ShareLinkModal onClose={() => setShowShare(false)} />}

      {detail && (
        <SubContractorDetailModal
          id={detail.id}
          mode={detail.mode}
          onClose={() => setDetail(null)}
          onChanged={() => { setDetail(null); load(); }}
        />
      )}
    </div>
  );
}

function ShareLinkModal({ onClose }) {
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  async function send(e) {
    e.preventDefault();
    setSending(true);
    setError('');
    try {
      await client.post('/admin/sub-contractors/invite', { email });
      setSent(true);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not send this link.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
          <h3>Share sub-contractor form</h3>
          <button onClick={onClose} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
        </div>
        {sent ? (
          <>
            <p style={{ fontSize: 13.5, color: 'var(--slate)', marginBottom: 20 }}>✓ Sent — they'll get a one-time link to fill in their own details. It'll show up here, pending your approval, once submitted.</p>
            <button className="btn btn-primary block" onClick={onClose}>Close</button>
          </>
        ) : (
          <form className="form-stack" onSubmit={send}>
            <p style={{ fontSize: 13.5, color: 'var(--slate)' }}>Send a link that lets anyone with it fill in and submit their own sub-contractor details — no account needed.</p>
            <div className="field">
              <label>Email</label>
              <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            {error && <div className="error-text">{error}</div>}
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" style={{ flex: 1 }} disabled={sending}>{sending ? 'Sending…' : 'Send'}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function CreateSubContractorModal({ onClose, onCreated }) {
  const [name, setName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [mobile1, setMobile1] = useState('');
  const [mobile2, setMobile2] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [cityTown, setCityTown] = useState('');
  const [district, setDistrict] = useState('');
  const [state, setState] = useState('');
  const [countryCode, setCountryCode] = useState('');
  const [gst, setGst] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showValidation, setShowValidation] = useState(false);
  const formRef = useRef(null);

  async function submit(e) {
    e.preventDefault();
    if (!formRef.current.checkValidity()) {
      setShowValidation(true);
      const firstInvalid = formRef.current.querySelector(':invalid');
      firstInvalid?.focus();
      firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await client.post('/admin/sub-contractors', {
        name, businessName, mobile1, mobile2, email, address, cityTown, district, state, countryCode, gst, reference, notes,
      });
      onCreated();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save this sub contractor.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
          <h3>Add sub contractor</h3>
          <button onClick={onClose} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
        </div>
        <form ref={formRef} noValidate onSubmit={submit} className={`form-stack ${showValidation ? 'validate-shown' : ''}`}>
          <div className="field">
            <label>Name <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <input className="input" required value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label>Business name <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <input className="input" required value={businessName} onChange={(e) => setBusinessName(e.target.value)} />
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Mobile 1 <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
              <input className="input" required value={mobile1} onChange={(e) => setMobile1(e.target.value)} />
            </div>
            <div className="field">
              <label>Mobile 2 <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
              <input className="input" required value={mobile2} onChange={(e) => setMobile2(e.target.value)} />
            </div>
          </div>
          <div className="field">
            <label>Email <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="field">
            <label>Address <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <textarea className="input" required rows={2} style={{ resize: 'vertical' }} value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
          <div className="grid-2">
            <div className="field">
              <label>City/Town <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
              <input className="input" required value={cityTown} onChange={(e) => setCityTown(e.target.value)} />
            </div>
            <div className="field">
              <label>District <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
              <input className="input" required value={district} onChange={(e) => setDistrict(e.target.value)} />
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label>State <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
              <select className="input" required value={state} onChange={(e) => setState(e.target.value)}>
                <option value="" disabled>Select state</option>
                {IN_STATE_NAMES.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Country <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
              <select className="input" required value={countryCode} onChange={(e) => setCountryCode(e.target.value)}>
                <option value="" disabled>Select country</option>
                {Object.entries(COUNTRY_NAMES).map(([code, name]) => (
                  <option key={code} value={code}>{name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="field">
            <label>GST <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <input className="input" required value={gst} onChange={(e) => setGst(e.target.value)} />
          </div>
          <div className="field">
            <label>Reference</label>
            <input className="input" placeholder="Optional" value={reference} onChange={(e) => setReference(e.target.value)} />
          </div>
          <div className="field">
            <label>Notes</label>
            <textarea className="input" placeholder="Optional" rows={2} style={{ resize: 'vertical' }} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          {error && <div className="error-text">{error}</div>}
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" style={{ flex: 1 }} disabled={submitting}>{submitting ? 'Saving…' : 'Save'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// Shared by both the View and Edit buttons — fetches the full record on
// open, then either shows it read-only (view) or as the same editable
// fields CreateSubContractorModal uses (edit), plus an Approve/Unapprove
// toggle so staff can verify a submission (especially a publicly
// self-submitted one) right from the same popup rather than a separate step.
function SubContractorDetailModal({ id, mode, onClose, onChanged }) {
  const [sc, setSc] = useState(null);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState('');
  const [showValidation, setShowValidation] = useState(false);
  const formRef = useRef(null);
  const isEdit = mode === 'edit';

  useEffect(() => {
    client.get(`/admin/sub-contractors/${id}`).then(({ data }) => {
      setSc(data.subContractor);
      setForm({ ...data.subContractor });
      setLoading(false);
    });
  }, [id]);

  function updateField(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function save(e) {
    e.preventDefault();
    if (!formRef.current.checkValidity()) {
      setShowValidation(true);
      const firstInvalid = formRef.current.querySelector(':invalid');
      firstInvalid?.focus();
      firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await client.patch(`/admin/sub-contractors/${id}`, form);
      onChanged();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save these changes.');
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleApprove() {
    setApproving(true);
    try {
      await client.patch(`/admin/sub-contractors/${id}/approve`, { approved: !sc.approved });
      onChanged();
    } finally {
      setApproving(false);
    }
  }

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
          <h3>{isEdit ? 'Edit' : 'View'} sub contractor</h3>
          <button onClick={onClose} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
        </div>
        {loading || !form ? (
          <LoadingLogo size={40} />
        ) : (
          <>
            <div style={{ marginBottom: 14 }}>
              <span className={`pill ${sc.approved ? 'pill-success' : 'pill-warn'}`}>{sc.approved ? 'Approved' : 'Not approved'}</span>
            </div>
            <form ref={formRef} noValidate onSubmit={save} className={`form-stack ${showValidation ? 'validate-shown' : ''}`}>
              <div className="field">
                <label>Name <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                <input className="input" required disabled={!isEdit} value={form.name} onChange={(e) => updateField('name', e.target.value)} />
              </div>
              <div className="field">
                <label>Business name <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                <input className="input" required disabled={!isEdit} value={form.businessName} onChange={(e) => updateField('businessName', e.target.value)} />
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>Mobile 1 <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                  <input className="input" required disabled={!isEdit} value={form.mobile1} onChange={(e) => updateField('mobile1', e.target.value)} />
                </div>
                <div className="field">
                  <label>Mobile 2 <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                  <input className="input" required disabled={!isEdit} value={form.mobile2} onChange={(e) => updateField('mobile2', e.target.value)} />
                </div>
              </div>
              <div className="field">
                <label>Email <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                <input className="input" type="email" required disabled={!isEdit} value={form.email} onChange={(e) => updateField('email', e.target.value)} />
              </div>
              <div className="field">
                <label>Address <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                <textarea className="input" required disabled={!isEdit} rows={2} style={{ resize: 'vertical' }} value={form.address} onChange={(e) => updateField('address', e.target.value)} />
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>City/Town <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                  <input className="input" required disabled={!isEdit} value={form.cityTown} onChange={(e) => updateField('cityTown', e.target.value)} />
                </div>
                <div className="field">
                  <label>District <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                  <input className="input" required disabled={!isEdit} value={form.district} onChange={(e) => updateField('district', e.target.value)} />
                </div>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>State <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                  <select className="input" required disabled={!isEdit} value={form.state} onChange={(e) => updateField('state', e.target.value)}>
                    <option value="" disabled>Select state</option>
                    {IN_STATE_NAMES.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Country <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                  <select className="input" required disabled={!isEdit} value={form.countryCode} onChange={(e) => updateField('countryCode', e.target.value)}>
                    <option value="" disabled>Select country</option>
                    {Object.entries(COUNTRY_NAMES).map(([code, name]) => (
                      <option key={code} value={code}>{name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="field">
                <label>GST <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
                <input className="input" required disabled={!isEdit} value={form.gst} onChange={(e) => updateField('gst', e.target.value)} />
              </div>
              <div className="field">
                <label>Reference</label>
                <input className="input" placeholder="Optional" disabled={!isEdit} value={form.reference || ''} onChange={(e) => updateField('reference', e.target.value)} />
              </div>
              <div className="field">
                <label>Notes</label>
                <textarea className="input" placeholder="Optional" disabled={!isEdit} rows={2} style={{ resize: 'vertical' }} value={form.notes || ''} onChange={(e) => updateField('notes', e.target.value)} />
              </div>
              {error && <div className="error-text">{error}</div>}
              {isEdit && (
                <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
                  <button type="button" className="btn btn-outline" disabled={approving} onClick={toggleApprove}>
                    {approving ? 'Saving…' : sc.approved ? 'Unapprove' : 'Approve'}
                  </button>
                  <button className="btn btn-primary" style={{ flex: 1 }} disabled={submitting}>{submitting ? 'Saving…' : 'Save changes'}</button>
                </div>
              )}
            </form>
          </>
        )}
      </div>
    </div>
  );
}
