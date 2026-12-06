import { useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import BackToTop from '../components/BackToTop';
import { FaqItem, FaqJsonLd } from '../components/Faq';

const VALUES = [
  { icon: '🎯', bg: '#EAF0FF', title: 'Reliability first', body: 'We commit to delivery windows and hold ourselves to them.' },
  { icon: '🔍', bg: 'var(--success-bg)', title: 'Full transparency', body: 'Clear pricing, live tracking, no hidden customs surprises.' },
  { icon: '🤝', bg: 'var(--warn-bg)', title: 'People-powered', body: 'A dedicated team handling your cargo at every milestone.' },
];

// What we actually do for every shipment, regardless of destination or
// service level — mirrors the real product surface (Track/Storage pages,
// the booking flow's pickup step) rather than generic marketing claims.
const WHAT_WE_HANDLE = [
  { icon: '🚪', bg: '#EAF0FF', title: 'Doorstep pickup', body: "No drop-off counters — our courier collects your package from your address on your scheduled date." },
  { icon: '📋', bg: 'var(--success-bg)', title: 'Customs & paperwork', body: 'Export documentation and customs clearance handled end to end, so you never have to decode another country\'s forms.' },
  { icon: '📡', bg: 'var(--warn-bg)', title: 'Real-time tracking', body: 'A tracking number from the moment you book, with live status through pickup, customs and final delivery.' },
  { icon: '📦', bg: '#F3EBFF', title: 'Storage before you ship', body: "Rent a Comonn Storage box and have online sellers deliver straight there, then book one international shipment once everything's arrived." },
];

// Distinct from the transactional FAQ on the homepage (how pricing/booking
// works) — these answer the "should I trust this company" questions someone
// reads an About page to settle.
const ABOUT_FAQS = [
  ['Who is Comonn built for?', "Anyone shipping out of India — from a one-off personal parcel or gift box to a growing export business sending commercial or project cargo on a regular schedule."],
  ['Which countries does Comonn ship to?', "19 destinations across North America, Europe, the Middle East, Asia-Pacific and Africa. Enter your destination on the Book page for an instant, country-specific quote."],
  ['What does the price-beat guarantee actually cover?', "If you find a genuinely cheaper like-for-like quote elsewhere, for the same route and service level, we'll beat it by 5% — just share the competing quote with our team before you book."],
  ['How is my shipment protected in transit?', 'Every shipment includes free transit warranty by default, upgradeable to coverage of up to ₹1,50,000 for a small additional fee if you\'re shipping something valuable.'],
  ['Can Comonn hold my online purchases before I ship them?', "Yes — Comonn Storage gives you a real address with your own box number. Have sellers ship there, then send everything internationally in one shipment once it's all arrived."],
];

export default function About() {
  const navigate = useNavigate();
  const valuesSectionRef = useRef(null);

  return (
    <div>
      <BackToTop targetRef={valuesSectionRef} />
      <div className="about-hero">
        <h1>Built for the everyday international shipper.</h1>
        <p>We started Comonn to make sending a parcel overseas as easy as sending one across town — with honest pricing and real-time visibility, end to end.</p>
      </div>

      <div className="wrap stat-row">
        <div className="card about-stat-card"><b>19</b><span>Countries served</span></div>
        <div className="card about-stat-card"><b>₹1.5L</b><span>Transit warranty cover</span></div>
        <div className="card about-stat-card"><b>3–5</b><span>Day express delivery</span></div>
        <div className="card about-stat-card"><b>24/7</b><span>Customer support</span></div>
      </div>

      <div className="section">
        <div className="wrap about-split">
          <div>
            <div className="eyebrow">Our story</div>
            <h2 className="h-lg" style={{ marginBottom: 16 }}>Shipping shouldn't need a logistics degree.</h2>
            <p className="lead">Comonn was built around a simple idea: international courier services should be transparent, fairly priced, and trackable in real time — whether you're sending a single gift box or running a growing export business from India.</p>
            <p className="lead" style={{ marginTop: 14 }}>Today we move personal, commercial and project cargo out of India to 19 countries across North America, Europe, the Middle East, Asia-Pacific and Africa, backed by a price-beat guarantee and up to ₹1,50,000 in transit warranty on every shipment.</p>
          </div>
          <div className="visual">
            <div className="airmail-edge dark" style={{ position: 'absolute', top: '50%', left: '-10%', width: '120%', transform: 'rotate(-8deg)' }} />
          </div>
        </div>
      </div>

      <div className="section" style={{ background: '#fff' }}>
        <div className="wrap" style={{ textAlign: 'center', marginBottom: 32 }}>
          <h2 className="h-lg">What we handle for you</h2>
        </div>
        <div className="wrap values-grid">
          {WHAT_WE_HANDLE.map((w) => (
            <div className="card value-card" key={w.title}>
              <div className="icon-circle" style={{ background: w.bg, marginBottom: 14 }}>{w.icon}</div>
              <h4 style={{ marginBottom: 8 }}>{w.title}</h4>
              <p style={{ fontSize: 13.5, color: 'var(--slate)' }}>{w.body}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="section" ref={valuesSectionRef}>
        <div className="wrap" style={{ textAlign: 'center', marginBottom: 32 }}>
          <h2 className="h-lg">Our values</h2>
        </div>
        <div className="wrap values-grid">
          {VALUES.map((v) => (
            <div className="card value-card" key={v.title}>
              <div className="icon-circle" style={{ background: v.bg, marginBottom: 14 }}>{v.icon}</div>
              <h4 style={{ marginBottom: 8 }}>{v.title}</h4>
              <p style={{ fontSize: 13.5, color: 'var(--slate)' }}>{v.body}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="section" style={{ background: '#fff' }}>
        <div className="wrap" style={{ textAlign: 'center', marginBottom: 32 }}>
          <h2 className="h-lg">Frequently asked questions</h2>
        </div>
        <div className="wrap faq-list">
          {ABOUT_FAQS.map(([q, a]) => <FaqItem key={q} question={q} answer={a} />)}
        </div>
        <FaqJsonLd faqs={ABOUT_FAQS} />
      </div>

      <div className="section">
        <div className="wrap cta-band">
          <div>
            <h3>Ready to send your first shipment?</h3>
            <p>Get an instant quote in under two minutes.</p>
          </div>
          <button className="btn btn-primary" style={{ padding: '14px 26px' }} onClick={() => navigate('/quote')}>Get Instant Quote →</button>
        </div>
      </div>
    </div>
  );
}
