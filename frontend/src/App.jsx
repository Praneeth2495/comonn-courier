import { Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
// /react (not /next) — this is a Vite React SPA, not a Next.js app; the
// /next entry point pulls in Next-specific router hooks that don't exist
// here and would break the build.
import { Analytics } from '@vercel/analytics/react';
import { AuthProvider } from './api/AuthContext';
import { BookingProvider } from './api/BookingContext';
import { PublicLayout } from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import LoadingLogo from './components/LoadingLogo';
import { captureReferralCodeFromUrl } from './utils/referral';
import { lazyWithReload as lazy } from './utils/lazyWithReload';

import Home from './pages/Home';
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';
import SetPassword from './pages/SetPassword';
import OnboardingDetails from './pages/OnboardingDetails';
import Services from './pages/Services';
import About from './pages/About';
import Track from './pages/Track';

// Lazy-loaded: these two pull in every admin/driver sub-panel (10+
// components for AdminDashboard alone) and were previously bundled into
// the main chunk that every visitor downloads, even someone just viewing
// the public homepage — neither role ever needs them on first paint.
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const DriverDashboard = lazy(() => import('./pages/DriverDashboard'));

// Lazy-loaded: the booking-flow pages (Quote/Details/Payment, each 700+
// lines) and Storage/Labels were previously all bundled into the main
// chunk a first-time visitor downloads just to see the homepage — none of
// these are needed until that visitor actually clicks into a flow.
const Quote = lazy(() => import('./pages/Quote'));
const Details = lazy(() => import('./pages/Details'));
const Payment = lazy(() => import('./pages/Payment'));
const Storage = lazy(() => import('./pages/Storage'));
const Labels = lazy(() => import('./pages/Labels'));
// PaymentByLink statically imports Payment itself to reuse it — keeping
// PaymentByLink eager would pull Payment back into the main chunk despite
// the lazy() above, since Rollup follows every static import reachable
// from an eagerly-loaded module.
const PaymentByLink = lazy(() => import('./pages/PaymentByLink'));
// Only ever reached via a one-time emailed link to someone outside the
// company — never part of a normal visitor's path through the site.
const PublicSubContractorForm = lazy(() => import('./pages/PublicSubContractorForm'));

// Lazy-loaded: always behind ProtectedRoute (CUSTOMER-only), so an anonymous
// visitor — including every first-time visitor to the public homepage —
// never needs these bundled into the main chunk.
const UserDashboard = lazy(() => import('./pages/UserDashboard'));
const Wallet = lazy(() => import('./pages/Wallet'));
const MyBox = lazy(() => import('./pages/MyBox'));

function PageLoadingFallback() {
  return <div className="wrap section-narrow" style={{ textAlign: 'center', paddingTop: 60 }}><LoadingLogo /></div>;
}

function withLayout(el) {
  return <PublicLayout>{el}</PublicLayout>;
}

function withLayoutLazy(el) {
  return <PublicLayout><Suspense fallback={<PageLoadingFallback />}>{el}</Suspense></PublicLayout>;
}

// Each step of the booking flow (Book -> Details -> Payment) is its own
// route, and the browser otherwise keeps whatever scroll position the
// previous page was at — the next page then renders mid-scroll instead of
// from the top.
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

// index.html's <title>/description are static, so every route without an
// entry here falls back to the homepage's copy — fine for authenticated
// pages (dashboard/admin/driver), which robots.txt already disallows, but
// public marketing pages need their own so search results don't show the
// same title for /services, /about, /storage etc. as the homepage.
const PAGE_META = {
  '/': {
    title: 'COMONN – International Courier from India | Instant Quote',
    description: 'Send parcels from India worldwide. Instant quotes, door-to-door pickup and live tracking.',
  },
  '/quote': {
    title: 'Get an Instant International Courier Quote | COMONN',
    description: 'Compare courier rates for shipping from India to 19 countries across North America, Europe, the Middle East, Asia-Pacific and Africa, and book door-to-door pickup in minutes.',
  },
  '/services': {
    title: 'Our Services | COMONN International Courier',
    description: 'Express air freight and ocean cargo for international shipments from India — pick the speed and coverage that fits your parcel.',
  },
  '/about': {
    title: 'About COMONN | Built for the Everyday International Shipper',
    description: 'Comonn moves personal, commercial and project cargo out of India to 19 countries across North America, Europe, the Middle East, Asia-Pacific and Africa, backed by a price-beat guarantee and up to ₹1,50,000 in transit warranty.',
  },
  '/track': {
    title: 'Track Your Shipment | COMONN',
    description: 'Enter your order ID to get live status and delivery ETA for your COMONN international courier shipment.',
  },
  '/storage': {
    title: 'Reserve a Storage Box | COMONN',
    description: 'Get a physical address in India for your online orders — have sellers ship to your box, then send everything internationally when you’re ready.',
  },
  '/login': {
    title: 'Login | COMONN',
    description: 'Log in to your COMONN account to manage shipments, track orders and more.',
  },
  '/register': {
    title: 'Create an Account | COMONN',
    description: 'Create a free COMONN account to book international courier shipments and track orders.',
  },
};

// This is a single-page app — every route is served from the same
// index.html, which has no way to declare a per-route canonical URL,
// <title>, or meta description on its own. Without the canonical bit,
// search engines have no explicit signal for which URL is the "real" one
// for a given page's content, which can contribute to a search engine
// showing a less relevant page (e.g. /storage) in place of the homepage for
// a branded search. Canonical always points at the www host, since that's
// what comonn.in itself 308-redirects to and what sitemap.xml uses.
function Seo() {
  const { pathname } = useLocation();
  useEffect(() => {
    let link = document.querySelector('link[rel="canonical"]');
    if (!link) {
      link = document.createElement('link');
      link.setAttribute('rel', 'canonical');
      document.head.appendChild(link);
    }
    link.setAttribute('href', `https://www.comonn.in${pathname}`);

    const meta = PAGE_META[pathname];
    if (!meta) return; // unlisted routes (dashboard/admin/driver/etc.) keep index.html's defaults
    document.title = meta.title;
    let descTag = document.querySelector('meta[name="description"]');
    if (!descTag) {
      descTag = document.createElement('meta');
      descTag.setAttribute('name', 'description');
      document.head.appendChild(descTag);
    }
    descTag.setAttribute('content', meta.description);
  }, [pathname]);
  return null;
}

// Catches a shared referral link's ?ref=CODE on whatever page it lands on
// (not just Home) — a friend might share a link straight to /quote, for
// instance — and stashes it for the rest of the session (see utils/referral.js).
function CaptureReferral() {
  const { search } = useLocation();
  useEffect(() => {
    captureReferralCodeFromUrl();
  }, [search]);
  return null;
}

export default function App() {
  return (
    <AuthProvider>
      <BookingProvider>
        <BrowserRouter>
          <ScrollToTop />
          <Seo />
          <CaptureReferral />
          <Analytics />
          <Routes>
            <Route path="/" element={withLayout(<Home />)} />
            <Route path="/login" element={withLayout(<Login />)} />
            <Route path="/register" element={withLayout(<Register />)} />
            <Route path="/forgot-password" element={withLayout(<ForgotPassword />)} />
            <Route path="/set-password" element={withLayout(<SetPassword />)} />
            <Route path="/onboarding-details" element={withLayout(<OnboardingDetails />)} />
            <Route path="/services" element={withLayout(<Services />)} />
            <Route path="/about" element={withLayout(<About />)} />
            <Route path="/quote" element={withLayoutLazy(<Quote />)} />
            <Route path="/details" element={withLayoutLazy(<Details />)} />
            <Route path="/payment" element={withLayoutLazy(<Payment />)} />
            <Route path="/pay/:orderId" element={withLayoutLazy(<PaymentByLink />)} />
            <Route path="/subcontractor-form/:token" element={withLayoutLazy(<PublicSubContractorForm />)} />
            <Route path="/labels" element={withLayoutLazy(<Labels />)} />
            <Route path="/track" element={withLayout(<Track />)} />
            <Route path="/storage" element={withLayoutLazy(<Storage />)} />

            <Route
              path="/dashboard"
              element={
                <ProtectedRoute roles={['CUSTOMER']}>
                  {withLayoutLazy(<UserDashboard />)}
                </ProtectedRoute>
              }
            />
            <Route
              path="/wallet"
              element={
                <ProtectedRoute roles={['CUSTOMER']}>
                  {withLayoutLazy(<Wallet />)}
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-box"
              element={
                <ProtectedRoute roles={['CUSTOMER']}>
                  {withLayoutLazy(<MyBox />)}
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin"
              element={
                <ProtectedRoute roles={['ADMIN', 'STAFF', 'ACCOUNTS']}>
                  <Suspense fallback={<PageLoadingFallback />}>
                    <AdminDashboard />
                  </Suspense>
                </ProtectedRoute>
              }
            />
            <Route
              path="/driver"
              element={
                <ProtectedRoute roles={['DRIVER']}>
                  <Suspense fallback={<PageLoadingFallback />}>
                    <DriverDashboard />
                  </Suspense>
                </ProtectedRoute>
              }
            />

            <Route path="*" element={withLayout(<div className="wrap section-narrow"><p className="lead">Page not found.</p></div>)} />
          </Routes>
        </BrowserRouter>
      </BookingProvider>
    </AuthProvider>
  );
}
