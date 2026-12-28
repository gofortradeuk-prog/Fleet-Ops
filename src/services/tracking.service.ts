import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { buildCreateAuditFields, buildUpdateAuditFields, writeAuditLog } from '../lib/auditFields';
import { getDefaultLocation } from '../lib/locationDefaults';
import { haversineKm } from '../lib/rosterEngine';
import type { UserRecord } from '../types/auth';
import type { SiteRecord } from '../types/masters';
import type {
  LiveCabMarkerStatus,
  LiveLocationRecord,
  RosterConfigRecord,
  RosterStop,
  TrackPointChunkRecord,
  TrackPointSample,
  TrackingLinkRecord,
  TripGeofenceSuggestion,
  TripRecord,
} from '../types/roster';

const OFFLINE_TRACK_QUEUE_KEY = 'fleetops_offline_track_queue_v1';
const TRACK_SEQ_STATE_KEY = 'fleetops_track_seq_state_v1';
const ALERT_COOLDOWN_KEY = 'fleetops_alert_cooldown_v1';

interface TrackChunkState {
  seq: number;
  points: TrackPointSample[];
  lastStoredAtMs: number;
  lastStoredLat: number;
  lastStoredLng: number;
}

const stationaryTracker = new Map<
  string,
  { anchorLat: number; anchorLng: number; sinceMs: number }
>();

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  return Math.round(haversineKm(lat1, lng1, lat2, lng2) * 1000);
}

export function buildPlannedWaypoints(
  trip: TripRecord,
  site?: SiteRecord | null
): Array<{
  lat: number;
  lng: number;
  label: string;
  stopSequence?: number;
  geofenceRadiusM?: number;
}> {
  const stopPoints = trip.stops
    .filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number')
    .map((s) => ({
      lat: Number(s.lat),
      lng: Number(s.lng),
      label: `#${s.sequence} ${s.employeeName}`,
      stopSequence: s.sequence,
      geofenceRadiusM: s.geofenceRadiusM,
    }));

  const hasSiteCoords =
    site && typeof site.lat === 'number' && typeof site.lng === 'number';
  const sitePoint = hasSiteCoords
    ? {
        lat: Number(site!.lat),
        lng: Number(site!.lng),
        label: site!.name || 'Office Site',
        geofenceRadiusM: site!.rules?.geofenceRadiusMeters,
      }
    : null;

  if (!sitePoint) return stopPoints;
  return trip.direction === 'PICKUP'
    ? [...stopPoints, sitePoint]
    : [sitePoint, ...stopPoints];
}

export function distanceToPlannedRouteMeters(
  lat: number,
  lng: number,
  waypoints: Array<{ lat: number; lng: number }>
): number {
  if (waypoints.length === 0) return 0;
  if (waypoints.length === 1) {
    return haversineMeters(lat, lng, waypoints[0].lat, waypoints[0].lng);
  }
  const cosLat = Math.cos((lat * Math.PI) / 180) || 1;
  let minM = Number.POSITIVE_INFINITY;

  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    const ax = a.lng * cosLat;
    const ay = a.lat;
    const bx = b.lng * cosLat;
    const by = b.lat;
    const px = lng * cosLat;
    const py = lat;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 0) {
      t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    }
    const projLat = a.lat + t * (b.lat - a.lat);
    const projLng = a.lng + t * (b.lng - a.lng);
    const d = haversineMeters(lat, lng, projLat, projLng);
    if (d < minM) minM = d;
  }

  return Number.isFinite(minM) ? minM : 0;
}

function makeTrackId(prefix: string, seed = 'trk'): string {
  const clean = seed
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 24);
  return `${prefix}_${clean}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

function canEmitAlertWithCooldown(key: string, cooldownMs = 10 * 60_000): boolean {
  try {
    const raw = localStorage.getItem(ALERT_COOLDOWN_KEY);
    const map: Record<string, number> = raw ? JSON.parse(raw) : {};
    const now = Date.now();
    if (map[key] && now - map[key] < cooldownMs) {
      return false;
    }
    map[key] = now;
    // prune stale keys older than 2 hours
    for (const k of Object.keys(map)) {
      if (now - map[k] > 2 * 3600_000) delete map[k];
    }
    localStorage.setItem(ALERT_COOLDOWN_KEY, JSON.stringify(map));
    return true;
  } catch {
    return true;
  }
}

async function emitTrackingAlert(params: {
  actorUid: string;
  trip: TripRecord;
  category: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  message: string;
  dedupeKey: string;
  cooldownMs?: number;
}): Promise<boolean> {
  const { actorUid, trip, category, severity, message, dedupeKey, cooldownMs } = params;
  if (!canEmitAlertWithCooldown(dedupeKey, cooldownMs)) {
    return false;
  }
  const id = makeTrackId('alrt', `${category}_${trip.id}`);
  try {
    await setDoc(doc(db, 'alerts', id), {
      id,
      clientId: trip.clientId,
      vendorId: trip.vendorId ?? null,
      subVendorId: trip.subVendorId ?? null,
      tripId: trip.id,
      rosterId: trip.rosterId ?? null,
      category,
      severity,
      message: message.slice(0, 390),
      status: 'Open',
      resolvedBy: null,
      resolvedAt: null,
      ...buildCreateAuditFields(actorUid),
    });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// DRIVER CONSENT PERSISTENCE
// ---------------------------------------------------------------------------
export async function saveDriverTrackingConsent(params: {
  actorUid: string;
  driverId: string;
}): Promise<string> {
  const nowIso = new Date().toISOString();
  await updateDoc(doc(db, 'drivers', params.driverId), {
    trackingConsentAt: nowIso,
    ...buildUpdateAuditFields(params.actorUid),
  });
  return nowIso;
}

// ---------------------------------------------------------------------------
// NEXT STOP & ETA HELPERS
// ---------------------------------------------------------------------------
export function computeNextStopAndEta(params: {
  trip: TripRecord;
  site?: SiteRecord | null;
  lat: number;
  lng: number;
  avgSpeedKmph?: number;
}): {
  nextStop: RosterStop | null;
  nextStopLabel: string;
  nextStopArea: string;
  etaMin: number | null;
  delayMin: number;
} {
  const { trip, site, lat, lng, avgSpeedKmph = 24 } = params;
  const pendingStops = trip.stops.filter(
    (s) => !s.boardingStatus || s.boardingStatus === 'Pending'
  );
  const nextStop = pendingStops[0] ?? null;

  let targetLat: number | null = null;
  let targetLng: number | null = null;
  let nextStopLabel = 'Route Destination';
  let nextStopArea = site?.name || 'Office Site';

  if (nextStop) {
    targetLat = typeof nextStop.lat === 'number' ? nextStop.lat : null;
    targetLng = typeof nextStop.lng === 'number' ? nextStop.lng : null;
    nextStopLabel = `Stop #${nextStop.sequence}: ${nextStop.employeeName}`;
    nextStopArea = nextStop.zoneName || `Stop #${nextStop.sequence}`;
  } else if (site && typeof site.lat === 'number' && typeof site.lng === 'number') {
    targetLat = site.lat;
    targetLng = site.lng;
    nextStopLabel = site.name || 'Office Site';
    nextStopArea = site.name || 'Office Site';
  }

  let etaMin: number | null = null;
  let delayMin = 0;

  if (targetLat !== null && targetLng !== null) {
    const distKm = haversineKm(lat, lng, targetLat, targetLng);
    const speed = Math.max(12, avgSpeedKmph);
    etaMin = Math.max(1, Math.round((distKm / speed) * 60));

    const targetPlannedTime = nextStop?.plannedTime || trip.shiftTime || '';
    if (targetPlannedTime && /^\d{2}:\d{2}$/.test(targetPlannedTime)) {
      const [hh, mm] = targetPlannedTime.split(':').map(Number);
      const plannedDate = new Date();
      plannedDate.setHours(hh, mm, 0, 0);
      const expectedArrivalMs = Date.now() + etaMin * 60_000;
      delayMin = Math.max(0, Math.round((expectedArrivalMs - plannedDate.getTime()) / 60_000));
    }
  }

  return { nextStop, nextStopLabel, nextStopArea, etaMin, delayMin };
}

export function deriveCabMarkerStatus(params: {
  trip: TripRecord;
  updatedAtEpochMs: number;
  delayMin: number;
  noSignalAlertMin?: number;
  etaBufferAlertMin?: number;
}): LiveCabMarkerStatus {
  const {
    trip,
    updatedAtEpochMs,
    delayMin,
    noSignalAlertMin = 5,
    etaBufferAlertMin = 10,
  } = params;

  const hasSos = (trip.driverEvents ?? []).some((e) => e.type === 'SOS');
  if (hasSos) return 'SOS';

  if (Date.now() - updatedAtEpochMs > noSignalAlertMin * 60_000) {
    return 'No signal';
  }
  if (trip.status !== 'In Progress') {
    return 'Not started';
  }
  if (delayMin > etaBufferAlertMin) {
    return 'Delayed';
  }
  return 'On time';
}

// ---------------------------------------------------------------------------
// LIVE LOCATION & CHUNKED TRACK POINT WRITERS (+ OFFLINE BUFFER)
// ---------------------------------------------------------------------------
function loadSeqStateMap(): Record<string, TrackChunkState> {
  try {
    const raw = localStorage.getItem(TRACK_SEQ_STATE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveSeqStateMap(map: Record<string, TrackChunkState>): void {
  try {
    localStorage.setItem(TRACK_SEQ_STATE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function queueTrackChunkOffline(chunk: Omit<TrackPointChunkRecord, 'isActive' | 'isDeleted' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'> & { actorUid: string }): void {
  try {
    const raw = localStorage.getItem(OFFLINE_TRACK_QUEUE_KEY);
    const list: Array<typeof chunk> = raw ? JSON.parse(raw) : [];
    const idx = list.findIndex((item) => item.id === chunk.id);
    if (idx >= 0) {
      list[idx] = chunk;
    } else {
      list.push(chunk);
    }
    localStorage.setItem(OFFLINE_TRACK_QUEUE_KEY, JSON.stringify(list.slice(-60)));
  } catch {
    // Ignore
  }
}

export async function flushOfflineTrackPoints(): Promise<number> {
  let queue: Array<
    Omit<
      TrackPointChunkRecord,
      'isActive' | 'isDeleted' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
    > & { actorUid: string }
  > = [];
  try {
    const raw = localStorage.getItem(OFFLINE_TRACK_QUEUE_KEY);
    queue = raw ? JSON.parse(raw) : [];
  } catch {
    queue = [];
  }
  if (queue.length === 0) return 0;

  queue.sort((a, b) => a.seq - b.seq);
  const remaining: typeof queue = [];
  let flushed = 0;

  const tripStatusCache = new Map<string, string>();
  for (const item of queue) {
    try {
      let tripStatus = tripStatusCache.get(item.tripId);
      if (tripStatus === undefined) {
        const tripSnap = await getDoc(doc(db, 'trips', item.tripId));
        tripStatus = tripSnap.exists() ? String(tripSnap.data()?.status ?? '') : '';
        tripStatusCache.set(item.tripId, tripStatus);
      }
      if (tripStatus !== 'Dispatched' && tripStatus !== 'In Progress') {
        // Trip is already completed/cancelled; discard stale queued chunk so queue drains cleanly.
        continue;
      }

      const ref = doc(db, 'trackPoints', item.id);
      const existing = await getDoc(ref);
      const { actorUid, ...chunkData } = item;
      if (existing.exists()) {
        await updateDoc(ref, {
          ...chunkData,
          ...buildUpdateAuditFields(actorUid),
        });
      } else {
        await setDoc(ref, {
          ...chunkData,
          ...buildCreateAuditFields(actorUid),
        });
      }
      flushed += 1;
    } catch {
      remaining.push(item);
    }
  }

  try {
    localStorage.setItem(OFFLINE_TRACK_QUEUE_KEY, JSON.stringify(remaining));
  } catch {
    // Ignore
  }
  return flushed;
}

export async function publishDriverLivePositionAndTrack(params: {
  actorUid: string;
  trip: TripRecord;
  site?: SiteRecord | null;
  config?: RosterConfigRecord | null;
  lat: number;
  lng: number;
  speedKmph: number;
  heading: number;
  accuracyM: number;
  batteryPct?: number | null;
  forceTrackPoint?: boolean;
}): Promise<{
  liveRecord: LiveLocationRecord | null;
  geofenceSuggestion: TripGeofenceSuggestion | null;
  alertsTriggered: string[];
}> {
  const {
    actorUid,
    trip,
    site,
    config,
    lat,
    lng,
    speedKmph,
    heading,
    accuracyM,
    batteryPct,
    forceTrackPoint,
  } = params;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const retentionDays = config?.trackRetentionDays ?? 90;
  const alertsTriggered: string[] = [];

  const { nextStopLabel, nextStopArea, etaMin, delayMin } = computeNextStopAndEta({
    trip,
    site,
    lat,
    lng,
    avgSpeedKmph: config?.avgCitySpeedKmph ?? 24,
  });

  const status = deriveCabMarkerStatus({
    trip,
    updatedAtEpochMs: nowMs,
    delayMin,
    noSignalAlertMin: config?.noSignalAlertMin ?? 5,
    etaBufferAlertMin: config?.etaBufferAlertMin ?? 10,
  });

  const vehicleId = trip.vehicleId || '';
  const activeTrip =
    trip.status !== 'Completed' &&
    trip.status !== 'Cancelled' &&
    trip.status !== 'No-show';

  let liveRecord: LiveLocationRecord | null = null;

  if (vehicleId && trip.driverId) {
    const livePayload = {
      id: vehicleId,
      vehicleId,
      vehicleRegNo: trip.vehicleRegNo || vehicleId,
      tripId: trip.id,
      routeCode: trip.routeCode || trip.routeId,
      driverId: trip.driverId,
      driverName: trip.driverName || 'Driver',
      clientId: trip.clientId,
      siteId: trip.siteId,
      shiftId: trip.shiftId,
      ownerVendorId: trip.vendorId || 'platform',
      parentVendorId: trip.subVendorId ? trip.vendorId : null,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      speedKmph: Math.max(0, Math.min(300, Math.round(speedKmph))),
      heading: Math.max(0, Math.min(360, Math.round(heading))),
      accuracyM: Math.max(0, Math.min(10000, Math.round(accuracyM))),
      batteryPct:
        typeof batteryPct === 'number'
          ? Math.max(0, Math.min(100, Math.round(batteryPct)))
          : null,
      timestamp: nowIso,
      updatedAtEpochMs: nowMs,
      status,
      activeTrip,
      nextStopLabel,
      etaMin,
      delayMin,
      updatedBy: actorUid,
    };

    try {
      await setDoc(doc(db, 'liveLocations', vehicleId), {
        ...livePayload,
        updatedAt: buildUpdateAuditFields(actorUid).updatedAt,
      });
      liveRecord = {
        ...livePayload,
        updatedAt: nowIso,
      };
    } catch {
      // Offline or transient failure: continue safely to track buffering
    }

    // Also update shared public tracking link if active (zero PII)
    if (trip.activeShareToken) {
      try {
        await updateDoc(doc(db, 'trackingLinks', trip.activeShareToken), {
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          speedKmph: Math.max(0, Math.round(speedKmph)),
          heading: Math.max(0, Math.round(heading)),
          status,
          nextStopArea,
          etaMin,
          ...buildUpdateAuditFields(actorUid),
        });
      } catch {
        // Ignore if link expired/inactive
      }
    }
  }

  // Batch points into trackPoints (~every 30s or 100m, 20 points per chunk)
  if (vehicleId && trip.driverId && trip.status === 'In Progress') {
    const seqMap = loadSeqStateMap();
    const state: TrackChunkState = seqMap[trip.id] ?? {
      seq: 1,
      points: [],
      lastStoredAtMs: 0,
      lastStoredLat: lat,
      lastStoredLng: lng,
    };

    const elapsedSec = (nowMs - state.lastStoredAtMs) / 1000;
    const movedM =
      state.lastStoredAtMs === 0
        ? 999
        : haversineMeters(state.lastStoredLat, state.lastStoredLng, lat, lng);

    if (forceTrackPoint || elapsedSec >= 30 || movedM >= 100) {
      const sample: TrackPointSample = {
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        speedKmph: Math.max(0, Math.min(300, Math.round(speedKmph))),
        heading: Math.max(0, Math.min(360, Math.round(heading))),
        accuracyM: Math.max(0, Math.min(10000, Math.round(accuracyM))),
        batteryPct:
          typeof batteryPct === 'number'
            ? Math.max(0, Math.min(100, Math.round(batteryPct)))
            : null,
        timestamp: nowIso,
        epochMs: nowMs,
      };

      if (state.points.length >= 20) {
        state.seq += 1;
        state.points = [sample];
      } else {
        state.points = [...state.points, sample];
      }
      state.lastStoredAtMs = nowMs;
      state.lastStoredLat = lat;
      state.lastStoredLng = lng;
      seqMap[trip.id] = state;
      saveSeqStateMap(seqMap);

      const chunkId = `${trip.id}_c${state.seq}`;
      const chunkPayload = {
        id: chunkId,
        tripId: trip.id,
        vehicleId,
        driverId: trip.driverId,
        clientId: trip.clientId,
        ownerVendorId: trip.vendorId || 'platform',
        parentVendorId: trip.subVendorId ? trip.vendorId : null,
        seq: state.seq,
        startTime: state.points[0].timestamp,
        endTime: state.points[state.points.length - 1].timestamp,
        pointCount: state.points.length,
        expiresAtMs: nowMs + retentionDays * 86400_000,
        points: state.points,
      };

      try {
        const chunkRef = doc(db, 'trackPoints', chunkId);
        const existingChunk = await getDoc(chunkRef);
        if (existingChunk.exists()) {
          await updateDoc(chunkRef, {
            ...chunkPayload,
            ...buildUpdateAuditFields(actorUid),
          });
        } else {
          await setDoc(chunkRef, {
            ...chunkPayload,
            ...buildCreateAuditFields(actorUid),
          });
        }
      } catch {
        queueTrackChunkOffline({ ...chunkPayload, actorUid });
      }
    }
  }

  // Geofence check
  const geofenceSuggestion = detectTripGeofenceEntry({
    trip,
    site,
    lat,
    lng,
    config,
  });

  // Evaluate operational GPS alerts if trip In Progress
  if (trip.status === 'In Progress') {
    const overspeedLimit = config?.overspeedLimitKmph ?? 80;
    if (speedKmph > overspeedLimit) {
      const ok = await emitTrackingAlert({
        actorUid,
        trip,
        category: 'OVERSPEED',
        severity: 'HIGH',
        message: `Cab ${trip.vehicleRegNo || ''} overspeeding at ${Math.round(
          speedKmph
        )} km/h (limit ${overspeedLimit} km/h) on ${trip.routeCode || trip.routeId}.`,
        dedupeKey: `OVERSPEED_${trip.id}`,
      });
      if (ok) alertsTriggered.push('OVERSPEED');
    }

    const waypoints = buildPlannedWaypoints(trip, site);
    const maxDeviationM = config?.routeDeviationMaxM ?? 1000;
    if (waypoints.length > 0) {
      const deviationM = distanceToPlannedRouteMeters(lat, lng, waypoints);
      if (deviationM > maxDeviationM) {
        const ok = await emitTrackingAlert({
          actorUid,
          trip,
          category: 'ROUTE_DEVIATION',
          severity: 'HIGH',
          message: `Cab ${trip.vehicleRegNo || ''} deviated ${deviationM}m from planned route (limit ${maxDeviationM}m) on ${trip.routeCode || trip.routeId}.`,
          dedupeKey: `ROUTE_DEV_${trip.id}`,
        });
        if (ok) alertsTriggered.push('ROUTE_DEVIATION');
      }
    }

    const longStopMin = config?.longStopAlertMin ?? 10;
    const prevAnchor = stationaryTracker.get(trip.id);
    if (!prevAnchor) {
      stationaryTracker.set(trip.id, { anchorLat: lat, anchorLng: lng, sinceMs: nowMs });
    } else {
      const driftM = haversineMeters(prevAnchor.anchorLat, prevAnchor.anchorLng, lat, lng);
      if (driftM > 35 || speedKmph > 5) {
        stationaryTracker.set(trip.id, { anchorLat: lat, anchorLng: lng, sinceMs: nowMs });
      } else if (nowMs - prevAnchor.sinceMs >= longStopMin * 60_000) {
        const ok = await emitTrackingAlert({
          actorUid,
          trip,
          category: 'LONG_UNPLANNED_STOP',
          severity: 'MEDIUM',
          message: `Cab ${trip.vehicleRegNo || ''} stationary for over ${longStopMin} min on ${trip.routeCode || trip.routeId}.`,
          dedupeKey: `LONG_STOP_${trip.id}`,
        });
        if (ok) alertsTriggered.push('LONG_UNPLANNED_STOP');
      }
    }

    const etaBuffer = config?.etaBufferAlertMin ?? 10;
    if (delayMin > etaBuffer) {
      const ok = await emitTrackingAlert({
        actorUid,
        trip,
        category: 'CAB_RUNNING_LATE',
        severity: 'MEDIUM',
        message: `Cab ${trip.vehicleRegNo || ''} running ~${delayMin} min late to ${nextStopLabel}.`,
        dedupeKey: `LATE_ETA_${trip.id}`,
      });
      if (ok) alertsTriggered.push('CAB_RUNNING_LATE');
    }
  }

  return { liveRecord, geofenceSuggestion, alertsTriggered };
}

export async function clearLiveLocationActiveTrip(params: {
  actorUid: string;
  trip: TripRecord;
}): Promise<void> {
  const { actorUid, trip } = params;
  if (!trip.vehicleId) return;
  try {
    const ref = doc(db, 'liveLocations', trip.vehicleId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        activeTrip: false,
        updatedBy: actorUid,
        updatedAt: buildUpdateAuditFields(actorUid).updatedAt,
      });
    }
  } catch {
    // Non-blocking
  }
  stationaryTracker.delete(trip.id);
}

// ---------------------------------------------------------------------------
// GEOFENCING DETECTION & CONFIRMATION
// ---------------------------------------------------------------------------
export function detectTripGeofenceEntry(params: {
  trip: TripRecord;
  site?: SiteRecord | null;
  lat: number;
  lng: number;
  config?: RosterConfigRecord | null;
}): TripGeofenceSuggestion | null {
  const { trip, site, lat, lng, config } = params;
  if (trip.status !== 'In Progress') return null;

  const defaultRadiusM = config?.geofenceRadiusM ?? 100;
  const existing = trip.geofenceSuggestions ?? [];

  // Check next pending employee stop
  const nextPending = trip.stops.find(
    (s) => (!s.boardingStatus || s.boardingStatus === 'Pending') && !s.waitingStartedAt
  );
  if (
    nextPending &&
    typeof nextPending.lat === 'number' &&
    typeof nextPending.lng === 'number'
  ) {
    const alreadyPrompted = existing.some(
      (g) => g.kind === 'ARRIVED_STOP' && g.stopSequence === nextPending.sequence
    );
    if (!alreadyPrompted) {
      const stopRadius = nextPending.geofenceRadiusM ?? defaultRadiusM;
      const distM = haversineMeters(lat, lng, nextPending.lat, nextPending.lng);
      if (distM <= stopRadius) {
        return {
          id: makeTrackId('geo', `s${nextPending.sequence}`),
          kind: 'ARRIVED_STOP',
          stopSequence: nextPending.sequence,
          employeeName: nextPending.employeeName,
          label: `Entered geofence (${distM}m) for Stop #${nextPending.sequence} — ${nextPending.employeeName}`,
          detectedAt: new Date().toISOString(),
          lat,
          lng,
          distanceM: distM,
          confirmed: false,
          dismissed: false,
        };
      }
    }
  }

  // Check site/office geofence if all stops processed or PICKUP heading to office
  const allStopsHandled = trip.stops.every(
    (s) => s.boardingStatus && s.boardingStatus !== 'Pending'
  );
  const reachedDropAlready = (trip.driverEvents ?? []).some(
    (e) => e.type === 'REACHED_DROP'
  );
  if (
    allStopsHandled &&
    !reachedDropAlready &&
    site &&
    typeof site.lat === 'number' &&
    typeof site.lng === 'number'
  ) {
    const alreadyPrompted = existing.some((g) => g.kind === 'REACHED_OFFICE');
    if (!alreadyPrompted) {
      const siteRadius = site.rules?.geofenceRadiusMeters ?? defaultRadiusM;
      const distM = haversineMeters(lat, lng, site.lat, site.lng);
      if (distM <= siteRadius) {
        return {
          id: makeTrackId('geo', 'office'),
          kind: 'REACHED_OFFICE',
          stopSequence: null,
          employeeName: null,
          label: `Entered ${site.name} geofence (${distM}m) — Confirm Reached Office`,
          detectedAt: new Date().toISOString(),
          lat,
          lng,
          distanceM: distM,
          confirmed: false,
          dismissed: false,
        };
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// DASHBOARD STALE / NOT-STARTED SCANNER
// ---------------------------------------------------------------------------
export async function scanActiveTripsForStaleAndLateAlerts(params: {
  actorUid: string;
  trips: TripRecord[];
  liveByVehicle: Record<string, LiveLocationRecord>;
  configsByClient: Record<string, RosterConfigRecord>;
}): Promise<number> {
  const { actorUid, trips, liveByVehicle, configsByClient } = params;
  const todayIso = new Date().toISOString().slice(0, 10);
  const now = new Date();
  let created = 0;

  for (const trip of trips) {
    if (trip.date !== todayIso) continue;
    if (trip.status === 'Completed' || trip.status === 'Cancelled' || trip.status === 'No-show') {
      continue;
    }
    const cfg = configsByClient[trip.clientId];
    const lateStartMin = cfg?.lateStartAlertMin ?? 15;
    const noSignalMin = cfg?.noSignalAlertMin ?? 5;

    // 1. Not started X min after planned start
    if (
      trip.status !== 'In Progress' &&
      trip.shiftTime &&
      /^\d{2}:\d{2}$/.test(trip.shiftTime)
    ) {
      const [hh, mm] = trip.shiftTime.split(':').map(Number);
      const planned = new Date();
      planned.setHours(hh, mm, 0, 0);
      const overdueMin = Math.round((now.getTime() - planned.getTime()) / 60_000);
      if (overdueMin >= lateStartMin) {
        const ok = await emitTrackingAlert({
          actorUid,
          trip,
          category: 'TRIP_NOT_STARTED',
          severity: 'HIGH',
          message: `Trip ${trip.routeCode || trip.routeId} (${trip.vehicleRegNo || 'Unassigned'}) has not started ${overdueMin} min past shift start (${trip.shiftTime}).`,
          dedupeKey: `NOT_STARTED_${trip.id}`,
          cooldownMs: 30 * 60_000,
        });
        if (ok) created += 1;
      }
    }

    // 2. No GPS signal > X min on In Progress trips
    if (trip.status === 'In Progress' && trip.vehicleId) {
      const live = liveByVehicle[trip.vehicleId];
      const lastEpoch = live?.updatedAtEpochMs
        ? live.updatedAtEpochMs
        : trip.liveLocation?.updatedAt
        ? new Date(trip.liveLocation.updatedAt).getTime()
        : trip.startedAt
        ? new Date(trip.startedAt).getTime()
        : now.getTime();
      const silentMin = Math.round((now.getTime() - lastEpoch) / 60_000);
      if (silentMin >= noSignalMin) {
        const ok = await emitTrackingAlert({
          actorUid,
          trip,
          category: 'NO_GPS_SIGNAL',
          severity: 'HIGH',
          message: `No GPS signal from cab ${trip.vehicleRegNo || trip.vehicleId} for ${silentMin} min on ${trip.routeCode || trip.routeId}.`,
          dedupeKey: `NO_SIGNAL_${trip.id}`,
          cooldownMs: 15 * 60_000,
        });
        if (ok) created += 1;
      }
    }
  }

  return created;
}

// ---------------------------------------------------------------------------
// GPS DISTANCE CALCULATION (FILTERING + SMOOTHING + VARIANCE AUDIT)
// ---------------------------------------------------------------------------
export function computeGpsKmFromTrackPoints(rawPoints: TrackPointSample[]): {
  gpsKm: number | null;
  cleanedPoints: TrackPointSample[];
  discardedLowAccuracy: number;
  discardedJumps: number;
} {
  if (!rawPoints || rawPoints.length === 0) {
    return {
      gpsKm: null,
      cleanedPoints: [],
      discardedLowAccuracy: 0,
      discardedJumps: 0,
    };
  }

  const sorted = [...rawPoints].sort((a, b) => a.epochMs - b.epochMs);
  let discardedLowAccuracy = 0;
  let discardedJumps = 0;

  const accuracyFiltered: TrackPointSample[] = [];
  for (const pt of sorted) {
    if (typeof pt.accuracyM === 'number' && pt.accuracyM > 50) {
      discardedLowAccuracy += 1;
      continue;
    }
    accuracyFiltered.push(pt);
  }

  const jumpFiltered: TrackPointSample[] = [];
  for (const pt of accuracyFiltered) {
    if (jumpFiltered.length === 0) {
      jumpFiltered.push(pt);
      continue;
    }
    const prev = jumpFiltered[jumpFiltered.length - 1];
    const dtHours = Math.max(1 / 3600, (pt.epochMs - prev.epochMs) / 3600_000);
    const distKm = haversineKm(prev.lat, prev.lng, pt.lat, pt.lng);
    const impliedSpeed = distKm / dtHours;
    if (distKm > 0.2 && impliedSpeed > 180) {
      discardedJumps += 1;
      continue;
    }
    jumpFiltered.push(pt);
  }

  if (jumpFiltered.length < 2) {
    return {
      gpsKm: null,
      cleanedPoints: jumpFiltered,
      discardedLowAccuracy,
      discardedJumps,
    };
  }

  // Smooth coordinates with 3-point weighted moving average
  const smoothed = jumpFiltered.map((pt, idx) => {
    if (idx === 0 || idx === jumpFiltered.length - 1) return pt;
    const prev = jumpFiltered[idx - 1];
    const next = jumpFiltered[idx + 1];
    return {
      ...pt,
      lat: Number((0.25 * prev.lat + 0.5 * pt.lat + 0.25 * next.lat).toFixed(6)),
      lng: Number((0.25 * prev.lng + 0.5 * pt.lng + 0.25 * next.lng).toFixed(6)),
    };
  });

  let totalKm = 0;
  for (let i = 1; i < smoothed.length; i++) {
    totalKm += haversineKm(
      smoothed[i - 1].lat,
      smoothed[i - 1].lng,
      smoothed[i].lat,
      smoothed[i].lng
    );
  }

  return {
    gpsKm: Number(totalKm.toFixed(1)),
    cleanedPoints: smoothed,
    discardedLowAccuracy,
    discardedJumps,
  };
}

export async function loadTripTrackPoints(tripId: string): Promise<TrackPointSample[]> {
  const snap = await getDocs(
    query(collection(db, 'trackPoints'), where('tripId', '==', tripId))
  );
  const chunks = snap.docs
    .map((d) => d.data() as TrackPointChunkRecord)
    .filter((c) => !c.isDeleted)
    .sort((a, b) => a.seq - b.seq);

  const all: TrackPointSample[] = [];
  for (const chunk of chunks) {
    if (Array.isArray(chunk.points)) {
      all.push(...chunk.points);
    }
  }
  return all.sort((a, b) => a.epochMs - b.epochMs);
}

export function evaluateTripKmVariance(params: {
  gpsKm: number | null;
  plannedKm?: number | null;
  odometerKm?: number | null;
  thresholdPct?: number;
}): {
  gpsStatus: 'AVAILABLE' | 'GPS_NOT_AVAILABLE';
  kmVariancePct: number | null;
  kmVarianceFlagged: boolean;
  gpsApprovalRequired: boolean;
} {
  const { gpsKm, plannedKm, odometerKm, thresholdPct = 10 } = params;
  if (gpsKm === null || !Number.isFinite(gpsKm)) {
    return {
      gpsStatus: 'GPS_NOT_AVAILABLE',
      kmVariancePct: null,
      kmVarianceFlagged: true,
      gpsApprovalRequired: true,
    };
  }

  const references = [plannedKm, odometerKm].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  );

  let maxVariancePct = 0;
  for (const refKm of references) {
    const pct = Math.abs(gpsKm - refKm) / refKm * 100;
    if (pct > maxVariancePct) maxVariancePct = pct;
  }

  const roundedVar = Number(maxVariancePct.toFixed(1));
  return {
    gpsStatus: 'AVAILABLE',
    kmVariancePct: roundedVar,
    kmVarianceFlagged: roundedVar > thresholdPct,
    gpsApprovalRequired: false,
  };
}

export async function finalizeTripGpsMetrics(params: {
  actorUid: string;
  trip: TripRecord;
  config?: RosterConfigRecord | null;
  odometerKm?: number | null;
}): Promise<{
  gpsKm: number | null;
  gpsStatus: 'AVAILABLE' | 'GPS_NOT_AVAILABLE';
  kmVariancePct: number | null;
  kmVarianceFlagged: boolean;
  gpsApprovalRequired: boolean;
}> {
  const { actorUid, trip, config, odometerKm } = params;
  const rawPoints = await loadTripTrackPoints(trip.id).catch(() => []);
  const { gpsKm } = computeGpsKmFromTrackPoints(rawPoints);

  const computedOdo =
    typeof odometerKm === 'number'
      ? odometerKm
      : typeof trip.startOdometer === 'number' &&
        typeof trip.endOdometer === 'number' &&
        trip.endOdometer >= trip.startOdometer
      ? Number((trip.endOdometer - trip.startOdometer).toFixed(1))
      : null;

  const audit = evaluateTripKmVariance({
    gpsKm,
    plannedKm: trip.totalKm ?? null,
    odometerKm: computedOdo,
    thresholdPct: config?.kmVarianceThresholdPct ?? 10,
  });

  if (!trip.rateLocked) {
    await updateDoc(doc(db, 'trips', trip.id), {
      gpsKm,
      gpsStatus: audit.gpsStatus,
      kmVariancePct: audit.kmVariancePct,
      kmVarianceFlagged: audit.kmVarianceFlagged,
      gpsApprovalRequired: audit.gpsApprovalRequired,
      ...buildUpdateAuditFields(actorUid),
    });
  }

  await clearLiveLocationActiveTrip({ actorUid, trip });

  return { gpsKm, ...audit };
}

// ---------------------------------------------------------------------------
// LIVE DASHBOARD SUBSCRIPTIONS (SCOPED BY ROLE)
// ---------------------------------------------------------------------------
export function subscribeScopedLiveLocations(params: {
  currentUser: UserRecord;
  activeClientTrips: TripRecord[];
  onData: (rows: LiveLocationRecord[]) => void;
}): Unsubscribe {
  const { currentUser, activeClientTrips, onData } = params;
  const map = new Map<string, LiveLocationRecord>();

  const emit = () => {
    onData(Array.from(map.values()));
  };

  if (currentUser.orgType === 'platform') {
    return onSnapshot(
      collection(db, 'liveLocations'),
      (snap) => {
        map.clear();
        snap.docs.forEach((d) => {
          const rec = d.data() as LiveLocationRecord;
          map.set(rec.vehicleId, rec);
        });
        emit();
      },
      () => emit()
    );
  }

  if (currentUser.orgType === 'vendor') {
    const unsub1 = onSnapshot(
      query(collection(db, 'liveLocations'), where('ownerVendorId', '==', currentUser.orgId)),
      (snap) => {
        snap.docs.forEach((d) => {
          const rec = d.data() as LiveLocationRecord;
          map.set(rec.vehicleId, rec);
        });
        emit();
      },
      () => emit()
    );
    const unsub2 = onSnapshot(
      query(collection(db, 'liveLocations'), where('parentVendorId', '==', currentUser.orgId)),
      (snap) => {
        snap.docs.forEach((d) => {
          const rec = d.data() as LiveLocationRecord;
          map.set(rec.vehicleId, rec);
        });
        emit();
      },
      () => emit()
    );
    return () => {
      unsub1();
      unsub2();
    };
  }

  if (currentUser.orgType === 'subvendor') {
    return onSnapshot(
      query(collection(db, 'liveLocations'), where('ownerVendorId', '==', currentUser.orgId)),
      (snap) => {
        map.clear();
        snap.docs.forEach((d) => {
          const rec = d.data() as LiveLocationRecord;
          map.set(rec.vehicleId, rec);
        });
        emit();
      },
      () => emit()
    );
  }

  // Client Viewer: strictly active In Progress cabs for this client via single-doc get listeners
  const activeVehicleIds = Array.from(
    new Set(
      activeClientTrips
        .filter((t) => t.status === 'In Progress' && t.vehicleId)
        .map((t) => t.vehicleId!)
    )
  );
  if (activeVehicleIds.length === 0) {
    emit();
    return () => undefined;
  }

  const unsubs = activeVehicleIds.map((vid) =>
    onSnapshot(
      doc(db, 'liveLocations', vid),
      (snap) => {
        if (snap.exists()) {
          const rec = snap.data() as LiveLocationRecord;
          if (rec.activeTrip) {
            map.set(vid, rec);
          } else {
            map.delete(vid);
          }
        } else {
          map.delete(vid);
        }
        emit();
      },
      () => {
        map.delete(vid);
        emit();
      }
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

// ---------------------------------------------------------------------------
// SHAREABLE ZERO-PII EMPLOYEE TRACKING LINK
// ---------------------------------------------------------------------------
export async function createOrGetTripShareLink(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  siteName: string;
  liveLoc?: LiveLocationRecord | null;
  ttlHours?: number;
}): Promise<TrackingLinkRecord> {
  const { currentUser, trip, siteName, liveLoc, ttlHours = 12 } = params;
  const actorUid = currentUser.uid ?? currentUser.email;

  if (trip.activeShareToken) {
    try {
      const existing = await getDoc(doc(db, 'trackingLinks', trip.activeShareToken));
      if (existing.exists()) {
        const rec = existing.data() as TrackingLinkRecord;
        if (rec.active && rec.expiresAtMs > Date.now()) {
          return rec;
        }
      }
    } catch {
      // Create a fresh token if unreadable/expired
    }
  }

  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 20)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  const token = `trk_${rand}`;
  const expiresAtMs = Date.now() + ttlHours * 3600_000;
  const expiresAt = new Date(expiresAtMs).toISOString();

  const firstName = (trip.driverName || 'Assigned Driver').trim().split(/\s+/)[0] || 'Driver';
  const nextStopArea =
    trip.stops.find((s) => !s.boardingStatus || s.boardingStatus === 'Pending')?.zoneName ||
    siteName ||
    'Route Destination';

  const linkData = {
    id: token,
    token,
    tripId: trip.id,
    routeCode: trip.routeCode || trip.routeId,
    clientId: trip.clientId,
    siteName: siteName || 'Office Campus',
    direction: trip.direction,
    driverId: trip.driverId ?? null,
    vehicleRegNo: trip.vehicleRegNo || 'Assigned Cab',
    driverFirstName: firstName,
    status: liveLoc?.status || (trip.status === 'In Progress' ? 'On time' : 'Not started'),
    lat: liveLoc?.lat ?? trip.liveLocation?.lat ?? null,
    lng: liveLoc?.lng ?? trip.liveLocation?.lng ?? null,
    speedKmph: liveLoc?.speedKmph ?? trip.liveLocation?.speedKmph ?? 0,
    heading: liveLoc?.heading ?? trip.liveLocation?.heading ?? 0,
    nextStopArea,
    etaMin: liveLoc?.etaMin ?? null,
    expiresAt,
    expiresAtMs,
    active: true,
  };

  await setDoc(doc(db, 'trackingLinks', token), {
    ...linkData,
    ...buildCreateAuditFields(actorUid),
  });

  if (!trip.rateLocked) {
    try {
      await updateDoc(doc(db, 'trips', trip.id), {
        activeShareToken: token,
        ...buildUpdateAuditFields(actorUid),
      });
    } catch {
      // Non-blocking if trip locked
    }
  }

  return {
    ...linkData,
    isActive: true,
    isDeleted: false,
    createdBy: actorUid,
    updatedBy: actorUid,
    createdAt: null,
    updatedAt: null,
  };
}

export async function loadPublicTrackingLink(token: string): Promise<{
  record: TrackingLinkRecord | null;
  expired: boolean;
}> {
  if (!token || !/^[a-zA-Z0-9_-]{16,128}$/.test(token)) {
    return { record: null, expired: true };
  }
  try {
    const snap = await getDoc(doc(db, 'trackingLinks', token));
    if (!snap.exists()) {
      return { record: null, expired: true };
    }
    const data = snap.data() as TrackingLinkRecord;
    const isExpired = !data.active || Date.now() > data.expiresAtMs;
    return { record: data, expired: isExpired };
  } catch {
    return { record: null, expired: true };
  }
}

export function subscribePublicTrackingLink(
  token: string,
  onUpdate: (res: { record: TrackingLinkRecord | null; expired: boolean }) => void
): Unsubscribe {
  if (!token || !/^[a-zA-Z0-9_-]{16,128}$/.test(token)) {
    onUpdate({ record: null, expired: true });
    return () => undefined;
  }
  return onSnapshot(
    doc(db, 'trackingLinks', token),
    (snap) => {
      if (!snap.exists()) {
        onUpdate({ record: null, expired: true });
        return;
      }
      const data = snap.data() as TrackingLinkRecord;
      onUpdate({
        record: data,
        expired: !data.active || Date.now() > data.expiresAtMs,
      });
    },
    () => onUpdate({ record: null, expired: true })
  );
}

// ---------------------------------------------------------------------------
// RETENTION CLEANUP (PURGE RAW TRACK POINTS > RETENTION DAYS)
// ---------------------------------------------------------------------------
export async function purgeExpiredTrackPoints(params: {
  actorUid: string;
  retentionDays?: number;
}): Promise<{ deletedChunks: number }> {
  const { actorUid, retentionDays = 90 } = params;
  const nowMs = Date.now();
  const cutoffMs = nowMs - Math.max(7, retentionDays) * 86400_000;

  const snap = await getDocs(
    query(collection(db, 'trackPoints'), where('expiresAtMs', '<=', nowMs))
  );

  let deletedChunks = 0;
  for (const d of snap.docs) {
    const chunk = d.data() as TrackPointChunkRecord;
    const endMs = chunk.endTime ? new Date(chunk.endTime).getTime() : 0;
    if (chunk.expiresAtMs <= nowMs || (endMs > 0 && endMs < cutoffMs)) {
      await deleteDoc(doc(db, 'trackPoints', d.id));
      deletedChunks += 1;
    }
  }

  await writeAuditLog({
    userId: actorUid,
    action: 'TRACK_POINTS_PURGED',
    entity: 'trackPoints',
    entityId: `retention_${retentionDays}d`,
    after: { deletedChunks, retentionDays },
  });

  return { deletedChunks };
}

// ---------------------------------------------------------------------------
// REALISTIC TEST GPS SIMULATOR (NO REAL DRIVING REQUIRED)
// ---------------------------------------------------------------------------
export async function runInstantSimulatedTripGps(params: {
  actorUid: string;
  trip: TripRecord;
  site?: SiteRecord | null;
  config?: RosterConfigRecord | null;
  injectSpeedOrDeviationAlert?: boolean;
}): Promise<{
  pointsWritten: number;
  gpsKm: number | null;
  geofenceTriggered: string | null;
}> {
  const { actorUid, trip, site, config, injectSpeedOrDeviationAlert } = params;
  const waypoints = buildPlannedWaypoints(trip, site);

  // Build fallback coordinates around the active default city if trip stops lack coordinates
  const fallbackCenter = getDefaultLocation().center;
  const effectivePoints =
    waypoints.length >= 2
      ? waypoints
      : [
          { lat: fallbackCenter.lat, lng: fallbackCenter.lng, label: 'Start Point', stopSequence: 1 },
          { lat: Number((fallbackCenter.lat + 0.015).toFixed(4)), lng: Number((fallbackCenter.lng + 0.02).toFixed(4)), label: 'Midway Stop', stopSequence: 2 },
          { lat: Number((fallbackCenter.lat + 0.03).toFixed(4)), lng: Number((fallbackCenter.lng + 0.045).toFixed(4)), label: site?.name || 'Office Site' },
        ];

  const baseNow = Date.now() - 25 * 60_000;
  const samples: TrackPointSample[] = [];
  let cursorMs = baseNow;

  for (let i = 0; i < effectivePoints.length - 1; i++) {
    const a = effectivePoints[i];
    const b = effectivePoints[i + 1];
    const steps = 6;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const lat = a.lat + t * (b.lat - a.lat);
      const lng = a.lng + t * (b.lng - a.lng);
      const speedKmph =
        injectSpeedOrDeviationAlert && i === 0 && s === 3
          ? Math.max(92, (config?.overspeedLimitKmph ?? 80) + 12)
          : 34 + ((s * 7) % 14);
      const dLat = b.lat - a.lat;
      const dLng = b.lng - a.lng;
      const heading = Math.round(
        ((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360
      );
      samples.push({
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        speedKmph,
        heading,
        accuracyM: 9,
        batteryPct: 84,
        timestamp: new Date(cursorMs).toISOString(),
        epochMs: cursorMs,
      });
      cursorMs += 45_000;
    }
  }

  const lastWp = effectivePoints[effectivePoints.length - 1];
  samples.push({
    lat: Number(lastWp.lat.toFixed(6)),
    lng: Number(lastWp.lng.toFixed(6)),
    speedKmph: 8,
    heading: 90,
    accuracyM: 6,
    batteryPct: 82,
    timestamp: new Date().toISOString(),
    epochMs: Date.now(),
  });

  // Chunk into docs of max 20 points
  const retentionDays = config?.trackRetentionDays ?? 90;
  const expiresAtMs = Date.now() + retentionDays * 86400_000;
  const vehicleId = trip.vehicleId || `sim_veh_${trip.id}`;
  const driverId = trip.driverId || `sim_drv_${trip.id}`;

  for (let offset = 0, seq = 1; offset < samples.length; offset += 20, seq++) {
    const slice = samples.slice(offset, offset + 20);
    const chunkId = `${trip.id}_sim_c${seq}`;
    const ref = doc(db, 'trackPoints', chunkId);
    const existing = await getDoc(ref).catch(() => null);
    const payload = {
      id: chunkId,
      tripId: trip.id,
      vehicleId,
      driverId,
      clientId: trip.clientId,
      ownerVendorId: trip.vendorId || 'platform',
      parentVendorId: trip.subVendorId ? trip.vendorId : null,
      seq,
      startTime: slice[0].timestamp,
      endTime: slice[slice.length - 1].timestamp,
      pointCount: slice.length,
      expiresAtMs,
      points: slice,
    };
    if (existing?.exists()) {
      await updateDoc(ref, {
        ...payload,
        ...buildUpdateAuditFields(actorUid),
      });
    } else {
      await setDoc(ref, {
        ...payload,
        ...buildCreateAuditFields(actorUid),
      });
    }
  }

  // Publish latest point onto liveLocations if trip has real vehicle + driver
  const latest = samples[samples.length - 1];
  if (trip.vehicleId && trip.driverId) {
    await setDoc(doc(db, 'liveLocations', trip.vehicleId), {
      id: trip.vehicleId,
      vehicleId: trip.vehicleId,
      vehicleRegNo: trip.vehicleRegNo || trip.vehicleId,
      tripId: trip.id,
      routeCode: trip.routeCode || trip.routeId,
      driverId: trip.driverId,
      driverName: trip.driverName || 'Driver',
      clientId: trip.clientId,
      siteId: trip.siteId,
      shiftId: trip.shiftId,
      ownerVendorId: trip.vendorId || 'platform',
      parentVendorId: trip.subVendorId ? trip.vendorId : null,
      lat: latest.lat,
      lng: latest.lng,
      speedKmph: latest.speedKmph,
      heading: latest.heading,
      accuracyM: latest.accuracyM,
      batteryPct: latest.batteryPct ?? 82,
      timestamp: latest.timestamp,
      updatedAtEpochMs: latest.epochMs,
      status: trip.status === 'In Progress' ? 'On time' : 'Not started',
      activeTrip: trip.status !== 'Completed' && trip.status !== 'Cancelled',
      nextStopLabel: lastWp.label,
      etaMin: 2,
      delayMin: 0,
      updatedBy: actorUid,
      updatedAt: buildUpdateAuditFields(actorUid).updatedAt,
    });
  }

  if (injectSpeedOrDeviationAlert) {
    await emitTrackingAlert({
      actorUid,
      trip,
      category: 'OVERSPEED',
      severity: 'HIGH',
      message: `[Simulated] Cab ${trip.vehicleRegNo || ''} exceeded ${
        config?.overspeedLimitKmph ?? 80
      } km/h on ${trip.routeCode || trip.routeId}.`,
      dedupeKey: `SIM_OVERSPEED_${trip.id}_${Math.floor(Date.now() / 15000)}`,
      cooldownMs: 1000,
    });
  }

  const { gpsKm } = computeGpsKmFromTrackPoints(samples);
  const geofenceHit = detectTripGeofenceEntry({
    trip,
    site,
    lat: effectivePoints[0].lat,
    lng: effectivePoints[0].lng,
    config,
  });

  if (!trip.rateLocked && gpsKm !== null) {
    const audit = evaluateTripKmVariance({
      gpsKm,
      plannedKm: trip.totalKm ?? null,
      odometerKm: trip.actualKm ?? null,
      thresholdPct: config?.kmVarianceThresholdPct ?? 10,
    });
    await updateDoc(doc(db, 'trips', trip.id), {
      gpsKm,
      gpsStatus: audit.gpsStatus,
      kmVariancePct: audit.kmVariancePct,
      kmVarianceFlagged: audit.kmVarianceFlagged,
      gpsApprovalRequired: audit.gpsApprovalRequired,
      liveLocation: {
        lat: latest.lat,
        lng: latest.lng,
        speedKmph: latest.speedKmph,
        heading: latest.heading,
        updatedAt: latest.timestamp,
      },
      ...buildUpdateAuditFields(actorUid),
    });
  }

  return {
    pointsWritten: samples.length,
    gpsKm,
    geofenceTriggered: geofenceHit?.label ?? null,
  };
}
