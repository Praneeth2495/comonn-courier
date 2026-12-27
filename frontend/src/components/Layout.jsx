import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../api/AuthContext';
import { useBooking } from '../api/BookingContext';
import { useClickOutside } from '../utils/useClickOutside';
import ChangePassword from './ChangePassword';
import EditProfile from './EditProfile';
import SavedAddresses from './SavedAddresses';
import logoFull from '../assets/logo-full.png';
import logoFooter from '../assets/logo-footer.png';

function AccountMenu({ name, onOpen, onLogout }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useClickOutside(ref, () => setOpen(false));

  function choose(section) {
    setOpen(false);
    onOpen(section);
  }

  const initial = name?.[0]?.toUpperCase() || '?';

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}
      >
        <span
          className="account-avatar"
          style={{
            width: 34, height: 34, borderRadius: '50%', background: 'var(--navy)', color: '#fff',
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 700, flex: 'none',
          }}
        >
          {initial}
        </span>
        <span style={{ fontSize: 12, color: 'var(--slate)' }}>▾</span>
      </button>
      {open && (
        <div
          className="card"
          style={{ position: 'absolute', top: '100%', right: 0, marginTop: 6, padding: 8, minWidth: 180, zIndex: 50 }}
        >
          <Link to="/wallet" className="acct-menu-item" onClick={() => setOpen(false)}>Wallet</Link>
          <button type="button" className="acct-menu-item" onClick={() => choose('addresses')}>Saved addresses</button>
          <button type="button" className="acct-menu-item" onClick={() => choose('profile')}>Profile details</button>
          <button type="button" className="acct-menu-item" onClick={() => choose('password')}>Change password</button>
          <div style={{ borderTop: '1px solid var(--line-2)', margin: '6px 0' }} />
          <button type="button" className="acct-menu-item acct-menu-item-danger" onClick={() => { setOpen(false); onLogout(); }}>Log out</button>
        </div>
      )}
    </div>
  );
}

// Compact stand-in for the Login/Register button pair on narrow screens,
// where those two buttons plus the logo don't fit on one line. Mirrors
// AccountMenu's circular avatar + dropdown, just with a generic person icon
// (no name yet) and Login/Register as the menu options instead of
// profile/logout.
function GuestMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useClickOutside(ref, () => setOpen(false));

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}
      >
        <span
          className="account-avatar"
          style={{
            width: 34, height: 34, borderRadius: '50%', background: 'var(--navy)', color: '#fff',
            display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none',
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
            <circle cx="12" cy="7" r="4" />
          </svg>
        </span>
        <span style={{ fontSize: 12, color: 'var(--slate)' }}>▾</span>
      </button>
      {open && (
        <div className="card" style={{ position: 'absolute', top: '100%', right: 0, marginTop: 6, padding: 8, minWidth: 130, zIndex: 50 }}>
          <Link to="/login" className="acct-menu-item acct-menu-login" onClick={() => setOpen(false)}>Login</Link>
          <Link to="/register" className="acct-menu-item acct-menu-register" onClick={() => setOpen(false)}>Register</Link>
        </div>
      )}
    </div>
  );
}

// Left-side hamburger on mobile (see .mobile-nav-toggle) — holds every nav
// destination (Dashboard when logged in, Book/Track/Storage/Services/About)
// now that the header's middle row is gone on narrow screens; the same
// `links` array SiteHeader already builds for the desktop nav-links row.
function MobileNavMenu({ links }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useClickOutside(ref, () => setOpen(false));

  // The dropdown is `position:absolute` inside the `.site-header`'s
  // `position:sticky` — without this, scrolling with the menu open leaves
  // it visibly stuck to the top of the viewport instead of closing, since
  // nothing else here reacts to scroll.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('scroll', close, { passive: true });
    return () => window.removeEventListener('scroll', close);
  }, [open]);

  return (
    <div ref={ref} className="mobile-nav-toggle" style={{ position: 'relative' }}>
      <button
        type="button"
        className="mobile-nav-btn"
        onClick={() => setOpen((v) => !v)}
        aria-label="Open menu"
        style={{ width: 34, height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontSize: 20, color: 'var(--navy)' }}
      >
        ☰
      </button>
      {open && (
        <div className="card" style={{ position: 'absolute', top: '100%', left: 0, marginTop: 6, padding: 8, minWidth: 130, zIndex: 50 }}>
          {links.map(([to, label, onNavClick]) => (
            <Link key={to} to={to} className="acct-menu-item mobile-nav-item" onClick={() => { onNavClick?.(); setOpen(false); }}>{label}</Link>
          ))}
        </div>
      )}
    </div>
  );
}

// Mobile hamburger shows a different order than the desktop nav-links row
// (Dashboard, Book, Storage, Orders, My Box, Track) — desktop keeps `links`'
// own order unchanged. /admin and /driver (staff/admin/accounts' and riders'
// own Dashboard paths) are listed first deliberately — that's the page those
// roles actually use the site for, so on mobile it shouldn't get buried at
// the end just because its path doesn't match the generic customer
// '/dashboard' entry. Anything not in this list (Services/About when logged
// out) just falls in after, in its original order.
const MOBILE_NAV_ORDER = ['/admin', '/driver', '/quote', '/storage', '/dashboard', '/my-box', '/track'];
function orderForMobile(links) {
  const byPath = new Map(links.map((l) => [l[0], l]));
  const ordered = MOBILE_NAV_ORDER.map((p) => byPath.get(p)).filter(Boolean);
  const remaining = links.filter((l) => !MOBILE_NAV_ORDER.includes(l[0]));
  return [...ordered, ...remaining];
}

// Where "Dashboard" in the header should go for a logged-in user, by role.
// A CUSTOMER gets two separate links instead of one generic "Dashboard"
// — Orders (Active/History) and My Box are each their own page — every
// other role still gets the single "Dashboard" link into their own
// dashboard. Wallet lives in the profile-icon dropdown instead (AccountMenu).
function dashboardLinks(role) {
  if (role === 'ADMIN' || role === 'STAFF' || role === 'ACCOUNTS') return [['/admin', 'Dashboard']];
  if (role === 'DRIVER') return [['/driver', 'Dashboard']];
  return [['/dashboard', 'Orders'], ['/my-box', 'My Box']];
}

export function SiteHeader({ onOpenAccount }) {
  const { pathname } = useLocation();
  const { user, logout } = useAuth();
  const { setBooking } = useBooking();
  const navigate = useNavigate();
  // A staff "Edit order" action (AdminDashboard's editOrder) deliberately
  // seeds BookingContext with a specific order right before navigating to
  // /quote itself, so it never goes through this link — but nothing else
  // ever clears that order back out afterward. Left in sessionStorage, the
  // next time the same admin clicks "Book" to start a genuinely new quote,
  // ADMIN/STAFF/ACCOUNTS' broader carry-over rules in Quote.jsx/Details.jsx
  // (status-in-progress is not the only qualifying condition for staff)
  // pick that stale order back up — prefilling the form from it and then
  // PATCHing an order that may no longer exist ("order not found") instead
  // of creating a fresh one. Clearing here, only for staff and only on the
  // "Book" entry point itself, guarantees every deliberate "start a new
  // quote" click is actually fresh, without touching editOrder's own
  // (unrelated) navigation.
  const isStaffUser = ['ADMIN', 'STAFF', 'ACCOUNTS'].includes(user?.role);
  const startFreshQuote = () => setBooking({ quoteInput: null, selectedQuote: null, order: null });
  // Every nav destination — shown inline on desktop (.nav-links) and, on
  // mobile where that row is hidden entirely, inside MobileNavMenu's
  // hamburger dropdown instead (same array, same order). Services/About
  // are only useful before someone's logged in — once they have an
  // account, the header is all about their own shipments/wallet instead.
  const links = [
    ...(user ? dashboardLinks(user.role) : []),
    ['/quote', 'Book', isStaffUser ? startFreshQuote : undefined],
    ['/track', 'Track'],
    ['/storage', 'Storage'],
    ...(user ? [] : [['/services', 'Services'], ['/about', 'About']]),
  ];
  return (
    <header className="site-header">
      <div className="row">
        <MobileNavMenu links={orderForMobile(links)} />
        <Link to="/" className="brand">
          <img className="logo-img lg" src={logoFull} alt="Comonn" width="640" height="108" />
        </Link>
        <nav className="nav-links">
          {links.map(([to, label, onNavClick]) => (
            <Link key={to} to={to} className={pathname === to ? 'current' : ''} onClick={onNavClick}>
              {label}
            </Link>
          ))}
        </nav>
        <div className="nav-actions">
          {user ? (
            <AccountMenu
              name={user.fullName?.split(' ')[0]}
              onOpen={onOpenAccount}
              onLogout={() => { logout(); navigate('/'); }}
            />
          ) : (
            <>
              <div className="guest-actions-desktop">
                <Link to="/login" className="btn btn-ghost btn-sm">Login</Link>
                <Link to="/register" className="btn btn-primary btn-sm">Register</Link>
              </div>
              <div className="guest-actions-mobile">
                <GuestMenu />
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  const { user } = useAuth();
  const { setBooking } = useBooking();
  // Same stale-order guard as SiteHeader's "Book" link — see its comment.
  const isStaffUser = ['ADMIN', 'STAFF', 'ACCOUNTS'].includes(user?.role);
  const startFreshQuote = () => setBooking({ quoteInput: null, selectedQuote: null, order: null });
  return (
    <footer className="site-footer">
      <div className="footer-top">
        <Link to="/" className="footer-brand">
          <img className="logo-img lg" src={logoFooter} alt="Comonn" width="942" height="159" />
          <span className="footer-brand-tagline">Imports &amp; Exports</span>
        </Link>
        <div className="footer-col">
          <h4>Quick links</h4>
          <Link to="/">Home</Link>
          <Link to="/quote" onClick={isStaffUser ? startFreshQuote : undefined}>Book</Link>
          <a href="/terms-and-conditions.pdf" target="_blank" rel="noopener noreferrer">Terms &amp; Conditions</a>
          <a href="/transit-warranty.pdf" target="_blank" rel="noopener noreferrer">Transit Warranty</a>
        </div>
        <div className="footer-col">
          <h4>Get in touch</h4>
          <span className="line">📍 Hyderabad, Telangana</span>
          <span className="line">📞 +91 9108038783</span>
          <span className="line">✉️ support@comonn.in</span>
        </div>
      </div>
      <div className="footer-bottom">© {new Date().getFullYear()} Comonn. All rights reserved.</div>
    </footer>
  );
}

export function PublicLayout({ children }) {
  // null | 'profile' | 'password' | 'addresses' — lets the header's account
  // dropdown open any of these as a modal from anywhere in the app, not
  // just the Dashboard page.
  const [accountSection, setAccountSection] = useState(null);
  return (
    <>
      <SiteHeader onOpenAccount={setAccountSection} />
      <main className="site-main">{children}</main>
      <SiteFooter />
      {accountSection && (
        <div className="modal-overlay open" onClick={() => setAccountSection(null)}>
          <div className="modal-box" style={{ maxWidth: accountSection === 'addresses' ? 640 : 440 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 4, position: 'sticky', top: 0, background: '#fff', zIndex: 5 }}>
              <button
                onClick={() => setAccountSection(null)}
                style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 14, color: 'var(--slate)', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>
            {accountSection === 'profile' && <EditProfile />}
            {accountSection === 'password' && <ChangePassword />}
            {accountSection === 'addresses' && <SavedAddresses />}
          </div>
        </div>
      )}
    </>
  );
}
