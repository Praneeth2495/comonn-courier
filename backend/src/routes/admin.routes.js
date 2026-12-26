const router = require('express').Router();
const { requireAuth, requireRole, requirePage } = require('../middleware/auth');
const admin = require('../controllers/admin.controller');
const employee = require('../controllers/employee.controller');
const customer = require('../controllers/customer.controller');

router.use(requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'));

router.get('/dashboard', admin.dashboardStats);
router.get('/dashboard/staff', admin.staffOverview);
router.get('/staff-availability', requireRole('ADMIN'), admin.staffAvailability);
router.get('/dashboard/regions', admin.regionOverview);
router.get('/dashboard/kpis', admin.dashboardKpis);

router.get('/accounts/overview', requirePage('accounts'), admin.accountsOverview);

// Overview page's "Service fees" card — ADMIN only, same pattern as rate
// cards/surcharges (viewable broadly, editable only by ADMIN).
router.get('/addon-pricing', admin.listAddonPricing);
router.post('/addon-pricing', requireRole('ADMIN'), admin.updateAddonPricing);
router.get('/warranty-tiers', admin.listWarrantyTiers);
router.post('/warranty-tiers', requireRole('ADMIN'), admin.updateWarrantyTier);

// Used by the Orders page's pickup-assignment picker (ADMIN bypasses
// requirePage; a STAFF/ACCOUNTS user without 'orders' toggled never sees
// the Orders tab to call this from, but the route enforces it either way).
router.get('/pickup-origins', requirePage('orders'), admin.listPickupOrigins);

router.get('/zones', requirePage('rates'), admin.listZones);
router.post('/zones', requireRole('ADMIN'), admin.createZone);
router.patch('/zones/:id', requireRole('ADMIN'), admin.updateZone);
router.delete('/zones/:id', requireRole('ADMIN'), admin.deleteZone);
router.post('/zones/countries', requireRole('ADMIN'), admin.upsertCountryMapping);

router.get('/staff-zones', requireRole('ADMIN'), admin.listStaffZoneAssignments);
router.put('/staff-zones/:userId', requireRole('ADMIN'), admin.setStaffZoneAssignments);

router.get('/staff-regions', requireRole('ADMIN'), admin.listStaffRegionAssignments);
router.put('/staff-regions/:userId', requireRole('ADMIN'), admin.setStaffRegionAssignments);

router.get('/services', requirePage('rates'), admin.listServicesAdmin);
router.post('/services', requireRole('ADMIN'), admin.upsertService);

router.get('/rate-cards', requirePage('rates'), admin.listRateCards);
router.post('/rate-cards', requireRole('ADMIN'), admin.upsertRateCard);
router.delete('/rate-cards/:id', requireRole('ADMIN'), admin.deleteRateCard);

router.get('/surcharges', requirePage('rates'), admin.listSurcharges);
router.post('/surcharges', requireRole('ADMIN'), admin.upsertSurcharge);

router.get('/users', requireRole('ADMIN'), admin.listUsers);
router.patch('/users/:id', requireRole('ADMIN'), admin.setUserRole);

// Read endpoints are shared with the Staff directory (requirePage accepts
// either page — see its variadic signature) — writes (create/edit/invite/
// approve) stay Onboarding-only.
router.get('/employees', requirePage('onboarding', 'staff'), employee.listEmployees);
router.post('/employees', requirePage('onboarding'), employee.createEmployee);
router.post('/employees/invite', requirePage('onboarding'), employee.inviteEmployee);
router.get('/employees/:id', requirePage('onboarding', 'staff'), employee.getEmployee);
router.patch('/employees/:id', requirePage('onboarding'), employee.updateEmployee);
router.post('/employees/:id/resend-invite', requirePage('onboarding'), employee.resendOnboardingInvite);
router.patch('/employees/:id/approve', requirePage('onboarding'), employee.approveEmployee);
router.patch('/employees/:id/terminate', requirePage('onboarding'), employee.terminateEmployee);
router.get('/employees/:id/id-proof', requirePage('onboarding', 'staff'), employee.downloadIdProof);
router.get('/employees/:id/id-proof-2', requirePage('onboarding', 'staff'), employee.downloadIdProof2);
// Leaves/sick-calls are logged from the Staff directory — also reachable
// from Onboarding since that page already has the full employee record open.
router.get('/employees/:id/leaves', requirePage('onboarding', 'staff'), employee.listStaffLeaves);
router.post('/employees/:id/leaves', requirePage('onboarding', 'staff'), employee.createStaffLeave);

// Available to ADMIN & STAFF (both can dispatch pickup jobs to drivers)
router.get('/drivers', requirePage('orders'), admin.listDrivers);
router.get('/drivers/:id/dashboard', requirePage('orders'), admin.getDriverDashboard);

// Deliberately separate from /users above (ADMIN-only role management) —
// gated by its own 'customers' page key so it's grantable to STAFF without
// widening their access to staff/admin accounts or roles at all.
router.get('/customers', requirePage('customers'), customer.listCustomers);
router.get('/customers/:id', requirePage('customers'), customer.getCustomer);
router.post('/customers/:id/wallet-adjust', requirePage('customers'), customer.adjustWallet);
router.patch('/customers/:id/business', requirePage('customers'), customer.updateBusinessInfo);

module.exports = router;
