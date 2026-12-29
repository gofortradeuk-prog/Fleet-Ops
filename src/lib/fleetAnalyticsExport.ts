import * as XLSX from 'xlsx';
import type { FleetAnalyticsFilters, FleetAnalyticsResult } from './fleetAnalyticsEngine';

function safeDateRangeTag(filters: FleetAnalyticsFilters): string {
  return `${filters.fromDate || 'start'}_to_${filters.toDate || 'end'}`;
}

export function exportUtilizationSummaryExcel(
  data: FleetAnalyticsResult,
  filters: FleetAnalyticsFilters
): void {
  const wb = XLSX.utils.book_new();
  const rows: Array<Array<string | number>> = [
    ['FleetOps — Cab Utilization Summary Report'],
    [`Period: ${filters.fromDate} to ${filters.toDate}`, `Active Cabs Evaluated: ${data.kpis.activeCabsEvaluated}`, `Fleet Utilization: ${data.kpis.fleetUtilizationPct}%`, `Idle Cab-Days: ${data.kpis.idleCabDays}`],
    [],
    [
      'Reg No',
      'Vehicle Type',
      'Vendor',
      'Default Driver',
      'Driver Phone',
      'Compliance',
      'Total Trips',
      'Completed',
      'Cancelled',
      'No-show',
      'Pickup Trips',
      'Drop Trips',
      'Total KM',
      'Avg KM/Trip',
      'Academy Detour KM',
      'Seats Carried',
      'Utilized Days',
      'Idle Days',
      'Total Days',
      'Utilization %',
      'Status',
      'Last Trip Date',
      'Days Since Last Trip',
    ],
  ];

  for (const c of data.cabUtilization) {
    rows.push([
      c.regNo,
      c.vehicleTypeName,
      c.vendorName,
      c.driverName,
      c.driverPhone,
      c.complianceStatus,
      c.totalTrips,
      c.completedTrips,
      c.cancelledTrips,
      c.noShowTrips,
      c.pickupTrips,
      c.dropTrips,
      c.totalKm,
      c.avgKmPerTrip,
      c.academyDetourKmTotal,
      c.seatsCarried,
      c.utilizedDays,
      c.idleDays,
      c.totalDays,
      c.utilizationPct,
      c.band,
      c.lastTripDate ?? 'Never',
      c.daysSinceLastTrip ?? '—',
    ]);
  }

  // Grand Totals row
  rows.push([
    'GRAND TOTAL',
    '',
    '',
    '',
    '',
    '',
    data.cabUtilization.reduce((s, c) => s + c.totalTrips, 0),
    data.cabUtilization.reduce((s, c) => s + c.completedTrips, 0),
    data.cabUtilization.reduce((s, c) => s + c.cancelledTrips, 0),
    data.cabUtilization.reduce((s, c) => s + c.noShowTrips, 0),
    data.cabUtilization.reduce((s, c) => s + c.pickupTrips, 0),
    data.cabUtilization.reduce((s, c) => s + c.dropTrips, 0),
    Math.round(data.cabUtilization.reduce((s, c) => s + c.totalKm, 0) * 10) / 10,
    data.kpis.avgKmPerTrip,
    Math.round(data.cabUtilization.reduce((s, c) => s + c.academyDetourKmTotal, 0) * 10) / 10,
    data.cabUtilization.reduce((s, c) => s + c.seatsCarried, 0),
    data.cabUtilization.reduce((s, c) => s + c.utilizedDays, 0),
    data.idleCabs.length > 0 ? data.kpis.idleCabDays : data.cabUtilization.reduce((s, c) => s + c.idleDays, 0),
    data.kpis.totalCabDays,
    data.kpis.fleetUtilizationPct,
    '',
    '',
    '',
  ]);

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 15 }, { wch: 14 }, { wch: 22 }, { wch: 20 }, { wch: 14 }, { wch: 16 },
    { wch: 11 }, { wch: 11 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 10 },
    { wch: 10 }, { wch: 12 }, { wch: 16 }, { wch: 13 }, { wch: 13 }, { wch: 10 },
    { wch: 10 }, { wch: 13 }, { wch: 10 }, { wch: 14 }, { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Utilization_Summary');
  XLSX.writeFile(wb, `cab_utilization_summary_${safeDateRangeTag(filters)}.xlsx`);
}

export function exportDateWiseUtilizationExcel(
  data: FleetAnalyticsResult,
  filters: FleetAnalyticsFilters
): void {
  const wb = XLSX.utils.book_new();
  const header: string[] = [
    'Reg No',
    'Vehicle Type',
    'Vendor',
    'Total Trips',
    'Utilized Days',
    'Idle Days',
    'Utilization %',
    ...data.dateList,
  ];
  const rows: Array<Array<string | number>> = [header];

  for (const row of data.dateWiseMatrix) {
    rows.push([
      row.regNo,
      row.vehicleTypeName,
      row.vendorName,
      row.totalTrips,
      row.utilizedDays,
      row.idleDays,
      row.utilizationPct,
      ...data.dateList.map((d) => row.cells[d]?.trips ?? 0),
    ]);
  }

  const totalsRow: Array<string | number> = [
    'DAILY TOTAL TRIPS',
    '',
    '',
    data.dateWiseMatrix.reduce((s, r) => s + r.totalTrips, 0),
    '',
    '',
    data.kpis.fleetUtilizationPct,
    ...data.dateList.map((d) => data.dailyTrips.find((dt) => dt.date === d)?.total ?? 0),
  ];
  rows.push(totalsRow);

  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Utilization_DateWise');
  XLSX.writeFile(wb, `cab_utilization_datewise_${safeDateRangeTag(filters)}.xlsx`);
}

export function exportIdleCabsExcel(
  data: FleetAnalyticsResult,
  filters: FleetAnalyticsFilters
): void {
  const wb = XLSX.utils.book_new();
  const rows: Array<Array<string | number>> = [
    ['FleetOps — Not Utilized (Idle) Active Cabs Report'],
    [`Period: ${filters.fromDate} to ${filters.toDate}`, `Idle Cabs: ${data.idleCabs.length}`, `Active Cabs Evaluated: ${data.kpis.activeCabsEvaluated}`],
    [],
    ['Reg No', 'Vehicle Type', 'Vendor', 'Default Driver', 'Driver Phone', 'Compliance', 'Last Trip Date', 'Days Since Last Trip', 'Idle Days in Period'],
  ];
  for (const c of data.idleCabs) {
    rows.push([
      c.regNo,
      c.vehicleTypeName,
      c.vendorName,
      c.driverName,
      c.driverPhone,
      c.complianceStatus,
      c.lastTripDate ?? 'Never',
      c.daysSinceLastTrip ?? '—',
      c.idleDays,
    ]);
  }
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 15 }, { wch: 14 }, { wch: 24 }, { wch: 20 }, { wch: 14 }, { wch: 16 }, { wch: 14 }, { wch: 20 }, { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Not_Utilized_Cabs');
  XLSX.writeFile(wb, `not_utilized_cabs_${safeDateRangeTag(filters)}.xlsx`);
}

export function exportTripCountSummaryExcel(
  data: FleetAnalyticsResult,
  filters: FleetAnalyticsFilters
): void {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Daily Trip Count Summary
  const dailySheetRows: Array<Array<string | number>> = [
    ['Date', 'Total Trips', 'Completed', 'Active / Scheduled', 'Cancelled', 'No-show', 'Cab Not Assigned', 'Pickup', 'Drop', 'Total KM', 'Seats Carried', 'Active Cabs', 'Utilization %'],
    ...data.dailyTrips.map((d) => [
      d.date,
      d.total,
      d.completed,
      d.active,
      d.cancelled,
      d.noShow,
      d.unassigned,
      d.pickup,
      d.drop,
      d.totalKm,
      d.seatsCarried,
      d.activeCabs,
      d.utilizationPct,
    ]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(dailySheetRows), 'Daily_Trip_Count');

  // Sheet 2: Detailed Trips
  const detailRows: Array<Array<string | number>> = [
    ['Date', 'Route Code', 'Direction', 'Shift Time', 'Status', 'Cab Reg No', 'Driver', 'Vendor', 'Seats', 'Trip KM', 'Academy Detour KM'],
    ...data.tripDetails.map((t) => [
      t.date,
      t.routeCode,
      t.direction,
      t.shiftTime,
      t.status,
      t.vehicleRegNo,
      t.driverName,
      t.vendorName,
      t.seatsUsed,
      t.km,
      t.academyDetourKm,
    ]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(detailRows), 'Detailed_Trips');

  // Sheet 3: Driver Trip Count
  const drvRows: Array<Array<string | number>> = [
    ['Driver Name', 'Phone', 'Vendor', 'Trips', 'Completed', 'Cancelled', 'No-show', 'Active Days', 'Total KM', 'On-Time %'],
    ...data.driverLeaderboard.map((d) => [
      d.driverName,
      d.driverPhone,
      d.vendorName,
      d.trips,
      d.completed,
      d.cancelled,
      d.noShow,
      d.activeDays,
      d.totalKm,
      d.onTimePct ?? '—',
    ]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(drvRows), 'Driver_Trip_Count');

  XLSX.writeFile(wb, `trip_analytics_summary_${safeDateRangeTag(filters)}.xlsx`);
}

export function exportExpiryAlertsExcel(
  data: FleetAnalyticsResult,
  filters: FleetAnalyticsFilters
): void {
  const wb = XLSX.utils.book_new();
  const rows: Array<Array<string | number>> = [
    ['Entity Type', 'Entity', 'Vendor', 'Document Type', 'Document Number', 'Expiry Date', 'Days Remaining', 'Bucket', 'Status'],
    ...data.expiryDocs.map((d) => [
      d.entityType,
      d.entityLabel,
      d.vendorName,
      d.docType,
      d.docNumber,
      d.expiryDate ?? '—',
      d.daysRemaining ?? '—',
      d.bucket,
      d.status,
    ]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 12 }, { wch: 20 }, { wch: 22 }, { wch: 24 }, { wch: 20 }, { wch: 13 }, { wch: 15 }, { wch: 12 }, { wch: 14 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Expiry_Alerts');
  XLSX.writeFile(wb, `expiry_alerts_report_${safeDateRangeTag(filters)}.xlsx`);
}
