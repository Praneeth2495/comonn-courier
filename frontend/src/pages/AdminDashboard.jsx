import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import client from '../api/client';
import { useAuth } from '../api/AuthContext';
import { useBooking } from '../api/BookingContext';
import LoadingLogo from '../components/LoadingLogo';
import { OrderDetailModal, OrderCommentsModal } from '../components/OrderDetailModal';
import logoFooter from '../assets/logo-footer.png';
import { formatDateShort } from '../utils/dateFormat';
import { statusLabel } from '../utils/orderStatus';
import { downloadBlob } from '../utils/downloadBlob';
import { useDebouncedValue } from '../utils/useDebouncedValue';
import { useClickOutside } from '../utils/useClickOutside';
import { lazyWithReload as lazy } from '../utils/lazyWithReload';
import { parsePickupDateStr } from '../utils/pickupDate';

// Lazy-loaded: each only ever renders behind its own sidebar tab (one tab
// active at a time), so an admin who never opens, say, Manifest or Party
// Invoices never downloads that code — previously all 11 were bundled
// into AdminDashboard's own chunk regardless of which tabs got used.
const BatchScanPanel = lazy(() => import('../components/BatchScanPanel'));
const MerchantsPanel = lazy(() => import('../components/MerchantsPanel'));
const PartyInvoicesPanel = lazy(() => import('../components/PartyInvoicesPanel'));
const SalaryPanel = lazy(() => import('../components/PartyInvoicesPanel').then((m) => ({ default: m.SalaryPanel })));
const CustomsClientsPanel = lazy(() => import('../components/CustomsClientsPanel'));
const SubContractorsPanel = lazy(() => import('../components/SubContractorsPanel'));
const AssetsPanel = lazy(() => import('../components/AssetsPanel'));
const StorageAdminPanel = lazy(() => import('../components/StorageAdminPanel'));
const RidersPanel = lazy(() => import('../components/RidersPanel'));
const WhatsappInboxPanel = lazy(() => import('../components/WhatsappInboxPanel'));
const SupportCallsPanel = lazy(() => import('../components/SupportCallsPanel'));
const CustomersPanel = lazy(() => import('../components/CustomersPanel'));
const StaffPanel = lazy(() => import('../components/StaffPanel'));
const PrintLabelPanel = lazy(() => import('../components/PrintLabelPanel'));
const ManifestPanel = lazy(() => import('../components/ManifestPanel'));
const LoadSheetPanel = lazy(() => import('../components/LoadSheetPanel'));
const LeadsPanel = lazy(() => import('../components/LeadsPanel'));

// Sidebar brand badge — this dashboard is shared by ADMIN/STAFF/ACCOUNTS
// (DRIVER gets its own DriverDashboard), so the badge should say which one
// is actually logged in rather than always "Admin".
const SIDEBAR_ROLE_LABEL = { ADMIN: 'Admin', STAFF: 'Staff', ACCOUNTS: 'Accounts' };

export default function AdminDashboard() {
  // Read the starting tab from the URL (?tab=orders) rather than always
  // defaulting to Overview — so a page refresh (or a shared/bookmarked
  // link) lands back on whichever section was open, not the first one.
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState(searchParams.get('tab') || 'overview');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const { user, logout } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  // ADMIN always sees every page. STAFF/ACCOUNTS see exactly the pages an
  // admin has individually granted them via User.allowedPages (Users
  // panel) — everyone starts with a role-default set the first time
  // they're promoted (see setUserRole on the backend), then admin can
  // customize per person from there. Orders/Inventory/Overview/Profile are
  // universal (not gated by allowedPages). "Users" and "Merchants" are
  // hardcoded ADMIN-only in code and never appear here regardless of
  // allowedPages — Merchants because merchant records carry live API
  // keys, Users because granting it is equivalent to granting full
  // role-management control.
  const hasPage = (key) => isAdmin || !!user?.allowedPages?.includes(key);

  // Polled independently of which tab is open, same 30s cadence as every
  // other admin list in this app, so the sidebar badge stays current even
  // while looking at an unrelated page — not just while the WhatsApp tab
  // itself is mounted.
  const [whatsappUnread, setWhatsappUnread] = useState(0);
  useEffect(() => {
    if (!hasPage('whatsapp')) return;
    function load() {
      client.get('/admin/whatsapp/unread-count').then(({ data }) => setWhatsappUnread(data.count)).catch(() => {});
    }
    load();
    const interval = setInterval(load, 30 * 1000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.allowedPages, isAdmin]);

  // Same "poll independently of which tab is open" reasoning as whatsappUnread
  // above — escalated voice-agent calls need follow-up regardless of whether
  // the Calls tab itself is mounted.
  const [escalatedCalls, setEscalatedCalls] = useState(0);
  useEffect(() => {
    if (!hasPage('calls')) return;
    function load() {
      client.get('/admin/support-calls/escalated-count').then(({ data }) => setEscalatedCalls(data.count)).catch(() => {});
    }
    load();
    const interval = setInterval(load, 30 * 1000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.allowedPages, isAdmin]);

  const TABS = [
    ['overview', 'Overview'],
    ['orders', 'Orders'],
    ...(hasPage('accounts') ? [['accounts', 'Accounts']] : []),
    ['inventory', 'Inventory'],
    ...(hasPage('batchscan') ? [['batchscan', 'Scan']] : []),
    ...(hasPage('printlabel') ? [['printlabel', 'Print Label']] : []),
    ...(hasPage('rates') ? [['rates', 'Pricing']] : []),
    ...(isAdmin ? [['users', 'Users']] : []),
    ...(isAdmin ? [['merchants', 'Merchants']] : []),
    ...(isAdmin ? [['fees', 'Service Fees']] : []),
    ...(hasPage('customsclients') ? [['customsclients', 'Customs Client']] : []),
    ...(hasPage('subcontractors') ? [['subcontractors', 'Sub Contractor']] : []),
    ...(hasPage('storage') ? [['storage', 'Storage']] : []),
    ...(hasPage('orders') ? [['riders', 'Riders']] : []),
    ...(hasPage('customers') ? [['customers', 'Customers']] : []),
    ...(hasPage('whatsapp') ? [['whatsapp', 'WhatsApp']] : []),
    ...(hasPage('calls') ? [['calls', 'Calls']] : []),
    // Onboarding and Attendance both live inside Staff as sub-tabs now
    // (StaffPanel) rather than their own top-level nav entries. Staff
    // itself is always visible — Attendance's "My attendance" clock-in/out
    // is for every internal user regardless of 'staff'/'onboarding'
    // access, same as it was as a standalone tab; which of the other two
    // sub-tabs show up is still gated per-permission inside StaffPanel. A
    // viewer with neither only ever sees that attendance sub-tab, so the
    // nav label reflects that instead of implying they have real Staff
    // access (a past source of confusion — see task notes).
    ['staff', hasPage('staff') || hasPage('onboarding') ? 'Staff' : 'Clock in/out'],
  ];

  function selectTab(key) {
    setTab(key);
    setSearchParams({ tab: key }, { replace: true });
    setSidebarOpen(false);
  }

  return (
    <div className="app-shell">
      <div className="app-mobile-bar">
        <button className="app-hamburger" onClick={() => setSidebarOpen(true)} aria-label="Open menu">☰</button>
        <img className="logo-img" src={logoFooter} alt="Comonn" width="942" height="159" />
      </div>
      {sidebarOpen && <div className="app-sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
      <aside className={`app-sidebar ${sidebarOpen ? 'open' : ''}`}>
        <button className="app-sidebar-close" onClick={() => setSidebarOpen(false)} aria-label="Close menu">✕</button>
        <div className="brand"><img className="logo-img lg" src={logoFooter} alt="Comonn" width="942" height="159" /><span style={{ fontSize: 12, fontWeight: 700, color: '#93A0C4', textTransform: 'uppercase', letterSpacing: '.06em' }}>{SIDEBAR_ROLE_LABEL[user?.role] || 'Admin'}</span></div>
        {TABS.map(([key, label]) => (
          <button key={key} className={`app-navlink ${tab === key ? 'active' : ''}`} onClick={() => selectTab(key)}>
            {label}
            {key === 'whatsapp' && whatsappUnread > 0 && <span className="app-navlink-badge">{whatsappUnread}</span>}
            {key === 'calls' && escalatedCalls > 0 && <span className="app-navlink-badge">{escalatedCalls}</span>}
          </button>
        ))}
        <div style={{ marginTop: 20, paddingTop: 14, borderTop: '1px solid rgba(255,255,255,.1)' }}>
          <Link to="/" className="app-navlink">← Back to site</Link>
          <button className="app-navlink" onClick={logout}>Log out</button>
        </div>
      </aside>
      <main className="app-main">
        {tab === 'overview' && <Overview />}
        {tab === 'orders' && <OrdersPanel />}
        {tab === 'accounts' && hasPage('accounts') && <AccountsPanel />}
        {tab === 'inventory' && <InventoryPanel />}
        {tab === 'rates' && hasPage('rates') && <RatesPanel />}
        {tab === 'users' && isAdmin && <UsersPanel />}
        {tab === 'fees' && isAdmin && <ServiceFeesPanel />}
        <Suspense fallback={<LoadingLogo />}>
          {tab === 'batchscan' && hasPage('batchscan') && <BatchScanPanel />}
          {tab === 'printlabel' && hasPage('printlabel') && <PrintLabelPanel />}
          {tab === 'merchants' && isAdmin && <MerchantsPanel />}
          {tab === 'customsclients' && hasPage('customsclients') && <CustomsClientsPanel />}
          {tab === 'subcontractors' && hasPage('subcontractors') && <SubContractorsPanel />}
          {tab === 'storage' && hasPage('storage') && <StorageAdminPanel />}
          {tab === 'riders' && hasPage('orders') && <RidersPanel />}
          {tab === 'customers' && hasPage('customers') && <CustomersPanel />}
          {tab === 'whatsapp' && hasPage('whatsapp') && <WhatsappInboxPanel />}
          {tab === 'calls' && hasPage('calls') && <SupportCallsPanel />}
          {tab === 'staff' && <StaffPanel canViewDirectory={hasPage('staff')} canViewOnboarding={hasPage('onboarding')} isAdmin={isAdmin} />}
        </Suspense>
      </main>
    </div>
  );
}

function Overview() {
  const { user } = useAuth();
  const [subTab, setSubTab] = useState('summary');
  const [data, setData] = useState(null);
  const now = useState(() => new Date())[0];
  // Month-to-date by default (unlike Accounts, which defaults to the full
  // calendar month) — the stat cards are a "how's this month going so far"
  // snapshot, so defaulting toDate past today would silently include
  // future days that haven't happened yet. Still fully editable via the
  // date inputs below.
  const [fromDate, setFromDate] = useState(isoDate(monthStart(now)));
  const [toDate, setToDate] = useState(isoDate(now));
  const [kpis, setKpis] = useState(null);
  const [dayWiseRange, setDayWiseRange] = useState('currentWeek');
  const [expandedKpi, setExpandedKpi] = useState(null);
  // ADMIN always sees both breakdown tabs; a STAFF/ACCOUNTS viewer only
  // sees whichever of 'staff'/'region' they're individually granted via
  // allowedOverviewTabs (Users panel) — see requireOverviewTabAccess in
  // admin.controller.js, which enforces the same per-tab rule server-side.
  const isAdminViewer = user?.role === 'ADMIN';
  const allowedOverviewTabs = user?.allowedOverviewTabs || [];
  const canSeeStaffTab = isAdminViewer || allowedOverviewTabs.includes('staff');
  const canSeeRegionTab = isAdminViewer || allowedOverviewTabs.includes('region');
  // Admin-only, not grantable to STAFF/ACCOUNTS via allowedOverviewTabs
  // like the two tabs above — seeing who else is logged in right now is
  // an admin-level concern, not something to delegate per-user.
  const canSeeAvailabilityTab = isAdminViewer;
  const canSeeBreakdown = canSeeStaffTab || canSeeRegionTab || canSeeAvailabilityTab;

  useEffect(() => {
    function load(silent) {
      if (subTab !== 'summary') return;
      if (!silent) { setData(null); setKpis(null); }
      client.get('/admin/dashboard', { params: { from: fromDate, to: toDate } }).then(({ data }) => setData(data));
      client.get('/admin/dashboard/kpis', { params: { from: fromDate, to: toDate, dayWiseRange } }).then(({ data }) => setKpis(data));
    }
    load();
    const interval = setInterval(() => load(true), 30 * 1000);
    return () => clearInterval(interval);
  }, [fromDate, toDate, subTab, dayWiseRange]);

  return (
    <div>
      <h1 className="h-lg" style={{ marginBottom: 20 }}>Overview</h1>

      {canSeeBreakdown && (
        <div className="dash-tabs" style={{ marginBottom: 16 }}>
          <button className={`dash-tab ${subTab === 'summary' ? 'active' : ''}`} onClick={() => setSubTab('summary')}>Summary</button>
          {canSeeStaffTab && <button className={`dash-tab ${subTab === 'staff' ? 'active' : ''}`} onClick={() => setSubTab('staff')}>Staff overview</button>}
          {canSeeRegionTab && <button className={`dash-tab ${subTab === 'region' ? 'active' : ''}`} onClick={() => setSubTab('region')}>Hub overview</button>}
          {canSeeAvailabilityTab && <button className={`dash-tab ${subTab === 'availability' ? 'active' : ''}`} onClick={() => setSubTab('availability')}>Availability</button>}
        </div>
      )}

      {subTab !== 'availability' && (
        <div className="card date-toolbar" style={{ marginBottom: 16, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12.5, color: 'var(--slate)', fontWeight: 600 }}>Showing bookings from</span>
          <input className="input" type="date" value={fromDate} max={toDate} onChange={(e) => setFromDate(e.target.value > toDate ? toDate : e.target.value)} />
          <span style={{ fontSize: 12.5, color: 'var(--slate)' }}>to</span>
          <input className="input" type="date" value={toDate} min={fromDate} onChange={(e) => setToDate(e.target.value < fromDate ? fromDate : e.target.value)} />
        </div>
      )}

      {subTab === 'summary' && (
        !data ? <LoadingLogo /> : (
          <>
            <div className="stat-grid">
              <Stat label="Total orders" value={data.totals.totalOrders} />
              <Stat label="Delivered" value={data.totals.delivered} />
            </div>

            {!kpis ? <LoadingLogo /> : (
              <KpiTileGrid kpis={kpis} dayWiseRange={dayWiseRange} setDayWiseRange={setDayWiseRange} expandedKpi={expandedKpi} setExpandedKpi={setExpandedKpi} />
            )}
          </>
        )
      )}

      {subTab === 'staff' && canSeeStaffTab && <StaffOverviewTable fromDate={fromDate} toDate={toDate} />}
      {subTab === 'region' && canSeeRegionTab && <RegionOverviewTable fromDate={fromDate} toDate={toDate} />}
      {subTab === 'availability' && canSeeAvailabilityTab && <AvailabilityTable />}
    </div>
  );
}

function AddonFeesCard() {
  const [addons, setAddons] = useState(null);
  const [editingCode, setEditingCode] = useState(null);
  const [editPrice, setEditPrice] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    client.get('/admin/addon-pricing').then(({ data }) => setAddons(data.addons));
  }, []);

  function startEdit(addon) {
    setEditingCode(addon.code);
    setEditPrice(String(addon.unitPrice));
    setError('');
  }

  function toggleFree(e) {
    setEditPrice(e.target.checked ? '0' : '');
  }

  async function save(code) {
    const price = Number(editPrice);
    if (!Number.isFinite(price) || price < 0) { setError('Enter a valid price.'); return; }
    setSaving(true);
    try {
      const { data } = await client.post('/admin/addon-pricing', { code, unitPrice: price });
      setAddons((prev) => prev.map((a) => (a.code === code ? data.addon : a)));
      setEditingCode(null);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card" style={{ padding: 20 }}>
      <h3 style={{ fontSize: 15, marginBottom: 4 }}>Add-on fees</h3>
      <p style={{ fontSize: 12, color: 'var(--slate-light)', marginBottom: 14 }}>
        Flat add-on fees charged at checkout. Changes apply to new bookings only.
      </p>
      {!addons ? <LoadingLogo /> : (
        <div className="table-wrap">
          {/* Fixed layout + a colgroup shared with WarrantyTiersCard's own
              table below — without it, each table auto-sizes its first
              column off its own content ("Heavy-duty cardboard" vs
              "₹50,000"), so the two "Price" headers land at different x
              offsets when the cards are stacked. */}
          <table className="data-table" style={{ tableLayout: 'fixed', width: '100%', minWidth: 440 }}>
            <colgroup>
              <col style={{ width: '55%' }} />
              <col style={{ width: '30%' }} />
              <col style={{ width: '15%' }} />
            </colgroup>
            <thead><tr><th>Add-on</th><th>Price</th><th></th></tr></thead>
            <tbody>
              {addons.map((a) => (
                <tr key={a.code}>
                  <td>{a.label}</td>
                  <td>
                    {editingCode === a.code ? (
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span style={{ color: 'var(--slate-light)' }}>₹</span>
                        <input className="input" type="number" min="0" step="0.01" style={{ width: 100, padding: '6px 8px' }} value={editPrice} onChange={(e) => setEditPrice(e.target.value)} autoFocus />
                        <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12.5, color: 'var(--slate)', fontWeight: 600 }}>
                          <input type="checkbox" checked={Number(editPrice) === 0} onChange={toggleFree} />
                          Free
                        </label>
                        <button className="btn btn-primary btn-sm" disabled={saving} onClick={() => save(a.code)}>{saving ? 'Saving…' : 'Save'}</button>
                        <button className="btn btn-outline btn-sm" onClick={() => { setEditingCode(null); setError(''); }}>Cancel</button>
                      </div>
                    ) : (
                      <span style={{ fontWeight: 700, color: Number(a.unitPrice) === 0 ? 'var(--success)' : 'var(--ink)' }}>
                        {Number(a.unitPrice) === 0 ? 'Free' : `₹${Number(a.unitPrice).toFixed(2)}${a.perBox ? ' / box' : ' / order'}`}
                      </span>
                    )}
                  </td>
                  <td>
                    {editingCode !== a.code && (
                      <button className="btn btn-outline btn-sm" onClick={() => startEdit(a)}>Edit</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
    </div>
  );
}

// Same price-only-editable pattern as AddonFeesCard just above, keyed by
// `coverage` (the bracket's own identity) instead of a code — see
// WarrantyTier in schema.prisma.
function WarrantyTiersCard() {
  const [tiers, setTiers] = useState(null);
  const [editingCoverage, setEditingCoverage] = useState(null);
  const [editPrice, setEditPrice] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    client.get('/admin/warranty-tiers').then(({ data }) => setTiers(data.tiers));
  }, []);

  function startEdit(tier) {
    setEditingCoverage(tier.coverage);
    setEditPrice(String(tier.price));
    setError('');
  }

  function toggleFree(e) {
    setEditPrice(e.target.checked ? '0' : '');
  }

  async function save(coverage) {
    const price = Number(editPrice);
    if (!Number.isFinite(price) || price < 0) { setError('Enter a valid price.'); return; }
    setSaving(true);
    try {
      const { data } = await client.post('/admin/warranty-tiers', { coverage, price });
      setTiers((prev) => prev.map((t) => (t.coverage === coverage ? data.tier : t)));
      setEditingCoverage(null);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card" style={{ padding: 20 }}>
      <h3 style={{ fontSize: 15, marginBottom: 4 }}>Transit warranty tiers</h3>
      <p style={{ fontSize: 12, color: 'var(--slate-light)', marginBottom: 14 }}>
        What a customer pays at checkout for each coverage bracket. Coverage amounts themselves aren't editable here, only the price. Changes apply to new bookings only.
      </p>
      {!tiers ? <LoadingLogo /> : (
        <div className="table-wrap">
          {/* Same fixed layout + colgroup as AddonFeesCard's table above —
              keeps both cards' "Price" column aligned at the same x offset
              regardless of each table's own content width. */}
          <table className="data-table" style={{ tableLayout: 'fixed', width: '100%', minWidth: 440 }}>
            <colgroup>
              <col style={{ width: '55%' }} />
              <col style={{ width: '30%' }} />
              <col style={{ width: '15%' }} />
            </colgroup>
            <thead><tr><th>Coverage</th><th>Price</th><th></th></tr></thead>
            <tbody>
              {tiers.map((t) => (
                <tr key={t.coverage}>
                  <td>₹{t.coverage.toLocaleString('en-IN')}</td>
                  <td>
                    {editingCoverage === t.coverage ? (
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span style={{ color: 'var(--slate-light)' }}>₹</span>
                        <input className="input" type="number" min="0" step="0.01" style={{ width: 100, padding: '6px 8px' }} value={editPrice} onChange={(e) => setEditPrice(e.target.value)} autoFocus />
                        <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12.5, color: 'var(--slate)', fontWeight: 600 }}>
                          <input type="checkbox" checked={Number(editPrice) === 0} onChange={toggleFree} />
                          Free
                        </label>
                        <button className="btn btn-primary btn-sm" disabled={saving} onClick={() => save(t.coverage)}>{saving ? 'Saving…' : 'Save'}</button>
                        <button className="btn btn-outline btn-sm" onClick={() => { setEditingCoverage(null); setError(''); }}>Cancel</button>
                      </div>
                    ) : (
                      <span style={{ fontWeight: 700, color: Number(t.price) === 0 ? 'var(--success)' : 'var(--ink)' }}>
                        {Number(t.price) === 0 ? 'Free' : `₹${Number(t.price).toFixed(2)}`}
                      </span>
                    )}
                  </td>
                  <td>
                    {editingCoverage !== t.coverage && (
                      <button className="btn btn-outline btn-sm" onClick={() => startEdit(t)}>Edit</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
    </div>
  );
}

// Same price-only-editable pattern as AddonFeesCard/WarrantyTiersCard above,
// just editing each Hub's notifyPhone instead of a price — see hub.controller.js.
// Lets each hub's own allocated staff get a copy of the "new order placed"
// WhatsApp alert (orderNotifications.js), on top of the single global
// ADMIN_WHATSAPP_NUMBER alert that already fires for every order regardless.
function HubNotificationsCard() {
  const [hubs, setHubs] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editPhone, setEditPhone] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    client.get('/admin/hubs').then(({ data }) => setHubs(data.hubs));
  }, []);

  function startEdit(hub) {
    setEditingId(hub.id);
    setEditPhone(hub.notifyPhone || '');
    setError('');
  }

  async function save(id) {
    setSaving(true);
    try {
      const { data } = await client.patch(`/admin/hubs/${id}`, { notifyPhone: editPhone.trim() });
      setHubs((prev) => prev.map((h) => (h.id === id ? data.hub : h)));
      setEditingId(null);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card" style={{ padding: 20 }}>
      <h3 style={{ fontSize: 15, marginBottom: 4 }}>Hub notifications</h3>
      <p style={{ fontSize: 12, color: 'var(--slate-light)', marginBottom: 14 }}>
        WhatsApp number for each hub's own staff — gets a copy of the "new order placed" alert for orders picked up from that hub, in addition to the main admin number.
      </p>
      {!hubs ? <LoadingLogo /> : (
        <div className="table-wrap">
          <table className="data-table" style={{ tableLayout: 'fixed', width: '100%', minWidth: 440 }}>
            <colgroup>
              <col style={{ width: '40%' }} />
              <col style={{ width: '45%' }} />
              <col style={{ width: '15%' }} />
            </colgroup>
            <thead><tr><th>Hub</th><th>Notify number</th><th></th></tr></thead>
            <tbody>
              {hubs.map((h) => (
                <tr key={h.id}>
                  <td>{h.name}</td>
                  <td>
                    {editingId === h.id ? (
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <input
                          className="input"
                          type="tel"
                          placeholder="e.g. 919108038783"
                          style={{ width: 160, padding: '6px 8px' }}
                          value={editPhone}
                          onChange={(e) => setEditPhone(e.target.value)}
                          autoFocus
                        />
                        <button className="btn btn-primary btn-sm" disabled={saving} onClick={() => save(h.id)}>{saving ? 'Saving…' : 'Save'}</button>
                        <button className="btn btn-outline btn-sm" onClick={() => { setEditingId(null); setError(''); }}>Cancel</button>
                      </div>
                    ) : (
                      <span style={{ color: h.notifyPhone ? 'var(--ink)' : 'var(--slate-light)' }}>
                        {h.notifyPhone || 'Not set'}
                      </span>
                    )}
                  </td>
                  <td>
                    {editingId !== h.id && (
                      <button className="btn btn-outline btn-sm" onClick={() => startEdit(h)}>Edit</button>
                    )}
                  </td>
                </tr>
              ))}
              {hubs.length === 0 && (
                <tr><td colSpan={3} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '16px 0' }}>No hubs yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
    </div>
  );
}

function ServiceFeesPanel() {
  return (
    <div>
      <h1 className="h-lg" style={{ marginBottom: 16 }}>Service Fees</h1>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
        <AddonFeesCard />
        <WarrantyTiersCard />
        <HubNotificationsCard />
        <StateAvailabilityCard />
      </div>
    </div>
  );
}

// Gates whether a quote's origin state is actually serviceable yet —
// getInstantQuote (backend) still computes and returns real prices for an
// inactive state, but flags `originServiceable: false` so the Home/Book
// quote forms show those prices dimmed under a "Coming Soon" banner and
// block proceeding to book. No row at all for a state means active —
// toggling one off here is the only way to mark it not-yet-serviceable.
function StateAvailabilityCard() {
  const [states, setStates] = useState(null);
  const [error, setError] = useState('');

  function load() {
    client.get('/admin/serviceable-states').then(({ data }) => setStates(data.states));
  }
  useEffect(load, []);

  async function toggle(state, isActive) {
    setError('');
    try {
      await client.patch(`/admin/serviceable-states/${state}`, { isActive });
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to update.');
    }
  }

  return (
    <div className="card" style={{ padding: 20 }}>
      <h3 style={{ fontSize: 15, marginBottom: 4 }}>State availability</h3>
      <p style={{ fontSize: 12, color: 'var(--slate-light)', marginBottom: 14 }}>
        Mark a pickup (origin) state as not-yet-serviceable — quotes from there still show real prices, dimmed under a "Coming Soon" banner on the Home/Book pages, and can't proceed to booking.
      </p>
      {!states ? <LoadingLogo /> : (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>State</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {states.map((s) => (
                <tr key={s.state}>
                  <td>{s.name}</td>
                  <td>
                    <span className={`pill ${s.isActive ? 'pill-success' : 'pill-navy'}`}>{s.isActive ? 'Active' : 'Coming soon'}</span>
                  </td>
                  <td>
                    <button className="btn btn-outline btn-sm" onClick={() => toggle(s.state, !s.isActive)}>
                      {s.isActive ? 'Mark coming soon' : 'Mark active'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
    </div>
  );
}

function StaffOverviewTable({ fromDate, toDate }) {
  const [rows, setRows] = useState(null);

  useEffect(() => {
    function load(silent) {
      if (!silent) setRows(null);
      client.get('/admin/dashboard/staff', { params: { from: fromDate, to: toDate } }).then(({ data }) => setRows(data.rows));
    }
    load();
    const interval = setInterval(() => load(true), 30 * 1000);
    return () => clearInterval(interval);
  }, [fromDate, toDate]);

  if (!rows) return <LoadingLogo />;

  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead><tr><th>Staff</th><th>Hubs</th><th>Total orders</th><th>Pending payment</th><th>Paid</th><th>In transit</th><th>Delivered</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.staff.id}>
              <td>
                {r.staff.fullName}
                <div style={{ fontSize: 11, color: 'var(--slate-light)' }}>{r.staff.email}</div>
              </td>
              <td>
                {r.regions.length === 0 ? (
                  <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>None assigned</span>
                ) : (
                  r.regions.map((rg, i) => (
                    <span key={i} className="pill pill-cobalt" style={{ fontSize: 11, marginRight: 4, marginBottom: 4, display: 'inline-block' }}>
                      {rg.region ? `${rg.state} · ${rg.region}` : `${rg.state} (all)`}
                    </span>
                  ))
                )}
              </td>
              <td>{r.totals.totalOrders}</td>
              <td>{r.totals.pendingPayment}</td>
              <td>{r.totals.paid}</td>
              <td>{r.totals.inTransit}</td>
              <td>{r.totals.delivered}</td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '24px 0' }}>No staff accounts yet.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function RegionOverviewTable({ fromDate, toDate }) {
  const [rows, setRows] = useState(null);

  useEffect(() => {
    function load(silent) {
      if (!silent) setRows(null);
      client.get('/admin/dashboard/regions', { params: { from: fromDate, to: toDate } }).then(({ data }) => setRows(data.rows));
    }
    load();
    const interval = setInterval(() => load(true), 30 * 1000);
    return () => clearInterval(interval);
  }, [fromDate, toDate]);

  if (!rows) return <LoadingLogo />;

  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead><tr><th>Hub</th><th>Total orders</th><th>Pending payment</th><th>Paid</th><th>In transit</th><th>Delivered</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>{r.region.region ? `${r.region.state} · ${r.region.region}` : `${r.region.state} (all)`}</td>
              <td>{r.totals.totalOrders}</td>
              <td>{r.totals.pendingPayment}</td>
              <td>{r.totals.paid}</td>
              <td>{r.totals.inTransit}</td>
              <td>{r.totals.delivered}</td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '24px 0' }}>No hubs configured yet.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// "2 minutes ago" / "Yesterday at 4:05 PM" style — only used for the
// staff-availability last-seen column, short enough not to need a
// dedicated util module elsewhere yet.
function timeAgo(iso) {
  const d = new Date(iso);
  const diffMs = Date.now() - d.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min${mins === 1 ? '' : 's'} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return `Yesterday at ${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`;
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

// ADMIN-only — see /admin/staff-availability. "Available" = made an
// authenticated request within the last few minutes (lastSeenAt, touched
// on every request — see middleware/auth.js), not a real presence socket,
// so this is "actively using the site right now", not "clocked in".
function AvailabilityTable() {
  const [data, setData] = useState(null);

  useEffect(() => {
    function load(silent) {
      if (!silent) setData(null);
      client.get('/admin/staff-availability').then(({ data }) => setData(data));
    }
    load();
    const interval = setInterval(() => load(true), 30 * 1000);
    return () => clearInterval(interval);
  }, []);

  if (!data) return <LoadingLogo />;

  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Last seen</th></tr></thead>
        <tbody>
          {data.available.map((u) => (
            <tr key={u.id}>
              <td>
                {u.fullName}
                <div style={{ fontSize: 11, color: 'var(--slate-light)' }}>{u.email}</div>
              </td>
              <td>{u.role === 'STAFF' ? 'Staff' : 'Accounts'}</td>
              <td>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: 'var(--success)', display: 'inline-block' }} />
                  Available
                </span>
              </td>
              <td style={{ color: 'var(--slate-light)' }}>Active now</td>
            </tr>
          ))}
          {data.unavailable.map((u) => (
            <tr key={u.id}>
              <td>
                {u.fullName}
                <div style={{ fontSize: 11, color: 'var(--slate-light)' }}>{u.email}</div>
              </td>
              <td>{u.role === 'STAFF' ? 'Staff' : 'Accounts'}</td>
              <td>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--slate-light)' }}>
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: 'var(--line-2)', display: 'inline-block' }} />
                  Offline
                </span>
              </td>
              <td style={{ color: 'var(--slate-light)' }}>{u.lastSeenAt ? timeAgo(u.lastSeenAt) : 'Never'}</td>
            </tr>
          ))}
          {data.available.length === 0 && data.unavailable.length === 0 && (
            <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '24px 0' }}>No staff or accounts users yet.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="stat-card">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
    </div>
  );
}

function DayOfWeekKpiBody({ rows }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {rows.map((r) => (
        <div key={r.day} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ width: 90, fontSize: 12.5, color: 'var(--slate)', flex: 'none' }}>{r.day}</div>
          <div style={{ flex: 1, background: 'var(--paper)', borderRadius: 6, overflow: 'hidden', height: 18 }}>
            <div style={{ width: `${(r.count / max) * 100}%`, background: 'var(--cobalt)', height: '100%', borderRadius: 6, minWidth: r.count > 0 ? 4 : 0 }} />
          </div>
          <div style={{ width: 28, fontSize: 12.5, fontWeight: 700, textAlign: 'right', flex: 'none' }}>{r.count}</div>
        </div>
      ))}
    </div>
  );
}

function AirportWeightKpiBody({ rows }) {
  return (
    <div>
      <p style={{ fontSize: 12, color: 'var(--slate-light)', marginBottom: 14 }}>
        Chargeable weight of orders not yet in a manifest, by destination airport (airports under 1kg hidden). Green = 500kg+, good to manifest.
      </p>
      {rows.length === 0 ? (
        <p style={{ fontSize: 12.5, color: 'var(--slate-light)' }}>No unmanifested weight at any airport right now.</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Airport</th><th>Country</th><th>Orders</th><th>Weight</th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.airportCode} style={a.readyForManifest ? { background: 'var(--success-bg)' } : undefined}>
                  <td>{a.name} <span className="mono" style={{ color: 'var(--slate-light)', fontSize: 11 }}>({a.airportCode})</span></td>
                  <td>{a.countryCode}</td>
                  <td>{a.orderCount}</td>
                  <td style={a.readyForManifest ? { color: 'var(--success)', fontWeight: 700 } : undefined}>{a.totalWeightKg} kg</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ActivityKpiBody({ description, emptyLabel, rows, footer }) {
  return (
    <div>
      {description && <p style={{ fontSize: 12, color: 'var(--slate-light)', marginBottom: 14 }}>{description}</p>}
      {rows.length === 0 ? (
        <p style={{ fontSize: 12.5, color: 'var(--slate-light)' }}>{emptyLabel}</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Name</th><th>Today</th><th>Last 7 days</th><th>Current month</th></tr></thead>
            <tbody>
              {/* Green row = has at least one today, same "ready" highlight convention AirportWeightKpiBody uses. */}
              {rows.map((r) => (
                <tr key={r.id} style={r.today > 0 ? { background: 'var(--success-bg)' } : undefined}>
                  <td>
                    {r.name}
                    <div style={{ fontSize: 11, color: 'var(--slate-light)' }}>{r.sub}</div>
                  </td>
                  <td style={r.today > 0 ? { color: 'var(--success)', fontWeight: 700 } : undefined}>{r.today}</td>
                  <td>{r.last7Days}</td>
                  <td>{r.currentMonth}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {footer}
    </div>
  );
}

function RegionBreakdownKpi({ rows }) {
  return (
    <div>
      {rows.length === 0 ? (
        <p style={{ fontSize: 12.5, color: 'var(--slate-light)' }}>No hubs configured yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Hub</th><th>Orders today</th><th>Total orders</th><th>Pending payment</th><th>Paid</th><th>In transit</th><th>Delivered</th></tr></thead>
            <tbody>
              {/* Green row = has at least one order today, same "ready" highlight convention AirportWeightKpiBody uses. */}
              {rows.map((r, i) => (
                <tr key={i} style={r.ordersToday > 0 ? { background: 'var(--success-bg)' } : undefined}>
                  <td>{r.region.region ? `${r.region.state} · ${r.region.region}` : `${r.region.state} (all)`}</td>
                  <td style={r.ordersToday > 0 ? { color: 'var(--success)', fontWeight: 700 } : undefined}>{r.ordersToday}</td>
                  <td>{r.totals.totalOrders}</td>
                  <td>{r.totals.pendingPayment}</td>
                  <td>{r.totals.paid}</td>
                  <td>{r.totals.inTransit}</td>
                  <td>{r.totals.delivered}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const DAY_WISE_RANGE_OPTIONS = [['currentWeek', 'Current week'], ['week', 'Last week'], ['4weeks', 'Last 4 weeks'], ['3months', 'Last 3 months']];

function KpiTile({ title, headline, subLabel, onClick }) {
  return (
    <button type="button" className="kpi-tile" onClick={onClick}>
      <div className="headline">{headline}</div>
      <div className="title">{title}</div>
      {subLabel && <div className="sub">{subLabel}</div>}
    </button>
  );
}

// Six compact tiles (icon + one headline number each) in a grid that fits
// a screen without scrolling, regardless of how many staff/riders/accounts
// rows exist behind each one — the full chart/table only renders once a
// tile is clicked, in a modal, rather than always inline (which is what
// made the previous one-column stacked layout require scrolling to see
// everything).
function KpiTileGrid({ kpis, dayWiseRange, setDayWiseRange, expandedKpi, setExpandedKpi }) {
  const dayWiseTotal = kpis.dayOfWeek.reduce((sum, d) => sum + d.count, 0);
  const airportsReady = kpis.airports.filter((a) => a.readyForManifest).length;
  const regionsWithOrdersToday = kpis.regions ? kpis.regions.filter((r) => r.ordersToday > 0).length : 0;

  // Each of these three is null, not just empty, when this account hasn't
  // been individually granted that Summary tile (see allowedOverviewTabs/
  // OVERVIEW_TAB_KEYS) — every other staff/rider/accounts person's name
  // and activity would otherwise be visible to anyone who can reach
  // Overview at all, which is why these are gated like the deeper Staff/
  // Region overview tabs rather than always-on like dayOfWeek/airports.
  const tiles = [
    { key: 'dayOfWeek', icon: '📅', title: 'Orders by day of week', headline: dayWiseTotal, subLabel: DAY_WISE_RANGE_OPTIONS.find(([k]) => k === dayWiseRange)?.[1], accentBg: '#EAF0FF', accent: 'var(--cobalt)' },
    { key: 'airports', icon: '✈️', title: 'Airport weight', headline: `${airportsReady}/${kpis.airports.length}`, subLabel: 'ready to manifest', accentBg: '#FFEDE7', accent: 'var(--coral)' },
    ...(kpis.staffActivity ? [{ key: 'staff', icon: '🧑‍💼', title: 'Staff', headline: `${kpis.staffActivity.filter((r) => r.today > 0).length}/${kpis.staffActivity.length}`, subLabel: 'have orders today', accentBg: 'var(--success-bg)', accent: 'var(--success)' }] : []),
    ...(kpis.riderActivity ? [{ key: 'riders', icon: '🏍️', title: 'Riders', headline: `${kpis.riderActivity.filter((r) => r.today > 0).length}/${kpis.riderActivity.length}`, subLabel: 'have orders today', accentBg: 'var(--warn-bg)', accent: 'var(--warn)' }] : []),
    ...(kpis.accountsActivity ? [{ key: 'accounts', icon: '💰', title: 'Accounts', headline: kpis.accountsActivity.rows.reduce((sum, r) => sum + r.today, 0), subLabel: `reconciled today · ${kpis.accountsActivity.overdueInvoices.payable + kpis.accountsActivity.overdueInvoices.receivable} overdue`, accentBg: 'var(--danger-bg)', accent: 'var(--danger)' }] : []),
    ...(kpis.regions ? [{ key: 'regions', icon: '🗺️', title: 'Hubs', headline: `${regionsWithOrdersToday}/${kpis.regions.length}`, subLabel: 'have orders today', accentBg: '#ECEEF6', accent: 'var(--navy)' }] : []),
  ];

  const titleByKey = Object.fromEntries(tiles.map((t) => [t.key, t.title]));

  return (
    <>
      <div className="kpi-tile-grid">
        {tiles.map((t) => (
          <KpiTile key={t.key} title={t.title} headline={t.headline} subLabel={t.subLabel} onClick={() => setExpandedKpi(t.key)} />
        ))}
      </div>

      {expandedKpi && (
        <div className="modal-overlay open" onClick={() => setExpandedKpi(null)}>
          <div className="modal-box" style={{ maxWidth: 720, maxHeight: '86vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
              <h3>{titleByKey[expandedKpi]}</h3>
              <button onClick={() => setExpandedKpi(null)} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
            </div>

            {expandedKpi === 'dayOfWeek' && (
              <>
                <div className="field" style={{ maxWidth: 220, marginBottom: 16 }}>
                  <label>Range</label>
                  <select className="input" value={dayWiseRange} onChange={(e) => setDayWiseRange(e.target.value)}>
                    {DAY_WISE_RANGE_OPTIONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                  </select>
                </div>
                <DayOfWeekKpiBody rows={kpis.dayOfWeek} />
              </>
            )}
            {expandedKpi === 'airports' && <AirportWeightKpiBody rows={kpis.airports} />}
            {expandedKpi === 'staff' && kpis.staffActivity && (
              <ActivityKpiBody
                emptyLabel="No staff accounts yet."
                rows={kpis.staffActivity.map((r) => ({ id: r.staff.id, name: r.staff.fullName, sub: r.staff.email, today: r.today, last7Days: r.last7Days, currentMonth: r.currentMonth }))}
              />
            )}
            {expandedKpi === 'riders' && kpis.riderActivity && (
              <ActivityKpiBody
                emptyLabel="No rider accounts yet."
                description="Orders picked up"
                rows={kpis.riderActivity.map((r) => ({ id: r.rider.id, name: r.rider.fullName, sub: r.rider.email, today: r.today, last7Days: r.last7Days, currentMonth: r.currentMonth }))}
              />
            )}
            {expandedKpi === 'accounts' && kpis.accountsActivity && (
              <ActivityKpiBody
                emptyLabel="No accounts role yet."
                description="Payments reconciled (marked paid + balance top-ups)"
                rows={kpis.accountsActivity.rows.map((r) => ({ id: r.accountsUser.id, name: r.accountsUser.fullName, sub: r.accountsUser.email, today: r.today, last7Days: r.last7Days, currentMonth: r.currentMonth }))}
                footer={
                  <p style={{ fontSize: 12.5, color: 'var(--slate)', marginTop: 10 }}>
                    Overdue party invoices right now: <b>{kpis.accountsActivity.overdueInvoices.payable}</b> payable, <b>{kpis.accountsActivity.overdueInvoices.receivable}</b> receivable
                  </p>
                }
              />
            )}
            {expandedKpi === 'regions' && kpis.regions && <RegionBreakdownKpi rows={kpis.regions} />}
          </div>
        </div>
      )}
    </>
  );
}

const ORDER_STATUSES = ['UNFINISHED', 'PENDING_PAYMENT', 'PICKUP_CONFIRMED', 'PAID', 'LABEL_GENERATED', 'PICKED_UP', 'ORIGIN_CUSTOMS_CLEARED', 'IN_TRANSIT', 'CLEARED_DESTINATION_CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'];

const STATUS_PILL = {
  UNFINISHED: 'pill-warn',
  PENDING_PAYMENT: 'pill-warn',
  PICKUP_CONFIRMED: 'pill-cobalt',
  PAID: 'pill-cobalt',
  LABEL_GENERATED: 'pill-cobalt',
  PICKED_UP: 'pill-cobalt',
  ORIGIN_CUSTOMS_CLEARED: 'pill-cobalt',
  IN_TRANSIT: 'pill-cobalt',
  CLEARED_DESTINATION_CUSTOMS: 'pill-cobalt',
  OUT_FOR_DELIVERY: 'pill-cobalt',
  DELIVERED: 'pill-success',
  CANCELLED: 'pill-danger',
};

// Payment.status (set by the Razorpay webhook / manual-paid flow) — shown
// in Accounts → Bookings' "Payment reference" column so a glance tells you
// whether the money actually landed, failed, or was refunded, not just
// that a reference ID exists.
const PAYMENT_STATUS_PILL = {
  SUCCEEDED: 'pill-success',
  FAILED: 'pill-danger',
  REFUNDED: 'pill-warn',
  PROCESSING: 'pill-cobalt',
  CASH_PENDING: 'pill-cobalt',
  REQUIRES_PAYMENT: 'pill-danger',
};
const PAYMENT_STATUS_LABEL = {
  SUCCEEDED: 'Success',
  FAILED: 'Failed',
  REFUNDED: 'Refunded',
  PROCESSING: 'Processing',
  CASH_PENDING: 'Cash pending',
  REQUIRES_PAYMENT: 'Awaiting payment',
};

// Third element is the status filter; fourth is the filter mode when there's
// no status list — 'hasUser' scopes to orders tied to a registered account,
// 'all' shows every booking regardless of account/status.
// UNFINISHED = a quote+details started but payment never even reached
// (leads for follow-up). PENDING_PAYMENT is now narrower — a pickup-booking
// order staff have already priced and pushed to real payment — tracked
// alongside the rest of the pickup pipeline rather than Unconfirmed.
// CANCELLED lives here too, same reasoning — once cancelled, an order isn't
// part of any live pipeline anymore, so it only ever shows up here, never
// mixed into Bookings/Pickup/Delivery/Manifest.

// Sentinel for the "send to rider" dropdown's "Custom" option — never
// collides with a real driver id (those are UUIDs).
const CUSTOM_DRIVER_VALUE = '__custom__';
const ORDER_TABS = [
  ['bookings', 'Bookings', null, 'all'],
  ['pickup', 'Pickup orders', ['PENDING_PAYMENT', 'PICKUP_CONFIRMED', 'PAID', 'LABEL_GENERATED', 'PICKED_UP']],
  ['delivery', 'Delivery orders', ['ORIGIN_CUSTOMS_CLEARED', 'IN_TRANSIT', 'CLEARED_DESTINATION_CUSTOMS', 'OUT_FOR_DELIVERY']],
  ['unconfirmed', 'Unconfirmed orders', ['UNFINISHED', 'CANCELLED']],
  ['manifest', 'Manifest'],
  ['loadsheet', 'Loadsheet'],
];

// How many pickup orders to fetch in one request — effectively "all of
// them" for this tab, so the due-date bucket counts/filter (below) are
// accurate across every matching order, not just one server-paginated page.
const PICKUP_FETCH_ALL_SIZE = 2000;

// Reshapes a fetched order back into the same quoteInput/selectedQuote shape
// the booking flow (Quote/Details/Payment) already knows how to hydrate from,
// so "Edit order" can reuse that flow instead of a separate edit UI.
function toQuoteInput(order, destinationCountryName) {
  // Pickup postcode/suburb/state feed the Quote page's origin-zone pricing
  // and autocomplete — without these, editing an order silently reverts to
  // wildcard pricing and shows a blank pincode field.
  const origin = {
    originPostcode: order.senderAddress?.postcode || undefined,
    originSuburb: order.senderAddress?.city || undefined,
    originState: order.senderAddress?.state || undefined,
  };
  // Same for the destination postcode — without it, the Destination field
  // on the Book page shows blank (and the postcode-zone pricing resolves
  // as if nothing was entered) when editing an existing order.
  const destination = {
    destinationPostcode: order.receiverAddress?.postcode || undefined,
    destinationSuburb: order.receiverAddress?.city || undefined,
    destinationState: order.receiverAddress?.state || undefined,
  };
  if (order.pricingPending) {
    return {
      destinationCountryCode: order.receiverAddress.countryCode,
      destinationCountryName: destinationCountryName || order.receiverAddress.countryCode,
      items: order.items.map((it) => ({ itemType: it.itemType, quantity: it.quantity })),
      pricingPending: true,
      ...origin,
      ...destination,
    };
  }
  return {
    destinationCountryCode: order.receiverAddress.countryCode,
    items: order.items.map((it) => ({
      itemType: it.itemType,
      actualWeightKg: Number(it.actualWeightKg),
      weightUnconfirmed: it.weightUnconfirmed,
      lengthCm: Number(it.lengthCm),
      widthCm: Number(it.widthCm),
      heightCm: Number(it.heightCm),
      quantity: it.quantity,
    })),
    ...origin,
    ...destination,
  };
}

function toSelectedQuote(order) {
  if (order.pricingPending) return null;
  const chargeableWeightKg = Number(order.chargeableWeightKg);
  const transitDaysMin = order.service.transitDaysMin;
  const transitDaysMax = order.service.transitDaysMax;
  return {
    service: {
      code: order.service.code,
      name: order.service.name,
      transitDays: `${transitDaysMin}-${transitDaysMax}`,
      transitDaysMin,
      transitDaysMax,
    },
    zone: { code: order.zoneCode, name: order.zoneCode },
    pricing: {
      unitPrice: chargeableWeightKg > 0 ? Math.round((Number(order.baseFreight) / chargeableWeightKg) * 100) / 100 : 0,
      grandTotal: Number(order.grandTotal),
      currency: order.currency,
    },
    weight: { chargeableWeightKg },
  };
}

// pickupDate is a display string like "Wednesday, 23 July" (no year) set at
// booking time — mirrors driverAutoUnassign.js's parser: reconstruct a real
// Date against the current year, rolling forward a year if that guess would
// place it implausibly far in the past (a booking made in late December for
// an early-January pickup).
function IndiaFlagChip() {
  return (
    <svg viewBox="0 0 60 40">
      <rect width="60" height="40" fill="#FF9933" />
      <rect y="13.3" width="60" height="13.3" fill="#fff" />
      <rect y="26.6" width="60" height="13.4" fill="#138808" />
      <circle cx="30" cy="20" r="3.2" fill="none" stroke="#000080" strokeWidth="0.6" />
    </svg>
  );
}

// Mirrors backend/src/constants/pages.js's ORDER_TAB_KEYS — kept in sync
// manually, same reason as PAGE_KEYS/PAGE_LABELS above.
const ORDER_TAB_PERM_LABELS = {
  bookings: 'Bookings',
  pickup: 'Pickup orders',
  delivery: 'Delivery orders',
  unconfirmed: 'Unconfirmed orders',
  manifest: 'Manifest',
  loadsheet: 'Loadsheet',
};
const ORDER_TAB_PERM_KEYS = Object.keys(ORDER_TAB_PERM_LABELS);

// Mirrors backend/src/constants/pages.js's ACCOUNTS_TAB_KEYS/LABELS. Does
// NOT include the Accounts page's "Assets" tab — that stays gated by the
// separate `assets` entry in allowedPages (hasAssetsAccess, below).
const ACCOUNTS_TAB_PERM_LABELS = {
  overview: 'Overview',
  bookings: 'Bookings',
  receivable: 'Receivable',
  payable: 'Payable',
  salary: 'Salary',
};
const ACCOUNTS_TAB_PERM_KEYS = Object.keys(ACCOUNTS_TAB_PERM_LABELS);

// Mirrors backend/src/constants/pages.js's OVERVIEW_TAB_KEYS/LABELS.
const OVERVIEW_TAB_PERM_LABELS = {
  staff: 'Staff overview',
  region: 'Hub overview',
  staffActivity: 'Summary: Staff activity tile',
  riderActivity: 'Summary: Rider activity tile',
  accountsActivity: 'Summary: Accounts activity tile',
};
const OVERVIEW_TAB_PERM_KEYS = Object.keys(OVERVIEW_TAB_PERM_LABELS);

// Mirrors backend/src/constants/pages.js's PRINTLABEL_TAB_KEYS/LABELS.
const PRINTLABEL_TAB_PERM_LABELS = {
  scan: 'Scan & Print',
  manual: 'Manual Label',
};
const PRINTLABEL_TAB_PERM_KEYS = Object.keys(PRINTLABEL_TAB_PERM_LABELS);

// Mirrors backend/src/constants/pages.js's BATCHSCAN_TAB_KEYS/LABELS.
const BATCHSCAN_TAB_PERM_LABELS = {
  scan: 'Scan',
  batches: 'Saved batches',
  locations: 'Barcode locations',
};
const BATCHSCAN_TAB_PERM_KEYS = Object.keys(BATCHSCAN_TAB_PERM_LABELS);

function OrdersPanel() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  // Empty allowedOrderTabs = no restriction (every tab visible) — see the
  // schema comment on User.allowedOrderTabs for why the default is "open"
  // rather than "blank slate" like allowedPages.
  const allowedOrderTabs = user?.allowedOrderTabs || [];
  const visibleOrderTabs = ORDER_TABS.filter(
    ([key]) => isAdmin || allowedOrderTabs.length === 0 || allowedOrderTabs.includes(key)
  );
  const [tab, setTabState] = useState(visibleOrderTabs[0]?.[0] || 'pickup');
  // If the signed-in account's tab access narrows (or the saved tab simply
  // isn't visible to them) after this component already picked a default,
  // fall back to the first tab they can actually see instead of rendering
  // a blank panel for a tab they have no access to.
  useEffect(() => {
    if (!visibleOrderTabs.some(([key]) => key === tab) && visibleOrderTabs[0]) {
      setTabState(visibleOrderTabs[0][0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowedOrderTabs.join(','), isAdmin]);
  function setTab(key) { setTabState(key); }
  // Unconfirmed tab only: "Orders" (the usual table) vs. "Leads" (the
  // marketing-outreach contact list — see LeadsPanel.jsx), as its own
  // nested tab bar rather than a top-level ORDER_TABS entry, since it's a
  // view ON unconfirmed orders' data, not a separate order queue.
  const [unconfirmedSubTab, setUnconfirmedSubTab] = useState('orders');
  // Pickup tab only: origin (sender) state/region.
  const [pickupStates, setPickupStates] = useState([]);
  const [pickupRegionsByState, setPickupRegionsByState] = useState({});
  const [pickupOrderCountByState, setPickupOrderCountByState] = useState({});
  const [pickupOrderCountByRegion, setPickupOrderCountByRegion] = useState({});
  // Collapsed (the default) shows only states/hubs that actually have a
  // pickup order right now, each labelled with its count — the full India
  // postcode coverage means most of the ~30+ states/hundreds of hubs here
  // have none. Expanded drops that filter and shows everything, unlabelled,
  // same as before this feature existed.
  const [pickupOriginsExpanded, setPickupOriginsExpanded] = useState(false);
  const [originState, setOriginState] = useState('');
  const [originRegion, setOriginRegion] = useState('');
  // Delivery tab only: destination country/airport chips, same two-tier
  // pattern as the Manifest tab's country+airport pickers — country is
  // single-select ('' = all countries), airports within it are multi-select
  // (all pre-selected on pick = no extra narrowing, matching Manifest's UX).
  const [deliveryAirports, setDeliveryAirports] = useState([]);
  const [deliveryCountryNames, setDeliveryCountryNames] = useState([]);
  const [deliveryCountry, setDeliveryCountry] = useState('');
  const [deliverySelectedAirportCodes, setDeliverySelectedAirportCodes] = useState([]);
  const [orders, setOrders] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [q, setQ] = useState('');
  const debouncedQ = useDebouncedValue(q);
  const [loading, setLoading] = useState(true);
  const [detailOrder, setDetailOrder] = useState(null);
  const [commentOrder, setCommentOrder] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [assignDriverId, setAssignDriverId] = useState('');
  const [customDriverName, setCustomDriverName] = useState('');
  const [assigning, setAssigning] = useState(false);
  // Pickup tab only: clicking a due-date bucket chip (Overdue/Today/Future)
  // narrows the table to just that bucket; clicking the same one again
  // clears it back to showing everything.
  const [dueBucket, setDueBucket] = useState('');
  const seqRef = useRef(0);

  function toggleDueBucket(bucket) {
    setDueBucket((prev) => (prev === bucket ? '' : bucket));
    setPage(1);
  }
  const navigate = useNavigate();
  const { setBooking } = useBooking();

  useEffect(() => {
    if (tab === 'pickup' && drivers.length === 0) {
      client.get('/admin/drivers').then(({ data }) => setDrivers(data.drivers)).catch(() => {});
    }
    if (tab === 'pickup' && pickupStates.length === 0) {
      client.get('/admin/pickup-origins').then(({ data }) => {
        setPickupStates(data.states);
        setPickupRegionsByState(data.regionsByState);
        setPickupOrderCountByState(data.orderCountByState || {});
        setPickupOrderCountByRegion(data.orderCountByRegion || {});
      }).catch(() => {});
    }
    if (tab === 'delivery') {
      Promise.all([
        client.get('/orders/delivery-airports'),
        deliveryCountryNames.length === 0 ? client.get('/quote/countries') : Promise.resolve(null),
      ]).then(([airportsRes, countriesRes]) => {
        setDeliveryAirports(airportsRes.data.airports);
        if (countriesRes) setDeliveryCountryNames(countriesRes.data.countries);
      }).catch(() => {});
    }
    setSelectedIds([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const deliveryCountryCodes = [...new Set(deliveryAirports.map((a) => a.countryCode))].sort();
  const deliveryAirportsForCountry = deliveryAirports.filter((a) => a.countryCode === deliveryCountry);

  // No "All Countries" option — always resolves to one destination country
  // at a time, same as the Manifest tab's country picker, defaulting to the
  // first one with orders once the data loads.
  useEffect(() => {
    if (!deliveryCountry && deliveryCountryCodes.length > 0) pickDeliveryCountry(deliveryCountryCodes[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deliveryAirports]);

  function pickDeliveryCountry(code) {
    setDeliveryCountry(code);
    setDeliverySelectedAirportCodes(code ? deliveryAirports.filter((a) => a.countryCode === code).map((a) => a.airportCode) : []);
    setPage(1);
  }

  function toggleDeliveryAirport(code) {
    setDeliverySelectedAirportCodes((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
    setPage(1);
  }

  // Picking a different state clears any region filter from the previous
  // state's list — a region name is only meaningful within its own state.
  function selectOriginState(state) {
    setOriginState(state);
    setOriginRegion('');
    setPage(1);
  }

  function load(silent) {
    if (tab === 'manifest' || tab === 'loadsheet') { setLoading(false); return; }
    if (tab === 'unconfirmed' && unconfirmedSubTab === 'leads') { setLoading(false); return; }
    if (!silent) setLoading(true);
    const seq = ++seqRef.current;
    const tabDef = ORDER_TABS.find(([key]) => key === tab);
    const params = {
      q: q || undefined,
      // Pickup tab always fetches every order matching the current
      // state/region/search filters in one request (not just one page) —
      // the due-date bucket chips below (Overdue/Today/Future) and
      // click-to-filter need the true full set to be accurate, not just
      // whatever happens to be on the currently loaded page. `page`/
      // `pageSize` state still exists for this tab, but only to slice the
      // already-fetched full set for display (see displayOrders below).
      page: tab === 'pickup' ? 1 : page,
      pageSize: tab === 'pickup' ? PICKUP_FETCH_ALL_SIZE : pageSize,
      // 'unconfirmed' tells the backend to skip STAFF zone/region
      // restriction for this tab specifically (see buildOrdersWhere) —
      // every unconfirmed order should show for every staff member,
      // regardless of destination zone or pickup-region assignment.
      scope: tab === 'pickup' ? 'pickup' : tab === 'unconfirmed' ? 'unconfirmed' : undefined,
      originState: tab === 'pickup' ? originState || undefined : undefined,
      originRegion: tab === 'pickup' ? originRegion || undefined : undefined,
      destinationCountryCode: tab === 'delivery' ? deliveryCountry || undefined : undefined,
      airportCode: tab === 'delivery' && deliveryCountry && deliverySelectedAirportCodes.length > 0 ? deliverySelectedAirportCodes.join(',') : undefined,
    };
    if (tabDef[2]) params.status = tabDef[2].join(',');
    else if (tabDef[3] === 'hasUser') params.hasUser = 'true';
    else if (tabDef[3] === 'all') params.notStatus = 'UNFINISHED,CANCELLED';
    // 'all' mode (Bookings tab): every booking except UNFINISHED (leads that
    // never even reached payment) and CANCELLED — those only ever show
    // under Unconfirmed.

    client.get('/orders', { params }).then(({ data }) => {
      if (seq !== seqRef.current) return; // a newer request superseded this one
      setOrders(data.orders);
      setTotal(data.total);
      setLoading(false);
    }).catch(() => { if (seq === seqRef.current) setLoading(false); });
  }
  // A new search term starting mid-list should jump back to page 1, same
  // as pressing Enter already does (see search() below) — otherwise a
  // search typed while on page 3 could land on an empty page if the new
  // result set is shorter.
  useEffect(() => { setPage(1); }, [debouncedQ]);

  useEffect(() => {
    load();
    const interval = setInterval(() => load(true), 30 * 1000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, unconfirmedSubTab, page, pageSize, originState, originRegion, deliveryCountry, deliverySelectedAirportCodes.join(','), debouncedQ]);

  const [exporting, setExporting] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef(null);
  useClickOutside(exportMenuRef, () => setExportMenuOpen(false));

  // Same filter params load() sends, minus page/pageSize — the export
  // always covers every order matching the current tab/search/filter
  // combination, not just whatever page happens to be on screen.
  async function runExport(format) {
    setExportMenuOpen(false);
    const tabDef = ORDER_TABS.find(([key]) => key === tab);
    const params = {
      format,
      q: q || undefined,
      scope: tab === 'pickup' ? 'pickup' : tab === 'unconfirmed' ? 'unconfirmed' : undefined,
      originState: tab === 'pickup' ? originState || undefined : undefined,
      originRegion: tab === 'pickup' ? originRegion || undefined : undefined,
      destinationCountryCode: tab === 'delivery' ? deliveryCountry || undefined : undefined,
      airportCode: tab === 'delivery' && deliveryCountry && deliverySelectedAirportCodes.length > 0 ? deliverySelectedAirportCodes.join(',') : undefined,
    };
    if (tabDef[2]) params.status = tabDef[2].join(',');
    else if (tabDef[3] === 'all') params.notStatus = 'UNFINISHED,CANCELLED';

    setExporting(true);
    try {
      const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined)).toString();
      const ext = format === 'pdf' ? 'pdf' : 'xlsx';
      await downloadBlob(`/orders/export?${qs}`, `orders-${tab}-${new Date().toISOString().slice(0, 10)}.${ext}`);
    } finally {
      setExporting(false);
    }
  }

  function changePageSize(size) {
    setPageSize(size);
    setPage(1);
  }

  function search(e) {
    e.preventDefault();
    setPage(1);
    load();
  }

  async function updateStatus(id, status) {
    const { data } = await client.patch(`/orders/${id}/status`, { status });
    setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, status: data.order.status } : o)));
  }

  async function openDetail(id) {
    const { data } = await client.get(`/orders/${id}`);
    setDetailOrder(data.order);
  }

  async function cancelBooking(id) {
    if (!confirm('Delete (cancel) this booking? This cannot be undone from here.')) return;
    const { data } = await client.post(`/orders/${id}/cancel`);
    setOrders((prev) => prev.map((o) => (o.id === id ? data.order : o)));
  }

  function toggleSelect(id) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  // Sends every selected pickup job to one driver in a single action — the
  // driver then sees these in their own portal and marks each PICKED_UP once
  // collected in person.
  async function sendToDriver() {
    const isCustom = assignDriverId === CUSTOM_DRIVER_VALUE;
    if (isCustom ? !customDriverName.trim() : !assignDriverId) return;
    if (selectedIds.length === 0) return;
    setAssigning(true);
    try {
      const body = isCustom
        ? { orderIds: selectedIds, customDriverName: customDriverName.trim() }
        : { orderIds: selectedIds, driverId: assignDriverId };
      const { data } = await client.patch('/orders/assign-driver', body);
      const byId = Object.fromEntries(data.orders.map((o) => [o.id, o]));
      setOrders((prev) => prev.map((o) => (byId[o.id] ? { ...o, assignedDriver: byId[o.id].assignedDriver, customDriverName: byId[o.id].customDriverName } : o)));
      setSelectedIds([]);
      setAssignDriverId('');
      setCustomDriverName('');
    } catch (err) {
      alert(err.response?.data?.error || 'Could not send these jobs to the rider.');
    } finally {
      setAssigning(false);
    }
  }

  // Clears a single order's rider assignment — required before it can be
  // picked for reassignment, since the "assign to driver" checkbox is
  // disabled for already-assigned orders (see the pickup-tab row render).
  async function removeDriverFromOrder(order) {
    const name = order.assignedDriver?.fullName || order.customDriverName;
    if (!confirm(`Remove ${name} from this order?`)) return;
    try {
      const { data } = await client.patch('/orders/remove-driver', { orderIds: [order.id] });
      const byId = Object.fromEntries(data.orders.map((o) => [o.id, o]));
      setOrders((prev) => prev.map((o) => (byId[o.id] ? { ...o, assignedDriver: byId[o.id].assignedDriver, customDriverName: byId[o.id].customDriverName } : o)));
    } catch (err) {
      alert(err.response?.data?.error || 'Could not remove this rider.');
    }
  }

  // Sends the existing order back through the Quote/Details/Payment flow,
  // pre-filled, so staff can edit service/items/addresses and see the
  // re-priced total (with any due/credit balance) on the Payment page.
  async function editOrder(id) {
    setEditingId(id);
    try {
      const { data } = await client.get(`/orders/${id}`);
      const order = data.order;
      let destinationCountryName;
      if (order.pricingPending) {
        try {
          const { data: cd } = await client.get('/quote/countries');
          destinationCountryName = cd.countries.find((c) => c.countryCode === order.receiverAddress.countryCode)?.countryName;
        } catch {
          // fall back to the raw country code if the lookup fails
        }
      }
      setBooking({
        quoteInput: toQuoteInput(order, destinationCountryName),
        selectedQuote: toSelectedQuote(order),
        order,
      });
      navigate('/quote');
    } catch (err) {
      alert(err.response?.data?.error || 'Could not load this order for editing.');
    } finally {
      setEditingId(null);
    }
  }

  // For every tab except pickup, the server already returns exactly one
  // page's worth (page/pageSize sent as request params), so `total`
  // describes the full server-side result set as usual. Pickup tab instead
  // fetches everything up front (see load()) and paginates client-side
  // below, so the due-date bucket chips/filter stay consistent with
  // whatever's actually shown rather than only reflecting one loaded page.
  let pagedTotal = total;
  let pageCount = Math.max(1, Math.ceil(total / pageSize));

  // Pickup orders: today's jobs first, then tomorrow's and beyond in date
  // order; anything whose pickup day has already passed without being
  // picked up floats to the very top, flagged so the row can be
  // highlighted — that's the one a driver missed and needs chasing.
  // Orders with no parseable pickup date sort last (nothing to prioritize
  // them by).
  let displayOrders = orders;
  let dueBucketCounts = { overdue: 0, today: 0, future: 0 };
  if (tab === 'pickup') {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    let allPickup = orders
      // Once an order is on a hub-to-hub Load Sheet (built from the
      // Loadsheet tab's own "Build loadsheet" sub-tab — see
      // LoadSheetPanel.jsx), it's handed off out of "needs collecting" and
      // drops out of this list too — regardless of its own status, same as
      // Build Loadsheet's own eligible-orders exclusion. The order itself
      // isn't touched; it simply stops appearing here once loadSheetId is set.
      .filter((o) => !o.loadSheetId)
      .map((o) => {
        const parsed = parsePickupDateStr(o.pickupDate, now);
        const overdue = !!parsed && parsed < todayStart && o.status !== 'PICKED_UP';
        // Bucket is independent of the overdue/PICKED_UP distinction — this
        // just describes when the pickup is/was scheduled, for the summary
        // chips below. An order with no parseable date (e.g. booked via the
        // Merchant API, which never collects a pickup date the way the
        // consumer Payment page's pickup-date selector always does) defaults
        // into 'today' rather than being silently dropped from every count —
        // same "surface it, don't lose it" reasoning Build Loadsheet's own
        // Active/Future split uses (see LoadSheetPanel.jsx's dueBucketOf).
        const dueBucketValue = !parsed ? 'today' : parsed < todayStart ? 'overdue' : parsed < todayEnd ? 'today' : 'future';
        return { ...o, __parsedPickupDate: parsed, __overdue: overdue, __dueBucket: dueBucketValue };
      })
      .sort((a, b) => {
        if (a.__overdue !== b.__overdue) return a.__overdue ? -1 : 1;
        if (!a.__parsedPickupDate && !b.__parsedPickupDate) return 0;
        if (!a.__parsedPickupDate) return 1;
        if (!b.__parsedPickupDate) return -1;
        return a.__parsedPickupDate - b.__parsedPickupDate;
      });
    dueBucketCounts = allPickup.reduce((acc, o) => {
      if (o.__dueBucket) acc[o.__dueBucket] += 1;
      return acc;
    }, { overdue: 0, today: 0, future: 0 });
    if (dueBucket) allPickup = allPickup.filter((o) => o.__dueBucket === dueBucket);

    pagedTotal = allPickup.length;
    pageCount = Math.max(1, Math.ceil(pagedTotal / pageSize));
    displayOrders = allPickup.slice((page - 1) * pageSize, page * pageSize);
  }

  return (
    <div>
      <h1 className="h-lg" style={{ marginBottom: 16 }}>Orders</h1>

      <div className="dash-tabs">
        {visibleOrderTabs.map(([key, label]) => (
          <button key={key} className={`dash-tab ${tab === key ? 'active' : ''}`} onClick={() => { setTab(key); setPage(1); }}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'unconfirmed' && (
        <div className="dash-tabs" style={{ marginBottom: 16 }}>
          <button className={`dash-tab ${unconfirmedSubTab === 'orders' ? 'active' : ''}`} onClick={() => setUnconfirmedSubTab('orders')}>Orders</button>
          <button className={`dash-tab ${unconfirmedSubTab === 'leads' ? 'active' : ''}`} onClick={() => setUnconfirmedSubTab('leads')}>Leads</button>
        </div>
      )}

      {tab === 'manifest' ? <Suspense fallback={<LoadingLogo />}><ManifestPanel /></Suspense> : tab === 'loadsheet' ? <Suspense fallback={<LoadingLogo />}><LoadSheetPanel /></Suspense> : tab === 'unconfirmed' && unconfirmedSubTab === 'leads' ? <Suspense fallback={<LoadingLogo />}><LeadsPanel /></Suspense> : <>
      {tab === 'delivery' ? (
        <>
          <div className="chip-filter-row">
            {deliveryCountryCodes.map((code) => (
              <div key={code} className={`chip-filter loc ${deliveryCountry === code ? 'active' : ''}`} onClick={() => pickDeliveryCountry(code)}>
                {deliveryCountryNames.find((c) => c.countryCode === code)?.countryName || code}
              </div>
            ))}
          </div>
          {deliveryCountry && deliveryAirportsForCountry.length > 0 && (
            <div className="chip-filter-row">
              {deliveryAirportsForCountry.map((a) => (
                <div key={a.airportCode} className={`chip-filter loc ${deliverySelectedAirportCodes.includes(a.airportCode) ? 'active' : ''}`} onClick={() => toggleDeliveryAirport(a.airportCode)}>
                  {a.name === a.airportCode ? a.airportCode : `${a.name} (${a.airportCode})`} · {a.count}
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="chip-filter-row">
          <div className="chip-filter loc active"><IndiaFlagChip /> India</div>
        </div>
      )}

      {tab === 'pickup' && pickupStates.length > 0 && (
        <div className="chip-filter-row">
          <div className={`chip-filter loc ${!originState ? 'active' : ''}`} onClick={() => selectOriginState('')}>All States</div>
          {(pickupOriginsExpanded ? pickupStates : pickupStates.filter((s) => pickupOrderCountByState[s] > 0)).map((s) => (
            <div key={s} className={`chip-filter loc ${originState === s ? 'active' : ''}`} onClick={() => selectOriginState(s)}>
              {pickupOriginsExpanded ? s : `${s}: ${pickupOrderCountByState[s]}`}
            </div>
          ))}
          <button type="button" className="chip-filter loc" style={{ fontWeight: 700 }} onClick={() => setPickupOriginsExpanded((v) => !v)}>
            {pickupOriginsExpanded ? '− Collapse' : '+ Expand all states'}
          </button>
        </div>
      )}

      {tab === 'pickup' && originState && (pickupRegionsByState[originState] || []).length > 0 && (
        <div className="chip-filter-row">
          <div className={`chip-filter loc ${!originRegion ? 'active' : ''}`} onClick={() => { setOriginRegion(''); setPage(1); }}>All Hubs</div>
          {(pickupOriginsExpanded ? pickupRegionsByState[originState] : pickupRegionsByState[originState].filter((r) => pickupOrderCountByRegion[originState]?.[r] > 0)).map((r) => (
            <div key={r} className={`chip-filter loc ${originRegion === r ? 'active' : ''}`} onClick={() => { setOriginRegion(r); setPage(1); }}>
              {pickupOriginsExpanded ? r : `${r}: ${pickupOrderCountByRegion[originState]?.[r]}`}
            </div>
          ))}
        </div>
      )}

      <div className="dash-toolbar">
        <form className="search-box" onSubmit={search}>
          🔍<input placeholder="Search order ID, city…" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div ref={exportMenuRef} style={{ position: 'relative' }}>
            <button type="button" className="btn btn-outline btn-sm" style={{ fontSize: 13, padding: '4px 8px' }} disabled={exporting} onClick={() => setExportMenuOpen((v) => !v)}>
              {exporting ? 'Exporting…' : '⬇ Export ▾'}
            </button>
            {exportMenuOpen && (
              <div className="card" style={{ position: 'absolute', top: '100%', left: 0, marginTop: 6, padding: 6, minWidth: 140, zIndex: 50 }}>
                <button type="button" className="acct-menu-item" onClick={() => runExport('xlsx')}>Excel (.xlsx)</button>
                <button type="button" className="acct-menu-item" onClick={() => runExport('pdf')}>PDF</button>
              </div>
            )}
          </div>
          <select className="select" style={{ fontSize: 13, padding: '4px 32px 4px 8px', width: 'auto' }} value={pageSize} onChange={(e) => changePageSize(Number(e.target.value))}>
            <option value={25}>25 / page</option>
            <option value={50}>50 / page</option>
            <option value={100}>100 / page</option>
            <option value={500}>500 / page</option>
          </select>
          <div className="pager">
            <span>{pagedTotal} order{pagedTotal === 1 ? '' : 's'}</span>
            <button type="button" className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>‹</button>
            <span className="mono" style={{ fontSize: 13 }}>{page} / {pageCount}</span>
            <button type="button" className="btn btn-outline btn-sm" disabled={page >= pageCount} onClick={() => setPage((p) => p + 1)}>›</button>
          </div>
        </div>
      </div>

      {tab === 'pickup' && (
        <div className="chip-filter-row">
          <div className={`chip-filter loc ${dueBucket === 'overdue' ? 'active' : ''}`} onClick={() => toggleDueBucket('overdue')}>
            Overdue Orders: {dueBucketCounts.overdue}
          </div>
          <div className={`chip-filter loc ${dueBucket === 'today' ? 'active' : ''}`} onClick={() => toggleDueBucket('today')}>
            Today's Orders: {dueBucketCounts.today}
          </div>
          <div className={`chip-filter loc ${dueBucket === 'future' ? 'active' : ''}`} onClick={() => toggleDueBucket('future')}>
            Future Orders: {dueBucketCounts.future}
          </div>
        </div>
      )}

      {tab === 'pickup' && selectedIds.length > 0 && (
        <div className="card" style={{ padding: 14, marginBottom: 14, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--navy)' }}>{selectedIds.length} selected</span>
          <select className="select" style={{ maxWidth: 220 }} value={assignDriverId} onChange={(e) => { setAssignDriverId(e.target.value); setCustomDriverName(''); }}>
            <option value="">Choose a rider…</option>
            {drivers.map((d) => <option key={d.id} value={d.id}>{d.fullName}{d.driverRegion ? ` (${d.driverRegion})` : ''}</option>)}
            <option value={CUSTOM_DRIVER_VALUE}>Custom…</option>
          </select>
          {assignDriverId === CUSTOM_DRIVER_VALUE && (
            <input
              className="input"
              style={{ maxWidth: 200 }}
              placeholder="Rider name"
              value={customDriverName}
              onChange={(e) => setCustomDriverName(e.target.value)}
              autoFocus
            />
          )}
          <button
            className="btn btn-primary btn-sm"
            disabled={(assignDriverId === CUSTOM_DRIVER_VALUE ? !customDriverName.trim() : !assignDriverId) || assigning}
            onClick={sendToDriver}
          >
            {assignDriverId === CUSTOM_DRIVER_VALUE ? (assigning ? 'Saving…' : 'Save') : (assigning ? 'Sending…' : 'Send to rider')}
          </button>
          {drivers.length === 0 && <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>No rider accounts yet — create one from Users (set role to Rider).</span>}
        </div>
      )}

      {loading ? <LoadingLogo /> : (
        <div className="table-wrap">
          <div className={`t-row t-head orders-detailed ${tab === 'bookings' ? 'with-actions' : ''} ${tab === 'pickup' ? 'with-driver' : ''}`}>
            {tab === 'pickup' && <div></div>}
            <div>Order ID</div><div>From Address</div><div>To Address</div><div>{tab === 'pickup' || tab === 'bookings' ? 'Pickup Date' : 'Qty'}</div><div>Order Status</div><div>Comment</div>{tab === 'bookings' && <div></div>}{tab === 'pickup' && <div>Rider</div>}
          </div>
          {displayOrders.map((o) => {
            // Flags an order a customer booked with the collapsed "1-5 kg"
            // weight estimate, still awaiting staff's post-pickup correction
            // to the real weight — scoped to Bookings/Pickup only (see
            // AdminDashboard.jsx task notes), takes priority over overdue/
            // picked-up coloring since it's the most actionable flag.
            const weightUnconfirmed = (tab === 'bookings' || tab === 'pickup') && o.items?.some((it) => it.weightUnconfirmed);
            return (
            <div className={`t-row orders-detailed ${tab === 'bookings' ? 'with-actions' : ''} ${tab === 'pickup' ? 'with-driver' : ''} ${weightUnconfirmed ? 'weight-unconfirmed' : o.__overdue ? 'overdue' : tab === 'pickup' && o.status === 'PICKED_UP' ? 'picked-up' : ''}`} key={o.id}>
              {tab === 'pickup' && (
                <div>
                  <input
                    type="checkbox"
                    className={o.assignedDriver || o.customDriverName ? 'checkbox-assigned' : ''}
                    checked={o.assignedDriver || o.customDriverName ? true : selectedIds.includes(o.id)}
                    disabled={!!(o.assignedDriver || o.customDriverName)}
                    title={o.assignedDriver || o.customDriverName ? 'Already assigned — remove the current rider before reassigning' : undefined}
                    onChange={() => toggleSelect(o.id)}
                  />
                </div>
              )}
              <button className="t-oid t-truncate" title={o.orderNumber} onClick={() => openDetail(o.id)}>{o.orderNumber}</button>
              <div className="t-truncate" title={`${o.senderAddress?.city}, ${o.senderAddress?.countryCode}`}>{o.senderAddress?.city}, {o.senderAddress?.countryCode}</div>
              <div className="t-truncate" title={`${o.receiverAddress?.city}, ${o.receiverAddress?.countryCode}`}>{o.receiverAddress?.city}, {o.receiverAddress?.countryCode}</div>
              <div className="t-truncate">{tab === 'pickup' || tab === 'bookings' ? (o.pickupDate || '—') : (o.items?.reduce((sum, it) => sum + it.quantity, 0) ?? 1)}</div>
              <div>
                <select
                  className={`status-badge status-dd ${STATUS_PILL[o.status] || 'pill-navy'}`}
                  style={{ border: 'none', cursor: 'pointer' }}
                  value={o.status}
                  onChange={(e) => updateStatus(o.id, e.target.value)}
                >
                  {!ORDER_STATUSES.includes(o.status) && <option value={o.status}>{o.status}</option>}
                  {ORDER_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
                </select>
              </div>
              <div><button className="btn btn-outline btn-sm" onClick={() => setCommentOrder(o)}>View</button></div>
              {tab === 'bookings' && (
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    className="btn btn-outline btn-sm"
                    title="Edit order"
                    disabled={editingId === o.id}
                    onClick={() => editOrder(o.id)}
                  >
                    {editingId === o.id ? '…' : 'Edit'}
                  </button>
                  <button
                    className="btn btn-outline btn-sm"
                    title="Delete booking"
                    disabled={['PICKED_UP', 'ORIGIN_CUSTOMS_CLEARED', 'IN_TRANSIT', 'CLEARED_DESTINATION_CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED'].includes(o.status)}
                    onClick={() => cancelBooking(o.id)}
                  >
                    Delete
                  </button>
                </div>
              )}
              {tab === 'pickup' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {o.assignedDriver ? (
                    <span
                      className="pill pill-cobalt"
                      style={{ fontSize: 11, cursor: 'pointer' }}
                      title="Click to remove this rider"
                      onClick={() => removeDriverFromOrder(o)}
                    >
                      {o.assignedDriver.fullName}{o.assignedDriver.driverRegion ? ` (${o.assignedDriver.driverRegion})` : ''}
                    </span>
                  ) : o.customDriverName ? (
                    <span
                      className="pill pill-cobalt"
                      style={{ fontSize: 11, cursor: 'pointer' }}
                      title="Click to remove this rider"
                      onClick={() => removeDriverFromOrder(o)}
                    >
                      {o.customDriverName}
                    </span>
                  ) : (
                    <span style={{ color: 'var(--slate-light)', fontSize: 12 }}>Unassigned</span>
                  )}
                  <button
                    className="btn btn-outline btn-sm"
                    title="Edit order"
                    disabled={editingId === o.id}
                    onClick={() => editOrder(o.id)}
                  >
                    {editingId === o.id ? '…' : 'Edit'}
                  </button>
                </div>
              )}
            </div>
            );
          })}
          {orders.length === 0 && <div style={{ padding: 24, textAlign: 'center', color: 'var(--slate-light)' }}>No orders match this filter.</div>}
        </div>
      )}

      {detailOrder && <OrderDetailModal order={detailOrder} onClose={() => setDetailOrder(null)} />}
      {commentOrder && <OrderCommentsModal order={commentOrder} onClose={() => setCommentOrder(null)} />}
      </>}
    </div>
  );
}

function paidAndDue(o) {
  const grandTotal = Number(o.grandTotal);
  const original = o.payment?.status === 'SUCCEEDED' ? Number(o.payment.amount) : 0;
  const topUps = (o.balancePayments || [])
    .filter((p) => p.status === 'SUCCEEDED')
    .reduce((sum, p) => sum + Number(p.amount), 0);
  const amountPaid = Math.round((original + topUps) * 100) / 100;
  const due = Math.round((grandTotal - amountPaid) * 100) / 100;
  return { amountPaid, due };
}

function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function monthStart(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function monthEnd(d) { return new Date(d.getFullYear(), d.getMonth() + 1, 0); }

// ---------------- Accounts → Overview (P&L) ----------------
// 'custom' deliberately isn't one of these — it has its own button
// (ACCOUNTS_RANGE_OPTIONS is just the dropdown's options) rather than
// living in the same list, so picking "Custom" doesn't require scanning
// past every preset range to find it, and the dropdown always reads as a
// preset, never "Custom" with no date fields visible yet.
const ACCOUNTS_RANGE_OPTIONS = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['thisWeek', 'This week'],
  ['currentMonth', 'Current month'],
  ['threeMonths', '3 Months'],
  ['sixMonths', '6 Months'],
  ['year', 'Year'],
];
function todayDateInputValue() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function monthStartDateInputValue() {
  const d = monthStart(new Date());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// 'TOTAL' means no filter — every other option is a real, active Hub name
// (one per India region now — see admin.controller.js's loadBranchKeys),
// fetched fresh rather than hardcoded since the hub list isn't fixed.
const TOTAL_BRANCH_OPTION = { key: 'TOTAL', label: 'Total' };

function fmtINR(n) { return '₹' + Math.round(n || 0).toLocaleString('en-IN'); }
function fmtShort(n) {
  const v = Number(n) || 0;
  const a = Math.abs(v);
  if (a >= 1e7) return '₹' + (v / 1e7).toFixed(2) + 'Cr';
  if (a >= 1e5) return '₹' + (v / 1e5).toFixed(2) + 'L';
  return fmtINR(v);
}

function AcctKpiTile({ label, display, delta, deltaIsPoints, badge, info }) {
  const up = delta >= 0;
  return (
    <div className="acct-kpi">
      <div className="acct-kpi-top">
        <span className="acct-kpi-label">{label}</span>
        <span className={`badge-chip ${badge === 'live' ? 'badge-live' : 'badge-approx'}`} title={info || ''}>{badge === 'live' ? 'Live' : 'Approx'}</span>
      </div>
      <div className="acct-kpi-value num">{display}</div>
      <div className={`acct-kpi-delta ${up ? 'up' : 'down'}`}>
        {up ? '▲' : '▼'} {Math.abs(delta).toFixed(1)}{deltaIsPoints ? 'pp' : '%'} vs previous
      </div>
    </div>
  );
}

// Dev-only escape hatch: http://localhost:5183/admin?mockAccounts=1 skips
// the API call and renders editable sample data from
// accountsOverviewMockData.js instead — lets changes to this panel be
// tested/reviewed without needing real orders in any database.
// import.meta.env.DEV gates this off in every production build regardless
// of the query string, so it can never activate for a real user.
const MOCK_ACCOUNTS = import.meta.env.DEV && new URLSearchParams(window.location.search).get('mockAccounts') === '1';

function AccountsOverviewPanel() {
  const [range, setRange] = useState('currentMonth');
  const [branch, setBranch] = useState('TOTAL');
  // Defaults to the current month-to-date so switching to "Custom" starts on
  // an already-valid window instead of two empty/invalid date fields.
  const [customFrom, setCustomFrom] = useState(monthStartDateInputValue);
  const [customTo, setCustomTo] = useState(todayDateInputValue);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [hover, setHover] = useState(null); // { x, y, label, gross, cost, net, profit }
  const [branchOptions, setBranchOptions] = useState([TOTAL_BRANCH_OPTION]);

  useEffect(() => {
    client.get('/admin/hubs').then(({ data }) => {
      const active = data.hubs.filter((h) => h.isActive).map((h) => ({ key: h.name, label: h.name }));
      setBranchOptions([TOTAL_BRANCH_OPTION, ...active]);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    // Custom range needs both ends filled in, in order — wait rather than
    // fire a request the backend would just reject/fall back on anyway.
    if (range === 'custom' && (!customFrom || !customTo || customFrom > customTo)) return;
    if (MOCK_ACCOUNTS) {
      import('./accountsOverviewMockData').then(({ buildMockAccountsOverview }) => {
        setData(buildMockAccountsOverview(range));
        setLoading(false);
      });
      return;
    }
    setLoading(true);
    let cancelled = false;
    const params = { range, branch: branch === 'TOTAL' ? undefined : branch };
    if (range === 'custom') { params.from = customFrom; params.to = customTo; }
    client.get('/admin/accounts/overview', { params }).then(({ data }) => {
      if (!cancelled) setData(data);
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [range, branch, customFrom, customTo]);

  if (!data) {
    return <div className="card" style={{ padding: 24, color: 'var(--slate)' }}>{loading ? 'Loading…' : 'Could not load the accounts overview.'}</div>;
  }

  const { totals, deltas, series, channel, outstanding } = data;
  const channelTotal = channel.b2c + channel.b2b + channel.c2c || 1;

  const kpis = [
    { label: 'Gross Revenue', display: fmtShort(totals.gross), delta: deltas.gross, badge: 'live' },
    { label: 'Hub', display: fmtShort(totals.hub), delta: deltas.hub, badge: 'approx', info: 'Operating cost tagged category=Hub for this window (and branch, if one is selected).' },
    { label: 'Net Revenue', display: fmtShort(totals.net), delta: deltas.net, badge: 'live', info: 'Gross revenue minus discounts and tax collected.' },
    { label: 'Operating Cost', display: fmtShort(totals.cost), delta: deltas.cost, badge: 'approx', info: 'Vendor bills recorded in this window — not yet matched order-by-order.' },
    { label: 'Net Profit', display: fmtShort(totals.profit), delta: deltas.profit, badge: 'approx', info: 'Net revenue minus operating cost for the same window.' },
    { label: 'Profit Margin', display: `${(totals.margin * 100).toFixed(1)}%`, delta: deltas.marginPp, deltaIsPoints: true, badge: 'approx', info: 'Net profit ÷ net revenue.' },
    { label: 'Insurance', display: fmtShort(totals.insurance), delta: deltas.insurance, badge: 'live', info: 'Transit Warranty (declared-value coverage) collected in this window — already counted inside Gross/Net Revenue above, broken out here as its own figure.' },
  ];

  // ---- chart geometry ----
  // Range covers bars (net/cost, always >= 0) AND the profit line, which can
  // go negative when cost outruns revenue for a bucket — without including
  // it here, a negative profit point maps below the plot box entirely and,
  // since nothing clips an SVG at its viewBox by default, bleeds straight
  // into whatever section sits below the chart on the page.
  const W = 880, H = 260, padL = 50, padB = 28, padT = 10, padR = 8;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const maxVal = Math.max(1, ...series.map((b) => Math.max(b.net, b.cost, b.profit))) * 1.12;
  const minVal = Math.min(0, ...series.map((b) => b.profit)) * 1.12;
  const valueRange = maxVal - minVal || 1;
  const n = Math.max(series.length, 1);
  const groupW = plotW / n;
  const barW = Math.min(16, groupW * 0.32);
  const yFor = (v) => padT + ((maxVal - v) / valueRange) * plotH;
  const zeroY = yFor(0);
  const gridVals = [0, 0.25, 0.5, 0.75, 1].map((f) => minVal + f * valueRange);
  const profitPts = series.map((b, i) => [padL + i * groupW + groupW / 2, yFor(b.profit)]);
  const linePath = profitPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');

  return (
    <div>
      <div className="acct-ov-head">
        <div className="acct-ov-filters">
          <select className="select" style={{ width: 160 }} value={branch} onChange={(e) => setBranch(e.target.value)}>
            {branchOptions.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
          </select>
          <select className="select acct-range-select" value={range === 'custom' ? '' : range} onChange={(e) => setRange(e.target.value)}>
            {range === 'custom' && <option value="" disabled hidden>Custom range</option>}
            {ACCOUNTS_RANGE_OPTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <button type="button" className={`btn btn-outline btn-sm ${range === 'custom' ? 'active' : ''}`} onClick={() => setRange('custom')}>+ Custom</button>
          {range === 'custom' && (
            <div className="acct-custom-range">
              <input className="input" type="date" value={customFrom} max={customTo} onChange={(e) => setCustomFrom(e.target.value)} />
              <span style={{ color: 'var(--slate-light)' }}>to</span>
              <input className="input" type="date" value={customTo} min={customFrom} max={todayDateInputValue()} onChange={(e) => setCustomTo(e.target.value)} />
            </div>
          )}
        </div>
        <div className="acct-ov-window">{data.window.from} → {data.window.to}</div>
      </div>

      <div className="acct-kpi-grid">
        {kpis.map((k) => <AcctKpiTile key={k.label} {...k} />)}
      </div>

      <div className="card" style={{ padding: '20px 22px', marginBottom: 16, position: 'relative' }}>
        <div className="panel-head-row">
          <h3 style={{ fontSize: 15, color: 'var(--navy)' }}>Revenue, cost &amp; profit</h3>
          <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>Hover a bar for the exact split</span>
        </div>
        {series.length === 0 ? (
          <p style={{ color: 'var(--slate)', fontSize: 13 }}>No bookings in this window yet.</p>
        ) : (
          <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block', overflow: 'hidden' }}>
            {gridVals.map((v, i) => (
              <g key={i}>
                <line x1={padL} x2={W - padR} y1={yFor(v)} y2={yFor(v)} stroke="var(--line)" strokeWidth={1} />
                <text x={padL - 8} y={yFor(v) + 3} textAnchor="end" fontSize={10} fill="var(--slate-light)">{Math.abs(v) >= 1e5 ? (v / 1e5).toFixed(1) + 'L' : Math.round(v)}</text>
              </g>
            ))}
            <line x1={padL} x2={W - padR} y1={zeroY} y2={zeroY} stroke="var(--line-2)" strokeWidth={1.4} />
            {series.map((b, i) => {
              const gx = padL + i * groupW + groupW / 2;
              const netY = yFor(b.net), costY = yFor(b.cost);
              return (
                <g key={i}>
                  <rect x={gx - barW - 2} y={netY} width={barW} height={Math.max(zeroY - netY, 1)} rx={3} fill="var(--cobalt)"
                    onMouseEnter={(e) => setHover({ x: e.clientX, y: e.clientY, label: b.label, net: b.net, cost: b.cost, profit: b.profit })}
                    onMouseMove={(e) => setHover((h) => h && ({ ...h, x: e.clientX, y: e.clientY }))}
                    onMouseLeave={() => setHover(null)} style={{ cursor: 'pointer' }} />
                  <rect x={gx + 2} y={costY} width={barW} height={Math.max(zeroY - costY, 1)} rx={3} fill="var(--coral)"
                    onMouseEnter={(e) => setHover({ x: e.clientX, y: e.clientY, label: b.label, net: b.net, cost: b.cost, profit: b.profit })}
                    onMouseMove={(e) => setHover((h) => h && ({ ...h, x: e.clientX, y: e.clientY }))}
                    onMouseLeave={() => setHover(null)} style={{ cursor: 'pointer' }} />
                  <text x={gx} y={H - 8} textAnchor="middle" fontSize={10.5} fill="var(--slate-light)">{b.label}</text>
                </g>
              );
            })}
            <path d={linePath} fill="none" stroke="var(--navy)" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
            {profitPts.length > 0 && [profitPts[0], profitPts[profitPts.length - 1]].map((p, i) => (
              <circle key={i} cx={p[0]} cy={p[1]} r={4} fill="var(--navy)" stroke="var(--card)" strokeWidth={2} />
            ))}
          </svg>
        )}
        <div className="chart-legend">
          <span><i style={{ background: 'var(--cobalt)' }} />Revenue (net of discount)</span>
          <span><i style={{ background: 'var(--coral)' }} />Operating cost</span>
          <span><i className="ln" style={{ background: 'var(--navy)' }} />Profit</span>
        </div>
        {hover && (
          <div className="acct-tip" style={{ left: hover.x + 14, top: hover.y }}>
            <b>{hover.label}</b>
            Revenue: <b className="num">{fmtINR(hover.net)}</b><br />
            Cost: <b className="num">{fmtINR(hover.cost)}</b><br />
            Profit: <b className="num">{fmtINR(hover.profit)}</b>
          </div>
        )}
      </div>

      <div className="two-col-panels">
        <div className="card" style={{ padding: '20px 22px' }}>
          <div className="panel-head-row">
            <h3 style={{ fontSize: 15, color: 'var(--navy)' }}>Where revenue comes from</h3>
            <span className="badge-chip badge-live">Live</span>
          </div>
          {[['B2C', channel.b2c, 'var(--cobalt)'], ['B2B', channel.b2b, 'var(--coral)'], ['C2C', channel.c2c, 'var(--navy)']].map(([nm, v, c]) => (
            <div className="chbar-row" key={nm}>
              <div className="chbar-nm">{nm}</div>
              <div className="chbar-track"><div className="chbar-fill" style={{ width: `${(v / channelTotal) * 100}%`, background: c }} /></div>
              <div className="chbar-pct num">{fmtShort(v)} · {((v / channelTotal) * 100).toFixed(0)}%</div>
            </div>
          ))}
        </div>

        <div className="card" style={{ padding: '20px 22px' }}>
          <div className="panel-head-row">
            <h3 style={{ fontSize: 15, color: 'var(--navy)' }}>Where the cost goes</h3>
            <span className="badge-chip badge-live">Live</span>
          </div>
          {!data.costByCategory?.length ? (
            <p style={{ fontSize: 12.5, color: 'var(--slate)' }}>No categorized bills in this window yet.</p>
          ) : (() => {
            const costCatTotal = data.costByCategory.reduce((sum, c) => sum + c.amount, 0) || 1;
            return data.costByCategory.map((c) => (
              <div className="chbar-row" key={c.category}>
                <div className="chbar-nm">{c.label}</div>
                <div className="chbar-track"><div className="chbar-fill" style={{ width: `${(c.amount / costCatTotal) * 100}%`, background: 'var(--coral)' }} /></div>
                <div className="chbar-pct num">{fmtShort(c.amount)} · {((c.amount / costCatTotal) * 100).toFixed(0)}%</div>
              </div>
            ));
          })()}
        </div>
      </div>

      <div className="two-col-panels">
        <div className="card" style={{ padding: '20px 22px' }}>
          <div className="panel-head-row">
            <h3 style={{ fontSize: 15, color: 'var(--navy)' }}>Revenue by destination</h3>
            <span className="badge-chip badge-live">Live</span>
          </div>
          {!data.revenueByDestination?.length ? (
            <p style={{ fontSize: 12.5, color: 'var(--slate)' }}>No orders in this window yet.</p>
          ) : (() => {
            const destTotal = data.revenueByDestination.reduce((sum, c) => sum + c.amount, 0) || 1;
            return data.revenueByDestination.map((c) => (
              <div className="chbar-row" key={c.countryCode}>
                <div className="chbar-nm">{c.country}</div>
                <div className="chbar-track"><div className="chbar-fill" style={{ width: `${(c.amount / destTotal) * 100}%`, background: 'var(--navy)' }} /></div>
                <div className="chbar-pct num">{fmtShort(c.amount)} · {((c.amount / destTotal) * 100).toFixed(0)}%</div>
              </div>
            ));
          })()}
        </div>

        <div className="card" style={{ padding: '20px 22px' }}>
          <div className="panel-head-row">
            <h3 style={{ fontSize: 15, color: 'var(--navy)' }}>Revenue by hub</h3>
            <span className="badge-chip badge-live">Live</span>
          </div>
          {!data.revenueByHub?.length ? (
            <p style={{ fontSize: 12.5, color: 'var(--slate)' }}>No orders in this window yet.</p>
          ) : (() => {
            const hubTotal = data.revenueByHub.reduce((sum, c) => sum + c.amount, 0) || 1;
            return data.revenueByHub.map((c) => (
              <div className="chbar-row" key={c.hub}>
                <div className="chbar-nm">{c.hub}</div>
                <div className="chbar-track"><div className="chbar-fill" style={{ width: `${(c.amount / hubTotal) * 100}%`, background: 'var(--coral)' }} /></div>
                <div className="chbar-pct num">{fmtShort(c.amount)} · {((c.amount / hubTotal) * 100).toFixed(0)}%</div>
              </div>
            ));
          })()}
        </div>
      </div>

      <ManifestCostsPanel />

      <div className="card" style={{ padding: '20px 22px', marginTop: 16 }}>
        <div className="panel-head-row">
          <h3 style={{ fontSize: 15, color: 'var(--navy)' }}>Outstanding — as of today</h3>
          <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>Balances, not period totals — doesn't change with the filter above</span>
        </div>
        <div className="two-col-panels">
          <div className="ar-ap-card">
            <h4>Receivable</h4>
            <div className="ar-ap-amt num">{fmtINR(outstanding.receivable.total)}</div>
            <div className="ar-ap-line"><span>Merchant invoices unpaid</span><span className="num">{fmtINR(outstanding.receivable.merchantInvoices)}</span></div>
            <div className="ar-ap-line"><span>Other party receivables</span><span className="num">{fmtINR(outstanding.receivable.partyInvoices)}</span></div>
            {outstanding.receivable.overdueCount > 0 && <div className="flag-chip danger">⚠ {outstanding.receivable.overdueCount} invoice{outstanding.receivable.overdueCount > 1 ? 's' : ''} overdue</div>}
          </div>
          <div className="ar-ap-card">
            <h4>Payable</h4>
            <div className="ar-ap-amt num">{fmtINR(outstanding.payable.total)}</div>
            <div className="ar-ap-line"><span>Vendor / courier bills unpaid</span><span className="num">{fmtINR(outstanding.payable.total)}</span></div>
            {outstanding.payable.overdueCount > 0 && <div className="flag-chip warn">⏱ {outstanding.payable.overdueCount} bill{outstanding.payable.overdueCount > 1 ? 's' : ''} overdue</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

// Mirrors backend/src/constants/partyInvoiceCategories.js's
// MANIFEST_COST_CATEGORIES/labels, plus the default mode+value each field
// opens with — see the Accounts Overview request these came from: Company
// defaults to 10% of the manifest's gross revenue, Hub to ₹100/kg, Origin
// Customs to ₹25/kg, everything else starts blank (flat ₹, "INR"
// placeholder) since there's no sensible one-size default for them.
const MANIFEST_COST_CATEGORIES = [
  { key: 'AIRLINE', label: 'Airline Fare', defaultMode: 'FLAT', defaultValue: '' },
  { key: 'ORIGIN_CUSTOMS', label: 'Origin Customs', defaultMode: 'PER_KG', defaultValue: '25' },
  { key: 'DEST_CUSTOMS', label: 'Destination Customs', defaultMode: 'FLAT', defaultValue: '' },
  { key: 'DELIVERY', label: 'Delivery Charges', defaultMode: 'FLAT', defaultValue: '' },
  { key: 'HUB', label: 'Hub', defaultMode: 'PER_KG', defaultValue: '100' },
  { key: 'COMPANY', label: 'Company', defaultMode: 'PERCENT', defaultValue: '10' },
  { key: 'STATIONERY', label: 'Stationery', defaultMode: 'FLAT', defaultValue: '' },
  { key: 'MISC', label: 'Miscellaneous', defaultMode: 'FLAT', defaultValue: '' },
];

function grossRevenueOfOrders(orders) {
  return orders.reduce((sum, o) => sum + (Number(o.grandTotal) - Number(o.taxTotal) + Number(o.discountTotal)), 0);
}

function currentMonthKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function shiftMonthKey(monthKey, delta) {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function monthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

// Deliberately NOT branch-filtered — this list always shows every
// manifest for the selected month regardless of which branch is picked
// in the Overview dropdown above. Only the revenue/cost *totals* are
// branch-scoped; the manifest cost-sheet worklist itself stays global so
// nothing gets missed just because a specific branch happens to be
// selected when you're filling in cost sheets.
function ManifestCostsPanel() {
  const [month, setMonth] = useState(currentMonthKey);
  const [manifests, setManifests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState(null);

  function load() {
    setLoading(true);
    client.get('/admin/manifests', { params: { month } })
      .then(({ data }) => { setManifests(data.manifests); setLoading(false); })
      .catch(() => setLoading(false));
  }
  useEffect(load, [month]);

  return (
    <div className="card" style={{ padding: '20px 22px', marginTop: 16 }}>
      <div className="panel-head-row">
        <h3 style={{ fontSize: 15, color: 'var(--navy)' }}>Manifests — operating cost sheet</h3>
        <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>Click a manifest to enter airline, customs, hub &amp; other costs</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setMonth((m) => shiftMonthKey(m, -1))}>← Prev</button>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--navy)', minWidth: 140, textAlign: 'center' }}>{monthLabel(month)}</div>
        <button type="button" className="btn btn-outline btn-sm" disabled={month >= currentMonthKey()} onClick={() => setMonth((m) => shiftMonthKey(m, 1))}>Next →</button>
      </div>
      {loading ? <LoadingLogo size={30} /> : manifests.length === 0 ? (
        <p style={{ fontSize: 12.5, color: 'var(--slate)' }}>No manifests created in {monthLabel(month)}.</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Manifest</th><th>Date</th><th>Destination</th><th className="num">Orders</th><th className="num">Weight</th><th>Status</th></tr></thead>
            <tbody>
              {manifests.map((m) => {
                const overdue = (m._count?.partyInvoices ?? 0) === 0;
                return (
                  <tr key={m.id} style={{ cursor: 'pointer', background: overdue ? 'var(--danger-bg)' : undefined }} onClick={() => setOpenId(m.id)}>
                    <td className="mono" style={{ color: 'var(--cobalt)', fontWeight: 600 }}>{m.manifestNumber}</td>
                    <td>{new Date(m.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</td>
                    <td>{m.countryCode}</td>
                    <td className="num">{m._count?.orders ?? m.orderCount}</td>
                    <td className="num">{Number(m.totalWeightKg).toFixed(1)} kg</td>
                    <td>{overdue ? <span className="pill pill-danger">Overdue manifest</span> : <span className="pill pill-success">Costed</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {openId && <ManifestCostModal manifestId={openId} onClose={() => setOpenId(null)} onSaved={() => { setOpenId(null); load(); }} />}
    </div>
  );
}

let customCostSeq = 0;

function ManifestCostModal({ manifestId, onClose, onSaved }) {
  const [manifest, setManifest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({}); // { CATEGORY: { mode, value } }
  // Ad-hoc cost lines added via "+ Add cost" under Miscellaneous — each its
  // own PartyInvoice(category: MISC, customLabel: <label>) row server-side.
  // `key` is a local-only React key (never sent), separate from the
  // invoice id so a freshly-added, not-yet-saved row still has a stable key.
  const [customItems, setCustomItems] = useState([]); // [{ key, label, mode, value }]
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    client.get(`/admin/manifests/${manifestId}`).then(({ data }) => {
      const m = data.manifest;
      setManifest(m);
      const next = {};
      for (const cat of MANIFEST_COST_CATEGORIES) {
        const existing = m.partyInvoices?.find((pi) => pi.category === cat.key && !pi.customLabel);
        next[cat.key] = existing
          ? { mode: existing.costMode || cat.defaultMode, value: existing.costRate != null ? String(existing.costRate) : '' }
          : { mode: cat.defaultMode, value: cat.defaultValue };
      }
      setForm(next);
      setCustomItems(
        (m.partyInvoices || [])
          .filter((pi) => pi.category === 'MISC' && pi.customLabel)
          .map((pi) => ({ key: `c${customCostSeq++}`, label: pi.customLabel, mode: pi.costMode || 'FLAT', value: pi.costRate != null ? String(pi.costRate) : '' }))
      );
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [manifestId]);

  function updateField(key, patch) {
    setForm((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  }

  function addCustomItem() {
    setCustomItems((prev) => [...prev, { key: `c${customCostSeq++}`, label: '', mode: 'FLAT', value: '' }]);
  }
  function updateCustomItem(key, patch) {
    setCustomItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  }
  function removeCustomItem(key) {
    setCustomItems((prev) => prev.filter((it) => it.key !== key));
  }

  // Submit saves and closes the popup in one step (per the request this
  // came from) rather than staying open to show a "saved" state — the
  // manifest list re-fetches on close so the Overdue/Costed status there
  // reflects the save immediately.
  async function submit() {
    setSaving(true);
    setError('');
    try {
      const items = MANIFEST_COST_CATEGORIES.map((c) => ({ category: c.key, mode: form[c.key].mode, value: form[c.key].value }));
      for (const it of customItems) {
        const label = it.label.trim();
        if (!label) continue; // unlabeled rows are dropped silently rather than erroring
        items.push({ category: 'MISC', customLabel: label, mode: it.mode, value: it.value });
      }
      await client.post(`/admin/manifests/${manifestId}/costs`, { items });
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save operating costs.');
      setSaving(false);
    }
  }

  if (loading || !manifest) {
    return (
      <div className="modal-overlay open" onClick={onClose}>
        <div className="modal-box" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}><LoadingLogo size={40} /></div>
      </div>
    );
  }

  const weightKg = Number(manifest.totalWeightKg);
  const grossRevenue = grossRevenueOfOrders(manifest.orders);

  function amountForModeValue(mode, value) {
    const v = Number(value);
    if (!v) return 0;
    if (mode === 'PER_KG') return v * weightKg;
    if (mode === 'PERCENT') return (v / 100) * grossRevenue;
    return v;
  }
  function amountFor(key) {
    const f = form[key];
    return amountForModeValue(f?.mode, f?.value);
  }
  const operatingCost = MANIFEST_COST_CATEGORIES.reduce((sum, c) => sum + amountFor(c.key), 0)
    + customItems.reduce((sum, it) => sum + amountForModeValue(it.mode, it.value), 0);
  const airlineRatePerKg = weightKg > 0 ? amountFor('AIRLINE') / weightKg : 0;

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 680, maxHeight: '88vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 }}>
          <div>
            <h3>{manifest.manifestNumber}</h3>
            <p style={{ fontSize: 12.5, color: 'var(--slate-light)', marginTop: 4 }}>
              {manifest.hub?.name} → {manifest.countryCode} · {new Date(manifest.manifestDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
            </p>
          </div>
          <button onClick={onClose} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
        </div>

        <div style={{ display: 'flex', gap: 20, margin: '12px 0 16px', flexWrap: 'wrap' }}>
          {[['Orders', manifest.orders.length], ['Qty', manifest.totalQty], ['Weight', `${weightKg.toFixed(1)} kg`], ['Gross revenue', `₹${grossRevenue.toFixed(2)}`]].map(([lbl, val]) => (
            <div key={lbl}>
              <div style={{ fontSize: 10.5, color: 'var(--slate-light)', textTransform: 'uppercase', letterSpacing: '.03em' }}>{lbl}</div>
              <div className="num" style={{ fontWeight: 700, color: 'var(--navy)' }}>{val}</div>
            </div>
          ))}
        </div>

        <div className="table-wrap" style={{ marginBottom: 18, maxHeight: 200, overflowY: 'auto' }}>
          <table className="data-table">
            <thead><tr><th>Order</th><th>Receiver</th><th className="num">Qty</th><th className="num">Weight</th><th className="num">Revenue</th><th className="num">Alloc. cost</th><th className="num">Profit/Loss</th></tr></thead>
            <tbody>
              {manifest.orders.map((o) => {
                const orderWeight = Number(o.chargeableWeightKg);
                const orderRevenue = Number(o.grandTotal) - Number(o.taxTotal) + Number(o.discountTotal);
                // Each order's slice of the live (not-yet-saved) operating
                // cost total, by its own share of the manifest's weight —
                // same split the backend uses to attribute branch costs
                // (see computeBranchCosts), shown here live as you edit
                // the form so the per-order P&L updates before you submit.
                const orderCostShare = weightKg > 0 ? operatingCost * (orderWeight / weightKg) : 0;
                const orderProfit = orderRevenue - orderCostShare;
                return (
                  <tr key={o.id}>
                    <td className="mono">{o.orderNumber}</td>
                    <td>{o.receiverAddress?.contactName}</td>
                    <td className="num">{o.qty}</td>
                    <td className="num">{orderWeight.toFixed(2)} kg</td>
                    <td className="num">₹{orderRevenue.toFixed(2)}</td>
                    <td className="num">₹{orderCostShare.toFixed(2)}</td>
                    <td className="num" style={{ color: orderProfit >= 0 ? 'var(--success)' : 'var(--danger)', fontWeight: 600 }}>₹{orderProfit.toFixed(2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <h4 style={{ fontSize: 13, marginBottom: 10 }}>Operating costs</h4>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 16 }}>
          {MANIFEST_COST_CATEGORIES.map((cat) => {
            const f = form[cat.key] || { mode: cat.defaultMode, value: '' };
            const amount = amountFor(cat.key);
            return (
              <div key={cat.key} className="cost-row" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div className="cost-row-label" style={{ width: 150, flex: 'none', fontSize: 13, fontWeight: 600 }}>{cat.label}</div>
                <input
                  className="input cost-row-input" type="number" min="0" step="0.01"
                  placeholder={cat.defaultValue ? undefined : 'INR'}
                  value={f.value}
                  onChange={(e) => updateField(cat.key, { value: e.target.value })}
                  style={{ flex: '1 1 100px', minWidth: 90 }}
                />
                <select className="select cost-row-select" value={f.mode} onChange={(e) => updateField(cat.key, { mode: e.target.value })} style={{ width: 120, flex: 'none' }}>
                  <option value="FLAT">₹ flat</option>
                  <option value="PER_KG">₹ / kg</option>
                  <option value="PERCENT">% of revenue</option>
                </select>
                <div className="num cost-row-amount" style={{ width: 120, flex: 'none', textAlign: 'right', fontSize: 12.5, color: 'var(--slate)' }}>
                  = ₹{amount.toFixed(2)}
                  {cat.key === 'AIRLINE' && weightKg > 0 && <div style={{ fontSize: 10.5, color: 'var(--slate-light)' }}>₹{airlineRatePerKg.toFixed(2)}/kg</div>}
                </div>
              </div>
            );
          })}

          {customItems.map((it) => {
            const amount = amountForModeValue(it.mode, it.value);
            return (
              <div key={it.key} className="cost-row" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <input
                  className="input cost-row-label" type="text" placeholder="Cost label"
                  value={it.label}
                  onChange={(e) => updateCustomItem(it.key, { label: e.target.value })}
                  style={{ width: 150, flex: 'none', fontSize: 13, fontWeight: 600 }}
                />
                <input
                  className="input cost-row-input" type="number" min="0" step="0.01" placeholder="INR"
                  value={it.value}
                  onChange={(e) => updateCustomItem(it.key, { value: e.target.value })}
                  style={{ flex: '1 1 100px', minWidth: 90 }}
                />
                <select className="select cost-row-select" value={it.mode} onChange={(e) => updateCustomItem(it.key, { mode: e.target.value })} style={{ width: 120, flex: 'none' }}>
                  <option value="FLAT">₹ flat</option>
                  <option value="PER_KG">₹ / kg</option>
                  <option value="PERCENT">% of revenue</option>
                </select>
                <div className="num cost-row-amount" style={{ width: 90, flex: 'none', textAlign: 'right', fontSize: 12.5, color: 'var(--slate)' }}>= ₹{amount.toFixed(2)}</div>
                <button
                  type="button" onClick={() => removeCustomItem(it.key)}
                  style={{ background: 'none', border: 'none', color: 'var(--danger)', fontSize: 16, cursor: 'pointer', flex: 'none', width: 24 }}
                  title="Remove this cost line"
                >✕</button>
              </div>
            );
          })}

          <button type="button" className="btn btn-outline btn-sm" onClick={addCustomItem} style={{ alignSelf: 'flex-start' }}>+ Add cost</button>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--line-2)', paddingTop: 14, marginBottom: 14, flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontSize: 10.5, color: 'var(--slate-light)', textTransform: 'uppercase', letterSpacing: '.03em' }}>Total operating cost</div>
            <div className="num" style={{ fontSize: 20, fontWeight: 700, color: 'var(--coral)' }}>₹{operatingCost.toFixed(2)}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 10.5, color: 'var(--slate-light)', textTransform: 'uppercase', letterSpacing: '.03em' }}>Gross revenue</div>
            <div className="num" style={{ fontSize: 20, fontWeight: 700, color: 'var(--navy)' }}>₹{grossRevenue.toFixed(2)}</div>
          </div>
        </div>

        {error && <div className="error-text" style={{ marginBottom: 10 }}>{error}</div>}
        <div style={{ display: 'flex', gap: 10 }}>
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" style={{ flex: 1 }} disabled={saving} onClick={submit}>{saving ? 'Submitting…' : 'Submit'}</button>
        </div>
      </div>
    </div>
  );
}

function AccountsPanel() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const hasAssetsAccess = isAdmin || !!user?.allowedPages?.includes('assets');
  // Empty allowedAccountsTabs = no restriction (every tab visible) — same
  // "open by default" convention as allowedOrderTabs.
  const allowedAccountsTabs = user?.allowedAccountsTabs || [];
  const canSeeAccountsTab = (key) => isAdmin || allowedAccountsTabs.length === 0 || allowedAccountsTabs.includes(key);
  const [subTab, setSubTab] = useState(() => (canSeeAccountsTab('overview') ? 'overview' : ACCOUNTS_TAB_PERM_KEYS.find(canSeeAccountsTab) || 'overview'));
  const [orders, setOrders] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [q, setQ] = useState('');
  const debouncedQ = useDebouncedValue(q);
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState(null);
  const [detailOrder, setDetailOrder] = useState(null);
  const [commentOrder, setCommentOrder] = useState(null);
  const now = useState(() => new Date())[0];
  const [fromDate, setFromDate] = useState(isoDate(monthStart(now)));
  const [toDate, setToDate] = useState(isoDate(monthEnd(now)));
  const seqRef = useRef(0);

  async function openDetail(id) {
    const { data } = await client.get(`/orders/${id}`);
    setDetailOrder(data.order);
  }

  function load(silent) {
    if (!silent) setLoading(true);
    const seq = ++seqRef.current;
    const params = { q: q || undefined, page, pageSize, from: fromDate || undefined, to: toDate || undefined, notStatus: 'UNFINISHED,CANCELLED', withProfitLoss: 1 };
    Promise.all([
      client.get('/orders', { params }),
      client.get('/orders/summary', { params }),
    ]).then(([ordersRes, summaryRes]) => {
      if (seq !== seqRef.current) return;
      setOrders(ordersRes.data.orders);
      setTotal(ordersRes.data.total);
      setSummary(summaryRes.data);
      setLoading(false);
    }).catch(() => { if (seq === seqRef.current) setLoading(false); });
  }
  useEffect(() => { setPage(1); }, [debouncedQ]);

  useEffect(() => {
    load();
    const interval = setInterval(() => load(true), 30 * 1000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, fromDate, toDate, debouncedQ]);

  function changePageSize(size) {
    setPageSize(size);
    setPage(1);
  }

  function search(e) {
    e.preventDefault();
    setPage(1);
    load();
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div>
      <h1 className="h-lg" style={{ marginBottom: 16 }}>Accounts</h1>

      <div className="dash-tabs" style={{ marginBottom: 16 }}>
        {canSeeAccountsTab('overview') && <button className={`dash-tab ${subTab === 'overview' ? 'active' : ''}`} onClick={() => setSubTab('overview')}>Overview</button>}
        {canSeeAccountsTab('bookings') && <button className={`dash-tab ${subTab === 'bookings' ? 'active' : ''}`} onClick={() => setSubTab('bookings')}>Bookings</button>}
        {canSeeAccountsTab('receivable') && <button className={`dash-tab ${subTab === 'receivable' ? 'active' : ''}`} onClick={() => setSubTab('receivable')}>Receivable</button>}
        {canSeeAccountsTab('payable') && <button className={`dash-tab ${subTab === 'payable' ? 'active' : ''}`} onClick={() => setSubTab('payable')}>Payable</button>}
        {canSeeAccountsTab('salary') && <button className={`dash-tab ${subTab === 'salary' ? 'active' : ''}`} onClick={() => setSubTab('salary')}>Salary</button>}
        {hasAssetsAccess && (
          <button className={`dash-tab ${subTab === 'assets' ? 'active' : ''}`} onClick={() => setSubTab('assets')}>Assets</button>
        )}
      </div>

      {subTab === 'overview' && canSeeAccountsTab('overview') && <AccountsOverviewPanel />}

      {subTab === 'bookings' && canSeeAccountsTab('bookings') && (
        <>
          <div className="card date-toolbar" style={{ marginBottom: 16, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, color: 'var(--slate)', fontWeight: 600 }}>Showing bookings from</span>
            <input className="input" type="date" value={fromDate} max={toDate} onChange={(e) => { setPage(1); setFromDate(e.target.value > toDate ? toDate : e.target.value); }} />
            <span style={{ fontSize: 12.5, color: 'var(--slate)' }}>to</span>
            <input className="input" type="date" value={toDate} min={fromDate} onChange={(e) => { setPage(1); setToDate(e.target.value < fromDate ? fromDate : e.target.value); }} />
          </div>

          {summary && (
            <div className="stat-grid" style={{ marginBottom: 20 }}>
              <Stat label="Total bookings" value={summary.totalBookings} />
              <Stat label="Total paid" value={`₹${Number(summary.totalPaid).toFixed(2)}`} />
              <Stat label="Total to pay" value={`₹${Number(summary.totalDue).toFixed(2)}`} />
              <Stat label="Total credit owed" value={`₹${Number(summary.totalCredit).toFixed(2)}`} />
            </div>
          )}

          <div className="dash-toolbar">
            <form className="search-box" onSubmit={search}>
              🔍<input placeholder="Search order ID, city…" value={q} onChange={(e) => setQ(e.target.value)} />
            </form>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
              <select className="select" style={{ fontSize: 13, padding: '4px 32px 4px 8px', width: 'auto' }} value={pageSize} onChange={(e) => changePageSize(Number(e.target.value))}>
                <option value={20}>20 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
                <option value={500}>500 / page</option>
              </select>
              <div className="pager">
                <span>{total} booking{total === 1 ? '' : 's'}</span>
                <button type="button" className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>‹</button>
                <span className="mono" style={{ fontSize: 13 }}>{page} / {pageCount}</span>
                <button type="button" className="btn btn-outline btn-sm" disabled={page >= pageCount} onClick={() => setPage((p) => p + 1)}>›</button>
              </div>
            </div>
          </div>

          {loading ? <LoadingLogo /> : (
            <div className="table-wrap">
              <div className="t-row t-head accounts-row">
                <div>Order ID</div><div>Invoice #</div><div>From Address</div><div>Paid / To pay</div><div>Payment reference</div><div>P/L</div><div>Comment</div>
              </div>
              {orders.map((o) => {
                const { amountPaid, due } = paidAndDue(o);
                const hasRazorpayRef = o.payment?.provider === 'razorpay' && o.payment?.providerPaymentId;
                return (
                  <div className={`t-row accounts-row${o.manualPaymentMarkedAt ? ' manual-paid' : ''}`} key={o.id}>
                    <button className="t-oid" onClick={() => openDetail(o.id)}>{o.orderNumber}</button>
                    <div className="mono">{o.invoiceNumber || '—'}</div>
                    <div>{o.senderAddress?.city}, {o.senderAddress?.countryCode}</div>
                    <div>
                      <div style={{ color: 'var(--success)', fontWeight: 700, fontSize: 13 }}>Paid ₹{amountPaid.toFixed(2)}</div>
                      {due > 0 ? (
                        <div style={{ color: 'var(--danger)', fontSize: 12 }}>To pay ₹{due.toFixed(2)}</div>
                      ) : due < 0 ? (
                        <div style={{ color: 'var(--slate)', fontSize: 12 }}>Credit ₹{Math.abs(due).toFixed(2)}</div>
                      ) : null}
                    </div>
                    <div>
                      {o.payment?.status && (
                        <span className={`pill ${PAYMENT_STATUS_PILL[o.payment.status] || 'pill-navy'}`} style={{ fontSize: 10.5, display: 'inline-block', marginBottom: 4 }}>
                          {PAYMENT_STATUS_LABEL[o.payment.status] || o.payment.status}
                        </span>
                      )}
                      {hasRazorpayRef ? (
                        <>
                          <div className="mono" style={{ fontSize: 11 }}>{o.payment.providerPaymentId}</div>
                          <a href={`https://dashboard.razorpay.com/app/payments/${o.payment.providerPaymentId}`} target="_blank" rel="noreferrer" style={{ fontSize: 11, color: 'var(--cobalt)', fontWeight: 600 }}>View in Razorpay ↗</a>
                        </>
                      ) : (
                        <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>{o.payment ? 'No Razorpay reference' : '—'}</span>
                      )}
                    </div>
                    <div>
                      {o.profitLoss == null ? (
                        <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>Not costed</span>
                      ) : (
                        <span className="num" style={{ fontWeight: 700, fontSize: 13, color: o.profitLoss >= 0 ? 'var(--success)' : 'var(--danger)' }}>₹{o.profitLoss.toFixed(2)}</span>
                      )}
                    </div>
                    <div><button className="btn btn-outline btn-sm" onClick={() => setCommentOrder(o)}>View</button></div>
                  </div>
                );
              })}
              {orders.length === 0 && <div style={{ padding: 24, textAlign: 'center', color: 'var(--slate-light)' }}>No bookings yet.</div>}
            </div>
          )}

          {detailOrder && <OrderDetailModal order={detailOrder} onClose={() => setDetailOrder(null)} canViewPaymentRefs />}
          {commentOrder && <OrderCommentsModal order={commentOrder} onClose={() => setCommentOrder(null)} />}
        </>
      )}

      <Suspense fallback={<LoadingLogo />}>
        {subTab === 'receivable' && canSeeAccountsTab('receivable') && <PartyInvoicesPanel direction="RECEIVABLE" isAdmin={isAdmin} />}
        {subTab === 'payable' && canSeeAccountsTab('payable') && <PartyInvoicesPanel direction="PAYABLE" isAdmin={isAdmin} />}
        {subTab === 'salary' && canSeeAccountsTab('salary') && <SalaryPanel />}
        {subTab === 'assets' && hasAssetsAccess && <AssetsPanel />}
      </Suspense>
    </div>
  );
}

function InventoryPanel() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ name: '', unit: 'pcs', quantity: '', lowStockThreshold: '' });
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editQty, setEditQty] = useState('');
  const [showValidationInventory, setShowValidationInventory] = useState(false);
  const inventoryFormRef = useRef(null);

  function load(silent) {
    if (!silent) setLoading(true);
    client.get('/inventory').then(({ data }) => { setItems(data.items); setLoading(false); }).catch(() => setLoading(false));
  }
  useEffect(() => {
    load();
    const interval = setInterval(() => load(true), 30 * 1000);
    return () => clearInterval(interval);
  }, []);

  async function addItem(e) {
    e.preventDefault();
    if (!inventoryFormRef.current.checkValidity()) {
      setShowValidationInventory(true);
      const firstInvalid = inventoryFormRef.current.querySelector(':invalid');
      firstInvalid?.focus();
      firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setAdding(true);
    setError('');
    try {
      await client.post('/inventory', {
        name: form.name,
        unit: form.unit,
        quantity: Number(form.quantity) || 0,
        lowStockThreshold: form.lowStockThreshold || undefined,
      });
      setForm({ name: '', unit: 'pcs', quantity: '', lowStockThreshold: '' });
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not add this item.');
    } finally {
      setAdding(false);
    }
  }

  function startEdit(item) {
    setEditingId(item.id);
    setEditQty(String(item.quantity));
  }

  async function saveQty(id) {
    const { data } = await client.patch(`/inventory/${id}`, { quantity: Number(editQty) || 0 });
    setItems((prev) => prev.map((it) => (it.id === id ? data.item : it)));
    setEditingId(null);
  }

  async function remove(id) {
    if (!confirm('Delete this inventory item? This cannot be undone.')) return;
    await client.delete(`/inventory/${id}`);
    setItems((prev) => prev.filter((it) => it.id !== id));
  }

  return (
    <div>
      <h1 className="h-lg" style={{ marginBottom: 16 }}>Inventory</h1>

      <div className="card" style={{ padding: 20, marginBottom: 24 }}>
        <h4 style={{ marginBottom: 12, color: 'var(--navy)' }}>Add an item</h4>
        <form ref={inventoryFormRef} noValidate onSubmit={addItem} className={showValidationInventory ? 'validate-shown' : ''} style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 10, alignItems: 'end' }}>
          <div className="field">
            <label>Name <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <input className="input" placeholder="e.g. Heavy-duty cardboard" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="field">
            <label>Unit</label>
            <input className="input" placeholder="boxes, rolls, pcs…" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
          </div>
          <div className="field">
            <label>Quantity</label>
            <input className="input" type="number" min="0" placeholder="0" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
          </div>
          <div className="field">
            <label>Low-stock alert below</label>
            <input className="input" type="number" min="0" placeholder="Optional" value={form.lowStockThreshold} onChange={(e) => setForm({ ...form, lowStockThreshold: e.target.value })} />
          </div>
          <button className="btn btn-primary btn-sm" disabled={adding}>{adding ? 'Adding…' : 'Add item'}</button>
        </form>
        {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
      </div>

      {loading ? <LoadingLogo /> : (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Name</th><th>Unit</th><th>Quantity</th><th>Last updated by</th><th></th></tr></thead>
            <tbody>
              {items.map((it) => {
                const low = it.lowStockThreshold != null && it.quantity <= it.lowStockThreshold;
                return (
                  <tr key={it.id}>
                    <td>{it.name}</td>
                    <td>{it.unit}</td>
                    <td>
                      {editingId === it.id ? (
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <input className="input" type="number" min="0" style={{ width: 90, padding: '6px 8px' }} value={editQty} onChange={(e) => setEditQty(e.target.value)} autoFocus />
                          <button className="btn btn-primary btn-sm" onClick={() => saveQty(it.id)}>Save</button>
                          <button className="btn btn-outline btn-sm" onClick={() => setEditingId(null)}>Cancel</button>
                        </div>
                      ) : (
                        <span
                          style={{ cursor: 'pointer', fontWeight: 700, color: low ? 'var(--danger)' : 'var(--ink)' }}
                          onClick={() => startEdit(it)}
                          title="Click to update quantity"
                        >
                          {it.quantity} {low && '⚠️'}
                        </span>
                      )}
                    </td>
                    <td style={{ fontSize: 12.5, color: 'var(--slate-light)' }}>{it.updatedBy?.fullName || '—'}</td>
                    <td><button className="btn btn-outline btn-sm" onClick={() => remove(it.id)}>Delete</button></td>
                  </tr>
                );
              })}
              {items.length === 0 && (
                <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '24px 0' }}>No inventory items yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const EMPTY_RATE_FORM = { id: null, serviceId: '', fromZoneId: '', zoneId: '', weightFromKg: '', weightToKg: '', basePrice: '', perKgOverage: '', currency: 'INR', transitDaysMin: '', transitDaysMax: '' };

// A rate card only carries a destination Zone (e.g. "AUSTRALIA_2",
// "GB1_METRO") — never a country directly — and one country can span
// several zone tiers (metro/urban/rural etc), including leftover zones
// from an earlier naming scheme (see the "onlyMapped" note on `load`
// above). Group by the zone code's prefix so the admin sees one box per
// destination country instead of one long flat list. Order matters only
// where one prefix is a substring of another possible match (kept apart
// here so each still resolves to the right country either way).
const ZONE_COUNTRY_PREFIXES = [
  ['AUSTRALIA', 'Australia'],
  ['NEW_ZEALAND', 'New Zealand'],
  ['NZ', 'New Zealand'],
  ['CANADA', 'Canada'],
  ['CA', 'Canada'],
  ['USA', 'United States'],
  ['US', 'United States'],
  ['GB', 'United Kingdom'],
  ['SIN', 'Singapore'],
  ['EAST_MALAYSIA', 'Malaysia'],
  ['MY', 'Malaysia'],
  ['DE', 'Germany'],
  ['ZA', 'South Africa'],
  ['SWITZERLAND', 'Switzerland'],
  ['AUSTRIA', 'Austria'],
  ['POLAND', 'Poland'],
];
function zoneCountryName(zoneCode) {
  const hit = ZONE_COUNTRY_PREFIXES.find(([prefix]) => zoneCode.startsWith(prefix));
  return hit ? hit[1] : 'Other';
}

// One inline "type an amount, Add or Reduce" control — used twice per
// country box (base price, overage), each wired to bump every bracket in
// that country by the same amount at once instead of editing rows one by one.
function RateBulkAdjust({ label, value, onChange, onAdd, onReduce, busy }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <label style={{ fontSize: 12, color: 'var(--slate)', fontWeight: 600, whiteSpace: 'nowrap' }}>{label}</label>
      <input
        className="input"
        type="number"
        step="0.01"
        min="0"
        placeholder="Amount"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{ width: 90, padding: '6px 8px', fontSize: 12.5 }}
        disabled={busy}
      />
      <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={onAdd}>+ Add</button>
      <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={onReduce}>− Reduce</button>
    </div>
  );
}

// Document Express and Pickup Booking aren't priced via weight/zone rate
// brackets (Document is retired, Pickup is priced by staff at collection) —
// hidden from "Add a rate bracket", but kept selectable if a bracket for one
// of them is already being edited so its service isn't silently reassigned.
const RATE_BRACKET_EXCLUDED_SERVICE_CODES = ['DOCUMENTS', 'PICKUP'];

function RatesPanel() {
  const [subTab, setSubTab] = useState('rates');
  const [zones, setZones] = useState([]);
  const [originZones, setOriginZones] = useState([]);
  const [services, setServices] = useState([]);
  const [rateCards, setRateCards] = useState([]);
  const [form, setForm] = useState(EMPTY_RATE_FORM);
  const [showValidationRate, setShowValidationRate] = useState(false);
  const rateFormRef = useRef(null);
  // Per-country "bump every bracket by X" amounts, keyed by country name
  // then field (basePrice/perKgOverage) — separate from the single-bracket
  // add/edit form above, which only ever touches one row at a time.
  const [bulkAmounts, setBulkAmounts] = useState({});
  const [bulkBusyKey, setBulkBusyKey] = useState(null);

  function getBulkAmount(country, field) {
    return bulkAmounts[country]?.[field] ?? '';
  }
  function setBulkAmount(country, field, value) {
    setBulkAmounts((prev) => ({ ...prev, [country]: { ...prev[country], [field]: value } }));
  }

  // Re-posts every bracket in this country's table with just `field`
  // shifted by +/-amount — reuses the same upsert endpoint a single-row
  // edit already goes through, just looped across the whole group.
  async function bulkAdjustRates(country, cards, field, sign) {
    const amount = Number(getBulkAmount(country, field));
    if (!amount || amount <= 0) return;
    const fieldLabel = field === 'basePrice' ? 'base price' : 'overage';
    const verb = sign > 0 ? 'Increase' : 'Decrease';
    if (!confirm(`${verb} ${fieldLabel} by ₹${amount} for all ${cards.length} bracket${cards.length === 1 ? '' : 's'} in ${country}?`)) return;
    const busyKey = `${country}:${field}`;
    setBulkBusyKey(busyKey);
    try {
      await Promise.all(cards.map((r) => client.post('/admin/rate-cards', {
        id: r.id,
        serviceId: r.serviceId,
        fromZoneId: r.fromZoneId || null,
        zoneId: r.zoneId,
        weightFromKg: r.weightFromKg,
        weightToKg: r.weightToKg,
        basePrice: field === 'basePrice' ? Math.max(0, Number(r.basePrice) + sign * amount) : r.basePrice,
        perKgOverage: field === 'perKgOverage' ? Math.max(0, Number(r.perKgOverage) + sign * amount) : r.perKgOverage,
        currency: r.currency,
        transitDaysMin: r.transitDaysMin,
        transitDaysMax: r.transitDaysMax,
      })));
      setBulkAmount(country, field, '');
      load();
    } finally {
      setBulkBusyKey(null);
    }
  }

  function load() {
    // onlyMapped: the "To zone" picker should only offer zones the current
    // Total Zones - Zones file actually assigns postcodes to — otherwise it
    // fills up with stale zones left behind by an earlier source-file
    // naming scheme that no customer postcode can resolve to anymore.
    // Existing rate cards on those stale zones still display fine (the
    // rate-cards table gets its zone info straight from /admin/rate-cards,
    // not from this list) — this only narrows what you can pick for new ones.
    client.get('/admin/zones', { params: { onlyMapped: '1' } }).then(({ data }) => setZones(data.zones));
    client.get('/admin/zones', { params: { kind: 'origin' } }).then(({ data }) => setOriginZones(data.zones));
    client.get('/admin/services').then(({ data }) => setServices(data.services));
    client.get('/admin/rate-cards').then(({ data }) => setRateCards(data.rateCards));
  }
  useEffect(() => {
    load();
    const interval = setInterval(load, 30 * 1000);
    return () => clearInterval(interval);
  }, []);

  async function submit(e) {
    e.preventDefault();
    if (!rateFormRef.current.checkValidity()) {
      setShowValidationRate(true);
      const firstInvalid = rateFormRef.current.querySelector(':invalid');
      firstInvalid?.focus();
      firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    await client.post('/admin/rate-cards', { ...form, fromZoneId: form.fromZoneId || null });
    setForm(EMPTY_RATE_FORM);
    load();
  }

  function startEdit(r) {
    setForm({
      id: r.id,
      serviceId: r.serviceId,
      fromZoneId: r.fromZoneId || '',
      zoneId: r.zoneId,
      weightFromKg: String(r.weightFromKg),
      weightToKg: String(r.weightToKg),
      basePrice: String(r.basePrice),
      perKgOverage: String(r.perKgOverage),
      currency: r.currency,
      transitDaysMin: r.transitDaysMin === null || r.transitDaysMin === undefined ? '' : String(r.transitDaysMin),
      transitDaysMax: r.transitDaysMax === null || r.transitDaysMax === undefined ? '' : String(r.transitDaysMax),
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function cancelEdit() {
    setForm(EMPTY_RATE_FORM);
  }

  async function remove(id) {
    if (!confirm('Delete this rate bracket?')) return;
    await client.delete(`/admin/rate-cards/${id}`);
    if (form.id === id) setForm(EMPTY_RATE_FORM);
    load();
  }

  return (
    <div>
      <h1 className="h-lg" style={{ marginBottom: 16 }}>Pricing</h1>

      <div className="dash-tabs" style={{ marginBottom: 16 }}>
        <button className={`dash-tab ${subTab === 'rates' ? 'active' : ''}`} onClick={() => setSubTab('rates')}>Pricing</button>
        <button className={`dash-tab ${subTab === 'zones' ? 'active' : ''}`} onClick={() => setSubTab('zones')}>Zones</button>
        <button className={`dash-tab ${subTab === 'postcode-zone' ? 'active' : ''}`} onClick={() => setSubTab('postcode-zone')}>Postcode → Zone</button>
        <button className={`dash-tab ${subTab === 'airports' ? 'active' : ''}`} onClick={() => setSubTab('airports')}>Airports</button>
        <button className={`dash-tab ${subTab === 'postcodes' ? 'active' : ''}`} onClick={() => setSubTab('postcodes')}>Postcodes</button>
      </div>

      {subTab === 'rates' && (
        <>
      <div className="card" style={{ padding: 20, marginBottom: 24 }}>
        <h4 style={{ marginBottom: 12, color: 'var(--navy)' }}>{form.id ? 'Edit rate bracket' : 'Add a rate bracket'}</h4>
        <form ref={rateFormRef} noValidate onSubmit={submit} className={showValidationRate ? 'validate-shown' : ''} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px,1fr))', gap: 10, alignItems: 'end' }}>
          <div className="field">
            <label>Service <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <select className="select" required value={form.serviceId} onChange={(e) => setForm({ ...form, serviceId: e.target.value })}>
              <option value="">—</option>
              {services
                .filter((s) => !RATE_BRACKET_EXCLUDED_SERVICE_CODES.includes(s.code) || s.id === form.serviceId)
                .map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label>From zone <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <select className="select" required value={form.fromZoneId} onChange={(e) => setForm({ ...form, fromZoneId: e.target.value })}>
              <option value="">—</option>
              {originZones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label>To zone <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <select className="select" required value={form.zoneId} onChange={(e) => setForm({ ...form, zoneId: e.target.value })}>
              <option value="">—</option>
              {zones.map((z) => <option key={z.id} value={z.id}>{z.code}</option>)}
            </select>
          </div>
          <div className="field"><label>From kg <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label><input className="input" type="number" step="0.01" required value={form.weightFromKg} onChange={(e) => setForm({ ...form, weightFromKg: e.target.value })} /></div>
          <div className="field"><label>To kg <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label><input className="input" type="number" step="0.01" required value={form.weightToKg} onChange={(e) => setForm({ ...form, weightToKg: e.target.value })} /></div>
          <div className="field"><label>Base price <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label><input className="input" type="number" step="0.01" required value={form.basePrice} onChange={(e) => setForm({ ...form, basePrice: e.target.value })} /></div>
          <div className="field"><label>₹/kg overage <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label><input className="input" type="number" step="0.01" required value={form.perKgOverage} onChange={(e) => setForm({ ...form, perKgOverage: e.target.value })} /></div>
          <div className="field"><label>Delivery days from <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label><input className="input" type="number" step="1" min="0" required value={form.transitDaysMin} onChange={(e) => setForm({ ...form, transitDaysMin: e.target.value })} /></div>
          <div className="field"><label>Delivery days to <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label><input className="input" type="number" step="1" min="0" required value={form.transitDaysMax} onChange={(e) => setForm({ ...form, transitDaysMax: e.target.value })} /></div>
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 10 }}>
            <button className="btn btn-primary btn-sm">{form.id ? 'Update bracket' : 'Add bracket'}</button>
            {form.id && <button type="button" className="btn btn-outline btn-sm" onClick={cancelEdit}>Cancel</button>}
          </div>
        </form>
      </div>

      {rateCards.length === 0 ? (
        <div className="empty-state card"><p>No rate brackets yet.</p></div>
      ) : (
        Object.entries(
          rateCards.reduce((acc, r) => {
            const country = zoneCountryName(r.zone.code);
            (acc[country] ||= []).push(r);
            return acc;
          }, {})
        )
          .sort(([a], [b]) => (a === 'Other' ? 1 : b === 'Other' ? -1 : a.localeCompare(b)))
          .map(([country, cards]) => (
            <div className="card" key={country} style={{ padding: 0, marginBottom: 20, overflow: 'hidden' }}>
              <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--line-2)', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
                <h4 style={{ margin: 0, color: 'var(--navy)' }}>
                  {country} <span style={{ fontWeight: 400, color: 'var(--slate-light)', fontSize: 12.5 }}>· {cards.length} bracket{cards.length === 1 ? '' : 's'}</span>
                </h4>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
                  <RateBulkAdjust
                    label="Base price"
                    value={getBulkAmount(country, 'basePrice')}
                    onChange={(v) => setBulkAmount(country, 'basePrice', v)}
                    onAdd={() => bulkAdjustRates(country, cards, 'basePrice', 1)}
                    onReduce={() => bulkAdjustRates(country, cards, 'basePrice', -1)}
                    busy={bulkBusyKey === `${country}:basePrice`}
                  />
                  <RateBulkAdjust
                    label="Overage"
                    value={getBulkAmount(country, 'perKgOverage')}
                    onChange={(v) => setBulkAmount(country, 'perKgOverage', v)}
                    onAdd={() => bulkAdjustRates(country, cards, 'perKgOverage', 1)}
                    onReduce={() => bulkAdjustRates(country, cards, 'perKgOverage', -1)}
                    busy={bulkBusyKey === `${country}:perKgOverage`}
                  />
                </div>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Service</th><th>From zone</th><th>To zone</th><th>Weight range</th><th>Base price</th><th>Overage ₹/kg</th><th>Delivery days</th><th></th></tr></thead>
                  <tbody>
                    {cards.map((r) => (
                      <tr key={r.id}>
                        <td>{r.service.name}</td>
                        <td>{r.fromZone ? r.fromZone.name : <span style={{ color: 'var(--slate-light)' }}>Any</span>}</td>
                        <td>{r.zone.code}</td>
                        <td>{r.weightFromKg} – {r.weightToKg} kg</td>
                        <td>₹{Number(r.basePrice).toFixed(2)}</td>
                        <td>₹{Number(r.perKgOverage).toFixed(2)}</td>
                        <td>{r.transitDaysMin != null && r.transitDaysMax != null ? `${r.transitDaysMin}-${r.transitDaysMax}` : <span style={{ color: 'var(--slate-light)' }}>Service default</span>}</td>
                        <td style={{ display: 'flex', gap: 8 }}>
                          <button className="btn btn-outline btn-sm" onClick={() => startEdit(r)}>Edit</button>
                          <button className="btn btn-outline btn-sm" onClick={() => remove(r.id)}>Delete</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))
      )}
        </>
      )}

      {subTab === 'zones' && <ZonesCard />}
      {subTab === 'postcode-zone' && <PostcodeZoneCard />}
      {subTab === 'airports' && <AirportsCard />}
      {subTab === 'postcodes' && <PostcodeSuggestionsCard />}
    </div>
  );
}

const EMPTY_ZONE_FORM = { code: '', name: '', kind: 'destination' };

// Pricing zones (both "destination" — customer-facing shipping zones used
// by rate cards above — and "origin" — domestic pickup-postcode
// classification). Kind is set once at creation and isn't editable after
// (see admin.controller.js's updateZone), since reclassifying an
// already-mapped zone would silently break whatever rate cards/postcode
// mappings already point at it.
function ZonesCard() {
  const [zones, setZones] = useState(null);
  const [form, setForm] = useState(EMPTY_ZONE_FORM);
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({ code: '', name: '' });
  const [error, setError] = useState('');
  const [showValidationZone, setShowValidationZone] = useState(false);
  const zoneFormRef = useRef(null);

  function load() {
    Promise.all([
      client.get('/admin/zones', { params: { kind: 'destination' } }),
      client.get('/admin/zones', { params: { kind: 'origin' } }),
    ]).then(([dest, orig]) => {
      setZones([...dest.data.zones.map((z) => ({ ...z, kind: 'destination' })), ...orig.data.zones.map((z) => ({ ...z, kind: 'origin' }))]);
    });
  }
  useEffect(load, []);

  async function create(e) {
    e.preventDefault();
    setError('');
    if (!zoneFormRef.current.checkValidity()) {
      setShowValidationZone(true);
      const firstInvalid = zoneFormRef.current.querySelector(':invalid');
      firstInvalid?.focus();
      firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    try {
      await client.post('/admin/zones', form);
      setForm(EMPTY_ZONE_FORM);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create zone.');
    }
  }

  function startEdit(z) {
    setEditingId(z.id);
    setEditForm({ code: z.code, name: z.name });
    setError('');
  }

  async function save(id) {
    try {
      await client.patch(`/admin/zones/${id}`, editForm);
      setEditingId(null);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save.');
    }
  }

  async function remove(id) {
    if (!confirm('Delete this zone?')) return;
    try {
      await client.delete(`/admin/zones/${id}`);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to delete.');
    }
  }

  return (
    <div className="card" style={{ padding: 20, marginTop: 24 }}>
      <h3 style={{ fontSize: 15, marginBottom: 4 }}>Zones</h3>
      <p style={{ fontSize: 12, color: 'var(--slate-light)', marginBottom: 14 }}>
        Destination zones (customer-facing shipping zones, used by rate brackets above) and origin zones (domestic pickup-postcode classification).
      </p>
      <form ref={zoneFormRef} noValidate onSubmit={create} className={showValidationZone ? 'validate-shown' : ''} style={{ display: 'flex', gap: 10, alignItems: 'end', marginBottom: 14, flexWrap: 'wrap' }}>
        <div className="field" style={{ maxWidth: 140 }}>
          <label>Code<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label>
          <input className="input" required placeholder="ZONE_A" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
        </div>
        <div className="field" style={{ flex: 1, minWidth: 180 }}>
          <label>Name<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label>
          <input className="input" required placeholder="Zone A — Asia Pacific" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div className="field" style={{ maxWidth: 160 }}>
          <label>Kind</label>
          <select className="select" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
            <option value="destination">Destination</option>
            <option value="origin">Origin</option>
          </select>
        </div>
        <button className="btn btn-primary btn-sm">Add zone</button>
      </form>
      {!zones ? <LoadingLogo /> : (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Code</th><th>Name</th><th>Kind</th><th></th></tr></thead>
            <tbody>
              {zones.map((z) => (
                <tr key={z.id}>
                  {editingId === z.id ? (
                    <>
                      <td><input className="input" style={{ padding: '4px 8px' }} value={editForm.code} onChange={(e) => setEditForm({ ...editForm, code: e.target.value })} /></td>
                      <td><input className="input" style={{ padding: '4px 8px' }} value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} /></td>
                      <td>{z.kind}</td>
                      <td style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-primary btn-sm" onClick={() => save(z.id)}>Save</button>
                        <button className="btn btn-outline btn-sm" onClick={() => setEditingId(null)}>Cancel</button>
                      </td>
                    </>
                  ) : (
                    <>
                      <td>{z.code}</td>
                      <td>{z.name}</td>
                      <td>{z.kind}</td>
                      <td style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-outline btn-sm" onClick={() => startEdit(z)}>Edit</button>
                        <button className="btn btn-outline btn-sm" onClick={() => remove(z.id)}>Delete</button>
                      </td>
                    </>
                  )}
                </tr>
              ))}
              {zones.length === 0 && <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '16px 0' }}>No zones yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
    </div>
  );
}

const EMPTY_POSTCODE_ZONE_FORM = { countryCode: '', postcode: '', zoneId: '' };

// Postcode → pricing Zone mapping (PostcodeZone) — a separate table from
// the Postcode data (PostcodeSuggestion) card on the Postcodes tab, which
// only carries suburb/state/region/airport, not a zone. This is what
// resolveZoneForDestination/resolveFromZoneForPostcode (pricingEngine.js)
// actually read at booking time. Postcode here is stored at whatever
// granularity the zone source data uses per country (full postcode for
// AU/NZ, a shorter prefix for CA/GB/US — see extractZoneMatchKey), not
// necessarily the full postcode a customer types.
function PostcodeZoneCard() {
  const [allZones, setAllZones] = useState([]);
  const [rows, setRows] = useState(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [countryCode, setCountryCode] = useState('');
  const [q, setQ] = useState('');
  const [form, setForm] = useState(EMPTY_POSTCODE_ZONE_FORM);
  const [editingId, setEditingId] = useState(null);
  const [editZoneId, setEditZoneId] = useState('');
  const [error, setError] = useState('');
  const [showValidationPZ, setShowValidationPZ] = useState(false);
  const pzFormRef = useRef(null);

  useEffect(() => {
    client.get('/admin/zones', { params: { kind: 'destination' } }).then(({ data }) => setAllZones(data.zones));
  }, []);

  function load() {
    client.get('/admin/postcode-zones', { params: { countryCode: countryCode || undefined, q: q || undefined, page } })
      .then(({ data }) => { setRows(data.entries); setTotal(data.total); });
  }
  useEffect(load, [page, countryCode]);

  function search(e) {
    e.preventDefault();
    setPage(1);
    load();
  }

  async function create(e) {
    e.preventDefault();
    setError('');
    if (!pzFormRef.current.checkValidity()) {
      setShowValidationPZ(true);
      const firstInvalid = pzFormRef.current.querySelector(':invalid');
      firstInvalid?.focus();
      firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    try {
      await client.post('/admin/postcode-zones', form);
      setForm(EMPTY_POSTCODE_ZONE_FORM);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create entry.');
    }
  }

  function startEdit(r) {
    setEditingId(r.id);
    setEditZoneId(r.zoneId);
    setError('');
  }

  async function save(id) {
    try {
      await client.patch(`/admin/postcode-zones/${id}`, { zoneId: editZoneId });
      setEditingId(null);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save.');
    }
  }

  async function remove(id) {
    if (!confirm('Delete this postcode→zone mapping?')) return;
    try {
      await client.delete(`/admin/postcode-zones/${id}`);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to delete.');
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / 50));

  return (
    <div className="card" style={{ padding: 20, marginTop: 24 }}>
      <h3 style={{ fontSize: 15, marginBottom: 4 }}>Postcode → zone mapping</h3>
      <p style={{ fontSize: 12, color: 'var(--slate-light)', marginBottom: 14 }}>
        Which destination zone a postcode prices at — what booking actually uses, separate from the Postcode data autocomplete entries. {total} total.
      </p>
      <form onSubmit={search} style={{ display: 'flex', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
        <input className="input" style={{ maxWidth: 100 }} placeholder="Country (AU)" value={countryCode} onChange={(e) => setCountryCode(e.target.value)} />
        <input className="input" style={{ maxWidth: 220 }} placeholder="Search postcode…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn btn-outline btn-sm">Search</button>
      </form>

      <form ref={pzFormRef} noValidate onSubmit={create} className={showValidationPZ ? 'validate-shown' : ''} style={{ display: 'flex', gap: 8, alignItems: 'end', marginBottom: 14, flexWrap: 'wrap' }}>
        <div className="field" style={{ maxWidth: 90 }}><label>Country<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label><input className="input" required placeholder="AU" value={form.countryCode} onChange={(e) => setForm({ ...form, countryCode: e.target.value })} /></div>
        <div className="field" style={{ maxWidth: 110 }}><label>Postcode<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label><input className="input" required value={form.postcode} onChange={(e) => setForm({ ...form, postcode: e.target.value })} /></div>
        <div className="field" style={{ minWidth: 180 }}>
          <label>Zone<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label>
          <select className="select" required value={form.zoneId} onChange={(e) => setForm({ ...form, zoneId: e.target.value })}>
            <option value="">—</option>
            {allZones.map((z) => <option key={z.id} value={z.id}>{z.code}</option>)}
          </select>
        </div>
        <button className="btn btn-primary btn-sm">Add</button>
      </form>

      {!rows ? <LoadingLogo /> : (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Country</th><th>Postcode</th><th>Zone</th><th></th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.countryCode}</td>
                    <td>{r.postcode}</td>
                    {editingId === r.id ? (
                      <>
                        <td>
                          <select className="select" style={{ padding: '4px 8px' }} value={editZoneId} onChange={(e) => setEditZoneId(e.target.value)}>
                            {allZones.map((z) => <option key={z.id} value={z.id}>{z.code}</option>)}
                          </select>
                        </td>
                        <td style={{ display: 'flex', gap: 6 }}>
                          <button className="btn btn-primary btn-sm" onClick={() => save(r.id)}>Save</button>
                          <button className="btn btn-outline btn-sm" onClick={() => setEditingId(null)}>Cancel</button>
                        </td>
                      </>
                    ) : (
                      <>
                        <td>{r.zone.code}</td>
                        <td style={{ display: 'flex', gap: 6 }}>
                          <button className="btn btn-outline btn-sm" onClick={() => startEdit(r)}>Edit</button>
                          <button className="btn btn-outline btn-sm" onClick={() => remove(r.id)}>Delete</button>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '16px 0' }}>No entries found.</td></tr>}
              </tbody>
            </table>
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 12, marginTop: 12 }}>
            <button className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
            <span style={{ fontSize: 12.5, color: 'var(--slate)' }}>Page {page} of {totalPages}</span>
            <button className="btn btn-outline btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
          </div>
        </>
      )}
      {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
    </div>
  );
}

const EMPTY_AIRPORT_FORM = { code: '', name: '', countryCode: '', airportAddress: '' };

// Destination airport gateways (ManifestRegion) — the same records the
// Manifest tab auto-creates on first use; managed here so an admin can
// pre-provision one (or fix its cargo address) before any order reaches it.
function AirportsCard() {
  const [airports, setAirports] = useState(null);
  const [form, setForm] = useState(EMPTY_AIRPORT_FORM);
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({ name: '', countryCode: '', airportAddress: '', isActive: true });
  const [error, setError] = useState('');
  const [showValidationAirport, setShowValidationAirport] = useState(false);
  const airportFormRef = useRef(null);

  function load() {
    client.get('/admin/manifest-regions').then(({ data }) => setAirports(data.regions));
  }
  useEffect(load, []);

  async function create(e) {
    e.preventDefault();
    setError('');
    if (!airportFormRef.current.checkValidity()) {
      setShowValidationAirport(true);
      const firstInvalid = airportFormRef.current.querySelector(':invalid');
      firstInvalid?.focus();
      firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    try {
      await client.post('/admin/manifest-regions', form);
      setForm(EMPTY_AIRPORT_FORM);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create airport.');
    }
  }

  function startEdit(a) {
    setEditingId(a.id);
    setEditForm({ name: a.name, countryCode: a.countryCode, airportAddress: a.airportAddress, isActive: a.isActive });
    setError('');
  }

  async function save(id) {
    try {
      await client.patch(`/admin/manifest-regions/${id}`, editForm);
      setEditingId(null);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save.');
    }
  }

  async function remove(id) {
    if (!confirm('Delete this airport?')) return;
    try {
      await client.delete(`/admin/manifest-regions/${id}`);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to delete.');
    }
  }

  return (
    <div className="card" style={{ padding: 20, marginTop: 24 }}>
      <h3 style={{ fontSize: 15, marginBottom: 4 }}>Airports</h3>
      <p style={{ fontSize: 12, color: 'var(--slate-light)', marginBottom: 14 }}>
        Destination airport gateways used for manifest grouping and routing — matches Order.airportCode, resolved per-order from the receiver's postcode.
      </p>
      <form ref={airportFormRef} noValidate onSubmit={create} className={showValidationAirport ? 'validate-shown' : ''} style={{ display: 'flex', gap: 10, alignItems: 'end', marginBottom: 14, flexWrap: 'wrap' }}>
        <div className="field" style={{ maxWidth: 100 }}><label>Code<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label><input className="input" required placeholder="MEL" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></div>
        <div className="field" style={{ flex: 1, minWidth: 160 }}><label>Name<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label><input className="input" required placeholder="Melbourne Airport" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
        <div className="field" style={{ maxWidth: 100 }}><label>Country<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label><input className="input" required placeholder="AU" value={form.countryCode} onChange={(e) => setForm({ ...form, countryCode: e.target.value })} /></div>
        <div className="field" style={{ flex: 1, minWidth: 200 }}><label>Cargo address<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label><input className="input" required value={form.airportAddress} onChange={(e) => setForm({ ...form, airportAddress: e.target.value })} /></div>
        <button className="btn btn-primary btn-sm">Add airport</button>
      </form>
      {!airports ? <LoadingLogo /> : (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Code</th><th>Name</th><th>Country</th><th>Cargo address</th><th>Active</th><th></th></tr></thead>
            <tbody>
              {airports.map((a) => (
                <tr key={a.id}>
                  {editingId === a.id ? (
                    <>
                      <td>{a.code}</td>
                      <td><input className="input" style={{ padding: '4px 8px' }} value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} /></td>
                      <td><input className="input" style={{ padding: '4px 8px', width: 70 }} value={editForm.countryCode} onChange={(e) => setEditForm({ ...editForm, countryCode: e.target.value })} /></td>
                      <td><input className="input" style={{ padding: '4px 8px' }} value={editForm.airportAddress} onChange={(e) => setEditForm({ ...editForm, airportAddress: e.target.value })} /></td>
                      <td><input type="checkbox" checked={editForm.isActive} onChange={(e) => setEditForm({ ...editForm, isActive: e.target.checked })} /></td>
                      <td style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-primary btn-sm" onClick={() => save(a.id)}>Save</button>
                        <button className="btn btn-outline btn-sm" onClick={() => setEditingId(null)}>Cancel</button>
                      </td>
                    </>
                  ) : (
                    <>
                      <td>{a.code}</td>
                      <td>{a.name}</td>
                      <td>{a.countryCode}</td>
                      <td>{a.airportAddress}</td>
                      <td>{a.isActive ? 'Yes' : 'No'}</td>
                      <td style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-outline btn-sm" onClick={() => startEdit(a)}>Edit</button>
                        <button className="btn btn-outline btn-sm" onClick={() => remove(a.id)}>Delete</button>
                      </td>
                    </>
                  )}
                </tr>
              ))}
              {airports.length === 0 && <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '16px 0' }}>No airports yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
    </div>
  );
}

const EMPTY_POSTCODE_FORM = { countryCode: '', postcode: '', suburb: '', state: '', region: '', airport: '' };

// Postcode -> suburb/state/region/airport autocomplete data backing the
// sender/receiver address forms' postcode suggestions — known-incomplete
// for some countries (e.g. NZ), manual entry here is the stopgap fix until
// a better bulk data source is sourced. Paginated server-side since this
// table runs into the thousands of rows per country.
function PostcodeSuggestionsCard() {
  const [rows, setRows] = useState(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [countryCode, setCountryCode] = useState('');
  const [q, setQ] = useState('');
  const [form, setForm] = useState(EMPTY_POSTCODE_FORM);
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [error, setError] = useState('');
  const [showValidationPostcode, setShowValidationPostcode] = useState(false);
  const postcodeFormRef = useRef(null);

  function load() {
    client.get('/admin/postcode-suggestions', { params: { countryCode: countryCode || undefined, q: q || undefined, page } })
      .then(({ data }) => { setRows(data.suggestions); setTotal(data.total); });
  }
  useEffect(load, [page, countryCode]);

  function search(e) {
    e.preventDefault();
    setPage(1);
    load();
  }

  async function create(e) {
    e.preventDefault();
    setError('');
    if (!postcodeFormRef.current.checkValidity()) {
      setShowValidationPostcode(true);
      const firstInvalid = postcodeFormRef.current.querySelector(':invalid');
      firstInvalid?.focus();
      firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    try {
      await client.post('/admin/postcode-suggestions', form);
      setForm(EMPTY_POSTCODE_FORM);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create entry.');
    }
  }

  function startEdit(r) {
    setEditingId(r.id);
    setEditForm({ postcode: r.postcode, suburb: r.suburb, state: r.state || '', region: r.region || '', airport: r.airport || '' });
    setError('');
  }

  async function save(id) {
    try {
      await client.patch(`/admin/postcode-suggestions/${id}`, editForm);
      setEditingId(null);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save.');
    }
  }

  async function remove(id) {
    if (!confirm('Delete this postcode entry?')) return;
    try {
      await client.delete(`/admin/postcode-suggestions/${id}`);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to delete.');
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / 50));

  return (
    <div className="card" style={{ padding: 20, marginTop: 24 }}>
      <h3 style={{ fontSize: 15, marginBottom: 4 }}>Postcode data</h3>
      <p style={{ fontSize: 12, color: 'var(--slate-light)', marginBottom: 14 }}>
        Postcode → suburb/state/region/airport autocomplete entries used on the address forms. {total} total.
      </p>
      <form onSubmit={search} style={{ display: 'flex', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
        <input className="input" style={{ maxWidth: 100 }} placeholder="Country (IN)" value={countryCode} onChange={(e) => setCountryCode(e.target.value)} />
        <input className="input" style={{ maxWidth: 220 }} placeholder="Search postcode or suburb…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn btn-outline btn-sm">Search</button>
      </form>

      <form ref={postcodeFormRef} noValidate onSubmit={create} className={showValidationPostcode ? 'validate-shown' : ''} style={{ display: 'flex', gap: 8, alignItems: 'end', marginBottom: 14, flexWrap: 'wrap' }}>
        <div className="field" style={{ maxWidth: 90 }}><label>Country<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label><input className="input" required placeholder="IN" value={form.countryCode} onChange={(e) => setForm({ ...form, countryCode: e.target.value })} /></div>
        <div className="field" style={{ maxWidth: 110 }}><label>Postcode<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label><input className="input" required value={form.postcode} onChange={(e) => setForm({ ...form, postcode: e.target.value })} /></div>
        <div className="field" style={{ minWidth: 140 }}><label>Suburb<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label><input className="input" required value={form.suburb} onChange={(e) => setForm({ ...form, suburb: e.target.value })} /></div>
        <div className="field" style={{ maxWidth: 120 }}><label>State</label><input className="input" value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} /></div>
        <div className="field" style={{ maxWidth: 120 }}><label>Region</label><input className="input" value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} /></div>
        <div className="field" style={{ maxWidth: 90 }}><label>Airport</label><input className="input" placeholder="MEL" value={form.airport} onChange={(e) => setForm({ ...form, airport: e.target.value })} /></div>
        <button className="btn btn-primary btn-sm">Add</button>
      </form>

      {!rows ? <LoadingLogo /> : (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Country</th><th>Postcode</th><th>Suburb</th><th>State</th><th>Region</th><th>Airport</th><th></th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    {editingId === r.id ? (
                      <>
                        <td>{r.countryCode}</td>
                        <td><input className="input" style={{ padding: '4px 8px', width: 90 }} value={editForm.postcode} onChange={(e) => setEditForm({ ...editForm, postcode: e.target.value })} /></td>
                        <td><input className="input" style={{ padding: '4px 8px' }} value={editForm.suburb} onChange={(e) => setEditForm({ ...editForm, suburb: e.target.value })} /></td>
                        <td><input className="input" style={{ padding: '4px 8px', width: 90 }} value={editForm.state} onChange={(e) => setEditForm({ ...editForm, state: e.target.value })} /></td>
                        <td><input className="input" style={{ padding: '4px 8px', width: 90 }} value={editForm.region} onChange={(e) => setEditForm({ ...editForm, region: e.target.value })} /></td>
                        <td><input className="input" style={{ padding: '4px 8px', width: 70 }} value={editForm.airport} onChange={(e) => setEditForm({ ...editForm, airport: e.target.value })} /></td>
                        <td style={{ display: 'flex', gap: 6 }}>
                          <button className="btn btn-primary btn-sm" onClick={() => save(r.id)}>Save</button>
                          <button className="btn btn-outline btn-sm" onClick={() => setEditingId(null)}>Cancel</button>
                        </td>
                      </>
                    ) : (
                      <>
                        <td>{r.countryCode}</td>
                        <td>{r.postcode}</td>
                        <td>{r.suburb}</td>
                        <td>{r.state || '—'}</td>
                        <td>{r.region || '—'}</td>
                        <td>{r.airport || '—'}</td>
                        <td style={{ display: 'flex', gap: 6 }}>
                          <button className="btn btn-outline btn-sm" onClick={() => startEdit(r)}>Edit</button>
                          <button className="btn btn-outline btn-sm" onClick={() => remove(r.id)}>Delete</button>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '16px 0' }}>No entries found.</td></tr>}
              </tbody>
            </table>
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 12, marginTop: 12 }}>
            <button className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
            <span style={{ fontSize: 12.5, color: 'var(--slate)' }}>Page {page} of {totalPages}</span>
            <button className="btn btn-outline btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
          </div>
        </>
      )}
      {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
    </div>
  );
}

// Mirrors backend/src/constants/pages.js — kept in sync manually since the
// frontend and backend are separately deployed apps with no shared import.
// "Users" and "Merchants" are deliberately absent (hardcoded ADMIN-only).
// Ordered to roughly follow the sidebar's own top-to-bottom order (see
// TABS above), with each sub-feature permission (assets, onboarding)
// placed right after the full page it belongs to (Accounts, Staff) rather
// than wherever it happened to land historically — was previously ordered
// by whenever each page was added to the codebase, which read as mixed/
// arbitrary to an admin scanning the checkbox list top to bottom.
const PAGE_KEYS = ['orders', 'accounts', 'assets', 'inventory', 'batchscan', 'printlabel', 'rates', 'customsclients', 'subcontractors', 'storage', 'customers', 'whatsapp', 'calls', 'onboarding', 'staff'];
const PAGE_LABELS = {
  orders: 'Orders (manage)',
  accounts: 'Accounts',
  assets: 'Assets',
  inventory: 'Inventory',
  batchscan: 'Scan',
  printlabel: 'Print Label',
  rates: 'Pricing',
  customsclients: 'Customs Client',
  subcontractors: 'Sub Contractor',
  storage: 'Storage',
  customers: 'Customers',
  whatsapp: 'WhatsApp',
  calls: 'Calls',
  onboarding: 'Onboarding',
  staff: 'Staff',
};

function UsersPanel() {
  const [subTab, setSubTab] = useState('internal');
  const [q, setQ] = useState('');
  const [users, setUsers] = useState([]);
  const [zones, setZones] = useState([]);
  const [staffZones, setStaffZones] = useState({}); // userId -> [zone,...]
  const [editingStaffZones, setEditingStaffZones] = useState(null); // { id, fullName }
  const [pickupStates, setPickupStates] = useState([]);
  const [pickupRegionsByState, setPickupRegionsByState] = useState({});
  const [staffRegions, setStaffRegions] = useState({}); // userId -> [{id,state,region},...]
  const [editingStaffRegions, setEditingStaffRegions] = useState(null); // { id, fullName }
  const [editingPageAccess, setEditingPageAccess] = useState(null); // { id, fullName, allowedPages }
  const [editingOrderTabAccess, setEditingOrderTabAccess] = useState(null); // { id, fullName, allowedOrderTabs }
  const [editingAccountsTabAccess, setEditingAccountsTabAccess] = useState(null); // { id, fullName, allowedAccountsTabs }
  const [editingOverviewTabAccess, setEditingOverviewTabAccess] = useState(null); // { id, fullName, allowedOverviewTabs }
  const [editingPrintLabelTabAccess, setEditingPrintLabelTabAccess] = useState(null); // { id, fullName, allowedPrintLabelTabs }
  const [editingBatchScanTabAccess, setEditingBatchScanTabAccess] = useState(null); // { id, fullName, allowedBatchScanTabs }

  function load() {
    client.get('/admin/users').then(({ data }) => setUsers(data.users));
    client.get('/admin/zones').then(({ data }) => setZones(data.zones));
    client.get('/admin/staff-zones').then(({ data }) => {
      const map = {};
      data.staff.forEach((s) => { map[s.id] = s.zones; });
      setStaffZones(map);
    });
    client.get('/admin/pickup-origins').then(({ data }) => {
      setPickupStates(data.states);
      setPickupRegionsByState(data.regionsByState);
    });
    client.get('/admin/staff-regions').then(({ data }) => {
      const map = {};
      data.staff.forEach((s) => { map[s.id] = s.regions; });
      setStaffRegions(map);
    });
  }
  useEffect(() => {
    load();
    const interval = setInterval(load, 30 * 1000);
    return () => clearInterval(interval);
  }, []);

  async function setRole(id, role) {
    const { data } = await client.patch(`/admin/users/${id}`, { role });
    setUsers((prev) => prev.map((u) => (u.id === id ? data.user : u)));
  }

  // Free-text home-region label for a driver (e.g. "HYD") — shown next to
  // their name in the pickup "send to driver" picker so staff can tell two
  // same-named drivers apart.
  async function setDriverRegion(id, driverRegion) {
    const { data } = await client.patch(`/admin/users/${id}`, { driverRegion });
    setUsers((prev) => prev.map((u) => (u.id === id ? data.user : u)));
  }

  // Shared by every "page/tab access" editor modal (Page access, Order
  // tabs, Accounts tabs, Overview tabs, Print Label tabs) — each just
  // PATCHes its own field and closes its own modal on success.
  async function savePermission(userId, patch, closeEditor) {
    const { data } = await client.patch(`/admin/users/${userId}`, patch);
    setUsers((prev) => prev.map((u) => (u.id === userId ? data.user : u)));
    closeEditor();
  }

  async function saveZones(userId, zoneIds) {
    const { data } = await client.put(`/admin/staff-zones/${userId}`, { zoneIds });
    setStaffZones((prev) => ({ ...prev, [userId]: data.zones }));
    setEditingStaffZones(null);
  }

  async function saveRegions(userId, assignments) {
    const { data } = await client.put(`/admin/staff-regions/${userId}`, { assignments });
    setStaffRegions((prev) => ({ ...prev, [userId]: data.regions }));
    setEditingStaffRegions(null);
  }

  // A region row means "just that region"; a state with no per-region rows
  // (or a dedicated whole-state row) reads as "the whole state".
  function regionPillLabel(r) {
    return r.region ? `${r.state} · ${r.region}` : `${r.state} (all)`;
  }

  function matchesQuery(u) {
    if (!q.trim()) return true;
    const needle = q.trim().toLowerCase();
    return [u.fullName, u.email, u.phone].filter(Boolean).some((v) => String(v).toLowerCase().includes(needle));
  }
  const internalUsers = users.filter((u) => u.role !== 'CUSTOMER' && matchesQuery(u));
  const customerUsers = users.filter((u) => u.role === 'CUSTOMER' && matchesQuery(u));

  return (
    <div>
      <h1 className="h-lg" style={{ marginBottom: 16 }}>Users</h1>

      <div className="dash-tabs" style={{ marginBottom: 16 }}>
        <button className={`dash-tab ${subTab === 'internal' ? 'active' : ''}`} onClick={() => setSubTab('internal')}>Admin / Staff / Accounts / Rider</button>
        <button className={`dash-tab ${subTab === 'customers' ? 'active' : ''}`} onClick={() => setSubTab('customers')}>Customers</button>
      </div>

      <form className="search-box" style={{ marginBottom: 16, maxWidth: 360 }} onSubmit={(e) => e.preventDefault()}>
        🔍<input placeholder="Search name, email, mobile…" value={q} onChange={(e) => setQ(e.target.value)} />
      </form>

      {subTab === 'internal' && (
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th className="sticky-col">Name</th><th>Email</th><th>Mobile</th><th>Joined</th><th>Role</th><th>Rider region</th><th>Delivery zones</th><th>Pickup states/hubs</th><th>Overview tabs</th><th>Page access</th><th>Order tabs</th><th>Accounts tabs</th><th>Print Label tabs</th><th>Scan tabs</th></tr></thead>
          <tbody>
            {internalUsers.map((u) => (
              <tr key={u.id}>
                <td className="sticky-col">{u.fullName}</td>
                <td>{u.email}</td>
                <td>{u.phone || '—'}</td>
                <td>{formatDateShort(u.createdAt)}</td>
                <td>
                  <select className="select" style={{ padding: '6px 32px 6px 8px', fontSize: 12.5 }} value={u.role} onChange={(e) => setRole(u.id, e.target.value)}>
                    <option value="CUSTOMER">Customer</option>
                    <option value="STAFF">Staff</option>
                    <option value="ACCOUNTS">Accounts</option>
                    <option value="ADMIN">Admin</option>
                    <option value="DRIVER">Rider</option>
                  </select>
                </td>
                <td>
                  {u.role === 'DRIVER' ? (
                    <input
                      key={u.id}
                      className="input"
                      style={{ padding: '6px 8px', fontSize: 12.5, maxWidth: 100 }}
                      placeholder="e.g. HYD"
                      defaultValue={u.driverRegion || ''}
                      onBlur={(e) => { if (e.target.value.trim() !== (u.driverRegion || '')) setDriverRegion(u.id, e.target.value.trim()); }}
                    />
                  ) : (
                    <span style={{ color: 'var(--slate-light)' }}>—</span>
                  )}
                </td>
                <td>
                  {u.role === 'STAFF' ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div className="pill-row-scroll">
                        {(staffZones[u.id] || []).length === 0 ? (
                          <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>None assigned</span>
                        ) : (
                          (staffZones[u.id] || []).map((z) => <span key={z.id} className="pill pill-navy" style={{ fontSize: 11 }}>{z.code}</span>)
                        )}
                      </div>
                      <button className="btn btn-outline btn-sm" style={{ flexShrink: 0 }} onClick={() => setEditingStaffZones({ id: u.id, fullName: u.fullName })}>Edit</button>
                    </div>
                  ) : (
                    <span style={{ color: 'var(--slate-light)' }}>—</span>
                  )}
                </td>
                <td>
                  {u.role === 'STAFF' ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div className="pill-row-scroll">
                        {(staffRegions[u.id] || []).length === 0 ? (
                          <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>None assigned</span>
                        ) : (
                          (staffRegions[u.id] || []).map((r) => <span key={r.id} className="pill pill-cobalt" style={{ fontSize: 11 }}>{regionPillLabel(r)}</span>)
                        )}
                      </div>
                      <button className="btn btn-outline btn-sm" style={{ flexShrink: 0 }} onClick={() => setEditingStaffRegions({ id: u.id, fullName: u.fullName })}>Edit</button>
                    </div>
                  ) : (
                    <span style={{ color: 'var(--slate-light)' }}>—</span>
                  )}
                </td>
                <td>
                  {u.role === 'STAFF' || u.role === 'ACCOUNTS' ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div className="pill-row-scroll">
                        {(u.allowedOverviewTabs || []).length === 0 ? (
                          <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>Summary only</span>
                        ) : (
                          (u.allowedOverviewTabs || []).map((key) => <span key={key} className="pill pill-cobalt" style={{ fontSize: 11 }}>{OVERVIEW_TAB_PERM_LABELS[key] || key}</span>)
                        )}
                      </div>
                      <button className="btn btn-outline btn-sm" style={{ flexShrink: 0 }} onClick={() => setEditingOverviewTabAccess({ id: u.id, fullName: u.fullName, allowedOverviewTabs: u.allowedOverviewTabs || [] })}>Edit</button>
                    </div>
                  ) : (
                    <span style={{ color: 'var(--slate-light)' }}>—</span>
                  )}
                </td>
                <td>
                  {u.role === 'STAFF' || u.role === 'ACCOUNTS' ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div className="pill-row-scroll">
                        {(u.allowedPages || []).length === 0 ? (
                          <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>No extra pages</span>
                        ) : (
                          (u.allowedPages || []).map((key) => <span key={key} className="pill pill-navy" style={{ fontSize: 11 }}>{PAGE_LABELS[key] || key}</span>)
                        )}
                      </div>
                      <button className="btn btn-outline btn-sm" style={{ flexShrink: 0 }} onClick={() => setEditingPageAccess({ id: u.id, fullName: u.fullName, allowedPages: u.allowedPages || [] })}>Edit</button>
                    </div>
                  ) : (
                    <span style={{ color: 'var(--slate-light)' }}>—</span>
                  )}
                </td>
                <td>
                  {u.role === 'STAFF' || u.role === 'ACCOUNTS' ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div className="pill-row-scroll">
                        {(u.allowedOrderTabs || []).length === 0 ? (
                          <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>All tabs</span>
                        ) : (
                          (u.allowedOrderTabs || []).map((key) => <span key={key} className="pill pill-cobalt" style={{ fontSize: 11 }}>{ORDER_TAB_PERM_LABELS[key] || key}</span>)
                        )}
                      </div>
                      <button className="btn btn-outline btn-sm" style={{ flexShrink: 0 }} onClick={() => setEditingOrderTabAccess({ id: u.id, fullName: u.fullName, allowedOrderTabs: u.allowedOrderTabs || [] })}>Edit</button>
                    </div>
                  ) : (
                    <span style={{ color: 'var(--slate-light)' }}>—</span>
                  )}
                </td>
                <td>
                  {u.role === 'STAFF' || u.role === 'ACCOUNTS' ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div className="pill-row-scroll">
                        {(u.allowedAccountsTabs || []).length === 0 ? (
                          <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>All tabs</span>
                        ) : (
                          (u.allowedAccountsTabs || []).map((key) => <span key={key} className="pill pill-cobalt" style={{ fontSize: 11 }}>{ACCOUNTS_TAB_PERM_LABELS[key] || key}</span>)
                        )}
                      </div>
                      <button className="btn btn-outline btn-sm" style={{ flexShrink: 0 }} onClick={() => setEditingAccountsTabAccess({ id: u.id, fullName: u.fullName, allowedAccountsTabs: u.allowedAccountsTabs || [] })}>Edit</button>
                    </div>
                  ) : (
                    <span style={{ color: 'var(--slate-light)' }}>—</span>
                  )}
                </td>
                <td>
                  {u.role === 'STAFF' || u.role === 'ACCOUNTS' ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div className="pill-row-scroll">
                        {(u.allowedPrintLabelTabs || []).length === 0 ? (
                          <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>All tabs</span>
                        ) : (
                          (u.allowedPrintLabelTabs || []).map((key) => <span key={key} className="pill pill-cobalt" style={{ fontSize: 11 }}>{PRINTLABEL_TAB_PERM_LABELS[key] || key}</span>)
                        )}
                      </div>
                      <button className="btn btn-outline btn-sm" style={{ flexShrink: 0 }} onClick={() => setEditingPrintLabelTabAccess({ id: u.id, fullName: u.fullName, allowedPrintLabelTabs: u.allowedPrintLabelTabs || [] })}>Edit</button>
                    </div>
                  ) : (
                    <span style={{ color: 'var(--slate-light)' }}>—</span>
                  )}
                </td>
                <td>
                  {u.role === 'STAFF' || u.role === 'ACCOUNTS' ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div className="pill-row-scroll">
                        {(u.allowedBatchScanTabs || []).length === 0 ? (
                          <span style={{ fontSize: 12, color: 'var(--slate-light)' }}>All tabs</span>
                        ) : (
                          (u.allowedBatchScanTabs || []).map((key) => <span key={key} className="pill pill-cobalt" style={{ fontSize: 11 }}>{BATCHSCAN_TAB_PERM_LABELS[key] || key}</span>)
                        )}
                      </div>
                      <button className="btn btn-outline btn-sm" style={{ flexShrink: 0 }} onClick={() => setEditingBatchScanTabAccess({ id: u.id, fullName: u.fullName, allowedBatchScanTabs: u.allowedBatchScanTabs || [] })}>Edit</button>
                    </div>
                  ) : (
                    <span style={{ color: 'var(--slate-light)' }}>—</span>
                  )}
                </td>
              </tr>
            ))}
            {internalUsers.length === 0 && (
              <tr><td colSpan={14} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '24px 0' }}>{q.trim() ? 'No accounts match your search.' : 'No accounts yet.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      )}

      {subTab === 'customers' && (
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Name</th><th>Email</th><th>Mobile</th><th>Joined</th><th>Role</th></tr></thead>
          <tbody>
            {customerUsers.map((u) => (
              <tr key={u.id}>
                <td>{u.fullName}</td>
                <td>{u.email}</td>
                <td>{u.phone || '—'}</td>
                <td>{formatDateShort(u.createdAt)}</td>
                <td>
                  <select className="select" style={{ padding: '6px 32px 6px 8px', fontSize: 12.5 }} value={u.role} onChange={(e) => setRole(u.id, e.target.value)}>
                    <option value="CUSTOMER">Customer</option>
                    <option value="STAFF">Staff</option>
                    <option value="ACCOUNTS">Accounts</option>
                    <option value="ADMIN">Admin</option>
                    <option value="DRIVER">Rider</option>
                  </select>
                </td>
              </tr>
            ))}
            {customerUsers.length === 0 && (
              <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '24px 0' }}>{q.trim() ? 'No customers match your search.' : 'No customers yet.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      )}

      {editingStaffZones && (
        <StaffZoneModal
          staff={editingStaffZones}
          zones={zones}
          currentZoneIds={(staffZones[editingStaffZones.id] || []).map((z) => z.id)}
          onSave={(zoneIds) => saveZones(editingStaffZones.id, zoneIds)}
          onClose={() => setEditingStaffZones(null)}
        />
      )}

      {editingStaffRegions && (
        <StaffRegionModal
          staff={editingStaffRegions}
          states={pickupStates}
          regionsByState={pickupRegionsByState}
          currentAssignments={(staffRegions[editingStaffRegions.id] || []).map((r) => ({ state: r.state, region: r.region }))}
          onSave={(assignments) => saveRegions(editingStaffRegions.id, assignments)}
          onClose={() => setEditingStaffRegions(null)}
        />
      )}

      {editingPageAccess && (
        <AccessEditorModal
          title={`Page access for ${editingPageAccess.fullName}`}
          description="Overview, Orders (view), Inventory and Profile are always visible. Check any extra pages this account should also see and use."
          optionKeys={PAGE_KEYS}
          optionLabels={PAGE_LABELS}
          currentSelected={editingPageAccess.allowedPages}
          saveLabel="Save page access"
          onSave={(allowedPages) => savePermission(editingPageAccess.id, { allowedPages }, () => setEditingPageAccess(null))}
          onClose={() => setEditingPageAccess(null)}
        />
      )}

      {editingOrderTabAccess && (
        <AccessEditorModal
          title={`Order tabs for ${editingOrderTabAccess.fullName}`}
          description="Leave nothing checked for no restriction (every tab visible, same as today). Check specific tabs to limit this account to only those within the Orders page."
          optionKeys={ORDER_TAB_PERM_KEYS}
          optionLabels={ORDER_TAB_PERM_LABELS}
          currentSelected={editingOrderTabAccess.allowedOrderTabs}
          saveLabel="Save order tab access"
          onSave={(allowedOrderTabs) => savePermission(editingOrderTabAccess.id, { allowedOrderTabs }, () => setEditingOrderTabAccess(null))}
          onClose={() => setEditingOrderTabAccess(null)}
        />
      )}

      {editingAccountsTabAccess && (
        <AccessEditorModal
          title={`Accounts tabs for ${editingAccountsTabAccess.fullName}`}
          description="Leave nothing checked for no restriction (every tab visible, same as today). Check specific tabs to limit this account to only those within the Accounts page. The Assets tab is controlled separately, under Page access."
          optionKeys={ACCOUNTS_TAB_PERM_KEYS}
          optionLabels={ACCOUNTS_TAB_PERM_LABELS}
          currentSelected={editingAccountsTabAccess.allowedAccountsTabs}
          saveLabel="Save accounts tab access"
          onSave={(allowedAccountsTabs) => savePermission(editingAccountsTabAccess.id, { allowedAccountsTabs }, () => setEditingAccountsTabAccess(null))}
          onClose={() => setEditingAccountsTabAccess(null)}
        />
      )}

      {editingOverviewTabAccess && (
        <AccessEditorModal
          title={`Overview tabs for ${editingOverviewTabAccess.fullName}`}
          description="Summary's Orders-by-day-of-week and Airport weight tiles are always visible. Everything else here is off by default — check specific items to grant the Staff/Hub overview tabs, and/or the Summary tiles that show every staff/rider/accounts person's individual activity (not just this account's own)."
          optionKeys={OVERVIEW_TAB_PERM_KEYS}
          optionLabels={OVERVIEW_TAB_PERM_LABELS}
          currentSelected={editingOverviewTabAccess.allowedOverviewTabs}
          saveLabel="Save overview tab access"
          onSave={(allowedOverviewTabs) => savePermission(editingOverviewTabAccess.id, { allowedOverviewTabs }, () => setEditingOverviewTabAccess(null))}
          onClose={() => setEditingOverviewTabAccess(null)}
        />
      )}

      {editingPrintLabelTabAccess && (
        <AccessEditorModal
          title={`Print Label tabs for ${editingPrintLabelTabAccess.fullName}`}
          description="Leave nothing checked for no restriction (every tab visible, same as today). Check specific tabs to limit this account to only those within the Print Label page."
          optionKeys={PRINTLABEL_TAB_PERM_KEYS}
          optionLabels={PRINTLABEL_TAB_PERM_LABELS}
          currentSelected={editingPrintLabelTabAccess.allowedPrintLabelTabs}
          saveLabel="Save print label tab access"
          onSave={(allowedPrintLabelTabs) => savePermission(editingPrintLabelTabAccess.id, { allowedPrintLabelTabs }, () => setEditingPrintLabelTabAccess(null))}
          onClose={() => setEditingPrintLabelTabAccess(null)}
        />
      )}

      {editingBatchScanTabAccess && (
        <AccessEditorModal
          title={`Scan tabs for ${editingBatchScanTabAccess.fullName}`}
          description="Leave nothing checked for no restriction (every tab visible, same as today). Check specific tabs to limit this account to only those within the Scan page. Barcode locations also requires ADMIN/STAFF role regardless of this setting."
          optionKeys={BATCHSCAN_TAB_PERM_KEYS}
          optionLabels={BATCHSCAN_TAB_PERM_LABELS}
          currentSelected={editingBatchScanTabAccess.allowedBatchScanTabs}
          saveLabel="Save scan tab access"
          onSave={(allowedBatchScanTabs) => savePermission(editingBatchScanTabAccess.id, { allowedBatchScanTabs }, () => setEditingBatchScanTabAccess(null))}
          onClose={() => setEditingBatchScanTabAccess(null)}
        />
      )}
    </div>
  );
}

// Shared by every "page/tab access" editor in the Users panel (Page
// access, Order tabs, Accounts tabs, Overview tabs, Print Label tabs) —
// same checkbox-list-+-save shape throughout, differing only in which
// keys/labels are offered and the title/description/button text.
function AccessEditorModal({ title, description, optionKeys, optionLabels, currentSelected, saveLabel, onSave, onClose }) {
  const [selected, setSelected] = useState(currentSelected);
  const [saving, setSaving] = useState(false);

  function toggle(key) {
    setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }

  async function save() {
    setSaving(true);
    await onSave(selected);
    setSaving(false);
  }

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <h3 style={{ fontSize: 17 }}>{title}</h3>
          <button onClick={onClose} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer' }}>✕</button>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--slate)', marginBottom: 16 }}>{description}</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 320, overflowY: 'auto' }}>
          {optionKeys.map((key) => (
            <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={selected.includes(key)} onChange={() => toggle(key)} />
              {optionLabels[key]}
            </label>
          ))}
        </div>
        <button className="btn btn-primary block" style={{ marginTop: 20, padding: 12 }} disabled={saving} onClick={save}>
          {saving ? 'Saving…' : saveLabel}
        </button>
      </div>
    </div>
  );
}

function StaffZoneModal({ staff, zones, currentZoneIds, onSave, onClose }) {
  const [selected, setSelected] = useState(currentZoneIds);
  const [saving, setSaving] = useState(false);

  function toggle(zoneId) {
    setSelected((prev) => (prev.includes(zoneId) ? prev.filter((id) => id !== zoneId) : [...prev, zoneId]));
  }

  async function save() {
    setSaving(true);
    await onSave(selected);
    setSaving(false);
  }

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <h3 style={{ fontSize: 17 }}>Delivery zones for {staff.fullName}</h3>
          <button onClick={onClose} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer' }}>✕</button>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--slate)', marginBottom: 16 }}>
          This staff account will only see and filter Delivery orders in the zones checked below.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 320, overflowY: 'auto' }}>
          {zones.map((z) => (
            <label key={z.id} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={selected.includes(z.id)} onChange={() => toggle(z.id)} />
              {z.name}
            </label>
          ))}
        </div>
        <button className="btn btn-primary block" style={{ marginTop: 20, padding: 12 }} disabled={saving} onClick={save}>
          {saving ? 'Saving…' : 'Save zones'}
        </button>
      </div>
    </div>
  );
}

// Pickup-order scoping by origin state/region — a checkbox tree grouped by
// state (collapsible, since some states have many regions), each with its
// own "whole state" checkbox plus one checkbox per region within it.
// Checking the whole state supersedes/disables its individual regions
// rather than storing both (avoids redundant, conflicting assignment rows).
function StaffRegionModal({ staff, states, regionsByState, currentAssignments, onSave, onClose }) {
  const [selected, setSelected] = useState(currentAssignments);
  const [expanded, setExpanded] = useState({});
  const [saving, setSaving] = useState(false);

  function isWholeState(state) {
    return selected.some((a) => a.state === state && !a.region);
  }
  function isRegionSelected(state, region) {
    return selected.some((a) => a.state === state && a.region === region);
  }
  function toggleWholeState(state) {
    setSelected((prev) =>
      isWholeState(state) ? prev.filter((a) => a.state !== state) : [...prev.filter((a) => a.state !== state), { state, region: null }]
    );
  }
  function toggleRegion(state, region) {
    setSelected((prev) =>
      isRegionSelected(state, region) ? prev.filter((a) => !(a.state === state && a.region === region)) : [...prev, { state, region }]
    );
  }
  function toggleExpand(state) {
    setExpanded((prev) => ({ ...prev, [state]: !prev[state] }));
  }

  async function save() {
    setSaving(true);
    await onSave(selected);
    setSaving(false);
  }

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <h3 style={{ fontSize: 17 }}>Pickup states/hubs for {staff.fullName}</h3>
          <button onClick={onClose} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer' }}>✕</button>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--slate)', marginBottom: 16 }}>
          This staff account will only see and filter Pickup orders from the origin states/hubs checked below. Check a state for every pickup in it, or expand it (▸) to pick specific hubs instead.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 360, overflowY: 'auto' }}>
          {states.map((state) => {
            const regions = regionsByState[state] || [];
            const wholeState = isWholeState(state);
            const isOpen = !!expanded[state];
            return (
              <div key={state} style={{ borderBottom: '1px solid var(--line)', paddingBottom: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {regions.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => toggleExpand(state)}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 12, color: 'var(--slate)', width: 18, padding: 0 }}
                    >
                      {isOpen ? '▾' : '▸'}
                    </button>
                  ) : (
                    <span style={{ width: 18 }} />
                  )}
                  <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, cursor: 'pointer', flex: 1, padding: '6px 0' }}>
                    <input type="checkbox" checked={wholeState} onChange={() => toggleWholeState(state)} />
                    {state} <span style={{ color: 'var(--slate-light)', fontSize: 11.5 }}>(all hubs)</span>
                  </label>
                </div>
                {isOpen && regions.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginLeft: 26, marginTop: 4 }}>
                    {regions.map((region) => (
                      <label
                        key={region}
                        style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, cursor: wholeState ? 'not-allowed' : 'pointer', color: wholeState ? 'var(--slate-light)' : 'inherit' }}
                      >
                        <input type="checkbox" disabled={wholeState} checked={wholeState || isRegionSelected(state, region)} onChange={() => toggleRegion(state, region)} />
                        {region}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {states.length === 0 && <span style={{ fontSize: 12.5, color: 'var(--slate-light)' }}>No pickup states available yet.</span>}
        </div>
        <button className="btn btn-primary block" style={{ marginTop: 20, padding: 12 }} disabled={saving} onClick={save}>
          {saving ? 'Saving…' : 'Save states/hubs'}
        </button>
      </div>
    </div>
  );
}
