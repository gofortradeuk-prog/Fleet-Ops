import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDefaultRosterConfig,
  evaluateClubMerge,
  preserveRouteMeta,
  replaceMergedRoutesInPlace,
  resequenceRouteCodes,
  sequenceAndMetricsForEmployees,
  shiftWithRouteTime,
} from '../src/lib/rosterEngine';
import type { EmployeeRecord } from '../src/types/employee';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../src/types/masters';
import type { RosterConfigRecord, RosterRoute } from '../src/types/roster';

const site: SiteRecord = {
  id: 'site_1',
  clientId: 'client_1',
  name: 'Academy',
  address: 'Sector 75, Gurugram',
  zoneId: 'z_ggn',
  lat: 28.39865,
  lng: 77.00927,
  shiftIds: ['shift_multi'],
  rules: {
    escortMandatoryNight: false,
    femaleLastDropGuard: false,
    otpBoardingRequired: false,
    geofenceRadiusMeters: 200,
  },
  status: 'active',
  isActive: true,
  isDeleted: false,
  createdBy: 'test',
  updatedBy: 'test',
  createdAt: null,
  updatedAt: null,
};

const shift: ShiftRecord = {
  id: 'shift_multi',
  clientId: 'client_1',
  name: 'Multi-time',
  loginTime: '09:00',
  logoutTime: '18:00',
  tripType: 'PICKUP',
  nightFlag: false,
  days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  bufferMinutes: 0,
  status: 'active',
  isActive: true,
  isDeleted: false,
  createdBy: 'test',
  updatedBy: 'test',
  createdAt: null,
  updatedAt: null,
};

const sedan: VehicleTypeRecord = {
  id: 'vt_sedan',
  name: 'Sedan',
  code: 'SEDAN',
  totalSeats: 4,
  usableSeats: 3,
  fuelType: 'CNG',
  ac: true,
  status: 'active',
  isActive: true,
  isDeleted: false,
  createdBy: 'test',
  updatedBy: 'test',
  createdAt: null,
  updatedAt: null,
};

const ertiga: VehicleTypeRecord = {
  id: 'vt_ertiga',
  name: 'Ertiga',
  code: 'ERT',
  totalSeats: 6,
  usableSeats: 6,
  fuelType: 'CNG',
  ac: true,
  status: 'active',
  isActive: true,
  isDeleted: false,
  createdBy: 'test',
  updatedBy: 'test',
  createdAt: null,
  updatedAt: null,
};

const config: RosterConfigRecord = {
  ...buildDefaultRosterConfig('client_1'),
  allowVehicleUpsizing: true,
  isActive: true,
  isDeleted: false,
  createdBy: 'test',
  updatedBy: 'test',
  createdAt: null,
  updatedAt: null,
};

const zonesById = new Map<string, ZoneRecord>([
  [
    'z_1',
    {
      id: 'z_1',
      clientId: 'client_1',
      name: 'Zone 1',
      code: 'Z1',
      pincodes: [],
      areas: [],
      distanceBand: { minKm: 0, maxKm: 20 },
      pricingModel: 'SITE_TO_ZONE',
      status: 'active',
      isActive: true,
      isDeleted: false,
      createdBy: 'test',
      updatedBy: 'test',
      createdAt: null,
      updatedAt: null,
    },
  ],
]);

function makeEmp(id: string, name: string, lat: number, lng: number): EmployeeRecord {
  return {
    id,
    employeeId: id.toUpperCase(),
    name,
    gender: 'Male',
    phone: '9999999999',
    email: `${id}@example.com`,
    clientId: 'client_1',
    siteId: 'site_1',
    zoneId: 'z_1',
    homeAddress: `${name} Home`,
    pickupPoint: `${name} Pickup`,
    preferredDropPoint: `${name} Drop`,
    pincode: '122001',
    lat,
    lng,
    defaultShiftId: 'shift_multi',
    escortRequired: false,
    specialNeeds: false,
    status: 'Active',
    isActive: true,
    isDeleted: false,
    createdBy: 'test',
    updatedBy: 'test',
    createdAt: null,
    updatedAt: null,
  };
}

describe('Route move & merge code preservation + auto stop sequencing', () => {
  it('keeps the original route number (no -C suffix) and band metadata on merge while re-sequencing stops', () => {
    const empNear = makeEmp('e1', 'Near Emp', 28.41, 77.01);
    const empFar = makeEmp('e2', 'Far Emp', 28.55, 77.06);
    const employeesByDocId = new Map<string, EmployeeRecord>([
      [empNear.id, empNear],
      [empFar.id, empFar],
    ]);

    const r1Base = sequenceAndMetricsForEmployees({
      routeId: 'rt_1',
      routeCode: 'B0830-01',
      employees: [empNear],
      site,
      shift: { ...shift, loginTime: '08:30' },
      direction: 'PICKUP',
      vehicleType: sedan,
      zonesById,
      config,
    });
    const r1: RosterRoute = preserveRouteMeta(
      { bandId: 'band_0830', shiftTime: '08:30', shiftId: 'shift_0830', nightShift: false },
      r1Base
    );

    const r2Base = sequenceAndMetricsForEmployees({
      routeId: 'rt_2',
      routeCode: 'B0830-02',
      employees: [empFar],
      site,
      shift: { ...shift, loginTime: '08:30' },
      direction: 'PICKUP',
      vehicleType: sedan,
      zonesById,
      config,
    });
    const r2: RosterRoute = preserveRouteMeta(
      { bandId: 'band_0830', shiftTime: '08:30', shiftId: 'shift_0830', nightShift: false },
      r2Base
    );

    const candidate = evaluateClubMerge({
      selectedRoutes: [r1, r2],
      employeesByDocId,
      site,
      shift, // generic 09:00 shift — route's own 08:30 shiftTime must take precedence
      direction: 'PICKUP',
      vehicleTypes: [sedan, ertiga],
      zonesById,
      config,
    });

    assert.ok(candidate, 'Expected a valid merge candidate');
    assert.equal(candidate.mergedRoutePreview.code, 'B0830-01');
    assert.equal(candidate.mergedRoutePreview.bandId, 'band_0830');
    assert.equal(candidate.mergedRoutePreview.shiftTime, '08:30');
    assert.equal(candidate.mergedRoutePreview.shiftId, 'shift_0830');

    // Stops must be auto-resequenced: for PICKUP, farthest employee (e2) is picked up FIRST (#1)
    assert.equal(candidate.mergedRoutePreview.stops.length, 2);
    assert.equal(candidate.mergedRoutePreview.stops[0].sequence, 1);
    assert.equal(candidate.mergedRoutePreview.stops[0].employeeDocId, 'e2');
    assert.equal(candidate.mergedRoutePreview.stops[1].sequence, 2);
    assert.equal(candidate.mergedRoutePreview.stops[1].employeeDocId, 'e1');
    // Verify planned times are anchored to 08:30 (not 09:00)
    const [hh, mm] = candidate.mergedRoutePreview.stops[1].plannedTime.split(':').map(Number);
    assert.ok(hh * 60 + mm < 8 * 60 + 30, `Expected stop before 08:30, got ${hh}:${mm}`);
  });

  it('replaces merged routes in place without reordering remaining route numbers', () => {
    const mk = (id: string, code: string): RosterRoute => ({
      id,
      code,
      zoneIds: ['z_1'],
      primaryZoneId: 'z_1',
      vehicleTypeId: 'vt_sedan',
      vehicleTypeName: 'Sedan',
      usableSeats: 3,
      stops: [],
      totalKm: 0,
      totalDurationMin: 0,
      seatsUsed: 0,
      escortNeeded: false,
      nightShift: false,
      safetyWarnings: [],
      locked: false,
      vendorId: null,
      subVendorId: null,
      vehicleId: null,
      vehicleRegNo: null,
      driverId: null,
      driverName: null,
      driverPhone: null,
      allocationStatus: 'Unallocated',
      isClubbed: false,
      clubGroupId: null,
      originalZoneIds: ['z_1'],
    });

    const initial = [mk('r1', 'B0900-01'), mk('r2', 'B0900-02'), mk('r3', 'B0900-03'), mk('r4', 'B0900-04')];
    const merged = { ...mk('r2', 'B0900-02'), isClubbed: true };
    const result = replaceMergedRoutesInPlace(initial, ['r2', 'r4'], merged);

    assert.deepEqual(
      result.map((r) => r.code),
      ['B0900-01', 'B0900-02', 'B0900-03']
    );
  });

  it('aligns effective shift time with the route shiftTime for PICKUP and DROP', () => {
    const pickupShift = shiftWithRouteTime({ shiftTime: '22:15', nightShift: true }, shift, 'PICKUP');
    assert.equal(pickupShift.loginTime, '22:15');
    assert.equal(pickupShift.nightFlag, true);

    const dropShift = shiftWithRouteTime({ shiftTime: '06:45', nightShift: false }, shift, 'DROP');
    assert.equal(dropShift.logoutTime, '06:45');
    assert.equal(dropShift.nightFlag, false);
  });

  it('re-sequences B0900-11 to B0900-10 after merging two routes and preserves separate bands', () => {
    const mk = (id: string, code: string): RosterRoute => ({
      id,
      code,
      zoneIds: ['z_1'],
      primaryZoneId: 'z_1',
      vehicleTypeId: 'vt_sedan',
      vehicleTypeName: 'Sedan',
      usableSeats: 3,
      stops: [],
      totalKm: 0,
      totalDurationMin: 0,
      seatsUsed: 0,
      escortNeeded: false,
      nightShift: false,
      safetyWarnings: [],
      locked: false,
      vendorId: null,
      subVendorId: null,
      vehicleId: null,
      vehicleRegNo: null,
      driverId: null,
      driverName: null,
      driverPhone: null,
      allocationStatus: 'Unallocated',
      isClubbed: false,
      clubGroupId: null,
      originalZoneIds: ['z_1'],
    });

    const elevenRoutes = Array.from({ length: 11 }, (_, i) =>
      mk(`r${i + 1}`, `B0900-${String(i + 1).padStart(2, '0')}`)
    );
    // Merge route 9 and 10 into route 9 (so route 11 must become B0900-10)
    const afterMerge = resequenceRouteCodes(
      replaceMergedRoutesInPlace(elevenRoutes, ['r9', 'r10'], { ...elevenRoutes[8], isClubbed: true })
    );
    assert.equal(afterMerge.length, 10);
    assert.equal(afterMerge[9].id, 'r11');
    assert.equal(afterMerge[9].code, 'B0900-10');
    assert.deepEqual(
      afterMerge.map((r) => r.code),
      Array.from({ length: 10 }, (_, i) => `B0900-${String(i + 1).padStart(2, '0')}`)
    );

    // Strip legacy -C suffixes and keep independent numbering per band
    const multiBand = resequenceRouteCodes([
      mk('a1', 'B0900-01-C'),
      mk('a2', 'B0900-04'),
      mk('b1', 'B1400-03'),
      mk('b2', 'B1400-07'),
    ]);
    assert.deepEqual(
      multiBand.map((r) => r.code),
      ['B0900-01', 'B0900-02', 'B1400-01', 'B1400-02']
    );

    // Single-shift routes preserve zone prefix and re-sequence globally
    const singleShift = resequenceRouteCodes([
      mk('s1', 'PK-DEL-01'),
      mk('s3', 'PK-GGN-03'),
      mk('s4', 'PK-NOI-04'),
    ]);
    assert.deepEqual(
      singleShift.map((r) => r.code),
      ['PK-DEL-01', 'PK-GGN-02', 'PK-NOI-03']
    );
  });

  it('preserves manual stop order when preserveOrder is true while recalculating sequence, times, distances, and safety warnings', () => {
    const empNear = makeEmp('e_near', 'Near Emp', 28.41, 77.01);
    const empFar = makeEmp('e_far', 'Far Emp', 28.55, 77.06);
    const empFemale: EmployeeRecord = { ...makeEmp('e_fem', 'Female Emp', 28.48, 77.03), gender: 'Female' };

    // Auto-sequencing for PICKUP would put e_far first; preserveOrder must keep [e_near, e_fem, e_far]
    const manualPickup = sequenceAndMetricsForEmployees({
      routeId: 'rt_manual_p',
      routeCode: 'B0900-01',
      employees: [empNear, empFemale, empFar],
      site,
      shift: { ...shift, loginTime: '09:00', nightFlag: false },
      direction: 'PICKUP',
      vehicleType: sedan,
      zonesById,
      config,
      preserveOrder: true,
    });

    assert.deepEqual(
      manualPickup.stops.map((s) => s.employeeDocId),
      ['e_near', 'e_fem', 'e_far']
    );
    assert.deepEqual(
      manualPickup.stops.map((s) => s.sequence),
      [1, 2, 3]
    );
    assert.ok(manualPickup.totalKm > 0, 'Expected recalculated totalKm > 0');
    assert.ok(manualPickup.stops[0].plannedTime < manualPickup.stops[1].plannedTime);
    assert.ok(manualPickup.stops[1].plannedTime < manualPickup.stops[2].plannedTime);

    // For night DROP with femaleLastDropGuard, auto-sequencing would move the female away from last drop;
    // preserveOrder must keep manual order [e_far, e_near, e_fem] and raise a safety warning.
    const nightSite: SiteRecord = {
      ...site,
      rules: { ...site.rules, femaleLastDropGuard: true },
    };
    const manualNightDrop = sequenceAndMetricsForEmployees({
      routeId: 'rt_manual_d',
      routeCode: 'B2300-01',
      employees: [empFar, empNear, empFemale],
      site: nightSite,
      shift: { ...shift, logoutTime: '23:00', nightFlag: true },
      direction: 'DROP',
      vehicleType: sedan,
      zonesById,
      config,
      preserveOrder: true,
    });

    assert.deepEqual(
      manualNightDrop.stops.map((s) => s.employeeDocId),
      ['e_far', 'e_near', 'e_fem']
    );
    assert.deepEqual(
      manualNightDrop.stops.map((s) => s.sequence),
      [1, 2, 3]
    );
    assert.ok(manualNightDrop.totalKm > 0, 'Expected recalculated night DROP totalKm > 0');
    assert.ok(
      manualNightDrop.safetyWarnings.length > 0,
      'Expected safety warning when manual night drop places female employee last'
    );
  });
});

