import { useEffect, useMemo, useState } from 'react';
import client from '../api/client';
import LoadingLogo from './LoadingLogo';
import { formatDateShort as fmtDate } from '../utils/dateFormat';
import { getCountryName } from '../utils/countryNames';

const SOURCE_LABEL = {
  email_quote: 'Requested quote',
  unconfirmed_order: 'Unconfirmed order',
  cancelled_order: 'Cancelled order',
};
const SOURCE_PILL = {
  email_quote: 'pill-cobalt',
  unconfirmed_order: 'pill-warn',
  cancelled_order: 'pill-danger',
};

/**
 * Orders > Unconfirmed > Leads — not an order queue, a marketing-outreach
 * contact list: everyone who's ever used "Email quote" (never booked) plus
 * every UNFINISHED/CANCELLED order's sender email, grouped one row per
 * person by GET /api/orders/leads (see listLeads in order.controller.js)
 * so the same address showing up from both sources is one contact, not two.
 */
export default function LeadsPanel() {
  const [leads, setLeads] = useState(null);
  const [q, setQ] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    client.get('/orders/leads').then(({ data }) => setLeads(data.leads)).catch(() => setLeads([]));
  }, []);

  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return leads || [];
    return (leads || []).filter((l) =>
      l.email.toLowerCase().includes(term) ||
      l.contactName?.toLowerCase().includes(term) ||
      l.countryCodes.some((c) => c.toLowerCase().includes(term) || getCountryName(c).toLowerCase().includes(term))
    );
  }, [leads, q]);

  function copyEmails() {
    navigator.clipboard.writeText(visible.map((l) => l.email).join(', '));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (leads === null) return <LoadingLogo />;

  return (
    <div>
      <div className="dash-toolbar" style={{ marginBottom: 16 }}>
        <div className="search-box" style={{ maxWidth: 360 }}>
          🔍<input placeholder="Search name, email or destination…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button className="btn btn-outline btn-sm" disabled={visible.length === 0} onClick={copyEmails}>
          {copied ? '✓ Copied' : `Copy ${visible.length} email${visible.length === 1 ? '' : 's'}`}
        </button>
      </div>

      {visible.length === 0 ? (
        <p style={{ fontSize: 12.5, color: 'var(--slate-light)' }}>
          {leads.length === 0 ? 'No leads yet — these show up once someone emails themselves a quote or starts (but never finishes) a booking.' : 'No leads match this search.'}
        </p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Email</th><th>Name</th><th>Interest</th><th>Destination(s)</th><th>Last seen</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((l) => (
                <tr key={l.email}>
                  <td>{l.email}</td>
                  <td>{l.contactName || '—'}</td>
                  <td>
                    <div className="pill-row-scroll" style={{ maxWidth: 'none' }}>
                      {l.sources.map((s) => (
                        <span key={s} className={`pill ${SOURCE_PILL[s] || 'pill-cobalt'}`}>{SOURCE_LABEL[s] || s}</span>
                      ))}
                    </div>
                  </td>
                  <td>{l.countryCodes.map((c) => getCountryName(c)).join(', ') || '—'}</td>
                  <td>{fmtDate(l.lastSeenAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
