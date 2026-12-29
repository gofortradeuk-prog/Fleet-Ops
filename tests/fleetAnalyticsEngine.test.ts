import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeFleetAnalytics } from '../src/lib/fleetAnalyticsEngine';
import type { ReportsSourceBundle } from '../src/lib/phase11AnalyticsEngine';
import type { UserRecord, VendorRecord } from '../src/types/auth';
import type { DriverRecord, VehicleRecord } from '../src/types/fleet';
import type { VehicleTypeRecord, ZoneRecord } from '../src/types/masters';
import type { RosterRecord, TripRecord } from '../src/types/roster';
import type { VendorDocumentRecord } from '../src/types/vendor';

const baseAudit = {
  isActive: true,
  isDeleted: false,
  createdBy: 'test',
  updatedBy: 'test',
  createdAt: null,
  updatedAt: null,
};

const user: UserRecord = {
  uid: 'u1',
  name: 'Admin',
  email: 'admin@test.com',
  phone: '9999999990',
  role: 'SUPER_ADMIN',
  orgType: 'platform',
  orgId: 'platform',
  orgName: 'FleetOps',
  parentVendorId: null,
  status: 'active',
  permissions: {} as UserRecord['permissions'],
  ...baseAudit,
};

const vendors: VendorRecord[] = [
  {
    id: 'v1',
    legalName: 'Hawkvision',
    tradeName: 'Hawkvision',
    code: 'HAWK',
    parentVendorId: null,
    level: 'vendor',
    contactPerson: 'Owner',
    phone: '9999999999',
    email: 'v1@test.com',
    status: 'Active',
    ...baseAudit,
  },
];

const vehicleTypes: VehicleTypeRecord[] = [
  {
    id: 'vt_sedan',
    name: 'Sedan',
    code: 'SEDAN',
    totalSeats: 4,
    usableSeats: 3,
    fuelType: 'CNG',
    ac: true,
    status: 'active',
    ...baseAudit,
  },
];

const zones: ZoneRecord[] = [
  {
    id: 'z_ash',
    clientId: 'c1',
    name: 'Ashram',
    code: 'ASH',
    pincodes: [],
    areas: [],
    distanceBand: { minKm: 0, maxKm: 25 },
    pricingModel: 'SITE_TO_ZONE',
    status: 'active',
    ...baseAudit,
  },
];

const vehicles: VehicleRecord[] = [
  {
    id: 'veh1',
    regNo: 'HR38AL9090',
    vehicleTypeId: 'vt_sedan',
    fuelType: 'CNG',
    seatingCapacity: 4,
    ownerVendorId: 'v1',
    parentVendorId: null,
    status: 'Active',
    assignedClientIds: ['c1'],
    assignedZoneIds: ['z_ash'],
    defaultDriverId: 'drv1',
    currentDutyDriverId: null,
    currentDutyDate: null,
    currentDutyCheckInAt: null,
    complianceStatus: 'Compliant',
    allocatable: true,
    ...baseAudit,
  },
  {
    id: 'veh2',
    regNo: 'DL01ZD9661',
    vehicleTypeId: 'vt_sedan',
    fuelType: 'CNG',
    seatingCapacity: 4,
    ownerVendorId: 'v1',
    parentVendorId: null,
    status: 'Active',
    assignedClientIds: ['c1'],
    assignedZoneIds: ['z_ash'],
    defaultDriverId: 'drv2',
    currentDutyDriverId: null,
    currentDutyDate: null,
    currentDutyCheckInAt: null,
    complianceStatus: 'Compliant',
    allocatable: true,
    ...baseAudit,
  },
  {
    id: 'veh3_inactive',
    regNo: 'DL01XX0000',
    vehicleTypeId: 'vt_sedan',
    fuelType: 'CNG',
    seatingCapacity: 4,
    ownerVendorId: 'v1',
    parentVendorId: null,
    status: 'Inactive',
    assignedClientIds: ['c1'],
    assignedZoneIds: ['z_ash'],
    defaultDriverId: null,
    currentDutyDriverId: null,
    currentDutyDate: null,
    currentDutyCheckInAt: null,
    complianceStatus: 'Non-Compliant',
    allocatable: false,
    ...baseAudit,
  },
];

const drivers: DriverRecord[] = [
  {
    id: 'drv1',
    name: 'Bobby',
    phone: '9876543210',
    licenceNo: 'DL123456',
    licenceExpiry: '2026-12-20', // Expired relative to 2026-12-29 (covered by doc below -> must NOT double count)
    policeVerificationStatus: 'Verified',
    backgroundCheckStatus: 'Verified',
    ownerVendorId: 'v1',
    parentVendorId: null,
    status: 'Active',
    defaultVehicleId: 'veh1',
    currentDutyVehicleId: null,
    currentDutyDate: null,
    complianceStatus: 'Compliant',
    allocatable: true,
    ...baseAudit,
  },
  {
    id: 'drv2',
    name: 'Abhishek',
    phone: '9876543211',
    licenceNo: 'DL654321',
    licenceExpiry: '2027-01-03', // 5 days from 2026-12-29 -> 0-7d bucket fallback
    policeVerificationStatus: 'Verified',
    backgroundCheckStatus: 'Verified',
    ownerVendorId: 'v1',
    parentVendorId: null,
    status: 'Active',
    defaultVehicleId: 'veh2',
    currentDutyVehicleId: null,
    currentDutyDate: null,
    complianceStatus: 'Compliant',
    allocatable: true,
    ...baseAudit,
  },
];

const documents: VendorDocumentRecord[] = [
  {
    id: 'doc_dl_drv1',
    entityType: 'driver',
    entityId: 'drv1',
    entityLabel: 'Bobby',
    ownerVendorId: 'v1',
    parentVendorId: null,
    docType: 'Driving Licence',
    docNumber: 'DL123456',
    expiryDate: '2026-12-20',
    fileUrl: 'https://example.com/dl.pdf',
    status: 'Expired',
    version: 1,
    ...baseAudit,
  },
  {
    id: 'doc_ins_veh1',
    entityType: 'vehicle',
    entityId: 'veh1',
    entityLabel: 'HR38AL9090',
    ownerVendorId: 'v1',
    parentVendorId: null,
    docType: 'Insurance',
    docNumber: 'INS-1',
    expiryDate: '2027-01-18', // 20 days -> 8-30d
    fileUrl: 'https://example.com/ins.pdf',
    status: 'Approved',
    version: 1,
    ...baseAudit,
  },
  {
    id: 'doc_puc_veh2',
    entityType: 'vehicle',
    entityId: 'veh2',
    entityLabel: 'DL01ZD9661',
    ownerVendorId: 'v1',
    parentVendorId: null,
    docType: 'PUC',
    docNumber: 'PUC-2',
    expiryDate: '2027-06-01', // Valid
    fileUrl: 'https://example.com/puc.pdf',
    status: 'Approved',
    version: 1,
    ...baseAudit,
  },
];

const trips: TripRecord[] = [
  {
    id: 't1',
    rosterId: 'r1',
    routeId: 'rt1',
    routeCode: 'B0900-01',
    clientId: 'c1',
    siteId: 's1',
    shiftId: 'sh1',
    shiftTime: '09:00',
    date: '2026-12-27',
    direction: 'PICKUP',
    vehicleTypeId: 'vt_sedan',
    vendorId: 'v1',
    subVendorId: null,
    vehicleId: 'veh1',
    vehicleRegNo: 'HR38AL9090',
    driverId: 'drv1',
    driverName: 'Bobby',
    driverPhone: '9876543210',
    stops: [
      {
        sequence: 1,
        employeeDocId: 'e1',
        employeeId: 'E1',
        employeeName: 'Emp 1',
        gender: 'Male',
        phone: '9000000001',
        address: 'Ashram',
        zoneId: 'z_ash',
        zoneName: 'Ashram',
        lat: 28.57,
        lng: 77.25,
        plannedTime: '08:30',
        distanceFromPrevKm: 0,
        travelMinFromPrev: 0,
        detourKm: 0,
        detourMin: 0,
        directKmToSite: 20,
        directMinToSite: 40,
        detourOriginKm: 28.5,
        escortRequired: false,
        specialNeeds: false,
      },
    ],
    employeeIds: ['e1'],
    totalKm: 30,
    seatsUsed: 2,
    status: 'Completed',
    onTime: true,
    ...baseAudit,
  },
  {
    id: 't2',
    rosterId: 'r2',
    routeId: 'rt2',
    routeCode: 'B1800-01',
    clientId: 'c1',
    siteId: 's1',
    shiftId: 'sh2',
    shiftTime: '18:00',
    date: '2026-12-28',
    direction: 'DROP',
    vehicleTypeId: 'vt_sedan',
    vendorId: 'v1',
    subVendorId: null,
    vehicleId: 'veh1',
    vehicleRegNo: 'HR38AL9090',
    driverId: 'drv1',
    driverName: 'Bobby',
    driverPhone: '9876543210',
    stops: [],
    employeeIds: ['e1'],
    totalKm: 22,
    seatsUsed: 1,
    status: 'No-show',
    noShow: true,
    ...baseAudit,
  },
  {
    id: 't3_cancelled',
    rosterId: 'r2',
    routeId: 'rt3',
    routeCode: 'B1800-02',
    clientId: 'c1',
    siteId: 's1',
    shiftId: 'sh2',
    shiftTime: '18:00',
    date: '2026-12-29',
    direction: 'DROP',
    vehicleTypeId: 'vt_sedan',
    vendorId: 'v1',
    subVendorId: null,
    vehicleId: 'veh2', // Cancelled trip must NOT count veh2 as utilized
    vehicleRegNo: 'DL01ZD9661',
    driverId: 'drv2',
    driverName: 'Abhishek',
    driverPhone: '9876543211',
    stops: [],
    employeeIds: ['e2'],
    totalKm: 15,
    seatsUsed: 1,
    status: 'Cancelled',
    cancelled: true,
    ...baseAudit,
  },
  {
    id: 't4_unassigned',
    rosterId: 'r2',
    routeId: 'rt4',
    routeCode: 'B1800-03',
    clientId: 'c1',
    siteId: 's1',
    shiftId: 'sh2',
    shiftTime: '18:00',
    date: '2026-12-29',
    direction: 'DROP',
    vehicleTypeId: 'vt_sedan',
    vendorId: 'v1',
    subVendorId: null,
    vehicleId: null,
    vehicleRegNo: null,
    driverId: null,
    driverName: null,
    driverPhone: null,
    stops: [],
    employeeIds: ['e3'],
    totalKm: 18,
    seatsUsed: 1,
    status: 'Planned',
    ...baseAudit,
  },
];

const rosters: RosterRecord[] = [
  {
    id: 'r1',
    clientId: 'c1',
    siteId: 's1',
    shiftId: 'sh1',
    date: '2026-12-27',
    direction: 'PICKUP',
    status: 'Published',
    employeeSource: 'MASTER',
    manualEmployeeIds: [],
    removedEmployeeIds: [],
    excludedEmployees: [],
    uploadedRosterRows: [],
    assignedVendorIds: ['v1'],
    clubHistory: [],
    routes: [
      {
        id: 'rt1',
        code: 'B0900-01',
        zoneIds: ['z_ash'],
        primaryZoneId: 'z_ash',
        vehicleTypeId: 'vt_sedan',
        vehicleTypeName: 'Sedan',
        usableSeats: 3,
        stops: [],
        totalKm: 30,
        totalDurationMin: 50,
        seatsUsed: 2,
        escortNeeded: true,
        nightShift: false,
        safetyWarnings: [],
        locked: false,
        vendorId: 'v1',
        subVendorId: null,
        vehicleId: 'veh1',
        vehicleRegNo: 'HR38AL9090',
        driverId: 'drv1',
        driverName: 'Bobby',
        driverPhone: '9876543210',
        allocationStatus: 'Allocated',
        isClubbed: true,
        clubGroupId: 'cg1',
        originalZoneIds: ['z_ash'],
        shiftTime: '09:00',
      },
      {
        id: 'rt2',
        code: 'B0900-02',
        zoneIds: ['z_ash'],
        primaryZoneId: 'z_ash',
        vehicleTypeId: 'vt_sedan',
        vehicleTypeName: 'Sedan',
        usableSeats: 3,
        stops: [],
        totalKm: 20,
        totalDurationMin: 35,
        seatsUsed: 1,
        escortNeeded: false,
        nightShift: false,
        safetyWarnings: [],
        locked: false,
        vendorId: 'v1',
        subVendorId: null,
        vehicleId: null,
        vehicleRegNo: null,
        driverId: null,
        driverName: null,
        driverPhone: null,
        allocationStatus: 'Unallocated',
        isClubbed: false,
        clubGroupId: null,
        originalZoneIds: ['z_ash'],
        shiftTime: '09:00',
      },
    ],
    ...baseAudit,
  },
];

function makeBundle(): ReportsSourceBundle {
  return {
    user,
    trips,
    rosters,
    clients: [],
    sites: [],
    zones,
    shifts: [],
    vehicleTypes,
    vendors,
    vehicles,
    drivers,
    documents,
    alerts: [],
    cabStatuses: [],
    freeCabEvents: [],
    dutyLogs: [],
    taxiDeployments: [],
    cabDeductions: [],
    messages: [],
    invoices: [],
    rateCards: [],
    configsMap: new Map(),
    phoneMasking: false,
  };
}

describe('Fleet Analytics Engine (add-on module)', () => {
  it('computes cab utilization, idle cab-days, and excludes cancelled trips from utilization credit', () => {
    const res = computeFleetAnalytics(
      makeBundle(),
      {
        fromDate: '2026-12-27',
        toDate: '2026-12-29',
        clientId: 'ALL',
        siteId: 'ALL',
        vendorId: 'ALL',
        vehicleTypeId: 'ALL',
        shiftId: 'ALL',
        direction: 'ALL',
        searchQuery: '',
      },
      '2026-12-29'
    );

    // Only 2 active vehicles evaluated (veh3_inactive excluded), 3 days => 6 total cab-days
    assert.equal(res.kpis.activeCabsEvaluated, 2);
    assert.equal(res.totalDays, 3);
    assert.equal(res.kpis.totalCabDays, 6);
    assert.equal(res.kpis.utilizedCabs, 1); // veh1 on 27th and 28th
    assert.equal(res.kpis.idleCabs, 1); // veh2 had only cancelled trip
    assert.equal(res.kpis.idleCabDays, 4); // veh1: 1 idle day, veh2: 3 idle days
    assert.equal(res.kpis.fleetUtilizationPct, 33.3);

    // Trip counts
    assert.equal(res.kpis.totalTrips, 4);
    assert.equal(res.kpis.completedTrips, 1);
    assert.equal(res.kpis.noShowTrips, 1);
    assert.equal(res.kpis.cancelledTrips, 1);
    assert.equal(res.kpis.unassignedTrips, 1);
    assert.equal(res.kpis.academyDetourKmTotal, 28.5);

    // Date-wise matrix check for veh1
    const veh1Row = res.dateWiseMatrix.find((r) => r.vehicleId === 'veh1');
    assert.ok(veh1Row);
    assert.equal(veh1Row.cells['2026-12-27']?.trips, 1);
    assert.equal(veh1Row.cells['2026-12-28']?.trips, 1);
    assert.equal(veh1Row.cells['2026-12-29']?.trips ?? 0, 0);

    // Idle cabs list must include veh2 only
    assert.deepEqual(res.idleCabs.map((c) => c.vehicleId), ['veh2']);

    // Roster graphs metrics
    assert.equal(res.kpis.totalRosters, 1);
    assert.equal(res.kpis.totalRoutes, 2);
    assert.equal(res.kpis.allocatedRoutes, 1);
    assert.equal(res.kpis.unallocatedRoutes, 1);
    assert.equal(res.kpis.clubbedRoutes, 1);
    assert.equal(res.kpis.guardRoutes, 1);
    assert.equal(res.kpis.rosterOccupancyPct, 50); // 3 seats used / 6 usable seats

    // Expiry buckets (drv1 DL not double-counted; drv2 DL fallback picked up as 0-7d)
    assert.equal(res.kpis.expiredDocs, 1);
    assert.equal(res.kpis.expiring7Docs, 1);
    assert.equal(res.kpis.expiring30Docs, 1);
    assert.equal(res.kpis.validDocs, 1);
    assert.equal(res.expiryDocs.length, 4);
  });
});
