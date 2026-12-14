const cron = require('node-cron');
const { prisma } = require('../config/db');
const { getIstDateParts } = require('../utils/orderNumber');
const { parsePickupDate } = require('./driverAutoUnassign');
const { sendTemplateMessage } = require('./whatsappService');

// Exact IST-midnight-to-IST-midnight boundaries — NOT the loose
// UTC-midnight approximation admin.controller.js's wide trailing windows
// use (fine there, since a ~5.5h gap is negligible across 90+ days). This
// window is only ever a single day wide, so that same gap would silently
// drop any order placed between IST midnight and 5:30am IST: its UTC
// timestamp still reads as the previous UTC day, missing both yesterday's
// window (already closed) and today's (whose UTC-literal start hasn't
// arrived yet) — exactly what happened to order 1412114, placed at 00:46
// IST. Same fix as admin.controller.js's istDayBoundsUtc, applied here too.
function todayIstWindow() {
  const { year, month, day } = getIstDateParts(new Date());
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const gte = new Date(`${iso}T00:00:00.000+05:30`);
  const lte = new Date(gte.getTime() + 86400000 - 1);
  return { iso, gte, lte };
}

// Pickup orders still awaiting collection — same status set the Pickup
// orders tab (ORDER_TABS in AdminDashboard.jsx) queries.
const ACTIVE_PICKUP_STATUSES = ['PENDING_PAYMENT', 'PICKUP_CONFIRMED', 'PAID', 'LABEL_GENERATED'];

/**
 * Three end-of-day ops numbers for the admin WhatsApp summary:
 *  - totalToday: orders placed today, excluding UNFINISHED (never even
 *    reached payment) and CANCELLED — same "Total orders" definition the
 *    Overview stat card uses (buildDashboardWhere/computeOrderTotals in
 *    admin.controller.js). Previously had no status filter at all (every
 *    abandoned quote counted), which silently disagreed with that
 *    definition despite this comment already claiming to match it.
 *  - collectedToday: orders physically picked up by the courier TODAY
 *    (pickedUpAt within today's IST window) — matches the WhatsApp
 *    template's own "collected by courier today" wording, which is a
 *    frozen, externally-managed (Gupshup) approved template and can't be
 *    edited from code. A previous version of this made the count all-time
 *    cumulative instead, which left the number silently disagreeing with
 *    the template's "today" text — reverted back to today-scoped.
 *  - overdueToday: active pickup orders not collected by 9pm (IST) today —
 *    scheduled pickupDate is today-or-earlier (IST) and still hasn't been
 *    picked up. This job runs at 21:00 IST, so "today" pickups still
 *    outstanding at send time count as overdue too, not just prior days.
 *    Reuses driverAutoUnassign.js's parsePickupDate, just without the
 *    assignedDriverId requirement (overdue counts every such order, not
 *    only ones currently assigned to a rider).
 */
async function computeDailySummary() {
  const { gte, lte } = todayIstWindow();
  const now = new Date();

  const [totalToday, collectedToday, activePickupOrders] = await Promise.all([
    prisma.order.count({ where: { createdAt: { gte, lte }, status: { notIn: ['UNFINISHED', 'CANCELLED'] } } }),
    prisma.order.count({ where: { pickedUpAt: { gte, lte } } }),
    prisma.order.findMany({
      where: { status: { in: ACTIVE_PICKUP_STATUSES } },
      select: { pickupDate: true },
    }),
  ]);

  // "Not collected by 9pm today" — this job fires at 21:00 IST, so any active
  // pickup order whose scheduled date is today-or-earlier (IST) and still
  // hasn't been picked up counts as overdue. Reuses the same IST day-boundary
  // (lte) as totalToday above, rather than the server
  // process's ambient local timezone.
  const overdueToday = activePickupOrders.filter((o) => {
    const parsed = parsePickupDate(o.pickupDate, now);
    return !!parsed && parsed <= lte;
  }).length;

  return { totalToday, collectedToday, overdueToday };
}

async function sendDailySummaryWhatsApp() {
  const to = process.env.ADMIN_WHATSAPP_NUMBER;
  if (!to) return;
  const { iso } = todayIstWindow();

  // Claim today's send before doing anything else — the unique constraint on
  // dateIso means only one of {this process firing twice, multiple replicas,
  // a restart near 21:00 IST} wins the race, so at most one WhatsApp message
  // goes out per IST calendar day.
  try {
    await prisma.dailySummarySend.create({ data: { dateIso: iso } });
  } catch (err) {
    if (err.code === 'P2002') return; // already sent today
    throw err;
  }

  const { totalToday, collectedToday, overdueToday } = await computeDailySummary();
  try {
    await sendTemplateMessage({
      to,
      templateName: 'admin_daily_summary',
      params: [iso, String(totalToday), String(collectedToday), String(overdueToday)],
    });
  } catch (err) {
    console.error('dailyOrderSummary WhatsApp send failed:', err.message);
  }
}

function startDailyOrderSummaryJob() {
  // Both Railway environments run this exact process, each with its own
  // database — without this guard, staging's cron also fires every night
  // and WhatsApps the admin a second summary off its near-empty DB (all
  // zeros), alongside production's real one. Railway injects
  // RAILWAY_ENVIRONMENT_NAME, confirmed literally "staging"/"production".
  if (process.env.RAILWAY_ENVIRONMENT_NAME === 'staging') return;
  cron.schedule('0 21 * * *', () => {
    sendDailySummaryWhatsApp().catch((err) => console.error('dailyOrderSummary job failed:', err));
  }, { timezone: 'Asia/Kolkata' });
}

module.exports = { startDailyOrderSummaryJob, computeDailySummary, sendDailySummaryWhatsApp };
