import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { getDefaultLocation } from '../../lib/locationDefaults';
import type { LiveCabMarkerStatus } from '../../types/roster';

const MAPS_KEY_CONFIGURED = Boolean(
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim()
);

export interface DualMapCabMarker {
  id: string;
  lat: number;
  lng: number;
  regNo: string;
  driverName?: string;
  status: LiveCabMarkerStatus | string;
  heading?: number;
  speedKmph?: number;
}

export interface DualMapStopMarker {
  id: string;
  sequence: number;
  lat: number;
  lng: number;
  label: string;
  sublabel?: string;
  status?: string;
}

export interface DualMapGeofence {
  lat: number;
  lng: number;
  radiusM: number;
  color?: string;
}

export interface DualMapViewportProps {
  cabMarkers?: DualMapCabMarker[];
  stopMarkers?: DualMapStopMarker[];
  siteMarker?: { lat: number; lng: number; label: string; radiusM?: number } | null;
  plannedPath?: Array<{ lat: number; lng: number }>;
  recordedPath?: Array<{ lat: number; lng: number }>;
  replayMarker?: { lat: number; lng: number; label?: string; heading?: number } | null;
  geofences?: DualMapGeofence[];
  selectedMarkerId?: string | null;
  onSelectMarker?: (id: string) => void;
  focusPoints?: Array<{ lat: number; lng: number }>;
  focusKey?: string;
  heightClass?: string;
  defaultZoom?: number;
  preferLeaflet?: boolean;
  showEngineBadge?: boolean;
}

export function statusMarkerHex(status: string): string {
  switch (status) {
    case 'On time':
    case 'FREE':
      return '#059669'; // emerald-600
    case 'ON_TRIP':
      return '#0d9488'; // teal-600
    case 'Delayed':
    case 'ALLOCATED':
      return '#d97706'; // amber-600
    case 'SOS':
      return '#dc2626'; // red-600
    case 'No signal':
    case 'NO_SIGNAL':
      return '#e11d48'; // rose-600
    case 'OFF_DUTY':
    default:
      return '#475569'; // slate-600
  }
}

interface GoogleOverlayProps {
  plannedPath: Array<{ lat: number; lng: number }>;
  recordedPath: Array<{ lat: number; lng: number }>;
  geofences: DualMapGeofence[];
  fitPointsKey: string;
  fitPoints: Array<{ lat: number; lng: number }>;
  focusPoints?: Array<{ lat: number; lng: number }>;
  focusKey?: string;
}

const GoogleMapOverlayLayer: React.FC<GoogleOverlayProps> = ({
  plannedPath,
  recordedPath,
  geofences,
  fitPointsKey,
  fitPoints,
  focusPoints,
  focusKey,
}) => {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const overlaysRef = useRef<Array<google.maps.Polyline | google.maps.Circle>>([]);
  const lastFitKeyRef = useRef<string>('');

  const plannedKey = useMemo(
    () => plannedPath.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join('|'),
    [plannedPath]
  );
  const recordedKey = useMemo(
    () => recordedPath.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join('|'),
    [recordedPath]
  );
  const geofenceKey = useMemo(
    () => geofences.map((g) => `${g.lat.toFixed(4)},${g.lng.toFixed(4)}:${g.radiusM}`).join('|'),
    [geofences]
  );

  useEffect(() => {
    if (!map || !mapsLib) return;

    overlaysRef.current.forEach((ov) => ov.setMap(null));
    overlaysRef.current = [];

    if (plannedPath.length >= 2) {
      const poly = new mapsLib.Polyline({
        path: plannedPath,
        geodesic: true,
        strokeColor: '#14b8a6',
        strokeOpacity: 0.55,
        strokeWeight: 3,
        icons: [
          {
            icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.85, scale: 3 },
            offset: '0',
            repeat: '14px',
          },
        ],
        map,
      });
      overlaysRef.current.push(poly);
    }

    if (recordedPath.length >= 2) {
      const recPoly = new mapsLib.Polyline({
        path: recordedPath,
        geodesic: true,
        strokeColor: '#059669',
        strokeOpacity: 0.92,
        strokeWeight: 4,
        map,
      });
      overlaysRef.current.push(recPoly);
    }

    geofences.forEach((gf) => {
      const circle = new mapsLib.Circle({
        center: { lat: gf.lat, lng: gf.lng },
        radius: gf.radiusM,
        strokeColor: gf.color || '#0d9488',
        strokeOpacity: 0.7,
        strokeWeight: 1.5,
        fillColor: gf.color || '#14b8a6',
        fillOpacity: 0.12,
        map,
      });
      overlaysRef.current.push(circle);
    });

    return () => {
      overlaysRef.current.forEach((ov) => ov.setMap(null));
      overlaysRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, mapsLib, plannedKey, recordedKey, geofenceKey]);

  useEffect(() => {
    if (!map || fitPoints.length === 0 || !fitPointsKey) return;
    if (lastFitKeyRef.current === fitPointsKey) return;
    lastFitKeyRef.current = fitPointsKey;

    if (fitPoints.length === 1) {
      map.panTo(fitPoints[0]);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    fitPoints.forEach((pt) => bounds.extend(pt));
    map.fitBounds(bounds, 48);
  }, [map, fitPointsKey, fitPoints]);

  const lastFocusKeyRef = useRef<string>('');
  useEffect(() => {
    if (!map || !focusKey || !focusPoints || focusPoints.length === 0) return;
    if (lastFocusKeyRef.current === focusKey) return;
    lastFocusKeyRef.current = focusKey;

    if (focusPoints.length === 1) {
      map.panTo(focusPoints[0]);
      map.setZoom(13);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    focusPoints.forEach((pt) => bounds.extend(pt));
    map.fitBounds(bounds, 48);
  }, [map, focusKey, focusPoints]);

  return null;
};

const LeafletViewport: React.FC<{
  center: { lat: number; lng: number };
  defaultZoom: number;
  cabMarkers: DualMapCabMarker[];
  stopMarkers: DualMapStopMarker[];
  siteMarker?: { lat: number; lng: number; label: string; radiusM?: number } | null;
  plannedPath: Array<{ lat: number; lng: number }>;
  recordedPath: Array<{ lat: number; lng: number }>;
  replayMarker?: { lat: number; lng: number; label?: string; heading?: number } | null;
  geofences: DualMapGeofence[];
  selectedMarkerId?: string | null;
  onSelectMarker?: (id: string) => void;
  focusPoints?: Array<{ lat: number; lng: number }>;
  focusKey?: string;
  heightClass: string;
}> = ({
  center,
  defaultZoom,
  cabMarkers,
  stopMarkers,
  siteMarker,
  plannedPath,
  recordedPath,
  replayMarker,
  geofences,
  selectedMarkerId,
  onSelectMarker,
  focusPoints,
  focusKey,
  heightClass,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const hasFittedRef = useRef(false);
  const lastFocusKeyRef = useRef<string>('');

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [center.lat, center.lng],
      zoom: defaultZoom,
      zoomControl: true,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);
    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      hasFittedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const boundsCoords: Array<[number, number]> = [];

    if (plannedPath.length >= 2) {
      const latlngs = plannedPath.map((p) => [p.lat, p.lng] as [number, number]);
      L.polyline(latlngs, {
        color: '#14b8a6',
        weight: 3,
        opacity: 0.7,
        dashArray: '6 6',
      }).addTo(group);
      boundsCoords.push(...latlngs);
    }

    if (recordedPath.length >= 2) {
      const latlngs = recordedPath.map((p) => [p.lat, p.lng] as [number, number]);
      L.polyline(latlngs, {
        color: '#059669',
        weight: 4,
        opacity: 0.9,
      }).addTo(group);
      boundsCoords.push(...latlngs);
    }

    geofences.forEach((gf) => {
      L.circle([gf.lat, gf.lng], {
        radius: gf.radiusM,
        color: gf.color || '#0d9488',
        weight: 1.5,
        fillColor: gf.color || '#14b8a6',
        fillOpacity: 0.12,
      }).addTo(group);
    });

    if (siteMarker) {
      const icon = L.divIcon({
        className: 'fleetops-leaflet-pin',
        html: `<div style="background:#0f766e;color:#fff;padding:2px 7px;border-radius:6px;font-size:11px;font-weight:700;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.3);white-space:nowrap;">SITE: ${siteMarker.label.replace(
          /</g,
          '&lt;'
        )}</div>`,
        iconAnchor: [24, 12],
      });
      L.marker([siteMarker.lat, siteMarker.lng], { icon }).addTo(group);
      boundsCoords.push([siteMarker.lat, siteMarker.lng]);
    }

    stopMarkers.forEach((st) => {
      const bg =
        st.status === 'Boarded'
          ? '#059669'
          : st.status === 'No-show'
          ? '#dc2626'
          : '#0d9488';
      const icon = L.divIcon({
        className: 'fleetops-leaflet-stop',
        html: `<div style="background:${bg};color:#fff;width:22px;height:22px;border-radius:9999px;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;border:2px solid #fff;box-shadow:0 2px 5px rgba(0,0,0,0.3);">${st.sequence}</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      L.marker([st.lat, st.lng], { icon })
        .bindTooltip(`#${st.sequence} ${st.label}${st.sublabel ? ` (${st.sublabel})` : ''}`)
        .addTo(group);
      boundsCoords.push([st.lat, st.lng]);
    });

    cabMarkers.forEach((cab) => {
      const color = statusMarkerHex(cab.status);
      const isSelected = selectedMarkerId === cab.id;
      const isFree = cab.status === 'FREE';
      const isSos = cab.status === 'SOS';
      const ring = isSelected
        ? 'outline:3px solid #0f172a;'
        : isFree
        ? 'box-shadow:0 0 0 5px rgba(16,185,129,0.35),0 2px 8px rgba(0,0,0,0.35);'
        : isSos
        ? 'box-shadow:0 0 0 5px rgba(220,38,38,0.4),0 2px 8px rgba(0,0,0,0.35);'
        : '';
      const safeReg = cab.regNo.replace(/</g, '&lt;');
      const safeDriver = (cab.driverName || '').split(' ')[0].replace(/</g, '&lt;');
      const icon = L.divIcon({
        className: 'fleetops-leaflet-cab',
        html: `<div style="background:${color};color:#fff;padding:3px 7px;border-radius:6px;font-size:10px;font-weight:700;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.35);white-space:nowrap;${ring}">${
          isFree ? '● ' : ''
        }${safeReg}${safeDriver ? ` · ${safeDriver}` : ''}</div>`,
        iconAnchor: [34, 14],
      });
      const marker = L.marker([cab.lat, cab.lng], { icon }).addTo(group);
      if (onSelectMarker) {
        marker.on('click', () => onSelectMarker(cab.id));
      }
      boundsCoords.push([cab.lat, cab.lng]);
    });

    if (replayMarker) {
      const icon = L.divIcon({
        className: 'fleetops-leaflet-replay',
        html: `<div style="background:#0f172a;color:#fff;padding:4px 8px;border-radius:9999px;font-size:11px;font-weight:700;border:2px solid #34d399;box-shadow:0 2px 8px rgba(0,0,0,0.4);white-space:nowrap;">CAB LIVE</div>`,
        iconAnchor: [32, 14],
      });
      L.marker([replayMarker.lat, replayMarker.lng], { icon }).addTo(group);
      boundsCoords.push([replayMarker.lat, replayMarker.lng]);
    }

    if (!hasFittedRef.current && boundsCoords.length > 0) {
      hasFittedRef.current = true;
      if (boundsCoords.length === 1) {
        map.setView(boundsCoords[0], defaultZoom);
      } else {
        map.fitBounds(L.latLngBounds(boundsCoords), { padding: [36, 36], maxZoom: 15 });
      }
    }
  }, [
    cabMarkers,
    stopMarkers,
    siteMarker,
    plannedPath,
    recordedPath,
    replayMarker,
    geofences,
    selectedMarkerId,
    onSelectMarker,
    defaultZoom,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusKey || !focusPoints || focusPoints.length === 0) return;
    if (lastFocusKeyRef.current === focusKey) return;
    lastFocusKeyRef.current = focusKey;
    hasFittedRef.current = true;
    if (focusPoints.length === 1) {
      map.setView([focusPoints[0].lat, focusPoints[0].lng], Math.max(defaultZoom, 12));
    } else {
      map.fitBounds(
        L.latLngBounds(focusPoints.map((p) => [p.lat, p.lng] as [number, number])),
        { padding: [40, 40], maxZoom: 14 }
      );
    }
  }, [focusKey, focusPoints, defaultZoom]);

  return <div ref={containerRef} className={`w-full ${heightClass}`} />;
};

export const DualMapViewport: React.FC<DualMapViewportProps> = ({
  cabMarkers = [],
  stopMarkers = [],
  siteMarker = null,
  plannedPath = [],
  recordedPath = [],
  replayMarker = null,
  geofences = [],
  selectedMarkerId = null,
  onSelectMarker,
  focusPoints,
  focusKey,
  heightClass = 'h-72',
  defaultZoom = 12,
  preferLeaflet = false,
  showEngineBadge = true,
}) => {
  const [quotaFallback, setQuotaFallback] = useState(false);
  const [manualOsmToggle, setManualOsmToggle] = useState(preferLeaflet);

  useEffect(() => {
    const onQuota = () => setQuotaFallback(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  const useLeaflet = !MAPS_KEY_CONFIGURED || quotaFallback || manualOsmToggle;

  const fitPoints = useMemo(() => {
    const pts: Array<{ lat: number; lng: number }> = [];
    cabMarkers.forEach((c) => pts.push({ lat: c.lat, lng: c.lng }));
    stopMarkers.forEach((s) => pts.push({ lat: s.lat, lng: s.lng }));
    if (siteMarker) pts.push({ lat: siteMarker.lat, lng: siteMarker.lng });
    plannedPath.forEach((p) => pts.push(p));
    recordedPath.forEach((p) => pts.push(p));
    if (replayMarker) pts.push({ lat: replayMarker.lat, lng: replayMarker.lng });
    return pts;
  }, [cabMarkers, stopMarkers, siteMarker, plannedPath, recordedPath, replayMarker]);

  const center = useMemo(() => {
    if (selectedMarkerId) {
      const match = cabMarkers.find((m) => m.id === selectedMarkerId);
      if (match) return { lat: match.lat, lng: match.lng };
    }
    if (replayMarker) return { lat: replayMarker.lat, lng: replayMarker.lng };
    if (fitPoints.length > 0) return fitPoints[0];
    return { ...getDefaultLocation().center };
  }, [selectedMarkerId, cabMarkers, replayMarker, fitPoints]);

  const fitPointsKey = useMemo(
    () =>
      `${cabMarkers.length}-${stopMarkers.length}-${siteMarker?.label ?? ''}-${plannedPath.length}-${recordedPath.length}`,
    [cabMarkers.length, stopMarkers.length, siteMarker?.label, plannedPath.length, recordedPath.length]
  );

  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
      {showEngineBadge && (
        <div className="absolute right-2.5 top-2.5 z-[400] flex items-center gap-1.5">
          <span className="rounded bg-white/95 px-2 py-0.5 text-[10px] font-semibold text-slate-700 shadow-sm border border-slate-200">
            {useLeaflet ? 'OpenStreetMap (Leaflet)' : 'Google Maps Live'}
          </span>
          {MAPS_KEY_CONFIGURED && !quotaFallback && (
            <button
              type="button"
              onClick={() => setManualOsmToggle((v) => !v)}
              className="rounded bg-slate-900/90 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-slate-800 shadow-sm"
            >
              {useLeaflet ? 'Switch to Google' : 'Switch to OSM'}
            </button>
          )}
        </div>
      )}

      {useLeaflet ? (
        <LeafletViewport
          center={center}
          defaultZoom={defaultZoom}
          cabMarkers={cabMarkers}
          stopMarkers={stopMarkers}
          siteMarker={siteMarker}
          plannedPath={plannedPath}
          recordedPath={recordedPath}
          replayMarker={replayMarker}
          geofences={geofences}
          selectedMarkerId={selectedMarkerId}
          onSelectMarker={onSelectMarker}
          focusPoints={focusPoints}
          focusKey={focusKey}
          heightClass={heightClass}
        />
      ) : (
        <div className={`w-full ${heightClass}`}>
          <GoogleMap
            defaultCenter={center}
            center={selectedMarkerId ? center : undefined}
            defaultZoom={defaultZoom}
            mapId="fleetops-live-map"
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            gestureHandling="greedy"
          >
            <GoogleMapOverlayLayer
              plannedPath={plannedPath}
              recordedPath={recordedPath}
              geofences={geofences}
              fitPointsKey={fitPointsKey}
              fitPoints={fitPoints}
              focusPoints={focusPoints}
              focusKey={focusKey}
            />

            {siteMarker && (
              <AdvancedMarker
                position={{ lat: siteMarker.lat, lng: siteMarker.lng }}
                title={`Site: ${siteMarker.label}`}
              >
                <Pin background="#0f766e" borderColor="#ffffff" glyphColor="#ffffff" />
              </AdvancedMarker>
            )}

            {stopMarkers.map((st) => {
              const bg =
                st.status === 'Boarded'
                  ? '#059669'
                  : st.status === 'No-show'
                  ? '#dc2626'
                  : '#0d9488';
              return (
                <AdvancedMarker
                  key={st.id}
                  position={{ lat: st.lat, lng: st.lng }}
                  title={`#${st.sequence} ${st.label}`}
                >
                  <Pin
                    background={bg}
                    borderColor="#ffffff"
                    glyphColor="#ffffff"
                    glyph={String(st.sequence)}
                  />
                </AdvancedMarker>
              );
            })}

            {cabMarkers.map((cab) => {
              const color = statusMarkerHex(cab.status);
              const isSelected = selectedMarkerId === cab.id;
              const isFree = cab.status === 'FREE';
              const isSos = cab.status === 'SOS';
              return (
                <AdvancedMarker
                  key={cab.id}
                  position={{ lat: cab.lat, lng: cab.lng }}
                  title={`${cab.regNo} (${cab.status})`}
                  onClick={() => onSelectMarker?.(cab.id)}
                >
                  <div className="relative inline-flex items-center">
                    {(isFree || isSos) && (
                      <span
                        className={`absolute -inset-1 rounded-md animate-ping opacity-45 ${
                          isSos ? 'bg-red-500' : 'bg-emerald-400'
                        }`}
                      />
                    )}
                    <div
                      className={`relative rounded-md px-2 py-0.5 text-[10px] font-bold text-white shadow-md border-2 border-white whitespace-nowrap cursor-pointer ${
                        isSelected ? 'ring-2 ring-slate-900 scale-105' : ''
                      }`}
                      style={{ backgroundColor: color }}
                    >
                      {cab.regNo}
                      {cab.driverName ? ` · ${cab.driverName.split(' ')[0]}` : ''}
                    </div>
                  </div>
                </AdvancedMarker>
              );
            })}

            {replayMarker && (
              <AdvancedMarker
                position={{ lat: replayMarker.lat, lng: replayMarker.lng }}
                title={replayMarker.label || 'Replay Vehicle'}
              >
                <div className="rounded-full bg-slate-900 px-2.5 py-1 text-[10px] font-bold text-emerald-300 border-2 border-emerald-400 shadow-lg whitespace-nowrap">
                  CAB REPLAY
                </div>
              </AdvancedMarker>
            )}
          </GoogleMap>
        </div>
      )}
    </div>
  );
};
