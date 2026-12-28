import type { RosterRecord, TripRecord } from '../types/roster';

export const ALLOWED_DELETE_TRIP_STATUSES = [
  'Planned',
  'Vendor Assigned',
  'Sub-vendor Assigned',
  'Vehicle & Driver Assigned',
  'Dispatched',
] as const;

const ALLOWED_DELETE_TRIP_STATUS_SET = new Set<string>(ALLOWED_DELETE_TRIP_STATUSES);

export const ROSTER_DELETE_COLLECTIONS_TOUCHED = [
  'rosters',
  'trips',
  'notifications',
  'auditLogs',
] as const;

export interface RosterDeleteBlocker {
  tripId?: string;
  routeCode?: string;
  reason: string;
}

export interface RosterDeleteCounts {
  employeeCount: number;
  routeCount: number;
  allocatedCabCount: number;
  tripCount: number;
  vendorIds: string[];
  driverIds: string[];
  guardIds: string[];
}

export interface RosterDeleteEligibility {
  deletable: boolean;
  requiresReason: boolean;
  blockers: RosterDeleteBlocker[];
  counts: RosterDeleteCounts;
}

export interface RosterRecreatePrefill {
  sourceRosterId: string;
  clientId: string;
  siteId: string;
  date: string;
  direction: 'PICKUP' | 'DROP';
  rosterType: 'LOGIN' | 'LOGOUT';
  shiftId: string;
  shiftMode: 'SINGLE' | 'MULTI';
  employeeIds: string[];
  title: string;
}

export function getRosterEmployeeCount(roster: RosterRecord): number {
  const uniqueIds = new Set<string>();
  for (const r of roster.uploadedRosterRows ?? []) {
    if (r.employeeDocId) uniqueIds.add(r.employeeDocId);
    else if (r.employeeId) uniqueIds.add(r.employeeId);
  }
  for (const id of roster.manualEmployeeIds ?? []) {
    if (id) uniqueIds.add(id);
  }
  for (const rt of roster.routes ?? []) {
    for (const s of rt.stops ?? []) {
      if (s.employeeDocId) uniqueIds.add(s.employeeDocId);
      else if (s.employeeId) uniqueIds.add(s.employeeId);
    }
  }
  return uniqueIds.size;
}

export function getRosterAllocatedCabCount(roster: RosterRecord): number {
  return (roster.routes ?? []).filter((r) => Boolean(r.vehicleId || r.vehicleRegNo)).length;
}

export function getRosterCounts(
  roster: RosterRecord,
  trips: TripRecord[] = []
): RosterDeleteCounts {
  const vendorIds = new Set<string>(roster.assignedVendorIds ?? []);
  const driverIds = new Set<string>();
  const guardIds = new Set<string>();

  for (const r of roster.routes ?? []) {
    if (r.vendorId) vendorIds.add(r.vendorId);
    if (r.subVendorId) vendorIds.add(r.subVendorId);
    if (r.driverId) driverIds.add(r.driverId);
    if (r.guard?.guardId) guardIds.add(r.guard.guardId);
  }
  for (const t of trips) {
    if (t.vendorId) vendorIds.add(t.vendorId);
    if (t.subVendorId) vendorIds.add(t.subVendorId);
    if (t.driverId) driverIds.add(t.driverId);
    if (t.guardId) guardIds.add(t.guardId);
  }

  return {
    employeeCount: getRosterEmployeeCount(roster),
    routeCount: (roster.routes ?? []).length,
    allocatedCabCount: getRosterAllocatedCabCount(roster),
    tripCount: trips.length,
    vendorIds: Array.from(vendorIds),
    driverIds: Array.from(driverIds),
    guardIds: Array.from(guardIds),
  };
}

export function evaluateTripDeleteBlockers(trip: TripRecord): string[] {
  const reasons: string[] = [];

  if (!ALLOWED_DELETE_TRIP_STATUS_SET.has(trip.status)) {
    reasons.push(`Status is "${trip.status}" (must be Planned, Vendor Assigned, Sub-vendor Assigned, Vehicle & Driver Assigned, or Dispatched)`);
  }
  if (trip.taxiDetails) {
    reasons.push('Taxi deployment is attached');
    if (trip.taxiDetails.deductionId || (trip.taxiDetails.deductionAmount ?? 0) > 0) {
      reasons.push('Has a taxi deduction record');
    }
  }
  if (
    trip.closure?.closureStatus === 'Approved' ||
    trip.closure?.closureStatus === 'Pending Approval'
  ) {
    reasons.push(`Trip closure status is "${trip.closure.closureStatus}"`);
  }
  if (trip.escortVerified || trip.guard?.boarded) {
    reasons.push('Guard already boarded');
  }
  if (trip.billingStatus === 'Billed') {
    reasons.push('Trip is already marked Billed');
  }
  if (
    trip.billedClientInvoiceId ||
    trip.billedVendorInvoiceId ||
    trip.billedSubVendorInvoiceId
  ) {
    reasons.push('Included in a billing run or invoice');
  }

  return reasons;
}

export function evaluateRosterDeleteEligibility(
  roster: RosterRecord,
  trips: TripRecord[] = []
): RosterDeleteEligibility {
  const counts = getRosterCounts(roster, trips);
  const blockers: RosterDeleteBlocker[] = [];

  if (roster.status === 'Completed') {
    blockers.push({ reason: 'Completed rosters can never be deleted.' });
    return {
      deletable: false,
      requiresReason: false,
      blockers,
      counts,
    };
  }

  for (const trip of trips) {
    const tripReasons = evaluateTripDeleteBlockers(trip);
    for (const reason of tripReasons) {
      blockers.push({
        tripId: trip.id,
        routeCode: trip.routeCode || trip.routeId,
        reason,
      });
    }
  }

  return {
    deletable: blockers.length === 0,
    requiresReason: roster.status === 'Published',
    blockers,
    counts,
  };
}

export function formatDeleteBlockersSummary(blockers: RosterDeleteBlocker[]): string {
  if (blockers.length === 0) return '';
  return blockers
    .slice(0, 6)
    .map((b) => (b.routeCode ? `${b.routeCode}: ${b.reason}` : b.reason))
    .join('; ');
}

export function buildRosterRecreatePrefill(
  roster: RosterRecord,
  employeesByDocId?: Map<string, { employeeId: string }>
): RosterRecreatePrefill {
  const empCodeSet = new Set<string>();

  for (const r of roster.uploadedRosterRows ?? []) {
    if (r.employeeId) empCodeSet.add(r.employeeId);
    else if (r.employeeDocId) {
      empCodeSet.add(employeesByDocId?.get(r.employeeDocId)?.employeeId || r.employeeDocId);
    }
  }
  for (const docId of roster.manualEmployeeIds ?? []) {
    empCodeSet.add(employeesByDocId?.get(docId)?.employeeId || docId);
  }
  for (const rt of roster.routes ?? []) {
    for (const s of rt.stops ?? []) {
      if (s.employeeId) empCodeSet.add(s.employeeId);
      else if (s.employeeDocId) {
        empCodeSet.add(employeesByDocId?.get(s.employeeDocId)?.employeeId || s.employeeDocId);
      }
    }
  }

  const isMulti = roster.shiftMode === 'MULTI' || roster.shiftId === 'MULTI';

  return {
    sourceRosterId: roster.id,
    clientId: roster.clientId,
    siteId: roster.siteId,
    date: roster.date,
    direction: roster.direction,
    rosterType: roster.direction === 'PICKUP' ? 'LOGIN' : 'LOGOUT',
    shiftId: isMulti ? '' : roster.shiftId,
    shiftMode: isMulti ? 'MULTI' : 'SINGLE',
    employeeIds: Array.from(empCodeSet),
    title: roster.title || `${roster.date} ${roster.direction === 'PICKUP' ? 'LOGIN' : 'LOGOUT'}`,
  };
}

/**
 * Pure helper mirroring RosterPage's busy calculation so tests can verify
 * vehicles, drivers, and guards are freed after trips for a deleted roster are removed.
 */
export function computeBusyFleetSets(
  trips: TripRecord[],
  date: string,
  direction: 'PICKUP' | 'DROP',
  shiftId: string,
  excludeRosterId?: string
): { busyVehicleIds: Set<string>; busyDriverIds: Set<string>; busyGuardIds: Set<string> } {
  const busyVehicleIds = new Set<string>();
  const busyDriverIds = new Set<string>();
  const busyGuardIds = new Set<string>();

  for (const trip of trips) {
    if (excludeRosterId && trip.rosterId === excludeRosterId) continue;
    if (trip.date !== date) continue;
    if (trip.shiftId === shiftId && trip.direction === direction) {
      if (trip.vehicleId) busyVehicleIds.add(trip.vehicleId);
      if (trip.driverId) busyDriverIds.add(trip.driverId);
      if (trip.guardId) busyGuardIds.add(trip.guardId);
    }
  }

  return { busyVehicleIds, busyDriverIds, busyGuardIds };
}
