import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveLinkedDriverForVehicle } from '../src/lib/rosterEngine';
import type { DriverRecord, VehicleRecord } from '../src/types/fleet';

function makeVehicle(overrides: Partial<VehicleRecord> = {}): VehicleRecord {
  return {
    id: 'veh_1',
    regNo: 'DL01ZD9661',
    vehicleTypeId: 'vt_sedan',
    fuelType: 'CNG',
    seatingCapacity: 4,
    ownerVendorId: 'sub_1',
    parentVendorId: 'vnd_1',
    status: 'Active',
    assignedClientIds: [],
    assignedZoneIds: [],
    defaultDriverId: null,
    currentDutyDriverId: null,
    currentDutyDate: null,
    currentDutyCheckInAt: null,
    complianceStatus: 'Compliant',
    allocatable: true,
    isActive: true,
    isDeleted: false,
    createdBy: 'u1',
    updatedBy: 'u1',
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

function makeDriver(overrides: Partial<DriverRecord> & { id: string; name: string }): DriverRecord {
  return {
    phone: '9876543210',
    licenceNo: 'DL0120230001',
    licenceExpiry: '2030-01-01',
    policeVerificationStatus: 'Verified',
    backgroundCheckStatus: 'Verified',
    ownerVendorId: 'vnd_1',
    parentVendorId: null,
    status: 'Active',
    defaultVehicleId: null,
    currentDutyVehicleId: null,
    currentDutyDate: null,
    complianceStatus: 'Compliant',
    allocatable: true,
    isActive: true,
    isDeleted: false,
    createdBy: 'u1',
    updatedBy: 'u1',
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

test('prefers currentDutyDriverId over defaultDriverId when both are eligible and free', () => {
  const veh = makeVehicle({ currentDutyDriverId: 'drv_duty', defaultDriverId: 'drv_def' });
  const drvDuty = makeDriver({ id: 'drv_duty', name: 'Duty Driver' });
  const drvDef = makeDriver({ id: 'drv_def', name: 'Default Driver' });

  const res = resolveLinkedDriverForVehicle({
    vehicle: veh,
    eligibleDrivers: [drvDuty, drvDef],
    allDrivers: [drvDuty, drvDef],
    usedDriverIds: new Set(),
  });

  assert.equal(res.reason, 'SELECTED');
  assert.equal(res.driver?.id, 'drv_duty');
});

test('falls back to reverse link (driver.defaultVehicleId === vehicle.id) when vehicle.defaultDriverId is empty', () => {
  const veh = makeVehicle({ defaultDriverId: null, currentDutyDriverId: null });
  const drv = makeDriver({ id: 'drv_rev', name: 'Reverse Linked', defaultVehicleId: veh.id });

  const res = resolveLinkedDriverForVehicle({
    vehicle: veh,
    eligibleDrivers: [drv],
    allDrivers: [drv],
    usedDriverIds: new Set(),
  });

  assert.equal(res.reason, 'SELECTED');
  assert.equal(res.driver?.id, 'drv_rev');
});

test('reports ASSIGNED_ELSEWHERE when linked driver is already assigned to another route', () => {
  const veh = makeVehicle({ defaultDriverId: 'drv_1' });
  const drv = makeDriver({ id: 'drv_1', name: 'Bobby' });

  const res = resolveLinkedDriverForVehicle({
    vehicle: veh,
    eligibleDrivers: [drv],
    allDrivers: [drv],
    usedDriverIds: new Set(['drv_1']),
  });

  assert.equal(res.driver, null);
  assert.equal(res.reason, 'ASSIGNED_ELSEWHERE');
  assert.equal(res.unavailableDriver?.id, 'drv_1');
});

test('reports NOT_ELIGIBLE when linked driver exists in allDrivers but is non-compliant/inactive', () => {
  const veh = makeVehicle({ defaultDriverId: 'drv_nc' });
  const drvNonCompliant = makeDriver({
    id: 'drv_nc',
    name: 'Ravi',
    status: 'Pending Compliance',
    complianceStatus: 'Pending Compliance',
    allocatable: false,
  });

  const res = resolveLinkedDriverForVehicle({
    vehicle: veh,
    eligibleDrivers: [],
    allDrivers: [drvNonCompliant],
    usedDriverIds: new Set(),
  });

  assert.equal(res.driver, null);
  assert.equal(res.reason, 'NOT_ELIGIBLE');
  assert.equal(res.unavailableDriver?.name, 'Ravi');
});
