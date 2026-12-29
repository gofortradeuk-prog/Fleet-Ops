import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  canEnableResetMode,
  computeResetImpactPreview,
  createEmptyResetDataset,
  expandSelectionWithDependants,
  isDemoRecord,
  isResetModeActive,
} from '../src/lib/resetCentre';
import type { ResetModeSettings } from '../src/types/resetCentre';

function makeResetMode(overrides: Partial<ResetModeSettings> = {}): ResetModeSettings {
  return {
    enabledUntil: null,
    enabledUntilMs: null,
    enabledBy: null,
    enabledByEmail: null,
    goLiveLocked: false,
    goLiveLockedAt: null,
    goLiveLockedBy: null,
    updatedAt: null,
    updatedBy: null,
    ...overrides,
  };
}

test('Reset mode OFF or expired blocks reset; ON within 30 min allows reset', () => {
  const now = 1_700_000_000_000;
  assert.equal(isResetModeActive(makeResetMode(), now), false);
  assert.equal(isResetModeActive(makeResetMode({ enabledUntilMs: now - 1 }), now), false);
  assert.equal(isResetModeActive(makeResetMode({ enabledUntilMs: now }), now), false);
  assert.equal(isResetModeActive(makeResetMode({ enabledUntilMs: now + 60_000 }), now), true);
});

test('Go-live lock blocks Reset mode even if enabledUntil is in the future', () => {
  const now = 1_700_000_000_000;
  const locked = makeResetMode({
    goLiveLocked: true,
    enabledUntilMs: now + 30 * 60 * 1000,
  });
  assert.equal(isResetModeActive(locked, now), false);
  assert.equal(canEnableResetMode(locked), false);
  assert.equal(canEnableResetMode(makeResetMode({ goLiveLocked: false })), true);
});

test('Resetting ONLY vehicles leaves drivers, trips, and invoices untouched; billed archived, started kept', () => {
  const ds = createEmptyResetDataset();
  ds.vehicles = [
    { id: 'veh_free', data: { registrationNo: 'DL01AB1001' } },
    { id: 'veh_started', data: { registrationNo: 'DL01AB1002' } },
    { id: 'veh_billed', data: { registrationNo: 'DL01AB1003' } },
  ];
  ds.documents = [
    { id: 'doc_v_free', data: { entityType: 'vehicle', entityId: 'veh_free' } },
    { id: 'doc_d_1', data: { entityType: 'driver', entityId: 'drv_1' } },
  ];
  ds.fleetAvailability = [{ id: 'fa_1', data: { vehicleId: 'veh_free' } }];
  ds.driverVehicleMappings = [{ id: 'dvm_1', data: { vehicleId: 'veh_free', driverId: 'drv_1' } }];
  ds.drivers = [{ id: 'drv_1', data: { name: 'Driver One' } }];
  ds.trips = [
    {
      id: 'trip_started',
      data: { vehicleId: 'veh_started', driverId: 'drv_1', status: 'In Progress', billingStatus: 'Unbilled' },
    },
    {
      id: 'trip_billed',
      data: { vehicleId: 'veh_billed', driverId: 'drv_1', status: 'Completed', billingStatus: 'Billed', billedClientInvoiceId: 'inv_1' },
    },
  ];
  ds.invoices = [{ id: 'inv_1', data: { partyType: 'CLIENT', partyId: 'cli_1', tripIds: ['trip_billed'] } }];

  const preview = computeResetImpactPreview({ vehicles: true }, ds);

  assert.deepEqual(preview.deleteByCollection.vehicles, ['veh_free']);
  assert.deepEqual(preview.archiveByCollection.vehicles, ['veh_billed']);
  assert.deepEqual(preview.deleteByCollection.documents, ['doc_v_free']);
  assert.deepEqual(preview.deleteByCollection.fleetAvailability, ['fa_1']);
  assert.deepEqual(preview.deleteByCollection.driverVehicleMappings, ['dvm_1']);

  // Drivers and trips MUST NOT be deleted or archived
  assert.equal(preview.deleteByCollection.drivers, undefined);
  assert.equal(preview.deleteByCollection.trips, undefined);
  assert.equal(preview.archiveByCollection.drivers, undefined);
  assert.equal(preview.archiveByCollection.trips, undefined);

  const vehRow = preview.rows.find((r) => r.collection === 'vehicles');
  assert.ok(vehRow);
  assert.deepEqual(vehRow.keptIds, ['veh_started']);
});

test('Selecting demoData deletes ONLY demo/isDummy records and preserves real & invoice-linked records', () => {
  assert.equal(isDemoRecord('demo_veh_1', {}), true);
  assert.equal(isDemoRecord('real_veh_1', { isDummy: true }), true);
  assert.equal(isDemoRecord('real_veh_2', { isDummy: false }), false);

  const ds = createEmptyResetDataset();
  ds.clients = [
    { id: 'demo_client_1', data: { name: 'Demo Client' } },
    { id: 'cli_real', data: { name: 'Real Client' } },
  ];
  ds.vehicles = [
    { id: 'demo_veh_1', data: { registrationNo: 'DL01DM0001' } },
    { id: 'veh_dummy_flag', data: { registrationNo: 'DL01DM0002', isDummy: true } },
    { id: 'veh_real', data: { registrationNo: 'DL01RL0001' } },
  ];
  ds.drivers = [
    { id: 'demo_drv_1', data: { name: 'Demo Driver' } },
    { id: 'drv_real', data: { name: 'Real Driver' } },
  ];
  ds.trips = [
    {
      id: 'demo_trip_billed',
      data: { clientId: 'demo_client_1', status: 'Completed', billingStatus: 'Billed', billedClientInvoiceId: 'inv_9' },
    },
  ];
  ds.invoices = [{ id: 'inv_9', data: { partyType: 'CLIENT', partyId: 'demo_client_1', tripIds: ['demo_trip_billed'] } }];

  const preview = computeResetImpactPreview({ demoData: true }, ds);
  assert.deepEqual(preview.deleteByCollection.vehicles?.sort(), ['demo_veh_1', 'veh_dummy_flag']);
  assert.deepEqual(preview.deleteByCollection.drivers, ['demo_drv_1']);
  assert.equal(preview.deleteByCollection.trips, undefined);
  assert.equal(preview.deleteByCollection.clients, undefined);
  assert.deepEqual(preview.archiveByCollection.clients, ['demo_client_1']);
});

test('Zones blocked by employees/rateCards until expandSelectionWithDependants selects them', () => {
  const ds = createEmptyResetDataset();
  ds.zones = [{ id: 'zone_del', data: { name: 'Delhi', code: 'DEL' } }];
  ds.employees = [{ id: 'emp_1', data: { zoneId: 'zone_del', employeeId: 'E001' } }];
  ds.rateCards = [{ id: 'rc_1', data: { slabs: [{ zoneId: 'zone_del' }] } }];

  const initial = computeResetImpactPreview({ zones: true }, ds);
  assert.equal(initial.deleteByCollection.zones, undefined);
  assert.deepEqual(initial.suggestedDependants.sort(), ['employees', 'rateCards']);

  const expandedSel = expandSelectionWithDependants({ zones: true }, ds);
  assert.equal(expandedSel.employees, true);
  assert.equal(expandedSel.rateCards, true);

  const after = computeResetImpactPreview(expandedSel, ds);
  assert.deepEqual(after.deleteByCollection.zones, ['zone_del']);
  assert.deepEqual(after.deleteByCollection.employees, ['emp_1']);
  assert.deepEqual(after.deleteByCollection.rateCards, ['rc_1']);
});

test('Soft-deleted records do not block zones, and unlinkEmployeesFromZones deletes employee-only zones safely', () => {
  const ds = createEmptyResetDataset();
  ds.zones = [
    { id: 'zone_soft_only', data: { name: 'Soft Only', code: 'SO' } },
    { id: 'zone_emp_only', data: { name: 'Ashram', code: 'ASHRAM' } },
    { id: 'zone_roster_ref', data: { name: 'Dwarka', code: 'DWK' } },
  ];
  ds.employees = [
    { id: 'emp_deleted', data: { zoneId: 'zone_soft_only', isDeleted: true } },
    { id: 'emp_active', data: { zoneId: 'zone_emp_only', isDeleted: false } },
  ];
  ds.rosters = [
    { id: 'ros_deleted', data: { isDeleted: true, routes: [{ zoneIds: ['zone_soft_only'] }] } },
    { id: 'ros_active', data: { isDeleted: false, status: 'Published', routes: [{ zoneIds: ['zone_roster_ref'] }] } },
  ];

  // Default mode: soft-only zone deletable, employee-only & roster-ref zones kept
  const defaultPreview = computeResetImpactPreview({ zones: true }, ds);
  assert.deepEqual(defaultPreview.deleteByCollection.zones, ['zone_soft_only']);
  assert.equal(defaultPreview.unlinkEmployeeIdsForZones.length, 0);

  // Unlink mode: employee-only zone becomes deletable & employee is unlinked (NOT deleted); roster zone stays kept
  const unlinkPreview = computeResetImpactPreview(
    { zones: true },
    ds,
    { unlinkEmployeesFromZones: true }
  );
  assert.deepEqual(unlinkPreview.deleteByCollection.zones?.sort(), ['zone_emp_only', 'zone_soft_only']);
  assert.deepEqual(unlinkPreview.unlinkEmployeeIdsForZones, ['emp_active']);
  assert.equal(unlinkPreview.deleteByCollection.employees, undefined);
  const zonesRow = unlinkPreview.rows.find((r) => r.collection === 'zones');
  assert.deepEqual(zonesRow?.keptIds, ['zone_roster_ref']);
});

test('firestore.rules protects sensitive collections and gates resettable deletes with isResetActive()', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  assert.ok(rules.includes('function isResetActive()'));
  assert.ok(rules.includes("goLiveLocked', false) != true"));
  assert.ok(rules.includes('enabledUntil > request.time'));
  assert.ok(rules.includes("settingId == 'resetMode' && isSuperAdmin()"));

  const getBlock = (collectionName: string) => {
    const start = rules.indexOf(`match /${collectionName}/`);
    assert.ok(start >= 0, `Missing match /${collectionName}/ in firestore.rules`);
    const next = rules.indexOf('\n    match /', start + 10);
    return next >= 0 ? rules.slice(start, next) : rules.slice(start);
  };

  // Protected collections must ALWAYS keep allow delete: if false;
  for (const protectedCol of [
    'users',
    'settings',
    'complianceDocTypes',
    'rosterConfigs',
    'invoiceSequences',
    'invoices',
    'creditDebitNotes',
    'billingMonthLocks',
    'messageTemplates',
    'taxiSuppliers',
  ]) {
    const block = getBlock(protectedCol);
    assert.ok(
      block.includes('allow delete: if false;') || block.includes('allow update, delete: if false;'),
      `${protectedCol} must keep deletes disabled`
    );
    assert.ok(!block.includes('isResetActive()'), `${protectedCol} must NOT reference isResetActive()`);
  }

  // Resettable collections must be gated by isResetActive()
  for (const col of [
    'clients',
    'sites',
    'zones',
    'shifts',
    'vehicleTypes',
    'vendors',
    'documents',
    'rateCards',
    'vehicles',
    'drivers',
    'driverVehicleMappings',
    'fleetAvailability',
    'guards',
    'employees',
    'rosters',
    'trips',
    'alerts',
    'notifications',
    'driverSessions',
    'driverDutyLogs',
    'trackPoints',
    'freeCabEvents',
    'taxiDeployments',
    'cabDeductions',
    'messages',
    'masterImports',
    'employeeDuties',
    'rosterArchives',
  ]) {
    const block = getBlock(col);
    assert.ok(block.includes('isResetActive()'), `${col} delete must be gated by isResetActive()`);
  }
});
