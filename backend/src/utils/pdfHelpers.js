const fs = require('fs');
const path = require('path');

// Shared by every PDFKit-based document (invoices, labels, manifests) —
// previously copy-pasted near-identically across 5 service files.
const STORAGE_DIR = process.env.LABEL_STORAGE_DIR || path.join(__dirname, '../../storage/labels');
const LOGO_PATH = path.join(__dirname, '../assets/logo-full.png');
const LOGO_ICON_PATH = path.join(__dirname, '../assets/logo-icon.png');

function ensureStorageDir() {
  if (!fs.existsSync(STORAGE_DIR)) fs.mkdirSync(STORAGE_DIR, { recursive: true });
}

// PDFKit's standard Helvetica font doesn't include the ₹ glyph (renders as
// a mangled superscript) — use "Rs." in generated PDFs. The web UI is
// unaffected since browsers render ₹ fine with real fonts.
function money(n) {
  return `Rs. ${Number(n).toFixed(2)}`;
}

// Advances doc.y by whichever side (label or value) actually ends up
// taller, rather than just whatever the second .text() call happens to
// leave doc.y at — without this, a label long enough to wrap onto a
// second line (e.g. a salary payslip's CTC breakdown) left doc.y sitting
// at the single-line value's height, so the next line drawn afterwards
// overlapped the label's wrapped second line instead of starting below it.
function drawLine(doc, label, value, opts = {}) {
  const font = opts.bold ? 'Helvetica-Bold' : 'Helvetica';
  const size = opts.size || 10;
  const y = doc.y;
  doc.font(font).fontSize(size);
  const labelWidth = 340;
  const labelHeight = doc.heightOfString(String(label), { width: labelWidth });
  doc.text(label, 50, y, { width: labelWidth });
  doc.font(font).fontSize(size).text(value, 400, y, { width: 145, align: 'right' });
  doc.y = y + Math.max(labelHeight, doc.currentLineHeight(true));
}

// Large, faint icon centered on the page, behind everything else — drawn
// first (pdfkit has no z-index, later draws sit on top) so all subsequent
// text remains fully legible over it. `size` defaults to the A4-page value
// (320); labelService's smaller 4x6in label page passes 170 instead.
function drawWatermark(doc, size = 320) {
  if (!fs.existsSync(LOGO_ICON_PATH)) return;
  const x = (doc.page.width - size) / 2;
  const y = (doc.page.height - size) / 2;
  doc.opacity(0.06).image(LOGO_ICON_PATH, x, y, { width: size, height: size });
  doc.opacity(1);
}

module.exports = { STORAGE_DIR, LOGO_PATH, LOGO_ICON_PATH, ensureStorageDir, money, drawLine, drawWatermark };
