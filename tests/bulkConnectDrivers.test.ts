import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  autoMapBulkHeaders,
  BULK_CONNECT_HEADERS,
  BULK_UPDATE_DRIVER_HEADERS,
  cleanAadhaarLast4,
  cleanBulkMobile,
  cleanBulkRegNo,
  cleanDriverName,
  cleanIsoDateYmd,
  cleanLicenceNo,
  planBulkConnectDrivers,
  planBulkUpdateDriverDetails,
} from '../src/lib/bulkConnectDrivers';
import type { ParsedExcelRow } from '../src/lib/excel';
import type { PermissionsMatrix, UserRecord, VendorRecord } from '../src/types/auth';
import type { DriverRecord, VehicleRecord } from '../src/types/fleet';

const EMPTY_PERMS = {} as PermissionsMatrix;

const adminUser: UserRecord = {
  uid: 'u_admin',
  name: 'Admin User',
  email: 'admin@example.com',
  phone: '9999999999',
  role: 'ADMIN',
  orgType: 'platform',
  orgId: 'platform',
  orgName: 'FleetOps',
  parentVendorId: null,
  permissions: EMPTY_PERMS,
  status: 'active',
  isActive: true,
  isDeleted: false,
  createdBy: 'u_admin',
  updatedBy: 'u_admin',
  createdAt: null,
  updatedAt: null,
};

const vendorAdminUser: UserRecord = {
  ...adminUser,
  uid: 'u_vnd_1',
  role: 'VENDOR_ADMIN',
  orgType: 'vendor',
  orgId: 'vnd_1',
  orgName: 'Vendor One',
};

const vendors: VendorRecord[] = [
  {
    id: 'vnd_1',
    legalName: 'Vendor One',
    code: 'VND1',
    level: 'vendor',
    parentVendorId: null,
    status: 'active',
    isActive: true,
    isDeleted: false,
    createdBy: 'u_admin',
    updatedBy: 'u_admin',
    createdAt: null,
    updatedAt: null,
  },
  {
    id: 'vnd_2',
    legalName: 'Vendor Two',
    code: 'VND2',
    level: 'vendor',
    parentVendorId: null,
    status: 'active',
    isActive: true,
    isDeleted: false,
    createdBy: 'u_admin',
    updatedBy: 'u_admin',
    createdAt: null,
    updatedAt: null,
  },
];

function makeVehicle(i: number, ownerVendorId = 'vnd_1', defaultDriverId: string | null = null): VehicleRecord {
  const num = String(1000 + i).padStart(4, '0');
  return {
    id: `veh_${i}`,
    regNo: `DL01AB${num}`,
    vehicleTypeId: 'vt_sedan',
    fuelType: 'CNG',
    seatingCapacity: 4,
    ownerVendorId,
    parentVendorId: null,
    status: 'Active',
    assignedClientIds: [],
    assignedZoneIds: [],
    defaultDriverId,
    currentDutyDriverId: null,
    currentDutyDate: null,
    currentDutyCheckInAt: null,
    complianceStatus: 'Compliant',
    allocatable: true,
    isActive: true,
    isDeleted: false,
    createdBy: 'u_admin',
    updatedBy: 'u_admin',
    createdAt: null,
    updatedAt: null,
  };
}

function makeDriver(overrides: Partial<DriverRecord> & { id: string; name: string; phone: string }): DriverRecord {
  return {
    licenceNo: '',
    licenceExpiry: '',
    policeVerificationStatus: 'Pending',
    backgroundCheckStatus: 'Pending',
    ownerVendorId: 'vnd_1',
    parentVendorId: null,
    status: 'Pending Compliance',
    defaultVehicleId: null,
    currentDutyVehicleId: null,
    currentDutyDate: null,
    complianceStatus: 'Pending Compliance',
    allocatable: false,
    isActive: false,
    isDeleted: false,
    createdBy: 'u_admin',
    updatedBy: 'u_admin',
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

test('cleaning helpers normalize registration, mobile, driver name, licence, dates, and aadhaar', () => {
  assert.equal(cleanBulkRegNo(' dl 01 ab-1234 '), 'DL01AB1234');
  assert.equal(cleanBulkMobile('+91 98765\u00A043210.0').value, '9876543210');
  assert.equal(cleanBulkMobile('09876543210').value, '9876543210');
  assert.equal(cleanBulkMobile('919876543210').value, '9876543210');
  assert.equal(cleanBulkMobile('12345').valid, false);
  assert.equal(cleanDriverName('  ravi   kUMAR '), 'Ravi Kumar');
  assert.equal(cleanLicenceNo(' dl 01 2023 0012 '), 'DL0120230012');
  assert.equal(cleanIsoDateYmd('2028-05-19').value, '2028-05-19');
  assert.equal(cleanIsoDateYmd('19/05/2028').value, '2028-05-19');
  assert.equal(cleanIsoDateYmd('2028-13-40').valid, false);
  assert.equal(cleanAadhaarLast4('4321.0').value, '4321');
  assert.equal(cleanAadhaarLast4('43').valid, false);
});

test('autoMapBulkHeaders matches flexible user headings', () => {
  const map = autoMapBulkHeaders(
    ['Registration Number', 'Driver Name', 'Driver Mobile Number', 'Licence No', 'Licence Expiry'],
    BULK_CONNECT_HEADERS
  );
  assert.equal(map.regNo, 'Registration Number');
  assert.equal(map.driverName, 'Driver Name');
  assert.equal(map.driverPhone, 'Driver Mobile Number');
  assert.equal(map.licenceNo, 'Licence No');
  assert.equal(map.licenceExpiry, 'Licence Expiry');
});

test('55-row upload with 2 repeated names and distinct mobiles creates 55 distinct drivers, and re-uploading is idempotent', () => {
  const vehicles = Array.from({ length: 55 }, (_, i) => makeVehicle(i + 1));
  const rows: ParsedExcelRow[] = vehicles.map((v, i) => ({
    rowNumber: i + 2,
    values: {
      'Registration Number': i % 2 === 0 ? `dl 01 ab-${1001 + i}` : v.regNo,
      // Repeat "Rajesh Kumar" for index 0 and 1, and "Amit Sharma" for index 2 and 3
      'Driver Name':
        i === 0 || i === 1
          ? 'rajesh  kumar'
          : i === 2 || i === 3
          ? 'AMIT SHARMA'
          : `Driver Name ${i + 1}`,
      'Driver Mobile Number': `+91 98000${String(10000 + i)}.0`,
    },
  }));

  const columnMap = autoMapBulkHeaders(
    ['Registration Number', 'Driver Name', 'Driver Mobile Number'],
    BULK_CONNECT_HEADERS
  );

  const firstPlan = planBulkConnectDrivers({
    rows,
    columnMap,
    conflictStrategy: 'SKIP',
    currentUser: adminUser,
    vehicles,
    drivers: [],
    vendors,
  });

  assert.equal(firstPlan.errorRows.length, 0);
  assert.equal(firstPlan.driversToCreate, 55);
  assert.equal(firstPlan.linksToCreate, 55);
  assert.equal(firstPlan.pendingComplianceCount, 55);
  assert.equal(firstPlan.missingLicenceCount, 55);

  // Verify repeated names stay distinct by mobile
  assert.equal(firstPlan.rows[0].driverName, 'Rajesh Kumar');
  assert.equal(firstPlan.rows[1].driverName, 'Rajesh Kumar');
  assert.notEqual(firstPlan.rows[0].driverPhone, firstPlan.rows[1].driverPhone);
  assert.equal(firstPlan.rows[0].missingLicence, true);

  // Simulate post-import DB state and re-run exact same file
  const createdDrivers = firstPlan.rows.map((r, i) =>
    makeDriver({
      id: `drv_${i + 1}`,
      name: r.driverName,
      phone: r.driverPhone,
      defaultVehicleId: r.vehicleId!,
    })
  );
  const linkedVehicles = vehicles.map((v, i) => ({
    ...v,
    defaultDriverId: `drv_${i + 1}`,
  }));

  const secondPlan = planBulkConnectDrivers({
    rows,
    columnMap,
    conflictStrategy: 'REPLACE',
    currentUser: adminUser,
    vehicles: linkedVehicles,
    drivers: createdDrivers,
    vendors,
  });

  assert.equal(secondPlan.driversToCreate, 0);
  assert.equal(secondPlan.driversToReuse, 0);
  assert.equal(secondPlan.linksToCreate, 0);
  assert.equal(secondPlan.unchangedCount, 55);
  assert.equal(secondPlan.errorRows.length, 0);
});

test('driver linked to another cab is skipped under SKIP and moved under REPLACE', () => {
  const vehA = makeVehicle(1, 'vnd_1', 'drv_1');
  const vehB = makeVehicle(2, 'vnd_1', 'drv_old');
  const drv1 = makeDriver({ id: 'drv_1', name: 'Suresh', phone: '9811122233', defaultVehicleId: 'veh_1' });
  const drvOld = makeDriver({ id: 'drv_old', name: 'Ramesh', phone: '9811122244', defaultVehicleId: 'veh_2' });

  const rows: ParsedExcelRow[] = [
    {
      rowNumber: 2,
      values: {
        regNo: vehB.regNo,
        driverName: 'Suresh',
        driverPhone: '9811122233',
      },
    },
  ];
  const columnMap = { regNo: 'regNo', driverName: 'driverName', driverPhone: 'driverPhone' };

  const skipPlan = planBulkConnectDrivers({
    rows,
    columnMap,
    conflictStrategy: 'SKIP',
    currentUser: adminUser,
    vehicles: [vehA, vehB],
    drivers: [drv1, drvOld],
    vendors,
  });
  assert.equal(skipPlan.skippedCount, 1);
  assert.equal(skipPlan.linksToCreate, 0);
  assert.equal(skipPlan.conflictRows.length, 1);

  const replacePlan = planBulkConnectDrivers({
    rows,
    columnMap,
    conflictStrategy: 'REPLACE',
    currentUser: adminUser,
    vehicles: [vehA, vehB],
    drivers: [drv1, drvOld],
    vendors,
  });
  assert.equal(replacePlan.skippedCount, 0);
  assert.equal(replacePlan.linksToCreate, 1);
  assert.equal(replacePlan.linksReplacingVehicleDriver, 1);
  assert.equal(replacePlan.linksMovingDriverFromCab, 1);
  assert.deepEqual(replacePlan.rows[0].replaceVehicleDriver, {
    oldDriverId: 'drv_old',
    oldDriverName: 'Ramesh',
    newDriverName: 'Suresh',
  });
  assert.deepEqual(replacePlan.rows[0].moveDriverFromVehicle, {
    oldVehicleId: 'veh_1',
    oldRegNo: vehA.regNo,
    newRegNo: vehB.regNo,
  });
});

test('vendor admin cannot link another vendor vehicle and duplicates inside file are rejected', () => {
  const vehOwn = makeVehicle(1, 'vnd_1');
  const vehOther = makeVehicle(2, 'vnd_2');
  const rows: ParsedExcelRow[] = [
    { rowNumber: 2, values: { regNo: vehOther.regNo, driverName: 'A', driverPhone: '9811111111' } },
    { rowNumber: 3, values: { regNo: vehOwn.regNo, driverName: 'B', driverPhone: '9822222222' } },
    { rowNumber: 4, values: { regNo: vehOwn.regNo, driverName: 'C', driverPhone: '9833333333' } },
  ];
  const plan = planBulkConnectDrivers({
    rows,
    columnMap: { regNo: 'regNo', driverName: 'driverName', driverPhone: 'driverPhone' },
    conflictStrategy: 'SKIP',
    currentUser: vendorAdminUser,
    vehicles: [vehOwn, vehOther],
    drivers: [],
    vendors,
  });
  assert.equal(plan.errorRows.length, 3);
  assert.match(plan.rows[0].error || '', /vendor account/i);
  assert.deepEqual(plan.duplicateRegNos, [vehOwn.regNo]);
});

test('bulk update driver details patches only provided fields, checks licence uniqueness, and reports unmatched phones', () => {
  const d1 = makeDriver({
    id: 'drv_1',
    name: 'Ravi',
    phone: '9876543210',
    licenceNo: '',
    licenceExpiry: '',
    email: 'ravi@old.com',
  });
  const d2 = makeDriver({
    id: 'drv_2',
    name: 'Mohan',
    phone: '9876543211',
    licenceNo: 'DL01EXISTING',
    licenceExpiry: '2030-01-01',
  });

  const rows: ParsedExcelRow[] = [
    {
      rowNumber: 2,
      values: { driverPhone: '9876543210', licenceNo: 'DL01NEW0001', licenceExpiry: '2031-06-30', email: '' },
    },
    {
      rowNumber: 3,
      values: { driverPhone: '9876543211', licenceNo: 'DL01NEW0001' },
    },
    {
      rowNumber: 4,
      values: { driverPhone: '9998887776', licenceNo: 'DL01UNMATCHED' },
    },
  ];
  const map = autoMapBulkHeaders(['driverPhone', 'licenceNo', 'licenceExpiry', 'email'], BULK_UPDATE_DRIVER_HEADERS);
  const plan = planBulkUpdateDriverDetails({
    rows,
    columnMap: map,
    currentUser: adminUser,
    drivers: [d1, d2],
  });

  assert.equal(plan.toUpdateCount, 1);
  assert.deepEqual(plan.rows[0].patch, {
    licenceNo: 'DL01NEW0001',
    licenceExpiry: '2031-06-30',
  });
  assert.equal('email' in plan.rows[0].patch, false);
  assert.equal(plan.errorCount, 1);
  assert.match(plan.rows[1].reason || '', /already assigned/i);
  assert.equal(plan.unmatchedCount, 1);
});

test('firestore.rules relaxes empty licence fields only for Pending Compliance unallocatable or manually compliant drivers', () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.match(
    rules,
    /data\.licenceNo == '' && \(\(data\.status == 'Pending Compliance' && !data\.allocatable\) \|\| data\.get\('manualCompliant', false\)\)/
  );
  assert.match(
    rules,
    /data\.licenceExpiry == '' && \(\(data\.status == 'Pending Compliance' && !data\.allocatable\) \|\| data\.get\('manualCompliant', false\)\)/
  );
});
