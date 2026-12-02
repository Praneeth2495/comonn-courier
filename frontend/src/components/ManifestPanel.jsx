import { useEffect, useRef, useState } from 'react';
import client from '../api/client';
import LoadingLogo from './LoadingLogo';
import { OrderDetailModal } from './OrderDetailModal';
import { downloadBlob } from '../utils/downloadBlob';
import { STATUS_PILL, statusLabel } from '../utils/orderStatus';
import { formatDateShort, formatDateTime } from '../utils/dateFormat';
import { EUROPE_COUNTRY_CODES } from '../utils/regions';
import { normalizeRegionValue, abbreviateInState } from '../utils/regionNames';

const EUROPE_SENTINEL = 'EU';

// Fixed list of major Indian international cargo/passenger airports —
// the departure airport cargo actually flies out of, distinct from the
// Origin Hub/warehouse picker below (which is a managed, admin-editable
// list, not necessarily airport-adjacent). Not a managed table like Hub/
// ManifestRegion since there's nowhere near as many of these.
const INDIAN_AIRPORTS = [
  { code: 'DEL', name: 'Indira Gandhi International, Delhi' },
  { code: 'BOM', name: 'Chhatrapati Shivaji Maharaj International, Mumbai' },
  { code: 'MAA', name: 'Chennai International' },
  { code: 'BLR', name: 'Kempegowda International, Bangalore' },
  { code: 'HYD', name: 'Rajiv Gandhi International, Hyderabad' },
  { code: 'CCU', name: 'Netaji Subhas Chandra Bose International, Kolkata' },
  { code: 'COK', name: 'Cochin International' },
  { code: 'AMD', name: 'Sardar Vallabhbhai Patel International, Ahmedabad' },
  { code: 'GOI', name: 'Goa International (Dabolim)' },
  { code: 'TRV', name: 'Trivandrum International' },
  { code: 'CJB', name: 'Coimbatore International' },
  { code: 'ATQ', name: 'Sri Guru Ram Dass Jee International, Amritsar' },
  { code: 'PNQ', name: 'Pune International' },
  { code: 'NAG', name: 'Dr. Babasaheb Ambedkar International, Nagpur' },
  { code: 'IXE', name: 'Mangalore International' },
];

// Major airlines (and major cargo carriers) this company actually books
// freight with — ICAO 3-letter codes, not the 2-letter IATA ones, per the
// request this list came from. Optional on a manifest (airline isn't
// always known/booked at manifest-creation time), so no "required" here.
const AIRLINES = [
  { code: 'AIC', name: 'Air India' },
  { code: 'IGO', name: 'IndiGo' },
  { code: 'SEJ', name: 'SpiceJet' },
  { code: 'VTI', name: 'Vistara' },
  { code: 'UAE', name: 'Emirates' },
  { code: 'QTR', name: 'Qatar Airways' },
  { code: 'ETD', name: 'Etihad Airways' },
  { code: 'SVA', name: 'Saudia' },
  { code: 'SIA', name: 'Singapore Airlines' },
  { code: 'CPA', name: 'Cathay Pacific' },
  { code: 'THY', name: 'Turkish Airlines' },
  { code: 'DLH', name: 'Lufthansa' },
  { code: 'AFR', name: 'Air France' },
  { code: 'KLM', name: 'KLM Royal Dutch Airlines' },
  { code: 'BAW', name: 'British Airways' },
  { code: 'SWR', name: 'Swiss International Air Lines' },
  { code: 'MAS', name: 'Malaysia Airlines' },
  { code: 'THA', name: 'Thai Airways' },
  { code: 'ANA', name: 'All Nippon Airways' },
  { code: 'JAL', name: 'Japan Airlines' },
  { code: 'KAL', name: 'Korean Air' },
  { code: 'CCA', name: 'Air China' },
  { code: 'CSN', name: 'China Southern Airlines' },
  { code: 'ANZ', name: 'Air New Zealand' },
  { code: 'QFA', name: 'Qantas' },
  { code: 'FDX', name: 'FedEx Express' },
  { code: 'UPS', name: 'UPS Airlines' },
];

// Shared by CreateManifestModal and EditManifestDetailsForm — identical
// From Airport / Airline fields in both (the "creating" vs "editing
// after creation" distinction lives entirely in those two forms' submit
// logic, not in how these particular fields render).
function FromAirportField({ value, onChange }) {
  return (
    <div className="field">
      <label>From Airport <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
      <select className="select" required value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose departure airport…</option>
        {INDIAN_AIRPORTS.map((a) => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}
      </select>
    </div>
  );
}

function AirlineField({ value, onChange }) {
  return (
    <div className="field">
      <label>Airline</label>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Optional — airline</option>
        {AIRLINES.map((a) => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}
      </select>
    </div>
  );
}

function DepartureDateTimeFields({ date, onDateChange, time, onTimeChange }) {
  return (
    <div className="grid-2">
      <div className="field">
        <label>Departure date <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
        <input className="input" type="date" required min={todayIso()} value={date} onChange={(e) => onDateChange(e.target.value)} />
      </div>
      <div className="field">
        <label>Departure time</label>
        <input className="input" type="time" value={time} onChange={(e) => onTimeChange(e.target.value)} />
      </div>
    </div>
  );
}

// Label for a country chip row or a manifest's own country badge — "EU" is
// never a real ISO code, it's the sentinel stored when a manifest combines
// several European countries (see manifest.controller.js).
function countryLabel(countryCode, countries) {
  if (countryCode === EUROPE_SENTINEL) return 'Europe (combined)';
  return countries.find((c) => c.countryCode === countryCode)?.countryName || countryCode;
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function ManifestPanel() {
  const [subTab, setSubTab] = useState('build');

  return (
    <div>
      <h1 className="h-lg" style={{ marginBottom: 16 }}>Manifest</h1>
      <div className="acct-tabs" style={{ marginBottom: 20 }}>
        {[['build', 'Build manifest'], ['history', 'Manifests']].map(([key, label]) => (
          <button key={key} className={`acct-tab ${subTab === key ? 'active' : ''}`} onClick={() => setSubTab(key)}>{label}</button>
        ))}
      </div>
      {subTab === 'build' && <BuildManifest />}
      {subTab === 'history' && <ManifestHistory />}
    </div>
  );
}

// Sub-regions are destination airports, resolved per-order from the
// receiver's postcode (Order.airportCode) — not hand-assigned per zone,
// since a single pricing zone can genuinely span several real airports.
// A manifest may combine orders bound for several different airports, as
// long as they're all in the same destination country — the airport chips
// below are multi-select (all start selected for the chosen country) for
// exactly that reason.
function BuildManifest() {
  const [airports, setAirports] = useState([]);
  const [countries, setCountries] = useState([]);
  const [loadingAirports, setLoadingAirports] = useState(true);
  const [selectedCountries, setSelectedCountries] = useState([]);
  const [selectedAirportCodes, setSelectedAirportCodes] = useState([]);
  const [eligibleOrders, setEligibleOrders] = useState([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [selectedOrderIds, setSelectedOrderIds] = useState([]);
  const [selectedOriginStates, setSelectedOriginStates] = useState([]);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [justCreated, setJustCreated] = useState(null);
  const [detailOrder, setDetailOrder] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');

  async function openDetail(id) {
    const { data } = await client.get(`/orders/${id}`);
    setDetailOrder(data.order);
  }

  function loadAirports() {
    setLoadingAirports(true);
    Promise.all([
      client.get('/admin/manifests/available-airports'),
      client.get('/quote/countries'),
    ]).then(([airportsRes, countriesRes]) => {
      setAirports(airportsRes.data.airports);
      setCountries(countriesRes.data.countries);
      setLoadingAirports(false);
    }).catch(() => setLoadingAirports(false));
  }
  useEffect(loadAirports, []);

  const countryCodes = [...new Set(airports.map((a) => a.countryCode))].sort();

  useEffect(() => {
    if (selectedCountries.length === 0 && countryCodes.length > 0) pickCountry(countryCodes[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [airports]);

  const airportsForCountries = airports.filter((a) => selectedCountries.includes(a.countryCode));

  function resetAirportsFor(countries) {
    setSelectedAirportCodes(airports.filter((a) => countries.includes(a.countryCode)).map((a) => a.airportCode));
  }

  // Clicking a non-European country always resets to just that one country
  // (the original, strict single-country behaviour). Clicking a European
  // country toggles it into/out of the current selection — but only when
  // every other currently-selected country is also European; clicking a
  // European chip while a non-European one is active instead starts a
  // fresh European selection, since mixing the two is never allowed.
  function pickCountry(code) {
    setJustCreated(null);
    const isEurope = EUROPE_COUNTRY_CODES.includes(code);
    if (!isEurope) {
      setSelectedCountries([code]);
      resetAirportsFor([code]);
      return;
    }
    const allCurrentAreEurope = selectedCountries.every((c) => EUROPE_COUNTRY_CODES.includes(c));
    const next = allCurrentAreEurope
      ? (selectedCountries.includes(code) ? selectedCountries.filter((c) => c !== code) : [...selectedCountries, code])
      : [code];
    setSelectedCountries(next);
    resetAirportsFor(next);
  }

  function toggleAirport(code) {
    setSelectedAirportCodes((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
    setJustCreated(null);
  }

  function loadEligibleOrders() {
    if (selectedCountries.length === 0 || selectedAirportCodes.length === 0) { setEligibleOrders([]); return; }
    setLoadingOrders(true);
    client.get('/admin/manifests/eligible-orders', { params: { countryCode: selectedCountries.join(','), airportCode: selectedAirportCodes.join(',') } })
      .then(({ data }) => { setEligibleOrders(data.orders); setSelectedOrderIds([]); setLoadingOrders(false); })
      .catch(() => setLoadingOrders(false));
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(loadEligibleOrders, [selectedCountries.join(','), selectedAirportCodes.join(',')]);

  // Origin (sender) state — only shown once real eligible orders exist, and
  // only the states actually present among them (not every pickup state in
  // the system). Multi-select, same as the destination airport chips —
  // defaults to every state selected whenever the eligible-orders pool
  // changes. A handful of addresses have no state on file at all; those
  // group under one "Unspecified" chip rather than silently vanishing from
  // the list. Sender is always India here, so normalizeRegionValue('IN', …)
  // collapses old orders that stored the raw code ("AP") together with
  // newer ones that store the expanded name ("Andhra Pradesh") — without
  // this they'd show up as two separate chips for the same real state.
  const UNSPECIFIED_STATE = '__unspecified__';
  function originState(o) {
    return normalizeRegionValue('IN', o.senderAddress?.state) || UNSPECIFIED_STATE;
  }
  const originStates = [...new Set(eligibleOrders.map(originState))].sort((a, b) => {
    if (a === UNSPECIFIED_STATE) return 1;
    if (b === UNSPECIFIED_STATE) return -1;
    return a.localeCompare(b);
  });

  useEffect(() => {
    setSelectedOriginStates(originStates);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eligibleOrders]);

  function toggleOriginState(state) {
    setSelectedOriginStates((prev) => (prev.includes(state) ? prev.filter((s) => s !== state) : [...prev, state]));
  }

  const visibleOrders = eligibleOrders.filter((o) => selectedOriginStates.includes(originState(o)));

  // Client-side only — eligibleOrders is already fetched in full for this
  // tab (see loadEligibleOrders), so there's no server round-trip to debounce,
  // just a filter over what's already on screen. Matches order #, both
  // addresses' city, and the receiver's name — the fields staff actually
  // recognize an order by.
  const searchedOrders = visibleOrders.filter((o) => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return true;
    const haystack = [o.orderNumber, o.senderAddress?.city, o.receiverAddress?.city, o.receiverAddress?.contactName]
      .filter(Boolean).join(' ').toLowerCase();
    return haystack.includes(term);
  });

  function toggleOrder(id) {
    setSelectedOrderIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleSelectAll() {
    const visibleIds = searchedOrders.map((o) => o.id);
    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedOrderIds.includes(id));
    setSelectedOrderIds((prev) => (allVisibleSelected ? prev.filter((id) => !visibleIds.includes(id)) : [...new Set([...prev, ...visibleIds])]));
  }

  function onCreated(manifest) {
    setShowCreateModal(false);
    setJustCreated(manifest);
    loadEligibleOrders();
    loadAirports();
  }

  const selectedOrders = eligibleOrders.filter((o) => selectedOrderIds.includes(o.id));
  const selectedOrderAirportCodes = [...new Set(selectedOrders.map((o) => o.airportCode))];
  const selectedAirportObjs = airports.filter((a) => selectedOrderAirportCodes.includes(a.airportCode));
  const selectedWeightKg = selectedOrders.reduce((sum, o) => sum + Number(o.chargeableWeightKg), 0);

  if (loadingAirports) return <LoadingLogo />;

  return (
    <div>
      {countryCodes.length === 0 ? (
        <p className="lead" style={{ fontSize: 13.5 }}>No orders with a resolved destination airport are waiting to be manifested right now.</p>
      ) : (
        <>
          {/* .loc — same compact/navy-active chip treatment already used for
              every other country/airport/state filter in the admin panel
              (Pickup orders' delivery-country/airport/state/hub chips).
              These three rows were still on the older, larger, green-active
              base .chip-filter style. */}
          <div className="chip-filter-row">
            {countryCodes.map((code) => (
              <div key={code} className={`chip-filter loc ${selectedCountries.includes(code) ? 'active' : ''}`} onClick={() => pickCountry(code)}>
                {countryLabel(code, countries)}
              </div>
            ))}
          </div>
          <p style={{ fontSize: 11.5, color: 'var(--slate-light)', marginTop: -6, marginBottom: 14 }}>
            Multiple European countries can be selected together to share one manifest — every other country must be selected on its own.
          </p>

          <div className="chip-filter-row">
            {airportsForCountries.map((a) => (
              <div key={a.airportCode} className={`chip-filter loc ${selectedAirportCodes.includes(a.airportCode) ? 'active' : ''}`} onClick={() => toggleAirport(a.airportCode)}>
                {a.name === a.airportCode ? a.airportCode : `${a.name} (${a.airportCode})`} · {a.count}
              </div>
            ))}
          </div>
          <p style={{ fontSize: 11.5, color: 'var(--slate-light)', marginTop: -6, marginBottom: 14 }}>Multiple airports can be selected together — orders for all of them can share one manifest.</p>

          {originStates.length > 0 && (
            <>
              <div className="chip-filter-row">
                <div className="chip-filter loc active">🇮🇳 India</div>
                {originStates.map((s) => (
                  <div key={s} className={`chip-filter loc ${selectedOriginStates.includes(s) ? 'active' : ''}`} onClick={() => toggleOriginState(s)}>
                    {s === UNSPECIFIED_STATE ? 'Unspecified' : abbreviateInState(s)}
                  </div>
                ))}
              </div>
              <p style={{ fontSize: 11.5, color: 'var(--slate-light)', marginTop: -6, marginBottom: 14 }}>Multiple origin states can be selected together too.</p>
            </>
          )}

          {justCreated && (
            <div className="card" style={{ padding: 14, marginBottom: 16, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', background: 'var(--paper)' }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--navy)' }}>Manifest {justCreated.manifestNumber} created — {justCreated.orderCount} orders, {justCreated.totalQty} qty, {Number(justCreated.totalWeightKg).toFixed(2)} kg</span>
              <button className="btn btn-outline btn-sm" onClick={() => downloadBlob(`/admin/manifests/${justCreated.id}/download`, `${justCreated.manifestNumber}.pdf`)}>Download sheet</button>
            </div>
          )}

          {selectedAirportCodes.length > 0 && (
            <>
              <form className="search-box" style={{ marginBottom: 14, maxWidth: 360 }} onSubmit={(e) => e.preventDefault()}>
                🔍<input placeholder="Search order #, address…" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
              </form>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: searchedOrders.length > 0 ? 'pointer' : 'default' }}>
                  {searchedOrders.length > 0 && (
                    <input type="checkbox" checked={searchedOrders.every((o) => selectedOrderIds.includes(o.id))} onChange={toggleSelectAll} />
                  )}
                  {selectedOrderIds.length} selected · {searchedOrders.length} shown · Weight: {selectedWeightKg.toFixed(2)} kg
                </label>
                <button className="btn btn-primary btn-sm" disabled={selectedOrderIds.length === 0} onClick={() => setShowCreateModal(true)}>
                  Create Manifest
                </button>
              </div>

              {loadingOrders ? <LoadingLogo /> : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead><tr><th></th><th>Order #</th><th>From Address</th><th>To Address</th><th>Service</th><th>Hub</th><th>Booked date</th><th>Qty</th><th>Weight</th><th>Status</th></tr></thead>
                    <tbody>
                      {searchedOrders.map((o) => (
                        <tr key={o.id}>
                          <td><input type="checkbox" checked={selectedOrderIds.includes(o.id)} onChange={() => toggleOrder(o.id)} /></td>
                          <td className="mono"><button className="t-oid" onClick={() => openDetail(o.id)}>{o.orderNumber}</button></td>
                          <td>{o.senderAddress?.city}, {o.senderAddress?.countryCode}</td>
                          <td>{o.receiverAddress?.city}, {o.receiverAddress?.countryCode}</td>
                          <td>{o.service?.name || '—'}</td>
                          <td>{o.hubName || '—'}</td>
                          <td>{formatDateShort(o.createdAt)}</td>
                          <td>{o.qty}</td>
                          <td>{Number(o.chargeableWeightKg).toFixed(2)} kg</td>
                          <td><span className={`pill ${STATUS_PILL[o.status] || 'pill-navy'}`}>{statusLabel(o.status)}</span></td>
                        </tr>
                      ))}
                      {searchedOrders.length === 0 && <tr><td colSpan={10} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '24px 0' }}>No eligible orders match these filters right now.</td></tr>}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}

      {showCreateModal && (
        <CreateManifestModal
          airports={selectedAirportObjs}
          orderIds={selectedOrderIds}
          onClose={() => setShowCreateModal(false)}
          onCreated={onCreated}
        />
      )}
      {detailOrder && <OrderDetailModal order={detailOrder} onClose={() => setDetailOrder(null)} />}
    </div>
  );
}

const NEW_OPTION = '__new__';

function CreateManifestModal({ airports, orderIds, onClose, onCreated }) {
  const [regions, setRegions] = useState([]);
  const [fromAirportCode, setFromAirportCode] = useState('');
  const [regionSelection, setRegionSelection] = useState('');
  // Defaults to today (the common case — cargo usually flies out the day
  // it's manifested) but is its own editable field, since that's not
  // always true. Manifest date itself isn't user input at all — the
  // backend always stamps it as "today" (see manifest.controller.js).
  const [departureDate, setDepartureDate] = useState(todayIso());
  const [airlineCode, setAirlineCode] = useState('');
  const [departureTime, setDepartureTime] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showValidation, setShowValidation] = useState(false);
  const formRef = useRef(null);

  const [newRegion, setNewRegion] = useState({
    code: airports.length === 1 ? airports[0].airportCode : '',
    name: '',
    countryCode: airports[0]?.countryCode || '',
    airportAddress: '',
  });
  const [addingRegion, setAddingRegion] = useState(false);

  useEffect(() => {
    client.get('/admin/manifest-regions').then((regionsRes) => {
      const activeRegions = regionsRes.data.regions.filter((r) => r.isActive);
      setRegions(activeRegions);
      if (airports.length === 1) {
        const match = activeRegions.find((r) => r.code === airports[0].airportCode);
        if (match) setRegionSelection(match.id);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    });
  }, []);

  function pickRegion(value) {
    setRegionSelection(value);
  }

  async function submitNewRegion() {
    if (!newRegion.code.trim() || !newRegion.name.trim() || !newRegion.countryCode.trim() || !newRegion.airportAddress.trim()) return;
    setAddingRegion(true);
    setError('');
    try {
      const { data } = await client.post('/admin/manifest-regions', newRegion);
      setRegions((prev) => [...prev, data.region]);
      setRegionSelection(data.region.id);
      setNewRegion({ code: '', name: '', countryCode: '', airportAddress: '' });
    } catch (err) {
      setError(err.response?.data?.error || 'Could not add this destination airport.');
    } finally {
      setAddingRegion(false);
    }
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
    if (!regionSelection || regionSelection === NEW_OPTION) return;
    const region = regions.find((r) => r.id === regionSelection);
    if (!region) return;
    setSubmitting(true);
    setError('');
    try {
      const fromAirport = INDIAN_AIRPORTS.find((a) => a.code === fromAirportCode);
      const airline = AIRLINES.find((a) => a.code === airlineCode);
      const { data } = await client.post('/admin/manifests', {
        orderIds,
        toAddress: region.airportAddress,
        fromAirportCode: fromAirport?.code || null,
        fromAirportName: fromAirport?.name || null,
        departureDate,
        airlineCode: airline?.code || null,
        airlineName: airline?.name || null,
        departureTime: departureTime || null,
      });
      onCreated(data.manifest);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not create this manifest.');
      setSubmitting(false);
    }
  }

  const codes = airports.map((a) => a.airportCode);

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h3 style={{ fontSize: 17 }}>Create manifest</h3>
          <button onClick={onClose} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--slate-light)', marginBottom: 16 }}>{orderIds.length} order{orderIds.length === 1 ? '' : 's'} selected{codes.length ? `, routing via ${codes.join(', ')}` : ''}.</p>
        <form ref={formRef} noValidate onSubmit={submit} className={`form-stack ${showValidation ? 'validate-shown' : ''}`}>
          <FromAirportField value={fromAirportCode} onChange={setFromAirportCode} />

          <div className="field">
            <label>To Airport <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
            <select className="select" required value={regionSelection} onChange={(e) => pickRegion(e.target.value)}>
              <option value="">Choose destination airport…</option>
              {regions.map((r) => <option key={r.id} value={r.id}>{r.code} — {r.name}</option>)}
              <option value={NEW_OPTION}>+ Add new destination airport…</option>
            </select>
          </div>
          {regionSelection === NEW_OPTION && (
            <div className="card" style={{ padding: 12, background: 'var(--paper)', display: 'grid', gridTemplateColumns: '80px 1fr 70px', gap: 8 }}>
              <input className="input" placeholder="Code" maxLength={4} value={newRegion.code} onChange={(e) => setNewRegion({ ...newRegion, code: e.target.value.toUpperCase() })} />
              <input className="input" placeholder="Name" value={newRegion.name} onChange={(e) => setNewRegion({ ...newRegion, name: e.target.value })} />
              <input className="input" placeholder="Country" maxLength={2} value={newRegion.countryCode} onChange={(e) => setNewRegion({ ...newRegion, countryCode: e.target.value.toUpperCase() })} />
              <input className="input" placeholder="Airport cargo address" style={{ gridColumn: '1 / -1' }} value={newRegion.airportAddress} onChange={(e) => setNewRegion({ ...newRegion, airportAddress: e.target.value })} />
              <button type="button" className="btn btn-outline btn-sm" style={{ gridColumn: '1 / -1' }} disabled={addingRegion} onClick={submitNewRegion}>{addingRegion ? 'Adding…' : 'Add & use this airport'}</button>
            </div>
          )}

          <DepartureDateTimeFields date={departureDate} onDateChange={setDepartureDate} time={departureTime} onTimeChange={setDepartureTime} />
          <AirlineField value={airlineCode} onChange={setAirlineCode} />
          {error && <div className="error-text">{error}</div>}
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" style={{ flex: 1 }} disabled={submitting}>{submitting ? 'Creating…' : 'Create manifest'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ManifestHistory() {
  const [manifests, setManifests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [viewingId, setViewingId] = useState(null);

  function load() {
    setLoading(true);
    client.get('/admin/manifests').then(({ data }) => { setManifests(data.manifests); setLoading(false); }).catch(() => setLoading(false));
  }
  useEffect(load, []);

  if (loading) return <LoadingLogo />;

  return (
    <div>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Manifest #</th><th>From Airport</th><th>To Airport</th><th>Created</th><th>Orders</th><th>Qty</th><th>Weight</th><th>Created by</th><th></th></tr></thead>
          <tbody>
            {manifests.map((m) => (
              <tr key={m.id}>
                <td className="mono"><button className="t-oid" onClick={() => setViewingId(m.id)}>{m.manifestNumber}</button></td>
                <td>{m.fromAirportName || m.fromAirportCode || '—'}</td>
                <td>{m.region?.name || countryLabel(m.countryCode, [])}</td>
                <td>{formatDateTime(m.createdAt)}</td>
                <td>{m._count?.orders ?? m.orderCount}</td>
                <td>{m.totalQty}</td>
                <td>{Number(m.totalWeightKg).toFixed(2)} kg</td>
                <td style={{ fontSize: 12.5, color: 'var(--slate-light)' }}>{m.createdBy?.fullName || '—'}</td>
                <td style={{ display: 'flex', gap: 8 }}>
                  <button className="btn btn-outline btn-sm" onClick={() => setViewingId(m.id)}>Edit</button>
                  <button className="btn btn-outline btn-sm" onClick={() => downloadBlob(`/admin/manifests/${m.id}/download`, `${m.manifestNumber}.pdf`)}>Download</button>
                </td>
              </tr>
            ))}
            {manifests.length === 0 && <tr><td colSpan={9} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '24px 0' }}>No manifests created yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {viewingId && <ManifestDetailModal manifestId={viewingId} onClose={() => setViewingId(null)} onChanged={load} />}
    </div>
  );
}

function ManifestDetailModal({ manifestId, onClose, onChanged }) {
  const [manifest, setManifest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [removingId, setRemovingId] = useState(null);
  const [showAddOrders, setShowAddOrders] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const [error, setError] = useState('');
  const [detailOrder, setDetailOrder] = useState(null);

  function load() {
    setLoading(true);
    client.get(`/admin/manifests/${manifestId}`).then(({ data }) => { setManifest(data.manifest); setLoading(false); }).catch(() => setLoading(false));
  }
  useEffect(load, [manifestId]);

  function onDetailsSaved(updated) {
    setManifest(updated);
    setEditingDetails(false);
    onChanged();
  }

  async function openDetail(id) {
    const { data } = await client.get(`/orders/${id}`);
    setDetailOrder(data.order);
  }

  async function removeOrder(orderId) {
    setRemovingId(orderId);
    setError('');
    try {
      const { data } = await client.delete(`/admin/manifests/${manifestId}/orders/${orderId}`);
      setManifest(data.manifest);
      onChanged();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not remove this order.');
    } finally {
      setRemovingId(null);
    }
  }

  function onOrdersAdded(updated) {
    setManifest(updated);
    setShowAddOrders(false);
    onChanged();
  }

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 720 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
          <div>
            <h3 style={{ fontSize: 17 }}>{manifest ? manifest.manifestNumber : 'Manifest'}</h3>
            {manifest && <p style={{ fontSize: 12.5, color: 'var(--slate-light)', marginTop: 4 }}>{manifest.hub?.name} → {manifest.region?.name || manifest.toAddress}</p>}
          </div>
          <button onClick={onClose} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
        </div>

        {loading || !manifest ? <LoadingLogo size={40} /> : (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
              <span style={{ fontSize: 12.5, color: 'var(--slate)' }}>
                {manifest.orders.length} orders · {manifest.totalQty} qty · {Number(manifest.totalWeightKg).toFixed(2)} kg
                {' · '}Manifest {formatDateShort(manifest.manifestDate)}
                {manifest.departureDate && <> · Departs {formatDateShort(manifest.departureDate)}{manifest.departureTime && ` ${manifest.departureTime}`}</>}
                {manifest.airlineName && <> · {manifest.airlineName} ({manifest.airlineCode})</>}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn btn-outline btn-sm" onClick={() => setEditingDetails((v) => !v)}>{editingDetails ? 'Cancel edit' : 'Edit'}</button>
                <button className="btn btn-outline btn-sm" onClick={() => downloadBlob(`/admin/manifests/${manifest.id}/download`, `${manifest.manifestNumber}.pdf`)}>Download sheet</button>
                <button className="btn btn-primary btn-sm" onClick={() => setShowAddOrders(true)}>+ Add orders</button>
              </div>
            </div>
            {editingDetails && (
              <EditManifestDetailsForm manifest={manifest} onSaved={onDetailsSaved} onCancel={() => setEditingDetails(false)} />
            )}
            {error && <div className="error-text" style={{ marginBottom: 10 }}>{error}</div>}
            <div style={{ maxHeight: 340, overflowY: 'auto' }}>
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Order #</th><th>Receiver</th><th>Destination</th><th>Airport</th><th>Qty</th><th>Weight</th><th></th></tr></thead>
                  <tbody>
                    {manifest.orders.map((o) => (
                      <tr key={o.id}>
                        <td className="mono"><button className="t-oid" onClick={() => openDetail(o.id)}>{o.orderNumber}</button></td>
                        <td>{o.receiverAddress?.contactName || '—'}</td>
                        <td>{o.receiverAddress?.city}, {o.receiverAddress?.countryCode}</td>
                        <td className="mono">{o.airportCode}</td>
                        <td>{o.qty}</td>
                        <td>{Number(o.chargeableWeightKg).toFixed(2)} kg</td>
                        <td>
                          <button className="btn btn-outline btn-sm" disabled={removingId === o.id} onClick={() => removeOrder(o.id)}>
                            {removingId === o.id ? '…' : 'Remove'}
                          </button>
                        </td>
                      </tr>
                    ))}
                    {manifest.orders.length === 0 && <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--slate-light)', padding: '20px 0' }}>No orders left in this manifest.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>

      {showAddOrders && manifest && (
        <AddOrdersModal manifest={manifest} onClose={() => setShowAddOrders(false)} onAdded={onOrdersAdded} />
      )}
      {detailOrder && <OrderDetailModal order={detailOrder} onClose={() => setDetailOrder(null)} />}
    </div>
  );
}

// Inline edit form for the handful of manifest-level fields that can
// still change after creation — From/To airport (fixing a wrong pick),
// departure date/time, and airline. manifestDate is deliberately not
// here (see createManifest's comment on why it's fixed to the filing day).
function EditManifestDetailsForm({ manifest, onSaved, onCancel }) {
  const [regions, setRegions] = useState([]);
  const [fromAirportCode, setFromAirportCode] = useState(manifest.fromAirportCode || '');
  const [regionSelection, setRegionSelection] = useState(manifest.region?.id || '');
  const [departureDate, setDepartureDate] = useState(manifest.departureDate ? manifest.departureDate.slice(0, 10) : todayIso());
  const [departureTime, setDepartureTime] = useState(manifest.departureTime || '');
  const [airlineCode, setAirlineCode] = useState(manifest.airlineCode || '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showValidation, setShowValidation] = useState(false);
  const formRef = useRef(null);

  useEffect(() => {
    client.get('/admin/manifest-regions').then((regionsRes) => {
      setRegions(regionsRes.data.regions.filter((r) => r.isActive));
    });
  }, []);

  async function submit(e) {
    e.preventDefault();
    if (!formRef.current.checkValidity()) {
      setShowValidation(true);
      const firstInvalid = formRef.current.querySelector(':invalid');
      firstInvalid?.focus();
      firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const fromAirport = INDIAN_AIRPORTS.find((a) => a.code === fromAirportCode);
    const airline = AIRLINES.find((a) => a.code === airlineCode);
    setSubmitting(true);
    setError('');
    try {
      const { data } = await client.patch(`/admin/manifests/${manifest.id}`, {
        fromAirportCode: fromAirport?.code || null,
        fromAirportName: fromAirport?.name || null,
        regionId: regionSelection,
        departureDate,
        departureTime: departureTime || null,
        airlineCode: airline?.code || null,
        airlineName: airline?.name || null,
      });
      onSaved(data.manifest);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save these details.');
      setSubmitting(false);
    }
  }

  return (
    <form ref={formRef} noValidate onSubmit={submit} className={`card ${showValidation ? 'validate-shown' : ''}`} style={{ padding: 14, marginBottom: 14, background: 'var(--paper)', display: 'grid', gap: 10 }}>
      <div className="grid-2">
        <FromAirportField value={fromAirportCode} onChange={setFromAirportCode} />
        <div className="field">
          <label>To Airport <span style={{ color: 'var(--danger)', fontSize: 12 }}>*</span></label>
          <select className="select" required value={regionSelection} onChange={(e) => setRegionSelection(e.target.value)}>
            <option value="">Choose destination airport…</option>
            {regions.map((r) => <option key={r.id} value={r.id}>{r.code} — {r.name}</option>)}
          </select>
        </div>
      </div>
      <DepartureDateTimeFields date={departureDate} onDateChange={setDepartureDate} time={departureTime} onTimeChange={setDepartureTime} />
      <AirlineField value={airlineCode} onChange={setAirlineCode} />
      {error && <div className="error-text">{error}</div>}
      <div style={{ display: 'flex', gap: 10 }}>
        <button type="button" className="btn btn-outline btn-sm" onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary btn-sm" disabled={submitting}>{submitting ? 'Saving…' : 'Save details'}</button>
      </div>
    </form>
  );
}

function AddOrdersModal({ manifest, onClose, onAdded }) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    client.get('/admin/manifests/eligible-orders', { params: { countryCode: manifest.countryCode } })
      .then(({ data }) => { setOrders(data.orders); setLoading(false); })
      .catch(() => setLoading(false));
  }, [manifest.countryCode]);

  function toggle(id) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function submit() {
    if (selectedIds.length === 0) return;
    setSubmitting(true);
    setError('');
    try {
      const { data } = await client.post(`/admin/manifests/${manifest.id}/orders`, { orderIds: selectedIds });
      onAdded(data.manifest);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not add these orders.');
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ fontSize: 17 }}>Add orders to {manifest.manifestNumber}</h3>
          <button onClick={onClose} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
        </div>
        {loading ? <LoadingLogo size={40} /> : (
          <div style={{ maxHeight: 340, overflowY: 'auto', marginBottom: 14 }}>
            {orders.length === 0 && <p style={{ fontSize: 12.5, color: 'var(--slate-light)' }}>No further eligible orders for {countryLabel(manifest.countryCode, [])}.</p>}
            {orders.map((o) => (
              <label key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, padding: '8px 0', borderBottom: '1px solid var(--line-2)', cursor: 'pointer' }}>
                <input type="checkbox" checked={selectedIds.includes(o.id)} onChange={() => toggle(o.id)} />
                <span className="mono">{o.orderNumber}</span>
                <span className="mono" style={{ fontSize: 11.5, color: 'var(--slate)' }}>{o.airportCode}</span>
                <span style={{ color: 'var(--slate-light)' }}>{o.receiverAddress?.contactName} — {o.receiverAddress?.city}, {o.receiverAddress?.countryCode}</span>
              </label>
            ))}
          </div>
        )}
        {error && <div className="error-text" style={{ marginBottom: 10 }}>{error}</div>}
        <button className="btn btn-primary block" disabled={selectedIds.length === 0 || submitting} onClick={submit}>
          {submitting ? 'Adding…' : `Add ${selectedIds.length || ''} order${selectedIds.length === 1 ? '' : 's'}`}
        </button>
      </div>
    </div>
  );
}
