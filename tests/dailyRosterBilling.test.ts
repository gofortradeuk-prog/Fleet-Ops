import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeDailyRosterBilling } from '../src/lib/dailyRosterBilling';
import { computeTripGuardAmounts, getRate } from '../src/lib/rateResolver';
import type { ClientRecord, VendorRecord } from '../src/types/auth';
import type { VehicleRecord } from '../src/types/fleet';
import type { ShiftRecord, VehicleTypeRecord, ZoneRecord } from '../src/types/masters';
import type { RateCardRecord } from '../src/types/rateCard';
import type { RosterRecord } from '../src/types/roster';

const baseAudit = {
  isActive: true,
  isDeleted: false,
  createdBy: 'test',
  updatedBy: 'test',
  createdAt: null,
  updatedAt: null,
};

const clients: ClientRecord[] = [
  {
    id: 'cli_air',
    name: 'Air India Academy',
    code: 'AIA',
    status: 'active',
    ...baseAudit,
  },
];

const vendors: VendorRecord[] = [
  {
    id: 'vnd_hawk',
    legalName: 'Hawkvision Fleet Pvt Ltd',
    tradeName: 'Hawkvision',
    code: 'HAWK',
    parentVendorId: null,
    level: 'vendor',
    status: 'Active',
    ...baseAudit,
  },
  {
    id: 'sub_travelx',
    legalName: 'Travel X Mobility',
    tradeName: 'Travel X',
    code: 'TVX',
    parentVendorId: 'vnd_hawk',
    level: 'subvendor',
    status: 'Active',
    ...baseAudit,
  },
  {
    id: 'sub_norate',
    legalName: 'NoRate SubVendor',
    tradeName: 'NoRate SV',
    code: 'NRSV',
    parentVendorId: 'vnd_hawk',
    level: 'subvendor',
    status: 'Active',
    ...baseAudit,
  },
];

const zones: ZoneRecord[] = [
  {
    id: 'z_dwk',
    clientId: 'cli_air',
    name: 'Dwarka',
    code: 'DWK',
    pincodes: [],
    areas: [],
    distanceBand: { minKm: 0, maxKm: 20 },
    pricingModel: 'SITE_TO_ZONE',
    status: 'active',
    ...baseAudit,
  },
  {
    id: 'z_ash',
    clientId: 'cli_air',
    name: 'Ashram',
    code: 'ASH',
    pincodes: [],
    areas: [],
    distanceBand: { minKm: 10, maxKm: 35 },
    pricingModel: 'SITE_TO_ZONE',
    status: 'active',
    ...baseAudit,
  },
];

const shifts: ShiftRecord[] = [
  {
    id: 'sh_day',
    clientId: 'cli_air',
    name: '09:00 Login',
    loginTime: '09:00',
    logoutTime: '18:00',
    tripType: 'BOTH',
    nightFlag: false,
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    bufferMinutes: 15,
    status: 'active',
    ...baseAudit,
  },
  {
    id: 'sh_night',
    clientId: 'cli_air',
    name: '22:00 Login',
    loginTime: '22:00',
    logoutTime: '07:00',
    tripType: 'BOTH',
    nightFlag: true,
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    bufferMinutes: 15,
    status: 'active',
    ...baseAudit,
  },
];

const vehicleTypes: VehicleTypeRecord[] = [
  {
    id: 'vt_sedan',
    code: 'SEDAN',
    name: 'Sedan',
    totalSeats: 4,
    usableSeats: 3,
    fuelType: 'CNG',
    ac: true,
    status: 'active',
    ...baseAudit,
  },
  {
    id: 'vt_suv',
    code: 'SUV',
    name: 'SUV',
    totalSeats: 7,
    usableSeats: 6,
    fuelType: 'DIESEL',
    ac: true,
    status: 'active',
    ...baseAudit,
  },
];

const rateCards: RateCardRecord[] = [
  {
    id: 'rc_cli_dist',
    seriesId: 's_cli',
    name: 'Client Distance Card',
    type: 'CLIENT',
    partyId: 'cli_air',
    parentVendorId: null,
    clientIds: ['cli_air'],
    version: 1,
    effectiveFrom: '2026-01-01',
    effectiveTo: '',
    status: 'Active',
    pricingMode: 'DISTANCE_SLAB',
    extraPerKm: 20,
    distanceSlabs: [
      // Generic (All Zones) fallback brackets
      { id: 'dg1', zoneId: '', label: '0–10 km (All)', minKm: 0, maxKm: 10, rate: 500, vehicleTypeId: '' },
      { id: 'dg2', zoneId: '', label: '10–25 km (All)', minKm: 10, maxKm: 25, rate: 800, vehicleTypeId: '' },
      // Zone-specific brackets for Dwarka
      { id: 'dd1', zoneId: 'z_dwk', label: 'DWK 0–15 km (Any)', minKm: 0, maxKm: 15, rate: 620, vehicleTypeId: '' },
      { id: 'dd2', zoneId: 'z_dwk', label: 'DWK 0–15 km (Sedan)', minKm: 0, maxKm: 15, rate: 680, vehicleTypeId: 'vt_sedan' },
      { id: 'dd3', zoneId: 'z_dwk', label: 'DWK 15–25 km (Sedan)', minKm: 15, maxKm: 25, rate: 950, vehicleTypeId: 'vt_sedan' },
    ],
    clubbingRule: { mode: 'HIGHEST_ZONE_ONCE' },
    slabs: [
      {
        id: 'sc_dwk',
        zoneId: 'z_dwk',
        vehicleTypeId: 'vt_sedan',
        tripType: 'BOTH',
        shiftType: 'ALL',
        rate: 700,
        escort: 250,
        night: 150,
        waitingFreeMin: 15,
        waiting: 50,
        tollMode: 'INCLUDED',
        toll: 0,
      },
      {
        id: 'sc_ash',
        zoneId: 'z_ash',
        vehicleTypeId: 'vt_sedan',
        tripType: 'BOTH',
        shiftType: 'ALL',
        rate: 900,
        escort: 300,
        night: 200,
        waitingFreeMin: 15,
        waiting: 50,
        tollMode: 'INCLUDED',
        toll: 0,
      },
    ],
    penalties: [],
    ...baseAudit,
  },
  {
    id: 'rc_vnd_zone',
    seriesId: 's_vnd',
    name: 'Vendor Zone Card',
    type: 'VENDOR',
    partyId: 'vnd_hawk',
    parentVendorId: null,
    clientIds: ['cli_air'],
    version: 1,
    effectiveFrom: '2026-01-01',
    effectiveTo: '',
    status: 'Active',
    pricingMode: 'ZONE_FIXED',
    clubbingRule: { mode: 'HIGHEST_ZONE_ONCE' },
    slabs: [
      {
        id: 'sv_dwk',
        zoneId: 'z_dwk',
        vehicleTypeId: 'vt_sedan',
        tripType: 'BOTH',
        shiftType: 'ALL',
        rate: 550,
        escort: 200,
        night: 100,
        waitingFreeMin: 15,
        waiting: 40,
        tollMode: 'INCLUDED',
        toll: 0,
      },
      {
        id: 'sv_ash',
        zoneId: 'z_ash',
        vehicleTypeId: 'vt_sedan',
        tripType: 'BOTH',
        shiftType: 'ALL',
        rate: 620,
        escort: 200,
        night: 120,
        waitingFreeMin: 15,
        waiting: 40,
        tollMode: 'INCLUDED',
        toll: 0,
      },
    ],
    penalties: [],
    ...baseAudit,
  },
  {
    id: 'rc_sub_zone',
    seriesId: 's_sub',
    name: 'SubVendor Zone Card',
    type: 'SUB_VENDOR',
    partyId: 'sub_travelx',
    parentVendorId: 'vnd_hawk',
    clientIds: ['cli_air'],
    version: 1,
    effectiveFrom: '2026-01-01',
    effectiveTo: '',
    status: 'Active',
    pricingMode: 'ZONE_FIXED',
    clubbingRule: { mode: 'HIGHEST_ZONE_ONCE' },
    slabs: [
      {
        id: 'ssv_dwk',
        zoneId: 'z_dwk',
        vehicleTypeId: 'vt_sedan',
        tripType: 'BOTH',
        shiftType: 'ALL',
        rate: 480,
        escort: 180,
        night: 80,
        waitingFreeMin: 15,
        waiting: 30,
        tollMode: 'INCLUDED',
        toll: 0,
      },
    ],
    penalties: [],
    ...baseAudit,
  },
];

describe('Zone-aware Distance-Slab Brackets', () => {
  it('prefers zone-specific and exact vehicle-type distance slab over generic All Zones slab', () => {
    const res = getRate(
      { type: 'CLIENT', partyId: 'cli_air' },
      'z_dwk',
      'vt_sedan',
      'PICKUP',
      'DAY',
      '2026-12-30',
      { rateCards, distanceKm: 12 }
    );
    assert.equal(res.found, true);
    assert.equal(res.baseRate, 680);
  });

  it('uses zone-specific Any-Vehicle slab when zone matches but vehicle has no exact override', () => {
    const res = getRate(
      { type: 'CLIENT', partyId: 'cli_air' },
      'z_dwk',
      'vt_suv',
      'PICKUP',
      'DAY',
      '2026-12-30',
      { rateCards, distanceKm: 12 }
    );
    assert.equal(res.found, true);
    assert.equal(res.baseRate, 620);
  });

  it('falls back to generic All Zones slab when zone has no specific distance brackets', () => {
    const res = getRate(
      { type: 'CLIENT', partyId: 'cli_air' },
      'z_ash',
      'vt_sedan',
      'DROP',
      'DAY',
      '2026-12-30',
      { rateCards, distanceKm: 20 }
    );
    assert.equal(res.found, true);
    assert.equal(res.baseRate, 800);
  });

  it('applies extraPerKm beyond maxKm of the matched zone-specific bracket', () => {
    const res = getRate(
      { type: 'CLIENT', partyId: 'cli_air' },
      'z_dwk',
      'vt_sedan',
      'PICKUP',
      'DAY',
      '2026-12-30',
      { rateCards, distanceKm: 30 }
    );
    assert.equal(res.found, true);
    // Dwarka Sedan 15-25 km is 950 + 5 km * 20 = 1050
    assert.equal(res.baseRate, 1050);
  });
});

describe('Daily Roster Billing Sheet Engine', () => {
  it('computes daily Client, Vendor, and Sub-Vendor billing using detour KM, guard/night charges, and missing-rate tracking', () => {
    const rosters: RosterRecord[] = [
      {
        id: 'ros_1',
        clientId: 'cli_air',
        siteId: 'site_1',
        shiftId: 'sh_night',
        date: '2026-12-30',
        direction: 'PICKUP',
        status: 'Published',
        employeeSource: 'MASTER',
        manualEmployeeIds: [],
        removedEmployeeIds: [],
        excludedEmployees: [],
        uploadedRosterRows: [],
        assignedVendorIds: ['vnd_hawk'],
        clubHistory: [],
        routes: [
          {
            id: 'rt_dwk',
            code: 'B2200-01',
            zoneIds: ['z_dwk'],
            primaryZoneId: 'z_dwk',
            vehicleTypeId: 'vt_sedan',
            vehicleTypeName: 'Sedan',
            usableSeats: 3,
            stops: [
              {
                sequence: 1,
                employeeDocId: 'e1',
                employeeId: 'E1',
                employeeName: 'Emp One',
                gender: 'Female',
                phone: '9000000001',
                address: 'Dwarka Sec 12',
                zoneId: 'z_dwk',
                zoneName: 'Dwarka',
                lat: 28.59,
                lng: 77.04,
                plannedTime: '21:15',
                distanceFromPrevKm: 0,
                travelMinFromPrev: 0,
                detourKm: 0,
                detourMin: 0,
                directKmToSite: 10,
                directMinToSite: 20,
                detourOriginKm: 18, // Academy detour KM used for billing!
                escortRequired: true,
                specialNeeds: false,
              },
            ],
            totalKm: 10, // Route KM must be overridden by detourOriginKm (18)
            totalDurationMin: 25,
            seatsUsed: 1,
            escortNeeded: true,
            nightShift: true,
            safetyWarnings: [],
            locked: false,
            vendorId: 'vnd_hawk',
            subVendorId: 'sub_travelx',
            vehicleId: 'veh_1',
            vehicleRegNo: 'HR38AL9090',
            driverId: 'drv_1',
            driverName: 'Bobby',
            driverPhone: '9876543210',
            allocationStatus: 'Allocated',
            isClubbed: false,
            clubGroupId: null,
            originalZoneIds: ['z_dwk'],
            shiftId: 'sh_night',
            shiftTime: '22:00',
          },
          {
            id: 'rt_ash',
            code: 'B0900-01',
            zoneIds: ['z_ash'],
            primaryZoneId: 'z_ash',
            vehicleTypeId: 'vt_sedan',
            vehicleTypeName: 'Sedan',
            usableSeats: 3,
            stops: [],
            totalKm: 20, // No detourOriginKm -> falls back to route totalKm (20)
            totalDurationMin: 40,
            seatsUsed: 2,
            escortNeeded: false,
            nightShift: false,
            safetyWarnings: [],
            locked: false,
            vendorId: 'vnd_hawk',
            subVendorId: 'sub_norate',
            vehicleId: 'veh_2',
            vehicleRegNo: 'DL01ZD9661',
            driverId: 'drv_2',
            driverName: 'Abhishek',
            driverPhone: '9876543211',
            allocationStatus: 'Allocated',
            isClubbed: false,
            clubGroupId: null,
            originalZoneIds: ['z_ash'],
            shiftId: 'sh_day',
            shiftTime: '09:00',
          },
        ],
        ...baseAudit,
      },
      {
        id: 'ros_deleted',
        clientId: 'cli_air',
        siteId: 'site_1',
        shiftId: 'sh_day',
        date: '2026-12-30',
        direction: 'DROP',
        status: 'Draft',
        employeeSource: 'MASTER',
        manualEmployeeIds: [],
        removedEmployeeIds: [],
        excludedEmployees: [],
        uploadedRosterRows: [],
        assignedVendorIds: [],
        clubHistory: [],
        routes: [],
        ...baseAudit,
        isDeleted: true,
      },
    ];

    const billing = computeDailyRosterBilling({
      rosters,
      rateCards,
      clients,
      vendors,
      zones,
      shifts,
      vehicleTypes,
    });

    assert.equal(billing.rosterCount, 1);
    assert.equal(billing.routeCount, 2);
    assert.equal(billing.totals.totalBillingKm, 38); // 18 detour + 20 route
    assert.equal(billing.totals.totalSeats, 3);

    const dwkLine = billing.lines.find((l) => l.routeId === 'rt_dwk');
    assert.ok(dwkLine);
    assert.equal(dwkLine.kmSource, 'ACADEMY_DETOUR');
    assert.equal(dwkLine.billingKm, 18);
    // Client: Dwarka Sedan 15-25km (950) + guard (250) + night (150) = 1350
    assert.equal(dwkLine.client.baseRate, 950);
    assert.equal(dwkLine.client.guardCharge, 250);
    assert.equal(dwkLine.client.nightCharge, 150);
    assert.equal(dwkLine.client.total, 1350);
    // Vendor: Dwarka Sedan (550) + guard (200) + night (100) = 850
    assert.equal(dwkLine.vendor.total, 850);
    // SubVendor: Dwarka Sedan (480) + guard (180) + night (80) = 740
    assert.equal(dwkLine.subVendor.total, 740);
    assert.equal(dwkLine.marginVsVendor, 500);
    assert.equal(dwkLine.vendorSpreadVsSubVendor, 110);

    const ashLine = billing.lines.find((l) => l.routeId === 'rt_ash');
    assert.ok(ashLine);
    assert.equal(ashLine.kmSource, 'ROUTE_KM');
    assert.equal(ashLine.billingKm, 20);
    // Client: Generic 10-25km slab = 800, no guard, day shift
    assert.equal(ashLine.client.total, 800);
    // Vendor: Ashram Sedan = 620
    assert.equal(ashLine.vendor.total, 620);
    // SubVendor: missing rate card
    assert.equal(ashLine.subVendor.found, false);
    assert.equal(ashLine.subVendor.total, 0);

    // Grand totals & margin
    assert.equal(billing.totals.clientTotal, 2150);
    assert.equal(billing.totals.vendorTotal, 1470);
    assert.equal(billing.totals.subVendorTotal, 740);
    assert.equal(billing.totals.grossMargin, 680);
    assert.equal(billing.totals.clientMissingRates, 0);
    assert.equal(billing.totals.vendorMissingRates, 0);
    assert.equal(billing.totals.subVendorMissingRates, 1);

    // Party summaries
    assert.equal(billing.clientSummaries.length, 1);
    assert.equal(billing.vendorSummaries.length, 1);
    assert.equal(billing.subVendorSummaries.length, 2);
    assert.equal(billing.subVendorSummaries[0].partyName, 'Travel X');
    assert.equal(billing.subVendorSummaries[0].grandTotal, 740);
    assert.equal(billing.subVendorSummaries[1].missingRateRoutes, 1);
  });
});

describe('Attach Cab Rate Card & Daily Billing', () => {
  const attachedVeh: VehicleRecord = {
    id: 'veh_att_1',
    regNo: 'HR55AT1234',
    ownerVendorId: 'vnd_hawk',
    parentVendorId: null,
    vehicleTypeId: 'vt_sedan',
    ownershipType: 'ATTACHED',
    attachedOwnerName: 'Ramesh Sharma',
    attachedOwnerPhone: '9811112222',
    model: 'Dzire',
    fuelType: 'CNG',
    year: 2024,
    seatingCapacity: 4,
    status: 'Active',
    assignedClientIds: ['cli_air'],
    assignedZoneIds: ['z_dwk'],
    defaultDriverId: null,
    currentDutyDriverId: null,
    currentDutyDate: null,
    currentDutyCheckInAt: null,
    complianceStatus: 'Compliant',
    allocatable: true,
    ...baseAudit,
  };

  const ownVeh: VehicleRecord = {
    ...attachedVeh,
    id: 'veh_own_1',
    regNo: 'DL01OW9999',
    ownershipType: 'OWN',
    attachedOwnerName: '',
    attachedOwnerPhone: '',
  };

  const attachCabCard: RateCardRecord = {
    id: 'rc_att_1',
    seriesId: 's_att',
    name: 'HR55AT1234 Attach Card',
    type: 'ATTACH_CAB',
    partyId: 'veh_att_1',
    parentVendorId: 'vnd_hawk',
    clientIds: ['cli_air'],
    version: 1,
    effectiveFrom: '2026-01-01',
    effectiveTo: '',
    status: 'Active',
    pricingMode: 'DISTANCE_SLAB',
    extraPerKm: 15,
    distanceSlabs: [
      { id: 'da1', zoneId: 'z_dwk', label: 'DWK 0–20 km', minKm: 0, maxKm: 20, rate: 500, vehicleTypeId: 'vt_sedan' },
    ],
    clubbingRule: { mode: 'HIGHEST_ZONE_ONCE' },
    slabs: [
      {
        id: 'sa_dwk',
        zoneId: 'z_dwk',
        vehicleTypeId: 'vt_sedan',
        tripType: 'BOTH',
        shiftType: 'ALL',
        rate: 450,
        escort: 160,
        night: 90,
        waitingFreeMin: 15,
        waiting: 30,
        tollMode: 'INCLUDED',
        toll: 0,
      },
    ],
    penalties: [],
    ...baseAudit,
  };

  const cardsWithAttach = [...rateCards, attachCabCard];

  it('resolves attach cab rate slab and guard charge independently', () => {
    const res = getRate(
      { type: 'ATTACH_CAB', partyId: 'veh_att_1' },
      'z_dwk',
      'vt_sedan',
      'PICKUP',
      'NIGHT',
      '2026-12-30',
      { rateCards: cardsWithAttach, distanceKm: 18, escortRequired: true }
    );
    assert.equal(res.found, true);
    assert.equal(res.pricingMode, 'DISTANCE_SLAB');
    assert.equal(res.baseRate, 500);
    assert.equal(res.escortCharge, 160);
    assert.equal(res.nightCharge, 90);

    const guardAmounts = computeTripGuardAmounts({
      tripDate: '2026-12-30',
      clientId: 'cli_air',
      siteId: 'site_1',
      zoneId: 'z_dwk',
      vehicleTypeId: 'vt_sedan',
      tripType: 'PICKUP',
      shift: 'NIGHT',
      nightShift: true,
      vendorId: 'vnd_hawk',
      subVendorId: null,
      vehicleId: 'veh_att_1',
      escortNeeded: true,
      rateCards: cardsWithAttach,
      assumeBoardedForEstimate: true,
    });
    assert.equal(guardAmounts.attachCabGuardAmount, 160);
  });

  it('includes only attached cabs in daily Attach Cab billing totals and summaries', () => {
    const rosters: RosterRecord[] = [
      {
        id: 'ros_att',
        clientId: 'cli_air',
        siteId: 'site_1',
        shiftId: 'sh_night',
        date: '2026-12-30',
        direction: 'PICKUP',
        status: 'Published',
        employeeSource: 'MASTER',
        manualEmployeeIds: [],
        removedEmployeeIds: [],
        excludedEmployees: [],
        uploadedRosterRows: [],
        assignedVendorIds: ['vnd_hawk'],
        clubHistory: [],
        routes: [
          {
            id: 'rt_att',
            code: 'B2200-01',
            zoneIds: ['z_dwk'],
            primaryZoneId: 'z_dwk',
            vehicleTypeId: 'vt_sedan',
            vehicleTypeName: 'Sedan',
            usableSeats: 3,
            stops: [],
            totalKm: 18,
            totalDurationMin: 35,
            seatsUsed: 2,
            escortNeeded: true,
            nightShift: true,
            safetyWarnings: [],
            locked: false,
            vendorId: 'vnd_hawk',
            subVendorId: null,
            vehicleId: 'veh_att_1',
            vehicleRegNo: 'HR55AT1234',
            driverId: 'drv_1',
            driverName: 'Suresh',
            driverPhone: '9800000001',
            allocationStatus: 'Allocated',
            isClubbed: false,
            clubGroupId: null,
            originalZoneIds: ['z_dwk'],
            shiftId: 'sh_night',
            shiftTime: '22:00',
          },
          {
            id: 'rt_own',
            code: 'B0900-01',
            zoneIds: ['z_ash'],
            primaryZoneId: 'z_ash',
            vehicleTypeId: 'vt_sedan',
            vehicleTypeName: 'Sedan',
            usableSeats: 3,
            stops: [],
            totalKm: 20,
            totalDurationMin: 40,
            seatsUsed: 1,
            escortNeeded: false,
            nightShift: false,
            safetyWarnings: [],
            locked: false,
            vendorId: 'vnd_hawk',
            subVendorId: null,
            vehicleId: 'veh_own_1',
            vehicleRegNo: 'DL01OW9999',
            driverId: 'drv_2',
            driverName: 'Amit',
            driverPhone: '9800000002',
            allocationStatus: 'Allocated',
            isClubbed: false,
            clubGroupId: null,
            originalZoneIds: ['z_ash'],
            shiftId: 'sh_day',
            shiftTime: '09:00',
          },
        ],
        ...baseAudit,
      },
    ];

    const billing = computeDailyRosterBilling({
      rosters,
      rateCards: cardsWithAttach,
      clients,
      vendors,
      vehicles: [attachedVeh, ownVeh],
      zones,
      shifts,
      vehicleTypes,
    });

    const attLine = billing.lines.find((l) => l.routeId === 'rt_att');
    const ownLine = billing.lines.find((l) => l.routeId === 'rt_own');
    assert.ok(attLine && ownLine);
    assert.equal(attLine.isAttachedCab, true);
    assert.equal(attLine.attachCabOwnerName, 'Ramesh Sharma');
    assert.equal(attLine.attachCab.found, true);
    assert.equal(attLine.attachCab.baseRate, 500);
    assert.equal(attLine.attachCab.guardCharge, 160);
    assert.equal(attLine.attachCab.nightCharge, 90);
    assert.equal(attLine.attachCab.total, 750);

    assert.equal(ownLine.isAttachedCab, false);
    assert.equal(ownLine.attachCab.found, false);
    assert.equal(ownLine.attachCab.total, 0);

    assert.equal(billing.totals.attachCabTotal, 750);
    assert.equal(billing.totals.attachCabMissingRates, 0);
    assert.equal(billing.attachCabSummaries.length, 1);
    assert.equal(billing.attachCabSummaries[0].partyType, 'ATTACH_CAB');
    assert.equal(billing.attachCabSummaries[0].partyName, 'HR55AT1234 — Ramesh Sharma');
    assert.equal(billing.attachCabSummaries[0].grandTotal, 750);
  });

  it('applies fixed guardCharge on distance-slab brackets and falls back to zone slab guard when unset', () => {
    const slabWithGuardCard: RateCardRecord = {
      ...attachCabCard,
      id: 'rc_cli_dist_guard',
      type: 'CLIENT',
      partyId: 'cli_air',
      parentVendorId: null,
      distanceSlabs: [
        { id: 'dg_f1', zoneId: 'z_dwk', label: 'DWK 0–15 km', minKm: 0, maxKm: 15, rate: 600, guardCharge: 320, vehicleTypeId: 'vt_sedan' },
        { id: 'dg_f2', zoneId: 'z_dwk', label: 'DWK 15–30 km', minKm: 15, maxKm: 30, rate: 900, vehicleTypeId: 'vt_sedan' },
      ],
    };

    const withFixed = getRate(
      { type: 'CLIENT', partyId: 'cli_air' },
      'z_dwk',
      'vt_sedan',
      'PICKUP',
      'DAY',
      '2026-12-30',
      { rateCards: [slabWithGuardCard], distanceKm: 12, escortRequired: true }
    );
    assert.equal(withFixed.guardCharge, 320);

    const guardAmountsFixed = computeTripGuardAmounts({
      tripDate: '2026-12-30',
      clientId: 'cli_air',
      zoneId: 'z_dwk',
      vehicleTypeId: 'vt_sedan',
      tripType: 'PICKUP',
      shift: 'DAY',
      distanceKm: 12,
      escortNeeded: true,
      rateCards: [slabWithGuardCard],
      assumeBoardedForEstimate: true,
    });
    assert.equal(guardAmountsFixed.clientGuardAmount, 320);

    const fallbackZone = getRate(
      { type: 'CLIENT', partyId: 'cli_air' },
      'z_dwk',
      'vt_sedan',
      'PICKUP',
      'DAY',
      '2026-12-30',
      { rateCards: [slabWithGuardCard], distanceKm: 20, escortRequired: true }
    );
    assert.equal(fallbackZone.guardCharge, 160);
  });

  it('resolves Vendor and Sub-vendor ATTACH_CAB cards with Sub-vendor taking precedence', () => {
    const vndAttachCard: RateCardRecord = {
      ...attachCabCard,
      id: 'rc_att_vnd',
      name: 'Hawkvision Attach Card',
      partyId: 'vnd_hawk',
      parentVendorId: 'vnd_hawk',
      distanceSlabs: [
        { id: 'dav1', zoneId: 'z_dwk', label: 'DWK 0–25 km', minKm: 0, maxKm: 25, rate: 520, guardCharge: 175, vehicleTypeId: 'vt_sedan' },
      ],
    };
    const subAttachCard: RateCardRecord = {
      ...attachCabCard,
      id: 'rc_att_sub',
      name: 'Travel X Attach Card',
      partyId: 'sub_travelx',
      parentVendorId: 'vnd_hawk',
      distanceSlabs: [
        { id: 'das1', zoneId: 'z_dwk', label: 'DWK 0–25 km', minKm: 0, maxKm: 25, rate: 460, guardCharge: 140, vehicleTypeId: 'vt_sedan' },
      ],
    };

    const billing = computeDailyRosterBilling({
      rosters: [
        {
          id: 'ros_vs',
          clientId: 'cli_air',
          siteId: 'site_1',
          shiftId: 'sh_day',
          date: '2026-12-30',
          direction: 'PICKUP',
          status: 'Published',
          employeeSource: 'MASTER',
          manualEmployeeIds: [],
          removedEmployeeIds: [],
          excludedEmployees: [],
          uploadedRosterRows: [],
          assignedVendorIds: ['vnd_hawk'],
          clubHistory: [],
          routes: [
            {
              id: 'rt_sub_att',
              code: 'B0900-01',
              zoneIds: ['z_dwk'],
              primaryZoneId: 'z_dwk',
              vehicleTypeId: 'vt_sedan',
              vehicleTypeName: 'Sedan',
              usableSeats: 3,
              stops: [],
              totalKm: 15,
              totalDurationMin: 30,
              seatsUsed: 1,
              escortNeeded: true,
              nightShift: false,
              safetyWarnings: [],
              locked: false,
              vendorId: 'vnd_hawk',
              subVendorId: 'sub_travelx',
              vehicleId: 'veh_att_1',
              vehicleRegNo: 'HR55AT1234',
              driverId: 'drv_1',
              driverName: 'Suresh',
              driverPhone: '9800000001',
              allocationStatus: 'Allocated',
              isClubbed: false,
              clubGroupId: null,
              originalZoneIds: ['z_dwk'],
              shiftId: 'sh_day',
              shiftTime: '09:00',
            },
            {
              id: 'rt_vnd_att',
              code: 'B0900-02',
              zoneIds: ['z_dwk'],
              primaryZoneId: 'z_dwk',
              vehicleTypeId: 'vt_sedan',
              vehicleTypeName: 'Sedan',
              usableSeats: 3,
              stops: [],
              totalKm: 15,
              totalDurationMin: 30,
              seatsUsed: 1,
              escortNeeded: true,
              nightShift: false,
              safetyWarnings: [],
              locked: false,
              vendorId: 'vnd_hawk',
              subVendorId: null,
              vehicleId: 'veh_att_1',
              vehicleRegNo: 'HR55AT1234',
              driverId: 'drv_1',
              driverName: 'Suresh',
              driverPhone: '9800000001',
              allocationStatus: 'Allocated',
              isClubbed: false,
              clubGroupId: null,
              originalZoneIds: ['z_dwk'],
              shiftId: 'sh_day',
              shiftTime: '09:00',
            },
          ],
          ...baseAudit,
        },
      ],
      rateCards: [...rateCards, vndAttachCard, subAttachCard],
      clients,
      vendors,
      vehicles: [attachedVeh],
      zones,
      shifts,
      vehicleTypes,
    });

    const subLine = billing.lines.find((l) => l.routeId === 'rt_sub_att');
    const vndLine = billing.lines.find((l) => l.routeId === 'rt_vnd_att');
    assert.ok(subLine && vndLine);
    assert.equal(subLine.attachCab.rateCardId, 'rc_att_sub');
    assert.equal(subLine.attachCab.baseRate, 460);
    assert.equal(subLine.attachCab.guardCharge, 140);
    assert.equal(subLine.attachCab.total, 600);

    assert.equal(vndLine.attachCab.rateCardId, 'rc_att_vnd');
    assert.equal(vndLine.attachCab.baseRate, 520);
    assert.equal(vndLine.attachCab.guardCharge, 175);
    assert.equal(vndLine.attachCab.total, 695);
  });
});
