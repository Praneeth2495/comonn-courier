import { useEffect, useState } from 'react';
import client from '../api/client';
import LoadingLogo from './LoadingLogo';
import WhatsappThread from './WhatsappThread';
import { formatDateTime } from '../utils/dateFormat';

/**
 * Admin WhatsApp inbox — one conversation per phone number that has ever
 * sent/received a freeform message, polled the same way every other admin
 * panel refreshes its list (StorageAdminPanel.jsx/RidersPanel.jsx).
 */
export default function WhatsappInboxPanel() {
  const [conversations, setConversations] = useState(null);
  const [selectedPhone, setSelectedPhone] = useState('');
  const [thread, setThread] = useState(null);
  const [loadingThread, setLoadingThread] = useState(false);
  // '' = all conversations, 'LABELLED' = any label set, or one specific
  // label string — lets staff come back later and find whatever they
  // flagged, instead of scrolling the whole inbox looking for it.
  const [q, setQ] = useState('');
  const [labelFilter, setLabelFilter] = useState('');
  const [labelDraft, setLabelDraft] = useState('');
  const [savingLabel, setSavingLabel] = useState(false);

  function loadConversations(silent) {
    client.get('/admin/whatsapp/conversations').then(({ data }) => setConversations(data.conversations)).catch(() => {
      if (!silent) setConversations([]);
    });
  }
  useEffect(() => {
    loadConversations();
    const interval = setInterval(() => loadConversations(true), 30 * 1000);
    return () => clearInterval(interval);
  }, []);

  function loadThread(phone) {
    setSelectedPhone(phone);
    setLoadingThread(true);
    client.get(`/admin/whatsapp/conversations/${phone}`).then(({ data }) => {
      setThread(data);
      setLabelDraft(data.label || '');
      // Opening a conversation is what marks it read server-side (see
      // getConversation) — the dot clears immediately in this list too,
      // without waiting for the next poll.
      setConversations((prev) => prev?.map((c) => (c.phone === phone ? { ...c, needsReply: false } : c)));
    }).finally(() => setLoadingThread(false));
  }

  async function saveLabel(label) {
    if (!selectedPhone) return;
    setSavingLabel(true);
    try {
      const { data } = await client.patch(`/admin/whatsapp/conversations/${selectedPhone}/label`, { label });
      setLabelDraft(data.label || '');
      setThread((prev) => (prev ? { ...prev, label: data.label } : prev));
      setConversations((prev) => prev?.map((c) => (c.phone === selectedPhone ? { ...c, label: data.label } : c)));
    } finally {
      setSavingLabel(false);
    }
  }

  function onSent(reply) {
    setThread((prev) => (prev ? { ...prev, messages: [...prev.messages, reply] } : prev));
    loadConversations(true);
  }

  function closeThread() {
    setSelectedPhone('');
    setThread(null);
  }

  if (conversations === null) return <LoadingLogo />;

  const existingLabels = [...new Set(conversations.map((c) => c.label).filter(Boolean))].sort();
  const term = q.trim().toLowerCase();
  const visibleConversations = conversations.filter((c) => {
    if (labelFilter === 'LABELLED' ? !c.label : labelFilter && c.label !== labelFilter) return false;
    if (!term) return true;
    return (
      c.phone.toLowerCase().includes(term) ||
      c.customerName?.toLowerCase().includes(term) ||
      c.lastMessage.body?.toLowerCase().includes(term)
    );
  });

  return (
    <div className="page-fill-height">
      <h1 className="h-lg" style={{ marginBottom: 4 }}>WhatsApp</h1>
      <p className="lead" style={{ marginBottom: 16 }}>Customer replies to order notifications, and your own replies back.</p>

      <div className="dash-toolbar" style={{ marginBottom: existingLabels.length > 0 ? 14 : 0 }}>
        <div className="search-box">
          🔍<input placeholder="Search name, phone, message…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      {existingLabels.length > 0 && (
        <div className="chip-filter-row" style={{ marginBottom: 14 }}>
          <div className={`chip-filter loc ${!labelFilter ? 'active' : ''}`} onClick={() => setLabelFilter('')}>All</div>
          <div className={`chip-filter loc ${labelFilter === 'LABELLED' ? 'active' : ''}`} onClick={() => setLabelFilter('LABELLED')}>Labelled</div>
          {existingLabels.map((l) => (
            <div key={l} className={`chip-filter loc ${labelFilter === l ? 'active' : ''}`} onClick={() => setLabelFilter(l)}>{l}</div>
          ))}
        </div>
      )}

      <div className="wa-inbox-list calls-list card">
        {visibleConversations.length === 0 ? (
          <p style={{ fontSize: 12.5, color: 'var(--slate-light)', padding: 16 }}>
            {conversations.length === 0 ? 'No conversations yet.' : 'No conversations match this filter.'}
          </p>
        ) : (
          visibleConversations.map((c) => (
            <button
              key={c.phone}
              className={`wa-inbox-row ${selectedPhone === c.phone ? 'active' : ''}`}
              onClick={() => loadThread(c.phone)}
            >
              <div className="wa-inbox-row-top">
                <span className="wa-inbox-row-name">{c.customerName || c.phone}</span>
                {c.needsReply && <span className="wa-inbox-dot" aria-label="Needs reply" />}
              </div>
              {c.label && <span className="pill pill-cobalt" style={{ marginBottom: 4 }}>{c.label}</span>}
              <div className="wa-inbox-row-preview">{c.lastMessage.direction === 'OUT' ? 'You: ' : ''}{c.lastMessage.body}</div>
              <div className="wa-inbox-row-time">{formatDateTime(c.lastMessage.createdAt)}</div>
            </button>
          ))
        )}
      </div>

      <div className={`modal-overlay ${selectedPhone ? 'open' : ''}`} onClick={closeThread}>
        {selectedPhone && (
          <div className="modal-box" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            {loadingThread || !thread ? (
              <LoadingLogo size={36} />
            ) : (
              <>
                <div className="wa-inbox-thread-head">
                  <div>
                    <h3 style={{ fontSize: 15 }}>{thread.customerName || thread.phone}</h3>
                    <span style={{ fontSize: 11.5, color: 'var(--slate-light)' }}>{thread.phone}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {thread.order && <span className="pill pill-cobalt">Order {thread.order.orderNumber}</span>}
                    <button onClick={closeThread} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
                  </div>
                </div>
                <form onSubmit={(e) => { e.preventDefault(); saveLabel(labelDraft); }} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
                  <input
                    className="input"
                    style={{ fontSize: 12.5, padding: '6px 10px', maxWidth: 220 }}
                    placeholder="Add a label (e.g. Follow up)"
                    value={labelDraft}
                    onChange={(e) => setLabelDraft(e.target.value)}
                  />
                  <button type="submit" className="btn btn-outline btn-sm" disabled={savingLabel || labelDraft === (thread.label || '')}>
                    {savingLabel ? 'Saving…' : 'Save'}
                  </button>
                  {thread.label && (
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => saveLabel('')}>
                      Clear
                    </button>
                  )}
                </form>
                <WhatsappThread phone={thread.phone} orderId={thread.order?.id} messages={thread.messages} onSent={onSent} />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
