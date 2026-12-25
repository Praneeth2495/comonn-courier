import { useEffect, useState } from 'react';
import client from '../api/client';
import LoadingLogo from './LoadingLogo';
import { formatDateTime } from '../utils/dateFormat';

/**
 * Admin call log for the AI voice agent (Exotel + Sarvam + Claude — see
 * backend/src/services/voiceAgent.js) — one row per SupportCall, ESCALATED
 * ones surfaced first by the backend so staff see what needs follow-up
 * before already-resolved history. Read-only (no reply action, unlike the
 * WhatsApp inbox this mirrors) — a call already happened, there's nothing
 * to send back into it. Selecting a call opens its transcript in a popup
 * (same .modal-overlay/.modal-box pattern as the WhatsApp inbox), not a
 * second inline pane, so the list stays visible underneath.
 */
export default function SupportCallsPanel() {
  const [calls, setCalls] = useState(null);
  const [selectedId, setSelectedId] = useState('');
  const [q, setQ] = useState('');
  const [resolutionNote, setResolutionNote] = useState('');
  const [resolving, setResolving] = useState(false);

  function resolveCall(id) {
    setResolving(true);
    client
      .patch(`/admin/support-calls/${id}/resolve`, { note: resolutionNote })
      .then(({ data }) => {
        setCalls((prev) => prev.map((c) => (c.id === id ? data.call : c)));
        setResolutionNote('');
      })
      .catch(() => {})
      .finally(() => setResolving(false));
  }

  function load(silent) {
    client.get('/admin/support-calls').then(({ data }) => setCalls(data.calls)).catch(() => {
      if (!silent) setCalls([]);
    });
  }
  useEffect(() => {
    load();
    const interval = setInterval(() => load(true), 30 * 1000);
    return () => clearInterval(interval);
  }, []);

  if (calls === null) return <LoadingLogo />;

  const selected = calls.find((c) => c.id === selectedId);
  const term = q.trim().toLowerCase();
  const visibleCalls = term
    ? calls.filter((c) =>
        c.callerPhone?.toLowerCase().includes(term) ||
        c.order?.orderNumber?.toLowerCase().includes(term) ||
        c.escalationReason?.toLowerCase().includes(term)
      )
    : calls;

  return (
    <div className="page-fill-height">
      <h1 className="h-lg" style={{ marginBottom: 4 }}>Calls</h1>
      <p className="lead" style={{ marginBottom: 16 }}>Phone calls handled by the AI voice agent — escalated ones need follow-up.</p>

      <div className="dash-toolbar">
        <div className="search-box">
          🔍<input placeholder="Search phone, order #, reason…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      <div className="wa-inbox-list calls-list card">
        {visibleCalls.length === 0 ? (
          <p style={{ fontSize: 12.5, color: 'var(--slate-light)', padding: 16 }}>
            {calls.length === 0 ? 'No calls yet.' : 'No calls match this search.'}
          </p>
        ) : (
          visibleCalls.map((c) => (
            <button
              key={c.id}
              className={`wa-inbox-row calls-row ${selectedId === c.id ? 'active' : ''}`}
              onClick={() => { setSelectedId(c.id); setResolutionNote(''); }}
            >
              {/* Name+date stack in one column (left); status/reason sits in
                  its own column alongside it, rather than below — see
                  .calls-row-main in theme.css. */}
              <div className="calls-row-main">
                <div className="calls-row-left">
                  {/* Dot comes before the name here (unlike WhatsApp's own
                      use of this same row, which keeps the dot on the
                      right) — on a wide row, a dot pinned to the far right
                      corner read as disconnected from the text it's
                      actually flagging. The dot slot is always rendered
                      (just hidden when not escalated) so the number/order
                      text lines up at the same x position on every row,
                      instead of shifting left when there's no dot. */}
                  <div className="wa-inbox-row-top" style={{ justifyContent: 'flex-start' }}>
                    <span className="wa-inbox-dot" aria-hidden={c.status !== 'ESCALATED'} aria-label={c.status === 'ESCALATED' ? 'Needs follow-up' : undefined} style={{ visibility: c.status === 'ESCALATED' ? 'visible' : 'hidden' }} />
                    <span className="wa-inbox-row-name">{c.order ? `Order ${c.order.orderNumber}` : c.callerPhone}</span>
                  </div>
                  <div className="wa-inbox-row-time">{formatDateTime(c.createdAt)}</div>
                </div>
                <div className="wa-inbox-row-preview calls-row-status">{c.status === 'ESCALATED' ? c.escalationReason || 'Escalated' : 'Resolved'}</div>
              </div>
            </button>
          ))
        )}
      </div>

      <div className={`modal-overlay ${selectedId ? 'open' : ''}`} onClick={() => setSelectedId('')}>
        {selected && (
          <div className="modal-box" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <div className="wa-inbox-thread-head">
              <div>
                <h3 style={{ fontSize: 15 }}>{selected.callerPhone}</h3>
                <span style={{ fontSize: 11.5, color: 'var(--slate-light)' }}>
                  {formatDateTime(selected.createdAt)}
                  {selected.durationSeconds != null ? ` · ${Math.round(selected.durationSeconds / 60)} min` : ''}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {selected.order && <span className="pill pill-cobalt">Order {selected.order.orderNumber}</span>}
                <span className={`pill ${selected.status === 'ESCALATED' ? 'pill-navy' : 'pill-success'}`}>
                  {selected.status === 'ESCALATED' ? 'Escalated' : 'Resolved'}
                </span>
                <button onClick={() => setSelectedId('')} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
              </div>
            </div>
            {selected.escalationReason && (
              <p style={{ fontSize: 13, color: 'var(--slate)', margin: '10px 0', padding: '10px 14px', background: 'var(--paper)', borderRadius: 8 }}>
                <b>Reason:</b> {selected.escalationReason}
              </p>
            )}
            <div className="wa-thread-messages" style={{ marginTop: 10 }}>
              {(Array.isArray(selected.transcript) ? selected.transcript : []).map((turn, i) => {
                const text = Array.isArray(turn.content)
                  ? turn.content.map((b) => b.text).filter(Boolean).join(' ')
                  : typeof turn.content === 'string'
                  ? turn.content
                  : '';
                if (!text) return null;
                return (
                  <div key={i} className={`wa-bubble ${turn.role === 'assistant' ? 'out' : 'in'}`}>
                    <p>{text}</p>
                  </div>
                );
              })}
            </div>
            {selected.status === 'ESCALATED' ? (
              <div style={{ marginTop: 14, padding: '12px 14px', background: 'var(--paper)', borderRadius: 8 }}>
                <label style={{ fontSize: 12, color: 'var(--slate)', fontWeight: 600 }}>Resolution notes (optional)</label>
                <textarea
                  rows={2}
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                  placeholder="e.g. Called back, confirmed the address change"
                  style={{ width: '100%', marginTop: 6, marginBottom: 8, resize: 'vertical' }}
                />
                <button className="btn btn-primary btn-sm" disabled={resolving} onClick={() => resolveCall(selected.id)}>
                  {resolving ? 'Marking resolved…' : '✓ Mark Resolved'}
                </button>
              </div>
            ) : (
              selected.resolvedByName && (
                <p style={{ fontSize: 12, color: 'var(--slate-light)', marginTop: 14 }}>
                  Resolved by <b>{selected.resolvedByName}</b> on {formatDateTime(selected.resolvedAt)}
                  {selected.resolutionNote ? ` — "${selected.resolutionNote}"` : ''}
                </p>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}
