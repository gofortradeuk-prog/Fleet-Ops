import type ExcelJS from 'exceljs';
import {
  calculateDetourDistanceKm,
  calculateRouteBillingDistance,
} from './detourDistance';
import type { RosterDirection, RosterRecord, RosterRoute } from '../types/roster';

export interface RosterExportUserScope {
  uid?: string;
  name: string;
  orgType: 'platform' | 'client' | 'vendor' | 'subvendor';
  orgId: string;
  maskEmployeePhones: boolean;
}

/**
 * Snapshot-friendly roster shape usable for both live RosterRecord documents
 * and archived daily snapshots.
 */
export interface RosterExportSnapshot {
  id: string;
  clientId: string;
  clientName: string;
  siteId: string;
  siteName?: string;
  date: string; // YYYY-MM-DD
  direction: RosterDirection;
  shiftId?: string;
  shiftLabel?: string; // e.g. '09:00' for SINGLE rosters
  routes: RosterRoute[];
  vendorNamesById: Record<string, string>;
  status?: string;
}

export interface RosterExportBuildOptions {
  snapshot: RosterExportSnapshot;
  scope: RosterExportUserScope;
  onlyAssignedRoutes?: boolean;
  generatedAt?: Date;
}

export interface DailyRosterExportBuildOptions {
  date: string; // YYYY-MM-DD
  clientLabel: string; // Client name or 'All_Clients'
  loginSnapshots: RosterExportSnapshot[];
  logoutSnapshots: RosterExportSnapshot[];
  scope: RosterExportUserScope;
  onlyAssignedRoutes?: boolean;
  generatedAt?: Date;
}

export interface ExportSheetStats {
  routeCount: number;
  assignedRouteCount: number;
  unassignedRouteCount: number;
  employeeCount: number;
}

export interface RosterWorkbookResult {
  workbook: ExcelJS.Workbook;
  filename: string;
  stats: ExportSheetStats;
}

const NOT_ASSIGNED = 'Not assigned';

const ROSTER_HEADERS = [
  'S.No',
  'Date',
  'Roster',
  'Route Code',
  'Shift Time',
  'Planned Pickup/Drop Time',
  'Emp ID',
  'Employee Name',
  'Gender',
  'Zone',
  'Address',
  'Employee Phone',
  'Guard',
  'Guard Name',
  'Cab Registration No',
  'Vehicle Type',
  'Vendor',
  'Sub-vendor',
  'Driver Name',
  'Driver Phone',
  'Employees in Route',
  'Route Status',
  'Remarks',
  'Distance (km) — AI Academy',
] as const;

const ROUTE_SUMMARY_HEADERS = [
  'Route Code',
  'Login/Logout',
  'Shift Time',
  'Zones covered',
  'Employees',
  'Seats used',
  'Vehicle Type',
  'Cab Reg No',
  'Vendor',
  'Sub-vendor',
  'Driver',
  'Driver Phone',
  'Guard',
  'Guard Name',
  'Planned km',
  'Clubbed',
  'Billing km (AI Academy)',
] as const;

const CLIENT_FORMAT_HEADERS = [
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
] as const;

const ROSTER_COL_WIDTHS = [
  7, 13, 10, 14, 11, 20, 14, 24, 10, 18, 34, 16, 8, 20, 18, 15, 20, 18, 20, 16, 16, 14, 28, 20,
];

const ROUTE_SUMMARY_COL_WIDTHS = [
  14, 13, 11, 26, 12, 12, 16, 18, 20, 18, 20, 16, 8, 20, 12, 10, 18,
];

const CLIENT_FORMAT_COL_WIDTHS = [
  14, 24, 10, 13, 12, 16, 20, 36, 14, 18, 16, 22, 20, 10,
];

// Text columns (0-based indices) forced to '@' format so Emp ID and phones never become scientific notation
const ROSTER_TEXT_COLS = [6, 11, 14, 19];
const ROUTE_TEXT_COLS = [7, 11];
const CLIENT_TEXT_COLS = [0, 9, 12];

export function maskPhoneSafe(phone: string | null | undefined): string {
  const clean = (phone ?? '').trim();
  if (!clean) return '';
  const digits = clean.replace(/\D/g, '');
  if (digits.length <= 4) return '••••';
  const last4 = digits.slice(-4);
  if (clean.startsWith('+91')) {
    return `+91 ••••••${last4}`;
  }
  return `••••••${last4}`;
}

export function formatDateDDMMYYYY(isoDate: string): string {
  const clean = (isoDate ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(clean);
  if (!match) return clean;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

export function formatTimeHHmm(raw: string | null | undefined): string {
  const clean = (raw ?? '').trim();
  if (!clean) return '';
  const match = /^(\d{1,2}):(\d{2})/.exec(clean);
  if (!match) return clean;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

export function formatGeneratedAt(date: Date): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${dd}-${mm}-${yyyy} ${hh}:${min}`;
}

export function sanitizeFileSegment(raw: string): string {
  const cleaned = (raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'Client';
}

export function buildRosterExportFilename(params: {
  clientName: string;
  date: string;
  kind: 'LOGIN' | 'LOGOUT' | 'DAILY';
}): string {
  const clientSeg = sanitizeFileSegment(params.clientName);
  const dateSeg = /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : sanitizeFileSegment(params.date);
  return `FleetOps_Roster_${clientSeg}_${dateSeg}_${params.kind}.xlsx`;
}

export function isRouteAssigned(route: RosterRoute): boolean {
  const hasCab = Boolean((route.vehicleId && route.vehicleId.trim()) || (route.vehicleRegNo && route.vehicleRegNo.trim()));
  const hasDriver = Boolean((route.driverId && route.driverId.trim()) || (route.driverName && route.driverName.trim()));
  return hasCab && hasDriver;
}

export function filterRoutesForScope(
  routes: RosterRoute[],
  scope: Pick<RosterExportUserScope, 'orgType' | 'orgId'>
): RosterRoute[] {
  if (scope.orgType === 'vendor') {
    return routes.filter((r) => r.vendorId === scope.orgId);
  }
  if (scope.orgType === 'subvendor') {
    return routes.filter((r) => r.subVendorId === scope.orgId);
  }
  return routes;
}

export function snapshotFromRosterRecord(params: {
  roster: RosterRecord;
  clientName: string;
  siteName?: string;
  shiftLabel?: string;
  vendorNamesById: Record<string, string>;
}): RosterExportSnapshot {
  const { roster, clientName, siteName, shiftLabel, vendorNamesById } = params;
  return {
    id: roster.id,
    clientId: roster.clientId,
    clientName,
    siteId: roster.siteId,
    siteName,
    date: roster.date,
    direction: roster.direction,
    shiftId: roster.shiftId,
    shiftLabel,
    routes: roster.routes ?? [],
    vendorNamesById,
    status: roster.status,
  };
}

function resolveRouteShiftTime(route: RosterRoute, snapshot: RosterExportSnapshot): string {
  if (route.shiftTime) return formatTimeHHmm(route.shiftTime);
  if (snapshot.shiftLabel && /^\d{1,2}:\d{2}/.test(snapshot.shiftLabel)) {
    return formatTimeHHmm(snapshot.shiftLabel);
  }
  const firstPlanned = route.stops?.[0]?.plannedTime;
  if (firstPlanned) return formatTimeHHmm(firstPlanned);
  return '';
}

function resolveGuardDisplay(route: RosterRoute): { flag: 'Yes' | 'No'; name: string } {
  const required = Boolean(route.guard?.required || route.escortNeeded);
  if (!required) return { flag: 'No', name: '' };
  if (route.guard?.assignmentMode === 'VENDOR_TO_ASSIGN' && !route.guard?.guardName) {
    return { flag: 'Yes', name: 'Vendor to assign' };
  }
  if (route.guard?.assignmentMode === 'TICKED' && !route.guard?.guardName) {
    return { flag: 'Yes', name: 'Guard on board' };
  }
  return { flag: 'Yes', name: route.guard?.guardName || 'Guard on board' };
}

function sortEntriesByShiftThenRoute<
  T extends { shiftTime: string; routeCode: string }
>(entries: T[]): T[] {
  return [...entries].sort((a, b) => {
    const tCmp = (a.shiftTime || '99:99').localeCompare(b.shiftTime || '99:99');
    if (tCmp !== 0) return tCmp;
    return a.routeCode.localeCompare(b.routeCode);
  });
}

function buildRowsFromSnapshots(params: {
  snapshots: RosterExportSnapshot[];
  scope: RosterExportUserScope;
  onlyAssignedRoutes: boolean;
}): {
  rosterRows: Array<Array<string | number>>;
  routeSummaryRows: Array<Array<string | number>>;
  clientFormatRows: Array<Array<string | number>>;
  stats: ExportSheetStats;
} {
  const { snapshots, scope, onlyAssignedRoutes } = params;

  interface FlattenedRouteItem {
    shiftTime: string;
    routeCode: string;
    direction: RosterDirection;
    rosterLabel: 'Login' | 'Logout';
    directionUpper: 'LOGIN' | 'LOGOUT';
    dateFormatted: string;
    route: RosterRoute;
    vendorNamesById: Record<string, string>;
    assigned: boolean;
  }

  const allScopedItems: FlattenedRouteItem[] = [];

  for (const snap of snapshots) {
    if (scope.orgType === 'client' && snap.clientId !== scope.orgId) {
      continue;
    }
    const scopedRoutes = filterRoutesForScope(snap.routes ?? [], scope);
    const directionUpper: 'LOGIN' | 'LOGOUT' = snap.direction === 'PICKUP' ? 'LOGIN' : 'LOGOUT';
    const rosterLabel: 'Login' | 'Logout' = snap.direction === 'PICKUP' ? 'Login' : 'Logout';
    const dateFormatted = formatDateDDMMYYYY(snap.date);

    for (const route of scopedRoutes) {
      allScopedItems.push({
        shiftTime: resolveRouteShiftTime(route, snap),
        routeCode: route.code || route.id,
        direction: snap.direction,
        rosterLabel,
        directionUpper,
        dateFormatted,
        route,
        vendorNamesById: snap.vendorNamesById ?? {},
        assigned: isRouteAssigned(route),
      });
    }
  }

  const assignedRouteCount = allScopedItems.filter((item) => item.assigned).length;
  const unassignedRouteCount = allScopedItems.length - assignedRouteCount;

  const filteredItems = onlyAssignedRoutes
    ? allScopedItems.filter((item) => item.assigned)
    : allScopedItems;

  const sortedItems = sortEntriesByShiftThenRoute(filteredItems);

  const rosterRows: Array<Array<string | number>> = [];
  const routeSummaryRows: Array<Array<string | number>> = [];
  const clientFormatRows: Array<Array<string | number>> = [];

  let serialNo = 1;

  for (const item of sortedItems) {
    const r = item.route;
    const assigned = item.assigned;
    const cabReg = assigned ? (r.vehicleRegNo || '') : NOT_ASSIGNED;
    const driverName = assigned ? (r.driverName || '') : NOT_ASSIGNED;
    const driverPhone = assigned ? String(r.driverPhone ?? '') : NOT_ASSIGNED;
    const vendorName = r.vendorId ? item.vendorNamesById[r.vendorId] ?? r.vendorId : assigned ? '' : NOT_ASSIGNED;
    const subVendorName = r.subVendorId ? item.vendorNamesById[r.subVendorId] ?? r.subVendorId : '';
    const guardInfo = resolveGuardDisplay(r);
    const zonesSet = new Set<string>();
    for (const stop of r.stops ?? []) {
      if (stop.zoneName) zonesSet.add(stop.zoneName);
    }
    const zonesCovered =
      zonesSet.size > 0
        ? Array.from(zonesSet).join(', ')
        : (r.zoneIds ?? []).join(', ');
    const routeStatusLabel = assigned ? r.allocationStatus || 'Allocated' : NOT_ASSIGNED;
    const remarksParts: string[] = [];
    if (!assigned) remarksParts.push(NOT_ASSIGNED);
    if (r.isClubbed) remarksParts.push('Clubbed');
    if (r.safetyWarnings?.length) remarksParts.push(r.safetyWarnings.join('; '));
    const remarks = remarksParts.join(' | ');

    routeSummaryRows.push([
      item.routeCode,
      item.rosterLabel,
      item.shiftTime,
      zonesCovered,
      r.stops?.length ?? 0,
      `${r.seatsUsed ?? r.stops?.length ?? 0}/${r.usableSeats ?? 0}`,
      r.vehicleTypeName || '',
      cabReg,
      vendorName,
      subVendorName,
      driverName,
      driverPhone,
      guardInfo.flag,
      guardInfo.name,
      Number((r.totalKm ?? 0).toFixed(2)),
      r.isClubbed ? 'Yes' : 'No',
      calculateRouteBillingDistance(r.stops ?? [], item.direction).billingKm ?? '',
    ]);

    const sortedStops = [...(r.stops ?? [])].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));

    for (const stop of sortedStops) {
      const empPhoneRaw = String(stop.phone ?? '').trim();
      const empPhoneDisplay = scope.maskEmployeePhones ? maskPhoneSafe(empPhoneRaw) : empPhoneRaw;
      const stopGuardFlag: 'Yes' | 'No' =
        stop.escortRequired || guardInfo.flag === 'Yes' ? 'Yes' : 'No';
      const stopGuardName = stopGuardFlag === 'Yes' ? guardInfo.name : '';

      rosterRows.push([
        serialNo++,
        item.dateFormatted,
        item.rosterLabel,
        item.routeCode,
        item.shiftTime,
        formatTimeHHmm(stop.plannedTime),
        String(stop.employeeId ?? ''),
        stop.employeeName || '',
        stop.gender || '',
        stop.zoneName || stop.zoneId || '',
        stop.address || '',
        empPhoneDisplay,
        stopGuardFlag,
        stopGuardName,
        cabReg,
        r.vehicleTypeName || '',
        vendorName,
        subVendorName,
        driverName,
        driverPhone,
        sortedStops.length,
        routeStatusLabel,
        remarks,
        typeof stop.detourOriginKm === 'number' && Number.isFinite(stop.detourOriginKm)
          ? stop.detourOriginKm
          : calculateDetourDistanceKm(stop, item.direction).km ?? '',
      ]);

      clientFormatRows.push([
        String(stop.employeeId ?? ''),
        stop.employeeName || '',
        stop.gender || '',
        item.dateFormatted,
        item.directionUpper,
        item.shiftTime ? `${item.directionUpper} ${item.shiftTime}` : item.directionUpper,
        stop.zoneName || stop.zoneId || '',
        stop.address || '',
        item.routeCode,
        cabReg,
        r.vehicleTypeName || '',
        driverName,
        driverPhone,
        stopGuardFlag,
      ]);
    }
  }

  return {
    rosterRows,
    routeSummaryRows,
    clientFormatRows,
    stats: {
      routeCount: filteredItems.length,
      assignedRouteCount,
      unassignedRouteCount,
      employeeCount: rosterRows.length,
    },
  };
}

function getColumnLetter(colNumber1Based: number): string {
  let n = colNumber1Based;
  let letter = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

function populateStyledSheet(params: {
  workbook: ExcelJS.Workbook;
  sheetName: string;
  titleNote: string;
  generatedNote: string;
  headers: readonly string[];
  rows: Array<Array<string | number>>;
  colWidths: number[];
  textColIndices: number[];
  headerFillArgb: string;
}): void {
  const {
    workbook,
    sheetName,
    titleNote,
    generatedNote,
    headers,
    rows,
    colWidths,
    textColIndices,
    headerFillArgb,
  } = params;

  const ws = workbook.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: 3 }],
  });

  const lastColLetter = getColumnLetter(headers.length);

  // Row 1: Generation note banner
  ws.addRow([`${titleNote}   |   ${generatedNote}`]);
  ws.mergeCells(`A1:${lastColLetter}1`);
  const noteCell = ws.getCell('A1');
  noteCell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' }, name: 'Calibri' };
  noteCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFF1F5F9' },
  };
  noteCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(1).height = 22;

  // Row 2: Thin spacer row
  ws.addRow([]);
  ws.getRow(2).height = 6;

  // Row 3: Bold filled header row with auto filter
  const headerRow = ws.addRow([...headers]);
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' }, name: 'Calibri' };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: headerFillArgb },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  const textColSet = new Set(textColIndices);

  rows.forEach((dataRow, rowIdx) => {
    const added = ws.addRow(
      dataRow.map((val, colIdx) => (textColSet.has(colIdx) ? String(val ?? '') : val))
    );
    added.height = 19;
    const isAlt = rowIdx % 2 === 1;
    added.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const colIdx = colNumber - 1;
      cell.font = { size: 9.5, color: { argb: 'FF1E293B' }, name: 'Calibri' };
      cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: colIdx === 10 || colIdx === 7 };
      cell.border = {
        bottom: { style: 'hair', color: { argb: 'FFE2E8F0' } },
      };
      if (isAlt) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF8FAFC' },
        };
      }
      if (cell.value === NOT_ASSIGNED) {
        cell.font = { size: 9.5, color: { argb: 'FFB45309' }, italic: true, name: 'Calibri' };
      }
      if (textColSet.has(colIdx)) {
        cell.numFmt = '@';
      }
    });
  });

  // Auto filter across header row
  ws.autoFilter = `A3:${lastColLetter}3`;

  // Sensible column widths
  colWidths.forEach((width, idx) => {
    ws.getColumn(idx + 1).width = width;
  });
}

export async function buildSingleRosterWorkbook(
  options: RosterExportBuildOptions
): Promise<RosterWorkbookResult> {
  const ExcelJSModule = await import('exceljs');
  const WorkbookCtor = ExcelJSModule.default?.Workbook ?? ExcelJSModule.Workbook;
  const workbook = new WorkbookCtor();

  const generatedAt = options.generatedAt ?? new Date();
  const { snapshot, scope, onlyAssignedRoutes = false } = options;
  const kind: 'LOGIN' | 'LOGOUT' = snapshot.direction === 'PICKUP' ? 'LOGIN' : 'LOGOUT';
  const generatedNote = `Generated by ${scope.name || scope.uid || 'User'} at ${formatGeneratedAt(
    generatedAt
  )}`;

  const built = buildRowsFromSnapshots({
    snapshots: [snapshot],
    scope,
    onlyAssignedRoutes,
  });

  const warningSuffix =
    !onlyAssignedRoutes && built.stats.unassignedRouteCount > 0
      ? ` · ${built.stats.unassignedRouteCount} routes not assigned`
      : '';
  const titleBase = `${snapshot.clientName}${
    snapshot.siteName ? ` - ${snapshot.siteName}` : ''
  } · ${formatDateDDMMYYYY(snapshot.date)} · ${kind}${warningSuffix}`;

  workbook.creator = scope.name || 'FleetOps';
  workbook.created = generatedAt;

  populateStyledSheet({
    workbook,
    sheetName: 'Roster',
    titleNote: `Roster — ${titleBase}`,
    generatedNote,
    headers: ROSTER_HEADERS,
    rows: built.rosterRows,
    colWidths: ROSTER_COL_WIDTHS,
    textColIndices: ROSTER_TEXT_COLS,
    headerFillArgb: 'FF0F4C5C',
  });

  populateStyledSheet({
    workbook,
    sheetName: 'Route Summary',
    titleNote: `Route Summary — ${titleBase}`,
    generatedNote,
    headers: ROUTE_SUMMARY_HEADERS,
    rows: built.routeSummaryRows,
    colWidths: ROUTE_SUMMARY_COL_WIDTHS,
    textColIndices: ROUTE_TEXT_COLS,
    headerFillArgb: 'FF1E293B',
  });

  populateStyledSheet({
    workbook,
    sheetName: 'Client Format',
    titleNote: `Client Format — ${titleBase}`,
    generatedNote,
    headers: CLIENT_FORMAT_HEADERS,
    rows: built.clientFormatRows,
    colWidths: CLIENT_FORMAT_COL_WIDTHS,
    textColIndices: CLIENT_TEXT_COLS,
    headerFillArgb: 'FF0F766E',
  });

  const filename = buildRosterExportFilename({
    clientName: snapshot.clientName || snapshot.clientId,
    date: snapshot.date,
    kind,
  });

  return {
    workbook,
    filename,
    stats: built.stats,
  };
}

export async function buildDailyRosterWorkbook(
  options: DailyRosterExportBuildOptions
): Promise<RosterWorkbookResult> {
  const ExcelJSModule = await import('exceljs');
  const WorkbookCtor = ExcelJSModule.default?.Workbook ?? ExcelJSModule.Workbook;
  const workbook = new WorkbookCtor();

  const generatedAt = options.generatedAt ?? new Date();
  const { date, clientLabel, loginSnapshots, logoutSnapshots, scope, onlyAssignedRoutes = false } =
    options;
  const generatedNote = `Generated by ${scope.name || scope.uid || 'User'} at ${formatGeneratedAt(
    generatedAt
  )}`;

  const loginBuilt = buildRowsFromSnapshots({
    snapshots: loginSnapshots,
    scope,
    onlyAssignedRoutes,
  });
  const logoutBuilt = buildRowsFromSnapshots({
    snapshots: logoutSnapshots,
    scope,
    onlyAssignedRoutes,
  });

  const dateLabel = formatDateDDMMYYYY(date);
  const loginTitle = `${clientLabel} · ${dateLabel} · LOGIN${
    !onlyAssignedRoutes && loginBuilt.stats.unassignedRouteCount > 0
      ? ` · ${loginBuilt.stats.unassignedRouteCount} routes not assigned`
      : ''
  }`;
  const logoutTitle = `${clientLabel} · ${dateLabel} · LOGOUT${
    !onlyAssignedRoutes && logoutBuilt.stats.unassignedRouteCount > 0
      ? ` · ${logoutBuilt.stats.unassignedRouteCount} routes not assigned`
      : ''
  }`;

  workbook.creator = scope.name || 'FleetOps';
  workbook.created = generatedAt;

  populateStyledSheet({
    workbook,
    sheetName: 'Login Roster',
    titleNote: `Login Roster — ${loginTitle}`,
    generatedNote,
    headers: ROSTER_HEADERS,
    rows: loginBuilt.rosterRows,
    colWidths: ROSTER_COL_WIDTHS,
    textColIndices: ROSTER_TEXT_COLS,
    headerFillArgb: 'FF0369A1',
  });

  populateStyledSheet({
    workbook,
    sheetName: 'Login Routes',
    titleNote: `Login Routes — ${loginTitle}`,
    generatedNote,
    headers: ROUTE_SUMMARY_HEADERS,
    rows: loginBuilt.routeSummaryRows,
    colWidths: ROUTE_SUMMARY_COL_WIDTHS,
    textColIndices: ROUTE_TEXT_COLS,
    headerFillArgb: 'FF0C4A6E',
  });

  populateStyledSheet({
    workbook,
    sheetName: 'Logout Roster',
    titleNote: `Logout Roster — ${logoutTitle}`,
    generatedNote,
    headers: ROSTER_HEADERS,
    rows: logoutBuilt.rosterRows,
    colWidths: ROSTER_COL_WIDTHS,
    textColIndices: ROSTER_TEXT_COLS,
    headerFillArgb: 'FF4338CA',
  });

  populateStyledSheet({
    workbook,
    sheetName: 'Logout Routes',
    titleNote: `Logout Routes — ${logoutTitle}`,
    generatedNote,
    headers: ROUTE_SUMMARY_HEADERS,
    rows: logoutBuilt.routeSummaryRows,
    colWidths: ROUTE_SUMMARY_COL_WIDTHS,
    textColIndices: ROUTE_TEXT_COLS,
    headerFillArgb: 'FF312E81',
  });

  populateStyledSheet({
    workbook,
    sheetName: 'Client Format',
    titleNote: `Client Format (Login & Logout) — ${clientLabel} · ${dateLabel}`,
    generatedNote,
    headers: CLIENT_FORMAT_HEADERS,
    rows: [...loginBuilt.clientFormatRows, ...logoutBuilt.clientFormatRows],
    colWidths: CLIENT_FORMAT_COL_WIDTHS,
    textColIndices: CLIENT_TEXT_COLS,
    headerFillArgb: 'FF0F766E',
  });

  const filename = buildRosterExportFilename({
    clientName: clientLabel,
    date,
    kind: 'DAILY',
  });

  return {
    workbook,
    filename,
    stats: {
      routeCount: loginBuilt.stats.routeCount + logoutBuilt.stats.routeCount,
      assignedRouteCount:
        loginBuilt.stats.assignedRouteCount + logoutBuilt.stats.assignedRouteCount,
      unassignedRouteCount:
        loginBuilt.stats.unassignedRouteCount + logoutBuilt.stats.unassignedRouteCount,
      employeeCount: loginBuilt.stats.employeeCount + logoutBuilt.stats.employeeCount,
    },
  };
}
