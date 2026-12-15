import { useState } from 'react';
import client from '../api/client';
import { useAuth } from '../api/AuthContext';

export default function EditProfile() {
  const { user, updateUser } = useAuth();
  const [fullName, setFullName] = useState(user?.fullName || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [company, setCompany] = useState(user?.company || '');
  const [gstNumber, setGstNumber] = useState(user?.gstNumber || '');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccess(false);
    setSubmitting(true);
    try {
      const wasBusinessAccount = user?.isBusinessAccount;
      const { data } = await client.patch('/auth/me', { fullName, phone, company, gstNumber });
      updateUser(data.user);
      setSuccess(data.user.isBusinessAccount && !wasBusinessAccount ? 'business' : true);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not update your profile.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="card" style={{ padding: 24, maxWidth: 420 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
        <h3 className="h-md">Profile details</h3>
        {user?.isBusinessAccount && <span className="pill pill-cobalt">Business account</span>}
      </div>

      <div className="field" style={{ marginBottom: 12 }}>
        <label>Full name</label>
        <input className="input" required value={fullName} onChange={(e) => setFullName(e.target.value)} />
      </div>
      <div className="field" style={{ marginBottom: 12 }}>
        <label>Email</label>
        <input className="input" value={user?.email || ''} disabled style={{ color: 'var(--slate-light)' }} />
      </div>
      <div className="field" style={{ marginBottom: 12 }}>
        <label>Phone</label>
        <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <div className="field" style={{ marginBottom: 12 }}>
        <label>Business name</label>
        <input className="input" placeholder="Optional" value={company} onChange={(e) => setCompany(e.target.value)} />
      </div>
      <div className="field" style={{ marginBottom: 16 }}>
        <label>Business GST</label>
        <input className="input" placeholder="Optional" value={gstNumber} onChange={(e) => setGstNumber(e.target.value)} />
        {!user?.isBusinessAccount && (
          <p style={{ fontSize: 11.5, color: 'var(--slate-light)', marginTop: 5 }}>
            Add both your business name and GST to register this as a business account — invoices will then show your business details.
          </p>
        )}
      </div>

      {error && <div className="error-text" style={{ marginBottom: 12 }}>{error}</div>}
      {success === 'business' && <div style={{ color: 'var(--success, green)', marginBottom: 12, fontSize: 13.5 }}>Profile updated — this is now a business account.</div>}
      {success === true && <div style={{ color: 'var(--success, green)', marginBottom: 12, fontSize: 13.5 }}>Profile updated.</div>}

      <button className="btn btn-primary" disabled={submitting}>
        {submitting ? 'Saving…' : 'Save changes'}
      </button>
    </form>
  );
}
