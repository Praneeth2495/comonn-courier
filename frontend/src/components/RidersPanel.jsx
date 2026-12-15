import { useEffect, useMemo, useState } from 'react';
import client from '../api/client';
import LoadingLogo from './LoadingLogo';
import { fmtTime } from '../utils/attendanceFormat';
import { STATUS_LABEL, ACTIVE_STATUSES, formatAddress, isoDate, completionDate } from '../utils/driverJobs';

function groupByRegion(items) {
  const groups = new Map();
  for (const item of items) {
    const key = item.driverRegion || 'Unassigned';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.entries()].sort(([a], [b]) => {
    if (a === 'Unassigned') return 1;
    if (b === 'Unassigned') return -1;
    return a.localeCompare(b);
  });
}

/**
 * Admin/Staff-facing view into a single rider's dashboard — active jobs,
 * job history, and last known location. Read-only: status changes still
 * only happen from the rider's own app (DriverDashboard.jsx), this is just
 * for dispatch/oversight so staff don't need the rider's phone in hand.
 *
 * The rider picker used to be a single <select> — with riders now spread
 * across every region, that meant scrolling a long flat list to find one.
 * This is the same directory pattern StaffPanel's Directory tab already
 * uses (grouped table + search), rather than a new pattern of its own.
 */
export default function RidersPanel() {
  const [drivers, setDrivers] = useState(null);
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [dashboard, setDashboard] = useState(null);
  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [error, setError] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  useEffect(() => {
    client.get('/admin/drivers').then(({ data }) => setDrivers(data.drivers)).catch(() => setDrivers([]));
  }, []);

  useEffect(() => {
    if (!selectedId) { setDashboard(null); return; }
    setLoadingDashboard(true);
    setError('');
    setFromDate('');
    setToDate('');
    client.get(`/admin/drivers/${selectedId}/dashboard`)
      .then(({ data }) => setDashboard(data))
      .catch((err) => setError(err.response?.data?.error || 'Could not load this rider.'))
      .finally(() => setLoadingDashboard(false));
  }, [selectedId]);

  const filteredDrivers = useMemo(() => {
    if (!drivers) return [];
    const term = q.trim().toLowerCase();
    if (!term) return drivers;
    return drivers.filter((d) => [d.fullName, d.email, d.phone, d.driverRegion].some((v) => v?.toLowerCase().includes(term)));
  }, [drivers, q]);

  const selectedDriver = drivers?.find((d) => d.id === selectedId);

  const jobs = dashboard?.jobs || [];
  const activeJobs = jobs.filter((j) => ACTIVE_STATUSES.includes(j.status));
  const historyJobs = jobs
    .filter((j) => !ACTIVE_STATUSES.includes(j.status))
    .filter((j) => {
      if (!fromDate && !toDate) return true;
      const at = completionDate(j);
      if (!at) return true;
      const d = isoDate(new Date(at));
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      return true;
    });
  const loc = dashboard?.lastLocation;

  return (
    <div>
      <h1 className="h-lg" style={{ marginBottom: 4 }}>Riders</h1>
      <p className="lead" style={{ marginBottom: 16 }}>Pick a rider to see their active jobs, job history, and last known location.</p>

      <form className="search-box" style={{ marginBottom: 16, maxWidth: 360 }} onSubmit={(e) => e.preventDefault()}>
        🔍<input placeholder="Search name, email, phone, region…" value={q} onChange={(e) => setQ(e.target.value)} />
      </form>

      {drivers === null ? (
        <LoadingLogo />
      ) : filteredDrivers.length === 0 ? (
        <p style={{ fontSize: 12.5, color: 'var(--slate-light)', textAlign: 'center', padding: '24px 0' }}>No riders match this search.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginBottom: 28 }}>
          {groupByRegion(filteredDrivers).map(([region, regionDrivers]) => (
            <div key={region} className="card" style={{ padding: '18px 20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <h3 style={{ fontSize: 14, color: 'var(--navy)' }}>{region}</h3>
                <span className="pill pill-cobalt">{regionDrivers.length} rider{regionDrivers.length === 1 ? '' : 's'}</span>
              </div>
              <div className="table-wrap">
                <table className="data-table" style={{ tableLayout: 'fixed', width: '100%', minWidth: 520 }}>
                  <colgroup>
                    <col style={{ width: '34%' }} />
                    <col style={{ width: '36%' }} />
                    <col style={{ width: '20%' }} />
                    <col style={{ width: '10%' }} />
                  </colgroup>
                  <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th></th></tr></thead>
                  <tbody>
                    {regionDrivers.map((d) => (
                      <tr key={d.id} style={{ background: d.id === selectedId ? 'var(--paper)' : undefined }}>
                        <td><button className="t-oid" onClick={() => setSelectedId(d.id)}>{d.fullName}</button></td>
                        <td style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.email || '—'}</td>
                        <td className="mono">{d.phone || '—'}</td>
                        <td>
                          <button className="btn btn-outline btn-sm" onClick={() => setSelectedId(d.id)}>
                            {d.id === selectedId ? 'Viewing' : 'View'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      {error && <div className="error-text" style={{ marginBottom: 14 }}>{error}</div>}

      {!selectedId ? null : loadingDashboard ? (
        <LoadingLogo />
      ) : dashboard ? (
        <>
          <div className="card date-toolbar riders-toolbar" style={{ marginBottom: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 14 }}>
            <div className="riders-toolbar-fields" style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, color: 'var(--slate)', fontWeight: 600 }}>History from</span>
              <input className="input" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(toDate && e.target.value > toDate ? toDate : e.target.value)} />
              <span style={{ fontSize: 12.5, color: 'var(--slate)' }}>to</span>
              <input className="input" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(fromDate && e.target.value < fromDate ? fromDate : e.target.value)} />
              {(fromDate || toDate) && <button type="button" className="btn btn-outline btn-sm" onClick={() => { setFromDate(''); setToDate(''); }}>Clear</button>}
            </div>
            <div className="riders-toolbar-count">
              <span className="lbl" style={{ display: 'block', marginBottom: 2 }}>Orders in this selection</span>
              <span style={{ fontSize: 22, fontWeight: 700, color: 'var(--navy)' }}>{historyJobs.length}</span>
            </div>
          </div>

          <div className="card riders-header" style={{ padding: 20, marginBottom: 20 }}>
            <div className="riders-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <h3 style={{ fontSize: 16 }}>{dashboard.driver.fullName}</h3>
                <div style={{ fontSize: 12.5, color: 'var(--slate-light)' }}>{dashboard.driver.email}{dashboard.driver.phone ? ` · ${dashboard.driver.phone}` : ''}</div>
                <button type="button" className="btn btn-outline btn-sm" style={{ marginTop: 10 }} onClick={() => setSelectedId('')}>← Back to all riders</button>
              </div>
              <div className="riders-header-loc">
                <span className="lbl" style={{ display: 'block', marginBottom: 4 }}>Last known location</span>
                {loc ? (
                  <>
                    <span className={`pill ${loc.clockedIn ? 'pill-success' : 'pill-navy'}`}>{loc.clockedIn ? 'Clocked in' : 'Clocked out'}</span>
                    <div style={{ fontSize: 13, marginTop: 6 }}>
                      {loc.lat && loc.lng ? (
                        <a href={`https://www.google.com/maps?q=${loc.lat},${loc.lng}`} target="_blank" rel="noreferrer">{loc.area || `${loc.lat}, ${loc.lng}`}</a>
                      ) : (loc.area || '—')}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--slate-light)' }}>as of {fmtTime(loc.at)}</div>
                  </>
                ) : (
                  <div style={{ fontSize: 13, color: 'var(--slate-light)' }}>No attendance recorded yet</div>
                )}
              </div>
            </div>
          </div>

          <h3 className="h-md" style={{ marginBottom: 12 }}>Active jobs</h3>
          {activeJobs.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginBottom: 28 }}>
              {activeJobs.map((j) => <JobCard key={j.id} job={j} />)}
            </div>
          ) : (
            <p className="lead" style={{ fontSize: 13.5, marginBottom: 28 }}>No active jobs.</p>
          )}

          <h3 className="h-md" style={{ marginBottom: 12 }}>Job history</h3>
          {historyJobs.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {historyJobs.map((j) => <JobCard key={j.id} job={j} />)}
            </div>
          ) : (
            <p className="lead" style={{ fontSize: 13.5 }}>No completed jobs yet.</p>
          )}
        </>
      ) : null}
    </div>
  );
}

function JobCard({ job }) {
  const totalBoxQty = job.items?.reduce((sum, it) => sum + it.quantity, 0) || 1;
  const stage = job.status === 'PICKED_UP' ? 'Picked up' : job.driverArrivedAt ? 'Arrived' : null;

  return (
    <div className="card" style={{ padding: 22 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
        <div>
          <h3 style={{ fontSize: 16 }}>Order <span className="mono">{job.orderNumber}</span></h3>
          <span
            className={`pill ${job.status === 'CANCELLED' ? 'pill-danger' : ['PICKED_UP', 'ORIGIN_CUSTOMS_CLEARED', 'IN_TRANSIT', 'CLEARED_DESTINATION_CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED'].includes(job.status) ? 'pill-success' : 'pill-cobalt'}`}
            style={{ marginTop: 6, display: 'inline-block' }}
          >
            {STATUS_LABEL[job.status] || job.status}
          </span>
          {stage && <span className="pill pill-navy" style={{ marginTop: 6, marginLeft: 6, display: 'inline-block' }}>{stage}</span>}
        </div>
        {job.pickupDate && <div className="riders-job-pickupdate" style={{ fontSize: 13, color: 'var(--slate)' }}>Pickup date<br /><b>{job.pickupDate}</b></div>}
      </div>

      <div className="detail-grid">
        <div className="detail-row" style={{ gridColumn: '1/-1' }}>
          <span className="k">Pickup from</span>
          <span className="v">{job.senderAddress?.contactName} · {job.senderAddress?.phone}</span>
        </div>
        <div className="detail-row" style={{ gridColumn: '1/-1' }}>
          <span className="k">Address</span>
          <span className="v">{formatAddress(job.senderAddress)}</span>
        </div>
        <div className="detail-row"><span className="k">Service</span><span className="v">{job.service?.name}</span></div>
        <div className="detail-row"><span className="k">Items</span><span className="v">{totalBoxQty} {totalBoxQty === 1 ? 'package' : 'packages'}</span></div>
        <div className="detail-row" style={{ gridColumn: '1/-1' }}>
          <span className="k">Destination</span>
          <span className="v">{job.receiverAddress?.city}{job.receiverAddress?.state ? `, ${job.receiverAddress.state}` : ''}, {job.receiverAddress?.countryCode}</span>
        </div>
      </div>
    </div>
  );
}
