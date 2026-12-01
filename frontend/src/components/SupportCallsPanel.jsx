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
 * to send back into it.
 */
export default function SupportCallsPanel() {
  const [calls, setCalls] = useState(null);
  const [selectedId, setSelectedId] = useState('');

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

  return (
    <div>
      <h1 className="h-lg" style={{ marginBottom: 4 }}>Calls</h1>
      <p className="lead" style={{ marginBottom: 16 }}>Phone calls handled by the AI voice agent — escalated ones need follow-up.</p>

      <div className="wa-inbox-layout">
        <div className="wa-inbox-list card">
          {calls.length === 0 ? (
            <p style={{ fontSize: 12.5, color: 'var(--slate-light)', padding: 16 }}>No calls yet.</p>
          ) : (
            calls.map((c) => (
              <button
                key={c.id}
                className={`wa-inbox-row ${selectedId === c.id ? 'active' : ''}`}
                onClick={() => setSelectedId(c.id)}
              >
                <div className="wa-inbox-row-top">
                  <span className="wa-inbox-row-name">{c.order ? `Order ${c.order.orderNumber}` : c.callerPhone}</span>
                  {c.status === 'ESCALATED' && <span className="wa-inbox-dot" aria-label="Needs follow-up" />}
                </div>
                <div className="wa-inbox-row-preview">{c.status === 'ESCALATED' ? c.escalationReason || 'Escalated' : 'Resolved'}</div>
                <div className="wa-inbox-row-time">{formatDateTime(c.createdAt)}</div>
              </button>
            ))
          )}
        </div>

        <div className="wa-inbox-thread card">
          {!selected ? (
            <p style={{ fontSize: 13, color: 'var(--slate-light)' }}>Select a call to view its transcript.</p>
          ) : (
            <>
              <div className="wa-inbox-thread-head">
                <div>
                  <h3 style={{ fontSize: 15 }}>{selected.callerPhone}</h3>
                  <span style={{ fontSize: 11.5, color: 'var(--slate-light)' }}>
                    {formatDateTime(selected.createdAt)}
                    {selected.durationSeconds != null ? ` · ${Math.round(selected.durationSeconds / 60)} min` : ''}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  {selected.order && <span className="pill pill-cobalt">Order {selected.order.orderNumber}</span>}
                  <span className={`pill ${selected.status === 'ESCALATED' ? 'pill-navy' : 'pill-success'}`}>
                    {selected.status === 'ESCALATED' ? 'Escalated' : 'Resolved'}
                  </span>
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
            </>
          )}
        </div>
      </div>
    </div>
  );
}
