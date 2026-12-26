import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildDefaultRosterConfig,
  evaluateClubMerge,
  generateRoutesForRoster,
  parseTimeToMinutes,
} from '../src/lib/rosterEngine';
import {
  buildTimeBandsForRoster,
  computeFleetGapByBand,
  generateRoutesByTimeBands,
  resolveTimeBandWidthMin,
  toPersistedTimeBands,
} from '../src/lib/timeBands';
import type { EmployeeRecord } from '../src/types/employee';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../src/types/masters';
import type { RosterConfigRecord, UploadedRosterRow } from '../src/types/roster';

const ROOT = path.resolve(import.meta.dirname, '..');

const TEST_SITE: SiteRecord = {
  id: 'site_blr_1',
  clientId: 'cli_acme',
  name: 'Cyber Park Campus',
  address: 'Electronic City Phase 1, Bengaluru',
  lat: 12.8456,
  lng: 77.6603,
  zoneId: 'z_south',
  shiftIds: ['sh_0900'],
  rules: {
    escortMandatoryNight: true,
    femaleLastDropGuard: true,
    otpBoardingRequired: true,
    geofenceRadiusMeters: 300,
  },
  status: 'active',
  isActive: true,
  isDeleted: false,
  createdBy: 'test',
  updatedBy: 'test',
  createdAt: null,
  updatedAt: null,
};

const ZONE_CENTERS: Record<string, { lat: number; lng: number }> = {
  z_north: { lat: 13.0358, lng: 77.597 },
  z_east: { lat: 12.9698, lng: 77.7499 },
  z_south: { lat: 12.9166, lng: 77.6101 },
};

const TEST_ZONES: ZoneRecord[] = [
  {
    id: 'z_north',
    clientId: 'cli_acme',
    name: 'Hebbal North',
    code: 'HN',
    pincodes: ['560024'],
    areas: ['Hebbal'],
    distanceBand: { minKm: 15, maxKm: 28 },
    pricingModel: 'SITE_TO_ZONE',
    status: 'active',
    isActive: true,
    isDeleted: false,
    createdBy: 'test',
    updatedBy: 'test',
    createdAt: null,
    updatedAt: null,
  },
  {
    id: 'z_east',
    clientId: 'cli_acme',
    name: 'Whitefield East',
    code: 'WE',
    pincodes: ['560066'],
    areas: ['Whitefield'],
    distanceBand: { minKm: 12, maxKm: 25 },
    pricingModel: 'SITE_TO_ZONE',
    status: 'active',
    isActive: true,
    isDeleted: false,
    createdBy: 'test',
    updatedBy: 'test',
    createdAt: null,
    updatedAt: null,
  },
  {
    id: 'z_south',
    clientId: 'cli_acme',
    name: 'BTM South',
    code: 'BS',
    pincodes: ['560076'],
    areas: ['BTM Layout'],
    distanceBand: { minKm: 5, maxKm: 15 },
    pricingModel: 'SITE_TO_ZONE',
    status: 'active',
    isActive: true,
    isDeleted: false,
    createdBy: 'test',
    updatedBy: 'test',
    createdAt: null,
    updatedAt: null,
  },
];

const TEST_VEHICLE_TYPES: VehicleTypeRecord[] = [
  {
    id: 'vt_sedan',
    code: 'SED',
    name: 'Sedan',
    totalSeats: 4,
    usableSeats: 4,
    fuelType: 'PETROL',
    ac: true,
    status: 'active',
    isActive: true,
    isDeleted: false,
    createdBy: 'test',
    updatedBy: 'test',
    createdAt: null,
    updatedAt: null,
  },
  {
    id: 'vt_ertiga',
    code: 'SUV',
    name: 'SUV / Ertiga',
    totalSeats: 6,
    usableSeats: 6,
    fuelType: 'DIESEL',
    ac: true,
    status: 'active',
    isActive: true,
    isDeleted: false,
    createdBy: 'test',
    updatedBy: 'test',
    createdAt: null,
    updatedAt: null,
  },
];

function makeConfig(overrides: Partial<RosterConfigRecord> = {}): RosterConfigRecord {
  const base = buildDefaultRosterConfig('cli_acme');
  return {
    ...base,
    id: 'cli_acme',
    timeBandWidthMin: 30,
    clubbingMaxShiftGapMin: 30,
    ...overrides,
    isActive: overrides.isActive ?? true,
    isDeleted: overrides.isDeleted ?? false,
    createdBy: 'test',
    updatedBy: 'test',
    createdAt: null,
    updatedAt: null,
  };
}

function makeShift(id: string, loginTime: string, logoutTime: string, nightFlag = false): ShiftRecord {
  return {
    id,
    clientId: 'cli_acme',
    name: `Shift ${loginTime || logoutTime}`,
    loginTime,
    logoutTime,
    tripType: 'BOTH',
    nightFlag,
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
}

function makeEmployees(count: number, startOffset = 0): EmployeeRecord[] {
  const out: EmployeeRecord[] = [];
  for (let i = 0; i < count; i++) {
    const zone = TEST_ZONES[(i + startOffset) % TEST_ZONES.length];
    const angle = ((i * 37) % 360) * (Math.PI / 180);
    const radiusDeg = 0.005 + (i % 5) * 0.003;
    const isFemale = i % 3 === 0;
    out.push({
      id: `emp_doc_${i + 1}`,
      clientId: 'cli_acme',
      employeeId: `EMP${String(i + 1).padStart(3, '0')}`,
      name: `Employee ${i + 1}`,
      gender: isFemale ? 'Female' : 'Male',
      phone: `98765${String(10000 + i)}`,
      siteId: TEST_SITE.id,
      homeAddress: `${i + 1} Main Rd, ${zone.name}`,
      lat: ZONE_CENTERS[zone.id].lat + Math.sin(angle) * radiusDeg,
      lng: ZONE_CENTERS[zone.id].lng + Math.cos(angle) * radiusDeg,
      zoneId: zone.id,
      defaultShiftId: 'sh_0900',
      specialNeeds: false,
      escortRequired: false,
      status: 'Active',
      isActive: true,
      isDeleted: false,
      createdBy: 'test',
      updatedBy: 'test',
      createdAt: null,
      updatedAt: null,
    });
  }
  return out;
}

describe('STEP R4: Multi-Time Band Roster Engine', () => {
  it('keeps SINGLE shift roster generation working unchanged', () => {
    const config = makeConfig();
    const shift = makeShift('sh_0900', '09:00', '18:00', false);
    const employees = makeEmployees(8);

    const routes = generateRoutesForRoster({
      employees,
      existingRoutes: [],
      site: TEST_SITE,
      shift,
      direction: 'PICKUP',
      vehicleTypes: TEST_VEHICLE_TYPES,
      zones: TEST_ZONES,
      config,
    });

    assert.ok(routes.length >= 2, 'Should produce at least 2 routes for 8 employees');
    const routedIds = new Set(routes.flatMap((r) => r.stops.map((s) => s.employeeDocId)));
    assert.equal(routedIds.size, employees.length, 'Every employee should be assigned to a route');

    const shiftMin = parseTimeToMinutes('09:00');
    for (const r of routes) {
      assert.ok(r.stops.length > 0);
      for (const s of r.stops) {
        assert.match(s.plannedTime, /^\d{2}:\d{2}$/);
        const pickupMin = parseTimeToMinutes(s.plannedTime);
        assert.ok(
          pickupMin <= shiftMin,
          `SINGLE pickup ${s.plannedTime} should be on or before 09:00`
        );
      }
    }
  });

  it('groups 47 employees across many shift times into LOGIN/LOGOUT bands and generates routes in under 10s', () => {
    const config = makeConfig({ timeBandWidthMin: 30, clubbingMaxShiftGapMin: 30 });
    const employees = makeEmployees(47);
    const scheduleTimes = [
      '07:00',
      '07:15',
      '07:30',
      '08:30',
      '09:00',
      '14:00',
      '14:15',
      '22:00',
      '22:20',
    ];

    const uploadedRows: UploadedRosterRow[] = employees.map((emp, idx) => ({
      employeeDocId: emp.id,
      employeeId: emp.employeeId,
      shiftTime: scheduleTimes[idx % scheduleTimes.length],
    }));

    // LOGIN (PICKUP): referenceTime must be EARLIEST time in each 30-min band
    const loginBands = buildTimeBandsForRoster({
      employees,
      uploadedRows,
      direction: 'PICKUP',
      bandWidthMin: resolveTimeBandWidthMin(config),
      shifts: [makeShift('sh_0900', '09:00', '18:00', false)],
      config,
      clientId: 'cli_acme',
    });

    assert.deepEqual(
      loginBands.map((b) => b.referenceTime),
      ['07:00', '08:30', '14:00', '22:00'],
      'LOGIN bands should group within 30 min and use earliest shift time as referenceTime'
    );
    assert.equal(
      loginBands.reduce((sum, b) => sum + b.employeeCount, 0),
      47,
      'All 47 employees must be accounted for across LOGIN bands'
    );

    // LOGOUT (DROP): referenceTime must be LATEST time in each 30-min band
    const logoutBands = buildTimeBandsForRoster({
      employees,
      uploadedRows,
      direction: 'DROP',
      bandWidthMin: resolveTimeBandWidthMin(config),
      shifts: [makeShift('sh_0900', '09:00', '18:00', false)],
      config,
      clientId: 'cli_acme',
    });

    assert.deepEqual(
      logoutBands.map((b) => b.referenceTime),
      ['07:30', '09:00', '14:15', '22:20'],
      'LOGOUT bands should group within 30 min and use latest shift time as referenceTime'
    );

    // Check persisted bands strip heavy employee arrays
    const persisted = toPersistedTimeBands(loginBands);
    assert.equal(persisted.length, 4);
    assert.ok(!('employees' in persisted[0]));

    // Generate routes across all bands and verify timing (< 10,000 ms)
    const startMs = Date.now();
    const loginRoutes = generateRoutesByTimeBands({
      bands: loginBands,
      existingRoutes: [],
      clientId: 'cli_acme',
      site: TEST_SITE,
      direction: 'PICKUP',
      vehicleTypes: TEST_VEHICLE_TYPES,
      zones: TEST_ZONES,
      config,
      uploadedRows,
    });
    const elapsedMs = Date.now() - startMs;

    assert.ok(elapsedMs < 10_000, `Expected < 10000ms, got ${elapsedMs}ms`);
    assert.ok(loginRoutes.length >= 8, `Expected >= 8 routes across 4 bands, got ${loginRoutes.length}`);

    const routedIds = new Set(loginRoutes.flatMap((r) => r.stops.map((s) => s.employeeDocId)));
    assert.equal(routedIds.size, 47, 'All 47 employees must appear in generated MULTI routes');

    const routeIds = new Set(loginRoutes.map((r) => r.id));
    assert.equal(routeIds.size, loginRoutes.length, 'Every route must have a unique ID across bands');

    const routeCodes = new Set(loginRoutes.map((r) => r.code));
    assert.equal(routeCodes.size, loginRoutes.length, 'Every route must have a unique code across bands');

    const bandRefById = new Map(loginBands.map((b) => [b.bandId, b.referenceTime]));
    for (const r of loginRoutes) {
      assert.ok(r.bandId, 'Route must store bandId');
      assert.ok(r.shiftTime, 'Route must store shiftTime');
      assert.ok(r.shiftId, 'Route must store shiftId');
      assert.equal(r.shiftTime, bandRefById.get(r.bandId!));

      const refMin = parseTimeToMinutes(r.shiftTime!);
      for (const s of r.stops) {
        assert.match(s.plannedTime, /^\d{2}:\d{2}$/);
        const pMin = parseTimeToMinutes(s.plannedTime);
        // Handle midnight wraparound cleanly: pickup should be 0..240 min before reference time
        const deltaBeforeRef = (refMin - pMin + 1440) % 1440;
        assert.ok(
          deltaBeforeRef >= 0 && deltaBeforeRef <= 240,
          `Pickup ${s.plannedTime} for band ${r.shiftTime} is outside expected pre-login window (delta=${deltaBeforeRef}m)`
        );
      }
      if (r.shiftTime === '22:00') {
        assert.equal(r.nightShift, true, '22:00 band routes should carry nightShift=true');
      }
      // Firestore updateDoc rejects any explicit undefined property anywhere in a document
      const checkNoUndefined = (obj: unknown, trail: string) => {
        if (Array.isArray(obj)) {
          obj.forEach((v, i) => checkNoUndefined(v, `${trail}[${i}]`));
        } else if (obj !== null && typeof obj === 'object') {
          for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
            assert.notEqual(v, undefined, `Unexpected undefined at ${trail}.${k}`);
            checkNoUndefined(v, `${trail}.${k}`);
          }
        }
      };
      checkNoUndefined(r, r.code);
    }

    // Verify per-band fleet gap reporting
    const gaps = computeFleetGapByBand(loginBands, loginRoutes);
    assert.equal(gaps.length, 4);
    assert.equal(
      gaps.reduce((sum, g) => sum + g.shortfall, 0),
      loginRoutes.length,
      'Unallocated routes should report exact shortfall per band'
    );

    // Log metrics for test report visibility
    console.log(
      `[STEP R4] 47-emp MULTI test: ${loginBands.length} LOGIN bands (${loginBands
        .map((b) => `${b.referenceTime}:${b.employeeCount}`)
        .join(', ')}), ${loginRoutes.length} routes, ${elapsedMs}ms`
    );
  });

  it('respects locked bands and single-band regeneration', () => {
    const config = makeConfig({ timeBandWidthMin: 30 });
    const employees = makeEmployees(10);
    const uploadedRows: UploadedRosterRow[] = employees.map((emp, idx) => ({
      employeeDocId: emp.id,
      employeeId: emp.employeeId,
      shiftTime: idx < 5 ? '08:00' : '14:00',
    }));

    const bands = buildTimeBandsForRoster({
      employees,
      uploadedRows,
      direction: 'PICKUP',
      bandWidthMin: 30,
      config,
      clientId: 'cli_acme',
    });

    const initial = generateRoutesByTimeBands({
      bands,
      existingRoutes: [],
      clientId: 'cli_acme',
      site: TEST_SITE,
      direction: 'PICKUP',
      vehicleTypes: TEST_VEHICLE_TYPES,
      zones: TEST_ZONES,
      config,
      uploadedRows,
    });

    const band1Id = bands[0].bandId;
    const band2Id = bands[1].bandId;
    const band1RoutesBefore = initial.filter((r) => r.bandId === band1Id);
    const taggedBand1Before = band1RoutesBefore.map((r) => ({ ...r, clubGroupId: 'LOCKED_SENTINEL' }));
    const existing = initial.map((r) =>
      r.bandId === band1Id ? { ...r, clubGroupId: 'LOCKED_SENTINEL' } : r
    );

    // Regenerate only band 2 -> band 1 routes must stay untouched
    const afterOnlyBand2 = generateRoutesByTimeBands({
      bands,
      existingRoutes: existing,
      clientId: 'cli_acme',
      site: TEST_SITE,
      direction: 'PICKUP',
      vehicleTypes: TEST_VEHICLE_TYPES,
      zones: TEST_ZONES,
      config,
      uploadedRows,
      onlyBandId: band2Id,
    });

    const band1After = afterOnlyBand2.filter((r) => r.bandId === band1Id);
    assert.equal(band1After.length, taggedBand1Before.length);
    assert.ok(band1After.every((r) => r.clubGroupId === 'LOCKED_SENTINEL'));

    // Full regen with band 1 marked locked -> band 1 routes must still stay untouched
    const lockedBands = bands.map((b) => (b.bandId === band1Id ? { ...b, locked: true } : b));
    const afterLockedFull = generateRoutesByTimeBands({
      bands: lockedBands,
      existingRoutes: existing,
      clientId: 'cli_acme',
      site: TEST_SITE,
      direction: 'PICKUP',
      vehicleTypes: TEST_VEHICLE_TYPES,
      zones: TEST_ZONES,
      config,
      uploadedRows,
    });
    const band1AfterLock = afterLockedFull.filter((r) => r.bandId === band1Id);
    assert.ok(band1AfterLock.every((r) => r.clubGroupId === 'LOCKED_SENTINEL'));
  });

  it('rejects cross-band clubbing when shiftTime gap exceeds clubbingMaxShiftGapMin', () => {
    const config = makeConfig({ timeBandWidthMin: 30, clubbingMaxShiftGapMin: 30 });
    const employees = makeEmployees(4);
    const empById = new Map(employees.map((e) => [e.id, e]));
    const zonesById = new Map(TEST_ZONES.map((z) => [z.id, z]));

    const uploadedRows: UploadedRosterRow[] = [
      { employeeDocId: employees[0].id, employeeId: employees[0].employeeId, shiftTime: '08:00' },
      { employeeDocId: employees[1].id, employeeId: employees[1].employeeId, shiftTime: '08:00' },
      { employeeDocId: employees[2].id, employeeId: employees[2].employeeId, shiftTime: '09:30' },
      { employeeDocId: employees[3].id, employeeId: employees[3].employeeId, shiftTime: '09:30' },
    ];

    const bands = buildTimeBandsForRoster({
      employees,
      uploadedRows,
      direction: 'PICKUP',
      bandWidthMin: 30,
      config,
      clientId: 'cli_acme',
    });
    const routes = generateRoutesByTimeBands({
      bands,
      existingRoutes: [],
      clientId: 'cli_acme',
      site: TEST_SITE,
      direction: 'PICKUP',
      vehicleTypes: TEST_VEHICLE_TYPES,
      zones: TEST_ZONES,
      config,
      uploadedRows,
    });

    const routeA = routes.find((r) => r.shiftTime === '08:00')!;
    const routeB = routes.find((r) => r.shiftTime === '09:30')!;
    assert.ok(routeA && routeB);

    const candidate = evaluateClubMerge({
      selectedRoutes: [routeA, routeB],
      employeesByDocId: empById,
      site: TEST_SITE,
      shift: makeShift('MULTI', '08:00', '', false),
      direction: 'PICKUP',
      vehicleTypes: TEST_VEHICLE_TYPES,
      zonesById,
      config,
    });

    assert.ok(candidate, 'Candidate should be evaluated');
    assert.ok(
      candidate.violations.some((v) => v.includes('Band shift gap')),
      `Expected Band shift gap violation, got: ${candidate.violations.join('; ')}`
    );
  });

  it('publishes route-level shiftTime/shiftId/nightShift and never displays raw MULTI downstream', () => {
    const rosterService = fs.readFileSync(path.join(ROOT, 'src/services/roster.service.ts'), 'utf8');
    const messagingService = fs.readFileSync(path.join(ROOT, 'src/services/messaging.service.ts'), 'utf8');
    const tripsPage = fs.readFileSync(path.join(ROOT, 'src/pages/trips/TripsPage.tsx'), 'utf8');
    const liveTrackingPage = fs.readFileSync(path.join(ROOT, 'src/pages/tracking/LiveTrackingPage.tsx'), 'utf8');
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

    assert.match(rosterService, /shiftId:\s*route\.shiftId\s*\|\|\s*roster\.shiftId/);
    assert.match(rosterService, /shiftTime:\s*\n?\s*route\.shiftTime\s*\|\|/);
    assert.match(rosterService, /typeof route\.nightShift === 'boolean'\s*\?\s*route\.nightShift/);

    // Messaging formats MULTI shift cleanly for both driver & employee messages
    const multiMatches = messagingService.match(/trip\.shiftId === 'MULTI'/g) ?? [];
    assert.ok(multiMatches.length >= 2, 'Both driver and employee message formatters must handle MULTI');
    assert.match(tripsPage, /trip\.shiftId === 'MULTI'/);
    assert.match(liveTrackingPage, /item\.trip\.shiftId === 'MULTI'/);

    // Firestore rules accept timeBandWidthMin and bands
    assert.match(rules, /'timeBandWidthMin'/);
    assert.match(rules, /data\.timeBandWidthMin >= 0 && data\.timeBandWidthMin <= 180/);
    assert.match(rules, /'bands'/);
  });
});
