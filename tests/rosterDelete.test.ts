import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  buildRosterRecreatePrefill,
  computeBusyFleetSets,
  evaluateRosterDeleteEligibility,
  formatDeleteBlockersSummary,
} from '../src/lib/rosterDelete';
import { getDefaultPermissionsForRole } from '../src/config/permissions';
import type { RosterRecord, TripRecord } from '../src/types/roster';

function makeRoster(overrides: Partial<RosterRecord> = {}): RosterRecord {
  return {
    id: 'ros_cli1_site1_2026-12-27_LOGIN',
    clientId: 'cli_1',
    siteId: 'site_1',
    shiftId: 'MULTI',
    shiftMode: 'MULTI',
    date: '2026-12-27',
    direction: 'PICKUP',
    title: 'CLI1 CyberHub 27-12-2026 LOGIN',
    status: 'Draft',
    employeeSource: 'MASTER',
    manualEmployeeIds: [],
    removedEmployeeIds: [],
    excludedEmployees: [],
    uploadedRosterRows: [
      {
        employeeDocId: 'emp_doc_1',
        employeeId: 'E001',
        shiftId: 'sh_1',
        shiftTime: '09:00',
        direction: 'PICKUP',
        zoneId: 'z_1',
        zoneName: 'Zone 1',
        address: 'Block A',
      },
      {
        employeeDocId: 'emp_doc_2',
        employeeId: 'E002',
        shiftId: 'sh_1',
        shiftTime: '09:00',
        direction: 'PICKUP',
        zoneId: 'z_1',
        zoneName: 'Zone 1',
        address: 'Block B',
      },
    ],
    routes: [
      {
        id: 'rt_1',
        code: 'R-01',
        primaryZoneId: 'z_1',
        zoneIds: ['z_1'],
        originalZoneIds: ['z_1'],
        vehicleTypeId: 'vt_sedan',
        vehicleTypeName: 'Sedan',
        usableSeats: 4,
        seatsUsed: 2,
        stops: [],
        totalKm: 10,
        totalDurationMin: 25,
        nightShift: false,
        escortNeeded: false,
        allocationStatus: 'Allocated',
        vendorId: 'ven_1',
        subVendorId: null,
        vehicleId: 'veh_1',
        vehicleRegNo: 'HR26DK1111',
        driverId: 'drv_1',
        driverName: 'Ravi',
        driverPhone: '9810000001',
        safetyWarnings: [],
        isClubbed: false,
        clubGroupId: null,
        locked: false,
      },
    ],
    assignedVendorIds: ['ven_1'],
    clubHistory: [],
    isActive: true,
    isDeleted: false,
    createdBy: 'u_1',
    updatedBy: 'u_1',
    createdAt: null,
    updatedAt: null,
    ...overrides,
  } as RosterRecord;
}

function makeTrip(overrides: Partial<TripRecord> = {}): TripRecord {
  return {
    id: 'trp_1',
    rosterId: 'ros_cli1_site1_2026-12-27_LOGIN',
    routeId: 'rt_1',
    routeCode: 'R-01',
    clientId: 'cli_1',
    siteId: 'site_1',
    shiftId: 'sh_1',
    date: '2026-12-27',
    direction: 'PICKUP',
    vehicleTypeId: 'vt_sedan',
    vehicleTypeName: 'Sedan',
    vendorId: 'ven_1',
    subVendorId: null,
    vehicleId: 'veh_1',
    vehicleRegNo: 'HR26DK1111',
    driverId: 'drv_1',
    driverName: 'Ravi',
    driverPhone: '9810000001',
    guardId: 'grd_1',
    stops: [],
    employeeIds: ['emp_doc_1', 'emp_doc_2'],
    status: 'Planned',
    billingStatus: 'Pending',
    escortVerified: false,
    taxiDetails: null,
    closure: null,
    isActive: true,
    isDeleted: false,
    createdBy: 'u_1',
    updatedBy: 'u_1',
    createdAt: null,
    updatedAt: null,
    ...overrides,
  } as TripRecord;
}

test('allows deleting Draft, Routes Generated, and Cabs Allocated rosters directly with counts', () => {
  for (const status of ['Draft', 'Routes Generated', 'Cabs Allocated'] as const) {
    const roster = makeRoster({ status });
    const res = evaluateRosterDeleteEligibility(roster, []);
    assert.equal(res.deletable, true);
    assert.equal(res.requiresReason, false);
    assert.equal(res.blockers.length, 0);
    assert.equal(res.counts.employeeCount, 2);
    assert.equal(res.counts.routeCount, 1);
    assert.equal(res.counts.allocatedCabCount, 1);
  }
});

test('allows deleting Published roster with only unstarted trips and frees vehicles, drivers, and guards', () => {
  const roster = makeRoster({ status: 'Published' });
  const unstartedStatuses = [
    'Planned',
    'Vendor Assigned',
    'Sub-vendor Assigned',
    'Vehicle & Driver Assigned',
    'Dispatched',
  ] as const;

  const trips = unstartedStatuses.map((status, idx) =>
    makeTrip({
      id: `trp_${idx}`,
      routeCode: `R-0${idx + 1}`,
      status,
      vehicleId: `veh_${idx + 1}`,
      driverId: `drv_${idx + 1}`,
      guardId: `grd_${idx + 1}`,
    })
  );

  const el = evaluateRosterDeleteEligibility(roster, trips);
  assert.equal(el.deletable, true);
  assert.equal(el.requiresReason, true);
  assert.equal(el.blockers.length, 0);
  assert.equal(el.counts.tripCount, 5);

  // Before delete: veh_1, drv_1, grd_1 are marked busy
  const busyBefore = computeBusyFleetSets(trips, '2026-12-27', 'PICKUP', 'sh_1');
  assert.equal(busyBefore.busyVehicleIds.has('veh_1'), true);
  assert.equal(busyBefore.busyDriverIds.has('drv_1'), true);
  assert.equal(busyBefore.busyGuardIds.has('grd_1'), true);

  // After delete (roster's trips removed): veh_1, drv_1, grd_1 are freed
  const busyAfter = computeBusyFleetSets(
    trips,
    '2026-12-27',
    'PICKUP',
    'sh_1',
    roster.id
  );
  assert.equal(busyAfter.busyVehicleIds.has('veh_1'), false);
  assert.equal(busyAfter.busyDriverIds.has('drv_1'), false);
  assert.equal(busyAfter.busyGuardIds.has('grd_1'), false);
});

test('blocks deleting roster with In Progress trip, Completed status, taxi, deduction, guard boarded, approved closure, or billing', () => {
  const published = makeRoster({ status: 'Published' });

  const inProgressEl = evaluateRosterDeleteEligibility(published, [
    makeTrip({ status: 'In Progress', routeCode: 'R-IP' }),
  ]);
  assert.equal(inProgressEl.deletable, false);
  assert.match(formatDeleteBlockersSummary(inProgressEl.blockers), /R-IP.*In Progress/);

  const completedTripEl = evaluateRosterDeleteEligibility(published, [
    makeTrip({ status: 'Completed', routeCode: 'R-DONE' }),
  ]);
  assert.equal(completedTripEl.deletable, false);
  assert.match(formatDeleteBlockersSummary(completedTripEl.blockers), /Completed/);

  const taxiEl = evaluateRosterDeleteEligibility(published, [
    makeTrip({
      status: 'Planned',
      routeCode: 'R-TAX',
      taxiDetails: { taxiDeploymentId: 'tx_1', deductionId: 'ded_1', deductionAmount: 500 } as never,
    }),
  ]);
  assert.equal(taxiEl.deletable, false);
  assert.match(formatDeleteBlockersSummary(taxiEl.blockers), /Taxi deployment/i);
  assert.match(formatDeleteBlockersSummary(taxiEl.blockers), /taxi deduction/i);

  const guardBoardedEl = evaluateRosterDeleteEligibility(published, [
    makeTrip({
      status: 'Dispatched',
      routeCode: 'R-GRD',
      guard: { boarded: true } as never,
    }),
  ]);
  assert.equal(guardBoardedEl.deletable, false);
  assert.match(formatDeleteBlockersSummary(guardBoardedEl.blockers), /Guard already boarded/i);

  const closureEl = evaluateRosterDeleteEligibility(published, [
    makeTrip({
      status: 'Planned',
      routeCode: 'R-CLS',
      closure: { closureStatus: 'Approved' } as never,
    }),
  ]);
  assert.equal(closureEl.deletable, false);
  assert.match(formatDeleteBlockersSummary(closureEl.blockers), /Approved/);

  const billedEl = evaluateRosterDeleteEligibility(published, [
    makeTrip({
      status: 'Planned',
      routeCode: 'R-BIL',
      billingStatus: 'Billed',
      billedClientInvoiceId: 'inv_1',
    }),
  ]);
  assert.equal(billedEl.deletable, false);
  assert.match(formatDeleteBlockersSummary(billedEl.blockers), /Billed/i);
  assert.match(formatDeleteBlockersSummary(billedEl.blockers), /billing run or invoice/i);

  const completedRosterEl = evaluateRosterDeleteEligibility(
    makeRoster({ status: 'Completed' }),
    []
  );
  assert.equal(completedRosterEl.deletable, false);
  assert.match(formatDeleteBlockersSummary(completedRosterEl.blockers), /Completed rosters can never be deleted/i);
});

test('Delete and re-create builds complete prefill and respects role permissions and Firestore rules', () => {
  const multiRoster = makeRoster({
    direction: 'DROP',
    shiftMode: 'MULTI',
    shiftId: 'MULTI',
  });
  const prefill = buildRosterRecreatePrefill(multiRoster);
  assert.equal(prefill.clientId, 'cli_1');
  assert.equal(prefill.siteId, 'site_1');
  assert.equal(prefill.date, '2026-12-27');
  assert.equal(prefill.rosterType, 'LOGOUT');
  assert.equal(prefill.shiftMode, 'MULTI');
  assert.deepEqual(prefill.employeeIds, ['E001', 'E002']);
  assert.equal(prefill.sourceRosterId, multiRoster.id);

  const singleRoster = makeRoster({
    direction: 'PICKUP',
    shiftMode: 'SINGLE',
    shiftId: 'sh_morning',
  });
  const singlePrefill = buildRosterRecreatePrefill(singleRoster);
  assert.equal(singlePrefill.rosterType, 'LOGIN');
  assert.equal(singlePrefill.shiftMode, 'SINGLE');
  assert.equal(singlePrefill.shiftId, 'sh_morning');

  // Default roster delete permission granted to Super Admin, Admin, Roster Planner only
  assert.equal(getDefaultPermissionsForRole('SUPER_ADMIN').roster.delete, true);
  assert.equal(getDefaultPermissionsForRole('ADMIN').roster.delete, true);
  assert.equal(getDefaultPermissionsForRole('ROSTER_PLANNER').roster.delete, true);
  assert.equal(getDefaultPermissionsForRole('SUPERVISOR_DISPATCHER').roster.delete, false);
  assert.equal(getDefaultPermissionsForRole('BILLING_MANAGER').roster.delete, false);

  // Verify firestore.rules enforces strict roster & trip delete guards
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /hasPerm\('roster', 'delete'\)/);
  assert.match(rules, /existing\(\)\.status != 'Completed'/);
  assert.match(
    rules,
    /existing\(\)\.status in \['Planned', 'Vendor Assigned', 'Sub-vendor Assigned', 'Vehicle & Driver Assigned', 'Dispatched'\]/
  );
  assert.match(rules, /billedClientInvoiceId/);
  assert.match(rules, /taxiDetails/);
});
