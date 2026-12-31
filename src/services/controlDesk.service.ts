import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { buildCreateAuditFields, buildUpdateAuditFields, writeAuditLog } from '../lib/auditFields';
import { getDefaultLocation } from '../lib/locationDefaults';
import { haversineKm, makeDistanceKey } from '../lib/rosterEngine';
import {
  emitDomainNotification,
  listActivePortalUsersForOrgs,
} from './notifications.service';
import type { ClientRecord, UserRecord } from '../types/auth';
import type {
  CabOperationalStatus,
  CabStatusRecord,
  DriverDutyLogRecord,
  DriverRecord,
  FreeCabEventRecord,
  FreeCabResolutionAction,
  SupervisorDirective,
  VehicleRecord,
} from '../types/fleet';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../types/masters';
import type {
  DistanceMatrixLookup,
  RosterConfigRecord,
  TripRecord,
  TripStatus,
  TripStatusHistoryEntry,
} from '../types/roster';

export interface NearestLocationMatch {
  address: string;
  nearestSiteId: string | null;
  nearestSiteName: string | null;
  nearestZoneId: string | null;
  nearestZoneName: string | null;
}

export function userCanSeeScopedRecord(
  user: UserRecord | null | undefined,
  clientIds: string[] = [],
  vendorId?: string | null,
  subVendorId?: string | null
): boolean {
  if (!user) return false;
  if (user.orgType === 'platform') {
    const allowedClients = user.assignedClientIds ?? [];
    const allowedVendors = user.assignedVendorIds ?? [];
    if (allowedClients.length > 0 && clientIds.length > 0) {
      const matched = clientIds.some((cid) => allowedClients.includes(cid));
      if (!matched) return false;
    }
    if (allowedVendors.length > 0) {
      const matchedVendor =
        (vendorId && allowedVendors.includes(vendorId)) ||
        (subVendorId && allowedVendors.includes(subVendorId));
      if (!matchedVendor) return false;
    }
    return true;
  }
  if (user.orgType === 'client') {
    return clientIds.includes(user.orgId);
  }
  if (user.orgType === 'vendor') {
    return vendorId === user.orgId;
  }
  if (user.orgType === 'subvendor') {
    return subVendorId === user.orgId;
  }
  return false;
}

export function resolveNearestLocationLabel(
  lat: number | null | undefined,
  lng: number | null | undefined,
  sites: SiteRecord[],
  zones: ZoneRecord[],
  fallbackAddress?: string | null
): NearestLocationMatch {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return {
      address: fallbackAddress || 'Location pending GPS',
      nearestSiteId: null,
      nearestSiteName: null,
      nearestZoneId: null,
      nearestZoneName: null,
    };
  }

  let bestSite: SiteRecord | null = null;
  let bestSiteDist = Number.POSITIVE_INFINITY;
  for (const s of sites) {
    if (s.isDeleted || !Number.isFinite(s.lat) || !Number.isFinite(s.lng)) continue;
    const d = haversineKm(lat, lng, s.lat, s.lng);
    if (d < bestSiteDist) {
      bestSiteDist = d;
      bestSite = s;
    }
  }

  const matchedZone =
    bestSite?.zoneId ? zones.find((z) => z.id === bestSite?.zoneId && !z.isDeleted) ?? null : null;

  if (bestSite && bestSiteDist <= 40) {
    const distLabel = bestSiteDist < 0.35 ? 'At' : `${bestSiteDist.toFixed(1)} km from`;
    const zoneTag = matchedZone ? ` (${matchedZone.name})` : '';
    return {
      address: `${distLabel} ${bestSite.name}${zoneTag}`,
      nearestSiteId: bestSite.id,
      nearestSiteName: bestSite.name,
      nearestZoneId: matchedZone?.id ?? bestSite.zoneId ?? null,
      nearestZoneName: matchedZone?.name ?? null,
    };
  }

  return {
    address: fallbackAddress || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    nearestSiteId: null,
    nearestSiteName: null,
    nearestZoneId: null,
    nearestZoneName: null,
  };
}

export function formatAlertTime(isoOrMs?: string | number | null): string {
  if (!isoOrMs) return '--:--';
  const dt = new Date(isoOrMs);
  if (Number.isNaN(dt.getTime())) return '--:--';
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatFreeDuration(freeAtMs?: number | null, nowMs = Date.now()): string {
  if (!freeAtMs) return '0m';
  const diffSec = Math.max(0, Math.floor((nowMs - freeAtMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

export function formatCabFreeHeadline(event: {
  regNo: string;
  driverName: string;
  address?: string | null;
  nearestSiteName?: string | null;
  nearestZoneName?: string | null;
  freeAt: string;
}): string {
  const place =
    event.address ||
    event.nearestZoneName ||
    event.nearestSiteName ||
    'GPS location captured';
  return `CAB FREE: ${event.regNo} – Driver ${event.driverName} is free at ${place} since ${formatAlertTime(
    event.freeAt
  )}`;
}

export interface UpsertCabStatusParams {
  vehicle: Pick<
    VehicleRecord,
    'id' | 'regNo' | 'vehicleTypeId' | 'seatingCapacity' | 'ownerVendorId' | 'parentVendorId' | 'assignedClientIds'
  >;
  vehicleType?: VehicleTypeRecord | null;
  status: CabOperationalStatus;
  driverId: string | null;
  driverName: string | null;
  driverPhone?: string | null;
  tripId?: string | null;
  tripCode?: string | null;
  clientId?: string | null;
  clientIds?: string[];
  lat?: number | null;
  lng?: number | null;
  address?: string | null;
  nearestSiteId?: string | null;
  nearestSiteName?: string | null;
  nearestZoneId?: string | null;
  nearestZoneName?: string | null;
  freeSince?: string | null;
  freeSinceMs?: number | null;
  dutyStartAt?: string | null;
  dutyDate?: string | null;
  dutyLogId?: string | null;
  lastTripId?: string | null;
  lastTripSummary?: string | null;
  supervisorDirective?: SupervisorDirective;
  supervisorDirectiveNote?: string | null;
  supervisorDirectiveAt?: string | null;
  supervisorDirectiveBy?: string | null;
  isSimulated?: boolean;
  actorUid: string;
}

export async function upsertCabStatusSnapshot(params: UpsertCabStatusParams): Promise<void> {
  const ref = doc(db, 'cabStatus', params.vehicle.id);
  const existingSnap = await getDoc(ref);
  const prev = existingSnap.exists() ? (existingSnap.data() as CabStatusRecord) : null;
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const vendorId = params.vehicle.parentVendorId ?? params.vehicle.ownerVendorId;
  const subVendorId = params.vehicle.parentVendorId ? params.vehicle.ownerVendorId : null;

  const mergedClients = Array.from(
    new Set([
      ...(params.vehicle.assignedClientIds ?? []),
      ...(params.clientIds ?? []),
      ...(params.clientId ? [params.clientId] : []),
      ...(prev?.clientIds ?? []),
    ].filter(Boolean))
  );

  const payload: Record<string, unknown> = {
    id: params.vehicle.id,
    vehicleId: params.vehicle.id,
    regNo: params.vehicle.regNo,
    vehicleTypeId: params.vehicle.vehicleTypeId,
    vehicleTypeName: params.vehicleType?.name ?? prev?.vehicleTypeName ?? null,
    usableSeats:
      params.vehicleType?.usableSeats ??
      params.vehicle.seatingCapacity ??
      prev?.usableSeats ??
      4,
    status: params.status,
    driverId: params.driverId,
    driverName: params.driverName,
    driverPhone: params.driverPhone ?? prev?.driverPhone ?? null,
    tripId: params.tripId !== undefined ? params.tripId : prev?.tripId ?? null,
    tripCode: params.tripCode !== undefined ? params.tripCode : prev?.tripCode ?? null,
    clientId: params.clientId !== undefined ? params.clientId : prev?.clientId ?? null,
    clientIds: mergedClients,
    lat: params.lat !== undefined ? params.lat : prev?.lat ?? null,
    lng: params.lng !== undefined ? params.lng : prev?.lng ?? null,
    address: params.address !== undefined ? params.address : prev?.address ?? null,
    nearestSiteId:
      params.nearestSiteId !== undefined ? params.nearestSiteId : prev?.nearestSiteId ?? null,
    nearestSiteName:
      params.nearestSiteName !== undefined ? params.nearestSiteName : prev?.nearestSiteName ?? null,
    nearestZoneId:
      params.nearestZoneId !== undefined ? params.nearestZoneId : prev?.nearestZoneId ?? null,
    nearestZoneName:
      params.nearestZoneName !== undefined ? params.nearestZoneName : prev?.nearestZoneName ?? null,
    freeSince: params.freeSince !== undefined ? params.freeSince : prev?.freeSince ?? null,
    freeSinceMs: params.freeSinceMs !== undefined ? params.freeSinceMs : prev?.freeSinceMs ?? null,
    lastUpdated: nowIso,
    lastUpdatedMs: nowMs,
    vendorId,
    subVendorId,
    dutyStartAt: params.dutyStartAt !== undefined ? params.dutyStartAt : prev?.dutyStartAt ?? null,
    dutyDate: params.dutyDate !== undefined ? params.dutyDate : prev?.dutyDate ?? null,
    dutyLogId: params.dutyLogId !== undefined ? params.dutyLogId : prev?.dutyLogId ?? null,
    lastTripId: params.lastTripId !== undefined ? params.lastTripId : prev?.lastTripId ?? null,
    lastTripSummary:
      params.lastTripSummary !== undefined ? params.lastTripSummary : prev?.lastTripSummary ?? null,
    supervisorDirective:
      params.supervisorDirective !== undefined
        ? params.supervisorDirective
        : prev?.supervisorDirective ?? 'NONE',
    supervisorDirectiveNote:
      params.supervisorDirectiveNote !== undefined
        ? params.supervisorDirectiveNote
        : prev?.supervisorDirectiveNote ?? null,
    supervisorDirectiveAt:
      params.supervisorDirectiveAt !== undefined
        ? params.supervisorDirectiveAt
        : prev?.supervisorDirectiveAt ?? null,
    supervisorDirectiveBy:
      params.supervisorDirectiveBy !== undefined
        ? params.supervisorDirectiveBy
        : prev?.supervisorDirectiveBy ?? null,
    isSimulated: params.isSimulated ?? prev?.isSimulated ?? false,
    isActive: true,
    isDeleted: false,
    updatedBy: params.actorUid,
    updatedAt: serverTimestamp(),
  };

  if (!existingSnap.exists()) {
    payload.createdBy = params.actorUid;
    payload.createdAt = serverTimestamp();
  } else {
    payload.createdBy = prev?.createdBy ?? params.actorUid;
    payload.createdAt = prev?.createdAt ?? serverTimestamp();
  }

  await setDoc(ref, payload, { merge: true });
}

export async function closeActiveFreeCabEventsForVehicle(params: {
  vehicleId: string;
  actorUid: string;
  actorName?: string;
  resolutionAction: FreeCabResolutionAction;
  allocatedTripId?: string | null;
  allocatedTripCode?: string | null;
  deadKm?: number | null;
}): Promise<number | null> {
  const { vehicleId, actorUid, actorName, resolutionAction, allocatedTripId, allocatedTripCode, deadKm } =
    params;
  const q = query(
    collection(db, 'freeCabEvents'),
    where('vehicleId', '==', vehicleId),
    where('active', '==', true),
    limit(15)
  );
  const snap = await getDocs(q);
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  let lastIdleMin: number | null = null;

  for (const d of snap.docs) {
    const ev = d.data() as FreeCabEventRecord;
    const idleMin = Math.max(0, Math.round((nowMs - (ev.freeAtMs || nowMs)) / 60000));
    lastIdleMin = idleMin;
    await updateDoc(doc(db, 'freeCabEvents', d.id), {
      active: false,
      acknowledged: true,
      acknowledgedBy: ev.acknowledgedBy ?? actorUid,
      acknowledgedByName: ev.acknowledgedByName ?? actorName ?? actorUid,
      acknowledgedAt: ev.acknowledgedAt ?? nowIso,
      acknowledgedMs: ev.acknowledgedMs ?? nowMs,
      ...(allocatedTripId
        ? {
            allocatedTripId,
            allocatedTripCode: allocatedTripCode ?? null,
            allocatedAt: nowIso,
            allocatedAtMs: nowMs,
            allocatedBy: actorUid,
            allocatedByName: actorName ?? actorUid,
            deadKm: deadKm ?? null,
          }
        : {}),
      idleMinutes: idleMin,
      resolutionAction,
      ...buildUpdateAuditFields(actorUid),
    });
  }
  return lastIdleMin;
}

export async function executeDriverDutyComplete(params: {
  actorUid: string;
  driver: DriverRecord;
  vehicle: VehicleRecord;
  vehicleType?: VehicleTypeRecord | null;
  dutyLog: DriverDutyLogRecord | null;
  activeTrip?: TripRecord | null;
  sites: SiteRecord[];
  zones: ZoneRecord[];
  lat?: number | null;
  lng?: number | null;
  capturedAtIso?: string;
  dutyDate: string;
  isSimulated?: boolean;
}): Promise<{ eventId: string; cabAddress: string }> {
  const {
    actorUid,
    driver,
    vehicle,
    vehicleType,
    dutyLog,
    activeTrip,
    sites,
    zones,
    lat = null,
    lng = null,
    capturedAtIso = new Date().toISOString(),
    dutyDate,
    isSimulated = false,
  } = params;

  const freeAtMs = new Date(capturedAtIso).getTime() || Date.now();
  const loc = resolveNearestLocationLabel(
    lat,
    lng,
    sites,
    zones,
    vehicle.lastPhoneLocation
      ? `${vehicle.lastPhoneLocation.lat.toFixed(4)}, ${vehicle.lastPhoneLocation.lng.toFixed(4)}`
      : null
  );

  let lastTripSummary: string | null = null;
  if (activeTrip) {
    lastTripSummary = `${activeTrip.routeCode || activeTrip.id} · ${activeTrip.direction} (${
      activeTrip.shiftTime || 'Shift'
    }) · ${activeTrip.stops?.length ?? 0} stops`;

    const isAlreadyFinal = ['Completed', 'Cancelled', 'No-show'].includes(activeTrip.status);
    if (!isAlreadyFinal) {
      const nextHistory: TripStatusHistoryEntry[] = [
        ...(activeTrip.statusHistory ?? []),
        {
          status: 'Completed' as TripStatus,
          timestamp: capturedAtIso,
          userId: actorUid,
          userName: driver.name,
          remark: 'Closed automatically via Driver Duty Complete',
        },
      ].slice(-50);

      await updateDoc(doc(db, 'trips', activeTrip.id), {
        status: 'Completed',
        dispatchStatus: 'COMPLETED',
        driverAppStatus: 'COMPLETED',
        completedAt: activeTrip.completedAt ?? capturedAtIso,
        actualEndTime:
          activeTrip.actualEndTime ?? new Date(freeAtMs).toISOString().slice(11, 16),
        statusHistory: nextHistory,
        ...buildUpdateAuditFields(actorUid),
      });
    }
  }

  if (dutyLog) {
    await updateDoc(doc(db, 'driverDutyLogs', dutyLog.id), {
      status: 'DUTY_COMPLETE',
      dutyCompletedAt: capturedAtIso,
      ...buildUpdateAuditFields(actorUid),
    });
  }

  // Close any stale open freeCabEvents for this vehicle first
  await closeActiveFreeCabEventsForVehicle({
    vehicleId: vehicle.id,
    actorUid,
    actorName: driver.name,
    resolutionAction: 'ACKNOWLEDGED',
  });

  const vendorId = vehicle.parentVendorId ?? vehicle.ownerVendorId;
  const subVendorId = vehicle.parentVendorId ? vehicle.ownerVendorId : null;
  const clientIds = Array.from(
    new Set([
      ...(vehicle.assignedClientIds ?? []),
      ...(activeTrip?.clientId ? [activeTrip.clientId] : []),
    ])
  );

  await upsertCabStatusSnapshot({
    vehicle,
    vehicleType,
    status: 'FREE',
    driverId: driver.id,
    driverName: driver.name,
    driverPhone: driver.phone,
    tripId: null,
    tripCode: null,
    clientId: activeTrip?.clientId ?? null,
    clientIds,
    lat,
    lng,
    address: loc.address,
    nearestSiteId: loc.nearestSiteId,
    nearestSiteName: loc.nearestSiteName,
    nearestZoneId: loc.nearestZoneId,
    nearestZoneName: loc.nearestZoneName,
    freeSince: capturedAtIso,
    freeSinceMs: freeAtMs,
    dutyStartAt: dutyLog?.checkInAt ?? vehicle.currentDutyCheckInAt ?? capturedAtIso,
    dutyDate,
    dutyLogId: dutyLog?.id ?? null,
    lastTripId: activeTrip?.id ?? null,
    lastTripSummary,
    supervisorDirective: 'NONE',
    supervisorDirectiveNote: null,
    isSimulated,
    actorUid,
  });

  const eventId = `fce_${vehicle.id}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 6)}`;

  await setDoc(doc(db, 'freeCabEvents', eventId), {
    id: eventId,
    vehicleId: vehicle.id,
    regNo: vehicle.regNo,
    vehicleTypeId: vehicle.vehicleTypeId,
    vehicleTypeName: vehicleType?.name ?? null,
    usableSeats: vehicleType?.usableSeats ?? vehicle.seatingCapacity ?? 4,
    driverId: driver.id,
    driverName: driver.name,
    driverPhone: driver.phone,
    vendorId,
    subVendorId,
    clientIds,
    lat,
    lng,
    address: loc.address,
    nearestSiteId: loc.nearestSiteId,
    nearestSiteName: loc.nearestSiteName,
    nearestZoneId: loc.nearestZoneId,
    nearestZoneName: loc.nearestZoneName,
    freeAt: capturedAtIso,
    freeAtMs,
    lastTripId: activeTrip?.id ?? null,
    lastTripSummary,
    dutyDate,
    dutyStartAt: dutyLog?.checkInAt ?? vehicle.currentDutyCheckInAt ?? null,
    acknowledged: false,
    acknowledgedBy: null,
    acknowledgedByName: null,
    acknowledgedAt: null,
    acknowledgedMs: null,
    snoozedUntilMs: null,
    allocatedTripId: null,
    allocatedTripCode: null,
    allocatedAt: null,
    allocatedAtMs: null,
    allocatedBy: null,
    allocatedByName: null,
    deadKm: null,
    idleMinutes: null,
    escalationLevel: 0,
    escalatedAt: null,
    resolutionAction: null,
    supervisorDirective: 'NONE',
    supervisorDirectiveNote: null,
    active: true,
    isSimulated,
    ...buildCreateAuditFields(actorUid),
  });

  await writeAuditLog({
    userId: actorUid,
    action: isSimulated ? 'SIMULATE_CAB_FREE' : 'DRIVER_DUTY_COMPLETE_CAB_FREE',
    entity: 'freeCabEvents',
    entityId: eventId,
    after: {
      vehicleId: vehicle.id,
      regNo: vehicle.regNo,
      driverId: driver.id,
      address: loc.address,
      freeAt: capturedAtIso,
      lastTripId: activeTrip?.id ?? null,
    },
  });

  return { eventId, cabAddress: loc.address };
}

export async function executeDriverGoOffDuty(params: {
  actorUid: string;
  driver: DriverRecord;
  vehicle: VehicleRecord | null;
  vehicleType?: VehicleTypeRecord | null;
  dutyLog: DriverDutyLogRecord | null;
  lat?: number | null;
  lng?: number | null;
  endOdometer?: number | null;
  endOdometerPhotoUrl?: string | null;
  checkOutLocationText?: string | null;
  concludedReason?: string | null;
}): Promise<void> {
  const {
    actorUid,
    driver,
    vehicle,
    vehicleType,
    dutyLog,
    lat = null,
    lng = null,
    endOdometer = null,
    endOdometerPhotoUrl = null,
    checkOutLocationText = null,
    concludedReason = null,
  } = params;
  const nowIso = new Date().toISOString();

  if (dutyLog) {
    const startMs = new Date(dutyLog.checkInAt).getTime();
    const totalDutyMinutes = Number.isFinite(startMs)
      ? Math.max(0, Math.round((Date.now() - startMs) / 60000))
      : null;

    await updateDoc(doc(db, 'driverDutyLogs', dutyLog.id), {
      status: 'OFF_DUTY',
      checkOutAt: nowIso,
      totalDutyMinutes,
      endOdometer,
      endOdometerPhotoUrl,
      ...(typeof lat === 'number' ? { checkOutLat: lat } : {}),
      ...(typeof lng === 'number' ? { checkOutLng: lng } : {}),
      ...(checkOutLocationText ? { checkOutLocationText: checkOutLocationText.slice(0, 260) } : {}),
      ...(concludedReason ? { concludedReason: concludedReason.slice(0, 120) } : {}),
      ...buildUpdateAuditFields(actorUid),
    });
  }

  await updateDoc(doc(db, 'drivers', driver.id), {
    currentDutyVehicleId: null,
    currentDutyDate: null,
    ...buildUpdateAuditFields(actorUid),
  });

  if (vehicle) {
    await updateDoc(doc(db, 'vehicles', vehicle.id), {
      currentDutyDriverId: null,
      currentDutyDate: null,
      currentDutyCheckInAt: null,
      ...buildUpdateAuditFields(actorUid),
    });

    await closeActiveFreeCabEventsForVehicle({
      vehicleId: vehicle.id,
      actorUid,
      actorName: driver.name,
      resolutionAction: 'OFF_DUTY',
    });

    await upsertCabStatusSnapshot({
      vehicle,
      vehicleType,
      status: 'OFF_DUTY',
      driverId: null,
      driverName: driver.name,
      driverPhone: driver.phone,
      tripId: null,
      tripCode: null,
      lat,
      lng,
      freeSince: null,
      freeSinceMs: null,
      supervisorDirective: 'NONE',
      supervisorDirectiveNote: null,
      actorUid,
    });

    // Quiet operational event log (severity: LOW, no siren/popup)
    const alertId = `offduty_${vehicle.id}_${Date.now().toString(36)}`;
    const vendorId = vehicle.parentVendorId ?? vehicle.ownerVendorId;
    const subVendorId = vehicle.parentVendorId ? vehicle.ownerVendorId : null;
    await setDoc(doc(db, 'alerts', alertId), {
      id: alertId,
      clientId: vehicle.assignedClientIds?.[0] ?? null,
      vendorId,
      subVendorId,
      tripId: null,
      rosterId: null,
      category: 'CAB_OFF_DUTY',
      severity: 'LOW',
      message: `${vehicle.regNo} (${driver.name}) went OFF DUTY at ${formatAlertTime(nowIso)}.`,
      status: 'Resolved',
      resolvedBy: actorUid,
      resolvedAt: nowIso,
      ...buildCreateAuditFields(actorUid),
    });
  }

  await writeAuditLog({
    userId: actorUid,
    action: 'DRIVER_GO_OFF_DUTY',
    entity: 'drivers',
    entityId: driver.id,
    after: { vehicleId: vehicle?.id ?? null, checkOutAt: nowIso },
  });
}

export function subscribeScopedCabStatuses(
  currentUser: UserRecord,
  onData: (rows: CabStatusRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  let q;
  if (currentUser.orgType === 'vendor') {
    q = query(
      collection(db, 'cabStatus'),
      where('vendorId', '==', currentUser.orgId),
      limit(250)
    );
  } else if (currentUser.orgType === 'subvendor') {
    q = query(
      collection(db, 'cabStatus'),
      where('subVendorId', '==', currentUser.orgId),
      limit(250)
    );
  } else if (currentUser.orgType === 'client') {
    q = query(
      collection(db, 'cabStatus'),
      where('clientIds', 'array-contains', currentUser.orgId),
      limit(250)
    );
  } else {
    q = query(collection(db, 'cabStatus'), where('isDeleted', '==', false), limit(300));
  }

  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs
        .map((d) => d.data() as CabStatusRecord)
        .filter((r) => !r.isDeleted)
        .filter((r) =>
          userCanSeeScopedRecord(currentUser, r.clientIds ?? [], r.vendorId, r.subVendorId)
        );
      onData(rows);
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export function subscribeScopedFreeCabEvents(
  currentUser: UserRecord,
  onData: (rows: FreeCabEventRecord[]) => void,
  onlyOpenActive = true,
  onError?: (err: unknown) => void
): Unsubscribe {
  const constraints = [];
  if (onlyOpenActive) {
    constraints.push(where('active', '==', true));
  } else {
    constraints.push(where('isDeleted', '==', false));
  }
  if (currentUser.orgType === 'vendor') {
    constraints.push(where('vendorId', '==', currentUser.orgId));
  } else if (currentUser.orgType === 'subvendor') {
    constraints.push(where('subVendorId', '==', currentUser.orgId));
  } else if (currentUser.orgType === 'client') {
    constraints.push(where('clientIds', 'array-contains', currentUser.orgId));
  }
  constraints.push(limit(onlyOpenActive ? 100 : 300));

  const q = query(collection(db, 'freeCabEvents'), ...constraints);

  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs
        .map((d) => d.data() as FreeCabEventRecord)
        .filter((r) => !r.isDeleted)
        .filter((r) =>
          userCanSeeScopedRecord(currentUser, r.clientIds ?? [], r.vendorId, r.subVendorId)
        )
        .sort((a, b) => a.freeAtMs - b.freeAtMs);
      onData(rows);
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export async function acknowledgeFreeCabEvent(
  event: FreeCabEventRecord,
  supervisor: UserRecord
): Promise<void> {
  const actorUid = supervisor.uid ?? supervisor.email;
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  await updateDoc(doc(db, 'freeCabEvents', event.id), {
    acknowledged: true,
    acknowledgedBy: actorUid,
    acknowledgedByName: supervisor.name || supervisor.email,
    acknowledgedAt: nowIso,
    acknowledgedMs: nowMs,
    resolutionAction: event.allocatedTripId ? 'ALLOCATED' : 'ACKNOWLEDGED',
    ...buildUpdateAuditFields(actorUid),
  });
  await writeAuditLog({
    userId: actorUid,
    action: 'CAB_FREE_ACKNOWLEDGED',
    entity: 'freeCabEvents',
    entityId: event.id,
    after: {
      regNo: event.regNo,
      acknowledgedBy: supervisor.name || supervisor.email,
      ackLatencySec: Math.max(0, Math.round((nowMs - event.freeAtMs) / 1000)),
    },
  });
}

export async function snoozeFreeCabEvent(
  event: FreeCabEventRecord,
  supervisor: UserRecord,
  snoozeMin = 5
): Promise<void> {
  const actorUid = supervisor.uid ?? supervisor.email;
  const untilMs = Date.now() + Math.max(1, snoozeMin) * 60000;
  await updateDoc(doc(db, 'freeCabEvents', event.id), {
    snoozedUntilMs: untilMs,
    ...buildUpdateAuditFields(actorUid),
  });
}

export async function escalateFreeCabEvent(
  event: FreeCabEventRecord,
  supervisor: UserRecord,
  notifyUsers: UserRecord[]
): Promise<void> {
  if ((event.escalationLevel ?? 0) >= 1) return;
  const actorUid = supervisor.uid ?? supervisor.email;
  const nowIso = new Date().toISOString();

  await updateDoc(doc(db, 'freeCabEvents', event.id), {
    escalationLevel: (event.escalationLevel ?? 0) + 1,
    escalatedAt: nowIso,
    ...buildUpdateAuditFields(actorUid),
  });

  const alertId = `esc_${event.id}`;
  await setDoc(doc(db, 'alerts', alertId), {
    id: alertId,
    clientId: event.clientIds?.[0] ?? null,
    vendorId: event.vendorId,
    subVendorId: event.subVendorId ?? null,
    tripId: event.lastTripId ?? null,
    rosterId: null,
    category: 'CAB_FREE_ESCALATION',
    severity: 'HIGH',
    message: `ESCALATION: Cab ${event.regNo} (${event.driverName}) unacknowledged since ${formatAlertTime(
      event.freeAt
    )} at ${event.address}.`,
    status: 'Open',
    ...buildCreateAuditFields(actorUid),
  });

  const adminTargets = notifyUsers.filter(
    (u) => u.uid && (u.role === 'ADMIN' || u.role === 'SUPER_ADMIN') && u.status === 'active'
  );
  for (const admin of adminTargets.slice(0, 8)) {
    if (!admin.uid) continue;
    const notifId = `notif_esc_${event.id}_${admin.uid.slice(0, 12)}`;
    await setDoc(doc(db, 'notifications', notifId), {
      userId: admin.uid,
      type: 'CAB_FREE_ESCALATION',
      message: `Escalation: ${event.regNo} (${event.driverName}) has been FREE & unacknowledged since ${formatAlertTime(
        event.freeAt
      )}.`,
      read: false,
      link: '/control-desk',
      ...buildCreateAuditFields(actorUid),
    });
  }
}

export interface RankedTripCandidate {
  trip: TripRecord;
  clientName: string;
  siteName: string;
  firstPickupLabel: string;
  firstPickupTime: string;
  deadKm: number;
  estimatedReachMin: number;
  minutesBeforePickup: number | null;
  seatsRequired: number;
  cabSeats: number;
  seatFitLabel: string;
  remainingDutyHours: number;
  fitScore: number;
  fitLabel: 'Best match' | 'Good fit' | 'Possible';
  reasons: string[];
  warnings: string[];
  eligible: boolean;
  blockingReason: string | null;
}

export interface ClubSuggestionForFreeCab {
  tripIds: string[];
  routeCodes: string[];
  combinedSeats: number;
  combinedKmEstimate: number;
  summary: string;
}

function parseTripDateTimeMs(dateIso: string, hhmm?: string | null): number | null {
  if (!dateIso || !hhmm) return null;
  const cleanTime = hhmm.trim().slice(0, 5);
  if (!/^\d{2}:\d{2}$/.test(cleanTime)) return null;
  const parsed = new Date(`${dateIso.slice(0, 10)}T${cleanTime}:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.getTime();
}

export function rankUnallocatedTripsForFreeCab(params: {
  cab: {
    vehicleId: string;
    regNo: string;
    vehicleTypeId: string;
    usableSeats?: number | null;
    driverId: string | null;
    vendorId: string;
    subVendorId?: string | null;
    clientIds?: string[];
    lat: number | null;
    lng: number | null;
    dutyStartAt?: string | null;
  };
  trips: TripRecord[];
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  clients: Record<string, ClientRecord>;
  sites: Record<string, SiteRecord>;
  vehicleTypes: Record<string, VehicleTypeRecord>;
  rosterConfigs: Record<string, RosterConfigRecord>;
  dutyLogs: DriverDutyLogRecord[];
  distanceMap?: DistanceMatrixLookup;
}): {
  ranked: RankedTripCandidate[];
  clubSuggestions: ClubSuggestionForFreeCab[];
} {
  const {
    cab,
    trips,
    vehicles,
    drivers,
    clients,
    sites,
    vehicleTypes,
    rosterConfigs,
    dutyLogs,
    distanceMap,
  } = params;

  const vehicle = vehicles.find((v) => v.id === cab.vehicleId);
  const driver = cab.driverId ? drivers.find((d) => d.id === cab.driverId) : undefined;
  const vt = vehicleTypes[cab.vehicleTypeId];
  const cabSeats = vt?.usableSeats ?? cab.usableSeats ?? vehicle?.seatingCapacity ?? 4;

  const todayIso = new Date().toISOString().slice(0, 10);
  const tomorrowIso = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const nowMs = Date.now();

  const complianceBlocking: string[] = [];
  if (!vehicle || vehicle.status !== 'Active' || !vehicle.allocatable) {
    complianceBlocking.push(`Vehicle ${cab.regNo} is non-compliant or inactive.`);
  }
  if (!driver || driver.status !== 'Active' || !driver.allocatable) {
    complianceBlocking.push('Driver is non-compliant or inactive.');
  }

  const activeDuty = dutyLogs.find(
    (l) => l.driverId === cab.driverId && l.status !== 'OFF_DUTY'
  );
  const dutyStartIso = cab.dutyStartAt || activeDuty?.checkInAt || null;
  const elapsedHours = dutyStartIso
    ? Math.max(0, (nowMs - new Date(dutyStartIso).getTime()) / 3600000)
    : 0;

  const candidateTrips = trips.filter((t) => {
    if (t.isDeleted) return false;
    if (['Completed', 'Cancelled', 'No-show'].includes(t.status)) return false;
    if (t.date !== todayIso && t.date !== tomorrowIso) return false;
    const isUnallocated =
      !t.vehicleId ||
      !t.driverId ||
      ['Planned', 'Vendor Assigned', 'Sub-vendor Assigned', 'Scheduled', 'Vendor Pending'].includes(
        t.status
      );
    return isUnallocated;
  });

  const ranked: RankedTripCandidate[] = candidateTrips.map((t) => {
    const site = sites[t.siteId];
    const client = clients[t.clientId];
    const cfg = rosterConfigs[t.clientId];
    const maxDutyHours = cfg?.maxDutyHours ?? 12;
    const avgSpeed = cfg?.avgCitySpeedKmph ?? 24;
    const remainingDutyHours = Number(Math.max(0, maxDutyHours - elapsedHours).toFixed(1));

    const firstStop = t.stops?.[0];
    const pickupLat =
      t.direction === 'PICKUP'
        ? firstStop?.lat ?? site?.lat ?? null
        : site?.lat ?? firstStop?.lat ?? null;
    const pickupLng =
      t.direction === 'PICKUP'
        ? firstStop?.lng ?? site?.lng ?? null
        : site?.lng ?? firstStop?.lng ?? null;

    const firstPickupLabel =
      t.direction === 'PICKUP'
        ? firstStop?.zoneName || firstStop?.address || site?.name || 'First pickup'
        : site?.name || 'Client campus gate';
    const firstPickupTime = firstStop?.plannedTime || t.shiftTime || '09:00';

    let deadKm = 0;
    if (
      cab.lat != null &&
      cab.lng != null &&
      pickupLat != null &&
      pickupLng != null
    ) {
      const dmKey = makeDistanceKey(cab.lat, cab.lng, pickupLat, pickupLng);
      const cached = distanceMap?.[dmKey];
      deadKm = cached
        ? Number(cached.km.toFixed(1))
        : Number((haversineKm(cab.lat, cab.lng, pickupLat, pickupLng) * 1.25).toFixed(1));
    }

    const estimatedReachMin = Math.max(5, Math.round((deadKm / Math.max(10, avgSpeed)) * 60));
    const pickupMs = parseTripDateTimeMs(t.date, firstPickupTime);
    const minutesBeforePickup =
      pickupMs != null ? Math.round((pickupMs - nowMs) / 60000) : null;

    const seatsRequired = Math.max(1, t.seatsUsed ?? t.stops?.length ?? 1);
    const reasons: string[] = [];
    const warnings: string[] = [];
    let blockingReason: string | null = complianceBlocking[0] ?? null;

    // Client assignment scope on vehicle
    if (
      vehicle?.assignedClientIds &&
      vehicle.assignedClientIds.length > 0 &&
      !vehicle.assignedClientIds.includes(t.clientId)
    ) {
      blockingReason = blockingReason ?? 'Cab is not assigned to this client';
    }

    // Seat capacity check
    if (cabSeats < seatsRequired) {
      blockingReason =
        blockingReason ?? `Needs ${seatsRequired} seats; cab has ${cabSeats} seats`;
    }

    // Duty hours check
    const tripEstHours = Math.max(0.5, (t.totalDurationMin ?? 45) / 60);
    if (remainingDutyHours < tripEstHours) {
      warnings.push(`Tight duty window (${remainingDutyHours}h remaining vs ${maxDutyHours}h max)`);
    }

    // Score calculation (0 - 100)
    let score = 100;
    score -= Math.min(40, deadKm * 2.5);

    if (deadKm <= 4) reasons.push(`Close dead-head (${deadKm} km)`);
    else if (deadKm <= 10) reasons.push(`Moderate dead-head (${deadKm} km)`);
    else warnings.push(`High dead km (${deadKm} km)`);

    if (minutesBeforePickup != null) {
      const slack = minutesBeforePickup - estimatedReachMin;
      if (slack < -10) {
        score -= 35;
        warnings.push(`Likely late by ${Math.abs(slack)}m to pickup`);
      } else if (slack >= 10 && slack <= 60) {
        score += 10;
        reasons.push(`Ideal arrival buffer (+${slack}m)`);
      } else if (slack > 180) {
        score -= 15;
        warnings.push(`Starts in ${Math.round(minutesBeforePickup / 60)}h`);
      }
    }

    if (t.vehicleTypeId === cab.vehicleTypeId) {
      score += 8;
      reasons.push('Exact vehicle type match');
    } else if (cabSeats >= seatsRequired) {
      score -= 4;
      reasons.push(`Fits (${cabSeats} seats for ${seatsRequired} pax)`);
    }

    if (t.vendorId && (t.vendorId === cab.vendorId || t.subVendorId === cab.subVendorId)) {
      score += 6;
      reasons.push('Same vendor pool');
    } else if (t.vendorId && t.vendorId !== cab.vendorId) {
      score -= 8;
      warnings.push('Cross-vendor trip reallocation');
    }

    if (t.escortNeeded) {
      warnings.push('Requires guard / escort');
    }

    const finalScore = blockingReason
      ? Math.max(0, Math.min(35, Math.round(score)))
      : Math.max(5, Math.min(100, Math.round(score)));

    const fitLabel: RankedTripCandidate['fitLabel'] =
      finalScore >= 78 ? 'Best match' : finalScore >= 55 ? 'Good fit' : 'Possible';

    return {
      trip: t,
      clientName: client?.name || t.clientId,
      siteName: site?.name || t.siteId,
      firstPickupLabel,
      firstPickupTime,
      deadKm,
      estimatedReachMin,
      minutesBeforePickup,
      seatsRequired,
      cabSeats,
      seatFitLabel: `${seatsRequired}/${cabSeats} seats`,
      remainingDutyHours,
      fitScore: finalScore,
      fitLabel,
      reasons,
      warnings,
      eligible: !blockingReason,
      blockingReason,
    };
  });

  ranked.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    if (b.fitScore !== a.fitScore) return b.fitScore - a.fitScore;
    return a.deadKm - b.deadKm;
  });

  // Club suggestions for small unallocated shortfall routes in the same shift/site
  const clubSuggestions: ClubSuggestionForFreeCab[] = [];
  const smallEligible = ranked.filter((r) => r.eligible && r.seatsRequired <= Math.floor(cabSeats / 2));
  for (let i = 0; i < smallEligible.length; i++) {
    for (let j = i + 1; j < smallEligible.length; j++) {
      const a = smallEligible[i];
      const b = smallEligible[j];
      if (
        a.trip.clientId === b.trip.clientId &&
        a.trip.shiftId === b.trip.shiftId &&
        a.trip.direction === b.trip.direction &&
        a.seatsRequired + b.seatsRequired <= cabSeats
      ) {
        clubSuggestions.push({
          tripIds: [a.trip.id, b.trip.id],
          routeCodes: [a.trip.routeCode || a.trip.id, b.trip.routeCode || b.trip.id],
          combinedSeats: a.seatsRequired + b.seatsRequired,
          combinedKmEstimate: Number((a.deadKm + 2.5).toFixed(1)),
          summary: `Club ${a.trip.routeCode || a.trip.id} (${a.seatsRequired} pax) + ${
            b.trip.routeCode || b.trip.id
          } (${b.seatsRequired} pax) into ${cabSeats}-seater ${cab.regNo}`,
        });
      }
      if (clubSuggestions.length >= 3) break;
    }
    if (clubSuggestions.length >= 3) break;
  }

  return { ranked, clubSuggestions };
}

export async function allocateTripToFreeCab(params: {
  supervisor: UserRecord;
  trip: TripRecord;
  vehicle: VehicleRecord;
  driver: DriverRecord;
  vehicleType?: VehicleTypeRecord | null;
  freeCabEvent?: FreeCabEventRecord | null;
  deadKm: number;
  driverAcceptTimeoutMin?: number;
}): Promise<void> {
  const {
    supervisor,
    trip,
    vehicle,
    driver,
    vehicleType,
    freeCabEvent,
    deadKm,
    driverAcceptTimeoutMin = 30,
  } = params;

  if (!vehicle.allocatable || vehicle.status !== 'Active') {
    throw new Error(`Vehicle ${vehicle.regNo} is non-compliant or inactive.`);
  }
  if (!driver.allocatable || driver.status !== 'Active') {
    throw new Error(`Driver ${driver.name} is non-compliant or inactive.`);
  }

  const actorUid = supervisor.uid ?? supervisor.email;
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const deadlineIso = new Date(nowMs + Math.max(5, driverAcceptTimeoutMin) * 60000).toISOString();

  const vendorId = vehicle.parentVendorId ?? vehicle.ownerVendorId;
  const subVendorId = vehicle.parentVendorId ? vehicle.ownerVendorId : null;

  const idleMinutesBeforeStart = freeCabEvent
    ? Math.max(0, Math.round((nowMs - freeCabEvent.freeAtMs) / 60000))
    : null;

  const nextHistory: TripStatusHistoryEntry[] = [
    ...(trip.statusHistory ?? []),
    {
      status: 'Vehicle & Driver Assigned' as TripStatus,
      timestamp: nowIso,
      userId: actorUid,
      userName: supervisor.name || supervisor.email,
      remark: `Allocated from Control Desk (${vehicle.regNo} / ${driver.name} · Dead km ${deadKm.toFixed(
        1
      )})`,
    },
  ].slice(-50);

  await updateDoc(doc(db, 'trips', trip.id), {
    vendorId,
    subVendorId,
    vehicleId: vehicle.id,
    vehicleRegNo: vehicle.regNo,
    driverId: driver.id,
    driverName: driver.name,
    driverPhone: driver.phone,
    status: 'Vehicle & Driver Assigned',
    dispatchStatus: 'PUSHED_TO_DRIVER',
    driverAppStatus: 'ON_DUTY',
    driverAcceptedAt: null,
    driverRejectedAt: null,
    driverRejectedReason: null,
    driverAcceptDeadlineAt: deadlineIso,
    deadKm: Number(deadKm.toFixed(1)),
    idleMinutesBeforeStart,
    supervisorAckAt: freeCabEvent?.acknowledgedAt ?? nowIso,
    supervisorAllocAt: nowIso,
    supervisorAllocatedBy: actorUid,
    freeCabEventId: freeCabEvent?.id ?? null,
    statusHistory: nextHistory,
    ...buildUpdateAuditFields(actorUid),
  });

  await upsertCabStatusSnapshot({
    vehicle,
    vehicleType,
    status: 'ALLOCATED',
    driverId: driver.id,
    driverName: driver.name,
    driverPhone: driver.phone,
    tripId: trip.id,
    tripCode: trip.routeCode ?? trip.id,
    clientId: trip.clientId,
    clientIds: [trip.clientId],
    freeSince: null,
    freeSinceMs: null,
    supervisorDirective: 'NONE',
    supervisorDirectiveNote: null,
    actorUid,
  });

  await closeActiveFreeCabEventsForVehicle({
    vehicleId: vehicle.id,
    actorUid,
    actorName: supervisor.name || supervisor.email,
    resolutionAction: 'ALLOCATED',
    allocatedTripId: trip.id,
    allocatedTripCode: trip.routeCode ?? trip.id,
    deadKm: Number(deadKm.toFixed(1)),
  });

  await writeAuditLog({
    userId: actorUid,
    action: 'CONTROL_DESK_ALLOCATE_FREE_CAB',
    entity: 'trips',
    entityId: trip.id,
    after: {
      vehicleId: vehicle.id,
      vehicleRegNo: vehicle.regNo,
      driverId: driver.id,
      deadKm: Number(deadKm.toFixed(1)),
      freeCabEventId: freeCabEvent?.id ?? null,
    },
  });

  void listActivePortalUsersForOrgs({
    includePlatformAdmins: true,
    clientId: trip.clientId,
    vendorIds: [vendorId, ...(subVendorId ? [subVendorId] : [])],
  }).then((recipients) =>
    emitDomainNotification({
      eventType: 'TRIP_ALLOCATED',
      actorUid,
      recipients: recipients.map((u) => ({ uid: u.uid, name: u.name || u.email })),
      vars: {
        tripCode: trip.routeCode ?? trip.id,
        cabRegNo: vehicle.regNo,
        driverName: driver.name,
        date: trip.date,
        shiftName: trip.shiftTime || trip.shiftId,
      },
      link: '/control-desk',
      fallbackTitle: `Trip ${trip.routeCode ?? trip.id} allocated to ${vehicle.regNo}`,
      fallbackMessage: `Free cab ${vehicle.regNo} (${driver.name}) allocated to ${trip.routeCode ?? trip.id}.`,
      excludeActor: true,
    })
  );
}

export async function applyNoRosterDirective(params: {
  supervisor: UserRecord;
  vehicle: Pick<
    VehicleRecord,
    'id' | 'regNo' | 'vehicleTypeId' | 'seatingCapacity' | 'ownerVendorId' | 'parentVendorId' | 'assignedClientIds'
  >;
  cabStatus?: CabStatusRecord | null;
  freeCabEvent?: FreeCabEventRecord | null;
  directive: Exclude<SupervisorDirective, 'NONE'>;
  note?: string;
}): Promise<void> {
  const { supervisor, vehicle, cabStatus, freeCabEvent, directive, note } = params;
  const actorUid = supervisor.uid ?? supervisor.email;
  const nowIso = new Date().toISOString();
  const resolutionMap: Record<Exclude<SupervisorDirective, 'NONE'>, FreeCabResolutionAction> = {
    STANDBY: 'STANDBY',
    RETURN_TO_BASE: 'RETURN_BASE',
    RELEASE_OFF_DUTY: 'RELEASED',
  };

  await upsertCabStatusSnapshot({
    vehicle,
    status: cabStatus?.status ?? 'FREE',
    driverId: cabStatus?.driverId ?? freeCabEvent?.driverId ?? null,
    driverName: cabStatus?.driverName ?? freeCabEvent?.driverName ?? null,
    driverPhone: cabStatus?.driverPhone ?? freeCabEvent?.driverPhone ?? null,
    supervisorDirective: directive,
    supervisorDirectiveNote: note?.trim() || null,
    supervisorDirectiveAt: nowIso,
    supervisorDirectiveBy: supervisor.name || supervisor.email,
    actorUid,
  });

  await closeActiveFreeCabEventsForVehicle({
    vehicleId: vehicle.id,
    actorUid,
    actorName: supervisor.name || supervisor.email,
    resolutionAction: resolutionMap[directive],
  });

  await writeAuditLog({
    userId: actorUid,
    action: `CAB_DIRECTIVE_${directive}`,
    entity: 'cabStatus',
    entityId: vehicle.id,
    after: { directive, note: note?.trim() || null },
  });
}

export async function handleTripRejectedOrExpiredToFreeCab(params: {
  actorUid: string;
  trip: TripRecord;
  driver: DriverRecord;
  vehicle: VehicleRecord | null;
  vehicleType?: VehicleTypeRecord | null;
  dutyLog: DriverDutyLogRecord | null;
  sites: SiteRecord[];
  zones: ZoneRecord[];
  reason: string;
}): Promise<void> {
  const { actorUid, trip, driver, vehicle, vehicleType, dutyLog, sites, zones, reason } = params;
  const nowIso = new Date().toISOString();
  const nextStatus: TripStatus = trip.subVendorId
    ? 'Sub-vendor Assigned'
    : trip.vendorId
    ? 'Vendor Assigned'
    : 'Planned';

  const nextHistory: TripStatusHistoryEntry[] = [
    ...(trip.statusHistory ?? []),
    {
      status: nextStatus,
      timestamp: nowIso,
      userId: actorUid,
      userName: driver.name,
      remark: `Driver rejected/timed out (${reason}) — returned to queue`,
    },
  ].slice(-50);

  await updateDoc(doc(db, 'trips', trip.id), {
    vehicleId: null,
    vehicleRegNo: null,
    driverId: null,
    driverName: null,
    driverPhone: null,
    status: nextStatus,
    dispatchStatus: trip.vendorId ? 'PENDING_ALLOCATION' : 'PENDING_VENDOR',
    driverAppStatus: 'OFFLINE',
    driverRejectedAt: nowIso,
    driverRejectedReason: reason,
    driverAcceptDeadlineAt: null,
    statusHistory: nextHistory,
    ...buildUpdateAuditFields(actorUid),
  });

  if (vehicle && dutyLog && dutyLog.status !== 'OFF_DUTY') {
    await executeDriverDutyComplete({
      actorUid,
      driver,
      vehicle,
      vehicleType,
      dutyLog,
      activeTrip: null,
      sites,
      zones,
      lat: vehicle.lastPhoneLocation?.lat ?? null,
      lng: vehicle.lastPhoneLocation?.lng ?? null,
      capturedAtIso: nowIso,
      dutyDate: dutyLog.dutyDate,
    });
  }
}

export async function deployQuickExternalTaxiOnTrip(params: {
  supervisor: UserRecord;
  trip: TripRecord;
  supplierName: string;
  cabRegNo: string;
  driverName: string;
  driverPhone: string;
  fixedAmount: number | null;
  notes?: string;
}): Promise<void> {
  const { supervisor, trip, supplierName, cabRegNo, driverName, driverPhone, fixedAmount, notes } =
    params;
  const actorUid = supervisor.uid ?? supervisor.email;
  const nowIso = new Date().toISOString();

  const nextHistory: TripStatusHistoryEntry[] = [
    ...(trip.statusHistory ?? []),
    {
      status: 'Vehicle & Driver Assigned' as TripStatus,
      timestamp: nowIso,
      userId: actorUid,
      userName: supervisor.name || supervisor.email,
      remark: `External taxi deployed: ${supplierName} · ${cabRegNo}`,
    },
  ].slice(-50);

  await updateDoc(doc(db, 'trips', trip.id), {
    status: 'Vehicle & Driver Assigned',
    dispatchStatus: 'ACTIVE',
    driverName: driverName.trim(),
    driverPhone: driverPhone.trim(),
    vehicleRegNo: cabRegNo.trim().toUpperCase(),
    taxiDetails: {
      isExternalTaxi: true,
      supplierName: supplierName.trim(),
      cabRegNo: cabRegNo.trim().toUpperCase(),
      driverName: driverName.trim(),
      driverPhone: driverPhone.trim(),
      fixedAmount: fixedAmount ?? null,
      notes: notes?.trim() || '',
    },
    supervisorAllocAt: nowIso,
    supervisorAllocatedBy: actorUid,
    statusHistory: nextHistory,
    ...buildUpdateAuditFields(actorUid),
  });

  await writeAuditLog({
    userId: actorUid,
    action: 'CONTROL_DESK_DEPLOY_TAXI',
    entity: 'trips',
    entityId: trip.id,
    after: { supplierName, cabRegNo, fixedAmount },
  });
}

export async function simulateDutyCompleteEvent(params: {
  supervisor: UserRecord;
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  vehicleTypes: VehicleTypeRecord[];
  sites: SiteRecord[];
  zones: ZoneRecord[];
  preferredVehicleId?: string;
}): Promise<{ eventId: string; regNo: string }> {
  const { supervisor, vehicles, drivers, vehicleTypes, sites, zones, preferredVehicleId } = params;
  const actorUid = supervisor.uid ?? supervisor.email;

  const targetVeh =
    (preferredVehicleId
      ? vehicles.find((v) => v.id === preferredVehicleId && !v.isDeleted)
      : undefined) ||
    vehicles.find((v) => !v.isDeleted && v.status === 'Active' && v.allocatable) ||
    vehicles.find((v) => !v.isDeleted);

  if (!targetVeh) {
    throw new Error('Add at least one vehicle in Fleet Master to run Duty Complete simulation.');
  }

  const targetDriver =
    drivers.find((d) => d.id === (targetVeh.currentDutyDriverId || targetVeh.defaultDriverId)) ||
    drivers.find((d) => !d.isDeleted && d.ownerVendorId === targetVeh.ownerVendorId) ||
    drivers.find((d) => !d.isDeleted);

  if (!targetDriver) {
    throw new Error('Add at least one driver in Fleet Master to run Duty Complete simulation.');
  }

  const vt = vehicleTypes.find((x) => x.id === targetVeh.vehicleTypeId) ?? null;
  const site = sites.find((s) => !s.isDeleted && Number.isFinite(s.lat) && Number.isFinite(s.lng));
  const defaultCenter = getDefaultLocation().center;
  const lat = targetVeh.lastPhoneLocation?.lat ?? site?.lat ?? defaultCenter.lat;
  const lng = targetVeh.lastPhoneLocation?.lng ?? site?.lng ?? defaultCenter.lng;

  const res = await executeDriverDutyComplete({
    actorUid,
    driver: targetDriver,
    vehicle: targetVeh,
    vehicleType: vt,
    dutyLog: null,
    activeTrip: null,
    sites,
    zones,
    lat,
    lng,
    capturedAtIso: new Date().toISOString(),
    dutyDate: new Date().toISOString().slice(0, 10),
    isSimulated: true,
  });

  return { eventId: res.eventId, regNo: targetVeh.regNo };
}

export interface CabIdleCycleRow {
  eventId: string;
  date: string;
  vehicleId: string;
  regNo: string;
  driverName: string;
  vendorId: string;
  address: string;
  freeAt: string;
  acknowledgedAt: string | null;
  allocatedAt: string | null;
  allocatedTripId: string | null;
  idleMinutes: number;
  deadKm: number;
  ackLatencySec: number | null;
  allocLatencySec: number | null;
  supervisorName: string;
  resolutionAction: string;
}

export interface SupervisorSlaSummary {
  supervisorName: string;
  eventsHandled: number;
  allocationsCount: number;
  avgAckSec: number | null;
  avgAllocSec: number | null;
  escalatedCount: number;
}

export function buildCabIdleAndDeadKmReport(params: {
  events: FreeCabEventRecord[];
  fromDate: string;
  toDate: string;
  vendorFilter?: string;
}): {
  cycles: CabIdleCycleRow[];
  totalIdleMinutes: number;
  totalDeadKm: number;
  avgAckSec: number | null;
  avgAllocSec: number | null;
  byVendor: Array<{
    vendorId: string;
    cycles: number;
    idleMinutes: number;
    deadKm: number;
  }>;
  bySupervisor: SupervisorSlaSummary[];
} {
  const { events, fromDate, toDate, vendorFilter } = params;
  const nowMs = Date.now();

  const filtered = events.filter((e) => {
    if (e.isDeleted) return false;
    const d = (e.dutyDate || e.freeAt || '').slice(0, 10);
    if (fromDate && d < fromDate) return false;
    if (toDate && d > toDate) return false;
    if (vendorFilter && vendorFilter !== 'ALL' && e.vendorId !== vendorFilter) return false;
    return true;
  });

  const cycles: CabIdleCycleRow[] = filtered.map((e) => {
    const idleMinutes =
      e.idleMinutes != null
        ? e.idleMinutes
        : e.active
        ? Math.max(0, Math.round((nowMs - e.freeAtMs) / 60000))
        : 0;
    const ackLatencySec =
      e.acknowledgedMs != null ? Math.max(0, Math.round((e.acknowledgedMs - e.freeAtMs) / 1000)) : null;
    const allocLatencySec =
      e.allocatedAtMs != null ? Math.max(0, Math.round((e.allocatedAtMs - e.freeAtMs) / 1000)) : null;

    return {
      eventId: e.id,
      date: (e.dutyDate || e.freeAt || '').slice(0, 10),
      vehicleId: e.vehicleId,
      regNo: e.regNo,
      driverName: e.driverName,
      vendorId: e.vendorId,
      address: e.address,
      freeAt: e.freeAt,
      acknowledgedAt: e.acknowledgedAt ?? null,
      allocatedAt: e.allocatedAt ?? null,
      allocatedTripId: e.allocatedTripId ?? null,
      idleMinutes,
      deadKm: Number(e.deadKm ?? 0),
      ackLatencySec,
      allocLatencySec,
      supervisorName: e.allocatedByName || e.acknowledgedByName || 'Unassigned',
      resolutionAction: e.resolutionAction || (e.active ? 'WAITING' : 'CLOSED'),
    };
  });

  const totalIdleMinutes = cycles.reduce((sum, c) => sum + c.idleMinutes, 0);
  const totalDeadKm = Number(cycles.reduce((sum, c) => sum + c.deadKm, 0).toFixed(1));
  const ackValues = cycles.map((c) => c.ackLatencySec).filter((v): v is number => v != null);
  const allocValues = cycles.map((c) => c.allocLatencySec).filter((v): v is number => v != null);

  const avgAckSec =
    ackValues.length > 0
      ? Math.round(ackValues.reduce((a, b) => a + b, 0) / ackValues.length)
      : null;
  const avgAllocSec =
    allocValues.length > 0
      ? Math.round(allocValues.reduce((a, b) => a + b, 0) / allocValues.length)
      : null;

  const vendorMap = new Map<string, { vendorId: string; cycles: number; idleMinutes: number; deadKm: number }>();
  for (const c of cycles) {
    const prev = vendorMap.get(c.vendorId) ?? {
      vendorId: c.vendorId,
      cycles: 0,
      idleMinutes: 0,
      deadKm: 0,
    };
    prev.cycles += 1;
    prev.idleMinutes += c.idleMinutes;
    prev.deadKm = Number((prev.deadKm + c.deadKm).toFixed(1));
    vendorMap.set(c.vendorId, prev);
  }

  const supMap = new Map<
    string,
    {
      supervisorName: string;
      eventsHandled: number;
      allocationsCount: number;
      ackSum: number;
      ackCnt: number;
      allocSum: number;
      allocCnt: number;
      escalatedCount: number;
    }
  >();

  for (const e of filtered) {
    const name = e.allocatedByName || e.acknowledgedByName;
    if (!name) continue;
    const prev = supMap.get(name) ?? {
      supervisorName: name,
      eventsHandled: 0,
      allocationsCount: 0,
      ackSum: 0,
      ackCnt: 0,
      allocSum: 0,
      allocCnt: 0,
      escalatedCount: 0,
    };
    prev.eventsHandled += 1;
    if (e.allocatedTripId) prev.allocationsCount += 1;
    if ((e.escalationLevel ?? 0) > 0) prev.escalatedCount += 1;
    if (e.acknowledgedMs != null) {
      prev.ackSum += Math.max(0, Math.round((e.acknowledgedMs - e.freeAtMs) / 1000));
      prev.ackCnt += 1;
    }
    if (e.allocatedAtMs != null) {
      prev.allocSum += Math.max(0, Math.round((e.allocatedAtMs - e.freeAtMs) / 1000));
      prev.allocCnt += 1;
    }
    supMap.set(name, prev);
  }

  const bySupervisor: SupervisorSlaSummary[] = Array.from(supMap.values()).map((s) => ({
    supervisorName: s.supervisorName,
    eventsHandled: s.eventsHandled,
    allocationsCount: s.allocationsCount,
    avgAckSec: s.ackCnt > 0 ? Math.round(s.ackSum / s.ackCnt) : null,
    avgAllocSec: s.allocCnt > 0 ? Math.round(s.allocSum / s.allocCnt) : null,
    escalatedCount: s.escalatedCount,
  }));

  return {
    cycles,
    totalIdleMinutes,
    totalDeadKm,
    avgAckSec,
    avgAllocSec,
    byVendor: Array.from(vendorMap.values()),
    bySupervisor,
  };
}
