import React, { useMemo, useState } from 'react';
import {
  Activity,
  Check,
  FlaskConical,
  MapPin,
  Radio,
  Route,
  Share2,
  X,
} from 'lucide-react';
import { DualMapViewport } from '../maps/DualMapViewport';
import { TripPlaybackModal } from './TripPlaybackModal';
import {
  buildPlannedWaypoints,
  createOrGetTripShareLink,
  runInstantSimulatedTripGps,
} from '../../services/tracking.service';
import type { UserRecord } from '../../types/auth';
import type { SiteRecord } from '../../types/masters';
import type { RosterConfigRecord, TripRecord } from '../../types/roster';

interface TripLiveMapDrawerProps {
  trip: TripRecord;
  siteLat?: number;
  siteLng?: number;
  siteName: string;
  site?: SiteRecord | null;
  config?: RosterConfigRecord | null;
  currentUser?: UserRecord | null;
  onClose: () => void;
  onRefresh?: () => Promise<void> | void;
}

export const TripLiveMapDrawer: React.FC<TripLiveMapDrawerProps> = ({
  trip,
  siteLat,
  siteLng,
  siteName,
  site,
  config,
  currentUser,
  onClose,
  onRefresh,
}) => {
  const [showPlayback, setShowPlayback] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(
    trip.activeShareToken && typeof window !== 'undefined'
      ? `${window.location.origin}/track/${trip.activeShareToken}`
      : null
  );
  const [copied, setCopied] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loc = trip.liveLocation;
  const hasDriverCoords =
    loc &&
    typeof loc.lat === 'number' &&
    typeof loc.lng === 'number' &&
    Number.isFinite(loc.lat) &&
    Number.isFinite(loc.lng);

  const effectiveSite: SiteRecord | null = useMemo(() => {
    if (site) return site;
    if (typeof siteLat === 'number' && typeof siteLng === 'number' && siteLat !== 0 && siteLng !== 0) {
      return {
        id: trip.siteId,
        clientId: trip.clientId,
        name: siteName,
        address: siteName,
        lat: siteLat,
        lng: siteLng,
        zoneId: '',
        shiftIds: [],
        rules: {
          escortMandatoryNight: false,
          femaleLastDropGuard: false,
          otpBoardingRequired: false,
          geofenceRadiusMeters: config?.geofenceRadiusM ?? 100,
        },
        status: 'active',
        isActive: true,
        isDeleted: false,
        createdBy: 'system',
        updatedBy: 'system',
        createdAt: null,
        updatedAt: null,
      };
    }
    return null;
  }, [site, siteLat, siteLng, siteName, trip.siteId, trip.clientId, config?.geofenceRadiusM]);

  const stopMarkers = useMemo(
    () =>
      trip.stops
        .filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number' && s.lat !== 0 && s.lng !== 0)
        .map((s) => ({
          id: `${s.employeeDocId}_${s.sequence}`,
          sequence: s.sequence,
          lat: Number(s.lat),
          lng: Number(s.lng),
          label: s.employeeName,
          sublabel: s.plannedTime,
          status: s.boardingStatus,
        })),
    [trip.stops]
  );

  const cabMarkers = useMemo(() => {
    if (!hasDriverCoords) return [];
    return [
      {
        id: trip.vehicleId || trip.id,
        lat: loc.lat,
        lng: loc.lng,
        regNo: trip.vehicleRegNo || 'Cab',
        driverName: trip.driverName || undefined,
        status:
          (trip.driverEvents ?? []).some((e) => e.type === 'SOS')
            ? 'SOS'
            : trip.status === 'In Progress'
            ? 'On time'
            : 'Not started',
        heading: loc.heading,
        speedKmph: loc.speedKmph,
      },
    ];
  }, [hasDriverCoords, loc, trip]);

  const siteMarker = useMemo(() => {
    if (!effectiveSite || typeof effectiveSite.lat !== 'number' || typeof effectiveSite.lng !== 'number') {
      return null;
    }
    return {
      lat: effectiveSite.lat,
      lng: effectiveSite.lng,
      label: siteName,
      radiusM: effectiveSite.rules?.geofenceRadiusMeters ?? config?.geofenceRadiusM ?? 100,
    };
  }, [effectiveSite, siteName, config?.geofenceRadiusM]);

  const plannedPath = useMemo(
    () => buildPlannedWaypoints(trip, effectiveSite).map((w) => ({ lat: w.lat, lng: w.lng })),
    [trip, effectiveSite]
  );

  const geofences = useMemo(() => {
    const r = config?.geofenceRadiusM ?? 100;
    const list = stopMarkers.map((s) => ({ lat: s.lat, lng: s.lng, radiusM: r, color: '#4f46e5' }));
    if (siteMarker) {
      list.push({
        lat: siteMarker.lat,
        lng: siteMarker.lng,
        radiusM: siteMarker.radiusM ?? r,
        color: '#059669',
      });
    }
    return list;
  }, [stopMarkers, siteMarker, config?.geofenceRadiusM]);

  const handleShareLink = async () => {
    if (!currentUser) return;
    setSharing(true);
    setNotice(null);
    try {
      const rec = await createOrGetTripShareLink({
        currentUser,
        trip,
        siteName,
      });
      const fullUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}/track/${rec.token}`
          : `/track/${rec.token}`;
      setShareUrl(fullUrl);
      try {
        await navigator.clipboard.writeText(fullUrl);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2500);
      } catch {
        // Clipboard permission optional
      }
      await onRefresh?.();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to generate share link.');
    } finally {
      setSharing(false);
    }
  };

  const handleSimulateGps = async () => {
    if (!currentUser?.uid) return;
    setSimulating(true);
    setNotice(null);
    try {
      const res = await runInstantSimulatedTripGps({
        actorUid: currentUser.uid,
        trip,
        site: effectiveSite,
        config,
        injectSpeedOrDeviationAlert: true,
      });
      setNotice(
        `Simulated ${res.pointsWritten} GPS points (${res.gpsKm ?? 0} km). Click Replay to animate.`
      );
      await onRefresh?.();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      setSimulating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex justify-end">
      <div className="bg-white w-full max-w-2xl h-full border-l border-slate-200 shadow-2xl flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Radio className="w-4 h-4 text-emerald-600" />
              Live Driver Telemetry — {trip.routeCode ?? trip.routeId}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {trip.driverName || 'No Driver Assigned'} · {trip.vehicleRegNo || 'Unassigned Cab'}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowPlayback(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Route className="w-3.5 h-3.5 text-emerald-600" />
              Replay
            </button>
            {currentUser && (
              <>
                <button
                  type="button"
                  disabled={sharing}
                  onClick={() => void handleShareLink()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Share2 className="w-3.5 h-3.5 text-blue-600" />
                  )}
                  {copied ? 'Copied Link' : sharing ? 'Creating...' : 'Track My Cab Link'}
                </button>
                <button
                  type="button"
                  disabled={simulating}
                  onClick={() => void handleSimulateGps()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                >
                  <FlaskConical className="w-3.5 h-3.5" />
                  {simulating ? 'Simulating...' : 'Simulate GPS'}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {notice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {notice}
            </div>
          )}

          {shareUrl && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900 flex items-center justify-between gap-2">
              <div className="truncate">
                <span className="font-semibold">Employee Track Link (Zero Phone PII): </span>
                <span className="font-mono">{shareUrl}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(shareUrl).catch(() => undefined);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 2000);
                }}
                className="shrink-0 rounded bg-blue-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-800"
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}

          {/* Status Strip */}
          <div className="grid grid-cols-4 gap-3 text-xs border border-slate-200 rounded-lg p-3 bg-slate-50">
            <div>
              <div className="text-slate-500">App Status</div>
              <div className="font-semibold text-slate-900 mt-0.5 font-mono">
                {trip.driverAppStatus ?? 'OFFLINE'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Speed</div>
              <div className="font-semibold text-slate-900 mt-0.5 font-mono tabular-nums">
                {loc?.speedKmph != null ? `${loc.speedKmph} km/h` : '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">GPS Distance</div>
              <div className="font-semibold text-slate-900 mt-0.5 font-mono tabular-nums">
                {trip.gpsStatus === 'GPS_NOT_AVAILABLE'
                  ? 'N/A'
                  : trip.gpsKm != null
                  ? `${trip.gpsKm.toFixed(1)} km`
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Last Ping</div>
              <div className="font-semibold text-slate-900 mt-0.5 font-mono tabular-nums">
                {loc?.updatedAt ? loc.updatedAt.replace('T', ' ').slice(11, 19) : 'Waiting'}
              </div>
            </div>
          </div>

          {/* Dual Engine Map */}
          <div className="space-y-1.5">
            <DualMapViewport
              cabMarkers={cabMarkers}
              stopMarkers={stopMarkers}
              siteMarker={siteMarker}
              plannedPath={plannedPath}
              geofences={geofences}
              heightClass="h-80"
            />
            <div className="px-1 flex items-center justify-between text-[11px] text-slate-500">
              <span className="flex items-center gap-1 font-mono tabular-nums">
                <MapPin className="w-3 h-3" />
                {hasDriverCoords
                  ? `Driver GPS: ${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`
                  : `Centered on ${siteName}`}
              </span>
              <span>{trip.stops.length} planned stops · geofence circles shown</span>
            </div>
          </div>

          {/* Driver App Events */}
          <div className="border border-slate-200 rounded-lg p-3.5 space-y-2.5">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5" />
              Driver App Events ({trip.driverEvents?.length ?? 0})
            </div>
            {!trip.driverEvents || trip.driverEvents.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No Driver Mobile App events recorded yet. Events pushed by the Driver App (Check-in,
                Arrived at stop, Boarded, SOS, Completed) appear here live.
              </p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {trip.driverEvents
                  .slice()
                  .reverse()
                  .map((ev) => (
                    <div
                      key={ev.id}
                      className="flex items-start justify-between gap-3 border-b border-slate-100 pb-2 last:border-0 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-slate-900">{ev.label}</div>
                        {ev.note && <div className="text-slate-600 mt-0.5">{ev.note}</div>}
                      </div>
                      <span className="font-mono text-[11px] text-slate-400 shrink-0">
                        {ev.timestamp.replace('T', ' ').slice(11, 19)}
                      </span>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {showPlayback && (
        <TripPlaybackModal
          trip={trip}
          site={effectiveSite}
          config={config}
          actorUid={currentUser?.uid ?? undefined}
          onClose={() => setShowPlayback(false)}
          onSimulated={onRefresh}
        />
      )}
    </div>
  );
};
