import { useEffect, useRef, useState } from 'react';
import client from '../api/client';
import LoadingLogo from './LoadingLogo';
import { downloadBlob } from '../utils/downloadBlob';
import { formatDateShort } from '../utils/dateFormat';

const ID_PROOF_TYPES = ['Aadhaar', 'PAN', 'Passport', 'Driving Licence', 'Voter ID', 'Other'];

const STATUS_LABEL = { INVITED: 'Invited', SUBMITTED: 'Pending approval', APPROVED: 'Approved', TERMINATED: 'Terminated', QUIT: 'Quit' };
const STATUS_PILL = { INVITED: 'pill-navy', SUBMITTED: 'pill-cobalt', APPROVED: 'pill-success', TERMINATED: 'pill-danger', QUIT: 'pill-warn' };

function ModalCloseButton({ onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Close"
      style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 15, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}
    >
      ✕
    </button>
  );
}

export default function EmployeeOnboardingPanel() {
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [terminatingEmployee, setTerminatingEmployee] = useState(null);

  function load() {
    setLoading(true);
    client.get('/admin/employees')
      .then(({ data }) => { setEmployees(data.employees); setLoading(false); })
      .catch(() => setLoading(false));
  }
  useEffect(load, []);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
        <h1 className="h-lg">Onboarding</h1>
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="btn btn-outline" onClick={() => setShowInvite(true)}>Share to employee</button>
          <button className="btn btn-primary" onClick={() => setShowCreate(true)}>+ Add employee</button>
        </div>
      </div>

      {loading ? <LoadingLogo /> : (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Employee ID</th><th>Name</th><th>Role</th><th>Designation</th><th>Department</th><th>Joined</th><th>Mobile</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {employees.map((e) => (
                <tr key={e.id}>
                  <td className="mono">{e.profile?.employeeId || '—'}</td>
                  <td>
                    {e.fullName}
                    <div style={{ fontSize: 11, color: 'var(--slate-light)' }}>{e.email}</div>
                  </td>
                  <td>{e.role === 'DRIVER' ? 'Rider' : 'Staff'}</td>
                  <td>{e.profile?.designation || '—'}</td>
                  <td>{e.profile?.department || '—'}</td>
                  <td>{e.profile?.dateOfJoining ? formatDateShort(e.profile.dateOfJoining) : '—'}</td>
                  <td className="mono">{e.phone || '—'}</td>
                  <td><span className={`pill ${STATUS_PILL[e.profile?.status] || 'pill-navy'}`}>{STATUS_LABEL[e.profile?.status] || '—'}</span></td>
                  <td>
                    <button className="btn btn-outline btn-sm" onClick={() => setSelectedId(e.id)}>
                      {e.profile?.status === 'SUBMITTED' ? 'Review' : 'View / Edit'}
                    </button>
                  </td>
                </tr>
              ))}
              {employees.length === 0 && (
                <tr><td colSpan={9} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '24px 0' }}>No employees onboarded yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {showCreate && (
        <EmployeeFormModal
          mode="create"
          onClose={() => setShowCreate(false)}
          onSaved={() => { setShowCreate(false); load(); }}
        />
      )}
      {showInvite && (
        <InviteEmployeeModal
          onClose={() => setShowInvite(false)}
          onSaved={() => { setShowInvite(false); load(); }}
        />
      )}
      {selectedId && (
        <EmployeeFormModal
          mode="edit"
          employeeId={selectedId}
          onClose={() => setSelectedId(null)}
          onSaved={() => { setSelectedId(null); load(); }}
          onTerminate={(emp) => { setSelectedId(null); setTerminatingEmployee(emp); }}
        />
      )}
      {terminatingEmployee && (
        <TerminateModal
          employee={terminatingEmployee}
          onClose={() => setTerminatingEmployee(null)}
          onDone={() => { setTerminatingEmployee(null); load(); }}
        />
      )}
    </div>
  );
}

const EMPTY_INVITE = { fullName: '', email: '', phone: '', role: 'STAFF', designation: '', department: '' };

// The "Share to employee" quick-create — admin enters only the basics, the
// employee fills in the rest themselves via an emailed one-time link (see
// OnboardingDetails.jsx), and can't log in until an admin approves what
// they submitted (see EmployeeFormModal's Approve button below).
function InviteEmployeeModal({ onClose, onSaved }) {
  const [form, setForm] = useState(EMPTY_INVITE);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showValidation, setShowValidation] = useState(false);
  const formRef = useRef(null);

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
      await client.post('/admin/employees/invite', form);
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not send this invite.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
          <h3>Share to employee</h3>
          <ModalCloseButton onClick={onClose} />
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--slate)', marginBottom: 16 }}>
          Enter the basics — we'll email them a link to fill in their own address, ID proof, and bank details. Nothing is finalized until you approve what they submit.
        </p>
        <form ref={formRef} noValidate onSubmit={submit} className={`form-stack ${showValidation ? 'validate-shown' : ''}`}>
          <div className="field"><label>Full name <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label><input className="input" required value={form.fullName} onChange={(e) => update('fullName', e.target.value)} /></div>
          <div className="field"><label>Email <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label><input className="input" type="email" required value={form.email} onChange={(e) => update('email', e.target.value)} /></div>
          <div className="field"><label>Mobile</label><input className="input" placeholder="Optional" value={form.phone} onChange={(e) => update('phone', e.target.value)} /></div>
          <div className="field">
            <label>Role</label>
            <select className="select" value={form.role} onChange={(e) => update('role', e.target.value)}>
              <option value="STAFF">Staff</option>
              <option value="DRIVER">Rider</option>
            </select>
          </div>
          <div className="field"><label>Designation</label><input className="input" placeholder="Optional" value={form.designation} onChange={(e) => update('designation', e.target.value)} /></div>
          <div className="field"><label>Department</label><input className="input" placeholder="Optional" value={form.department} onChange={(e) => update('department', e.target.value)} /></div>

          {error && <div className="error-text">{error}</div>}
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" style={{ flex: 1 }} disabled={submitting}>{submitting ? 'Sending…' : 'Share to employee'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// Terminate/Quit — a one-way action (no "undo" here; see the controller's
// own comment on why reactivating isn't handled by this form). Requires a
// type (company-initiated vs. employee resignation) and a reason, both
// recorded permanently against the employee's profile.
function TerminateModal({ employee, onClose, onDone }) {
  const [type, setType] = useState('TERMINATED');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    if (!reason.trim()) {
      setError('A reason is required.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await client.patch(`/admin/employees/${employee.id}/terminate`, { type, reason });
      onDone();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not update this employee.');
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
          <h3>Terminate / Quit — {employee.fullName}</h3>
          <ModalCloseButton onClick={onClose} />
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--slate)', marginBottom: 16 }}>
          This marks the employee as no longer active and removes them from the Salary roster. This cannot be undone from here.
        </p>
        <form onSubmit={submit} className="form-stack">
          <div className="field">
            <label>Reason for leaving</label>
            <div className="range-pills">
              <button type="button" className={`range-pill ${type === 'TERMINATED' ? 'active' : ''}`} onClick={() => setType('TERMINATED')}>Terminated</button>
              <button type="button" className={`range-pill ${type === 'QUIT' ? 'active' : ''}`} onClick={() => setType('QUIT')}>Quit</button>
            </div>
          </div>
          <div className="field">
            <label>Notes <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <textarea className="input" rows={3} required value={reason} onChange={(e) => setReason(e.target.value)} placeholder={type === 'QUIT' ? 'Why is the employee resigning?' : 'Why is this employee being terminated?'} />
          </div>
          {error && <div className="error-text">{error}</div>}
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" style={{ flex: 1, background: 'var(--danger)' }} disabled={submitting}>
              {submitting ? 'Saving…' : type === 'QUIT' ? 'Mark as quit' : 'Terminate employee'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const EMPTY_FORM = {
  fullName: '', email: '', phone: '', role: 'STAFF', companyEmail: '',
  designation: '', department: '', dateOfJoining: '', hubId: '', salaryAmount: '',
  addressLine1: '', addressLine2: '', city: '', state: '', postcode: '',
  emergencyContactName: '', emergencyContactRelation: '', emergencyContactPhone: '',
  idProofType: '', idProofNumber: '', idProofType2: '', idProofNumber2: '',
  bankAccountName: '', bankAccountNumber: '', bankIfsc: '', bankName: '',
  healthInsuranceNumber: '', healthInsuranceProvider: '', healthInsuranceAmountMonth: '',
  termInsuranceNumber: '', termInsuranceProvider: '', termInsuranceAmountMonth: '',
};

function EmployeeFormModal({ mode, employeeId, onClose, onSaved, onTerminate }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [status, setStatus] = useState(null);
  const [employeeCode, setEmployeeCode] = useState(null);
  const [terminationInfo, setTerminationInfo] = useState(null);
  const [ctcRows, setCtcRows] = useState([]);
  const [hubs, setHubs] = useState([]);
  const [idProofFile, setIdProofFile] = useState(null);
  const [idProofFile2, setIdProofFile2] = useState(null);
  const [existingIdProof, setExistingIdProof] = useState(false);
  const [existingIdProof2, setExistingIdProof2] = useState(false);
  const [loading, setLoading] = useState(mode === 'edit');
  const [submitting, setSubmitting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState('');
  // Gates the red invalid-field styling, same pattern as Details.jsx — off
  // until a submit first fails validation.
  const [showValidation, setShowValidation] = useState(false);
  const formRef = useRef(null);

  useEffect(() => {
    client.get('/admin/hubs').then(({ data }) => setHubs(data.hubs.filter((h) => h.isActive))).catch(() => {});
  }, []);

  function load() {
    if (mode !== 'edit') return;
    client.get(`/admin/employees/${employeeId}`).then(({ data }) => {
      const e = data.employee;
      const p = e.profile || {};
      setForm({
        fullName: e.fullName || '', email: e.email || '', phone: e.phone || '', role: e.role, companyEmail: p.companyEmail || '',
        designation: p.designation || '', department: p.department || '',
        dateOfJoining: p.dateOfJoining ? p.dateOfJoining.slice(0, 10) : '', hubId: p.hubId || '',
        salaryAmount: p.salaryAmount != null ? String(p.salaryAmount) : '',
        addressLine1: p.addressLine1 || '', addressLine2: p.addressLine2 || '',
        city: p.city || '', state: p.state || '', postcode: p.postcode || '',
        emergencyContactName: p.emergencyContactName || '', emergencyContactRelation: p.emergencyContactRelation || '',
        emergencyContactPhone: p.emergencyContactPhone || '',
        idProofType: p.idProofType || '', idProofNumber: p.idProofNumber || '',
        idProofType2: p.idProofType2 || '', idProofNumber2: p.idProofNumber2 || '',
        bankAccountName: p.bankAccountName || '', bankAccountNumber: p.bankAccountNumber || '',
        bankIfsc: p.bankIfsc || '', bankName: p.bankName || '',
        healthInsuranceNumber: p.healthInsuranceNumber || '', healthInsuranceProvider: p.healthInsuranceProvider || '',
        healthInsuranceAmountMonth: p.healthInsuranceAmountMonth != null ? String(p.healthInsuranceAmountMonth) : '',
        termInsuranceNumber: p.termInsuranceNumber || '', termInsuranceProvider: p.termInsuranceProvider || '',
        termInsuranceAmountMonth: p.termInsuranceAmountMonth != null ? String(p.termInsuranceAmountMonth) : '',
      });
      setExistingIdProof(Boolean(p.hasIdProofFile));
      setExistingIdProof2(Boolean(p.hasIdProofFile2));
      setStatus(p.status || null);
      setEmployeeCode(p.employeeId || null);
      setTerminationInfo(p.terminatedAt ? { type: p.terminationType, reason: p.terminationReason, at: p.terminatedAt, by: p.terminatedByName } : null);
      setCtcRows((p.ctcComponents || []).map((c) => ({ name: c.name, amount: String(c.amount) })));
      setLoading(false);
    }).catch(() => setLoading(false));
  }
  useEffect(load, [mode, employeeId]);

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  function updateCtcRow(i, field, value) {
    setCtcRows((rows) => rows.map((r, idx) => (idx === i ? { ...r, [field]: value } : r)));
  }
  function addCtcRow() {
    setCtcRows((rows) => [...rows, { name: '', amount: '' }]);
  }
  function removeCtcRow(i) {
    setCtcRows((rows) => rows.filter((_, idx) => idx !== i));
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
      const formData = new FormData();
      Object.entries(form).forEach(([key, value]) => {
        if (mode === 'edit' && key === 'email') return; // email is fixed after account creation, same as self-registered accounts
        formData.append(key, value ?? '');
      });
      // Sent as a JSON string — FormData has no native array support, same
      // reasoning as every other structured field in a multipart request.
      // Blank/incomplete rows (name or amount missing) are dropped
      // server-side, so no filtering needed here.
      formData.append('ctcComponents', JSON.stringify(ctcRows));
      formData.append('employeeId', (employeeCode || '').trim());
      if (idProofFile) formData.append('idProofFile', idProofFile);
      if (idProofFile2) formData.append('idProofFile2', idProofFile2);

      if (mode === 'create') {
        await client.post('/admin/employees', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
      } else {
        await client.patch(`/admin/employees/${employeeId}`, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
      }
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save this employee.');
    } finally {
      setSubmitting(false);
    }
  }

  async function approve() {
    setApproving(true);
    setError('');
    try {
      await client.patch(`/admin/employees/${employeeId}/approve`);
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not approve this employee.');
      setApproving(false);
    }
  }

  async function resendInvite() {
    setResending(true);
    setError('');
    try {
      await client.post(`/admin/employees/${employeeId}/resend-invite`);
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not send this link.');
      setResending(false);
    }
  }

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
          <div>
            <h3>{mode === 'create' ? 'Add employee' : 'Employee details'}</h3>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
              {status && <span className={`pill ${STATUS_PILL[status] || 'pill-navy'}`}>{STATUS_LABEL[status]}</span>}
            </div>
          </div>
          <ModalCloseButton onClick={onClose} />
        </div>

        {terminationInfo && (
          <div style={{ background: 'var(--danger-bg)', color: 'var(--danger)', borderRadius: 8, padding: '10px 14px', fontSize: 12.5, marginBottom: 16 }}>
            <b>{STATUS_LABEL[terminationInfo.type]}</b> on {formatDateShort(terminationInfo.at)}{terminationInfo.by ? ` by ${terminationInfo.by}` : ''} — {terminationInfo.reason}
          </div>
        )}

        {loading ? <LoadingLogo /> : (
          <form ref={formRef} noValidate onSubmit={submit} className={`form-stack ${showValidation ? 'validate-shown' : ''}`}>
            <div className="detail-section">
              <h4>Basic details</h4>
              <div className="grid-2">
                <div className="field"><label>Full name</label><input className="input" required value={form.fullName} onChange={(e) => update('fullName', e.target.value)} /></div>
                <div className="field">
                  <label>Email <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span> {mode === 'edit' && <span style={{ fontWeight: 400, color: 'var(--slate-light)' }}>(fixed after creation)</span>}</label>
                  <input className="input" type="email" required disabled={mode === 'edit'} value={form.email} onChange={(e) => update('email', e.target.value)} />
                </div>
                <div className="field">
                  <label>Employee ID</label>
                  <input className="input" placeholder="Leave blank to auto-assign" value={employeeCode || ''} onChange={(e) => setEmployeeCode(e.target.value)} />
                </div>
                <div className="field"><label>Mobile</label><input className="input" value={form.phone} onChange={(e) => update('phone', e.target.value)} /></div>
                <div className="field"><label>Company email</label><input className="input" type="email" placeholder="Optional — e.g. name@comonn.in" value={form.companyEmail} onChange={(e) => update('companyEmail', e.target.value)} /></div>
                <div className="field">
                  <label>Role</label>
                  <select className="select" disabled={mode === 'edit'} value={form.role} onChange={(e) => update('role', e.target.value)}>
                    <option value="STAFF">Staff</option>
                    <option value="DRIVER">Rider</option>
                  </select>
                </div>
                <div className="field"><label>Designation</label><input className="input" value={form.designation} onChange={(e) => update('designation', e.target.value)} /></div>
                <div className="field"><label>Department</label><input className="input" value={form.department} onChange={(e) => update('department', e.target.value)} /></div>
                <div className="field"><label>Date of joining</label><input className="input" type="date" value={form.dateOfJoining} onChange={(e) => update('dateOfJoining', e.target.value)} /></div>
                <div className="field">
                  <label>Hub</label>
                  <select className="select" value={form.hubId} onChange={(e) => update('hubId', e.target.value)}>
                    <option value="">Unassigned</option>
                    {hubs.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Salary (₹)</label>
                  <input className="input" type="number" min="0" step="0.01" placeholder="Monthly amount" value={form.salaryAmount} onChange={(e) => update('salaryAmount', e.target.value)} />
                </div>
              </div>
            </div>

            <div className="detail-section">
              <h4>Address</h4>
              <div className="grid-2">
                <div className="field" style={{ gridColumn: '1 / -1' }}><label>Address line 1</label><input className="input" value={form.addressLine1} onChange={(e) => update('addressLine1', e.target.value)} /></div>
                <div className="field" style={{ gridColumn: '1 / -1' }}><label>Address line 2</label><input className="input" placeholder="Optional" value={form.addressLine2} onChange={(e) => update('addressLine2', e.target.value)} /></div>
                <div className="field"><label>City</label><input className="input" value={form.city} onChange={(e) => update('city', e.target.value)} /></div>
                <div className="field"><label>State</label><input className="input" value={form.state} onChange={(e) => update('state', e.target.value)} /></div>
                <div className="field"><label>Pincode</label><input className="input" value={form.postcode} onChange={(e) => update('postcode', e.target.value)} /></div>
              </div>
            </div>

            <div className="detail-section">
              <h4>Emergency contact</h4>
              <div className="grid-2">
                <div className="field"><label>Name</label><input className="input" value={form.emergencyContactName} onChange={(e) => update('emergencyContactName', e.target.value)} /></div>
                <div className="field"><label>Relationship</label><input className="input" value={form.emergencyContactRelation} onChange={(e) => update('emergencyContactRelation', e.target.value)} /></div>
                <div className="field"><label>Phone</label><input className="input" value={form.emergencyContactPhone} onChange={(e) => update('emergencyContactPhone', e.target.value)} /></div>
              </div>
            </div>

            <div className="detail-section">
              <h4>Government ID proof</h4>
              <div className="grid-2">
                <div className="field">
                  <label>ID type</label>
                  <select className="select" value={form.idProofType} onChange={(e) => update('idProofType', e.target.value)}>
                    <option value="">—</option>
                    {ID_PROOF_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <div className="field"><label>ID number</label><input className="input" value={form.idProofNumber} onChange={(e) => update('idProofNumber', e.target.value)} /></div>
                <div className="field" style={{ gridColumn: '1 / -1' }}>
                  <label>Attach ID document{!existingIdProof && <span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span>}</label>
                  <input className="input" type="file" accept="image/*,.pdf" required={!existingIdProof} onChange={(e) => setIdProofFile(e.target.files?.[0] || null)} />
                  {existingIdProof && !idProofFile && (
                    <button type="button" className="btn btn-outline btn-sm" style={{ marginTop: 8 }} onClick={() => downloadBlob(`/admin/employees/${employeeId}/id-proof`, 'id-proof')}>
                      ⬇ Download attached document
                    </button>
                  )}
                </div>
              </div>
              <div className="grid-2" style={{ marginTop: 10 }}>
                <div className="field">
                  <label>ID type 2 (optional)</label>
                  <select className="select" value={form.idProofType2} onChange={(e) => update('idProofType2', e.target.value)}>
                    <option value="">—</option>
                    {ID_PROOF_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <div className="field"><label>ID number 2</label><input className="input" value={form.idProofNumber2} onChange={(e) => update('idProofNumber2', e.target.value)} /></div>
                <div className="field" style={{ gridColumn: '1 / -1' }}>
                  <label>Attach ID document 2</label>
                  <input className="input" type="file" accept="image/*,.pdf" required={!existingIdProof2} onChange={(e) => setIdProofFile2(e.target.files?.[0] || null)} />
                  {existingIdProof2 && !idProofFile2 && (
                    <button type="button" className="btn btn-outline btn-sm" style={{ marginTop: 8 }} onClick={() => downloadBlob(`/admin/employees/${employeeId}/id-proof-2`, 'id-proof-2')}>
                      ⬇ Download attached document
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="detail-section">
              <h4>Bank details (for payroll)</h4>
              <div className="grid-2">
                <div className="field"><label>Account holder name</label><input className="input" value={form.bankAccountName} onChange={(e) => update('bankAccountName', e.target.value)} /></div>
                <div className="field"><label>Account number</label><input className="input" value={form.bankAccountNumber} onChange={(e) => update('bankAccountNumber', e.target.value)} /></div>
                <div className="field"><label>IFSC</label><input className="input" value={form.bankIfsc} onChange={(e) => update('bankIfsc', e.target.value)} /></div>
                <div className="field"><label>Bank name</label><input className="input" value={form.bankName} onChange={(e) => update('bankName', e.target.value)} /></div>
              </div>
            </div>

            <div className="detail-section">
              <h4>Insurance</h4>
              <div className="grid-2">
                <div className="field"><label>Health insurance #</label><input className="input" value={form.healthInsuranceNumber} onChange={(e) => update('healthInsuranceNumber', e.target.value)} /></div>
                <div className="field"><label>Health insurance provider</label><input className="input" value={form.healthInsuranceProvider} onChange={(e) => update('healthInsuranceProvider', e.target.value)} /></div>
                <div className="field"><label>Health insurance amount/month (₹)</label><input className="input" type="number" min="0" step="0.01" value={form.healthInsuranceAmountMonth} onChange={(e) => update('healthInsuranceAmountMonth', e.target.value)} /></div>
              </div>
              <div className="grid-2" style={{ marginTop: 10 }}>
                <div className="field"><label>Term insurance #</label><input className="input" value={form.termInsuranceNumber} onChange={(e) => update('termInsuranceNumber', e.target.value)} /></div>
                <div className="field"><label>Term insurance provider</label><input className="input" value={form.termInsuranceProvider} onChange={(e) => update('termInsuranceProvider', e.target.value)} /></div>
                <div className="field"><label>Term insurance amount/month (₹)</label><input className="input" type="number" min="0" step="0.01" value={form.termInsuranceAmountMonth} onChange={(e) => update('termInsuranceAmountMonth', e.target.value)} /></div>
              </div>
            </div>

            <div className="detail-section">
              <h4>CTC (Cost to Company)</h4>
              <p style={{ fontSize: 12, color: 'var(--slate-light)', marginBottom: 10 }}>
                Add-on components paid on top of the base salary above (e.g. HRA, transport allowance) — these are summed into the Salary roster and listed on the salary invoice.
              </p>
              {ctcRows.map((row, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center' }}>
                  <input className="input" style={{ flex: 2 }} placeholder="Name (e.g. HRA)" value={row.name} onChange={(e) => updateCtcRow(i, 'name', e.target.value)} />
                  <input className="input" style={{ flex: 1 }} type="number" min="0" step="0.01" placeholder="Amount (₹)" value={row.amount} onChange={(e) => updateCtcRow(i, 'amount', e.target.value)} />
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => removeCtcRow(i)}>✕</button>
                </div>
              ))}
              <button type="button" className="btn btn-outline btn-sm" onClick={addCtcRow}>+ Add</button>
            </div>

            {mode === 'create' && (
              <p style={{ fontSize: 12.5, color: 'var(--slate)' }}>
                A login will be created and a "set your password" link emailed to this address — you don't choose their password here.
              </p>
            )}
            {status === 'SUBMITTED' && (
              <p style={{ fontSize: 12.5, color: 'var(--slate)' }}>
                Review the details this employee submitted above, then approve to send their "set your password" email.
              </p>
            )}
            {error && <div className="error-text">{error}</div>}
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" style={{ flex: 1 }} disabled={submitting}>
                {submitting ? 'Saving…' : mode === 'create' ? 'Create employee' : 'Save changes'}
              </button>
              {status === 'SUBMITTED' && (
                <button type="button" className="btn btn-primary" style={{ flex: 1, background: 'var(--success)' }} disabled={approving} onClick={approve}>
                  {approving ? 'Approving…' : 'Approve'}
                </button>
              )}
            </div>
            {(status === 'INVITED' || status === 'APPROVED') && (
              <div style={{ display: 'flex', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  title={status === 'INVITED' ? 'Resend the onboarding-details link' : 'Email this employee a link to edit or add to their onboarding details'}
                  disabled={resending}
                  onClick={resendInvite}
                >
                  {resending ? '…' : status === 'INVITED' ? 'Resend link' : 'Send edit-details link'}
                </button>
                {status === 'APPROVED' && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}
                    onClick={() => onTerminate({ id: employeeId, fullName: form.fullName })}
                  >
                    Terminate / Quit
                  </button>
                )}
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
