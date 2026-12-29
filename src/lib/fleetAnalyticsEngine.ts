import type { ReportsSourceBundle } from './phase11AnalyticsEngine';
import type { RosterDirection } from '../types/roster';

export interface FleetAnalyticsFilters {
  fromDate: string;
  toDate: string;
  clientId: string;
  siteId: string;
  vendorId: string;
  vehicleTypeId: string;
  shiftId: string;
  direction: 'ALL' | RosterDirection;
  searchQuery: string;
}

export type UtilizationBand = 'High' | 'Normal' | 'Low' | 'Idle';

export interface CabUtilizationRow {
  vehicleId: string;
  regNo: string;
  vehicleTypeId: string;
  vehicleTypeName: string;
  seatingCapacity: number;
  vendorId: string;
  vendorName: string;
  driverName: string;
  driverPhone: string;
  complianceStatus: string;
  vehicleStatus: string;
  totalTrips: number;
  completedTrips: number;
  cancelledTrips: number;
  noShowTrips: number;
  totalKm: number;
  avgKmPerTrip: number;
  seatsCarried: number;
  utilizedDays: number;
  idleDays: number;
  totalDays: number;
  utilizationPct: number;
  band: UtilizationBand;
  lastTripDate: string | null;
  daysSinceLastTrip: number | null;
  pickupTrips: number;
  dropTrips: number;
  academyDetourKmTotal: number;
}

export interface DateWiseCabRow {
  vehicleId: string;
  regNo: string;
  vendorName: string;
  vehicleTypeName: string;
  totalTrips: number;
  utilizedDays: number;
  idleDays: number;
  utilizationPct: number;
  cells: Record<string, { trips: number; km: number }>;
}

export interface DailyTripMetric {
  date: string;
  label: string;
  total: number;
  completed: number;
  active: number;
  cancelled: number;
  noShow: number;
  unassigned: number;
  pickup: number;
  drop: number;
  totalKm: number;
  seatsCarried: number;
  activeCabs: number;
  utilizationPct: number;
}

export interface ShiftTripMetric {
  shiftTime: string;
  trips: number;
  pickup: number;
  drop: number;
  seats: number;
  avgKm: number;
}

export interface ZoneMetric {
  zoneId: string;
  zoneName: string;
  zoneCode: string;
  trips: number;
  routes: number;
  seatsUsed: number;
  usableSeats: number;
  occupancyPct: number;
  totalKm: number;
  avgAcademyKm: number;
}

export interface DriverTripSummaryRow {
  driverKey: string;
  driverName: string;
  driverPhone: string;
  vendorName: string;
  trips: number;
  completed: number;
  cancelled: number;
  noShow: number;
  totalKm: number;
  activeDays: number;
  onTimePct: number | null;
}

export interface DailyRosterMetric {
  date: string;
  label: string;
  rosters: number;
  routes: number;
  allocated: number;
  unallocated: number;
  clubbed: number;
  guardRoutes: number;
  seatsUsed: number;
  usableSeats: number;
  occupancyPct: number;
  totalKm: number;
  academyDetourKm: number;
}

export interface VehicleTypeRosterMetric {
  vehicleTypeId: string;
  vehicleTypeName: string;
  routes: number;
  allocated: number;
  seatsUsed: number;
  usableSeats: number;
  occupancyPct: number;
  avgKmPerRoute: number;
  totalKm: number;
}

export interface RosterShiftBandMetric {
  band: string;
  routes: number;
  allocated: number;
  unallocated: number;
  seatsUsed: number;
  usableSeats: number;
  occupancyPct: number;
  pickupRoutes: number;
  dropRoutes: number;
}

export type ExpiryBucket = 'Expired' | '0-7d' | '8-30d' | '31-60d' | 'Valid' | 'No Expiry';

export interface ExpiryDocRow {
  id: string;
  entityType: 'vehicle' | 'driver' | 'vendor' | 'subvendor' | 'guard';
  entityId: string;
  entityLabel: string;
  vendorId: string;
  vendorName: string;
  docType: string;
  docNumber: string;
  expiryDate: string | null;
  daysRemaining: number | null;
  bucket: ExpiryBucket;
  status: string;
}

export interface ExpiryDocTypeSummary {
  docType: string;
  expired: number;
  expiring7: number;
  expiring30: number;
  expiring60: number;
  valid: number;
  total: number;
}

export interface VendorExpirySummary {
  vendorId: string;
  vendorName: string;
  expired: number;
  expiring30: number;
  expiring60: number;
  valid: number;
  total: number;
}

export interface TripDetailItem {
  id: string;
  date: string;
  routeCode: string;
  direction: RosterDirection;
  shiftTime: string;
  status: string;
  vehicleId: string | null;
  vehicleRegNo: string;
  driverName: string;
  vendorName: string;
  seatsUsed: number;
  km: number;
  academyDetourKm: number;
  isNoShow: boolean;
  isCancelled: boolean;
  isUnassigned: boolean;
}

export interface FleetAnalyticsResult {
  dateList: string[];
  totalDays: number;
  kpis: {
    activeCabsEvaluated: number;
    utilizedCabs: number;
    idleCabs: number;
    fleetUtilizationPct: number;
    idleCabDays: number;
    totalCabDays: number;
    totalTrips: number;
    completedTrips: number;
    liveOrScheduledTrips: number;
    cancelledTrips: number;
    noShowTrips: number;
    unassignedTrips: number;
    totalTripKm: number;
    avgKmPerTrip: number;
    avgTripsPerUtilizedCab: number;
    totalSeatsCarried: number;
    pickupTrips: number;
    dropTrips: number;
    totalRosters: number;
    totalRoutes: number;
    allocatedRoutes: number;
    unallocatedRoutes: number;
    clubbedRoutes: number;
    guardRoutes: number;
    rosterOccupancyPct: number;
    rosterTotalKm: number;
    academyDetourKmTotal: number;
    avgAcademyDetourKmPerStop: number;
    expiredDocs: number;
    expiring7Docs: number;
    expiring30Docs: number;
    expiring60Docs: number;
    validDocs: number;
  };
  cabUtilization: CabUtilizationRow[];
  idleCabs: CabUtilizationRow[];
  dateWiseMatrix: DateWiseCabRow[];
  dailyTrips: DailyTripMetric[];
  statusDistribution: Array<{ status: string; count: number; color: string }>;
  directionSplit: Array<{ name: string; trips: number; km: number; seats: number }>;
  shiftDistribution: ShiftTripMetric[];
  zoneMetrics: ZoneMetric[];
  driverLeaderboard: DriverTripSummaryRow[];
  tripDetails: TripDetailItem[];
  dailyRosters: DailyRosterMetric[];
  vehicleTypeRoster: VehicleTypeRosterMetric[];
  shiftBandRoster: RosterShiftBandMetric[];
  expiryDocs: ExpiryDocRow[];
  expiryByDocType: ExpiryDocTypeSummary[];
  expiryByVendor: VendorExpirySummary[];
}

function parseIsoDay(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map((n) => Number(n));
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
}

function formatIsoDay(dt: Date): string {
  return dt.toISOString().slice(0, 10);
}

function formatShortLabel(iso: string): string {
  const dt = parseIsoDay(iso);
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
}

export function buildDateList(fromDate: string, toDate: string): string[] {
  if (!fromDate || !toDate || fromDate > toDate) return [];
  const start = parseIsoDay(fromDate);
  const end = parseIsoDay(toDate);
  const out: string[] = [];
  const cursor = new Date(start);
  let guard = 0;
  while (cursor <= end && guard < 185) {
    out.push(formatIsoDay(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    guard += 1;
  }
  return out;
}

function daysBetween(olderIso: string, newerIso: string): number {
  const a = parseIsoDay(olderIso).getTime();
  const b = parseIsoDay(newerIso).getTime();
  return Math.round((b - a) / 86400000);
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function isCancelledTrip(status: string, cancelledFlag?: boolean): boolean {
  return Boolean(cancelledFlag) || status === 'Cancelled';
}

function isNoShowTrip(status: string, noShowFlag?: boolean): boolean {
  return Boolean(noShowFlag) || status === 'No-show';
}

function isCompletedTrip(status: string): boolean {
  return status === 'Completed';
}

function isUnassignedCabTrip(vehicleId?: string | null, vehicleRegNo?: string | null, status?: string): boolean {
  if (status === 'Cancelled') return false;
  return !vehicleId && !(vehicleRegNo && vehicleRegNo.trim());
}

function classifyUtilization(pct: number, totalTrips: number): UtilizationBand {
  if (totalTrips === 0) return 'Idle';
  if (pct >= 75) return 'High';
  if (pct >= 40) return 'Normal';
  return 'Low';
}

function classifyExpiryBucket(daysRemaining: number | null, docStatus: string): ExpiryBucket {
  if (docStatus === 'Expired') return 'Expired';
  if (daysRemaining === null) return 'No Expiry';
  if (daysRemaining < 0) return 'Expired';
  if (daysRemaining <= 7) return '0-7d';
  if (daysRemaining <= 30) return '8-30d';
  if (daysRemaining <= 60) return '31-60d';
  return 'Valid';
}

export function normalizeRegKey(reg?: string | null): string {
  return String(reg ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function computeFleetAnalytics(
  bundle: ReportsSourceBundle,
  filters: FleetAnalyticsFilters,
  referenceTodayIso?: string
): FleetAnalyticsResult {
  const todayIso = referenceTodayIso || filters.toDate || new Date().toISOString().slice(0, 10);
  const dateList = buildDateList(filters.fromDate, filters.toDate);
  const totalDays = Math.max(1, dateList.length);
  const search = filters.searchQuery.trim().toLowerCase();

  const vendorsById = new Map(bundle.vendors.map((v) => [v.id, v]));
  const vtById = new Map(bundle.vehicleTypes.map((vt) => [vt.id, vt]));
  const driversById = new Map(bundle.drivers.map((d) => [d.id, d]));
  const zonesById = new Map(bundle.zones.map((z) => [z.id, z]));
  const shiftsById = new Map(bundle.shifts.map((s) => [s.id, s]));

  const vehicleNameOf = (id: string) => vtById.get(id)?.name || 'Unknown';
  const vendorNameOf = (id?: string | null) => {
    if (!id) return 'Unassigned Vendor';
    const v = vendorsById.get(id);
    return v ? v.tradeName || v.legalName : 'Unassigned Vendor';
  };

  // Active vehicles in scope
  const activeVehicles = bundle.vehicles
    .filter((v) => !v.isDeleted && String(v.status).toLowerCase() === 'active')
    .filter((v) => filters.vendorId === 'ALL' || v.ownerVendorId === filters.vendorId || v.parentVendorId === filters.vendorId)
    .filter((v) => filters.vehicleTypeId === 'ALL' || v.vehicleTypeId === filters.vehicleTypeId)
    .filter((v) => {
      if (!search) return true;
      const drv = v.defaultDriverId ? driversById.get(v.defaultDriverId) : undefined;
      return (
        v.regNo.toLowerCase().includes(search) ||
        vendorNameOf(v.ownerVendorId).toLowerCase().includes(search) ||
        (drv?.name || '').toLowerCase().includes(search)
      );
    });

  const vehicleById = new Map(bundle.vehicles.map((v) => [v.id, v]));
  const vehicleIdByReg = new Map<string, string>();
  for (const v of bundle.vehicles) {
    if (!v.isDeleted) {
      const k = normalizeRegKey(v.regNo);
      if (k) vehicleIdByReg.set(k, v.id);
    }
  }

  // Last trip date across ALL history (even outside date range) for accurate "days since last trip"
  const lastTripByVehicleId = new Map<string, string>();
  for (const t of bundle.trips) {
    if (t.isDeleted || isCancelledTrip(t.status, t.cancelled)) continue;
    const vid = t.vehicleId || (t.vehicleRegNo ? vehicleIdByReg.get(normalizeRegKey(t.vehicleRegNo)) : undefined);
    if (!vid || !t.date) continue;
    const prev = lastTripByVehicleId.get(vid);
    if (!prev || t.date > prev) lastTripByVehicleId.set(vid, t.date);
  }

  // Filtered trips within selected date range & dimensions
  const filteredTrips = bundle.trips.filter((t) => {
    if (t.isDeleted) return false;
    if (filters.fromDate && t.date < filters.fromDate) return false;
    if (filters.toDate && t.date > filters.toDate) return false;
    if (filters.clientId !== 'ALL' && t.clientId !== filters.clientId) return false;
    if (filters.siteId !== 'ALL' && t.siteId !== filters.siteId) return false;
    if (filters.vendorId !== 'ALL' && t.vendorId !== filters.vendorId) return false;
    if (filters.vehicleTypeId !== 'ALL' && t.vehicleTypeId !== filters.vehicleTypeId) return false;
    if (filters.shiftId !== 'ALL' && t.shiftId !== filters.shiftId) return false;
    if (filters.direction !== 'ALL' && t.direction !== filters.direction) return false;
    if (search) {
      const hay = [
        t.routeCode || '',
        t.vehicleRegNo || '',
        t.driverName || '',
        vendorNameOf(t.vendorId),
        ...(t.stops || []).map((s) => `${s.employeeName} ${s.zoneName}`),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  // Filtered rosters within selected date range & dimensions
  const filteredRosters = bundle.rosters.filter((r) => {
    if (r.isDeleted) return false;
    if (filters.fromDate && r.date < filters.fromDate) return false;
    if (filters.toDate && r.date > filters.toDate) return false;
    if (filters.clientId !== 'ALL' && r.clientId !== filters.clientId) return false;
    if (filters.siteId !== 'ALL' && r.siteId !== filters.siteId) return false;
    if (filters.shiftId !== 'ALL' && r.shiftId !== filters.shiftId) return false;
    if (filters.direction !== 'ALL' && r.direction !== filters.direction) return false;
    if (filters.vendorId !== 'ALL') {
      const hasVendor =
        r.assignedVendorIds?.includes(filters.vendorId) ||
        r.routes?.some((rt) => rt.vendorId === filters.vendorId);
      if (!hasVendor) return false;
    }
    if (search) {
      const hay = [
        r.title || '',
        r.date,
        ...(r.routes || []).map((rt) => `${rt.code} ${rt.vehicleRegNo || ''} ${rt.driverName || ''}`),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  // Per-vehicle accumulators (seeded with all active vehicles in scope)
  interface VehAcc {
    vehicleId: string;
    totalTrips: number;
    completedTrips: number;
    cancelledTrips: number;
    noShowTrips: number;
    totalKm: number;
    seatsCarried: number;
    pickupTrips: number;
    dropTrips: number;
    academyDetourKmTotal: number;
    activeDates: Set<string>;
    cells: Record<string, { trips: number; km: number }>;
  }
  const vehAccMap = new Map<string, VehAcc>();
  for (const v of activeVehicles) {
    vehAccMap.set(v.id, {
      vehicleId: v.id,
      totalTrips: 0,
      completedTrips: 0,
      cancelledTrips: 0,
      noShowTrips: 0,
      totalKm: 0,
      seatsCarried: 0,
      pickupTrips: 0,
      dropTrips: 0,
      academyDetourKmTotal: 0,
      activeDates: new Set(),
      cells: {},
    });
  }

  // Daily trip accumulators
  const dailyMap = new Map<
    string,
    {
      total: number;
      completed: number;
      active: number;
      cancelled: number;
      noShow: number;
      unassigned: number;
      pickup: number;
      drop: number;
      totalKm: number;
      seatsCarried: number;
      cabIds: Set<string>;
    }
  >();
  for (const d of dateList) {
    dailyMap.set(d, {
      total: 0,
      completed: 0,
      active: 0,
      cancelled: 0,
      noShow: 0,
      unassigned: 0,
      pickup: 0,
      drop: 0,
      totalKm: 0,
      seatsCarried: 0,
      cabIds: new Set(),
    });
  }

  const statusBuckets = new Map<string, number>();
  const shiftMap = new Map<string, { trips: number; pickup: number; drop: number; seats: number; km: number }>();
  const zoneMap = new Map<
    string,
    { zoneName: string; zoneCode: string; trips: number; routes: number; seatsUsed: number; usableSeats: number; totalKm: number; academyKmSum: number; academyKmCount: number }
  >();
  const driverMap = new Map<
    string,
    {
      driverName: string;
      driverPhone: string;
      vendorName: string;
      trips: number;
      completed: number;
      cancelled: number;
      noShow: number;
      totalKm: number;
      activeDates: Set<string>;
      onTimeCount: number;
      ratedCount: number;
    }
  >();

  let completedTrips = 0;
  let liveOrScheduledTrips = 0;
  let cancelledTrips = 0;
  let noShowTrips = 0;
  let unassignedTrips = 0;
  let pickupTrips = 0;
  let dropTrips = 0;
  let totalTripKm = 0;
  let totalSeatsCarried = 0;
  let academyDetourKmTotal = 0;
  let academyDetourStopCount = 0;
  let pickupKmTotal = 0;
  let dropKmTotal = 0;
  let pickupSeatsTotal = 0;
  let dropSeatsTotal = 0;

  const tripDetails: TripDetailItem[] = [];

  for (const t of filteredTrips) {
    const tripKm = Number(t.actualKm ?? t.closure?.actualKm ?? t.totalKm ?? 0) || 0;
    const seats = Number(t.seatsUsed ?? t.stops?.length ?? t.employeeIds?.length ?? 0) || 0;
    const cancelled = isCancelledTrip(t.status, t.cancelled);
    const noShow = isNoShowTrip(t.status, t.noShow);
    const completed = isCompletedTrip(t.status);
    const unassigned = isUnassignedCabTrip(t.vehicleId, t.vehicleRegNo, t.status);

    let tripAcademyKm = 0;
    for (const st of t.stops || []) {
      const dKm = typeof st.detourOriginKm === 'number' && Number.isFinite(st.detourOriginKm) ? st.detourOriginKm : null;
      if (dKm !== null) {
        tripAcademyKm += dKm;
        academyDetourKmTotal += dKm;
        academyDetourStopCount += 1;
      }
    }

    if (completed) completedTrips += 1;
    else if (cancelled) cancelledTrips += 1;
    else if (noShow) noShowTrips += 1;
    else liveOrScheduledTrips += 1;
    if (unassigned) unassignedTrips += 1;

    if (t.direction === 'PICKUP') {
      pickupTrips += 1;
      pickupKmTotal += tripKm;
      pickupSeatsTotal += seats;
    } else {
      dropTrips += 1;
      dropKmTotal += tripKm;
      dropSeatsTotal += seats;
    }
    totalTripKm += tripKm;
    totalSeatsCarried += seats;

    const statusLabel = cancelled
      ? 'Cancelled'
      : noShow
      ? 'No-show'
      : completed
      ? 'Completed'
      : unassigned
      ? 'Cab Not Assigned'
      : t.status === 'In Progress' || t.status === 'Dispatched'
      ? 'In Progress'
      : 'Scheduled';
    statusBuckets.set(statusLabel, (statusBuckets.get(statusLabel) ?? 0) + 1);

    // Daily bucket
    let dayAcc = dailyMap.get(t.date);
    if (!dayAcc) {
      dayAcc = {
        total: 0,
        completed: 0,
        active: 0,
        cancelled: 0,
        noShow: 0,
        unassigned: 0,
        pickup: 0,
        drop: 0,
        totalKm: 0,
        seatsCarried: 0,
        cabIds: new Set(),
      };
      dailyMap.set(t.date, dayAcc);
    }
    dayAcc.total += 1;
    if (completed) dayAcc.completed += 1;
    else if (cancelled) dayAcc.cancelled += 1;
    else if (noShow) dayAcc.noShow += 1;
    else dayAcc.active += 1;
    if (unassigned) dayAcc.unassigned += 1;
    if (t.direction === 'PICKUP') dayAcc.pickup += 1;
    else dayAcc.drop += 1;
    dayAcc.totalKm += tripKm;
    dayAcc.seatsCarried += seats;

    // Shift time bucket
    const shiftTime =
      t.shiftTime ||
      (t.shiftId ? (t.direction === 'PICKUP' ? shiftsById.get(t.shiftId)?.loginTime : shiftsById.get(t.shiftId)?.logoutTime) : '') ||
      'Unscheduled';
    const shAcc = shiftMap.get(shiftTime) ?? { trips: 0, pickup: 0, drop: 0, seats: 0, km: 0 };
    shAcc.trips += 1;
    if (t.direction === 'PICKUP') shAcc.pickup += 1;
    else shAcc.drop += 1;
    shAcc.seats += seats;
    shAcc.km += tripKm;
    shiftMap.set(shiftTime, shAcc);

    // Zone bucket from first stop (or originalZoneIds)
    const primaryZoneId = t.originalZoneIds?.[0] || t.stops?.[0]?.zoneId || 'unknown';
    const zRec = zonesById.get(primaryZoneId);
    const zAcc = zoneMap.get(primaryZoneId) ?? {
      zoneName: zRec?.name || t.stops?.[0]?.zoneName || 'Unmapped Zone',
      zoneCode: zRec?.code || (primaryZoneId !== 'unknown' ? primaryZoneId.slice(0, 6).toUpperCase() : '—'),
      trips: 0,
      routes: 0,
      seatsUsed: 0,
      usableSeats: 0,
      totalKm: 0,
      academyKmSum: 0,
      academyKmCount: 0,
    };
    zAcc.trips += 1;
    zAcc.totalKm += tripKm;
    if (tripAcademyKm > 0) {
      zAcc.academyKmSum += tripAcademyKm;
      zAcc.academyKmCount += 1;
    }
    zoneMap.set(primaryZoneId, zAcc);

    // Vehicle accumulator (skip cancelled from utilization credit)
    const resolvedVid =
      t.vehicleId || (t.vehicleRegNo ? vehicleIdByReg.get(normalizeRegKey(t.vehicleRegNo)) : undefined) || null;
    if (resolvedVid && !cancelled) {
      dayAcc.cabIds.add(resolvedVid);
    }
    if (resolvedVid && vehAccMap.has(resolvedVid)) {
      const va = vehAccMap.get(resolvedVid)!;
      va.totalTrips += 1;
      if (completed) va.completedTrips += 1;
      if (cancelled) va.cancelledTrips += 1;
      if (noShow) va.noShowTrips += 1;
      if (!cancelled) {
        va.activeDates.add(t.date);
        va.totalKm += tripKm;
        va.seatsCarried += seats;
        va.academyDetourKmTotal += tripAcademyKm;
        if (t.direction === 'PICKUP') va.pickupTrips += 1;
        else va.dropTrips += 1;
        const cell = va.cells[t.date] ?? { trips: 0, km: 0 };
        cell.trips += 1;
        cell.km = round1(cell.km + tripKm);
        va.cells[t.date] = cell;
      }
    }

    // Driver leaderboard
    const drvKey = t.driverId || (t.driverPhone ? `ph_${t.driverPhone}` : t.driverName ? `nm_${t.driverName}` : '');
    if (drvKey) {
      const dAcc = driverMap.get(drvKey) ?? {
        driverName: t.driverName || 'Unknown Driver',
        driverPhone: t.driverPhone || '—',
        vendorName: vendorNameOf(t.vendorId),
        trips: 0,
        completed: 0,
        cancelled: 0,
        noShow: 0,
        totalKm: 0,
        activeDates: new Set<string>(),
        onTimeCount: 0,
        ratedCount: 0,
      };
      dAcc.trips += 1;
      if (completed) dAcc.completed += 1;
      if (cancelled) dAcc.cancelled += 1;
      if (noShow) dAcc.noShow += 1;
      if (!cancelled) {
        dAcc.totalKm += tripKm;
        dAcc.activeDates.add(t.date);
      }
      if (typeof t.onTime === 'boolean') {
        dAcc.ratedCount += 1;
        if (t.onTime) dAcc.onTimeCount += 1;
      }
      driverMap.set(drvKey, dAcc);
    }

    tripDetails.push({
      id: t.id,
      date: t.date,
      routeCode: t.routeCode || t.routeId || '—',
      direction: t.direction,
      shiftTime,
      status: statusLabel,
      vehicleId: resolvedVid,
      vehicleRegNo: t.vehicleRegNo || (resolvedVid ? vehicleById.get(resolvedVid)?.regNo || '—' : 'Not Assigned'),
      driverName: t.driverName || '—',
      vendorName: vendorNameOf(t.vendorId),
      seatsUsed: seats,
      km: round1(tripKm),
      academyDetourKm: round1(tripAcademyKm),
      isNoShow: noShow,
      isCancelled: cancelled,
      isUnassigned: unassigned,
    });
  }

  tripDetails.sort((a, b) => (a.date === b.date ? a.routeCode.localeCompare(b.routeCode) : b.date.localeCompare(a.date)));

  // Build Cab Utilization & Date-Wise Matrix rows
  const cabUtilization: CabUtilizationRow[] = activeVehicles.map((v) => {
    const acc = vehAccMap.get(v.id)!;
    const utilizedDays = acc.activeDates.size;
    const idleDays = Math.max(0, totalDays - utilizedDays);
    const utilizationPct = round1((utilizedDays / totalDays) * 100);
    const lastTripDate = lastTripByVehicleId.get(v.id) ?? null;
    const daysSinceLastTrip = lastTripDate ? Math.max(0, daysBetween(lastTripDate, todayIso)) : null;
    const drv = v.defaultDriverId ? driversById.get(v.defaultDriverId) : undefined;
    const countedTrips = Math.max(0, acc.totalTrips - acc.cancelledTrips);
    return {
      vehicleId: v.id,
      regNo: v.regNo,
      vehicleTypeId: v.vehicleTypeId,
      vehicleTypeName: vehicleNameOf(v.vehicleTypeId),
      seatingCapacity: v.seatingCapacity,
      vendorId: v.ownerVendorId,
      vendorName: vendorNameOf(v.ownerVendorId),
      driverName: drv?.name || 'Unlinked',
      driverPhone: drv?.phone || '—',
      complianceStatus: v.manualCompliant === true ? 'Compliant' : v.complianceStatus || 'Pending Compliance',
      vehicleStatus: v.status,
      totalTrips: acc.totalTrips,
      completedTrips: acc.completedTrips,
      cancelledTrips: acc.cancelledTrips,
      noShowTrips: acc.noShowTrips,
      totalKm: round1(acc.totalKm),
      avgKmPerTrip: countedTrips > 0 ? round1(acc.totalKm / countedTrips) : 0,
      seatsCarried: acc.seatsCarried,
      utilizedDays,
      idleDays,
      totalDays,
      utilizationPct,
      band: classifyUtilization(utilizationPct, countedTrips),
      lastTripDate,
      daysSinceLastTrip,
      pickupTrips: acc.pickupTrips,
      dropTrips: acc.dropTrips,
      academyDetourKmTotal: round1(acc.academyDetourKmTotal),
    };
  });

  cabUtilization.sort((a, b) => b.totalTrips - a.totalTrips || b.utilizationPct - a.utilizationPct || a.regNo.localeCompare(b.regNo));

  const idleCabs = cabUtilization
    .filter((c) => c.totalTrips - c.cancelledTrips === 0)
    .sort((a, b) => (b.daysSinceLastTrip ?? 99999) - (a.daysSinceLastTrip ?? 99999) || a.regNo.localeCompare(b.regNo));

  const dateWiseMatrix: DateWiseCabRow[] = cabUtilization.map((c) => ({
    vehicleId: c.vehicleId,
    regNo: c.regNo,
    vendorName: c.vendorName,
    vehicleTypeName: c.vehicleTypeName,
    totalTrips: c.totalTrips,
    utilizedDays: c.utilizedDays,
    idleDays: c.idleDays,
    utilizationPct: c.utilizationPct,
    cells: vehAccMap.get(c.vehicleId)?.cells ?? {},
  }));

  const activeCabsEvaluated = cabUtilization.length;
  const utilizedCabs = cabUtilization.filter((c) => c.utilizedDays > 0).length;
  const totalCabDays = activeCabsEvaluated * totalDays;
  const idleCabDays = cabUtilization.reduce((sum, c) => sum + c.idleDays, 0);
  const fleetUtilizationPct =
    totalCabDays > 0 ? round1(((totalCabDays - idleCabDays) / totalCabDays) * 100) : 0;

  // Daily trip metrics sorted chronologically
  const dailyTrips: DailyTripMetric[] = Array.from(dailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, d]) => ({
      date,
      label: formatShortLabel(date),
      total: d.total,
      completed: d.completed,
      active: d.active,
      cancelled: d.cancelled,
      noShow: d.noShow,
      unassigned: d.unassigned,
      pickup: d.pickup,
      drop: d.drop,
      totalKm: round1(d.totalKm),
      seatsCarried: d.seatsCarried,
      activeCabs: d.cabIds.size,
      utilizationPct: activeCabsEvaluated > 0 ? round1((d.cabIds.size / activeCabsEvaluated) * 100) : 0,
    }));

  const STATUS_COLOR_MAP: Record<string, string> = {
    Completed: '#059669',
    'In Progress': '#0d9488',
    Scheduled: '#3b82f6',
    'Cab Not Assigned': '#d97706',
    'No-show': '#e11d48',
    Cancelled: '#64748b',
  };
  const statusDistribution = Array.from(statusBuckets.entries())
    .map(([status, count]) => ({
      status,
      count,
      color: STATUS_COLOR_MAP[status] || '#94a3b8',
    }))
    .sort((a, b) => b.count - a.count);

  const shiftDistribution: ShiftTripMetric[] = Array.from(shiftMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([shiftTime, s]) => ({
      shiftTime,
      trips: s.trips,
      pickup: s.pickup,
      drop: s.drop,
      seats: s.seats,
      avgKm: s.trips > 0 ? round1(s.km / s.trips) : 0,
    }));

  const driverLeaderboard: DriverTripSummaryRow[] = Array.from(driverMap.entries())
    .map(([driverKey, d]) => ({
      driverKey,
      driverName: d.driverName,
      driverPhone: d.driverPhone,
      vendorName: d.vendorName,
      trips: d.trips,
      completed: d.completed,
      cancelled: d.cancelled,
      noShow: d.noShow,
      totalKm: round1(d.totalKm),
      activeDays: d.activeDates.size,
      onTimePct: d.ratedCount > 0 ? round1((d.onTimeCount / d.ratedCount) * 100) : null,
    }))
    .sort((a, b) => b.trips - a.trips || b.totalKm - a.totalKm);

  // Roster graphs aggregation
  const dailyRosterMap = new Map<
    string,
    {
      rosters: number;
      routes: number;
      allocated: number;
      unallocated: number;
      clubbed: number;
      guardRoutes: number;
      seatsUsed: number;
      usableSeats: number;
      totalKm: number;
      academyDetourKm: number;
    }
  >();
  const vtRosterMap = new Map<
    string,
    { vehicleTypeName: string; routes: number; allocated: number; seatsUsed: number; usableSeats: number; totalKm: number }
  >();
  const bandRosterMap = new Map<
    string,
    { routes: number; allocated: number; unallocated: number; seatsUsed: number; usableSeats: number; pickupRoutes: number; dropRoutes: number }
  >();

  let totalRoutes = 0;
  let allocatedRoutes = 0;
  let unallocatedRoutes = 0;
  let clubbedRoutes = 0;
  let guardRoutes = 0;
  let rosterSeatsUsed = 0;
  let rosterUsableSeats = 0;
  let rosterTotalKm = 0;

  for (const r of filteredRosters) {
    const dAcc = dailyRosterMap.get(r.date) ?? {
      rosters: 0,
      routes: 0,
      allocated: 0,
      unallocated: 0,
      clubbed: 0,
      guardRoutes: 0,
      seatsUsed: 0,
      usableSeats: 0,
      totalKm: 0,
      academyDetourKm: 0,
    };
    dAcc.rosters += 1;

    for (const rt of r.routes || []) {
      if (filters.vendorId !== 'ALL' && rt.vendorId !== filters.vendorId) continue;
      if (filters.vehicleTypeId !== 'ALL' && rt.vehicleTypeId !== filters.vehicleTypeId) continue;

      const used = Number(rt.seatsUsed ?? rt.stops?.length ?? 0) || 0;
      const usable = Number(rt.usableSeats ?? 0) || Math.max(used, 1);
      const km = Number(rt.totalKm ?? 0) || 0;
      const isAllocated = Boolean(rt.vehicleId || (rt.vehicleRegNo && rt.vehicleRegNo.trim())) || rt.allocationStatus === 'Allocated';
      const hasGuard = Boolean(rt.escortNeeded || rt.guard?.required);
      let rtAcademyKm = 0;
      for (const st of rt.stops || []) {
        if (typeof st.detourOriginKm === 'number' && Number.isFinite(st.detourOriginKm)) {
          rtAcademyKm += st.detourOriginKm;
        }
      }

      totalRoutes += 1;
      if (isAllocated) allocatedRoutes += 1;
      else unallocatedRoutes += 1;
      if (rt.isClubbed) clubbedRoutes += 1;
      if (hasGuard) guardRoutes += 1;
      rosterSeatsUsed += used;
      rosterUsableSeats += usable;
      rosterTotalKm += km;

      dAcc.routes += 1;
      if (isAllocated) dAcc.allocated += 1;
      else dAcc.unallocated += 1;
      if (rt.isClubbed) dAcc.clubbed += 1;
      if (hasGuard) dAcc.guardRoutes += 1;
      dAcc.seatsUsed += used;
      dAcc.usableSeats += usable;
      dAcc.totalKm += km;
      dAcc.academyDetourKm += rtAcademyKm;

      const vtKey = rt.vehicleTypeId || rt.vehicleTypeName || 'unknown';
      const vtAcc = vtRosterMap.get(vtKey) ?? {
        vehicleTypeName: rt.vehicleTypeName || vehicleNameOf(rt.vehicleTypeId),
        routes: 0,
        allocated: 0,
        seatsUsed: 0,
        usableSeats: 0,
        totalKm: 0,
      };
      vtAcc.routes += 1;
      if (isAllocated) vtAcc.allocated += 1;
      vtAcc.seatsUsed += used;
      vtAcc.usableSeats += usable;
      vtAcc.totalKm += km;
      vtRosterMap.set(vtKey, vtAcc);

      const bandLabel =
        rt.shiftTime ||
        (r.direction === 'PICKUP' ? shiftsById.get(rt.shiftId || r.shiftId)?.loginTime : shiftsById.get(rt.shiftId || r.shiftId)?.logoutTime) ||
        'Default';
      const bAcc = bandRosterMap.get(bandLabel) ?? {
        routes: 0,
        allocated: 0,
        unallocated: 0,
        seatsUsed: 0,
        usableSeats: 0,
        pickupRoutes: 0,
        dropRoutes: 0,
      };
      bAcc.routes += 1;
      if (isAllocated) bAcc.allocated += 1;
      else bAcc.unallocated += 1;
      bAcc.seatsUsed += used;
      bAcc.usableSeats += usable;
      if (r.direction === 'PICKUP') bAcc.pickupRoutes += 1;
      else bAcc.dropRoutes += 1;
      bandRosterMap.set(bandLabel, bAcc);

      const zKey = rt.primaryZoneId || rt.zoneIds?.[0] || 'unknown';
      const zRec = zonesById.get(zKey);
      const zAcc = zoneMap.get(zKey) ?? {
        zoneName: zRec?.name || rt.stops?.[0]?.zoneName || 'Unmapped Zone',
        zoneCode: zRec?.code || (zKey !== 'unknown' ? zKey.slice(0, 6).toUpperCase() : '—'),
        trips: 0,
        routes: 0,
        seatsUsed: 0,
        usableSeats: 0,
        totalKm: 0,
        academyKmSum: 0,
        academyKmCount: 0,
      };
      zAcc.routes += 1;
      zAcc.seatsUsed += used;
      zAcc.usableSeats += usable;
      if (zAcc.trips === 0) zAcc.totalKm += km;
      if (rtAcademyKm > 0 && zAcc.trips === 0) {
        zAcc.academyKmSum += rtAcademyKm;
        zAcc.academyKmCount += 1;
      }
      zoneMap.set(zKey, zAcc);
    }

    dailyRosterMap.set(r.date, dAcc);
  }

  const dailyRosters: DailyRosterMetric[] = Array.from(dailyRosterMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, d]) => ({
      date,
      label: formatShortLabel(date),
      rosters: d.rosters,
      routes: d.routes,
      allocated: d.allocated,
      unallocated: d.unallocated,
      clubbed: d.clubbed,
      guardRoutes: d.guardRoutes,
      seatsUsed: d.seatsUsed,
      usableSeats: d.usableSeats,
      occupancyPct: d.usableSeats > 0 ? round1((d.seatsUsed / d.usableSeats) * 100) : 0,
      totalKm: round1(d.totalKm),
      academyDetourKm: round1(d.academyDetourKm),
    }));

  const vehicleTypeRoster: VehicleTypeRosterMetric[] = Array.from(vtRosterMap.entries())
    .map(([vehicleTypeId, v]) => ({
      vehicleTypeId,
      vehicleTypeName: v.vehicleTypeName,
      routes: v.routes,
      allocated: v.allocated,
      seatsUsed: v.seatsUsed,
      usableSeats: v.usableSeats,
      occupancyPct: v.usableSeats > 0 ? round1((v.seatsUsed / v.usableSeats) * 100) : 0,
      avgKmPerRoute: v.routes > 0 ? round1(v.totalKm / v.routes) : 0,
      totalKm: round1(v.totalKm),
    }))
    .sort((a, b) => b.routes - a.routes);

  const shiftBandRoster: RosterShiftBandMetric[] = Array.from(bandRosterMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([band, b]) => ({
      band,
      routes: b.routes,
      allocated: b.allocated,
      unallocated: b.unallocated,
      seatsUsed: b.seatsUsed,
      usableSeats: b.usableSeats,
      occupancyPct: b.usableSeats > 0 ? round1((b.seatsUsed / b.usableSeats) * 100) : 0,
      pickupRoutes: b.pickupRoutes,
      dropRoutes: b.dropRoutes,
    }));

  const zoneMetrics: ZoneMetric[] = Array.from(zoneMap.entries())
    .map(([zoneId, z]) => ({
      zoneId,
      zoneName: z.zoneName,
      zoneCode: z.zoneCode,
      trips: z.trips,
      routes: z.routes,
      seatsUsed: z.seatsUsed,
      usableSeats: z.usableSeats,
      occupancyPct: z.usableSeats > 0 ? round1((z.seatsUsed / z.usableSeats) * 100) : 0,
      totalKm: round1(z.totalKm),
      avgAcademyKm: z.academyKmCount > 0 ? round1(z.academyKmSum / z.academyKmCount) : 0,
    }))
    .sort((a, b) => b.trips + b.routes - (a.trips + a.routes));

  // Expiry Alerts Engine (documents + driver licenceExpiry fallback)
  const expiryDocs: ExpiryDocRow[] = [];
  const docTypeMap = new Map<string, ExpiryDocTypeSummary>();
  const vendorExpiryMap = new Map<string, VendorExpirySummary>();

  const recordExpiry = (row: ExpiryDocRow) => {
    if (filters.vendorId !== 'ALL' && row.vendorId !== filters.vendorId) return;
    if (search) {
      const hay = `${row.entityLabel} ${row.vendorName} ${row.docType} ${row.docNumber}`.toLowerCase();
      if (!hay.includes(search)) return;
    }
    expiryDocs.push(row);

    const dtAcc = docTypeMap.get(row.docType) ?? {
      docType: row.docType,
      expired: 0,
      expiring7: 0,
      expiring30: 0,
      expiring60: 0,
      valid: 0,
      total: 0,
    };
    dtAcc.total += 1;
    if (row.bucket === 'Expired') dtAcc.expired += 1;
    else if (row.bucket === '0-7d') dtAcc.expiring7 += 1;
    else if (row.bucket === '8-30d') dtAcc.expiring30 += 1;
    else if (row.bucket === '31-60d') dtAcc.expiring60 += 1;
    else dtAcc.valid += 1;
    docTypeMap.set(row.docType, dtAcc);

    const vKey = row.vendorId || 'unknown';
    const vAcc = vendorExpiryMap.get(vKey) ?? {
      vendorId: vKey,
      vendorName: row.vendorName,
      expired: 0,
      expiring30: 0,
      expiring60: 0,
      valid: 0,
      total: 0,
    };
    vAcc.total += 1;
    if (row.bucket === 'Expired') vAcc.expired += 1;
    else if (row.bucket === '0-7d' || row.bucket === '8-30d') vAcc.expiring30 += 1;
    else if (row.bucket === '31-60d') vAcc.expiring60 += 1;
    else vAcc.valid += 1;
    vendorExpiryMap.set(vKey, vAcc);
  };

  const hasDlDocForDriver = new Set<string>();
  for (const doc of bundle.documents) {
    if (doc.isDeleted) continue;
    const daysRem = doc.expiryDate ? daysBetween(todayIso, doc.expiryDate.slice(0, 10)) : null;
    const bucket = classifyExpiryBucket(daysRem, doc.status);
    if (doc.entityType === 'driver' && /licen[cs]e|dl/i.test(doc.docType)) {
      hasDlDocForDriver.add(doc.entityId);
    }
    const entityLabel =
      doc.entityLabel ||
      (doc.entityType === 'vehicle'
        ? vehicleById.get(doc.entityId)?.regNo || doc.entityId
        : doc.entityType === 'driver'
        ? driversById.get(doc.entityId)?.name || doc.entityId
        : vendorNameOf(doc.entityId));
    recordExpiry({
      id: doc.id,
      entityType: doc.entityType,
      entityId: doc.entityId,
      entityLabel,
      vendorId: doc.ownerVendorId,
      vendorName: vendorNameOf(doc.ownerVendorId),
      docType: doc.docType,
      docNumber: doc.docNumber || '—',
      expiryDate: doc.expiryDate ? doc.expiryDate.slice(0, 10) : null,
      daysRemaining: daysRem,
      bucket,
      status: doc.status,
    });
  }

  // Also include drivers' licenceExpiry when not already tracked as a separate document
  for (const drv of bundle.drivers) {
    if (drv.isDeleted || hasDlDocForDriver.has(drv.id)) continue;
    if (!drv.licenceExpiry) continue;
    const exp = drv.licenceExpiry.slice(0, 10);
    const daysRem = daysBetween(todayIso, exp);
    recordExpiry({
      id: `drv_dl_${drv.id}`,
      entityType: 'driver',
      entityId: drv.id,
      entityLabel: drv.name,
      vendorId: drv.ownerVendorId,
      vendorName: vendorNameOf(drv.ownerVendorId),
      docType: 'Driving Licence',
      docNumber: drv.licenceNo || '—',
      expiryDate: exp,
      daysRemaining: daysRem,
      bucket: classifyExpiryBucket(daysRem, ''),
      status: daysRem < 0 ? 'Expired' : 'Active',
    });
  }

  const BUCKET_ORDER: Record<ExpiryBucket, number> = {
    Expired: 0,
    '0-7d': 1,
    '8-30d': 2,
    '31-60d': 3,
    Valid: 4,
    'No Expiry': 5,
  };
  expiryDocs.sort(
    (a, b) =>
      BUCKET_ORDER[a.bucket] - BUCKET_ORDER[b.bucket] ||
      (a.daysRemaining ?? 99999) - (b.daysRemaining ?? 99999)
  );

  const expiredDocs = expiryDocs.filter((d) => d.bucket === 'Expired').length;
  const expiring7Docs = expiryDocs.filter((d) => d.bucket === '0-7d').length;
  const expiring30Docs = expiryDocs.filter((d) => d.bucket === '8-30d').length;
  const expiring60Docs = expiryDocs.filter((d) => d.bucket === '31-60d').length;
  const validDocs = expiryDocs.filter((d) => d.bucket === 'Valid').length;

  const rosterOccupancyPct =
    rosterUsableSeats > 0 ? round1((rosterSeatsUsed / rosterUsableSeats) * 100) : 0;

  return {
    dateList,
    totalDays,
    kpis: {
      activeCabsEvaluated,
      utilizedCabs,
      idleCabs: idleCabs.length,
      fleetUtilizationPct,
      idleCabDays,
      totalCabDays,
      totalTrips: filteredTrips.length,
      completedTrips,
      liveOrScheduledTrips,
      cancelledTrips,
      noShowTrips,
      unassignedTrips,
      totalTripKm: round1(totalTripKm),
      avgKmPerTrip: filteredTrips.length > 0 ? round1(totalTripKm / filteredTrips.length) : 0,
      avgTripsPerUtilizedCab: utilizedCabs > 0 ? round1((filteredTrips.length - cancelledTrips) / utilizedCabs) : 0,
      totalSeatsCarried,
      pickupTrips,
      dropTrips,
      totalRosters: filteredRosters.length,
      totalRoutes,
      allocatedRoutes,
      unallocatedRoutes,
      clubbedRoutes,
      guardRoutes,
      rosterOccupancyPct,
      rosterTotalKm: round1(rosterTotalKm),
      academyDetourKmTotal: round1(academyDetourKmTotal),
      avgAcademyDetourKmPerStop:
        academyDetourStopCount > 0 ? round1(academyDetourKmTotal / academyDetourStopCount) : 0,
      expiredDocs,
      expiring7Docs,
      expiring30Docs,
      expiring60Docs,
      validDocs,
    },
    cabUtilization,
    idleCabs,
    dateWiseMatrix,
    dailyTrips,
    statusDistribution,
    directionSplit: [
      { name: 'PICKUP (Login)', trips: pickupTrips, km: round1(pickupKmTotal), seats: pickupSeatsTotal },
      { name: 'DROP (Logout)', trips: dropTrips, km: round1(dropKmTotal), seats: dropSeatsTotal },
    ],
    shiftDistribution,
    zoneMetrics,
    driverLeaderboard,
    tripDetails,
    dailyRosters,
    vehicleTypeRoster,
    shiftBandRoster,
    expiryDocs,
    expiryByDocType: Array.from(docTypeMap.values()).sort(
      (a, b) => b.expired + b.expiring7 + b.expiring30 - (a.expired + a.expiring7 + a.expiring30) || b.total - a.total
    ),
    expiryByVendor: Array.from(vendorExpiryMap.values()).sort(
      (a, b) => b.expired - a.expired || b.expiring30 - a.expiring30 || a.vendorName.localeCompare(b.vendorName)
    ),
  };
}
