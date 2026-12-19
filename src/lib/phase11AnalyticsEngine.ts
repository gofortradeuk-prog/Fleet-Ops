import { computeTripGuardAmounts } from './rateResolver';
import { evaluateTripThreeWay } from './billingMath';
import { buildCabWiseBillingPortfolio } from './cabBillingEngine';
import { mergeGuardRules } from './rosterEngine';
import { buildCabIdleAndDeadKmReport } from '../services/controlDesk.service';
import { diffDaysFromToday, isDocExpiredStatus } from '../services/compliance.service';
import { getPlusDaysIso, getTodayIso } from '../services/fleet.service';
import { maskPhoneNumber } from '../services/employees.service';
import { buildRosterCoverageReports } from '../services/messaging.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../types/auth';
import type { InvoiceRecord } from '../types/billing';
import type {
  CabStatusRecord,
  DriverDutyLogRecord,
  DriverRecord,
  FreeCabEventRecord,
  VehicleRecord,
} from '../types/fleet';
import type { AlertRecord } from '../types/guard';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../types/masters';
import type { MessageRecord } from '../types/messaging';
import type { RateCardRecord } from '../types/rateCard';
import type {
  AdminDashboardMetrics,
  BuiltReportDataset,
  ClientDashboardMetrics,
  ReportFilterState,
  ReportKey,
  VendorDashboardMetrics,
} from '../types/reports';
import type { RosterConfigRecord, RosterRecord, TripRecord } from '../types/roster';
import type { CabDeductionRecord, TaxiDeploymentRecord } from '../types/taxi';
import type { VendorDocumentRecord } from '../types/vendor';

export interface ReportsSourceBundle {
  user: UserRecord;
  trips: TripRecord[];
  rosters: RosterRecord[];
  clients: ClientRecord[];
  sites: SiteRecord[];
  zones: ZoneRecord[];
  shifts: ShiftRecord[];
  vehicleTypes: VehicleTypeRecord[];
  vendors: VendorRecord[];
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  documents: VendorDocumentRecord[];
  alerts: AlertRecord[];
  cabStatuses: CabStatusRecord[];
  freeCabEvents: FreeCabEventRecord[];
  dutyLogs: DriverDutyLogRecord[];
  taxiDeployments: TaxiDeploymentRecord[];
  cabDeductions: CabDeductionRecord[];
  messages: MessageRecord[];
  invoices: InvoiceRecord[];
  rateCards: RateCardRecord[];
  configsMap: Map<string, RosterConfigRecord>;
  phoneMasking: boolean;
}

export interface ReportCatalogItem {
  key: ReportKey;
  category:
    | 'OPS_TRIPS'
    | 'FLEET_COMPLIANCE'
    | 'TRACKING_SLA'
    | 'SECURITY_COMMS'
    | 'CAB_BILLING'
    | 'FINANCIAL_BILLING';
  title: string;
  shortDesc: string;
  allowedOrgTypes: Array<'platform' | 'client' | 'vendor' | 'subvendor'>;
  requiresBillingPerm?: boolean;
}

export const REPORT_CATEGORIES: Array<{
  id: ReportCatalogItem['category'];
  label: string;
}> = [
  { id: 'OPS_TRIPS', label: 'Operations & Trips' },
  { id: 'FLEET_COMPLIANCE', label: 'Fleet, Vendors & Compliance' },
  { id: 'TRACKING_SLA', label: 'Live Tracking, Duty & SLA' },
  { id: 'SECURITY_COMMS', label: 'Guard, Taxi, Messaging & Clubbing' },
  { id: 'CAB_BILLING', label: 'Cab-Wise Analytics' },
  { id: 'FINANCIAL_BILLING', label: 'Financial, GST, TDS & Margin' },
];

export const REPORT_CATALOG: ReportCatalogItem[] = [
  {
    key: 'TRIP_REPORT',
    category: 'OPS_TRIPS',
    title: 'Trip Report',
    shortDesc: 'Planned vs executed trips, KM, closure, and billing status',
    allowedOrgTypes: ['platform', 'client', 'vendor', 'subvendor'],
  },
  {
    key: 'ROSTER_REPORT',
    category: 'OPS_TRIPS',
    title: 'Roster Report',
    shortDesc: 'Published & draft rosters, route counts, employees, shortfalls',
    allowedOrgTypes: ['platform', 'client', 'vendor', 'subvendor'],
  },
  {
    key: 'EMPLOYEE_TRIP_REPORT',
    category: 'OPS_TRIPS',
    title: 'Employee-Wise Trip Report',
    shortDesc: 'Per-employee pickup/drop stops, boarding, OTP, and delay log',
    allowedOrgTypes: ['platform', 'client', 'vendor', 'subvendor'],
  },
  {
    key: 'NO_SHOW_CANCEL_REPORT',
    category: 'OPS_TRIPS',
    title: 'No-Show & Cancellation Report',
    shortDesc: 'Employee no-shows, driver no-shows, and cancelled trips',
    allowedOrgTypes: ['platform', 'client', 'vendor', 'subvendor'],
  },
  {
    key: 'DELAY_OTP_REPORT',
    category: 'OPS_TRIPS',
    title: 'Delay & OTP Compliance Report',
    shortDesc: 'Stop delays, on-time SLA %, and employee boarding OTP verification',
    allowedOrgTypes: ['platform', 'client', 'vendor', 'subvendor'],
  },
  {
    key: 'FLEET_UTILISATION_REPORT',
    category: 'FLEET_COMPLIANCE',
    title: 'Fleet Utilisation Report',
    shortDesc: 'Trips per vehicle, KM per vehicle, idle vehicles, seat utilisation %',
    allowedOrgTypes: ['platform', 'client', 'vendor', 'subvendor'],
  },
  {
    key: 'VENDOR_PERFORMANCE_REPORT',
    category: 'FLEET_COMPLIANCE',
    title: 'Vendor Performance Report',
    shortDesc: 'Vendor trips, completion %, on-time %, taxi incidents, compliance',
    allowedOrgTypes: ['platform', 'vendor'],
  },
  {
    key: 'SUBVENDOR_PERFORMANCE_REPORT',
    category: 'FLEET_COMPLIANCE',
    title: 'Sub-Vendor Performance Report',
    shortDesc: 'Sub-vendor execution SLA, deductions, and compliance breakdown',
    allowedOrgTypes: ['platform', 'vendor', 'subvendor'],
  },
  {
    key: 'COMPLIANCE_REPORT',
    category: 'FLEET_COMPLIANCE',
    title: 'Compliance Expiry & Exceptions',
    shortDesc: 'Expired & expiring documents across vehicles, drivers, and vendors',
    allowedOrgTypes: ['platform', 'vendor', 'subvendor'],
  },
  {
    key: 'GPS_TRACKING_REPORT',
    category: 'TRACKING_SLA',
    title: 'Live Tracking & GPS Exceptions',
    shortDesc: 'GPS exceptions, planned vs GPS vs odometer KM, overspeed, SOS, deviation',
    allowedOrgTypes: ['platform', 'client', 'vendor', 'subvendor'],
  },
  {
    key: 'DRIVER_ACCEPTANCE_DUTY_REPORT',
    category: 'TRACKING_SLA',
    title: 'Driver Acceptance & Duty Hours',
    shortDesc: 'Driver accept/reject latency plus daily duty hours per driver and cab',
    allowedOrgTypes: ['platform', 'vendor', 'subvendor'],
  },
  {
    key: 'CAB_IDLE_DEADKM_SLA_REPORT',
    category: 'TRACKING_SLA',
    title: 'Cab Idle, Dead Km & Supervisor SLA',
    shortDesc: 'Duty Complete -> Acknowledge -> Re-allocate latency, idle min & dead km',
    allowedOrgTypes: ['platform', 'vendor', 'subvendor'],
  },
  {
    key: 'GUARD_ROUTE_REPORT',
    category: 'SECURITY_COMMS',
    title: 'Guard Route Report',
    shortDesc: 'Guard routes, boarding verification, overrides, and guard billing',
    allowedOrgTypes: ['platform', 'client', 'vendor', 'subvendor'],
  },
  {
    key: 'TAXI_REPLACEMENT_REPORT',
    category: 'SECURITY_COMMS',
    title: 'Taxi Replacements & Repeat Offenders',
    shortDesc: 'External taxi cost, cab deductions, recovered amount & repeat offenders',
    allowedOrgTypes: ['platform', 'vendor', 'subvendor'],
  },
  {
    key: 'MESSAGING_REPORT',
    category: 'SECURITY_COMMS',
    title: 'Messaging Dispatch Report',
    shortDesc: 'Prepared, sent, skipped/invalid messages per roster & sender breakdown',
    allowedOrgTypes: ['platform', 'client', 'vendor', 'subvendor'],
  },
  {
    key: 'CLUBBING_REPORT',
    category: 'SECURITY_COMMS',
    title: 'Route Clubbing & Cabs Saved',
    shortDesc: 'Routes clubbed, cabs saved, seat utilisation lift & KM savings',
    allowedOrgTypes: ['platform', 'client', 'vendor'],
  },
  {
    key: 'CAB_STATEMENT_REPORT',
    category: 'CAB_BILLING',
    title: 'Cab-Wise Statement Summary',
    shortDesc: 'Cab trips ex-guard + guard charges - penalties - taxi deductions = net',
    allowedOrgTypes: ['platform', 'vendor', 'subvendor'],
    requiresBillingPerm: true,
  },
  {
    key: 'CAB_PROFITABILITY_REPORT',
    category: 'CAB_BILLING',
    title: 'Cab Profitability Report',
    shortDesc: 'Per-cab Client Revenue vs Owner Payable Cost, Gross Margin ₹ and %',
    allowedOrgTypes: ['platform'],
    requiresBillingPerm: true,
  },
  {
    key: 'CAB_ALLOC_VS_OPERATED_REPORT',
    category: 'CAB_BILLING',
    title: 'Cab Utilisation: Allocated vs Operated vs Billed',
    shortDesc: 'Duty days, idle days, trips/day, seat util % and trip leak audit',
    allowedOrgTypes: ['platform', 'vendor', 'subvendor'],
    requiresBillingPerm: true,
  },
  {
    key: 'CLIENT_BILLING_REPORT',
    category: 'FINANCIAL_BILLING',
    title: 'Client-Wise Billing Report',
    shortDesc: 'Client invoices, taxable subtotal, GST, grand total, paid & balance',
    allowedOrgTypes: ['platform', 'client'],
    requiresBillingPerm: true,
  },
  {
    key: 'VENDOR_PAYABLE_REPORT',
    category: 'FINANCIAL_BILLING',
    title: 'Vendor Payable Report',
    shortDesc: 'Primary vendor statements, deductions, TDS, net payable & balance',
    allowedOrgTypes: ['platform', 'vendor'],
    requiresBillingPerm: true,
  },
  {
    key: 'SUBVENDOR_PAYABLE_REPORT',
    category: 'FINANCIAL_BILLING',
    title: 'Sub-Vendor Payable Report',
    shortDesc: 'Sub-vendor statements under parent vendors, deductions & payouts',
    allowedOrgTypes: ['platform', 'vendor', 'subvendor'],
    requiresBillingPerm: true,
  },
  {
    key: 'ZONE_REVENUE_REPORT',
    category: 'FINANCIAL_BILLING',
    title: 'Zone-Wise Revenue & Trip Spend',
    shortDesc: 'Zone breakdown of billable trips, KM, and revenue / spend',
    allowedOrgTypes: ['platform', 'client'],
    requiresBillingPerm: true,
  },
  {
    key: 'MARGIN_REPORT',
    category: 'FINANCIAL_BILLING',
    title: 'Margin Report (Client vs Vendor vs Sub-Vendor)',
    shortDesc: 'Three-way trip margin analysis by client and vendor',
    allowedOrgTypes: ['platform'],
    requiresBillingPerm: true,
  },
  {
    key: 'OUTSTANDING_AGEING_REPORT',
    category: 'FINANCIAL_BILLING',
    title: 'Outstanding & Ageing Report',
    shortDesc: 'Open receivables/payables bucketed into Current, 0-30, 31-60, 61-90, 90+',
    allowedOrgTypes: ['platform', 'client', 'vendor', 'subvendor'],
    requiresBillingPerm: true,
  },
  {
    key: 'GST_REPORT',
    category: 'FINANCIAL_BILLING',
    title: 'GST Tax Register Report',
    shortDesc: 'Intra-state (CGST + SGST) vs Inter-state (IGST) tax breakdown',
    allowedOrgTypes: ['platform', 'client', 'vendor', 'subvendor'],
    requiresBillingPerm: true,
  },
  {
    key: 'TDS_REPORT',
    category: 'FINANCIAL_BILLING',
    title: 'TDS Deduction Report',
    shortDesc: 'Invoice-wise TDS applicability, PAN, TDS %, and deducted amounts',
    allowedOrgTypes: ['platform', 'vendor', 'subvendor'],
    requiresBillingPerm: true,
  },
  {
    key: 'RATE_MISSING_REPORT',
    category: 'FINANCIAL_BILLING',
    title: 'Rate-Missing Exceptions Report',
    shortDesc: 'Trips missing client, vendor, or sub-vendor rate slabs with quick-fix link',
    allowedOrgTypes: ['platform', 'vendor'],
    requiresBillingPerm: true,
  },
];

function round2(v: number): number {
  return Math.round((Number(v) || 0) * 100) / 100;
}

function getMonthPrefix(isoDate: string): string {
  return isoDate.slice(0, 7);
}

function computeTripKm(t: TripRecord): number {
  return Number(t.gpsKm ?? t.actualKm ?? t.closure?.actualKm ?? t.totalKm ?? 0);
}

function computeTripEval(
  trip: TripRecord,
  bundle: ReportsSourceBundle,
  _zoneMap: Map<string, ZoneRecord>,
  shiftMap: Map<string, ShiftRecord>,
  _vtMap: Map<string, VehicleTypeRecord>
) {
  const cfg = bundle.configsMap.get(trip.clientId);
  return evaluateTripThreeWay({
    trip,
    rateCards: bundle.rateCards,
    shift: shiftMap.get(trip.shiftId) ?? null,
    config: cfg,
    guardRules: mergeGuardRules(cfg),
    lockedBy: bundle.user.uid || bundle.user.email,
  }).snapshot;
}

function isTripCompletedOrClosed(t: TripRecord): boolean {
  return t.status === 'Completed' || t.closure?.closureStatus === 'Approved' || Boolean(t.completedAt);
}

function isTripCancelled(t: TripRecord): boolean {
  return t.status === 'Cancelled' || Boolean(t.cancelled);
}

function isTripUnallocated(t: TripRecord): boolean {
  return (
    !isTripCancelled(t) &&
    t.status !== 'No-show' &&
    t.status !== 'Completed' &&
    t.status !== 'Taxi Deployed' &&
    (!t.vehicleId || !t.driverId)
  );
}

function getTripOnTimeFlag(t: TripRecord): boolean | null {
  if (typeof t.onTime === 'boolean') return t.onTime;
  const maxDelay = Math.max(
    0,
    ...(t.stops ?? []).map((s) => Number(s.delayMin ?? 0))
  );
  if (t.status === 'Completed' || t.status === 'In Progress') {
    return maxDelay <= 10;
  }
  return null;
}

function matchesTripFilters(
  t: TripRecord,
  f: ReportFilterState,
  vehicleMap: Map<string, VehicleRecord>
): boolean {
  if (f.fromDate && t.date < f.fromDate) return false;
  if (f.toDate && t.date > f.toDate) return false;
  if (f.clientId !== 'ALL' && t.clientId !== f.clientId) return false;
  if (f.siteId !== 'ALL' && t.siteId !== f.siteId) return false;
  if (f.vendorId !== 'ALL' && t.vendorId !== f.vendorId && t.originalVendorId !== f.vendorId) {
    return false;
  }
  if (
    f.subVendorId !== 'ALL' &&
    t.subVendorId !== f.subVendorId &&
    t.originalSubVendorId !== f.subVendorId
  ) {
    return false;
  }
  if (f.zoneId !== 'ALL') {
    const tripZones = new Set([
      ...(t.originalZoneIds ?? []),
      ...(t.stops ?? []).map((s) => s.zoneId),
    ]);
    if (!tripZones.has(f.zoneId)) return false;
  }
  if (f.shiftId !== 'ALL' && t.shiftId !== f.shiftId) return false;
  if (f.vehicleTypeId !== 'ALL' && t.vehicleTypeId !== f.vehicleTypeId) return false;
  if (f.searchQuery.trim()) {
    const q = f.searchQuery.trim().toLowerCase();
    const vehReg = (t.vehicleRegNo || vehicleMap.get(t.vehicleId || '')?.regNo || '').toLowerCase();
    const drv = (t.driverName || '').toLowerCase();
    const route = (t.routeCode || t.routeId || '').toLowerCase();
    const empMatch = (t.stops ?? []).some((s) =>
      (s.employeeName || '').toLowerCase().includes(q)
    );
    if (!vehReg.includes(q) && !drv.includes(q) && !route.includes(q) && !empMatch) {
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// 1. ROLE-AWARE DASHBOARD BUILDERS
// ---------------------------------------------------------------------------
export function buildAdminDashboardMetrics(
  bundle: ReportsSourceBundle
): AdminDashboardMetrics {
  const todayIso = getTodayIso();
  const monthPrefix = getMonthPrefix(todayIso);
  const zoneMap = new Map(bundle.zones.map((z) => [z.id, z]));
  const shiftMap = new Map(bundle.shifts.map((s) => [s.id, s]));
  const vtMap = new Map(bundle.vehicleTypes.map((vt) => [vt.id, vt]));
  const vendorMap = new Map(bundle.vendors.map((v) => [v.id, v]));

  const todayTrips = bundle.trips.filter((t) => t.date === todayIso);
  const todayCompleted = todayTrips.filter(isTripCompletedOrClosed).length;
  const todayActive = todayTrips.filter(
    (t) =>
      t.status === 'In Progress' ||
      t.status === 'Dispatched' ||
      t.status === 'Vehicle & Driver Assigned' ||
      t.status === 'Taxi Deployed'
  ).length;
  const todayCancelledOrNoShow = todayTrips.filter(
    (t) => isTripCancelled(t) || t.status === 'No-show'
  ).length;
  const unallocatedTripsCount = bundle.trips.filter(
    (t) => t.date >= todayIso && isTripUnallocated(t)
  ).length;

  const cabsRequiredToday = todayTrips.filter(
    (t) => !isTripCancelled(t) && t.status !== 'No-show'
  ).length;
  const compliantActiveVehicles = bundle.vehicles.filter(
    (v) => !v.isDeleted && v.status === 'Active' && v.complianceStatus === 'Compliant'
  );
  const freeStatusCount = bundle.cabStatuses.filter((c) => c.status === 'FREE').length;
  const onDutyCount = bundle.cabStatuses.filter(
    (c) => c.status === 'FREE' || c.status === 'ALLOCATED' || c.status === 'ON_TRIP'
  ).length;

  const mtdTrips = bundle.trips.filter((t) => (t.date || '').startsWith(monthPrefix));
  const ratedOnTimeTrips = mtdTrips
    .map((t) => getTripOnTimeFlag(t))
    .filter((x): x is boolean => x !== null);
  const onTimePct =
    ratedOnTimeTrips.length > 0
      ? round2(
          (ratedOnTimeTrips.filter(Boolean).length / ratedOnTimeTrips.length) * 100
        )
      : 100;

  let expiredDocsCount = 0;
  let expiringSoonDocsCount = 0;
  for (const d of bundle.documents) {
    if (d.isDeleted) continue;
    if (isDocExpiredStatus(d, todayIso)) {
      expiredDocsCount++;
    } else if (d.expiryDate) {
      const days = diffDaysFromToday(d.expiryDate, todayIso);
      if (days != null && days >= 0 && days <= 30) expiringSoonDocsCount++;
    }
  }
  const openAlerts = bundle.alerts.filter((a) => !a.isDeleted && a.status !== 'Resolved');
  const complianceAlertCount =
    expiredDocsCount +
    expiringSoonDocsCount +
    bundle.vehicles.filter((v) => !v.isDeleted && v.complianceStatus !== 'Compliant').length +
    bundle.drivers.filter((d) => !d.isDeleted && d.complianceStatus !== 'Compliant').length;

  // Revenue & margin MTD
  let revenueMtd = 0;
  let vendorCostMtd = 0;
  const vendorStats = new Map<
    string,
    {
      trips: number;
      completed: number;
      onTimeKnown: number;
      onTimeYes: number;
      revenue: number;
      cost: number;
    }
  >();

  for (const t of mtdTrips) {
    if (isTripCancelled(t) || t.status === 'No-show') continue;
    const evalRes = t.rateSnapshot ?? computeTripEval(t, bundle, zoneMap, shiftMap, vtMap);
    const rev = Number(evalRes.clientTotalBillable || 0);
    const cost = Number(evalRes.vendorTotalPayable || 0);
    revenueMtd += rev;
    vendorCostMtd += cost;

    if (t.vendorId) {
      const cur = vendorStats.get(t.vendorId) ?? {
        trips: 0,
        completed: 0,
        onTimeKnown: 0,
        onTimeYes: 0,
        revenue: 0,
        cost: 0,
      };
      cur.trips += 1;
      if (isTripCompletedOrClosed(t)) cur.completed += 1;
      const ot = getTripOnTimeFlag(t);
      if (ot !== null) {
        cur.onTimeKnown += 1;
        if (ot) cur.onTimeYes += 1;
      }
      cur.revenue += rev;
      cur.cost += cost;
      vendorStats.set(t.vendorId, cur);
    }
  }

  revenueMtd = round2(revenueMtd);
  vendorCostMtd = round2(vendorCostMtd);
  const marginMtd = round2(revenueMtd - vendorCostMtd);
  const marginPct = revenueMtd > 0 ? round2((marginMtd / revenueMtd) * 100) : 0;

  // Today status breakdown (fallback to MTD if today is quiet)
  const sourceForStatus = todayTrips.length > 0 ? todayTrips : mtdTrips;
  const statusCounts = new Map<string, number>();
  for (const t of sourceForStatus) {
    statusCounts.set(t.status, (statusCounts.get(t.status) ?? 0) + 1);
  }
  const statusPalette: Record<string, string> = {
    Completed: '#059669',
    'In Progress': '#0d9488',
    Dispatched: '#0d9488',
    'Vehicle & Driver Assigned': '#0ea5e9',
    'Vendor Assigned': '#8b5cf6',
    'Sub-vendor Assigned': '#a855f7',
    Planned: '#64748b',
    'Taxi Deployed': '#d97706',
    Cancelled: '#dc2626',
    'No-show': '#e11d48',
  };
  const statusBreakdown = Array.from(statusCounts.entries())
    .map(([status, count]) => ({
      status,
      count,
      color: statusPalette[status] || '#475569',
    }))
    .sort((a, b) => b.count - a.count);

  // 7-day trend
  const sevenDayTrend: AdminDashboardMetrics['sevenDayTrend'] = [];
  for (let i = -6; i <= 0; i++) {
    const d = getPlusDaysIso(i);
    const dayTrips = bundle.trips.filter((t) => t.date === d && !isTripCancelled(t));
    const otFlags = dayTrips
      .map((t) => getTripOnTimeFlag(t))
      .filter((x): x is boolean => x !== null);
    let rev = 0;
    let cost = 0;
    for (const t of dayTrips) {
      const snap = t.rateSnapshot ?? computeTripEval(t, bundle, zoneMap, shiftMap, vtMap);
      rev += Number(snap.clientTotalBillable || 0);
      cost += Number(snap.vendorTotalPayable || 0);
    }
    sevenDayTrend.push({
      date: d,
      label: d.slice(5),
      trips: dayTrips.length,
      onTimePct:
        otFlags.length > 0
          ? round2((otFlags.filter(Boolean).length / otFlags.length) * 100)
          : 100,
      revenue: round2(rev),
      margin: round2(rev - cost),
    });
  }

  const topVendors = Array.from(vendorStats.entries())
    .map(([vendorId, st]) => {
      const v = vendorMap.get(vendorId);
      const vMargin = st.revenue - st.cost;
      return {
        vendorId,
        vendorName: v?.tradeName || v?.legalName || vendorId,
        trips: st.trips,
        completedPct: st.trips > 0 ? round2((st.completed / st.trips) * 100) : 0,
        onTimePct:
          st.onTimeKnown > 0 ? round2((st.onTimeYes / st.onTimeKnown) * 100) : 100,
        complianceStatus: v?.status || 'Active',
        revenue: round2(st.revenue),
        marginPct: st.revenue > 0 ? round2((vMargin / st.revenue) * 100) : 0,
      };
    })
    .sort((a, b) => b.trips - a.trips)
    .slice(0, 8);

  return {
    todayTripsTotal: todayTrips.length,
    todayCompleted,
    todayActive,
    todayCancelledOrNoShow,
    unallocatedTripsCount,
    cabsRequiredToday,
    cabsAvailableCount:
      freeStatusCount > 0 ? freeStatusCount : compliantActiveVehicles.length,
    cabsOnDutyCount: onDutyCount,
    onTimePct,
    ratedOnTimeTripsCount: ratedOnTimeTrips.length,
    complianceAlertCount,
    expiredDocsCount,
    expiringSoonDocsCount,
    openAlertsCount: openAlerts.length,
    revenueMtd,
    vendorCostMtd,
    marginMtd,
    marginPct,
    statusBreakdown,
    sevenDayTrend,
    topVendors,
    recentAlerts: openAlerts.slice(0, 6).map((a) => ({
      id: a.id,
      category: a.category,
      severity: a.severity || 'MEDIUM',
      message: a.message,
      status: a.status,
    })),
  };
}

export function buildVendorDashboardMetrics(
  bundle: ReportsSourceBundle
): VendorDashboardMetrics {
  const todayIso = getTodayIso();
  const monthPrefix = getMonthPrefix(todayIso);
  const zoneMap = new Map(bundle.zones.map((z) => [z.id, z]));
  const shiftMap = new Map(bundle.shifts.map((s) => [s.id, s]));
  const vtMap = new Map(bundle.vehicleTypes.map((vt) => [vt.id, vt]));
  const isSubVendor = bundle.user.orgType === 'subvendor';

  const allocatedTripsToday = bundle.trips.filter(
    (t) => t.date === todayIso && !isTripCancelled(t)
  ).length;
  const mtdTrips = bundle.trips.filter((t) => (t.date || '').startsWith(monthPrefix));
  const pendingAcceptanceCount = bundle.trips.filter(
    (t) =>
      t.date >= todayIso &&
      !isTripCancelled(t) &&
      t.driverId &&
      !t.driverAcceptedAt &&
      t.status !== 'Completed'
  ).length;
  const pendingVehicleAssignCount = bundle.trips.filter(
    (t) => t.date >= todayIso && !isTripCancelled(t) && (!t.vehicleId || !t.driverId)
  ).length;
  const completedTripsMtd = mtdTrips.filter(isTripCompletedOrClosed).length;

  const otFlags = mtdTrips
    .map((t) => getTripOnTimeFlag(t))
    .filter((x): x is boolean => x !== null);
  const onTimePct =
    otFlags.length > 0 ? round2((otFlags.filter(Boolean).length / otFlags.length) * 100) : 100;

  const activeVehicles = bundle.vehicles.filter((v) => !v.isDeleted);
  const compliantVehicles = activeVehicles.filter(
    (v) => v.status === 'Active' && v.complianceStatus === 'Compliant'
  ).length;
  const activeDrivers = bundle.drivers.filter((d) => !d.isDeleted);
  const compliantDrivers = activeDrivers.filter(
    (d) => d.status === 'Active' && d.complianceStatus === 'Compliant'
  ).length;

  let expiredDocsCount = 0;
  let expiringDocsCount = 0;
  for (const d of bundle.documents) {
    if (d.isDeleted) continue;
    if (isDocExpiredStatus(d, todayIso)) expiredDocsCount++;
    else if (d.expiryDate) {
      const diff = diffDaysFromToday(d.expiryDate, todayIso);
      if (diff != null && diff >= 0 && diff <= 30) expiringDocsCount++;
    }
  }

  let payableMtd = 0;
  for (const t of mtdTrips) {
    if (isTripCancelled(t) || t.status === 'No-show') continue;
    const evalRes = t.rateSnapshot ?? computeTripEval(t, bundle, zoneMap, shiftMap, vtMap);
    payableMtd += isSubVendor
      ? Number(evalRes.subVendorTotalPayable || 0)
      : Number(evalRes.vendorTotalPayable || 0);
  }

  const approvedDeductionsMtd = round2(
    bundle.cabDeductions
      .filter(
        (d) =>
          !d.isDeleted &&
          d.billingMonth === monthPrefix &&
          (d.status === 'Approved' || d.status === 'Applied')
      )
      .reduce((s, d) => s + Number(d.amount || 0), 0)
  );
  const openDisputesCount = bundle.cabDeductions.filter(
    (d) => !d.isDeleted && (d.status === 'Pending Approval' || d.status === 'Disputed')
  ).length;
  const outstandingInvoicesAmount = round2(
    bundle.invoices
      .filter((inv) => !inv.isDeleted && inv.status !== 'Cancelled')
      .reduce((s, inv) => s + Number(inv.outstandingAmount || 0), 0)
  );

  const pendingActions: VendorDashboardMetrics['pendingActions'] = [];
  if (pendingVehicleAssignCount > 0) {
    pendingActions.push({
      id: 'act-alloc',
      title: `${pendingVehicleAssignCount} trip(s) need cab or driver assignment`,
      detail: 'Assign compliant fleet vehicles before shift dispatch.',
      linkTo: '/trips',
      severity: 'high',
    });
  }
  if (pendingAcceptanceCount > 0) {
    pendingActions.push({
      id: 'act-accept',
      title: `${pendingAcceptanceCount} trip(s) awaiting driver acceptance`,
      detail: 'Follow up with assigned drivers in Driver App.',
      linkTo: '/control-desk',
      severity: 'medium',
    });
  }
  if (expiredDocsCount > 0 || expiringDocsCount > 0) {
    pendingActions.push({
      id: 'act-comp',
      title: `${expiredDocsCount} expired & ${expiringDocsCount} expiring document(s)`,
      detail: 'Upload renewals to prevent allocation blocks.',
      linkTo: '/compliance',
      severity: expiredDocsCount > 0 ? 'high' : 'medium',
    });
  }
  if (openDisputesCount > 0) {
    pendingActions.push({
      id: 'act-ded',
      title: `${openDisputesCount} open/pending taxi deduction(s)`,
      detail: 'Review deductions or submit dispute notes.',
      linkTo: '/taxi',
      severity: 'medium',
    });
  }

  const sevenDayTrend: VendorDashboardMetrics['sevenDayTrend'] = [];
  for (let i = -6; i <= 0; i++) {
    const d = getPlusDaysIso(i);
    const dayTrips = bundle.trips.filter((t) => t.date === d && !isTripCancelled(t));
    const completed = dayTrips.filter(isTripCompletedOrClosed).length;
    const ot = dayTrips
      .map((t) => getTripOnTimeFlag(t))
      .filter((x): x is boolean => x !== null);
    sevenDayTrend.push({
      date: d,
      label: d.slice(5),
      allocated: dayTrips.length,
      completed,
      onTimePct:
        ot.length > 0 ? round2((ot.filter(Boolean).length / ot.length) * 100) : 100,
    });
  }

  return {
    allocatedTripsToday,
    allocatedTripsMtd: mtdTrips.length,
    pendingAcceptanceCount,
    pendingVehicleAssignCount,
    completedTripsMtd,
    onTimePct,
    ratedOnTimeTripsCount: otFlags.length,
    totalVehicles: activeVehicles.length,
    compliantVehicles,
    totalDrivers: activeDrivers.length,
    compliantDrivers,
    expiringDocsCount,
    expiredDocsCount,
    payableMtd: round2(payableMtd),
    approvedDeductionsMtd,
    openDisputesCount,
    outstandingInvoicesAmount,
    pendingActions,
    sevenDayTrend,
  };
}

export function buildClientDashboardMetrics(
  bundle: ReportsSourceBundle
): ClientDashboardMetrics {
  const todayIso = getTodayIso();
  const monthPrefix = getMonthPrefix(todayIso);
  const zoneMap = new Map(bundle.zones.map((z) => [z.id, z]));
  const shiftMap = new Map(bundle.shifts.map((s) => [s.id, s]));
  const vtMap = new Map(bundle.vehicleTypes.map((vt) => [vt.id, vt]));

  const countPassengers = (t: TripRecord): number => {
    if ((t.stops ?? []).length === 0) return Number(t.seatsUsed ?? t.employeeIds?.length ?? 0);
    const nonNoShow = t.stops.filter((s) => s.boardingStatus !== 'No-show').length;
    return nonNoShow;
  };

  const todayTrips = bundle.trips.filter((t) => t.date === todayIso && !isTripCancelled(t));
  const mtdTrips = bundle.trips.filter(
    (t) => (t.date || '').startsWith(monthPrefix) && !isTripCancelled(t)
  );

  const employeesTransportedToday = todayTrips.reduce((s, t) => s + countPassengers(t), 0);
  const employeesTransportedMtd = mtdTrips.reduce((s, t) => s + countPassengers(t), 0);

  const otFlags = mtdTrips
    .map((t) => getTripOnTimeFlag(t))
    .filter((x): x is boolean => x !== null);
  const onTimePct =
    otFlags.length > 0 ? round2((otFlags.filter(Boolean).length / otFlags.length) * 100) : 100;

  let costMtd = 0;
  const zoneAccum = new Map<string, { zoneName: string; trips: number; cost: number }>();
  for (const t of mtdTrips) {
    if (t.status === 'No-show') continue;
    const snap = t.rateSnapshot ?? computeTripEval(t, bundle, zoneMap, shiftMap, vtMap);
    const amt = Number(snap.clientTotalBillable || 0);
    costMtd += amt;
    const zId = t.originalZoneIds?.[0] ?? t.stops[0]?.zoneId ?? 'UNMAPPED';
    const zName = zoneMap.get(zId)?.name ?? (zId === 'UNMAPPED' ? 'Unmapped Zone' : zId);
    const cur = zoneAccum.get(zId) ?? { zoneName: zName, trips: 0, cost: 0 };
    cur.trips += 1;
    cur.cost += amt;
    zoneAccum.set(zId, cur);
  }

  // Prefer actual finalized client invoice total if present for month and > calculated
  const invoiceMtdTotal = bundle.invoices
    .filter((inv) => !inv.isDeleted && inv.billingMonth === monthPrefix && inv.status !== 'Cancelled')
    .reduce((s, inv) => s + Number(inv.grandTotal || 0), 0);
  if (invoiceMtdTotal > 0) {
    costMtd = invoiceMtdTotal;
  }

  const noShowCountMtd = mtdTrips.reduce(
    (s, t) => s + (t.stops ?? []).filter((st) => st.boardingStatus === 'No-show').length,
    0
  );

  const activeAlerts = bundle.alerts.filter((a) => !a.isDeleted);
  const openComplaintsCount = activeAlerts.filter((a) => a.status !== 'Resolved').length;
  const resolvedComplaintsCount = activeAlerts.filter((a) => a.status === 'Resolved').length;

  const sevenDayTrend: ClientDashboardMetrics['sevenDayTrend'] = [];
  for (let i = -6; i <= 0; i++) {
    const d = getPlusDaysIso(i);
    const dayTrips = bundle.trips.filter((t) => t.date === d && !isTripCancelled(t));
    const emps = dayTrips.reduce((s, t) => s + countPassengers(t), 0);
    const ot = dayTrips
      .map((t) => getTripOnTimeFlag(t))
      .filter((x): x is boolean => x !== null);
    sevenDayTrend.push({
      date: d,
      label: d.slice(5),
      employees: emps,
      trips: dayTrips.length,
      onTimePct:
        ot.length > 0 ? round2((ot.filter(Boolean).length / ot.length) * 100) : 100,
    });
  }

  return {
    employeesTransportedToday,
    employeesTransportedMtd,
    tripsToday: todayTrips.length,
    tripsMtd: mtdTrips.length,
    onTimePct,
    ratedOnTimeTripsCount: otFlags.length,
    costMtd: round2(costMtd),
    openComplaintsCount,
    resolvedComplaintsCount,
    noShowCountMtd,
    sevenDayTrend,
    zoneSpendBreakdown: Array.from(zoneAccum.values())
      .map((z) => ({ ...z, cost: round2(z.cost) }))
      .sort((a, b) => b.trips - a.trips)
      .slice(0, 8),
    recentAlerts: activeAlerts
      .filter((a) => a.status !== 'Resolved')
      .slice(0, 6)
      .map((a) => ({
        id: a.id,
        category: a.category,
        severity: a.severity || 'MEDIUM',
        message: a.message,
        status: a.status,
      })),
  };
}

// ---------------------------------------------------------------------------
// 2. ALL 28 PHASE 11 REPORTS BUILDER
// ---------------------------------------------------------------------------
export function buildPhase11Report(
  reportKey: ReportKey,
  filters: ReportFilterState,
  bundle: ReportsSourceBundle
): BuiltReportDataset {
  const todayIso = getTodayIso();
  const orgType = bundle.user.orgType;
  const isPlatform = orgType === 'platform';
  const isClient = orgType === 'client';
  const isVendor = orgType === 'vendor';

  const clientMap = new Map(bundle.clients.map((c) => [c.id, c]));
  const siteMap = new Map(bundle.sites.map((s) => [s.id, s]));
  const zoneMap = new Map(bundle.zones.map((z) => [z.id, z]));
  const shiftMap = new Map(bundle.shifts.map((s) => [s.id, s]));
  const vtMap = new Map(bundle.vehicleTypes.map((v) => [v.id, v]));
  const vendorMap = new Map(bundle.vendors.map((v) => [v.id, v]));
  const vehicleMap = new Map(bundle.vehicles.map((v) => [v.id, v]));
  const driverMap = new Map(bundle.drivers.map((d) => [d.id, d]));

  const filteredTrips = bundle.trips.filter((t) =>
    matchesTripFilters(t, filters, vehicleMap)
  );

  // 1. TRIP_REPORT
  if (reportKey === 'TRIP_REPORT') {
    const completed = filteredTrips.filter(isTripCompletedOrClosed).length;
    const cancelled = filteredTrips.filter(isTripCancelled).length;
    const totalKm = round2(filteredTrips.reduce((s, t) => s + computeTripKm(t), 0));
    const dayCounts = new Map<string, { date: string; completed: number; other: number }>();
    const rows = filteredTrips.map((t) => {
      const d = dayCounts.get(t.date) ?? { date: t.date, completed: 0, other: 0 };
      if (isTripCompletedOrClosed(t)) d.completed++;
      else d.other++;
      dayCounts.set(t.date, d);

      const zoneId = t.originalZoneIds?.[0] ?? t.stops[0]?.zoneId ?? '';
      return {
        date: t.date,
        routeCode: t.routeCode || t.routeId,
        client: clientMap.get(t.clientId)?.name ?? t.clientId,
        site: siteMap.get(t.siteId)?.name ?? t.siteId,
        shift: shiftMap.get(t.shiftId)?.name ?? t.shiftTime ?? t.shiftId,
        zone: zoneMap.get(zoneId)?.name ?? (zoneId || '—'),
        direction: t.direction,
        vehicleType: vtMap.get(t.vehicleTypeId)?.name ?? t.vehicleTypeName ?? t.vehicleTypeId,
        cabReg: t.vehicleRegNo || 'Unassigned',
        driver: t.driverName || 'Unassigned',
        vendor: t.vendorId ? vendorMap.get(t.vendorId)?.legalName ?? t.vendorId : '—',
        employees: t.seatsUsed ?? t.employeeIds.length,
        plannedKm: round2(Number(t.totalKm ?? 0)),
        actualGpsKm: computeTripKm(t),
        status: t.status,
        closureStatus: t.closure?.closureStatus ?? 'Pending',
      };
    });
    return {
      key: reportKey,
      title: 'Trip Operations Report',
      subtitle: 'Shift trips with cab/driver allocation, distance, and closure state',
      columns: [
        { key: 'date', label: 'Date', format: 'date' },
        { key: 'routeCode', label: 'Route' },
        { key: 'client', label: 'Client' },
        { key: 'site', label: 'Site' },
        { key: 'shift', label: 'Shift' },
        { key: 'zone', label: 'Zone' },
        { key: 'direction', label: 'Dir' },
        { key: 'cabReg', label: 'Cab' },
        { key: 'driver', label: 'Driver' },
        { key: 'employees', label: 'Pax', align: 'right', format: 'number' },
        { key: 'plannedKm', label: 'Plan KM', align: 'right', format: 'km' },
        { key: 'actualGpsKm', label: 'GPS/Act KM', align: 'right', format: 'km' },
        { key: 'status', label: 'Trip Status' },
        { key: 'closureStatus', label: 'Closure' },
      ],
      rows,
      kpis: [
        { label: 'Total Trips', value: String(filteredTrips.length) },
        { label: 'Completed / Closed', value: String(completed), tone: 'emerald' },
        { label: 'Cancelled', value: String(cancelled), tone: 'rose' },
        { label: 'Total Distance', value: `${totalKm.toFixed(1)} km`, tone: 'indigo' },
      ],
      chart: {
        title: 'Daily Trip Completion Trend',
        kind: 'stackedBar',
        xKey: 'date',
        data: Array.from(dayCounts.values()).sort((a, b) => a.date.localeCompare(b.date)),
        series: [
          { key: 'completed', label: 'Completed', color: '#059669' },
          { key: 'other', label: 'Active / Planned / Other', color: '#64748b' },
        ],
      },
    };
  }

  // 2. ROSTER_REPORT
  if (reportKey === 'ROSTER_REPORT') {
    const filteredRosters = bundle.rosters.filter((r) => {
      if (filters.fromDate && r.date < filters.fromDate) return false;
      if (filters.toDate && r.date > filters.toDate) return false;
      if (filters.clientId !== 'ALL' && r.clientId !== filters.clientId) return false;
      if (filters.siteId !== 'ALL' && r.siteId !== filters.siteId) return false;
      if (filters.shiftId !== 'ALL' && r.shiftId !== filters.shiftId) return false;
      if (
        filters.vendorId !== 'ALL' &&
        !r.assignedVendorIds.includes(filters.vendorId) &&
        !(r.routes ?? []).some((rt) => rt.vendorId === filters.vendorId)
      ) {
        return false;
      }
      return true;
    });

    const rows = filteredRosters.map((r) => {
      const routes = r.routes ?? [];
      const allocated = routes.filter((rt) => Boolean(rt.vehicleId && rt.driverId)).length;
      const totalEmp = routes.reduce((s, rt) => s + rt.stops.length, 0);
      return {
        date: r.date,
        title: r.title || r.id,
        client: clientMap.get(r.clientId)?.name ?? r.clientId,
        site: siteMap.get(r.siteId)?.name ?? r.siteId,
        shift: shiftMap.get(r.shiftId)?.name ?? r.shiftId,
        direction: r.direction,
        routesCount: routes.length,
        allocatedRoutes: allocated,
        employees: totalEmp,
        shortfall: r.shortfallSummary?.totalShortfall ?? 0,
        status: r.status,
        publishedAt: r.publishedAt ? r.publishedAt.slice(0, 16).replace('T', ' ') : '—',
      };
    });
    const publishedCount = filteredRosters.filter(
      (r) => r.status === 'Published' || r.status === 'Completed'
    ).length;

    return {
      key: reportKey,
      title: 'Roster Execution Report',
      subtitle: 'Generated shift rosters, vehicle allocation completion, and shortfalls',
      columns: [
        { key: 'date', label: 'Date', format: 'date' },
        { key: 'title', label: 'Roster' },
        { key: 'client', label: 'Client' },
        { key: 'site', label: 'Site' },
        { key: 'shift', label: 'Shift' },
        { key: 'direction', label: 'Dir' },
        { key: 'routesCount', label: 'Routes', align: 'right', format: 'number' },
        { key: 'allocatedRoutes', label: 'Allocated', align: 'right', format: 'number' },
        { key: 'employees', label: 'Employees', align: 'right', format: 'number' },
        { key: 'shortfall', label: 'Shortfall', align: 'right', format: 'number' },
        { key: 'status', label: 'Status' },
        { key: 'publishedAt', label: 'Published At' },
      ],
      rows,
      kpis: [
        { label: 'Total Rosters', value: String(filteredRosters.length) },
        { label: 'Published / Completed', value: String(publishedCount), tone: 'emerald' },
        {
          label: 'Total Routes',
          value: String(rows.reduce((s, r) => s + Number(r.routesCount), 0)),
          tone: 'indigo',
        },
        {
          label: 'Unassigned Shortfall',
          value: String(rows.reduce((s, r) => s + Number(r.shortfall), 0)),
          tone: 'amber',
        },
      ],
    };
  }

  // 3. EMPLOYEE_TRIP_REPORT
  if (reportKey === 'EMPLOYEE_TRIP_REPORT') {
    const rows: Array<Record<string, string | number | null>> = [];
    for (const t of filteredTrips) {
      for (const st of t.stops ?? []) {
        if (filters.zoneId !== 'ALL' && st.zoneId !== filters.zoneId) continue;
        if (filters.searchQuery.trim()) {
          const q = filters.searchQuery.trim().toLowerCase();
          if (
            !st.employeeName.toLowerCase().includes(q) &&
            !st.employeeId.toLowerCase().includes(q) &&
            !(t.vehicleRegNo || '').toLowerCase().includes(q)
          ) {
            continue;
          }
        }
        rows.push({
          date: t.date,
          employeeId: st.employeeId,
          employeeName: st.employeeName,
          phone: bundle.phoneMasking
            ? maskPhoneNumber(st.phone || '')
            : st.phone || '—',
          client: clientMap.get(t.clientId)?.name ?? t.clientId,
          zone: zoneMap.get(st.zoneId)?.name ?? st.zoneId,
          direction: t.direction,
          routeCode: t.routeCode || t.routeId,
          cabReg: t.vehicleRegNo || 'Unassigned',
          driver: t.driverName || 'Unassigned',
          plannedTime: st.plannedTime,
          actualTime: st.actualTime || '—',
          boarding: st.boardingStatus || 'Pending',
          otpVerified: st.otpVerified ? 'Yes' : 'No',
          delayMin: st.delayMin ?? 0,
        });
      }
    }
    const boardedCount = rows.filter(
      (r) => r.boarding === 'Boarded' || r.boarding === 'Dropped'
    ).length;
    const noShowCount = rows.filter((r) => r.boarding === 'No-show').length;

    return {
      key: reportKey,
      title: 'Employee-Wise Trip Report',
      subtitle: 'Employee stop-level pickup/drop manifest, boarding, and OTP compliance',
      columns: [
        { key: 'date', label: 'Date', format: 'date' },
        { key: 'employeeId', label: 'Emp ID' },
        { key: 'employeeName', label: 'Employee' },
        { key: 'phone', label: 'Phone' },
        { key: 'client', label: 'Client' },
        { key: 'zone', label: 'Zone' },
        { key: 'direction', label: 'Dir' },
        { key: 'routeCode', label: 'Route' },
        { key: 'cabReg', label: 'Cab' },
        { key: 'plannedTime', label: 'Planned' },
        { key: 'actualTime', label: 'Actual' },
        { key: 'boarding', label: 'Status' },
        { key: 'otpVerified', label: 'OTP' },
        { key: 'delayMin', label: 'Delay', align: 'right', format: 'minutes' },
      ],
      rows,
      kpis: [
        { label: 'Total Employee Rides', value: String(rows.length) },
        { label: 'Boarded / Dropped', value: String(boardedCount), tone: 'emerald' },
        { label: 'Employee No-Show', value: String(noShowCount), tone: 'rose' },
      ],
    };
  }

  // 4. NO_SHOW_CANCEL_REPORT
  if (reportKey === 'NO_SHOW_CANCEL_REPORT') {
    const rows: Array<Record<string, string | number | null>> = [];
    for (const t of filteredTrips) {
      if (isTripCancelled(t) || t.status === 'No-show' || t.noShow) {
        rows.push({
          date: t.date,
          kind: isTripCancelled(t) ? 'Trip Cancelled' : 'Trip / Driver No-Show',
          routeCode: t.routeCode || t.routeId,
          client: clientMap.get(t.clientId)?.name ?? t.clientId,
          vendor: t.vendorId ? vendorMap.get(t.vendorId)?.legalName ?? t.vendorId : '—',
          cabReg: t.vehicleRegNo || t.originalVehicleRegNo || 'Unassigned',
          driver: t.driverName || t.originalDriverName || '—',
          employee: `${t.employeeIds.length} emp(s)`,
          afterDispatch: t.billingOverride?.cancelledAfterDispatch ? 'Yes' : 'No',
          reason:
            t.billingOverride?.reason ||
            t.driverRejectedReason ||
            t.remarks ||
            t.status,
        });
      }
      for (const st of t.stops ?? []) {
        if (st.boardingStatus === 'No-show') {
          rows.push({
            date: t.date,
            kind: 'Employee No-Show',
            routeCode: t.routeCode || t.routeId,
            client: clientMap.get(t.clientId)?.name ?? t.clientId,
            vendor: t.vendorId ? vendorMap.get(t.vendorId)?.legalName ?? t.vendorId : '—',
            cabReg: t.vehicleRegNo || '—',
            driver: t.driverName || '—',
            employee: `${st.employeeName} (${st.employeeId})`,
            afterDispatch: '—',
            reason: st.boardingRemark || 'Employee did not board at stop',
          });
        }
      }
    }
    const empNoShow = rows.filter((r) => r.kind === 'Employee No-Show').length;
    const cancelledTrips = rows.filter((r) => r.kind === 'Trip Cancelled').length;
    const driverNoShow = rows.filter((r) => r.kind === 'Trip / Driver No-Show').length;

    return {
      key: reportKey,
      title: 'No-Show & Cancellation Report',
      subtitle: 'Cancelled trips, driver/vehicle no-shows, and employee stop no-shows',
      columns: [
        { key: 'date', label: 'Date', format: 'date' },
        { key: 'kind', label: 'Exception Type' },
        { key: 'routeCode', label: 'Route' },
        { key: 'client', label: 'Client' },
        { key: 'vendor', label: 'Vendor' },
        { key: 'cabReg', label: 'Cab' },
        { key: 'employee', label: 'Affected Party' },
        { key: 'afterDispatch', label: 'Post-Dispatch?' },
        { key: 'reason', label: 'Remarks / Reason' },
      ],
      rows,
      kpis: [
        { label: 'Total Incidents', value: String(rows.length) },
        { label: 'Employee No-Shows', value: String(empNoShow), tone: 'amber' },
        { label: 'Cancelled Trips', value: String(cancelledTrips), tone: 'rose' },
        { label: 'Driver No-Shows', value: String(driverNoShow), tone: 'rose' },
      ],
    };
  }

  // 5. DELAY_OTP_REPORT
  if (reportKey === 'DELAY_OTP_REPORT') {
    let totalStopsWithOtp = 0;
    let totalOtpVerified = 0;
    let delayedTrips = 0;
    const rows = filteredTrips.map((t) => {
      const delays = (t.stops ?? []).map((s) => Number(s.delayMin ?? 0));
      const maxDelay = delays.length > 0 ? Math.max(0, ...delays) : 0;
      const avgDelay =
        delays.length > 0
          ? round2(delays.reduce((a, b) => a + b, 0) / delays.length)
          : 0;
      const otpVerifiedStops = (t.stops ?? []).filter((s) => s.otpVerified).length;
      if (t.otpEnabled) {
        totalStopsWithOtp += (t.stops ?? []).length;
        totalOtpVerified += otpVerifiedStops;
      }
      const onTime = getTripOnTimeFlag(t);
      if (onTime === false || maxDelay > 10) delayedTrips++;
      return {
        date: t.date,
        routeCode: t.routeCode || t.routeId,
        client: clientMap.get(t.clientId)?.name ?? t.clientId,
        shift: shiftMap.get(t.shiftId)?.name ?? t.shiftTime ?? '—',
        cabReg: t.vehicleRegNo || 'Unassigned',
        driver: t.driverName || '—',
        onTime: onTime === null ? 'Pending' : onTime ? 'On Time' : 'Delayed',
        maxDelayMin: maxDelay,
        avgDelayMin: avgDelay,
        otpEnabled: t.otpEnabled ? 'Enabled' : 'Off',
        otpVerified: `${otpVerifiedStops} / ${(t.stops ?? []).length}`,
      };
    });
    const onTimeKnown = rows.filter((r) => r.onTime !== 'Pending');
    const onTimePct =
      onTimeKnown.length > 0
        ? round2(
            (onTimeKnown.filter((r) => r.onTime === 'On Time').length / onTimeKnown.length) *
              100
          )
        : 100;
    const otpPct =
      totalStopsWithOtp > 0 ? round2((totalOtpVerified / totalStopsWithOtp) * 100) : 100;

    return {
      key: reportKey,
      title: 'Delay & OTP Verification Report',
      subtitle: 'Trip punctuality SLA, stop delay minutes, and OTP verification rates',
      columns: [
        { key: 'date', label: 'Date', format: 'date' },
        { key: 'routeCode', label: 'Route' },
        { key: 'client', label: 'Client' },
        { key: 'shift', label: 'Shift' },
        { key: 'cabReg', label: 'Cab' },
        { key: 'driver', label: 'Driver' },
        { key: 'onTime', label: 'Punctuality' },
        { key: 'maxDelayMin', label: 'Max Delay', align: 'right', format: 'minutes' },
        { key: 'avgDelayMin', label: 'Avg Delay', align: 'right', format: 'minutes' },
        { key: 'otpEnabled', label: 'OTP Mode' },
        { key: 'otpVerified', label: 'OTP Verified' },
      ],
      rows,
      kpis: [
        { label: 'On-Time SLA', value: `${onTimePct.toFixed(1)}%`, tone: 'emerald' },
        { label: 'Delayed Trips', value: String(delayedTrips), tone: 'amber' },
        { label: 'OTP Verified Rate', value: `${otpPct.toFixed(1)}%`, tone: 'indigo' },
      ],
    };
  }

  // 6. FLEET_UTILISATION_REPORT
  if (reportKey === 'FLEET_UTILISATION_REPORT') {
    const map = new Map<
      string,
      {
        regNo: string;
        vehicleType: string;
        vendorName: string;
        capacity: number;
        trips: number;
        km: number;
        seatsUsed: number;
        activeDays: Set<string>;
      }
    >();

    for (const v of bundle.vehicles) {
      if (v.isDeleted) continue;
      if (filters.vendorId !== 'ALL' && v.ownerVendorId !== filters.vendorId && v.parentVendorId !== filters.vendorId) continue;
      if (filters.vehicleTypeId !== 'ALL' && v.vehicleTypeId !== filters.vehicleTypeId) continue;
      map.set(v.id, {
        regNo: v.regNo,
        vehicleType: vtMap.get(v.vehicleTypeId)?.name ?? v.vehicleTypeId,
        vendorName: vendorMap.get(v.ownerVendorId)?.legalName ?? v.ownerVendorId,
        capacity: Number(v.seatingCapacity || vtMap.get(v.vehicleTypeId)?.usableSeats || 4),
        trips: 0,
        km: 0,
        seatsUsed: 0,
        activeDays: new Set<string>(),
      });
    }

    for (const t of filteredTrips) {
      if (isTripCancelled(t) || !t.vehicleId) continue;
      const cur = map.get(t.vehicleId) ?? {
        regNo: t.vehicleRegNo || t.vehicleId,
        vehicleType: vtMap.get(t.vehicleTypeId)?.name ?? t.vehicleTypeName ?? t.vehicleTypeId,
        vendorName: t.vendorId ? vendorMap.get(t.vendorId)?.legalName ?? t.vendorId : '—',
        capacity: Number(vtMap.get(t.vehicleTypeId)?.usableSeats ?? 4),
        trips: 0,
        km: 0,
        seatsUsed: 0,
        activeDays: new Set<string>(),
      };
      cur.trips += 1;
      cur.km += computeTripKm(t);
      cur.seatsUsed += Number(t.seatsUsed ?? t.employeeIds.length ?? 0);
      cur.activeDays.add(t.date);
      map.set(t.vehicleId, cur);
    }

    const rows = Array.from(map.values())
      .map((item) => {
        const seatUtilPct =
          item.trips > 0 && item.capacity > 0
            ? round2((item.seatsUsed / (item.trips * item.capacity)) * 100)
            : 0;
        return {
          regNo: item.regNo,
          vehicleType: item.vehicleType,
          vendor: item.vendorName,
          capacity: item.capacity,
          activeDays: item.activeDays.size,
          trips: item.trips,
          totalKm: round2(item.km),
          avgKmPerTrip: item.trips > 0 ? round2(item.km / item.trips) : 0,
          seatUtilPct,
          idleFlag: item.trips === 0 ? 'Idle (0 Trips)' : 'Active',
        };
      })
      .sort((a, b) => b.trips - a.trips);

    const idleVehicles = rows.filter((r) => r.trips === 0).length;
    const totalTrips = rows.reduce((s, r) => s + Number(r.trips), 0);
    const totalKm = round2(rows.reduce((s, r) => s + Number(r.totalKm), 0));

    return {
      key: reportKey,
      title: 'Fleet Utilisation Report',
      subtitle: 'Trips per vehicle, total KM, idle vehicles, and seat occupancy efficiency',
      columns: [
        { key: 'regNo', label: 'Cab Reg No' },
        { key: 'vehicleType', label: 'Vehicle Type' },
        { key: 'vendor', label: 'Owner Vendor' },
        { key: 'capacity', label: 'Seats', align: 'right', format: 'number' },
        { key: 'activeDays', label: 'Active Days', align: 'right', format: 'number' },
        { key: 'trips', label: 'Trips', align: 'right', format: 'number' },
        { key: 'totalKm', label: 'Total KM', align: 'right', format: 'km' },
        { key: 'avgKmPerTrip', label: 'KM/Trip', align: 'right', format: 'km' },
        { key: 'seatUtilPct', label: 'Seat Util %', align: 'right', format: 'percent' },
        { key: 'idleFlag', label: 'Utilisation State' },
      ],
      rows,
      kpis: [
        { label: 'Vehicles Tracked', value: String(rows.length) },
        { label: 'Idle Vehicles (0 Trips)', value: String(idleVehicles), tone: 'amber' },
        { label: 'Total Trips', value: String(totalTrips), tone: 'indigo' },
        { label: 'Total Fleet KM', value: `${totalKm.toFixed(1)} km`, tone: 'emerald' },
      ],
      chart: {
        title: 'Top 10 Cabs by Trips Operated',
        kind: 'bar',
        xKey: 'regNo',
        data: rows.slice(0, 10).map((r) => ({
          regNo: r.regNo,
          trips: r.trips,
          totalKm: r.totalKm,
        })),
        series: [{ key: 'trips', label: 'Trips', color: '#0d9488' }],
      },
    };
  }

  // 7 & 8. VENDOR_PERFORMANCE_REPORT / SUBVENDOR_PERFORMANCE_REPORT
  if (
    reportKey === 'VENDOR_PERFORMANCE_REPORT' ||
    reportKey === 'SUBVENDOR_PERFORMANCE_REPORT'
  ) {
    const isSub = reportKey === 'SUBVENDOR_PERFORMANCE_REPORT';
    const targetVendors = bundle.vendors.filter((v) =>
      isSub ? v.level === 'subvendor' : v.level === 'vendor'
    );

    const rows = targetVendors
      .filter((v) => {
        if (!isSub && filters.vendorId !== 'ALL' && v.id !== filters.vendorId) return false;
        if (isSub && filters.subVendorId !== 'ALL' && v.id !== filters.subVendorId) return false;
        return true;
      })
      .map((v) => {
        const vTrips = filteredTrips.filter((t) =>
          isSub ? t.subVendorId === v.id : t.vendorId === v.id
        );
        const completed = vTrips.filter(isTripCompletedOrClosed).length;
        const cancelled = vTrips.filter(isTripCancelled).length;
        const otFlags = vTrips
          .map((t) => getTripOnTimeFlag(t))
          .filter((x): x is boolean => x !== null);
        const onTimePct =
          otFlags.length > 0
            ? round2((otFlags.filter(Boolean).length / otFlags.length) * 100)
            : 100;
        const taxiCount = bundle.taxiDeployments.filter((td) =>
          isSub ? td.originalSubVendorId === v.id : td.originalVendorId === v.id
        ).length;
        const vVehicles = bundle.vehicles.filter((veh) => veh.ownerVendorId === v.id);
        const compliantVeh = vVehicles.filter((veh) => veh.complianceStatus === 'Compliant').length;
        return {
          vendorName: v.legalName,
          parentVendor: v.parentVendorId
            ? vendorMap.get(v.parentVendorId)?.legalName ?? v.parentVendorId
            : 'Direct',
          status: v.status,
          fleetCount: vVehicles.length,
          fleetCompliantPct:
            vVehicles.length > 0 ? round2((compliantVeh / vVehicles.length) * 100) : 100,
          trips: vTrips.length,
          completedPct: vTrips.length > 0 ? round2((completed / vTrips.length) * 100) : 0,
          onTimePct,
          cancelled,
          taxiReplacements: taxiCount,
        };
      })
      .sort((a, b) => Number(b.trips) - Number(a.trips));

    return {
      key: reportKey,
      title: isSub ? 'Sub-Vendor Performance Scorecard' : 'Vendor Performance Scorecard',
      subtitle: 'Trip execution completion %, on-time SLA %, compliance, and replacement incidents',
      columns: [
        { key: 'vendorName', label: isSub ? 'Sub-Vendor' : 'Vendor' },
        ...(isSub ? [{ key: 'parentVendor', label: 'Parent Vendor' }] : []),
        { key: 'status', label: 'Status' },
        { key: 'fleetCount', label: 'Vehicles', align: 'right', format: 'number' },
        { key: 'fleetCompliantPct', label: 'Compliant %', align: 'right', format: 'percent' },
        { key: 'trips', label: 'Trips', align: 'right', format: 'number' },
        { key: 'completedPct', label: 'Completed %', align: 'right', format: 'percent' },
        { key: 'onTimePct', label: 'On-Time %', align: 'right', format: 'percent' },
        { key: 'cancelled', label: 'Cancelled', align: 'right', format: 'number' },
        { key: 'taxiReplacements', label: 'Taxi Deployed', align: 'right', format: 'number' },
      ],
      rows,
      kpis: [
        { label: isSub ? 'Sub-Vendors' : 'Vendors', value: String(rows.length) },
        {
          label: 'Total Allocated Trips',
          value: String(rows.reduce((s, r) => s + Number(r.trips), 0)),
          tone: 'indigo',
        },
        {
          label: 'Taxi Incidents',
          value: String(rows.reduce((s, r) => s + Number(r.taxiReplacements), 0)),
          tone: 'amber',
        },
      ],
      chart: {
        title: 'Trips & On-Time % by Partner',
        kind: 'bar',
        xKey: 'vendorName',
        data: rows.slice(0, 8),
        series: [
          { key: 'trips', label: 'Trips', color: '#0d9488' },
          { key: 'taxiReplacements', label: 'Taxi Replacements', color: '#d97706' },
        ],
      },
    };
  }

  // 9. COMPLIANCE_REPORT
  if (reportKey === 'COMPLIANCE_REPORT') {
    const rows = bundle.documents
      .filter((d) => !d.isDeleted)
      .filter((d) => {
        if (filters.vendorId !== 'ALL' && d.ownerVendorId !== filters.vendorId && d.parentVendorId !== filters.vendorId) {
          return false;
        }
        return true;
      })
      .map((d) => {
        const days = d.expiryDate ? diffDaysFromToday(d.expiryDate, todayIso) : null;
        const expired = isDocExpiredStatus(d, todayIso);
        const bucket = expired
          ? 'Expired'
          : days != null && days <= 30
          ? 'Expiring <=30d'
          : d.status === 'Rejected'
          ? 'Rejected'
          : d.status === 'Approved' || d.status === 'Verified'
          ? 'Valid'
          : 'Pending Review';
        const entityLabel =
          d.entityType === 'vehicle'
            ? vehicleMap.get(d.entityId)?.regNo ?? d.entityId
            : d.entityType === 'driver'
            ? driverMap.get(d.entityId)?.name ?? d.entityId
            : vendorMap.get(d.entityId)?.legalName ?? d.entityId;
        return {
          entityType: d.entityType.toUpperCase(),
          entityName: entityLabel,
          vendor: vendorMap.get(d.ownerVendorId)?.legalName ?? d.ownerVendorId,
          docType: d.docType,
          docNumber: d.docNumber || '—',
          expiryDate: d.expiryDate || '—',
          daysRemaining: days ?? 999,
          workflowStatus: d.status,
          bucket,
        };
      })
      .sort((a, b) => Number(a.daysRemaining) - Number(b.daysRemaining));

    const expiredCnt = rows.filter((r) => r.bucket === 'Expired').length;
    const expiringCnt = rows.filter((r) => r.bucket === 'Expiring <=30d').length;
    const pendingCnt = rows.filter((r) => r.bucket === 'Pending Review').length;

    return {
      key: reportKey,
      title: 'Compliance Documents Expiry & Audit Report',
      subtitle: 'Vehicles, drivers, and vendors document status sorted by earliest expiry',
      columns: [
        { key: 'entityType', label: 'Entity Type' },
        { key: 'entityName', label: 'Asset / Entity' },
        { key: 'vendor', label: 'Owner Vendor' },
        { key: 'docType', label: 'Document' },
        { key: 'docNumber', label: 'Doc Number' },
        { key: 'expiryDate', label: 'Expiry Date', format: 'date' },
        { key: 'daysRemaining', label: 'Days Left', align: 'right', format: 'number' },
        { key: 'workflowStatus', label: 'Workflow' },
        { key: 'bucket', label: 'Compliance Bucket' },
      ],
      rows: rows.map((r) => ({
        ...r,
        daysRemaining: r.daysRemaining === 999 ? null : r.daysRemaining,
      })),
      kpis: [
        { label: 'Total Documents', value: String(rows.length) },
        { label: 'Expired', value: String(expiredCnt), tone: 'rose' },
        { label: 'Expiring <= 30 Days', value: String(expiringCnt), tone: 'amber' },
        { label: 'Pending Verification', value: String(pendingCnt), tone: 'indigo' },
      ],
      chart: {
        title: 'Documents by Compliance Bucket',
        kind: 'bar',
        xKey: 'bucket',
        data: ['Expired', 'Expiring <=30d', 'Pending Review', 'Rejected', 'Valid'].map((b) => ({
          bucket: b,
          count: rows.filter((r) => r.bucket === b).length,
        })),
        series: [{ key: 'count', label: 'Documents', color: '#dc2626' }],
      },
    };
  }

  // 10. GPS_TRACKING_REPORT
  if (reportKey === 'GPS_TRACKING_REPORT') {
    const overspeedAlerts = bundle.alerts.filter(
      (a) => !a.isDeleted && a.category.toUpperCase().includes('OVERSPEED')
    );
    const deviationAlerts = bundle.alerts.filter(
      (a) => !a.isDeleted && a.category.toUpperCase().includes('DEVIATION')
    );
    const noSignalAlerts = bundle.alerts.filter(
      (a) => !a.isDeleted && a.category.toUpperCase().includes('SIGNAL')
    );
    const sosAlerts = bundle.alerts.filter(
      (a) => !a.isDeleted && a.category.toUpperCase().includes('SOS')
    );

    const rows = filteredTrips.map((t) => {
      const odoKm =
        t.startOdometer != null && t.endOdometer != null && t.endOdometer >= t.startOdometer
          ? round2(t.endOdometer - t.startOdometer)
          : null;
      const gpsAlertsCount = bundle.alerts.filter((a) => a.tripId === t.id).length;
      return {
        date: t.date,
        routeCode: t.routeCode || t.routeId,
        client: clientMap.get(t.clientId)?.name ?? t.clientId,
        cabReg: t.vehicleRegNo || 'Unassigned',
        driver: t.driverName || '—',
        plannedKm: round2(Number(t.totalKm ?? 0)),
        gpsKm: t.gpsKm != null ? round2(t.gpsKm) : null,
        odometerKm: odoKm,
        variancePct: t.kmVariancePct != null ? round2(t.kmVariancePct) : null,
        gpsStatus: t.gpsStatus || 'PENDING',
        exceptionFlag: t.kmVarianceFlagged || t.gpsApprovalRequired ? 'GPS Exception' : 'Normal',
        incidents: gpsAlertsCount,
      };
    });

    const excCount = rows.filter((r) => r.exceptionFlag === 'GPS Exception').length;

    return {
      key: reportKey,
      title: 'Live Tracking & GPS Exceptions Report',
      subtitle: 'Planned KM vs GPS KM vs Odometer KM reconciliation with tracking alert incidents',
      columns: [
        { key: 'date', label: 'Date', format: 'date' },
        { key: 'routeCode', label: 'Route' },
        { key: 'client', label: 'Client' },
        { key: 'cabReg', label: 'Cab' },
        { key: 'driver', label: 'Driver' },
        { key: 'plannedKm', label: 'Planned KM', align: 'right', format: 'km' },
        { key: 'gpsKm', label: 'GPS KM', align: 'right', format: 'km' },
        { key: 'odometerKm', label: 'Odometer KM', align: 'right', format: 'km' },
        { key: 'variancePct', label: 'Variance %', align: 'right', format: 'percent' },
        { key: 'gpsStatus', label: 'GPS Feed' },
        { key: 'exceptionFlag', label: 'Flag' },
        { key: 'incidents', label: 'Alerts', align: 'right', format: 'number' },
      ],
      rows,
      kpis: [
        { label: 'GPS Exceptions', value: String(excCount), tone: 'amber' },
        { label: 'Overspeed Alerts', value: String(overspeedAlerts.length), tone: 'amber' },
        { label: 'Route Deviations', value: String(deviationAlerts.length), tone: 'indigo' },
        { label: 'No-Signal / SOS', value: `${noSignalAlerts.length} / ${sosAlerts.length}`, tone: 'rose' },
      ],
    };
  }

  // 11. DRIVER_ACCEPTANCE_DUTY_REPORT
  if (reportKey === 'DRIVER_ACCEPTANCE_DUTY_REPORT') {
    const driverDutyMap = new Map<
      string,
      {
        driverId: string;
        driverName: string;
        vendorName: string;
        cabRegs: Set<string>;
        dutyLogsCount: number;
        totalDutyMin: number;
        accepted: number;
        rejected: number;
        responseSecs: number[];
      }
    >();

    for (const log of bundle.dutyLogs) {
      if (log.isDeleted) continue;
      if (filters.fromDate && log.dutyDate < filters.fromDate) continue;
      if (filters.toDate && log.dutyDate > filters.toDate) continue;
      if (filters.vendorId !== 'ALL' && log.ownerVendorId !== filters.vendorId && log.parentVendorId !== filters.vendorId) continue;
      const cur = driverDutyMap.get(log.driverId) ?? {
        driverId: log.driverId,
        driverName: log.driverName,
        vendorName: vendorMap.get(log.ownerVendorId)?.legalName ?? log.ownerVendorId,
        cabRegs: new Set<string>(),
        dutyLogsCount: 0,
        totalDutyMin: 0,
        accepted: 0,
        rejected: 0,
        responseSecs: [],
      };
      cur.dutyLogsCount += 1;
      cur.cabRegs.add(log.vehicleRegNo);
      let mins = Number(log.totalDutyMinutes ?? 0);
      if (!mins && log.checkInAt && (log.checkOutAt || log.dutyCompletedAt)) {
        const diffMs =
          Date.parse(log.checkOutAt || log.dutyCompletedAt || '') - Date.parse(log.checkInAt);
        if (diffMs > 0) mins = Math.round(diffMs / 60000);
      }
      cur.totalDutyMin += mins;
      driverDutyMap.set(log.driverId, cur);
    }

    for (const t of filteredTrips) {
      const dId = t.driverId || t.originalDriverId;
      if (!dId) continue;
      const cur = driverDutyMap.get(dId) ?? {
        driverId: dId,
        driverName: t.driverName || t.originalDriverName || dId,
        vendorName: t.vendorId ? vendorMap.get(t.vendorId)?.legalName ?? t.vendorId : '—',
        cabRegs: new Set<string>(),
        dutyLogsCount: 0,
        totalDutyMin: 0,
        accepted: 0,
        rejected: 0,
        responseSecs: [],
      };
      if (t.vehicleRegNo) cur.cabRegs.add(t.vehicleRegNo);
      if (t.driverAcceptedAt) cur.accepted += 1;
      if (t.driverRejectedAt) cur.rejected += 1;
      const dispatchAt = t.supervisorAllocAt || t.createdAt;
      const respondAt = t.driverAcceptedAt || t.driverRejectedAt;
      if (typeof dispatchAt === 'string' && respondAt) {
        const sec = Math.round((Date.parse(respondAt) - Date.parse(dispatchAt)) / 1000);
        if (sec >= 0 && sec < 86400) cur.responseSecs.push(sec);
      }
      driverDutyMap.set(dId, cur);
    }

    const rows = Array.from(driverDutyMap.values()).map((d) => {
      const avgRespMin =
        d.responseSecs.length > 0
          ? round2(
              d.responseSecs.reduce((a, b) => a + b, 0) / d.responseSecs.length / 60
            )
          : null;
      return {
        driverName: d.driverName,
        vendor: d.vendorName,
        cabs: Array.from(d.cabRegs).join(', ') || '—',
        dutyDays: d.dutyLogsCount,
        dutyHours: round2(d.totalDutyMin / 60),
        acceptedTrips: d.accepted,
        rejectedTrips: d.rejected,
        avgResponseMin: avgRespMin,
      };
    });

    return {
      key: reportKey,
      title: 'Driver App Acceptance & Duty Hours Report',
      subtitle: 'Driver trip acceptance vs rejection, response time, and logged duty hours per driver/cab',
      columns: [
        { key: 'driverName', label: 'Driver' },
        { key: 'vendor', label: 'Vendor' },
        { key: 'cabs', label: 'Cab(s) Driven' },
        { key: 'dutyDays', label: 'Duty Shifts', align: 'right', format: 'number' },
        { key: 'dutyHours', label: 'Duty Hours', align: 'right', format: 'number' },
        { key: 'acceptedTrips', label: 'Accepted', align: 'right', format: 'number' },
        { key: 'rejectedTrips', label: 'Rejected', align: 'right', format: 'number' },
        { key: 'avgResponseMin', label: 'Avg Resp (min)', align: 'right', format: 'minutes' },
      ],
      rows,
      kpis: [
        { label: 'Active Drivers', value: String(rows.length) },
        {
          label: 'Total Duty Hours',
          value: `${round2(rows.reduce((s, r) => s + Number(r.dutyHours), 0))}h`,
          tone: 'indigo',
        },
        {
          label: 'Accepted Trips',
          value: String(rows.reduce((s, r) => s + Number(r.acceptedTrips), 0)),
          tone: 'emerald',
        },
        {
          label: 'Rejected Trips',
          value: String(rows.reduce((s, r) => s + Number(r.rejectedTrips), 0)),
          tone: 'rose',
        },
      ],
    };
  }

  // 12. CAB_IDLE_DEADKM_SLA_REPORT
  if (reportKey === 'CAB_IDLE_DEADKM_SLA_REPORT') {
    const sla = buildCabIdleAndDeadKmReport({
      events: bundle.freeCabEvents,
      fromDate: filters.fromDate,
      toDate: filters.toDate,
      vendorFilter: filters.vendorId,
    });
    const rows = sla.cycles.map((c) => ({
      date: c.date,
      regNo: c.regNo,
      driverName: c.driverName,
      vendor: vendorMap.get(c.vendorId)?.legalName ?? c.vendorId,
      address: c.address,
      idleMinutes: c.idleMinutes,
      deadKm: round2(c.deadKm),
      ackSec: c.ackLatencySec != null ? round2(c.ackLatencySec / 60) : null,
      allocSec: c.allocLatencySec != null ? round2(c.allocLatencySec / 60) : null,
      supervisor: c.supervisorName,
      outcome: c.resolutionAction,
    }));

    return {
      key: reportKey,
      title: 'Cab Idle Time, Dead Km & Supervisor SLA',
      subtitle: 'Duty Complete -> Acknowledge -> Re-allocation latency, idle minutes, and dead-head KM',
      columns: [
        { key: 'date', label: 'Date', format: 'date' },
        { key: 'regNo', label: 'Cab' },
        { key: 'driverName', label: 'Driver' },
        { key: 'vendor', label: 'Vendor' },
        { key: 'address', label: 'Free Location' },
        { key: 'idleMinutes', label: 'Idle Min', align: 'right', format: 'minutes' },
        { key: 'deadKm', label: 'Dead KM', align: 'right', format: 'km' },
        { key: 'ackSec', label: 'Ack SLA', align: 'right', format: 'minutes' },
        { key: 'allocSec', label: 'Alloc SLA', align: 'right', format: 'minutes' },
        { key: 'supervisor', label: 'Supervisor' },
        { key: 'outcome', label: 'Outcome' },
      ],
      rows,
      kpis: [
        { label: 'Free Cab Cycles', value: String(sla.cycles.length) },
        { label: 'Total Idle Time', value: `${sla.totalIdleMinutes} min`, tone: 'amber' },
        { label: 'Total Dead KM', value: `${sla.totalDeadKm.toFixed(1)} km`, tone: 'indigo' },
        {
          label: 'Avg Ack / Alloc',
          value: `${sla.avgAckSec ?? 0}s / ${sla.avgAllocSec ?? 0}s`,
          tone: 'emerald',
        },
      ],
      secondaryPanel: {
        title: 'Supervisor Response SLA Scorecard',
        columns: [
          { key: 'supervisorName', label: 'Supervisor' },
          { key: 'eventsHandled', label: 'Handled', align: 'right', format: 'number' },
          { key: 'allocationsCount', label: 'Re-Allocated', align: 'right', format: 'number' },
          { key: 'avgAckMin', label: 'Avg Ack', align: 'right', format: 'minutes' },
          { key: 'avgAllocMin', label: 'Avg Alloc', align: 'right', format: 'minutes' },
          { key: 'escalatedCount', label: 'Escalated', align: 'right', format: 'number' },
        ],
        rows: sla.bySupervisor.map((s) => ({
          supervisorName: s.supervisorName,
          eventsHandled: s.eventsHandled,
          allocationsCount: s.allocationsCount,
          avgAckMin: s.avgAckSec != null ? round2(s.avgAckSec / 60) : null,
          avgAllocMin: s.avgAllocSec != null ? round2(s.avgAllocSec / 60) : null,
          escalatedCount: s.escalatedCount,
        })),
      },
    };
  }

  // 13. GUARD_ROUTE_REPORT
  if (reportKey === 'GUARD_ROUTE_REPORT') {
    const showClient = isPlatform || isClient;
    const showVendor = isPlatform || isVendor;
    const showSub = isPlatform || isVendor || orgType === 'subvendor';

    const guardTrips = filteredTrips.filter((t) => Boolean(t.guard?.required || t.escortNeeded));
    let clientTotal = 0;
    let vendorTotal = 0;
    let subTotal = 0;
    let boardedCount = 0;

    const rows = guardTrips.map((trip) => {
      const primaryZoneId = trip.originalZoneIds?.[0] ?? trip.stops[0]?.zoneId ?? '';
      const cfg = bundle.configsMap.get(trip.clientId);
      const billing = computeTripGuardAmounts({
        tripDate: trip.date,
        clientId: trip.clientId,
        siteId: trip.siteId,
        zoneId: primaryZoneId,
        vehicleTypeId: trip.vehicleTypeId,
        tripType: trip.direction,
        shift: shiftMap.get(trip.shiftId) ?? null,
        nightShift: trip.nightShift,
        vendorId: trip.vendorId,
        subVendorId: trip.subVendorId,
        guard: trip.guard,
        escortNeeded: trip.escortNeeded,
        escortVerified: trip.escortVerified,
        rateCards: bundle.rateCards,
        guardRules: mergeGuardRules(cfg),
        assumeBoardedForEstimate: false,
      });
      const boarded = Boolean(trip.guard ? trip.guard.boarded : trip.escortVerified);
      const chargeable = trip.guard ? trip.guard.chargeable !== false : true;
      if (boarded) boardedCount++;
      clientTotal += billing.clientGuardAmount;
      vendorTotal += billing.vendorGuardAmount;
      subTotal += billing.subVendorGuardAmount;

      return {
        date: trip.date,
        routeCode: trip.routeCode || trip.routeId,
        client: clientMap.get(trip.clientId)?.name ?? trip.clientId,
        cabReg: trip.vehicleRegNo || 'Unassigned',
        guardName: trip.guard?.guardName || 'Vendor to assign',
        boarded: boarded ? 'Yes' : 'No',
        chargeable: chargeable ? 'Yes' : 'No',
        override: trip.guard?.supervisorOverride ? 'Override' : 'No',
        ...(showClient ? { clientGuard: billing.clientGuardAmount } : {}),
        ...(showVendor ? { vendorGuard: billing.vendorGuardAmount } : {}),
        ...(showSub ? { subVendorGuard: billing.subVendorGuardAmount } : {}),
      };
    });

    return {
      key: reportKey,
      title: 'Security Guard Route & Billing Report',
      subtitle: 'Guard boarding compliance, supervisor overrides, and party-scoped guard charges',
      columns: [
        { key: 'date', label: 'Date', format: 'date' },
        { key: 'routeCode', label: 'Route' },
        { key: 'client', label: 'Client' },
        { key: 'cabReg', label: 'Cab' },
        { key: 'guardName', label: 'Guard' },
        { key: 'boarded', label: 'Boarded' },
        { key: 'chargeable', label: 'Chargeable' },
        { key: 'override', label: 'Override' },
        ...(showClient ? [{ key: 'clientGuard', label: 'Client Guard', align: 'right' as const, format: 'currency' as const }] : []),
        ...(showVendor ? [{ key: 'vendorGuard', label: 'Vendor Guard', align: 'right' as const, format: 'currency' as const }] : []),
        ...(showSub ? [{ key: 'subVendorGuard', label: 'Sub-Vendor Guard', align: 'right' as const, format: 'currency' as const }] : []),
      ],
      rows,
      kpis: [
        { label: 'Guard Routes', value: String(rows.length) },
        { label: 'Guard Boarded', value: String(boardedCount), tone: 'emerald' },
        ...(showClient
          ? [{ label: 'Client Guard Total', value: `₹${round2(clientTotal).toLocaleString('en-IN')}`, tone: 'indigo' as const }]
          : []),
        ...(showVendor
          ? [{ label: 'Vendor Guard Total', value: `₹${round2(vendorTotal).toLocaleString('en-IN')}` }]
          : []),
      ],
    };
  }

  // 14. TAXI_REPLACEMENT_REPORT
  if (reportKey === 'TAXI_REPLACEMENT_REPORT') {
    const dedByDep = new Map(bundle.cabDeductions.map((d) => [d.deploymentId, d]));
    const offenderMap = new Map<
      string,
      { regNo: string; driverName: string; vendor: string; incidents: number; taxiCost: number; recovered: number }
    >();

    const filteredDeps = bundle.taxiDeployments.filter((dep) => {
      if (filters.fromDate && dep.date < filters.fromDate) return false;
      if (filters.toDate && dep.date > filters.toDate) return false;
      if (filters.clientId !== 'ALL' && dep.clientId !== filters.clientId) return false;
      if (filters.siteId !== 'ALL' && dep.siteId !== filters.siteId) return false;
      if (filters.shiftId !== 'ALL' && dep.shiftId !== filters.shiftId) return false;
      if (
        filters.vendorId !== 'ALL' &&
        dep.originalVendorId !== filters.vendorId &&
        dep.originalSubVendorId !== filters.vendorId
      ) {
        return false;
      }
      if (filters.subVendorId !== 'ALL' && dep.originalSubVendorId !== filters.subVendorId) {
        return false;
      }
      return true;
    });

    let totalCost = 0;
    let totalDeducted = 0;
    let totalRecovered = 0;

    const rows = filteredDeps.map((dep) => {
      const ded = dedByDep.get(dep.id);
      const deducted = ded?.amount ?? dep.deductionAmount ?? 0;
      const recovered =
        ded && (ded.status === 'Approved' || ded.status === 'Applied') ? ded.amount : 0;
      totalCost += Number(dep.taxiAmount || 0);
      totalDeducted += Number(deducted || 0);
      totalRecovered += Number(recovered || 0);

      const offKey = dep.originalVehicleRegNo || dep.originalDriverName || 'UNASSIGNED';
      const off = offenderMap.get(offKey) ?? {
        regNo: dep.originalVehicleRegNo || 'Unassigned',
        driverName: dep.originalDriverName || '—',
        vendor: vendorMap.get(dep.ownerPartyId)?.legalName ?? dep.ownerPartyId,
        incidents: 0,
        taxiCost: 0,
        recovered: 0,
      };
      off.incidents += 1;
      off.taxiCost += Number(dep.taxiAmount || 0);
      off.recovered += Number(recovered || 0);
      offenderMap.set(offKey, off);

      return {
        date: dep.date,
        routes: dep.routeCodes.join(', '),
        client: clientMap.get(dep.clientId)?.name ?? dep.clientId,
        originalCab: dep.originalVehicleRegNo || 'Unassigned',
        originalDriver: dep.originalDriverName || '—',
        vendor: vendorMap.get(dep.ownerPartyId)?.legalName ?? dep.ownerPartyId,
        reason: dep.reasonLabel,
        taxiRegNo: dep.taxiRegNo,
        taxiCost: dep.taxiAmount,
        deductedAmount: deducted,
        recoveredAmount: recovered,
        status: ded?.status ?? 'Pending',
      };
    });

    const repeatOffenders = Array.from(offenderMap.values()).sort(
      (a, b) => b.incidents - a.incidents
    );

    return {
      key: reportKey,
      title: 'Replacement Taxi, Recovery & Repeat Offenders Report',
      subtitle: 'External taxi deployments, cab deduction recovery, net loss, and repeat offenders',
      columns: [
        { key: 'date', label: 'Date', format: 'date' },
        { key: 'routes', label: 'Route(s)' },
        { key: 'client', label: 'Client' },
        { key: 'originalCab', label: 'Original Cab' },
        { key: 'originalDriver', label: 'Original Driver' },
        { key: 'vendor', label: 'Vendor' },
        { key: 'reason', label: 'Reason' },
        { key: 'taxiRegNo', label: 'Taxi Reg' },
        { key: 'taxiCost', label: 'Taxi Cost', align: 'right', format: 'currency' },
        { key: 'deductedAmount', label: 'Deducted', align: 'right', format: 'currency' },
        { key: 'recoveredAmount', label: 'Recovered', align: 'right', format: 'currency' },
        { key: 'status', label: 'Status' },
      ],
      rows,
      kpis: [
        { label: 'Deployments', value: String(rows.length) },
        { label: 'Taxi Cost', value: `₹${round2(totalCost).toLocaleString('en-IN')}` },
        { label: 'Cab Deducted', value: `₹${round2(totalDeducted).toLocaleString('en-IN')}`, tone: 'amber' },
        { label: 'Recovered', value: `₹${round2(totalRecovered).toLocaleString('en-IN')}`, tone: 'emerald' },
      ],
      secondaryPanel: {
        title: 'Repeat Offenders Ranking (By Replacement Count)',
        columns: [
          { key: 'regNo', label: 'Cab Reg No' },
          { key: 'driverName', label: 'Driver' },
          { key: 'vendor', label: 'Vendor' },
          { key: 'incidents', label: 'Deployments', align: 'right', format: 'number' },
          { key: 'taxiCost', label: 'Taxi Cost', align: 'right', format: 'currency' },
          { key: 'recovered', label: 'Recovered', align: 'right', format: 'currency' },
        ],
        rows: repeatOffenders,
      },
    };
  }

  // 15. MESSAGING_REPORT
  if (reportKey === 'MESSAGING_REPORT') {
    const filteredMsgs = bundle.messages.filter((m) => {
      if (filters.fromDate && m.date < filters.fromDate) return false;
      if (filters.toDate && m.date > filters.toDate) return false;
      if (filters.clientId !== 'ALL' && m.clientId !== filters.clientId) return false;
      if (filters.vendorId !== 'ALL' && m.vendorId !== filters.vendorId) return false;
      return true;
    });
    const coverages = buildRosterCoverageReports(filteredMsgs, filteredTrips);

    const rows = coverages.map((c) => ({
      date: c.date,
      rosterId: c.rosterId,
      client: clientMap.get(c.clientId)?.name ?? c.clientId,
      driversSent: `${c.driversSent} / ${c.driversTotal}`,
      driversSkipped: c.driversSkipped,
      employeesSent: `${c.employeesSent} / ${c.employeesTotal}`,
      employeesPending: c.employeesPending,
      employeesSkipped: c.employeesSkipped,
      sentBy:
        c.sentByBreakdown.map((s) => `${s.userName} (${s.count})`).join(', ') || 'Pending',
    }));

    const sentTotal = filteredMsgs.filter((m) => m.status === 'Sent' || m.status === 'Opened').length;
    const skippedTotal = filteredMsgs.filter((m) => m.status === 'Skipped' || !m.phoneValid).length;
    const preparedTotal = filteredMsgs.length;

    return {
      key: reportKey,
      title: 'Zero-Cost Messaging Dispatch Report',
      subtitle: 'Prepared, sent, skipped/invalid phone coverage per roster and sender audit',
      columns: [
        { key: 'date', label: 'Date', format: 'date' },
        { key: 'rosterId', label: 'Roster ID' },
        { key: 'client', label: 'Client' },
        { key: 'driversSent', label: 'Drivers Sent' },
        { key: 'driversSkipped', label: 'Drv Skipped', align: 'right', format: 'number' },
        { key: 'employeesSent', label: 'Employees Sent' },
        { key: 'employeesPending', label: 'Emp Pending', align: 'right', format: 'number' },
        { key: 'employeesSkipped', label: 'Emp Skipped/Inv', align: 'right', format: 'number' },
        { key: 'sentBy', label: 'Sent By' },
      ],
      rows,
      kpis: [
        { label: 'Total Prepared', value: String(preparedTotal) },
        { label: 'Sent / Opened', value: String(sentTotal), tone: 'emerald' },
        { label: 'Skipped / Invalid Phone', value: String(skippedTotal), tone: 'rose' },
      ],
    };
  }

  // 16. CLUBBING_REPORT
  if (reportKey === 'CLUBBING_REPORT') {
    const filteredRosters = bundle.rosters.filter((r) => {
      if (filters.fromDate && r.date < filters.fromDate) return false;
      if (filters.toDate && r.date > filters.toDate) return false;
      if (filters.clientId !== 'ALL' && r.clientId !== filters.clientId) return false;
      if (filters.siteId !== 'ALL' && r.siteId !== filters.siteId) return false;
      return true;
    });

    const rows: Array<Record<string, string | number | null>> = [];
    let totalRoutesClubbed = 0;
    let totalCabsSaved = 0;
    let totalKmSaved = 0;

    for (const r of filteredRosters) {
      for (const ch of r.clubHistory ?? []) {
        if (ch.action === 'UNDO') continue;
        const cabsSaved = Math.max(0, ch.routeCountBefore - ch.routeCountAfter);
        const kmSaved = round2(Math.max(0, ch.totalKmBefore - ch.totalKmAfter));
        const utilLift = round2(ch.seatUtilAfterPct - ch.seatUtilBeforePct);
        totalRoutesClubbed += ch.clubbedRouteIds.length || cabsSaved + 1;
        totalCabsSaved += cabsSaved;
        totalKmSaved += kmSaved;

        rows.push({
          date: r.date,
          roster: r.title || r.id,
          client: clientMap.get(r.clientId)?.name ?? r.clientId,
          action: ch.action,
          routesBefore: ch.routeCountBefore,
          routesAfter: ch.routeCountAfter,
          cabsSaved,
          utilBeforePct: ch.seatUtilBeforePct,
          utilAfterPct: ch.seatUtilAfterPct,
          utilGainPct: utilLift,
          kmSaved,
          summary: ch.summary,
        });
      }
    }

    return {
      key: reportKey,
      title: 'Route Clubbing & Fleet Consolidation Report',
      subtitle: 'Clubbed route operations, cabs saved, seat utilisation improvement %, and KM saved',
      columns: [
        { key: 'date', label: 'Date', format: 'date' },
        { key: 'roster', label: 'Roster' },
        { key: 'client', label: 'Client' },
        { key: 'action', label: 'Club Mode' },
        { key: 'routesBefore', label: 'Before', align: 'right', format: 'number' },
        { key: 'routesAfter', label: 'After', align: 'right', format: 'number' },
        { key: 'cabsSaved', label: 'Cabs Saved', align: 'right', format: 'number' },
        { key: 'utilBeforePct', label: 'Util Before', align: 'right', format: 'percent' },
        { key: 'utilAfterPct', label: 'Util After', align: 'right', format: 'percent' },
        { key: 'utilGainPct', label: 'Gain %', align: 'right', format: 'percent' },
        { key: 'kmSaved', label: 'KM Saved', align: 'right', format: 'km' },
      ],
      rows,
      kpis: [
        { label: 'Clubbing Events', value: String(rows.length) },
        { label: 'Routes Clubbed', value: String(totalRoutesClubbed), tone: 'indigo' },
        { label: 'Total Cabs Saved', value: String(totalCabsSaved), tone: 'emerald' },
        { label: 'KM Saved', value: `${round2(totalKmSaved)} km`, tone: 'emerald' },
      ],
    };
  }

  // 17, 18, 19. CAB_STATEMENT_REPORT / CAB_PROFITABILITY_REPORT / CAB_ALLOC_VS_OPERATED_REPORT
  if (
    reportKey === 'CAB_STATEMENT_REPORT' ||
    reportKey === 'CAB_PROFITABILITY_REPORT' ||
    reportKey === 'CAB_ALLOC_VS_OPERATED_REPORT'
  ) {
    const billingMonth = (filters.fromDate || filters.toDate || todayIso).slice(0, 7);
    const portfolio = buildCabWiseBillingPortfolio({
      billingMonth,
      trips: filteredTrips,
      rosters: bundle.rosters,
      vehicles: bundle.vehicles,
      drivers: bundle.drivers,
      dutyLogs: bundle.dutyLogs,
      deductions: bundle.cabDeductions,
      rateCards: bundle.rateCards,
      zones: bundle.zones,
      vehicleTypes: bundle.vehicleTypes,
      shifts: bundle.shifts,
      vendors: bundle.vendors,
      clients: bundle.clients,
      configsMap: bundle.configsMap,
      scopeFilter: { orgType: bundle.user.orgType, orgId: bundle.user.orgId },
    });

    if (reportKey === 'CAB_PROFITABILITY_REPORT') {
      const rows = portfolio.cabStatements.map((c) => ({
        vehicleRegNo: c.vehicleRegNo,
        vehicleType: c.vehicleTypeName,
        owner: c.ownerPartyName,
        trips: c.totalTrips,
        gpsKm: c.totalGpsKm,
        clientRevenue: c.clientRevenueTotal,
        ownerPayable: c.netPayable,
        marginAmount: c.marginAmount,
        marginPct: c.marginPct,
      }));
      return {
        key: reportKey,
        title: `Cab Profitability Report (${billingMonth})`,
        subtitle: 'Client billing revenue vs cab owner net payable, gross margin ₹ & %',
        columns: [
          { key: 'vehicleRegNo', label: 'Cab Reg No' },
          { key: 'vehicleType', label: 'Type' },
          { key: 'owner', label: 'Owner' },
          { key: 'trips', label: 'Trips', align: 'right', format: 'number' },
          { key: 'gpsKm', label: 'GPS KM', align: 'right', format: 'km' },
          { key: 'clientRevenue', label: 'Client Revenue', align: 'right', format: 'currency' },
          { key: 'ownerPayable', label: 'Cab Cost', align: 'right', format: 'currency' },
          { key: 'marginAmount', label: 'Margin ₹', align: 'right', format: 'currency' },
          { key: 'marginPct', label: 'Margin %', align: 'right', format: 'percent' },
        ],
        rows,
        kpis: [
          { label: 'Cabs Evaluated', value: String(rows.length) },
          {
            label: 'Client Revenue',
            value: `₹${round2(rows.reduce((s, r) => s + Number(r.clientRevenue), 0)).toLocaleString('en-IN')}`,
            tone: 'indigo',
          },
          {
            label: 'Cab Payable Cost',
            value: `₹${round2(rows.reduce((s, r) => s + Number(r.ownerPayable), 0)).toLocaleString('en-IN')}`,
          },
          {
            label: 'Gross Margin',
            value: `₹${round2(rows.reduce((s, r) => s + Number(r.marginAmount), 0)).toLocaleString('en-IN')}`,
            tone: 'emerald',
          },
        ],
        chart: {
          title: 'Top 10 Cabs: Client Revenue vs Owner Cost',
          kind: 'bar',
          xKey: 'vehicleRegNo',
          data: rows.slice(0, 10),
          series: [
            { key: 'clientRevenue', label: 'Client Revenue', color: '#0d9488' },
            { key: 'ownerPayable', label: 'Owner Cost', color: '#64748b' },
          ],
          valueFormat: 'currency',
        },
      };
    }

    if (reportKey === 'CAB_ALLOC_VS_OPERATED_REPORT') {
      const reconMap = new Map(portfolio.reconciliationRows.map((r) => [r.cabKey, r]));
      const rows = portfolio.cabStatements.map((c) => {
        const recon = reconMap.get(c.cabKey);
        const allocated = recon?.allocatedCount ?? c.totalTrips;
        const operated = recon?.operatedCount ?? c.totalTrips;
        const billed = recon?.billableCount ?? c.totalTrips;
        return {
          vehicleRegNo: c.vehicleRegNo,
          owner: c.ownerPartyName,
          dutyDays: c.dutyDays,
          idleDays: c.idleDays,
          tripsPerDay: c.tripsPerDay,
          kmPerDay: c.kmPerDay,
          seatUtilPct: c.seatUtilizationPct,
          allocatedTrips: allocated,
          operatedTrips: operated,
          billedTrips: billed,
          unoperatedGap: Math.max(0, allocated - operated),
          unbilledGap: Math.max(0, operated - billed),
        };
      });
      return {
        key: reportKey,
        title: `Cab Utilisation & Allocated vs Operated vs Billed (${billingMonth})`,
        subtitle: 'Duty vs idle days, seat occupancy, and allocated -> operated -> billed leak funnel',
        columns: [
          { key: 'vehicleRegNo', label: 'Cab Reg No' },
          { key: 'owner', label: 'Owner' },
          { key: 'dutyDays', label: 'Duty Days', align: 'right', format: 'number' },
          { key: 'idleDays', label: 'Idle Days', align: 'right', format: 'number' },
          { key: 'tripsPerDay', label: 'Trips/Day', align: 'right', format: 'number' },
          { key: 'kmPerDay', label: 'KM/Day', align: 'right', format: 'km' },
          { key: 'seatUtilPct', label: 'Seat Util %', align: 'right', format: 'percent' },
          { key: 'allocatedTrips', label: 'Allocated', align: 'right', format: 'number' },
          { key: 'operatedTrips', label: 'Operated', align: 'right', format: 'number' },
          { key: 'billedTrips', label: 'Billed', align: 'right', format: 'number' },
          { key: 'unoperatedGap', label: 'Not Operated', align: 'right', format: 'number' },
        ],
        rows,
        kpis: [
          {
            label: 'Total Allocated',
            value: String(rows.reduce((s, r) => s + Number(r.allocatedTrips), 0)),
          },
          {
            label: 'Operated (Driver App)',
            value: String(rows.reduce((s, r) => s + Number(r.operatedTrips), 0)),
            tone: 'indigo',
          },
          {
            label: 'Billed Trips',
            value: String(rows.reduce((s, r) => s + Number(r.billedTrips), 0)),
            tone: 'emerald',
          },
          {
            label: 'Not Operated Gap',
            value: String(rows.reduce((s, r) => s + Number(r.unoperatedGap), 0)),
            tone: 'amber',
          },
        ],
      };
    }

    // CAB_STATEMENT_REPORT
    const rows = portfolio.cabStatements.map((c) => ({
      vehicleRegNo: c.vehicleRegNo,
      vehicleType: c.vehicleTypeName,
      owner: c.ownerPartyName,
      billingModel: c.billingModel === 'MONTHLY_FIXED_PACKAGE' ? 'Fixed Package' : 'Per Trip',
      trips: c.totalTrips,
      totalGpsKm: c.totalGpsKm,
      tripAmountsExGuard: c.tripAmountsExGuardTotal,
      guardCharges: c.guardChargesTotal,
      otherAddOns: c.otherAddOnsTotal,
      penalties: c.penaltiesTotal,
      taxiDeductions: c.taxiDeductionsTotal,
      netPayable: c.netPayable,
    }));

    return {
      key: reportKey,
      title: `Cab-Wise Monthly Statement Report (${billingMonth})`,
      subtitle: 'Trip Ex-Guard + Guard Charges + Add-ons - Penalties - Taxi Deductions = Net Payable',
      columns: [
        { key: 'vehicleRegNo', label: 'Cab Reg No' },
        { key: 'vehicleType', label: 'Type' },
        { key: 'owner', label: 'Owner' },
        { key: 'billingModel', label: 'Model' },
        { key: 'trips', label: 'Trips', align: 'right', format: 'number' },
        { key: 'totalGpsKm', label: 'GPS KM', align: 'right', format: 'km' },
        { key: 'tripAmountsExGuard', label: 'Trips Ex-Guard', align: 'right', format: 'currency' },
        { key: 'guardCharges', label: 'Guard ₹', align: 'right', format: 'currency' },
        { key: 'penalties', label: 'Penalties', align: 'right', format: 'currency' },
        { key: 'taxiDeductions', label: 'Taxi Ded', align: 'right', format: 'currency' },
        { key: 'netPayable', label: 'Net Payable', align: 'right', format: 'currency' },
      ],
      rows,
      kpis: [
        { label: 'Billed Cabs', value: String(rows.length) },
        {
          label: 'Ex-Guard Trips Total',
          value: `₹${round2(rows.reduce((s, r) => s + Number(r.tripAmountsExGuard), 0)).toLocaleString('en-IN')}`,
        },
        {
          label: 'Taxi Deductions',
          value: `₹${round2(rows.reduce((s, r) => s + Number(r.taxiDeductions), 0)).toLocaleString('en-IN')}`,
          tone: 'rose',
        },
        {
          label: 'Net Cab Payable',
          value: `₹${round2(rows.reduce((s, r) => s + Number(r.netPayable), 0)).toLocaleString('en-IN')}`,
          tone: 'emerald',
        },
      ],
    };
  }

  // Filter invoices for Financial Reports
  const filteredInvoices = bundle.invoices.filter((inv) => {
    if (inv.isDeleted || inv.status === 'Cancelled') return false;
    if (filters.fromDate && inv.invoiceDate < filters.fromDate) return false;
    if (filters.toDate && inv.invoiceDate > filters.toDate) return false;
    if (filters.clientId !== 'ALL' && inv.clientId && inv.clientId !== filters.clientId) return false;
    if (
      filters.vendorId !== 'ALL' &&
      inv.invoiceType !== 'CLIENT_INVOICE' &&
      inv.partyId !== filters.vendorId &&
      inv.parentVendorId !== filters.vendorId
    ) {
      return false;
    }
    return true;
  });

  // 20, 21, 22. CLIENT_BILLING_REPORT / VENDOR_PAYABLE_REPORT / SUBVENDOR_PAYABLE_REPORT
  if (
    reportKey === 'CLIENT_BILLING_REPORT' ||
    reportKey === 'VENDOR_PAYABLE_REPORT' ||
    reportKey === 'SUBVENDOR_PAYABLE_REPORT'
  ) {
    const targetType =
      reportKey === 'CLIENT_BILLING_REPORT'
        ? 'CLIENT_INVOICE'
        : reportKey === 'VENDOR_PAYABLE_REPORT'
        ? 'VENDOR_STATEMENT'
        : 'SUB_VENDOR_STATEMENT';

    const invList = filteredInvoices.filter((i) => i.invoiceType === targetType);
    const rows = invList.map((inv) => ({
      invoiceNumber: inv.invoiceNumber,
      billingMonth: inv.billingMonth,
      partyName: inv.partyName,
      tripCount: inv.tripCount,
      taxableSubtotal: inv.taxableSubtotal,
      totalTax: inv.totalTaxAmount,
      tdsAmount: inv.tdsAmount,
      deductionsTotal: inv.deductionsTotal,
      grandTotal: inv.grandTotal,
      paidAmount: inv.paidAmount,
      outstandingAmount: inv.outstandingAmount,
      status: inv.status,
    }));

    return {
      key: reportKey,
      title:
        targetType === 'CLIENT_INVOICE'
          ? 'Client-Wise Billing Report'
          : targetType === 'VENDOR_STATEMENT'
          ? 'Vendor Payable Statements Report'
          : 'Sub-Vendor Payable Statements Report',
      subtitle: 'Monthly generated invoices/statements, GST, TDS, deductions, and settlement status',
      columns: [
        { key: 'invoiceNumber', label: 'Invoice / Stmt #' },
        { key: 'billingMonth', label: 'Month' },
        { key: 'partyName', label: 'Party' },
        { key: 'tripCount', label: 'Trips', align: 'right', format: 'number' },
        { key: 'taxableSubtotal', label: 'Taxable', align: 'right', format: 'currency' },
        { key: 'totalTax', label: 'GST', align: 'right', format: 'currency' },
        { key: 'tdsAmount', label: 'TDS', align: 'right', format: 'currency' },
        { key: 'deductionsTotal', label: 'Deductions', align: 'right', format: 'currency' },
        { key: 'grandTotal', label: 'Grand Total', align: 'right', format: 'currency' },
        { key: 'paidAmount', label: 'Paid', align: 'right', format: 'currency' },
        { key: 'outstandingAmount', label: 'Balance', align: 'right', format: 'currency' },
        { key: 'status', label: 'Status' },
      ],
      rows,
      kpis: [
        { label: 'Invoices / Stmts', value: String(rows.length) },
        {
          label: 'Grand Total',
          value: `₹${round2(rows.reduce((s, r) => s + Number(r.grandTotal), 0)).toLocaleString('en-IN')}`,
          tone: 'indigo',
        },
        {
          label: 'Paid / Settled',
          value: `₹${round2(rows.reduce((s, r) => s + Number(r.paidAmount), 0)).toLocaleString('en-IN')}`,
          tone: 'emerald',
        },
        {
          label: 'Outstanding',
          value: `₹${round2(rows.reduce((s, r) => s + Number(r.outstandingAmount), 0)).toLocaleString('en-IN')}`,
          tone: 'amber',
        },
      ],
    };
  }

  // 23. ZONE_REVENUE_REPORT
  if (reportKey === 'ZONE_REVENUE_REPORT') {
    const zMap = new Map<
      string,
      { zoneName: string; clientName: string; trips: number; km: number; amount: number }
    >();
    for (const t of filteredTrips) {
      if (isTripCancelled(t) || t.status === 'No-show') continue;
      const zId = t.originalZoneIds?.[0] ?? t.stops[0]?.zoneId ?? 'UNMAPPED';
      const key = `${t.clientId}__${zId}`;
      const evalRes = t.rateSnapshot ?? computeTripEval(t, bundle, zoneMap, shiftMap, vtMap);
      const cur = zMap.get(key) ?? {
        zoneName: zoneMap.get(zId)?.name ?? (zId === 'UNMAPPED' ? 'Unmapped Zone' : zId),
        clientName: clientMap.get(t.clientId)?.name ?? t.clientId,
        trips: 0,
        km: 0,
        amount: 0,
      };
      cur.trips += 1;
      cur.km += computeTripKm(t);
      cur.amount += Number(evalRes.clientTotalBillable || 0);
      zMap.set(key, cur);
    }
    const rows = Array.from(zMap.values())
      .map((z) => ({
        zoneName: z.zoneName,
        clientName: z.clientName,
        trips: z.trips,
        totalKm: round2(z.km),
        revenue: round2(z.amount),
        avgPerTrip: z.trips > 0 ? round2(z.amount / z.trips) : 0,
      }))
      .sort((a, b) => Number(b.revenue) - Number(a.revenue));

    return {
      key: reportKey,
      title: isClient ? 'Zone-Wise Spend Breakdown' : 'Zone-Wise Revenue Report',
      subtitle: 'Trip volume, total distance, and client billing across service zones',
      columns: [
        { key: 'zoneName', label: 'Zone' },
        { key: 'clientName', label: 'Client' },
        { key: 'trips', label: 'Trips', align: 'right', format: 'number' },
        { key: 'totalKm', label: 'Total KM', align: 'right', format: 'km' },
        { key: 'revenue', label: isClient ? 'Spend ₹' : 'Revenue ₹', align: 'right', format: 'currency' },
        { key: 'avgPerTrip', label: 'Avg / Trip', align: 'right', format: 'currency' },
      ],
      rows,
      kpis: [
        { label: 'Active Zones', value: String(rows.length) },
        {
          label: 'Total Trips',
          value: String(rows.reduce((s, r) => s + Number(r.trips), 0)),
        },
        {
          label: isClient ? 'Total Zone Spend' : 'Total Zone Revenue',
          value: `₹${round2(rows.reduce((s, r) => s + Number(r.revenue), 0)).toLocaleString('en-IN')}`,
          tone: 'indigo',
        },
      ],
      chart: {
        title: 'Revenue by Top Zones',
        kind: 'bar',
        xKey: 'zoneName',
        data: rows.slice(0, 10),
        series: [{ key: 'revenue', label: isClient ? 'Spend' : 'Revenue', color: '#0d9488' }],
        valueFormat: 'currency',
      },
    };
  }

  // 24. MARGIN_REPORT
  if (reportKey === 'MARGIN_REPORT') {
    let clientSum = 0;
    let vendorSum = 0;
    const rows = filteredTrips
      .filter((t) => !isTripCancelled(t) && t.status !== 'No-show')
      .map((t) => {
        const snap = t.rateSnapshot ?? computeTripEval(t, bundle, zoneMap, shiftMap, vtMap);
        const cAmt = Number(snap.clientTotalBillable || 0);
        const vAmt = Number(snap.vendorTotalPayable || 0);
        const sAmt = Number(snap.subVendorTotalPayable || 0);
        const grossMargin = round2(cAmt - vAmt);
        const vendorMargin = t.subVendorId ? round2(vAmt - sAmt) : 0;
        clientSum += cAmt;
        vendorSum += vAmt;
        return {
          date: t.date,
          routeCode: t.routeCode || t.routeId,
          client: clientMap.get(t.clientId)?.name ?? t.clientId,
          vendor: t.vendorId ? vendorMap.get(t.vendorId)?.legalName ?? t.vendorId : '—',
          clientAmount: round2(cAmt),
          vendorAmount: round2(vAmt),
          subVendorAmount: round2(sAmt),
          grossMargin,
          marginPct: cAmt > 0 ? round2((grossMargin / cAmt) * 100) : 0,
          vendorSpread: vendorMargin,
        };
      });

    const netMargin = round2(clientSum - vendorSum);
    const marginPct = clientSum > 0 ? round2((netMargin / clientSum) * 100) : 0;

    return {
      key: reportKey,
      title: 'Three-Way Trip Margin Report',
      subtitle: 'Client Revenue vs Vendor Cost vs Sub-Vendor Cost with per-trip gross margin',
      columns: [
        { key: 'date', label: 'Date', format: 'date' },
        { key: 'routeCode', label: 'Route' },
        { key: 'client', label: 'Client' },
        { key: 'vendor', label: 'Vendor' },
        { key: 'clientAmount', label: 'Client ₹', align: 'right', format: 'currency' },
        { key: 'vendorAmount', label: 'Vendor ₹', align: 'right', format: 'currency' },
        { key: 'subVendorAmount', label: 'Sub-Vendor ₹', align: 'right', format: 'currency' },
        { key: 'grossMargin', label: 'Platform Margin', align: 'right', format: 'currency' },
        { key: 'marginPct', label: 'Margin %', align: 'right', format: 'percent' },
        { key: 'vendorSpread', label: 'Vendor Spread', align: 'right', format: 'currency' },
      ],
      rows,
      kpis: [
        { label: 'Client Revenue', value: `₹${round2(clientSum).toLocaleString('en-IN')}`, tone: 'indigo' },
        { label: 'Vendor Cost', value: `₹${round2(vendorSum).toLocaleString('en-IN')}` },
        { label: 'Gross Margin', value: `₹${netMargin.toLocaleString('en-IN')}`, tone: 'emerald' },
        { label: 'Margin %', value: `${marginPct.toFixed(1)}%`, tone: 'emerald' },
      ],
    };
  }

  // 25. OUTSTANDING_AGEING_REPORT
  if (reportKey === 'OUTSTANDING_AGEING_REPORT') {
    const openInvoices = filteredInvoices.filter((i) => i.outstandingAmount > 0);
    const bucketTotals = { Current: 0, '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };

    const rows = openInvoices.map((inv) => {
      const daysOver = diffDaysFromToday(inv.dueDate, todayIso);
      const overdue = daysOver != null ? -daysOver : 0;
      const bucket =
        overdue <= 0
          ? 'Current'
          : overdue <= 30
          ? '0-30'
          : overdue <= 60
          ? '31-60'
          : overdue <= 90
          ? '61-90'
          : '90+';
      bucketTotals[bucket] += Number(inv.outstandingAmount || 0);
      return {
        invoiceNumber: inv.invoiceNumber,
        invoiceType: inv.invoiceType.replace('_INVOICE', '').replace('_STATEMENT', ''),
        partyName: inv.partyName,
        invoiceDate: inv.invoiceDate,
        dueDate: inv.dueDate,
        daysOverdue: Math.max(0, overdue),
        bucket,
        grandTotal: inv.grandTotal,
        paidAmount: inv.paidAmount,
        outstandingAmount: inv.outstandingAmount,
      };
    });

    return {
      key: reportKey,
      title: 'Outstanding & Ageing Receivables / Payables Report',
      subtitle: 'Open invoice balances bucketed by days past due date',
      columns: [
        { key: 'invoiceNumber', label: 'Invoice #' },
        { key: 'invoiceType', label: 'Type' },
        { key: 'partyName', label: 'Party' },
        { key: 'invoiceDate', label: 'Invoice Date', format: 'date' },
        { key: 'dueDate', label: 'Due Date', format: 'date' },
        { key: 'daysOverdue', label: 'Days Overdue', align: 'right', format: 'number' },
        { key: 'bucket', label: 'Ageing Bucket' },
        { key: 'grandTotal', label: 'Invoice Total', align: 'right', format: 'currency' },
        { key: 'paidAmount', label: 'Paid', align: 'right', format: 'currency' },
        { key: 'outstandingAmount', label: 'Outstanding', align: 'right', format: 'currency' },
      ],
      rows,
      kpis: [
        { label: 'Current', value: `₹${round2(bucketTotals.Current).toLocaleString('en-IN')}`, tone: 'emerald' },
        { label: '0-30 Days', value: `₹${round2(bucketTotals['0-30']).toLocaleString('en-IN')}`, tone: 'indigo' },
        { label: '31-60 Days', value: `₹${round2(bucketTotals['31-60']).toLocaleString('en-IN')}`, tone: 'amber' },
        { label: '61+ Days', value: `₹${round2(bucketTotals['61-90'] + bucketTotals['90+']).toLocaleString('en-IN')}`, tone: 'rose' },
      ],
      chart: {
        title: 'Outstanding Amount by Ageing Bucket',
        kind: 'bar',
        xKey: 'bucket',
        data: Object.entries(bucketTotals).map(([bucket, amount]) => ({
          bucket,
          amount: round2(amount),
        })),
        series: [{ key: 'amount', label: 'Outstanding ₹', color: '#d97706' }],
        valueFormat: 'currency',
      },
    };
  }

  // 26. GST_REPORT
  if (reportKey === 'GST_REPORT') {
    const rows = filteredInvoices.map((inv) => ({
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: inv.invoiceDate,
      invoiceType: inv.invoiceType,
      partyName: inv.partyName,
      gstin: inv.partySnapshot?.gstin || 'Unregistered',
      supplyType: inv.supplyType,
      taxableSubtotal: inv.taxableSubtotal,
      gstPct: inv.gstPct,
      cgstAmount: inv.cgstAmount,
      sgstAmount: inv.sgstAmount,
      igstAmount: inv.igstAmount,
      totalTaxAmount: inv.totalTaxAmount,
      grandTotal: inv.grandTotal,
    }));

    return {
      key: reportKey,
      title: 'GST Tax Register Report',
      subtitle: 'Taxable values with CGST, SGST, and IGST breakup by party GSTIN',
      columns: [
        { key: 'invoiceNumber', label: 'Invoice #' },
        { key: 'invoiceDate', label: 'Date', format: 'date' },
        { key: 'partyName', label: 'Party' },
        { key: 'gstin', label: 'GSTIN' },
        { key: 'supplyType', label: 'Supply Type' },
        { key: 'taxableSubtotal', label: 'Taxable ₹', align: 'right', format: 'currency' },
        { key: 'gstPct', label: 'GST %', align: 'right', format: 'percent' },
        { key: 'cgstAmount', label: 'CGST ₹', align: 'right', format: 'currency' },
        { key: 'sgstAmount', label: 'SGST ₹', align: 'right', format: 'currency' },
        { key: 'igstAmount', label: 'IGST ₹', align: 'right', format: 'currency' },
        { key: 'totalTaxAmount', label: 'Total GST', align: 'right', format: 'currency' },
        { key: 'grandTotal', label: 'Grand Total', align: 'right', format: 'currency' },
      ],
      rows,
      kpis: [
        { label: 'Taxable Value', value: `₹${round2(rows.reduce((s, r) => s + Number(r.taxableSubtotal), 0)).toLocaleString('en-IN')}` },
        { label: 'CGST + SGST', value: `₹${round2(rows.reduce((s, r) => s + Number(r.cgstAmount) + Number(r.sgstAmount), 0)).toLocaleString('en-IN')}`, tone: 'indigo' },
        { label: 'IGST', value: `₹${round2(rows.reduce((s, r) => s + Number(r.igstAmount), 0)).toLocaleString('en-IN')}` },
        { label: 'Total Tax', value: `₹${round2(rows.reduce((s, r) => s + Number(r.totalTaxAmount), 0)).toLocaleString('en-IN')}`, tone: 'emerald' },
      ],
    };
  }

  // 27. TDS_REPORT
  if (reportKey === 'TDS_REPORT') {
    const tdsInvoices = filteredInvoices.filter(
      (i) => i.invoiceType !== 'CLIENT_INVOICE' && (i.tdsApplicable || i.tdsAmount > 0)
    );
    const rows = tdsInvoices.map((inv) => ({
      invoiceNumber: inv.invoiceNumber,
      billingMonth: inv.billingMonth,
      partyName: inv.partyName,
      pan: inv.partySnapshot?.pan || 'Missing PAN',
      taxableSubtotal: inv.taxableSubtotal,
      tdsPct: inv.tdsPct,
      tdsAmount: inv.tdsAmount,
      grandTotal: inv.grandTotal,
      status: inv.status,
    }));

    return {
      key: reportKey,
      title: 'TDS Deduction Register Report',
      subtitle: 'Vendor and sub-vendor withholding tax (Section 194C) ledger',
      columns: [
        { key: 'invoiceNumber', label: 'Statement #' },
        { key: 'billingMonth', label: 'Month' },
        { key: 'partyName', label: 'Vendor / Sub-Vendor' },
        { key: 'pan', label: 'PAN' },
        { key: 'taxableSubtotal', label: 'Taxable Base', align: 'right', format: 'currency' },
        { key: 'tdsPct', label: 'TDS %', align: 'right', format: 'percent' },
        { key: 'tdsAmount', label: 'TDS Deducted', align: 'right', format: 'currency' },
        { key: 'grandTotal', label: 'Net Statement', align: 'right', format: 'currency' },
        { key: 'status', label: 'Status' },
      ],
      rows,
      kpis: [
        { label: 'TDS Statements', value: String(rows.length) },
        {
          label: 'Total Taxable Base',
          value: `₹${round2(rows.reduce((s, r) => s + Number(r.taxableSubtotal), 0)).toLocaleString('en-IN')}`,
        },
        {
          label: 'Total TDS Deducted',
          value: `₹${round2(rows.reduce((s, r) => s + Number(r.tdsAmount), 0)).toLocaleString('en-IN')}`,
          tone: 'indigo',
        },
      ],
    };
  }

  // 28. RATE_MISSING_REPORT
  const missingRows: Array<Record<string, string | number | null>> = [];
  for (const t of filteredTrips) {
    if (isTripCancelled(t) || t.status === 'No-show') continue;
    const snap = t.rateSnapshot ?? computeTripEval(t, bundle, zoneMap, shiftMap, vtMap);
    const hasMissing =
      t.billingStatus === 'Rate Missing' ||
      (isPlatform && snap.clientRateMissing) ||
      snap.vendorRateMissing ||
      snap.subVendorRateMissing;
    if (!hasMissing) continue;

    const missingSides: string[] = [];
    if (isPlatform && snap.clientRateMissing) missingSides.push('Client');
    if (snap.vendorRateMissing) missingSides.push('Vendor');
    if (snap.subVendorRateMissing) missingSides.push('Sub-Vendor');
    const zId = t.originalZoneIds?.[0] ?? t.stops[0]?.zoneId ?? '';

    missingRows.push({
      date: t.date,
      routeCode: t.routeCode || t.routeId,
      client: clientMap.get(t.clientId)?.name ?? t.clientId,
      zone: zoneMap.get(zId)?.name ?? (zId || 'Unmapped'),
      vehicleType: vtMap.get(t.vehicleTypeId)?.name ?? t.vehicleTypeName ?? t.vehicleTypeId,
      vendor: t.vendorId ? vendorMap.get(t.vendorId)?.legalName ?? t.vendorId : '—',
      missingSides: missingSides.join(', ') || 'Rate Missing',
      reason: snap.ratingMissingReason || t.ratingMissingReason || 'Missing matching active slab',
    });
  }

  return {
    key: 'RATE_MISSING_REPORT',
    title: 'Rate-Missing Billing Exceptions Report',
    subtitle: 'Trips blocked from invoicing due to missing zone or vehicle-type slabs',
    columns: [
      { key: 'date', label: 'Date', format: 'date' },
      { key: 'routeCode', label: 'Route' },
      { key: 'client', label: 'Client' },
      { key: 'zone', label: 'Zone' },
      { key: 'vehicleType', label: 'Vehicle Type' },
      { key: 'vendor', label: 'Vendor' },
      { key: 'missingSides', label: 'Missing Card(s)' },
      { key: 'reason', label: 'Diagnostic Reason' },
    ],
    rows: missingRows,
    kpis: [
      { label: 'Blocked Trips', value: String(missingRows.length), tone: missingRows.length > 0 ? 'rose' : 'emerald' },
    ],
    actionNotice: {
      label: 'Open Rate Cards to Fix Slabs',
      linkTo: '/rate-cards',
    },
  };
}
