import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aggregateCabWisePunchOverview,
  buildCsvDocument,
  buildGoogleMapsPinUrl,
  computeAttendanceSummaryKpis,
  evaluateShiftProgress,
  formatElapsedHm,
  formatElapsedHms,
  formatRelativeAgeLabel,
  getDriverSlotLabel,
  getDriverSlotShiftDescription,
  makeGeoCacheKey,
  sanitizeCsvCell,
  SHIFT_MAX_MS,
  SHIFT_STANDARD_MS,
} from '../src/lib/cabTrackerMath';
import type { DriverDutyLogRecord, LocationPunchRecord } from '../src/types/fleet';

test('evaluateShiftProgress tracks standard, 2h grace buffer, and 14h auto-conclude phases', () => {
  const startIso = '2026-12-30T06:00:00.000Z';
  const startMs = Date.parse(startIso);

  const standard = evaluateShiftProgress(startIso, startMs + 6 * 60 * 60 * 1000);
  assert.equal(standard.phase, 'STANDARD');
  assert.equal(standard.shouldAutoConclude, false);
  assert.match(standard.remainingLabel, /to 12h shift/);

  const buffer = evaluateShiftProgress(startIso, startMs + SHIFT_STANDARD_MS + 30 * 60 * 1000);
  assert.equal(buffer.phase, 'BUFFER');
  assert.equal(buffer.shouldAutoConclude, false);
  assert.match(buffer.remainingLabel, /Grace buffer left/);

  const exceeded = evaluateShiftProgress(startIso, startMs + SHIFT_MAX_MS + 5 * 60 * 1000);
  assert.equal(exceeded.phase, 'EXCEEDED');
  assert.equal(exceeded.shouldAutoConclude, true);
  assert.equal(exceeded.progressPct, 100);
});

test('driver slot labels and shift formatting helpers work cleanly', () => {
  assert.equal(getDriverSlotLabel('first'), '1st Driver');
  assert.equal(getDriverSlotLabel('second'), '2nd Driver');
  assert.equal(getDriverSlotLabel(null), '1st Driver');
  assert.match(getDriverSlotShiftDescription('first'), /Primary/);
  assert.match(getDriverSlotShiftDescription('second'), /Night/);

  assert.equal(formatElapsedHms(3_661_000), '01h 01m 01s');
  assert.equal(formatElapsedHm(3_661_000), '01h 01m');
  assert.equal(makeGeoCacheKey(28.459512, 77.026645), '28.4595,77.0266');
  assert.equal(
    buildGoogleMapsPinUrl(28.4595, 77.0266),
    'https://www.google.com/maps?q=28.459500,77.026600'
  );
  assert.equal(formatRelativeAgeLabel(10_000, 15_000), 'Just now');
  assert.equal(formatRelativeAgeLabel(10_000, 50_000), '40s ago');
  assert.equal(formatRelativeAgeLabel(10_000, 190_000), '3m ago');
  assert.equal(formatRelativeAgeLabel(null, 100_000), 'No GPS yet');
});

test('aggregateCabWisePunchOverview groups punches per cab and ignores soft-deleted rows', () => {
  const basePunch = (overrides: Partial<LocationPunchRecord>): LocationPunchRecord => ({
    id: 'p1',
    vehicleId: 'veh_1',
    vehicleRegNo: 'DL01AB1234',
    driverId: 'drv_1',
    driverName: 'Ramesh',
    ownerVendorId: 'v1',
    parentVendorId: null,
    dutyDate: '2026-12-30',
    eventType: 'location_punch',
    locationText: 'CyberHub Gate 2',
    lat: 28.495,
    lng: 77.089,
    timestamp: '2026-12-30T08:00:00.000Z',
    timestampMs: Date.parse('2026-12-30T08:00:00.000Z'),
    isActive: true,
    isDeleted: false,
    createdBy: 'u1',
    updatedBy: 'u1',
    createdAt: null,
    updatedAt: null,
    ...overrides,
  });

  const rows = aggregateCabWisePunchOverview([
    basePunch({ id: 'p1' }),
    basePunch({
      id: 'p2',
      driverName: 'Suresh',
      locationText: 'Sector 29 Hub',
      dutyDate: '2026-12-31',
      timestamp: '2026-12-31T10:00:00.000Z',
      timestampMs: Date.parse('2026-12-31T10:00:00.000Z'),
    }),
    basePunch({ id: 'p3', isDeleted: true }),
    basePunch({
      id: 'p4',
      vehicleId: 'veh_2',
      vehicleRegNo: 'HR26CD5678',
      driverName: 'Mahesh',
      locationText: 'Udyog Vihar',
    }),
  ]);

  assert.equal(rows.length, 2);
  assert.equal(rows[0].vehicleRegNo, 'DL01AB1234');
  assert.equal(rows[0].totalPunches, 2);
  assert.equal(rows[0].activeDays, 2);
  assert.deepEqual(rows[0].driverNames.sort(), ['Ramesh', 'Suresh']);
  assert.equal(rows[0].lastLocationText, 'Sector 29 Hub');
  assert.equal(rows[1].totalPunches, 1);
});

test('computeAttendanceSummaryKpis tallies active, completed, slots, and 14h auto-conclusions', () => {
  const baseLog = (overrides: Partial<DriverDutyLogRecord>): DriverDutyLogRecord => ({
    id: 'l1',
    driverId: 'd1',
    driverName: 'A',
    vehicleId: 'v1',
    vehicleRegNo: 'DL01AB1111',
    ownerVendorId: 'ven1',
    parentVendorId: null,
    dutyDate: '2026-12-30',
    status: 'ON_DUTY',
    checkInAt: '2026-12-30T06:00:00.000Z',
    isActive: true,
    isDeleted: false,
    createdBy: 'u1',
    updatedBy: 'u1',
    createdAt: null,
    updatedAt: null,
    ...overrides,
  });

  const kpis = computeAttendanceSummaryKpis([
    baseLog({ id: 'l1', status: 'ON_DUTY', driverSlot: 'first' }),
    baseLog({
      id: 'l2',
      status: 'OFF_DUTY',
      driverSlot: 'second',
      concludedReason: 'shift_limit_exceeded',
    }),
    baseLog({ id: 'l3', status: 'DUTY_COMPLETE', driverSlot: 'second' }),
    baseLog({ id: 'l4', isDeleted: true }),
  ]);

  assert.deepEqual(kpis, {
    total: 3,
    activeOnDuty: 2,
    completed: 1,
    firstDrivers: 1,
    secondDrivers: 2,
    autoConcluded14h: 1,
  });
});

test('sanitizeCsvCell and buildCsvDocument guard formula injection and quote cells', () => {
  assert.equal(sanitizeCsvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
  assert.equal(sanitizeCsvCell('+919999999999'), `"'+919999999999"`);
  assert.equal(sanitizeCsvCell('Hello "World"'), `"Hello ""World"""`);

  const doc = buildCsvDocument(['Cab', 'Location'], [['DL01AB1234', 'Gate 1']]);
  assert.ok(doc.startsWith('\uFEFF"Cab","Location"\r\n'));
  assert.ok(doc.includes('"DL01AB1234","Gate 1"'));
});
