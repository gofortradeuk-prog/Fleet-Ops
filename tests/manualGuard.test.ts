import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, test } from 'node:test';
import { terminate } from 'firebase/firestore';
import { db } from '../src/config/firebase';
import { buildInvoiceLinesAndAnnexure } from '../src/lib/billingMath';
import {
  buildDefaultRosterConfig,
  evaluateClubMerge,
  evaluateRouteGuardRequirement,
} from '../src/lib/rosterEngine';
import type { EmployeeRecord } from '../src/types/employee';
import type { RateCardRecord } from '../src/types/rateCard';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../src/types/masters';
import type { RosterConfigRecord, RosterRoute, TripRecord } from '../src/types/roster';
import { DEFAULT_GUARD_RULES } from '../src/types/guard';

after(async () => {
  await terminate(db);
});

const baseSite = {
  id: 'site_1',
  clientId: 'cli_1',
  code: 'GGN-1',
  name: 'CyberHub Site',
  address: 'CyberHub, Gurugram',
  city: 'Gurugram',
  state: 'Haryana',
  pincode: '122002',
  lat: 28.495,
  lng: 77.089,
  geofenceRadiusMeters: 150,
  rules: {
    escortMandatoryNight: true,
    femaleLastDropGuard: true,
  },
  status: 'active',
} as unknown as SiteRecord;

const nightShift = {
  id: 'sh_night',
  clientId: 'cli_1',
  name: 'Night Shift',
  loginTime: '22:00',
  logoutTime: '06:00',
  nightFlag: true,
  status: 'active',
} as unknown as ShiftRecord;

const mandatoryGuardZone = {
  id: 'zone_1',
  clientId: 'cli_1',
  code: 'Z1',
  name: 'DLF Phase 3',
  pincodes: ['122002'],
  areas: ['DLF Phase 3'],
  distanceBand: 'NEAR',
  pricingModel: 'FIXED_ZONE',
  guardMandatory: true,
  isActive: true,
  isDeleted: false,
  status: 'active',
} as unknown as ZoneRecord;

const vehicleTypes = [
  {
    id: 'vt_sedan',
    name: 'Sedan',
    usableSeats: 4,
    acFlag: true,
    fuelType: 'CNG',
    status: 'active',
    isDeleted: false,
  },
  {
    id: 'vt_suv',
    name: 'SUV',
    usableSeats: 6,
    acFlag: true,
    fuelType: 'DIESEL',
    status: 'active',
    isDeleted: false,
  },
] as unknown as VehicleTypeRecord[];

function makeEmployee(overrides: Partial<EmployeeRecord> = {}): EmployeeRecord {
  return {
    id: 'emp_1',
    clientId: 'cli_1',
    employeeId: 'E001',
    name: 'Anita Sharma',
    gender: 'Female',
    phone: '+91 9810000001',
    email: 'anita@example.com',
    homeAddress: 'Block A, DLF Phase 3, Gurugram',
    pincode: '122002',
    pickupPoint: 'Gate 1',
    dropPoint: 'Gate 1',
    zoneId: 'zone_1',
    siteId: 'site_1',
    shiftId: 'sh_night',
    lat: 28.492,
    lng: 77.095,
    escortRequired: false,
    specialNeeds: false,
    status: 'active',
    ...overrides,
  } as EmployeeRecord;
}

function makeConfig(overrides: Partial<RosterConfigRecord> = {}): RosterConfigRecord {
  const base = buildDefaultRosterConfig('cli_1');
  return {
    ...base,
    ...overrides,
    guardRules: {
      ...DEFAULT_GUARD_RULES,
      ...(base.guardRules ?? {}),
      ...(overrides.guardRules ?? {}),
    },
  } as RosterConfigRecord;
}

test('MANUAL mode never auto-ticks a night route with a female employee or guard flags', () => {
  const config = makeConfig();
  const zonesById = new Map<string, ZoneRecord>([[mandatoryGuardZone.id, mandatoryGuardZone]]);
  const femaleEmp = makeEmployee({ escortRequired: true });

  const evaluation = evaluateRouteGuardRequirement({
    employees: [femaleEmp],
    stops: [
      {
        sequence: 1,
        employeeDocId: femaleEmp.id,
        employeeId: femaleEmp.employeeId,
        employeeName: femaleEmp.name,
        gender: femaleEmp.gender,
        phone: femaleEmp.phone,
        zoneId: femaleEmp.zoneId,
        zoneName: mandatoryGuardZone.name,
        address: femaleEmp.homeAddress,
        lat: femaleEmp.lat ?? 28.49,
        lng: femaleEmp.lng ?? 77.09,
        plannedTime: '21:30',
        distanceFromPrevKm: 0,
        travelMinFromPrev: 0,
        detourKm: 0,
        detourMin: 0,
        directKmToSite: 2,
        directMinToSite: 8,
        escortRequired: true,
        specialNeeds: false,
      },
    ],
    shift: nightShift,
    site: baseSite,
    zonesById,
    config,
    uploadedRows: [
      {
        employeeDocId: femaleEmp.id,
        employeeId: femaleEmp.employeeId,
        guardRequired: true,
      } as never,
    ],
  });

  assert.equal(config.guardRules?.guardMode, 'MANUAL');
  assert.equal(evaluation.required, false);
  assert.equal(evaluation.autoReason, null);
  assert.ok(evaluation.advisoryReason && evaluation.advisoryReason.length > 0);

  // Female night employee without explicit employee/zone flag still returns advisory mentioning night female
  const cleanZone = { ...mandatoryGuardZone, guardMandatory: false };
  const cleanZonesById = new Map<string, ZoneRecord>([[cleanZone.id, cleanZone]]);
  const evalFemaleNight = evaluateRouteGuardRequirement({
    employees: [makeEmployee({ escortRequired: false })],
    shift: nightShift,
    site: baseSite,
    zonesById: cleanZonesById,
    config,
  });
  assert.equal(evalFemaleNight.required, false);
  assert.match(evalFemaleNight.advisoryReason ?? '', /Night route with a female employee/i);

  // When showGuardAdvisory is OFF, advisoryReason is null
  const noAdvisoryEval = evaluateRouteGuardRequirement({
    employees: [makeEmployee({ escortRequired: false })],
    shift: nightShift,
    site: baseSite,
    zonesById: cleanZonesById,
    config: makeConfig({
      guardRules: { ...DEFAULT_GUARD_RULES, showGuardAdvisory: false },
    }),
  });
  assert.equal(noAdvisoryEval.required, false);
  assert.equal(noAdvisoryEval.advisoryReason, null);

  // Verify computeEscortRequired defaults to MANUAL and returns manualFlag only
  const empServiceSrc = fs.readFileSync('src/services/employees.service.ts', 'utf8');
  assert.match(empServiceSrc, /guardMode:\s*'MANUAL'\s*\|\s*'AUTO'\s*=\s*'MANUAL'/);
  assert.match(empServiceSrc, /if\s*\(guardMode\s*!==\s*'AUTO'\)\s*\{\s*return Boolean\(manualFlag\);/);
});

test('Clubbing night routes in MANUAL mode keeps guard only when at least one source route is ticked', () => {
  const emp1 = makeEmployee({ id: 'emp_1', employeeId: 'E001', name: 'Anita' });
  const emp2 = makeEmployee({ id: 'emp_2', employeeId: 'E002', name: 'Meera', lat: 28.494, lng: 77.097 });
  const employeesByDocId = new Map<string, EmployeeRecord>([
    [emp1.id, emp1],
    [emp2.id, emp2],
  ]);
  const zonesById = new Map<string, ZoneRecord>([[mandatoryGuardZone.id, mandatoryGuardZone]]);
  const config = makeConfig({ maxDetourMin: 60, maxRouteDurationMin: 120 });

  const makeRoute = (id: string, emp: EmployeeRecord, guardTicked: boolean): RosterRoute => ({
    id,
    code: id.toUpperCase(),
    primaryZoneId: 'zone_1',
    zoneIds: ['zone_1'],
    originalZoneIds: ['zone_1'],
    vehicleTypeId: 'vt_sedan',
    vehicleTypeName: 'Sedan',
    usableSeats: 4,
    seatsUsed: 1 + (guardTicked ? 1 : 0),
    stops: [
      {
        sequence: 1,
        employeeDocId: emp.id,
        employeeId: emp.employeeId,
        employeeName: emp.name,
        gender: emp.gender,
        phone: emp.phone,
        zoneId: emp.zoneId,
        zoneName: mandatoryGuardZone.name,
        address: emp.homeAddress,
        lat: emp.lat ?? 28.49,
        lng: emp.lng ?? 77.09,
        plannedTime: '21:30',
        distanceFromPrevKm: 0,
        travelMinFromPrev: 0,
        detourKm: 0,
        detourMin: 0,
        directKmToSite: 2,
        directMinToSite: 8,
        escortRequired: false,
        specialNeeds: false,
      },
    ],
    totalKm: 2,
    totalDurationMin: 10,
    nightShift: true,
    escortNeeded: guardTicked,
    guard: {
      required: guardTicked,
      autoRequiredReason: guardTicked ? 'Manual' : null,
      source: guardTicked ? 'MANUAL_TICK' : null,
      assignmentMode: guardTicked ? 'TICKED' : 'NONE',
      guardId: null,
      guardName: null,
      guardPhone: null,
      suppliedBy: null,
      supplierId: null,
      pickupPoint: '',
      pickupTime: '',
      chargeable: guardTicked,
      status: guardTicked ? 'Required' : 'Not Required',
      boarded: false,
      boardedAt: null,
      notBoardedReason: null,
      replacedFromGuardId: null,
      replacedReason: null,
      remark: '',
    },
    allocationStatus: 'Unallocated',
    vendorId: null,
    subVendorId: null,
    vehicleId: null,
    vehicleRegNo: null,
    driverId: null,
    driverName: null,
    driverPhone: null,
    safetyWarnings: [],
    isClubbed: false,
    clubGroupId: null,
    locked: false,
  });

  // Case A: neither route is ticked -> merged route requires 0 guards
  const untickedMerge = evaluateClubMerge({
    selectedRoutes: [makeRoute('r1', emp1, false), makeRoute('r2', emp2, false)],
    employeesByDocId,
    site: baseSite,
    shift: nightShift,
    direction: 'PICKUP',
    vehicleTypes,
    zonesById,
    config,
  });
  assert.ok(untickedMerge, 'expected club candidate for unticked routes');
  assert.equal(untickedMerge!.guardsRequiredBefore, 0);
  assert.equal(untickedMerge!.guardsRequiredAfter, 0);

  // Case B: one route is ticked -> merged route keeps exactly one guard
  const tickedMerge = evaluateClubMerge({
    selectedRoutes: [makeRoute('r1', emp1, true), makeRoute('r2', emp2, false)],
    employeesByDocId,
    site: baseSite,
    shift: nightShift,
    direction: 'PICKUP',
    vehicleTypes,
    zonesById,
    config,
  });
  assert.ok(tickedMerge, 'expected club candidate for ticked + unticked routes');
  assert.equal(tickedMerge!.guardsRequiredBefore, 1);
  assert.equal(tickedMerge!.guardsRequiredAfter, 1);

  // Case C: both routes are ticked -> merged route consolidates to exactly 1 guard (releases 1)
  const bothTickedMerge = evaluateClubMerge({
    selectedRoutes: [makeRoute('r1', emp1, true), makeRoute('r2', emp2, true)],
    employeesByDocId,
    site: baseSite,
    shift: nightShift,
    direction: 'PICKUP',
    vehicleTypes,
    zonesById,
    config,
  });
  assert.ok(bothTickedMerge, 'expected club candidate for both-ticked routes');
  assert.equal(bothTickedMerge!.guardsRequiredBefore, 2);
  assert.equal(bothTickedMerge!.guardsRequiredAfter, 1);
  assert.equal(bothTickedMerge!.guardsReleased, 1);
});

test('Ticking a route adds exactly one guard charge in billing preview and unticking removes it', () => {
  const config = makeConfig({
    guardRules: {
      ...DEFAULT_GUARD_RULES,
      guardMode: 'MANUAL',
      chargeOnlyIfBoarded: false,
      chargeableByDefault: true,
    },
  });
  const configsMap = new Map<string, RosterConfigRecord>([[config.clientId, config]]);
  const zoneMap = new Map<string, ZoneRecord>([[mandatoryGuardZone.id, mandatoryGuardZone]]);
  const vehicleTypeMap = new Map<string, VehicleTypeRecord>(
    vehicleTypes.map((vt) => [vt.id, vt])
  );

  // Legacy rate card still has guardChargeOnlyIfBoarded = true
  const legacyRateCards = [
    {
      id: 'rc_client_1',
      name: 'Client Rate Card',
      partyType: 'CLIENT',
      partyId: 'cli_1',
      clientId: 'cli_1',
      billingModel: 'PER_TRIP',
      status: 'active',
      effectiveFrom: '2026-01-01',
      clubbingRule: {
        guardChargeOnlyIfBoarded: true,
      },
    },
    {
      id: 'rc_vendor_1',
      name: 'Vendor Rate Card',
      partyType: 'VENDOR',
      partyId: 'ven_1',
      clientId: 'cli_1',
      billingModel: 'PER_TRIP',
      status: 'active',
      effectiveFrom: '2026-01-01',
      clubbingRule: {
        guardChargeOnlyIfBoarded: true,
      },
    },
  ] as unknown as RateCardRecord[];

  const baseTrip = {
    id: 'trp_1',
    rosterId: 'ros_1',
    routeId: 'r1',
    routeCode: 'R-01',
    clientId: 'cli_1',
    siteId: 'site_1',
    shiftId: 'sh_night',
    date: '2026-12-27',
    direction: 'PICKUP',
    vehicleTypeId: 'vt_sedan',
    vehicleTypeName: 'Sedan',
    vehicleId: 'veh_1',
    vehicleRegNo: 'HR26DK1234',
    vendorId: 'ven_1',
    subVendorId: null,
    driverId: 'drv_1',
    driverName: 'Ravi',
    driverPhone: '9810000010',
    stops: [
      {
        sequence: 1,
        employeeDocId: 'emp_1',
        employeeId: 'E001',
        employeeName: 'Anita Sharma',
        gender: 'Female',
        phone: '9810000001',
        zoneId: 'zone_1',
        zoneName: 'DLF Phase 3',
        address: 'Block A',
        lat: 28.49,
        lng: 77.09,
        plannedTime: '21:30',
        distanceFromPrevKm: 0,
        travelMinFromPrev: 0,
        detourKm: 0,
        detourMin: 0,
        directKmToSite: 5,
        directMinToSite: 15,
        escortRequired: false,
        specialNeeds: false,
      },
    ],
    totalKm: 5,
    actualKm: 5,
    totalDurationMin: 15,
    nightShift: true,
    escortNeeded: true,
    guard: {
      required: true,
      autoRequiredReason: 'Manual',
      source: 'MANUAL_TICK',
      assignmentMode: 'TICKED',
      guardId: null,
      guardName: null,
      guardPhone: null,
      suppliedBy: null,
      supplierId: null,
      pickupPoint: '',
      pickupTime: '',
      chargeable: true,
      status: 'Required',
      boarded: false, // Not confirmed by driver — must STILL bill when chargeOnlyIfBoarded is OFF
      boardedAt: null,
      notBoardedReason: null,
      replacedFromGuardId: null,
      replacedReason: null,
      remark: '',
    },
    status: 'Completed',
    billingStatus: 'Pending',
    rateSnapshot: {
      clientRateCardId: 'rc_client_1',
      vendorRateCardId: 'rc_vendor_1',
      zoneId: 'zone_1',
      clientBaseRate: 600,
      clientGuardAmount: 350,
      clientGuardChargeOnlyIfBoarded: true,
      clientTotalBillable: 950,
      vendorBaseRate: 450,
      vendorGuardAmount: 250,
      vendorGuardChargeOnlyIfBoarded: true,
      vendorTotalPayable: 700,
    },
  } as unknown as TripRecord;

  // Ticked -> exactly 1 Guard route charge line on client invoice & vendor statement
  const clientTicked = buildInvoiceLinesAndAnnexure({
    invoiceType: 'CLIENT_INVOICE',
    trips: [baseTrip],
    approvedDeductions: [],
    zoneMap,
    vehicleTypeMap,
    rateCards: legacyRateCards,
    configsMap,
  });
  const clientGuardLines = clientTicked.groupedLines.filter((l) => l.lineKind === 'GUARD_CHARGE');
  assert.equal(clientGuardLines.length, 1);
  assert.equal(clientGuardLines[0].tripCount, 1);
  assert.equal(clientTicked.guardChargesSubtotal, 350);
  assert.match(clientGuardLines[0].description, /Guard route charge/i);

  const vendorTicked = buildInvoiceLinesAndAnnexure({
    invoiceType: 'VENDOR_STATEMENT',
    trips: [baseTrip],
    approvedDeductions: [],
    zoneMap,
    vehicleTypeMap,
    rateCards: legacyRateCards,
    configsMap,
  });
  assert.equal(vendorTicked.guardChargesSubtotal, 250);

  // Unticked -> 0 guard charge lines and 0 subtotal
  const untickedTrip: TripRecord = {
    ...baseTrip,
    escortNeeded: false,
    guard: {
      ...baseTrip.guard!,
      required: false,
      chargeable: false,
      source: null,
      assignmentMode: 'NONE',
      autoRequiredReason: null,
      status: 'Not Required',
    },
  };
  const clientUnticked = buildInvoiceLinesAndAnnexure({
    invoiceType: 'CLIENT_INVOICE',
    trips: [untickedTrip],
    approvedDeductions: [],
    zoneMap,
    vehicleTypeMap,
    rateCards: legacyRateCards,
    configsMap,
  });
  const untickedGuardLines = clientUnticked.groupedLines.filter(
    (l) => l.lineKind === 'GUARD_CHARGE'
  );
  assert.equal(untickedGuardLines.length, 1);
  assert.equal(untickedGuardLines[0].tripCount, 0);
  assert.equal(untickedGuardLines[0].amount, 0);
  assert.equal(clientUnticked.guardChargesSubtotal, 0);
});
