import type { DistanceMatrixLookup, RosterDirection, RosterStop } from '../types/roster';

/**
 * Designated official DETOUR location used as the common origin/destination
 * for billing distance calculations on both DROP and PICKUP trips.
 *
 * Address: Air India Training Academy, Southern Peripheral Road,
 *          near Darbaripur, Sector 75, Gurugram, Haryana – 122101
 * Coordinates: 28° 23′ 55″ N, 77° 0′ 33″ E (Mapcarta verified)
 */
export const DETOUR_BILLING_ORIGIN = {
  name: 'Air India Training Academy',
  shortLabel: 'AI Academy, Sec 75',
  address:
    'Air India Training Academy, Southern Peripheral Road, near Darbaripur, Sector 75, Gurugram, Haryana – 122101',
  pincode: '122101',
  city: 'Gurugram',
  state: 'Haryana',
  lat: 28.39865,
  lng: 77.00927,
  roadFactor: 1.28,
  defaultAvgSpeedKmph: 24,
} as const;

export type DetourDistanceMethod = 'GOOGLE_MATRIX' | 'HAVERSINE_ROAD' | 'MISSING_COORDS';

export interface DetourDistanceResult {
  km: number | null;
  min: number | null;
  method: DetourDistanceMethod;
}

export interface StopDetourDistanceItem {
  employeeDocId: string;
  km: number | null;
  min: number | null;
  method: DetourDistanceMethod;
}

export interface RouteBillingDistanceSummary {
  stopDistances: StopDetourDistanceItem[];
  /** Official billing KM: farthest non-cancelled stop distance to/from DETOUR origin */
  billingKm: number | null;
  /** Sum of all valid non-cancelled stop distances (informational) */
  totalStopKmSum: number;
  /** Primary calculation method observed across valid stops */
  method: DetourDistanceMethod;
  /** Number of non-cancelled stops missing valid coordinates */
  missingCoordsCount: number;
}

export interface OfficialTripBillingKmResult {
  km: number;
  source: 'DETOUR_ORIGIN' | 'FALLBACK_TRIP_KM';
  method: DetourDistanceMethod;
  missingCoordsCount: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function isValidCoord(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

function haversineStraightKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Matches the key format used by `rosterEngine.ts` and `googleDistanceMatrix.ts`.
 */
export function makeDetourDistanceKey(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): string {
  return `${lat1.toFixed(4)},${lng1.toFixed(4)}->${lat2.toFixed(4)},${lng2.toFixed(4)}`;
}

/**
 * Calculates distance (in KM) between a stop and the designated DETOUR location
 * using the exact same methodology for both DROP and PICKUP locations:
 *  - DROP:   DETOUR location -> drop-off stop
 *  - PICKUP: pickup stop -> DETOUR location
 *
 * Uses Google Maps Route Matrix entry when supplied and available, otherwise
 * Haversine great-circle distance × 1.28 road factor (rounded to 2 decimals).
 */
export function calculateDetourDistanceKm(
  stop: { lat?: number | null; lng?: number | null },
  direction: RosterDirection,
  opts?: {
    matrix?: DistanceMatrixLookup;
    origin?: { lat: number; lng: number };
    avgCitySpeedKmph?: number;
  }
): DetourDistanceResult {
  const origin = opts?.origin ?? DETOUR_BILLING_ORIGIN;
  if (!isValidCoord(stop?.lat, stop?.lng) || !isValidCoord(origin.lat, origin.lng)) {
    return { km: null, min: null, method: 'MISSING_COORDS' };
  }

  const fromLat = direction === 'DROP' ? origin.lat : (stop.lat as number);
  const fromLng = direction === 'DROP' ? origin.lng : (stop.lng as number);
  const toLat = direction === 'DROP' ? (stop.lat as number) : origin.lat;
  const toLng = direction === 'DROP' ? (stop.lng as number) : origin.lng;

  if (opts?.matrix) {
    const key = makeDetourDistanceKey(fromLat, fromLng, toLat, toLng);
    const entry = opts.matrix[key];
    if (entry && typeof entry.km === 'number' && Number.isFinite(entry.km)) {
      return {
        km: round2(Math.max(0, entry.km)),
        min: typeof entry.min === 'number' && Number.isFinite(entry.min) ? entry.min : null,
        method: 'GOOGLE_MATRIX',
      };
    }
  }

  const straightKm = haversineStraightKm(fromLat, fromLng, toLat, toLng);
  const roadKm = round2(straightKm * DETOUR_BILLING_ORIGIN.roadFactor);
  const safeSpeed = Math.max(8, opts?.avgCitySpeedKmph || DETOUR_BILLING_ORIGIN.defaultAvgSpeedKmph);
  const min = Math.max(1, Math.round((roadKm / safeSpeed) * 60));

  return { km: roadKm, min, method: 'HAVERSINE_ROAD' };
}

/**
 * Computes per-stop and route-level official billing distances relative to the
 * designated DETOUR location. Cancelled stops are excluded from the billing KM.
 *
 * Official billing KM = farthest (maximum) non-cancelled stop distance to/from
 * Air India Training Academy (Sector 75, Gurugram – 122101).
 */
export function calculateRouteBillingDistance(
  stops: Array<
    Pick<RosterStop, 'employeeDocId' | 'lat' | 'lng' | 'boardingStatus' | 'detourOriginKm' | 'distanceMethod'>
  >,
  direction: RosterDirection,
  opts?: {
    matrix?: DistanceMatrixLookup;
    origin?: { lat: number; lng: number };
    avgCitySpeedKmph?: number;
  }
): RouteBillingDistanceSummary {
  const activeStops = (stops ?? []).filter((s) => s.boardingStatus !== 'Cancelled');
  const stopDistances: StopDetourDistanceItem[] = [];

  let maxKm: number | null = null;
  let totalStopKmSum = 0;
  let missingCoordsCount = 0;
  let sawGoogle = false;
  let sawHaversine = false;

  for (const stop of activeStops) {
    // Prefer precomputed Google Matrix distance on the stop if no fresh matrix is supplied
    let res: DetourDistanceResult;
    if (
      !opts?.matrix &&
      !opts?.origin &&
      typeof stop.detourOriginKm === 'number' &&
      Number.isFinite(stop.detourOriginKm) &&
      stop.distanceMethod === 'GOOGLE_MATRIX'
    ) {
      res = {
        km: round2(Math.max(0, stop.detourOriginKm)),
        min: null,
        method: 'GOOGLE_MATRIX',
      };
    } else {
      res = calculateDetourDistanceKm(stop, direction, opts);
    }

    stopDistances.push({
      employeeDocId: stop.employeeDocId,
      km: res.km,
      min: res.min,
      method: res.method,
    });

    if (res.km === null) {
      missingCoordsCount += 1;
    } else {
      totalStopKmSum += res.km;
      if (maxKm === null || res.km > maxKm) {
        maxKm = res.km;
      }
      if (res.method === 'GOOGLE_MATRIX') sawGoogle = true;
      if (res.method === 'HAVERSINE_ROAD') sawHaversine = true;
    }
  }

  const method: DetourDistanceMethod = sawGoogle
    ? 'GOOGLE_MATRIX'
    : sawHaversine
    ? 'HAVERSINE_ROAD'
    : 'MISSING_COORDS';

  return {
    stopDistances,
    billingKm: maxKm !== null ? round2(maxKm) : null,
    totalStopKmSum: round2(totalStopKmSum),
    method,
    missingCoordsCount,
  };
}

/**
 * Resolves the official billing KM for a trip using the designated DETOUR
 * location as the basis. Falls back to the trip's stored actual/total KM only
 * when no active stop has valid GPS coordinates.
 */
export function resolveOfficialTripBillingKm(
  trip: {
    stops?: Array<
      Pick<
        RosterStop,
        'employeeDocId' | 'lat' | 'lng' | 'boardingStatus' | 'detourOriginKm' | 'distanceMethod'
      >
    >;
    direction: RosterDirection;
    actualKm?: number | null;
    totalKm?: number | null;
    closure?: { actualKm?: number | null } | null;
  },
  opts?: {
    matrix?: DistanceMatrixLookup;
    origin?: { lat: number; lng: number };
    avgCitySpeedKmph?: number;
  }
): OfficialTripBillingKmResult {
  const summary = calculateRouteBillingDistance(trip.stops ?? [], trip.direction, opts);
  if (summary.billingKm !== null) {
    return {
      km: summary.billingKm,
      source: 'DETOUR_ORIGIN',
      method: summary.method,
      missingCoordsCount: summary.missingCoordsCount,
    };
  }

  const fallback = Number(trip.closure?.actualKm ?? trip.actualKm ?? trip.totalKm ?? 0);
  return {
    km: Number.isFinite(fallback) ? round2(Math.max(0, fallback)) : 0,
    source: 'FALLBACK_TRIP_KM',
    method: 'MISSING_COORDS',
    missingCoordsCount: summary.missingCoordsCount,
  };
}

export function formatDetourDirectionLabel(direction: RosterDirection): string {
  return direction === 'DROP'
    ? `from ${DETOUR_BILLING_ORIGIN.name}`
    : `to ${DETOUR_BILLING_ORIGIN.name}`;
}
