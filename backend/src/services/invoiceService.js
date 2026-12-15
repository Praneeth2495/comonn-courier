const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { getCountryName } = require('../utils/countryNames');
const { sanitizePdfText } = require('../utils/pdfText');
const { STORAGE_DIR, LOGO_PATH, ensureStorageDir, money, drawLine: line, drawWatermark } = require('../utils/pdfHelpers');
const { abbreviateInState } = require('../constants/regions');

function formatAddress(addr) {
  // Ireland: show the full Eircode (pinpoints one building) instead of just
  // the 3-character routing key stored in postcode, when we have it.
  const postcodeForInvoice = addr.eircode || addr.postcode;
  const state = abbreviateInState(addr.state);
  return [addr.contactName, addr.line1, addr.line2, `${addr.city}${state ? ', ' + state : ''} ${postcodeForInvoice}`, getCountryName(addr.countryCode)]
    .filter(Boolean)
    .map(sanitizePdfText)
    .join('\n');
}

/**
 * Generates an A4 invoice PDF for the order (one invoice per order,
 * regardless of how many physical packages/labels it has).
 */
async function generateInvoicePdf(order) {
  ensureStorageDir();
  const fileName = `${order.orderNumber}-invoice.pdf`;
  const filePath = path.join(STORAGE_DIR, fileName);

  await new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);

    drawWatermark(doc);

    const headerTop = doc.y;
    if (fs.existsSync(LOGO_PATH)) {
      const logoWidth = 110;
      doc.image(LOGO_PATH, 545 - logoWidth, headerTop, { width: logoWidth });
    } else {
      doc.font('Helvetica-Bold').fontSize(16).text('COMONN', 50, headerTop, { align: 'right', width: 495 });
    }
    doc.font('Helvetica-Bold').fontSize(20).text('Tax Invoice', 50, headerTop + 4);
    doc.y = headerTop + 36;
    doc.moveDown(1);

    doc.fontSize(10);
    doc.font('Helvetica-Bold').text('Invoice #  ', 50, doc.y, { continued: true });
    doc.font('Helvetica').text(`INV-${order.orderNumber}`);
    doc.font('Helvetica-Bold').text('Order #  ', 50, doc.y, { continued: true });
    doc.font('Helvetica').text(`${order.orderNumber}`);
    doc.font('Helvetica-Bold').text('Date  ', 50, doc.y, { continued: true });
    doc.font('Helvetica').text(new Date(order.createdAt).toLocaleDateString('en-IN'));
    doc.moveDown(1);

    const colTop = doc.y;
    doc.font('Helvetica-Bold').fontSize(10).text('Bill To', 50, colTop);
    doc.font('Helvetica').fontSize(9).text(formatAddress(order.senderAddress), 50, colTop + 14, { width: 220 });
    doc.font('Helvetica-Bold').fontSize(10).text('Ship To', 320, colTop);
    doc.font('Helvetica').fontSize(9).text(formatAddress(order.receiverAddress), 320, colTop + 14, { width: 220 });
    doc.y = Math.max(doc.y, colTop + 100);
    doc.moveDown(1);

    // Name/Business name/GSTIN — only ever set for a business account (see
    // User.isBusinessAccount in Register.jsx), never shown for a plain
    // customer invoice.
    if (order.user?.isBusinessAccount) {
      doc.font('Helvetica-Bold').fontSize(9).text('Name  ', 50, doc.y, { continued: true });
      doc.font('Helvetica').text(sanitizePdfText(order.user.fullName || ''));
      doc.font('Helvetica-Bold').text('Business Name  ', 50, doc.y, { continued: true });
      doc.font('Helvetica').text(sanitizePdfText(order.user.company || ''));
      doc.font('Helvetica-Bold').text('GSTIN  ', 50, doc.y, { continued: true });
      doc.font('Helvetica').text(sanitizePdfText(order.user.gstNumber || ''));
      doc.moveDown(1);
    }

    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    doc.moveDown(0.5);

    if (order.pricingPending) {
      doc.font('Helvetica').fontSize(9).text(
        'Weight, dimensions and price will be assessed by our courier at the time of pickup. A final invoice will be issued after collection.',
        50, doc.y, { width: 495 }
      );
      doc.moveDown(1.5);
    } else {
      line(doc, 'Description', 'Amount', { bold: true });
      doc.moveDown(0.3);
      line(doc, `Freight — ${order.service.name}`, money(order.baseFreight));

      const surcharges = order.pricingBreakdown?.pricing?.surcharges || [];
      for (const s of surcharges) {
        line(doc, s.name, money(s.amount));
      }

      for (const a of order.addons || []) {
        line(doc, a.label, Number(a.amount) > 0 ? money(a.amount) : 'Free');
      }

      if (Number(order.discountTotal) > 0) {
        line(doc, `Discount (${order.promoCode || ''})`, `-${money(order.discountTotal)}`);
      }
      if (Number(order.taxTotal) > 0) {
        line(doc, `Tax (${(Number(order.taxRate) * 100).toFixed(0)}%)`, money(order.taxTotal));
      }

      doc.moveDown(0.5);
      doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
      doc.moveDown(0.5);
      line(doc, 'Total', `${money(order.grandTotal)} ${order.currency}`, { bold: true, size: 12 });
      doc.moveDown(2);
    }

    doc.font('Helvetica-Bold').fontSize(10).text('Payment', 50, doc.y);
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(9);
    const paymentStatusLabel =
      order.payment?.method === 'cash'
        ? 'Cash — to be collected at pickup'
        : order.payment?.status === 'SUCCEEDED' ? 'Paid' : order.payment?.status || 'Pending';
    doc.text(`Status: ${paymentStatusLabel}`);
    if (order.payment?.method) doc.text(`Method: ${order.payment.method}`);
    if (order.payment?.method !== 'cash' && order.payment?.updatedAt) doc.text(`Paid on: ${new Date(order.payment.updatedAt).toLocaleString('en-IN')}`);

    doc.end();
    stream.on('finish', resolve);
    stream.on('error', reject);
  });

  return { filePath, fileName };
}

module.exports = { generateInvoicePdf, STORAGE_DIR };
