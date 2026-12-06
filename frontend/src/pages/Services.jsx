import { Fragment, useRef, useState } from 'react';
import client from '../api/client';
import BackToTop from '../components/BackToTop';
import { FaqItem, FaqJsonLd } from '../components/Faq';

const SERVICES = [
  { icon: '⚡', bg: 'var(--warn-bg)', pill: 'pill-warn', pillLabel: '3–5 days', title: 'Express Delivery', body: 'Premium, time-definite delivery to all major destinations. A dedicated round-the-clock team manages every milestone — from rapid pickup to customs clearance and final-mile delivery.' },
  { icon: '🚚', bg: 'var(--success-bg)', pill: 'pill-success', pillLabel: '6–9 days', title: 'Standard Delivery', body: 'The perfect balance of cost-efficiency and dependable global transit. Budget-friendly shipping without cutting corners on handling and safety.' },
  { icon: '✈️', bg: '#EAF0FF', title: 'Air Freight', body: 'Built for high-priority shipments — including cold-chain cargo and heavy industrial freight. Fully door-to-door, with paperwork and customs handled end to end.' },
  { icon: '🚢', bg: '#EAF0FF', pill: 'pill-cobalt', pillLabel: 'Scheduled', title: 'Sea Freight', body: 'Dependable ocean network for large-scale cargo — FCL/LCL, temperature-sensitive shipments and Dangerous Goods handling, true door-to-door.' },
  { icon: '🎪', bg: 'var(--warn-bg)', pill: 'pill-warn', pillLabel: 'Specialist', title: 'Project Cargo', body: 'Sports gear, concert infrastructure and live event cargo moved across borders without a hitch — including ATA Carnets for temporary duty-free imports.' },
];

const ADDONS = [
  { icon: '🛡️', bg: 'var(--success-bg)', title: 'Transit Warranty — ₹1,50,000', sub: 'Just ₹1,000 for coverage against loss or damage.', items: ['Peace of mind for international shipping', 'Low cost, high protection', 'Hassle-free claim support'] },
  { icon: '🏷️', bg: '#EAF0FF', title: 'Wrapping & Labelling', sub: 'We ensure your shipment is secure and correctly identified.', items: ['Prevents misrouting & delivery errors', 'Faster customs clearance', 'Clear "Fragile / Handle with Care" tags'] },
  { icon: '📦', bg: 'var(--warn-bg)', title: 'Heavy-Duty Double-Layer Cartons', sub: 'Strong, export-quality cartons for superior protection.', items: ['Better load-bearing capacity', 'Moisture & environmental resistance', 'Reduces risk of crushing & breakage'] },
];

const WHY_US = [
  { icon: '🚀', bg: '#EAF0FF', title: 'Fast, secure & reliable', sub: 'Delivery services built for consistency' },
  { icon: '📡', bg: 'var(--success-bg)', title: 'Real-time tracking', sub: 'Transparent communication, every step' },
  { icon: '🤝', bg: 'var(--warn-bg)', title: 'Dedicated team', sub: 'Experienced people, committed to you' },
];

const HOW_IT_WORKS = [
  ['1', 'Get an instant quote', 'Enter your origin, destination and parcel details to see live pricing across Express and Standard delivery.'],
  ['2', 'Book your pickup', "Choose a pickup date — there's no drop-off counter, our courier collects from your address."],
  ['3', 'We handle customs', 'Export documentation and customs clearance are managed end to end for your destination country.'],
  ['4', 'Track to delivery', 'Follow live status from pickup through customs to final-mile delivery using your tracking number.'],
];

function ArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M4 12h15M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// Distinct from the homepage FAQ — these answer "which service fits my
// shipment" questions grounded in the service/add-on cards above, not
// general pricing or booking mechanics.
const SERVICES_FAQS = [
  ["What's the difference between Express and Standard delivery?", 'Express is premium, time-definite delivery in 3–5 business days with round-the-clock milestone management. Standard takes 6–9 business days at a lower cost, without cutting corners on handling and safety.'],
  ['When should I choose Air Freight over Sea Freight?', "Air Freight suits high-priority shipments, including cold-chain cargo and heavy industrial freight, door-to-door. Sea Freight is built for large-scale cargo — FCL/LCL, temperature-sensitive shipments and Dangerous Goods — on a scheduled ocean network."],
  ['Can Comonn ship event or project cargo?', "Yes — Project Cargo covers sports gear, concert infrastructure and live event equipment moved across borders, including ATA Carnets for temporary duty-free imports."],
  ['What do the add-ons cost?', 'Transit warranty coverage of ₹1,50,000 is just ₹1,000. Professional wrapping & labelling and heavy-duty double-layer cartons are available at checkout for an additional fee based on your shipment.'],
  ['Still not sure which service fits my shipment?', "Use the \"Talk to us\" button below with your shipment size and timeline, and our team will recommend the right option."],
];

export default function Services() {
  const addonsSectionRef = useRef(null);
  const [showTalkModal, setShowTalkModal] = useState(false);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [showValidation, setShowValidation] = useState(false);
  const talkFormRef = useRef(null);

  function openTalkModal() {
    setSubject('');
    setDescription('');
    setContactEmail('');
    setContactPhone('');
    setSent(false);
    setError('');
    setShowValidation(false);
    setShowTalkModal(true);
  }

  async function sendTalkMessage(e) {
    e.preventDefault();
    setError('');
    if (!talkFormRef.current.checkValidity()) {
      setShowValidation(true);
      const firstInvalid = talkFormRef.current.querySelector(':invalid');
      firstInvalid?.focus();
      firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setSending(true);
    try {
      await client.post('/contact', { subject, description, email: contactEmail, phone: contactPhone });
      setSent(true);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not send your message — please try again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div>
      <BackToTop targetRef={addonsSectionRef} />
      <div className="svc-hero">
        <h1>Our services</h1>
        <p>From express air freight to ocean cargo — pick the speed and coverage that fits your shipment.</p>
      </div>

      <div className="section">
        <div className="wrap grid-3">
          {SERVICES.map((s) => (
            <div className="card svc-card" key={s.title}>
              <div className="svc-card-top">
                <div className="icon-circle" style={{ background: s.bg }}>{s.icon}</div>
                {s.pill && <span className={`pill ${s.pill}`}>{s.pillLabel}</span>}
              </div>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </div>
          ))}
          <div className="card svc-card" style={{ background: 'var(--navy)', border: 'none' }}>
            <div className="svc-card-top"><div className="icon-circle" style={{ background: 'rgba(255,255,255,.1)' }}>💬</div></div>
            <h3 style={{ color: '#fff' }}>Not sure which service fits?</h3>
            <p style={{ color: '#AEB6D2' }}>Tell us your shipment size and timeline — we'll recommend the right option.</p>
            <button type="button" className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={openTalkModal}>Talk to us</button>
          </div>
        </div>
      </div>

      <div className="section" style={{ background: '#fff' }} ref={addonsSectionRef}>
        <div className="wrap" style={{ textAlign: 'center', marginBottom: 32 }}>
          <h2 className="h-lg">International courier add-ons</h2>
        </div>
        <div className="wrap grid-3">
          {ADDONS.map((a) => (
            <div className="card addon-card" key={a.title}>
              <div className="icon-circle" style={{ background: a.bg }}>{a.icon}</div>
              <h4 style={{ fontSize: 16 }}>{a.title}</h4>
              <p style={{ fontSize: 13, color: 'var(--slate)' }}>{a.sub}</p>
              <ul>{a.items.map((it) => <li key={it}>{it}</li>)}</ul>
            </div>
          ))}
        </div>
      </div>

      <div className="section" style={{ background: '#fff' }}>
        <div className="wrap" style={{ textAlign: 'center', marginBottom: 36 }}>
          <h2 className="h-lg">How shipping works</h2>
        </div>
        <div className="wrap steps-row">
          {HOW_IT_WORKS.map(([n, title, body], i) => (
            <Fragment key={n}>
              <div className="hiw-card"><div className="hiw-num">{n}</div><h4>{title}</h4><p>{body}</p></div>
              {i < HOW_IT_WORKS.length - 1 && <div className="hiw-arrow"><ArrowIcon /></div>}
            </Fragment>
          ))}
        </div>
      </div>

      <div className="section">
        <div className="wrap why-row">
          {WHY_US.map((w) => (
            <div className="why-card" key={w.title}>
              <div className="icon-circle" style={{ background: w.bg, margin: '0 auto 14px' }}>{w.icon}</div>
              <h4>{w.title}</h4>
              <p style={{ fontSize: 13.5, color: 'var(--slate)' }}>{w.sub}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="section" style={{ background: '#fff' }}>
        <div className="wrap" style={{ textAlign: 'center', marginBottom: 32 }}>
          <h2 className="h-lg">Frequently asked questions</h2>
        </div>
        <div className="wrap faq-list">
          {SERVICES_FAQS.map(([q, a]) => <FaqItem key={q} question={q} answer={a} />)}
        </div>
        <FaqJsonLd faqs={SERVICES_FAQS} />
      </div>

      <div className={`modal-overlay ${showTalkModal ? 'open' : ''}`} onClick={() => setShowTalkModal(false)}>
        {showTalkModal && (
          <div className="modal-box" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            {sent ? (
              <>
                <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button onClick={() => setShowTalkModal(false)} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
                </div>
                <h3 style={{ marginBottom: 8 }}>✓ Message sent</h3>
                <p style={{ fontSize: 13.5, color: 'var(--slate)', marginBottom: 20 }}>
                  Thanks — our team will get back to you shortly.
                </p>
                <button className="btn btn-primary block" onClick={() => setShowTalkModal(false)}>Close</button>
              </>
            ) : (
              <>
                <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
                  <h3>Talk to us</h3>
                  <button onClick={() => setShowTalkModal(false)} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
                </div>
                <p style={{ fontSize: 13.5, color: 'var(--slate)', marginBottom: 18 }}>
                  Tell us what you need — we'll reply by email.
                </p>
                <form ref={talkFormRef} noValidate onSubmit={sendTalkMessage} className={`form-stack ${showValidation ? 'validate-shown' : ''}`}>
                  <div className="field">
                    <label>Subject<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label>
                    <input className="input" required value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Bulk shipment pricing" />
                  </div>
                  <div className="field">
                    <label>Description<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label>
                    <textarea
                      className="input"
                      required
                      rows={4}
                      style={{ resize: 'vertical', minHeight: 100 }}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Tell us a bit more…"
                    />
                  </div>
                  <div className="field">
                    <label>Email<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label>
                    <input className="input" type="email" required value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="you@email.com" />
                  </div>
                  <div className="field">
                    <label>Mobile<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label>
                    <input className="input" type="tel" required value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="+91 98765 43210" />
                  </div>
                  {error && <div className="error-text">{error}</div>}
                  <button className="btn btn-primary block" style={{ padding: 12 }} disabled={sending}>
                    {sending ? 'Sending…' : 'Send'}
                  </button>
                </form>
                <p style={{ fontSize: 12.5, color: 'var(--slate-light)', textAlign: 'center', marginTop: 18 }}>
                  Contact: +919108038783
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
