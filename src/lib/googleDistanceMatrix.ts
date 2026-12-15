import { makeDistanceKey } from './rosterEngine';
import type { DistanceMatrixLookup } from '../types/roster';

export interface MatrixPoint {
  lat: number;
  lng: number;
}

/**
 * Computes driving distances and durations between points using the Maps JS SDK
 * RouteMatrix.computeRouteMatrix wrapper (never raw fetch to routes.googleapis.com).
 * Only called when explicitly enabled in Settings and the Maps routes library is loaded.
 */
export async function computeGoogleRouteMatrixLookup(
  routesLib: google.maps.RoutesLibrary,
  points: MatrixPoint[]
): Promise<DistanceMatrixLookup> {
  const lookup: DistanceMatrixLookup = {};
  const uniquePoints: MatrixPoint[] = [];
  const seen = new Set<string>();

  for (const pt of points) {
    if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue;
    const key = `${pt.lat.toFixed(4)},${pt.lng.toFixed(4)}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniquePoints.push(pt);
    }
  }

  if (uniquePoints.length < 2) return lookup;

  // Routes API v2 computeRouteMatrix supports up to 625 elements (e.g., 25x25) per call.
  // Chunk origins and destinations into slices of 15 to stay well under limits.
  const CHUNK_SIZE = 15;
  const maxPoints = uniquePoints.slice(0, 60);

  for (let i = 0; i < maxPoints.length; i += CHUNK_SIZE) {
    const originChunk = maxPoints.slice(i, i + CHUNK_SIZE);
    for (let j = 0; j < maxPoints.length; j += CHUNK_SIZE) {
      const destChunk = maxPoints.slice(j, j + CHUNK_SIZE);

      try {
        const { matrix } = await routesLib.RouteMatrix.computeRouteMatrix({
          origins: originChunk.map((p) => ({ lat: p.lat, lng: p.lng })),
          destinations: destChunk.map((p) => ({ lat: p.lat, lng: p.lng })),
          travelMode: 'DRIVING' as google.maps.TravelModeString,
          fields: ['distanceMeters', 'durationMillis', 'condition'],
        });

        matrix.rows.forEach((row, rIdx) => {
          const orig = originChunk[rIdx];
          if (!orig) return;
          row.items.forEach((item, cIdx) => {
            const dest = destChunk[cIdx];
            if (!dest) return;
            if (
              item.condition === 'ROUTE_EXISTS' &&
              typeof item.distanceMeters === 'number' &&
              typeof item.durationMillis === 'number'
            ) {
              const key = makeDistanceKey(orig.lat, orig.lng, dest.lat, dest.lng);
              lookup[key] = {
                km: Math.max(0.1, Math.round((item.distanceMeters / 1000) * 100) / 100),
                min: Math.max(1, Math.round(item.durationMillis / 60000)),
              };
            }
          });
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('OVER_QUERY_LIMIT') ||
          msg.includes('429') ||
          msg.toLowerCase().includes('quota')
        ) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          throw err;
        }
        // For non-quota transient errors, skip chunk and fall back to Haversine for missing legs
        console.warn('RouteMatrix chunk fallback to Haversine:', msg);
      }
    }
  }

  return lookup;
}
