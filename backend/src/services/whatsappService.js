// Gupshup BSP client — replaced the direct Meta Cloud API integration after
// Meta Business Manager blocked adding a payment method on the WABA
// directly. Gupshup fronts the same underlying Meta infrastructure (our
// number/templates migrated over with their verified status intact), so
// messages still have to go through pre-approved templates — these ids are
// Gupshup's own template ids (apps.gupshup.io > WhatsApp > COMONN app >
// Templates), not Meta's.
const TEMPLATE_IDS = {
  order_confirmed: '66ba59dd-9108-4923-96ba-5733be5af2ac',
  order_picked_up: 'efad0fb4-d569-4577-be01-95a1efb7e749',
  order_out_for_delivery: '5217a858-1e44-4035-886b-6ddf9c2f91d9',
  // Submitted via Gupshup's template API 2026-10-25, status PENDING at
  // submission time — if either send starts failing with a template-not-
  // approved error, check apps.gupshup.io > WhatsApp > COMONN app >
  // Templates for the current approval state.
  admin_order_alert: 'ec82e6c0-3c0f-472d-af02-4fdff67be196',
  admin_daily_summary: '49032cef-7087-44dc-a220-64ac5959811a',
  // Not yet submitted/approved in Gupshup's console — pendingOrderReminder.js
  // skips the WhatsApp send (logs instead of throwing) until this is filled
  // in with a real template id. The email half of that reminder works today
  // regardless, no approval needed for that.
  pending_order_reminder: '',
  // Submitted via Gupshup's console 2026-11-29 — order_cancelled and
  // order_origin_customs_cleared came back APPROVED already; the other
  // three were still PENDING Meta review at submission time. Sends using a
  // still-pending id just fail with a template-not-approved error until
  // Gupshup's console shows APPROVED — check there if one starts failing.
  order_cancelled: 'ae226ed0-413e-4514-b3a7-eccdb38dfc0e',
  order_origin_customs_cleared: '21ff2e0a-4836-4ad2-8acb-da0faa23b2a1',
  order_in_transit: 'd33958db-a833-4fa2-a99c-7e3277420841',
  order_destination_customs_cleared: 'f478ec08-f51e-4ea1-8ac2-975c9fc82b49',
  order_delivered: '6460e7ab-a712-44fe-a643-94579a22ad4e',
};

// params must already be in the template's flat left-to-right order — body
// placeholders first ({{1}}, {{2}}, ...), then the button's dynamic-URL
// suffix (if any) appended last. See the "Use Template" setup for each
// template in the Gupshup console for exact ordering.
async function sendTemplateMessage({ to, templateName, params = [] }) {
  const templateId = TEMPLATE_IDS[templateName];
  if (!templateId) {
    const err = new Error(`No Gupshup template id configured for "${templateName}"`);
    err.status = 500;
    throw err;
  }

  const body = new URLSearchParams({
    channel: 'whatsapp',
    source: process.env.GUPSHUP_SOURCE_NUMBER,
    destination: to,
    'src.name': 'COMONN',
    template: JSON.stringify({ id: templateId, params: params.map(String) }),
  });

  const res = await fetch('https://api.gupshup.io/wa/api/v1/template/msg', {
    method: 'POST',
    headers: {
      apikey: process.env.GUPSHUP_API_KEY,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.status === 'error') {
    const err = new Error(`Gupshup API error (${res.status}): ${JSON.stringify(data)}`);
    err.status = 502;
    throw err;
  }
  // Normalized to look like the old Meta response shape so callers (and the
  // WhatsappMessage audit log) don't need to change: messages[0].id.
  return { messages: [{ id: data.messageId }], status: data.status };
}

// Freeform session reply (staff typing back to a customer) — a different
// Gupshup endpoint from the template send above (`/msg`, not
// `/template/msg`) since this isn't a pre-approved template. WhatsApp only
// allows freeform messages within 24h of the customer's last inbound
// message; outside that window Gupshup rejects this and the real error
// message below is what the admin inbox shows the staff member, rather
// than silently failing — no template-picker fallback for this in v1.
async function sendSessionMessage({ to, body }) {
  const params = new URLSearchParams({
    channel: 'whatsapp',
    source: process.env.GUPSHUP_SOURCE_NUMBER,
    destination: to,
    'src.name': 'COMONN',
    message: JSON.stringify({ type: 'text', text: body }),
  });

  const res = await fetch('https://api.gupshup.io/wa/api/v1/msg', {
    method: 'POST',
    headers: {
      apikey: process.env.GUPSHUP_API_KEY,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.status === 'error') {
    const err = new Error(`Gupshup API error (${res.status}): ${JSON.stringify(data)}`);
    err.status = 502;
    throw err;
  }
  return { messages: [{ id: data.messageId }], status: data.status };
}

module.exports = { sendTemplateMessage, sendSessionMessage };
