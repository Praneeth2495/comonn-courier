const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const counts = {};

  await prisma.$transaction(async (tx) => {
    // 1. Required-FK dependents of Order — delete entirely, since every
    // order is being removed.
    counts.invoice = (await tx.invoice.deleteMany({})).count;
    counts.payment = (await tx.payment.deleteMany({})).count;
    counts.balancePayment = (await tx.balancePayment.deleteMany({})).count;
    counts.whatsappMessage = (await tx.whatsappMessage.deleteMany({})).count;
    counts.trackingEvent = (await tx.trackingEvent.deleteMany({})).count;
    counts.label = (await tx.label.deleteMany({ where: { orderId: { not: null } } })).count;

    // 2. Nullable-FK references to Order — detach instead of deleting the
    // row, so wallet ledger/WhatsApp conversation/call history survives.
    counts.walletTransactionDetached = (await tx.walletTransaction.updateMany({
      where: { orderId: { not: null } },
      data: { orderId: null },
    })).count;
    counts.whatsappReplyDetached = (await tx.whatsappReply.updateMany({
      where: { orderId: { not: null } },
      data: { orderId: null },
    })).count;
    counts.supportCallDetached = (await tx.supportCall.updateMany({
      where: { orderId: { not: null } },
      data: { orderId: null },
    })).count;

    // 3. Orders themselves (cascades OrderComment/OrderItem/OrderAddon).
    counts.order = (await tx.order.deleteMany({})).count;

    // 4. PartyInvoice (payables) — before Manifest, since PartyInvoice.manifestId
    // points at Manifest.
    counts.partyInvoice = (await tx.partyInvoice.deleteMany({})).count;

    // 5. Manifests — safe now that no Order/PartyInvoice references them.
    counts.manifest = (await tx.manifest.deleteMany({})).count;

    // 6. Load sheets — safe now that no Order references them.
    counts.loadSheet = (await tx.loadSheet.deleteMany({})).count;

    // 7. Saved batches (cascades ScanBatchItem) and barcode locations.
    counts.scanBatch = (await tx.scanBatch.deleteMany({})).count;
    counts.scanLocation = (await tx.scanLocation.deleteMany({})).count;

    // 8. Storage bookings — BoxPayment first (required FK, no cascade),
    // then BoxBooking (cascades BoxBookingComment).
    counts.boxPayment = (await tx.boxPayment.deleteMany({})).count;
    counts.boxBooking = (await tx.boxBooking.deleteMany({})).count;
  }, { timeout: 60000 });

  console.log(JSON.stringify(counts, null, 2));
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
