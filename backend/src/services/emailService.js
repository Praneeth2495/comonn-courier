const RESEND_API_URL = 'https://api.resend.com/emails';

async function sendEmail({ to, subject, html, from, replyTo, attachments }) {
  const res = await fetch(RESEND_API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: from || process.env.EMAIL_FROM || 'Comonn <quotes@comonn.in>',
      to: [to],
      subject,
      html,
      // Lets a `from` address that can't actually receive mail (noreply@,
      // alerts@ — neither has a real inbox behind it) still honestly tell
      // the recipient "reply to this email": the reply routes here instead
      // of bouncing, rather than every sender needing its own monitored
      // mailbox.
      ...(replyTo ? { reply_to: replyTo } : {}),
      ...(attachments ? { attachments } : {}),
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    const err = new Error(`Resend API error (${res.status}): ${body}`);
    err.status = 502;
    throw err;
  }

  return res.json();
}

module.exports = { sendEmail };
