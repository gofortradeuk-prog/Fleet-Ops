import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildDailyRosterWorkbook,
  buildRosterExportFilename,
  buildSingleRosterWorkbook,
  formatDateDDMMYYYY,
  formatTimeHHmm,
  type RosterExportSnapshot,
} from '../src/lib/rosterExportWorkbook';
import type { RosterRoute } from '../src/types/roster';

const ROOT = path.resolve(import.meta.dirname, '..');

function makeRoute(overrides: Partial<RosterRoute> & Pick<RosterRoute, 'id' | 'code'>): RosterRoute {
  return {
    zoneIds: ['z_north'],
    primaryZoneId: 'z_north',
    vehicleTypeId: 'vt_sedan',
    vehicleTypeName: 'Sedan',
    usableSeats: 4,
    stops: [
      {
        sequence: 1,
        employeeDocId: 'e1',
        employeeId: '00123456789',
        employeeName: 'Asha Rao',
        gender: 'Female',
        phone: '9876543210',
        address: '12 Janakpuri West, New Delhi',
        zoneId: 'z_north',
        zoneName: 'Rohini North',
        lat: 28.70,
        lng: 77.10,
        plannedTime: '08:15',
        distanceFromPrevKm: 5,
        travelMinFromPrev: 12,
        detourKm: 0,
        detourMin: 0,
        directKmToSite: 18,
        directMinToSite: 35,
        escortRequired: false,
        specialNeeds: false,
      },
    ],
    totalKm: 18.4,
    totalDurationMin: 35,
    seatsUsed: 1,
    escortNeeded: false,
    nightShift: false,
    safetyWarnings: [],
    locked: false,
    vendorId: 'vnd_alpha',
    subVendorId: null,
    vehicleId: 'veh_1',
    vehicleRegNo: 'DL01AB1234',
    driverId: 'drv_1',
    driverName: 'Ramesh Kumar',
    driverPhone: '9123456789',
    allocationStatus: 'Allocated',
    isClubbed: false,
    clubGroupId: null,
    originalZoneIds: ['z_north'],
    shiftTime: '09:00',
    shiftId: 'sh_0900',
    ...overrides,
  };
}

function makeSnapshots(): { login: RosterExportSnapshot; logout: RosterExportSnapshot } {
  const login: RosterExportSnapshot = {
    id: 'ros_acme_site1_2026-12-26_LOGIN',
    clientId: 'cli_acme',
    clientName: 'Acme Corp',
    siteId: 'site_1',
    siteName: 'Cyber Park',
    date: '2026-12-26',
    direction: 'PICKUP',
    vendorNamesById: {
      vnd_alpha: 'Alpha Travels',
      vnd_beta: 'Beta Fleet',
      sub_one: 'One SubVendor',
    },
    routes: [
      makeRoute({
        id: 'r_late',
        code: 'B0900-01',
        shiftTime: '09:00',
        vendorId: 'vnd_alpha',
        subVendorId: 'sub_one',
        vehicleId: 'veh_1',
        vehicleRegNo: 'DL01AB1234',
        driverId: 'drv_1',
        driverName: 'Ramesh Kumar',
        driverPhone: '9123456789',
        isClubbed: true,
        guard: {
          required: true,
          autoRequiredReason: 'Female last drop',
          assignmentMode: 'NAMED_GUARD',
          guardId: 'grd_1',
          guardName: 'Suresh Guard',
          guardPhone: '9000011111',
          suppliedBy: 'Vendor',
          pickupPoint: 'Dwarka Mor Metro',
          pickupTime: '08:00',
          status: 'Assigned',
          chargeable: true,
          boarded: false,
        },
        escortNeeded: true,
      }),
      makeRoute({
        id: 'r_unassigned',
        code: 'B0700-02',
        shiftTime: '07:00',
        vendorId: null,
        vehicleId: null,
        vehicleRegNo: null,
        driverId: null,
        driverName: null,
        driverPhone: null,
        allocationStatus: 'Unallocated',
        stops: [
          {
            sequence: 1,
            employeeDocId: 'e2',
            employeeId: '00987654321',
            employeeName: 'Vikram Singh',
            gender: 'Male',
            phone: '+919988776655',
            address: '45 Laxmi Nagar Main Rd, New Delhi',
            zoneId: 'z_east',
            zoneName: 'Laxmi Nagar East',
            lat: 28.63,
            lng: 77.28,
            plannedTime: '6:20',
            distanceFromPrevKm: 4,
            travelMinFromPrev: 10,
            detourKm: 0,
            detourMin: 0,
            directKmToSite: 14,
            directMinToSite: 28,
            escortRequired: false,
            specialNeeds: false,
          },
        ],
      }),
      makeRoute({
        id: 'r_beta',
        code: 'B0800-01',
        shiftTime: '08:00',
        vendorId: 'vnd_beta',
        vehicleId: 'veh_2',
        vehicleRegNo: 'HR26CD5678',
        driverId: 'drv_2',
        driverName: 'Mahesh Yadav',
        driverPhone: '9555544444',
        stops: [
          {
            sequence: 1,
            employeeDocId: 'e3',
            employeeId: 'EMP003',
            employeeName: 'Meera Nair',
            gender: 'Female',
            phone: '9444433333',
            address: '8 Janakpuri West (SAMPLE ONLY)',
            zoneId: 'z_west',
            zoneName: 'Janakpuri',
            lat: 28.6219,
            lng: 77.0878,
            plannedTime: '07:25',
            distanceFromPrevKm: 3,
            travelMinFromPrev: 8,
            detourKm: 0,
            detourMin: 0,
            directKmToSite: 10,
            directMinToSite: 22,
            escortRequired: false,
            specialNeeds: false,
          },
        ],
      }),
    ],
  };

  const logout: RosterExportSnapshot = {
    ...login,
    id: 'ros_acme_site1_2026-12-26_LOGOUT',
    direction: 'DROP',
    routes: [
      makeRoute({
        id: 'r_drop_1',
        code: 'B1800-01',
        shiftTime: '18:00',
        vendorId: 'vnd_alpha',
        vehicleId: 'veh_1',
        vehicleRegNo: 'DL01AB1234',
        driverId: 'drv_1',
        driverName: 'Ramesh Kumar',
        driverPhone: '9123456789',
      }),
    ],
  };

  return { login, logout };
}

describe('STEP R5: Roster Cab & Driver Excel Export', () => {
  it('formats dates dd-mm-yyyy, times hh:mm, and builds exact filenames', () => {
    assert.equal(formatDateDDMMYYYY('2026-12-26'), '26-12-2026');
    assert.equal(formatTimeHHmm('6:20'), '06:20');
    assert.equal(
      buildRosterExportFilename({ clientName: 'Acme Corp', date: '2026-12-26', kind: 'LOGIN' }),
      'FleetOps_Roster_Acme_Corp_2026-12-26_LOGIN.xlsx'
    );
    assert.equal(
      buildRosterExportFilename({ clientName: 'Acme Corp', date: '2026-12-26', kind: 'LOGOUT' }),
      'FleetOps_Roster_Acme_Corp_2026-12-26_LOGOUT.xlsx'
    );
    assert.equal(
      buildRosterExportFilename({ clientName: 'Acme Corp', date: '2026-12-26', kind: 'DAILY' }),
      'FleetOps_Roster_Acme_Corp_2026-12-26_DAILY.xlsx'
    );
  });

  it('builds a styled 3-sheet single roster workbook with sorting, unassigned text, frozen header, autofilter, and text formats', async () => {
    const { login } = makeSnapshots();
    const res = await buildSingleRosterWorkbook({
      snapshot: login,
      scope: {
        uid: 'u_admin',
        name: 'Priya Admin',
        orgType: 'platform',
        orgId: 'platform',
        maskEmployeePhones: false,
      },
      onlyAssignedRoutes: false,
      generatedAt: new Date(2026, 11, 26, 9, 45),
    });

    assert.equal(res.filename, 'FleetOps_Roster_Acme_Corp_2026-12-26_LOGIN.xlsx');
    assert.equal(res.stats.routeCount, 3);
    assert.equal(res.stats.assignedRouteCount, 2);
    assert.equal(res.stats.unassignedRouteCount, 1);
    assert.equal(res.stats.employeeCount, 3);

    const sheetNames = res.workbook.worksheets.map((w) => w.name);
    assert.deepEqual(sheetNames, ['Roster', 'Route Summary', 'Client Format']);

    const rosterWs = res.workbook.getWorksheet('Roster')!;
    assert.match(String(rosterWs.getCell('A1').value), /Generated by Priya Admin at 26-12-2026 09:45/);
    assert.match(String(rosterWs.getCell('A1').value), /1 routes not assigned/);
    assert.equal(rosterWs.views[0].state, 'frozen');
    assert.equal((rosterWs.views[0] as { ySplit?: number }).ySplit, 3);
    assert.ok(rosterWs.autoFilter, 'AutoFilter must be configured on Roster sheet');

    // Verify bold filled header row
    const headerRow = rosterWs.getRow(3);
    assert.equal(headerRow.getCell(1).font?.bold, true);
    assert.equal(headerRow.getCell(1).fill?.type, 'pattern');
    assert.equal(headerRow.getCell(1).value, 'S.No');
    assert.equal(headerRow.getCell(7).value, 'Emp ID');
    assert.equal(headerRow.getCell(15).value, 'Cab Registration No');
    assert.equal(headerRow.getCell(19).value, 'Driver Name');
    assert.equal(headerRow.getCell(23).value, 'Remarks');

    // Sorted by shift time then route: 07:00 (unassigned) -> 08:00 -> 09:00
    assert.equal(rosterWs.getRow(4).getCell(4).value, 'B0700-02');
    assert.equal(rosterWs.getRow(4).getCell(2).value, '26-12-2026');
    assert.equal(rosterWs.getRow(4).getCell(3).value, 'Login');
    assert.equal(rosterWs.getRow(4).getCell(6).value, '06:20');
    assert.equal(rosterWs.getRow(4).getCell(7).value, '00987654321');
    assert.equal(rosterWs.getRow(4).getCell(7).numFmt, '@');
    assert.equal(rosterWs.getRow(4).getCell(12).numFmt, '@');
    assert.equal(rosterWs.getRow(4).getCell(15).value, 'Not assigned');
    assert.equal(rosterWs.getRow(4).getCell(19).value, 'Not assigned');

    assert.equal(rosterWs.getRow(5).getCell(4).value, 'B0800-01');
    assert.equal(rosterWs.getRow(6).getCell(4).value, 'B0900-01');
    assert.equal(rosterWs.getRow(6).getCell(13).value, 'Yes');
    assert.equal(rosterWs.getRow(6).getCell(14).value, 'Suresh Guard');

    // Verify Route Summary columns and Client Format master headings
    const routeWs = res.workbook.getWorksheet('Route Summary')!;
    assert.equal(routeWs.getRow(3).getCell(1).value, 'Route Code');
    assert.equal(routeWs.getRow(3).getCell(16).value, 'Clubbed');
    assert.equal(routeWs.getRow(6).getCell(16).value, 'Yes');

    const clientWs = res.workbook.getWorksheet('Client Format')!;
    const clientHeaders = (clientWs.getRow(3).values as unknown[]).slice(1);
    assert.deepEqual(clientHeaders, [
      'EmpId',
      'Name',
      'Gender',
      'Date',
      'Direction',
      'Shift Type/Time',
      'Billing Zone',
      'Address',
      'Route ID',
      'Registration',
      'Vehicle Type',
      'Planned Driver Name',
      'Planned Driver Contact No',
      'Guard',
    ]);
    assert.equal(clientWs.getRow(4).getCell(5).value, 'LOGIN');
    assert.equal(clientWs.getRow(4).getCell(1).numFmt, '@');
    assert.equal(clientWs.getRow(4).getCell(13).numFmt, '@');

    // Write buffer succeeds cleanly (verifies valid .xlsx output)
    const buf = await res.workbook.xlsx.writeBuffer();
    assert.ok(buf.byteLength > 2000);
  });

  it('filters out unassigned routes when onlyAssignedRoutes is true and scopes Vendor/Sub-vendor exports with masked phones', async () => {
    const { login } = makeSnapshots();

    const assignedOnly = await buildSingleRosterWorkbook({
      snapshot: login,
      scope: {
        uid: 'u_admin',
        name: 'Admin',
        orgType: 'platform',
        orgId: 'platform',
        maskEmployeePhones: false,
      },
      onlyAssignedRoutes: true,
    });
    assert.equal(assignedOnly.stats.routeCount, 2);
    assert.equal(assignedOnly.stats.employeeCount, 2);

    const vendorRes = await buildSingleRosterWorkbook({
      snapshot: login,
      scope: {
        uid: 'u_vnd',
        name: 'Alpha Manager',
        orgType: 'vendor',
        orgId: 'vnd_alpha',
        maskEmployeePhones: true,
      },
    });
    assert.equal(vendorRes.stats.routeCount, 1);
    const vWs = vendorRes.workbook.getWorksheet('Roster')!;
    assert.equal(vWs.getRow(4).getCell(4).value, 'B0900-01');
    assert.equal(vWs.getRow(4).getCell(12).value, '••••••3210');

    // Ensure no rate/margin columns exist anywhere
    const headers = (vWs.getRow(3).values as unknown[]).slice(1).map(String).join(' ').toLowerCase();
    assert.ok(!headers.includes('rate') && !headers.includes('margin') && !headers.includes('billed'));

    const subVendorRes = await buildSingleRosterWorkbook({
      snapshot: login,
      scope: {
        uid: 'u_sub',
        name: 'Sub Manager',
        orgType: 'subvendor',
        orgId: 'sub_one',
        maskEmployeePhones: true,
      },
    });
    assert.equal(subVendorRes.stats.routeCount, 1);
  });

  it('builds a 5-sheet Daily workbook combining Login and Logout rosters', async () => {
    const { login, logout } = makeSnapshots();
    const daily = await buildDailyRosterWorkbook({
      date: '2026-12-26',
      clientLabel: 'Acme Corp',
      loginSnapshots: [login],
      logoutSnapshots: [logout],
      scope: {
        uid: 'u_admin',
        name: 'Priya Admin',
        orgType: 'platform',
        orgId: 'platform',
        maskEmployeePhones: false,
      },
    });

    assert.equal(daily.filename, 'FleetOps_Roster_Acme_Corp_2026-12-26_DAILY.xlsx');
    assert.deepEqual(
      daily.workbook.worksheets.map((w) => w.name),
      ['Login Roster', 'Login Routes', 'Logout Roster', 'Logout Routes', 'Client Format']
    );
    const clientWs = daily.workbook.getWorksheet('Client Format')!;
    assert.equal(clientWs.rowCount, 3 + 4); // 3 header/note rows + 3 login + 1 logout
  });

  it('wires audit logs and existing export permission checks in UI components', () => {
    const rosterPage = fs.readFileSync(path.join(ROOT, 'src/pages/roster/RosterPage.tsx'), 'utf8');
    const dailyModal = fs.readFileSync(
      path.join(ROOT, 'src/components/roster/DailyRosterExportModal.tsx'),
      'utf8'
    );
    assert.match(rosterPage, /Download Excel \(cab and driver\)/);
    assert.match(rosterPage, /routes not assigned/);
    assert.match(rosterPage, /Only assigned routes/);
    assert.match(rosterPage, /Daily Export/);
    assert.match(rosterPage, /ROSTER_EXCEL_EXPORT/);
    assert.match(rosterPage, /Export Excel/);
    assert.match(rosterPage, /Trip Sheet PDF/);
    assert.match(dailyModal, /ROSTER_DAILY_EXCEL_EXPORT/);
  });
});
