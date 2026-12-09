import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import client from '../api/client';
import LoadingLogo from '../components/LoadingLogo';
import { COUNTRY_NAMES } from '../utils/countryNames';
import { IN_STATES } from '../utils/regionNames';

const IN_STATE_NAMES = Object.values(IN_STATES).sort();

const EMPTY_FORM = {
  name: '', businessName: '', mobile1: '', mobile2: '', email: '', address: '',
  cityTown: '', district: '', state: '', countryCode: '', gst: '', reference: '', notes: '',
};

/**
 * Public, token-gated — the one-time link emailed via SubContractorsPanel's
 * "Share link" button (see subContractor.controller.js's inviteSubContractor).
 * No login: the unguessable token in the URL is the only gate, same trust
 * model as /onboarding-details. Submitting doesn't verify anything by
 * itself — staff still review and approve from the Sub Contractor tab.
 */
export default function PublicSubContractorForm() {
  const { token } = useParams();
  const [loadError, setLoadError] = useState('');
  const [checking, setChecking] = useState(true);
  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showValidation, setShowValidation] = useState(false);
  const [done, setDone] = useState(false);
  const formRef = useRef(null);

  useEffect(() => {
    client.get(`/public/sub-contractor-invite/${token}`)
      .then(({ data }) => setForm((f) => ({ ...f, email: data.email || '' })))
      .catch((err) => setLoadError(err.response?.data?.error || 'This link is invalid or has already been used.'))
      .finally(() => setChecking(false));
  }, [token]);

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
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
    setSubmitting(true);
    setError('');
    try {
      await client.post(`/public/sub-contractor-invite/${token}`, form);
      setDone(true);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not submit your details — please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (checking) {
    return (
      <div className="wrap section-narrow" style={{ textAlign: 'center', paddingTop: 60 }}>
        <LoadingLogo />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="wrap section-narrow" style={{ textAlign: 'center', paddingTop: 60 }}>
        <p className="lead">{loadError}</p>
      </div>
    );
  }

  if (done) {
    return (
      <div className="wrap section-narrow" style={{ textAlign: 'center', paddingTop: 60 }}>
        <h2 className="h-lg" style={{ marginBottom: 10 }}>✓ Thanks — submitted</h2>
        <p className="lead">Your details have been sent to Comonn for review. We'll be in touch once they're approved.</p>
      </div>
    );
  }

  return (
    <div className="wrap section-narrow" style={{ maxWidth: 560, margin: '0 auto', paddingTop: 40, paddingBottom: 40 }}>
      <h1 className="h-lg" style={{ marginBottom: 4 }}>Sub-contractor details</h1>
      <p className="lead" style={{ marginBottom: 24 }}>Please fill in your business details for Comonn's review.</p>
      <form ref={formRef} noValidate onSubmit={submit} className={`form-stack ${showValidation ? 'validate-shown' : ''}`}>
        <div className="field">
          <label>Name <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
          <input className="input" required value={form.name} onChange={(e) => update('name', e.target.value)} />
        </div>
        <div className="field">
          <label>Business name <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
          <input className="input" required value={form.businessName} onChange={(e) => update('businessName', e.target.value)} />
        </div>
        <div className="grid-2">
          <div className="field">
            <label>Mobile 1 <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <input className="input" required value={form.mobile1} onChange={(e) => update('mobile1', e.target.value)} />
          </div>
          <div className="field">
            <label>Mobile 2 <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <input className="input" required value={form.mobile2} onChange={(e) => update('mobile2', e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label>Email <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
          <input className="input" type="email" required value={form.email} onChange={(e) => update('email', e.target.value)} />
        </div>
        <div className="field">
          <label>Address <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
          <textarea className="input" required rows={2} style={{ resize: 'vertical' }} value={form.address} onChange={(e) => update('address', e.target.value)} />
        </div>
        <div className="grid-2">
          <div className="field">
            <label>City/Town <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <input className="input" required value={form.cityTown} onChange={(e) => update('cityTown', e.target.value)} />
          </div>
          <div className="field">
            <label>District <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <input className="input" required value={form.district} onChange={(e) => update('district', e.target.value)} />
          </div>
        </div>
        <div className="grid-2">
          <div className="field">
            <label>State <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <select className="input" required value={form.state} onChange={(e) => update('state', e.target.value)}>
              <option value="" disabled>Select state</option>
              {IN_STATE_NAMES.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Country <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <select className="input" required value={form.countryCode} onChange={(e) => update('countryCode', e.target.value)}>
              <option value="" disabled>Select country</option>
              {Object.entries(COUNTRY_NAMES).map(([code, name]) => (
                <option key={code} value={code}>{name}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="field">
          <label>GST <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
          <input className="input" required value={form.gst} onChange={(e) => update('gst', e.target.value)} />
        </div>
        <div className="field">
          <label>Reference</label>
          <input className="input" placeholder="Optional" value={form.reference} onChange={(e) => update('reference', e.target.value)} />
        </div>
        <div className="field">
          <label>Notes</label>
          <textarea className="input" placeholder="Optional" rows={2} style={{ resize: 'vertical' }} value={form.notes} onChange={(e) => update('notes', e.target.value)} />
        </div>
        {error && <div className="error-text">{error}</div>}
        <button className="btn btn-primary block" style={{ padding: 12 }} disabled={submitting}>{submitting ? 'Submitting…' : 'Submit'}</button>
      </form>
    </div>
  );
}
