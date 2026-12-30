import * as XLSX from 'xlsx';
import type { DailyRosterBillingResult } from './dailyRosterBilling';

export type DailyBillingSheetScope = 'ALL' | 'CLIENT' | 'VENDOR' | 'SUB_VENDOR' | 'ATTACH_CAB';

function sanitizeFilePart(val: string): string {
  return (val || 'roster').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40);
}

function buildClientRows(data: DailyRosterBillingResult): Array<Array<string | number>> {
  const rows: Array<Array<string | number>> = [
    ['FleetOps — Daily Client Billing Sheet'],
    [`Date(s): ${data.dateLabel}`, `Rosters: ${data.rosterCount}`, `Routes: ${data.routeCount}`, `Total Billable (₹): ${data.totals.clientTotal}`],
    [],
    [
      'Date',
      'Direction',
      'Shift',
      'Route',
      'Client',
      'Zone Code',
      'Zone Name',
      'Vehicle Type',
      'Cab Reg No',
      'Driver',
      'Seats',
      'Clubbed',
      'Guard',
      'Billing KM',
      'Pricing Mode',
      'Rate Card',
      'Base Rate (₹)',
      'Guard (₹)',
      'Night (₹)',
      'Total Billable (₹)',
      'Status / Note',
    ],
  ];

  for (const l of data.lines) {
    rows.push([
      l.rosterDate,
      l.direction,
      l.shiftTime,
      l.routeCode,
      l.clientName,
      l.zoneCode,
      l.zoneName,
      l.vehicleTypeName,
      l.vehicleRegNo,
      l.driverName,
      l.seatsUsed,
      l.isClubbed ? 'Yes' : 'No',
      l.escortNeeded ? 'Yes' : 'No',
      l.billingKm,
      l.client.pricingMode,
      l.client.rateCardName || '—',
      l.client.baseRate,
      l.client.guardCharge,
      l.client.nightCharge,
      l.client.total,
      l.client.found ? 'Priced' : l.client.reason || 'Rate Missing',
    ]);
  }

  rows.push([
    'TOTAL', '', '', '', '', '', '', '', '', '',
    data.totals.totalSeats, '', '',
    data.totals.totalBillingKm, '', '',
    data.totals.clientBase,
    data.totals.clientGuard,
    data.totals.clientNight,
    data.totals.clientTotal,
    data.totals.clientMissingRates > 0 ? `${data.totals.clientMissingRates} missing` : 'Complete',
  ]);
  return rows;
}

function buildVendorRows(data: DailyRosterBillingResult): Array<Array<string | number>> {
  const vendorLines = data.lines.filter((l) => Boolean(l.vendorId));
  const rows: Array<Array<string | number>> = [
    ['FleetOps — Daily Vendor Billing Sheet'],
    [`Date(s): ${data.dateLabel}`, `Routes with Vendor: ${vendorLines.length}`, `Total Payable (₹): ${data.totals.vendorTotal}`],
    [],
    [
      'Date',
      'Direction',
      'Shift',
      'Route',
      'Vendor',
      'Zone Code',
      'Zone Name',
      'Vehicle Type',
      'Cab Reg No',
      'Driver',
      'Seats',
      'Guard',
      'Billing KM',
      'Pricing Mode',
      'Rate Card',
      'Base Rate (₹)',
      'Guard (₹)',
      'Night (₹)',
      'Total Payable (₹)',
      'Status / Note',
    ],
  ];

  for (const l of vendorLines) {
    rows.push([
      l.rosterDate,
      l.direction,
      l.shiftTime,
      l.routeCode,
      l.vendorName,
      l.zoneCode,
      l.zoneName,
      l.vehicleTypeName,
      l.vehicleRegNo,
      l.driverName,
      l.seatsUsed,
      l.escortNeeded ? 'Yes' : 'No',
      l.billingKm,
      l.vendor.pricingMode,
      l.vendor.rateCardName || '—',
      l.vendor.baseRate,
      l.vendor.guardCharge,
      l.vendor.nightCharge,
      l.vendor.total,
      l.vendor.found ? 'Priced' : l.vendor.reason || 'Rate Missing',
    ]);
  }

  rows.push([
    'TOTAL', '', '', '', '', '', '', '', '', '',
    vendorLines.reduce((s, l) => s + l.seatsUsed, 0),
    '',
    Math.round(vendorLines.reduce((s, l) => s + l.billingKm, 0) * 100) / 100,
    '', '',
    data.totals.vendorBase,
    data.totals.vendorGuard,
    data.totals.vendorNight,
    data.totals.vendorTotal,
    data.totals.vendorMissingRates > 0 ? `${data.totals.vendorMissingRates} missing` : 'Complete',
  ]);
  return rows;
}

function buildSubVendorRows(data: DailyRosterBillingResult): Array<Array<string | number>> {
  const subLines = data.lines.filter((l) => Boolean(l.subVendorId));
  const rows: Array<Array<string | number>> = [
    ['FleetOps — Daily Sub-Vendor Billing Sheet'],
    [`Date(s): ${data.dateLabel}`, `Routes with Sub-Vendor: ${subLines.length}`, `Total Payable (₹): ${data.totals.subVendorTotal}`],
    [],
    [
      'Date',
      'Direction',
      'Shift',
      'Route',
      'Parent Vendor',
      'Sub-Vendor',
      'Zone Code',
      'Zone Name',
      'Vehicle Type',
      'Cab Reg No',
      'Driver',
      'Seats',
      'Guard',
      'Billing KM',
      'Pricing Mode',
      'Rate Card',
      'Base Rate (₹)',
      'Guard (₹)',
      'Night (₹)',
      'Total Payable (₹)',
      'Status / Note',
    ],
  ];

  for (const l of subLines) {
    rows.push([
      l.rosterDate,
      l.direction,
      l.shiftTime,
      l.routeCode,
      l.vendorName,
      l.subVendorName,
      l.zoneCode,
      l.zoneName,
      l.vehicleTypeName,
      l.vehicleRegNo,
      l.driverName,
      l.seatsUsed,
      l.escortNeeded ? 'Yes' : 'No',
      l.billingKm,
      l.subVendor.pricingMode,
      l.subVendor.rateCardName || '—',
      l.subVendor.baseRate,
      l.subVendor.guardCharge,
      l.subVendor.nightCharge,
      l.subVendor.total,
      l.subVendor.found ? 'Priced' : l.subVendor.reason || 'Rate Missing',
    ]);
  }

  rows.push([
    'TOTAL', '', '', '', '', '', '', '', '', '', '',
    subLines.reduce((s, l) => s + l.seatsUsed, 0),
    '',
    Math.round(subLines.reduce((s, l) => s + l.billingKm, 0) * 100) / 100,
    '', '',
    data.totals.subVendorBase,
    data.totals.subVendorGuard,
    data.totals.subVendorNight,
    data.totals.subVendorTotal,
    data.totals.subVendorMissingRates > 0 ? `${data.totals.subVendorMissingRates} missing` : 'Complete',
  ]);
  return rows;
}

function buildAttachCabRows(data: DailyRosterBillingResult): Array<Array<string | number>> {
  const attachLines = data.lines.filter((l) => l.isAttachedCab);
  const rows: Array<Array<string | number>> = [
    ['FleetOps — Daily Attach Cab Billing Sheet'],
    [`Date(s): ${data.dateLabel}`, `Attach Cab Routes: ${attachLines.length}`, `Total Payable (₹): ${data.totals.attachCabTotal}`],
    [],
    [
      'Date',
      'Direction',
      'Shift',
      'Route',
      'Cab Reg No',
      'Attach Cab Owner',
      'Parent Vendor',
      'Zone Code',
      'Zone Name',
      'Vehicle Type',
      'Driver',
      'Seats',
      'Guard',
      'Billing KM',
      'Pricing Mode',
      'Rate Card',
      'Base Rate (₹)',
      'Guard (₹)',
      'Night (₹)',
      'Total Payable (₹)',
      'Status / Note',
    ],
  ];

  for (const l of attachLines) {
    rows.push([
      l.rosterDate,
      l.direction,
      l.shiftTime,
      l.routeCode,
      l.vehicleRegNo,
      l.attachCabOwnerName || '—',
      l.vendorName,
      l.zoneCode,
      l.zoneName,
      l.vehicleTypeName,
      l.driverName,
      l.seatsUsed,
      l.escortNeeded ? 'Yes' : 'No',
      l.billingKm,
      l.attachCab.pricingMode,
      l.attachCab.rateCardName || '—',
      l.attachCab.baseRate,
      l.attachCab.guardCharge,
      l.attachCab.nightCharge,
      l.attachCab.total,
      l.attachCab.found ? 'Priced' : l.attachCab.reason || 'Rate Missing',
    ]);
  }

  rows.push([
    'TOTAL', '', '', '', '', '', '', '', '', '', '',
    attachLines.reduce((s, l) => s + l.seatsUsed, 0),
    '',
    Math.round(attachLines.reduce((s, l) => s + l.billingKm, 0) * 100) / 100,
    '', '',
    data.totals.attachCabBase,
    data.totals.attachCabGuard,
    data.totals.attachCabNight,
    data.totals.attachCabTotal,
    data.totals.attachCabMissingRates > 0 ? `${data.totals.attachCabMissingRates} missing` : 'Complete',
  ]);
  return rows;
}

function buildSummaryRows(
  data: DailyRosterBillingResult,
  allowed: { client: boolean; vendor: boolean; subVendor: boolean; attachCab: boolean }
): Array<Array<string | number>> {
  const rows: Array<Array<string | number>> = [
    ['FleetOps — Daily Roster Billing Summary'],
    [`Date(s): ${data.dateLabel}`, `Rosters: ${data.rosterCount}`, `Total Routes: ${data.routeCount}`, `Total Billing KM: ${data.totals.totalBillingKm}`],
    [],
    ['Party Type', 'Party Name', 'Routes', 'Priced', 'Missing Rates', 'Billing KM', 'Base (₹)', 'Guard (₹)', 'Night (₹)', 'Total (₹)'],
  ];

  const pushGroup = (list: typeof data.clientSummaries) => {
    for (const s of list) {
      rows.push([
        s.partyType,
        s.partyName,
        s.routeCount,
        s.pricedRoutes,
        s.missingRateRoutes,
        s.totalKm,
        s.baseTotal,
        s.guardTotal,
        s.nightTotal,
        s.grandTotal,
      ]);
    }
  };

  if (allowed.client) pushGroup(data.clientSummaries);
  if (allowed.vendor) pushGroup(data.vendorSummaries);
  if (allowed.subVendor) pushGroup(data.subVendorSummaries);
  if (allowed.attachCab) pushGroup(data.attachCabSummaries);

  if (allowed.client && allowed.vendor) {
    rows.push([]);
    rows.push([
      'Grand Summary',
      'Client Billable (₹)',
      'Vendor Payable (₹)',
      'Sub-Vendor Payable (₹)',
      'Attach Cab Payable (₹)',
      'Gross Margin (₹)',
      'Margin %',
    ]);
    rows.push([
      data.dateLabel,
      data.totals.clientTotal,
      data.totals.vendorTotal,
      data.totals.subVendorTotal,
      data.totals.attachCabTotal,
      data.totals.grossMargin,
      `${data.totals.marginPct}%`,
    ]);
  }
  return rows;
}

export function exportDailyBillingSheetExcel(params: {
  data: DailyRosterBillingResult;
  scope: DailyBillingSheetScope;
  orgType: 'platform' | 'client' | 'vendor' | 'subvendor';
}): void {
  const { data, scope, orgType } = params;
  const allowClient = orgType === 'platform' || orgType === 'client';
  const allowVendor = orgType === 'platform' || orgType === 'vendor';
  const allowSubVendor = orgType === 'platform' || orgType === 'vendor' || orgType === 'subvendor';
  const allowAttachCab = orgType === 'platform' || orgType === 'vendor';

  const wb = XLSX.utils.book_new();
  const tag = sanitizeFilePart(data.dateLabel);

  if (scope === 'ALL') {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet(
        buildSummaryRows(data, {
          client: allowClient,
          vendor: allowVendor,
          subVendor: allowSubVendor,
          attachCab: allowAttachCab,
        })
      ),
      'Summary'
    );
    if (allowClient) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildClientRows(data)), 'Client_Billing');
    }
    if (allowVendor) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildVendorRows(data)), 'Vendor_Billing');
    }
    if (allowSubVendor) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildSubVendorRows(data)), 'SubVendor_Billing');
    }
    if (allowAttachCab) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildAttachCabRows(data)), 'AttachCab_Billing');
    }
    XLSX.writeFile(wb, `daily_billing_sheet_${tag}.xlsx`);
    return;
  }

  if (scope === 'CLIENT' && allowClient) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildClientRows(data)), 'Client_Billing');
    XLSX.writeFile(wb, `daily_client_billing_${tag}.xlsx`);
  } else if (scope === 'VENDOR' && allowVendor) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildVendorRows(data)), 'Vendor_Billing');
    XLSX.writeFile(wb, `daily_vendor_billing_${tag}.xlsx`);
  } else if (scope === 'SUB_VENDOR' && allowSubVendor) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildSubVendorRows(data)), 'SubVendor_Billing');
    XLSX.writeFile(wb, `daily_subvendor_billing_${tag}.xlsx`);
  } else if (scope === 'ATTACH_CAB' && allowAttachCab) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildAttachCabRows(data)), 'AttachCab_Billing');
    XLSX.writeFile(wb, `daily_attach_cab_billing_${tag}.xlsx`);
  }
}
