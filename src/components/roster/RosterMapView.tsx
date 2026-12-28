import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { AlertTriangle, Building2, Lock, MapPin, ShieldCheck } from 'lucide-react';
import { useDefaultLocation } from '../../context/LocationContext';
import type { SiteRecord } from '../../types/masters';
import type { RosterDirection, RosterRoute } from '../../types/roster';

const MAPS_KEY_PRESENT = Boolean(
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim()
);

const ROUTE_COLORS = [
  '#0d9488',
  '#059669',
  '#d97706',
  '#0f766e',
  '#e11d48',
  '#0891b2',
  '#0d9488',
  '#0d9488',
  '#c026d3',
  '#ea580c',
];

interface PolylineLayerProps {
  routes: RosterRoute[];
  site: SiteRecord;
  direction: RosterDirection;
  selectedRouteId: string | null;
}

const ImperativeRoutePolylines: React.FC<PolylineLayerProps> = ({
  routes,
  site,
  direction,
  selectedRouteId,
}) => {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);

  useEffect(() => {
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    if (!map || !mapsLib) return;

    const created: google.maps.Polyline[] = [];
    const bounds = new google.maps.LatLngBounds();
    let hasBounds = false;

    if (Number.isFinite(site.lat) && Number.isFinite(site.lng)) {
      bounds.extend({ lat: site.lat, lng: site.lng });
      hasBounds = true;
    }

    routes.forEach((route, idx) => {
      const color = ROUTE_COLORS[idx % ROUTE_COLORS.length];
      const stopCoords = route.stops
        .filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number')
        .map((s) => ({ lat: s.lat as number, lng: s.lng as number }));

      if (stopCoords.length === 0) return;

      const path =
        direction === 'PICKUP'
          ? [...stopCoords, { lat: site.lat, lng: site.lng }]
          : [{ lat: site.lat, lng: site.lng }, ...stopCoords];

      path.forEach((pt) => {
        bounds.extend(pt);
        hasBounds = true;
      });

      const isFocused = !selectedRouteId || selectedRouteId === route.id;

      const polyline = new mapsLib.Polyline({
        path,
        strokeColor: color,
        strokeOpacity: isFocused ? 0.92 : 0.22,
        strokeWeight: isFocused ? 4 : 2,
        geodesic: true,
        map,
      });
      created.push(polyline);
    });

    polylinesRef.current = created;

    if (hasBounds) {
      map.fitBounds(bounds, 48);
    }

    return () => {
      created.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, [map, mapsLib, routes, site.lat, site.lng, direction, selectedRouteId]);

  return null;
};

interface RosterMapViewProps {
  routes: RosterRoute[];
  site: SiteRecord;
  direction: RosterDirection;
}

export const RosterMapView: React.FC<RosterMapViewProps> = ({
  routes,
  site,
  direction,
}) => {
  const { location: defaultLocation } = useDefaultLocation();
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);

  const activeRoute = useMemo(
    () => routes.find((r) => r.id === selectedRouteId) ?? routes[0] ?? null,
    [routes, selectedRouteId]
  );

  const center = useMemo(
    () => ({
      lat: Number.isFinite(site.lat) ? site.lat : defaultLocation.center.lat,
      lng: Number.isFinite(site.lng) ? site.lng : defaultLocation.center.lng,
    }),
    [site.lat, site.lng, defaultLocation.center.lat, defaultLocation.center.lng]
  );

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      {/* Map Canvas */}
      <div className="lg:col-span-2 overflow-hidden rounded-xl border border-slate-200 bg-white">
        {MAPS_KEY_PRESENT ? (
          <div className="h-[480px] w-full">
            <GoogleMap
              defaultCenter={center}
              defaultZoom={12}
              mapId="DEMO_MAP_ID"
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              gestureHandling="greedy"
              className="h-full w-full"
            >
              <ImperativeRoutePolylines
                routes={routes}
                site={site}
                direction={direction}
                selectedRouteId={selectedRouteId}
              />

              {/* Site Marker */}
              <AdvancedMarker position={center} title={`Office Site: ${site.name}`}>
                <Pin background="#0f172a" borderColor="#ffffff" glyphColor="#ffffff" scale={1.15} />
              </AdvancedMarker>

              {/* Stop Markers */}
              {routes.map((route, rIdx) => {
                const color = ROUTE_COLORS[rIdx % ROUTE_COLORS.length];
                const isDimmed = selectedRouteId && selectedRouteId !== route.id;
                return route.stops.map((stop) => {
                  if (typeof stop.lat !== 'number' || typeof stop.lng !== 'number') {
                    return null;
                  }
                  return (
                    <AdvancedMarker
                      key={`${route.id}_${stop.employeeDocId}`}
                      position={{ lat: stop.lat, lng: stop.lng }}
                      title={`${route.code} #${stop.sequence}: ${stop.employeeName} (${stop.plannedTime})`}
                      onClick={() => setSelectedRouteId(route.id)}
                    >
                      <div
                        className={`flex h-6 w-6 items-center justify-center rounded-full border-2 border-white text-[10px] font-bold text-white shadow transition-opacity ${
                          isDimmed ? 'opacity-30' : 'opacity-100'
                        }`}
                        style={{ backgroundColor: color }}
                      >
                        {stop.sequence}
                      </div>
                    </AdvancedMarker>
                  );
                });
              })}
            </GoogleMap>
          </div>
        ) : (
          <div className="flex h-[480px] flex-col items-center justify-center bg-slate-50 p-6 text-center">
            <MapPin className="h-8 w-8 text-slate-400" />
            <p className="mt-2 text-sm font-medium text-slate-700">
              Google Maps visual map unavailable (API key not configured).
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Use the route legend panel on the right to inspect sequenced stops and timings.
            </p>
          </div>
        )}
      </div>

      {/* Route Legend & Stop Inspector */}
      <div className="flex h-[480px] flex-col rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-slate-700" />
            <span className="text-sm font-semibold text-slate-900">
              Routes ({routes.length})
            </span>
          </div>
          {selectedRouteId && (
            <button
              type="button"
              onClick={() => setSelectedRouteId(null)}
              className="text-xs font-medium text-teal-600 hover:underline"
            >
              Show All
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {routes.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">
              Generate routes to view them colour-coded on the map.
            </p>
          ) : (
            routes.map((route, idx) => {
              const color = ROUTE_COLORS[idx % ROUTE_COLORS.length];
              const isSelected = activeRoute?.id === route.id;
              return (
                <div
                  key={route.id}
                  onClick={() =>
                    setSelectedRouteId((prev) => (prev === route.id ? null : route.id))
                  }
                  className={`cursor-pointer p-3.5 transition-colors ${
                    isSelected ? 'bg-slate-50' : 'hover:bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-3 w-3 rounded-full shrink-0"
                        style={{ backgroundColor: color }}
                      />
                      <span className="text-sm font-semibold text-slate-900">{route.code}</span>
                      {route.locked && <Lock className="h-3.5 w-3.5 text-amber-600" />}
                      {(route.guard?.required || route.escortNeeded) && (
                        <span
                          title={
                            route.guard?.guardName
                              ? `Guard: ${route.guard.guardName}`
                              : 'Guard Required'
                          }
                          className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700"
                        >
                          <ShieldCheck className="h-3 w-3 text-emerald-600" />
                          Guard
                        </span>
                      )}
                      {route.safetyWarnings.length > 0 && (
                        <AlertTriangle className="h-3.5 w-3.5 text-red-500" />
                      )}
                    </div>
                    <span className="text-xs font-medium text-slate-600">
                      {route.seatsUsed}/{route.usableSeats} seats
                    </span>
                  </div>

                  <p className="mt-1 text-xs text-slate-500">
                    {route.vehicleTypeName} · {route.totalKm} km · {route.totalDurationMin} min
                  </p>

                  {isSelected && (
                    <ol className="mt-2.5 space-y-1.5 border-t border-slate-200 pt-2">
                      {(route.guard?.required || route.escortNeeded) && (
                        <li className="flex items-start justify-between gap-2 rounded bg-emerald-50 px-2 py-1 text-xs text-emerald-900">
                          <span>
                            <strong className="font-semibold">GUARD STOP</strong> ·{' '}
                            {route.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'
                              ? 'Vendor Guard on board'
                              : route.guard?.guardName || 'Guard Required'}
                            {route.guard?.pickupPoint ? ` (${route.guard.pickupPoint})` : ''}
                          </span>
                          <span className="shrink-0 font-mono font-semibold">
                            {route.guard?.pickupTime || '—'}
                          </span>
                        </li>
                      )}
                      {route.stops.map((s) => (
                        <li
                          key={s.employeeDocId}
                          className="flex items-start justify-between gap-2 text-xs"
                        >
                          <span className="text-slate-700">
                            <strong className="text-slate-900">#{s.sequence}</strong>{' '}
                            {s.employeeName}{' '}
                            <span className="text-slate-400">({s.gender.charAt(0)})</span>
                          </span>
                          <span className="shrink-0 font-mono text-slate-600">
                            {s.plannedTime}
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
