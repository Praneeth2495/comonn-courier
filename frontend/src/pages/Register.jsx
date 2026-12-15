import { useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../api/AuthContext';
import PasswordToggle from '../components/PasswordToggle';
import PhoneDialSelect from '../components/PhoneDialSelect';
import { PHONE_OPTIONS, getPhoneMeta } from '../utils/phoneCodes';
import { passwordPolicyError, PASSWORD_HINT } from '../utils/passwordPolicy';
import { getStoredReferralCode } from '../utils/referral';

export default function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [isBusinessAccount, setIsBusinessAccount] = useState(false);
  const [form, setForm] = useState({
    fullName: '',
    company: '',
    gstNumber: '',
    dialCode: 'IN',
    phoneNumber: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const phoneMeta = getPhoneMeta(form.dialCode);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [showValidation, setShowValidation] = useState(false);
  const formRef = useRef(null);

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  function handlePhoneChange(value) {
    update('phoneNumber', value.replace(/\D/g, '').slice(0, phoneMeta.digits));
  }

  async function submit(e) {
    e.preventDefault();
    setError('');

    if (!formRef.current.checkValidity()) {
      setShowValidation(true);
      const firstInvalid = formRef.current.querySelector(':invalid');
      firstInvalid?.focus();
      firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const passwordError = passwordPolicyError(form.password);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      await register({
        fullName: form.fullName,
        company: form.company,
        isBusinessAccount,
        gstNumber: isBusinessAccount ? form.gstNumber : undefined,
        email: form.email,
        phone: `${phoneMeta.dial} ${form.phoneNumber}`.trim(),
        password: form.password,
        referralCode: getStoredReferralCode() || undefined,
      });
      navigate('/dashboard');
    } catch (err) {
      setError(err.response?.data?.error || 'Registration failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="center-card-wrap">
      <form ref={formRef} noValidate className={`card center-card ${showValidation ? 'validate-shown' : ''}`} onSubmit={submit}>
        <div className="airmail-edge card-top-stripe" />
        <h2 className="h-lg" style={{ marginBottom: 6 }}>Create your account</h2>
        <p className="lead" style={{ marginBottom: 26 }}>Takes less than a minute — no credit card required.</p>

        <div className="field">
          <label>Account type</label>
          <select className="select" value={isBusinessAccount ? 'business' : 'personal'} onChange={(e) => setIsBusinessAccount(e.target.value === 'business')}>
            <option value="personal">Personal</option>
            <option value="business">Business</option>
          </select>
        </div>

        <div className="grid-2" style={{ marginTop: 14 }}>
          <div className="field">
            <label>Full Name <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <input className="input" placeholder="Full name" required value={form.fullName} onChange={(e) => update('fullName', e.target.value)} />
          </div>
          {isBusinessAccount && (
            <div className="field">
              <label>Business Name <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
              <input className="input" required value={form.company} onChange={(e) => update('company', e.target.value)} />
            </div>
          )}
        </div>

        {isBusinessAccount && (
          <div className="grid-2" style={{ marginTop: 14 }}>
            <div className="field">
              <label>Business GST <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
              <input className="input" required value={form.gstNumber} onChange={(e) => update('gstNumber', e.target.value)} />
            </div>
          </div>
        )}

        <div className="grid-2" style={{ marginTop: 14 }}>
          <div className="field">
            <label>Mobile <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <div className="input-group" style={{ width: '100%' }}>
              <PhoneDialSelect value={form.dialCode} options={PHONE_OPTIONS} onChange={(code) => update('dialCode', code)} />
              <input
                placeholder={`${phoneMeta.digits} digit number`}
                required
                value={form.phoneNumber}
                onChange={(e) => handlePhoneChange(e.target.value)}
                maxLength={phoneMeta.digits}
                inputMode="numeric"
                pattern={`\\d{${phoneMeta.digits}}`}
                title={`Enter exactly ${phoneMeta.digits} digits`}
              />
            </div>
          </div>
          <div className="field">
            <label>Email <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <input className="input" type="email" placeholder="you@email.com" required value={form.email} onChange={(e) => update('email', e.target.value)} />
          </div>
        </div>

        <div className="grid-2" style={{ marginTop: 14 }}>
          <div className="field">
            <label>Password <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <div style={{ position: 'relative' }}>
              <input
                className="input"
                type={showPassword ? 'text' : 'password'}
                placeholder="••••••••"
                required
                minLength={8}
                style={{ paddingRight: 40 }}
                value={form.password}
                onChange={(e) => update('password', e.target.value)}
              />
              <PasswordToggle shown={showPassword} onToggle={() => setShowPassword((v) => !v)} />
            </div>
            <p style={{ fontSize: 11.5, color: 'var(--slate-light)', marginTop: 5 }}>{PASSWORD_HINT}</p>
          </div>
          <div className="field">
            <label>Confirm Password <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <div style={{ position: 'relative' }}>
              <input
                className="input"
                type={showConfirmPassword ? 'text' : 'password'}
                placeholder="••••••••"
                required
                minLength={8}
                style={{ paddingRight: 40 }}
                value={form.confirmPassword}
                onChange={(e) => update('confirmPassword', e.target.value)}
              />
              <PasswordToggle shown={showConfirmPassword} onToggle={() => setShowConfirmPassword((v) => !v)} />
            </div>
          </div>
        </div>

        {error && <div className="error-text" style={{ marginTop: 14 }}>{error}</div>}

        <button className="btn btn-primary block" style={{ marginTop: 24, padding: 13 }} disabled={loading}>
          {loading ? 'Creating account…' : 'Sign Up'}
        </button>
        <p style={{ textAlign: 'center', fontSize: 13, color: 'var(--slate)', marginTop: 16 }}>
          Already have an account? <Link to="/login" style={{ color: 'var(--cobalt)', fontWeight: 600 }}>Log in</Link>
        </p>
      </form>
    </div>
  );
}
