import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getEligibleFleetForDate } from '../src/lib/rosterEngine';
import type { VendorRecord } from '../src/types/auth';
import type { DriverRecord, VehicleRecord } from '../src/types/fleet';

function makeVendor(id: string, status: 'Active' | 'Inactive' = 'Active'): VendorRecord {
  return {
    id,
    legalName: `Vendor ${id}`,
    tradeName: `Vendor ${id}`,
    code: id.toUpperCase(),
    level: 'vendor',
    parentVendorId: null,
    contactName: 'Owner',
    contactPhone: '9999999999',
    contactEmail: `${id}@example.com`,
    status,
    isActive: status === 'Active',
    isDeleted: false,
    createdBy: 'test',
    updatedBy: 'test',
    createdAt: null,
    updatedAt: null,
  } as unknown as VendorRecord;
}

function makeVehicle(overrides: Partial<VehicleRecord> & { id: string; regNo: string }): VehicleRecord {
  return {
    ownerVendorId: 'vnd_1',
    parentVendorId: null,
    vehicleTypeId: 'vt_sedan',
    model: 'Dzire',
    fuelType: 'CNG',
    status: 'Active',
    complianceStatus: 'Compliant',
    allocatable: true,
    assignedClientIds: [],
    isActive: true,
    isDeleted: false,
    createdBy: 'test',
    updatedBy: 'test',
    createdAt: null,
    updatedAt: null,
    ...overrides,
  } as unknown as VehicleRecord;
}

function makeDriver(overrides: Partial<DriverRecord> & { id: string; name: string }): DriverRecord {
  return {
    ownerVendorId: 'vnd_1',
    parentVendorId: null,
    phone: '9999999999',
    status: 'Active',
    complianceStatus: 'Compliant',
    allocatable: true,
    isActive: true,
    isDeleted: false,
    createdBy: 'test',
    updatedBy: 'test',
    createdAt: null,
    updatedAt: null,
    ...overrides,
  } as unknown as DriverRecord;
}

describe('Cab allocation eligibility visibility', () => {
  it('includes manualCompliant vehicles even if legacy allocatable/complianceStatus flags are stale', () => {
    const vTicked = makeVehicle({
      id: 'v_tick',
      regNo: 'HR38AA0001',
      manualCompliant: true,
      allocatable: false,
      complianceStatus: 'Pending Compliance',
    });
    const vUnticked = makeVehicle({
      id: 'v_untick',
      regNo: 'HR38AA0002',
      manualCompliant: false,
      allocatable: true,
      complianceStatus: 'Compliant',
    });
    const res = getEligibleFleetForDate({
      clientId: 'c1',
      date: '2026-12-29',
      vehicles: [vTicked, vUnticked],
      drivers: [],
      vendors: [makeVendor('vnd_1')],
      availability: [],
    });

    assert.deepEqual(res.eligibleVehicles.map((v) => v.id), ['v_tick']);
  });

  it('does not hide vehicles when vendors list fails to load or ownerVendorId is empty, but still blocks inactive vendors', () => {
    const vActive = makeVehicle({ id: 'v1', regNo: 'HR38AA0001', ownerVendorId: 'vnd_active' });
    const vInactive = makeVehicle({ id: 'v2', regNo: 'HR38AA0002', ownerVendorId: 'vnd_inactive' });
    const vNoOwner = makeVehicle({ id: 'v3', regNo: 'HR38AA0003', ownerVendorId: '' });

    // Empty vendors fallback keeps cabs visible
    const fallback = getEligibleFleetForDate({
      clientId: 'c1',
      date: '2026-12-29',
      vehicles: [vActive, vInactive, vNoOwner],
      drivers: [makeDriver({ id: 'd1', name: 'Driver 1', ownerVendorId: 'vnd_active' })],
      vendors: [],
      availability: [],
    });
    assert.equal(fallback.eligibleVehicles.length, 3);
    assert.equal(fallback.eligibleDrivers.length, 1);

    // Loaded vendors still blocks inactive vendor explicitly
    const loaded = getEligibleFleetForDate({
      clientId: 'c1',
      date: '2026-12-29',
      vehicles: [vActive, vInactive, vNoOwner],
      drivers: [],
      vendors: [makeVendor('vnd_active', 'Active'), makeVendor('vnd_inactive', 'Inactive')],
      availability: [],
    });
    assert.deepEqual(
      loaded.eligibleVehicles.map((v) => v.id),
      ['v1', 'v3']
    );
  });

  it('accepts case-insensitive active status on vehicles and drivers', () => {
    const v = makeVehicle({
      id: 'v_lc',
      regNo: 'DL01AB1234',
      status: 'active' as unknown as VehicleRecord['status'],
    });
    const d = makeDriver({
      id: 'd_lc',
      name: 'Lowercase Active',
      status: 'active' as unknown as DriverRecord['status'],
    });
    const res = getEligibleFleetForDate({
      clientId: 'c1',
      date: '2026-12-29',
      vehicles: [v],
      drivers: [d],
      vendors: [makeVendor('vnd_1')],
      availability: [],
    });
    assert.equal(res.eligibleVehicles.length, 1);
    assert.equal(res.eligibleDrivers.length, 1);
  });
});
