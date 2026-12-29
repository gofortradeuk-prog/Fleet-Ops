import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { RosterRecord } from '../types/roster';
import {
  calculateDetourDistanceKm,
  calculateRouteBillingDistance,
} from './detourDistance';
import { maskPhoneNumber } from '../services/employees.service';
import {
  buildDailyRosterWorkbook,
  buildSingleRosterWorkbook,
  type DailyRosterExportBuildOptions,
  type ExportSheetStats,
  type RosterExportBuildOptions,
} from './rosterExportWorkbook';

export async function exportRosterToExcel(params: {
  roster: RosterRecord;
  clientName: string;
  siteName: string;
  shiftName: string;
  vendorNamesById: Record<string, string>;
  maskEmployeePhones?: boolean;
}): Promise<void> {
  const XLSX = await import('xlsx');
  const {
    roster,
    clientName,
    siteName,
    shiftName,
    vendorNamesById,
    maskEmployeePhones = false,
  } = params;

  const routeSummaryRows = roster.routes.map((r) => ({
    'Route Code': r.code,
    'Date': roster.date,
    'Direction': roster.direction,
    'Vehicle Type': r.vehicleTypeName,
    'Seats Used': `${r.seatsUsed}/${r.usableSeats}`,
    'Total Km': r.totalKm,
    'Billing Km (Academy)': calculateRouteBillingDistance(r.stops, roster.direction).billingKm ?? '',
    'Duration (min)': r.totalDurationMin,
    'Night Shift': r.nightShift ? 'Yes' : 'No',
    'Guard Required': r.guard?.required || r.escortNeeded ? 'Yes' : 'No',
    'Guard Assignment Mode': r.guard?.required
      ? r.guard.assignmentMode === 'VENDOR_TO_ASSIGN'
        ? 'Vendor to assign on board'
        : r.guard.assignmentMode === 'TICKED'
        ? 'Client requested'
        : r.guard.guardName
        ? 'Named Guard'
        : 'Client requested'
      : '—',
    'Guard Name': r.guard?.guardName ?? '—',
    'Guard Phone': r.guard?.guardPhone ?? '—',
    'Guard Pickup Point': r.guard?.required ? r.guard.pickupPoint || '—' : '—',
    'Guard Pickup Time': r.guard?.required ? r.guard.pickupTime || '—' : '—',
    'Guard Chargeable': r.guard?.required ? (r.guard.chargeable ? 'Yes' : 'No') : '—',
    'Allocation Status': r.allocationStatus,
    'Vendor': r.vendorId ? vendorNamesById[r.vendorId] ?? r.vendorId : '—',
    'Sub-Vendor': r.subVendorId ? vendorNamesById[r.subVendorId] ?? r.subVendorId : '—',
    'Cab Reg No': r.vehicleRegNo ?? '—',
    'Driver': r.driverName ?? '—',
    'Driver Phone': r.driverPhone ?? '—',
    'Clubbed Route': r.isClubbed ? 'Yes' : 'No',
    'Original Zones': (r.originalZoneIds ?? r.zoneIds).join(', '),
    'Locked': r.locked ? 'Yes' : 'No',
    'Warnings': r.safetyWarnings.join(' | '),
  }));

  const stopRows = roster.routes.flatMap((r) => {
    const rows: Array<Record<string, string | number>> = r.stops.map((s) => ({
      'Route Code': r.code,
      'Stop #': String(s.sequence),
      'Planned Time': s.plannedTime,
      'Employee ID': s.employeeId,
      'Employee Name': s.employeeName,
      'Gender': s.gender,
      'Phone': maskEmployeePhones ? maskPhoneNumber(s.phone) : s.phone,
      'Zone': s.zoneName,
      'Pickup / Drop Point': s.address,
      'Distance from/to Academy (km)':
        typeof s.detourOriginKm === 'number' && Number.isFinite(s.detourOriginKm)
          ? s.detourOriginKm
          : calculateDetourDistanceKm(s, roster.direction).km ?? '',
      'Detour (km)': s.detourKm,
      'Detour (min)': s.detourMin,
      'Guard Required': s.escortRequired || r.guard?.required || r.escortNeeded ? 'Yes' : 'No',
      'Guard Name':
        r.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'
          ? 'Vendor to assign'
          : r.guard?.guardName ?? '—',
      'Special Needs': s.specialNeeds ? 'Yes' : 'No',
      'Cab Reg No': r.vehicleRegNo ?? 'Pending',
      'Driver': r.driverName ?? 'Pending',
      'Vendor': r.vendorId ? vendorNamesById[r.vendorId] ?? r.vendorId : 'Unassigned',
    }));

    if (r.guard?.required || r.escortNeeded) {
      rows.unshift({
        'Route Code': r.code,
        'Stop #': 'GUARD',
        'Planned Time': r.guard?.pickupTime || '—',
        'Employee ID': 'GUARD',
        'Employee Name':
          r.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'
            ? 'Guard on board (Vendor to assign)'
            : r.guard?.guardName ??
              (r.guard?.assignmentMode === 'TICKED'
                ? 'Guard on board (Client requested)'
                : 'Guard Required (Unassigned)'),
        'Gender': 'Guard',
        'Phone': r.guard?.guardPhone ?? '—',
        'Zone': 'Guard Stop',
        'Pickup / Drop Point': r.guard?.pickupPoint || '—',
        'Distance from/to Academy (km)': '',
        'Detour (km)': 0,
        'Detour (min)': 0,
        'Guard Required': 'Yes',
        'Guard Name': r.guard?.guardName ?? 'Pending',
        'Special Needs': 'No',
        'Cab Reg No': r.vehicleRegNo ?? 'Pending',
        'Driver': r.driverName ?? 'Pending',
        'Vendor': r.vendorId ? vendorNamesById[r.vendorId] ?? r.vendorId : 'Unassigned',
      });
    }
    return rows;
  });

  const wb = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.json_to_sheet(
    routeSummaryRows.length > 0
      ? routeSummaryRows
      : [{ Info: `${clientName} · ${siteName} · ${shiftName} (${roster.date})` }]
  );
  const wsStops = XLSX.utils.json_to_sheet(
    stopRows.length > 0 ? stopRows : [{ Info: 'No stops generated' }]
  );

  XLSX.utils.book_append_sheet(wb, wsSummary, 'Routes Summary');
  XLSX.utils.book_append_sheet(wb, wsStops, 'Trip Sheet & Stops');

  const filename = `roster_${roster.date}_${roster.direction.toLowerCase()}_${roster.id.slice(-6)}.xlsx`;
  XLSX.writeFile(wb, filename);
}

export function resolveRouteZoneCode(
  route: RosterRecord['routes'][number],
  zones?: Array<{ id: string; code?: string; name?: string }>
): string {
  const zoneById = new Map<string, { code?: string; name?: string }>();
  for (const z of zones ?? []) {
    if (z?.id) zoneById.set(z.id, z);
  }

  const seen = new Set<string>();
  const codes: string[] = [];
  const pushCode = (raw?: string | null) => {
    const clean = (raw ?? '').trim();
    if (!clean) return;
    const key = clean.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    codes.push(clean);
  };

  for (const stop of route.stops ?? []) {
    const z = stop.zoneId ? zoneById.get(stop.zoneId) : undefined;
    pushCode(z?.code || z?.name || stop.zoneId || stop.zoneName);
  }

  if (codes.length === 0) {
    for (const zid of [...(route.zoneIds ?? []), ...(route.originalZoneIds ?? [])]) {
      const z = zoneById.get(zid);
      pushCode(z?.code || z?.name || zid);
    }
  }

  if (codes.length === 0) {
    const primary = route.primaryZoneId ? zoneById.get(route.primaryZoneId) : undefined;
    pushCode(primary?.code || primary?.name || route.primaryZoneId || route.code);
  }

  return codes.join(' / ');
}

export function formatDriverNameAndPhone(route: {
  driverName?: string | null;
  driverPhone?: string | null;
}): string {
  const name = (route.driverName ?? '').trim();
  const phone = (route.driverPhone ?? '').trim();
  if (name && phone) return `${name}\n${phone}`;
  if (name) return name;
  if (phone) return phone;
  return 'Unassigned';
}

export function exportRosterToPdf(params: {
  roster: RosterRecord;
  clientName: string;
  siteName: string;
  shiftName: string;
  vendorNamesById?: Record<string, string>;
  zones?: Array<{ id: string; code?: string; name?: string }>;
}): void {
  const { roster, clientName, siteName, shiftName, zones } = params;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });

  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text('FleetOps — Trip Sheet & Security Desk Manifest', 40, 42);

  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Client: ${clientName}   |   Site: ${siteName}   |   Shift: ${shiftName}   |   Date: ${roster.date}   |   Direction: ${roster.direction}   |   Status: ${roster.status}`,
    40,
    60
  );

  const guardRoutesCount = roster.routes.filter((r) => r.guard?.required || r.escortNeeded).length;
  doc.text(
    `Total Routes: ${roster.routes.length}   |   Total Seats Used: ${roster.routes.reduce(
      (s, r) => s + r.seatsUsed,
      0
    )}   |   Guard-Mandated Routes: ${guardRoutesCount}`,
    40,
    76
  );

  const bodyRows: string[][] = [];
  for (const r of roster.routes) {
    const zoneCode = resolveRouteZoneCode(r, zones);
    const routeZoneLabel = `${zoneCode}${r.isClubbed ? ' (Clubbed)' : ''}`;
    const cabRegLabel = r.vehicleRegNo || r.allocationStatus;
    const driverLabel = formatDriverNameAndPhone(r);
    const guardRequired = Boolean(r.guard?.required || r.escortNeeded);
    const guardLabel = !guardRequired
      ? 'No'
      : r.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'
      ? 'GUARD (Vendor)'
      : r.guard?.guardName
      ? `GUARD: ${r.guard.guardName}`
      : r.guard?.assignmentMode === 'TICKED'
      ? 'Guard on board'
      : 'GUARD REQ';

    if (r.stops.length === 0) {
      bodyRows.push([
        routeZoneLabel,
        r.vehicleTypeName,
        cabRegLabel,
        driverLabel,
        guardLabel,
        '—',
        '—',
        'No stops',
        '—',
        '—',
      ]);
      continue;
    }

    if (guardRequired) {
      bodyRows.push([
        routeZoneLabel,
        `${r.vehicleTypeName} (${r.seatsUsed}/${r.usableSeats})`,
        cabRegLabel,
        driverLabel,
        guardLabel,
        'G',
        r.guard?.pickupTime || '—',
        r.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'
          ? 'Guard (Vendor on-board)'
          : r.guard?.guardName ||
            (r.guard?.assignmentMode === 'TICKED' ? 'Guard on board' : 'Guard Required'),
        'Guard',
        `GUARD STOP: ${r.guard?.pickupPoint || '—'}`,
      ]);
    }

    r.stops.forEach((s, idx) => {
      const firstRow = idx === 0 && !guardRequired;
      bodyRows.push([
        firstRow ? routeZoneLabel : '',
        firstRow ? `${r.vehicleTypeName} (${r.seatsUsed}/${r.usableSeats})` : '',
        firstRow ? cabRegLabel : '',
        firstRow ? driverLabel : '',
        firstRow ? guardLabel : '',
        String(s.sequence),
        s.plannedTime,
        `${s.employeeName} (${s.employeeId})`,
        s.gender,
        `${s.zoneName}: ${s.address}`,
      ]);
    });
  }

  autoTable(doc, {
    startY: 92,
    head: [
      [
        'Route',
        'Vehicle Type',
        'Cab Reg No',
        'Driver Name & No.',
        'Guard',
        '#',
        'Time',
        'Employee / Guard',
        'Role/Sex',
        'Zone & Stop Point',
      ],
    ],
    body: bodyRows,
    styles: {
      fontSize: 7.5,
      cellPadding: 4,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: 255,
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 72, fontStyle: 'bold' },
      1: { cellWidth: 68 },
      2: { cellWidth: 70 },
      3: { cellWidth: 95 },
      4: { cellWidth: 52 },
      5: { cellWidth: 20, halign: 'center' },
      6: { cellWidth: 36, halign: 'center' },
      7: { cellWidth: 105 },
      8: { cellWidth: 42 },
      9: { cellWidth: 190 },
    },
  });

  const filename = `trip_sheet_${roster.date}_${roster.direction.toLowerCase()}_${roster.id.slice(-6)}.pdf`;
  doc.save(filename);
}

// ---------------------------------------------------------------------------
// STEP R5: Styled cab-and-driver roster Excel exports (single 3-sheet & daily 5-sheet)
// ---------------------------------------------------------------------------
export {
  buildDailyRosterWorkbook,
  buildRosterExportFilename,
  buildSingleRosterWorkbook,
  filterRoutesForScope,
  formatDateDDMMYYYY,
  formatGeneratedAt,
  formatTimeHHmm,
  isRouteAssigned,
  sanitizeFileSegment,
  snapshotFromRosterRecord,
} from './rosterExportWorkbook';
export type {
  DailyRosterExportBuildOptions,
  ExportSheetStats,
  RosterExportBuildOptions,
  RosterExportSnapshot,
  RosterExportUserScope,
  RosterWorkbookResult,
} from './rosterExportWorkbook';

async function triggerWorkbookDownload(
  workbook: import('exceljs').Workbook,
  filename: string
): Promise<void> {
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadSingleRosterExcel(
  options: RosterExportBuildOptions
): Promise<{ filename: string; stats: ExportSheetStats }> {
  const { workbook, filename, stats } = await buildSingleRosterWorkbook(options);
  await triggerWorkbookDownload(workbook, filename);
  return { filename, stats };
}

export async function downloadDailyRosterExcel(
  options: DailyRosterExportBuildOptions
): Promise<{ filename: string; stats: ExportSheetStats }> {
  const { workbook, filename, stats } = await buildDailyRosterWorkbook(options);
  await triggerWorkbookDownload(workbook, filename);
  return { filename, stats };
}

