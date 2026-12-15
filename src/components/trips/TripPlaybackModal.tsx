import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  FlaskConical,
  Pause,
  Play,
  RotateCcw,
  Route,
  X,
} from 'lucide-react';
import { DualMapViewport } from '../maps/DualMapViewport';
import {
  buildPlannedWaypoints,
  computeGpsKmFromTrackPoints,
  evaluateTripKmVariance,
  loadTripTrackPoints,
  runInstantSimulatedTripGps,
} from '../../services/tracking.service';
import type { SiteRecord } from '../../types/masters';
import type { RosterConfigRecord, TrackPointSample, TripRecord } from '../../types/roster';

interface TripPlaybackModalProps {
  trip: TripRecord;
  site?: SiteRecord | null;
  config?: RosterConfigRecord | null;
  actorUid?: string;
  onClose: () => void;
  onSimulated?: () => Promise<void> | void;
}

export const TripPlaybackModal: React.FC<TripPlaybackModalProps> = ({
  trip,
  site,
  config,
  actorUid,
  onClose,
  onSimulated,
}) => {
  const [loading, setLoading] = useState(true);
  const [samples, setSamples] = useState<TrackPointSample[]>([]);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 2 | 5 | 10>(2);
  const [simulating, setSimulating] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fetchPoints = async () => {
    setLoading(true);
    try {
      const pts = await loadTripTrackPoints(trip.id);
      setSamples(pts);
      setCursor(0);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchPoints();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip.id]);

  const metrics = useMemo(() => computeGpsKmFromTrackPoints(samples), [samples]);
  const cleaned = metrics.cleanedPoints;

  useEffect(() => {
    if (!playing || cleaned.length <= 1) return;
    const intervalMs = Math.max(120, Math.round(900 / speedMultiplier));
    const timer = window.setInterval(() => {
      setCursor((prev) => {
        if (prev >= cleaned.length - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [playing, speedMultiplier, cleaned.length]);

  const currentPoint = cleaned[cursor] ?? cleaned[0] ?? null;

  const plannedPath = useMemo(() => {
    return buildPlannedWaypoints(trip, site).map((w) => ({ lat: w.lat, lng: w.lng }));
  }, [trip, site]);

  const stopMarkers = useMemo(
    () =>
      trip.stops
        .filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number')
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

  const siteMarker = useMemo(() => {
    if (!site || typeof site.lat !== 'number' || typeof site.lng !== 'number') return null;
    return {
      lat: Number(site.lat),
      lng: Number(site.lng),
      label: site.name,
      radiusM: site.rules?.geofenceRadiusMeters ?? config?.geofenceRadiusM ?? 100,
    };
  }, [site, config]);

  const odoKm =
    typeof trip.startOdometer === 'number' &&
    typeof trip.endOdometer === 'number' &&
    trip.endOdometer >= trip.startOdometer
      ? Number((trip.endOdometer - trip.startOdometer).toFixed(1))
      : trip.actualKm ?? null;

  const varianceAudit = useMemo(
    () =>
      evaluateTripKmVariance({
        gpsKm: metrics.gpsKm ?? trip.gpsKm ?? null,
        plannedKm: trip.totalKm ?? null,
        odometerKm: odoKm,
        thresholdPct: config?.kmVarianceThresholdPct ?? 10,
      }),
    [metrics.gpsKm, trip.gpsKm, trip.totalKm, odoKm, config?.kmVarianceThresholdPct]
  );

  const handleSimulateGps = async () => {
    if (!actorUid) return;
    setSimulating(true);
    setStatusMessage(null);
    try {
      const res = await runInstantSimulatedTripGps({
        actorUid,
        trip,
        site,
        config,
        injectSpeedOrDeviationAlert: true,
      });
      await fetchPoints();
      await onSimulated?.();
      setStatusMessage(
        `Simulated ${res.pointsWritten} GPS points (${res.gpsKm ?? 0} km).`
      );
      setPlaying(true);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      setSimulating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[92vh] overflow-hidden flex flex-col">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Route className="w-4 h-4 text-emerald-600" />
              Trip Route Replay &amp; GPS Audit — {trip.routeCode ?? trip.routeId}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {trip.date} · {trip.vehicleRegNo || 'Unassigned'} · {trip.driverName || 'No Driver'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {actorUid && (
              <button
                type="button"
                disabled={simulating}
                onClick={() => void handleSimulateGps()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
              >
                <FlaskConical className="w-3.5 h-3.5" />
                {simulating ? 'Simulating...' : 'Simulate GPS'}
              </button>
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
          {statusMessage && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {statusMessage}
            </div>
          )}

          {/* GPS vs Planned vs Odometer Audit Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-slate-500">Planned Route Km</div>
              <div className="text-sm font-bold text-slate-900 font-mono tabular-nums mt-0.5">
                {trip.totalKm != null ? `${trip.totalKm.toFixed(1)} km` : '—'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-slate-500">GPS Calculated Km</div>
              <div className="text-sm font-bold text-emerald-700 font-mono tabular-nums mt-0.5">
                {varianceAudit.gpsStatus === 'GPS_NOT_AVAILABLE'
                  ? 'GPS Not Available'
                  : `${(metrics.gpsKm ?? trip.gpsKm ?? 0).toFixed(1)} km`}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-slate-500">Odometer / Actual Km</div>
              <div className="text-sm font-bold text-slate-900 font-mono tabular-nums mt-0.5">
                {odoKm != null ? `${odoKm.toFixed(1)} km` : '—'}
              </div>
            </div>
            <div
              className={`rounded-lg border p-3 ${
                varianceAudit.kmVarianceFlagged
                  ? 'border-amber-300 bg-amber-50'
                  : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div className="text-slate-500">Max Distance Variance</div>
              <div
                className={`text-sm font-bold font-mono tabular-nums mt-0.5 flex items-center gap-1 ${
                  varianceAudit.kmVarianceFlagged ? 'text-amber-800' : 'text-slate-900'
                }`}
              >
                {varianceAudit.kmVarianceFlagged && (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                )}
                {varianceAudit.kmVariancePct != null
                  ? `${varianceAudit.kmVariancePct.toFixed(1)}%`
                  : varianceAudit.gpsStatus === 'GPS_NOT_AVAILABLE'
                  ? 'Manual Check Req.'
                  : '0.0%'}
              </div>
            </div>
          </div>

          {/* Map Viewport */}
          <DualMapViewport
            plannedPath={plannedPath}
            recordedPath={cleaned.slice(0, cursor + 1).map((p) => ({ lat: p.lat, lng: p.lng }))}
            stopMarkers={stopMarkers}
            siteMarker={siteMarker}
            replayMarker={
              currentPoint
                ? {
                    lat: currentPoint.lat,
                    lng: currentPoint.lng,
                    label: `${currentPoint.speedKmph} km/h`,
                    heading: currentPoint.heading,
                  }
                : null
            }
            heightClass="h-80"
          />

          {/* Playback Scrubber & Controls */}
          {loading ? (
            <div className="text-xs text-slate-500 text-center py-4">
              Loading recorded GPS chunks...
            </div>
          ) : cleaned.length === 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex items-center justify-between gap-3">
              <span>
                No GPS track points recorded for this trip yet (status: GPS Not Available). Use
                &ldquo;Simulate GPS&rdquo; above to generate sample route points for testing.
              </span>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (cursor >= cleaned.length - 1) setCursor(0);
                      setPlaying((v) => !v);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {playing ? 'Pause' : 'Play'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setCursor(0);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset
                  </button>
                  <div className="flex items-center gap-1 ml-1">
                    {([1, 2, 5, 10] as const).map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => setSpeedMultiplier(spd)}
                        className={`px-2 py-1 rounded text-[11px] font-mono font-semibold ${
                          speedMultiplier === spd
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>
                </div>

                {currentPoint && (
                  <div className="flex items-center gap-4 text-xs font-mono tabular-nums text-slate-700">
                    <span>Time: {currentPoint.timestamp.replace('T', ' ').slice(11, 19)}</span>
                    <span>Speed: {currentPoint.speedKmph} km/h</span>
                    <span>
                      Point {cursor + 1}/{cleaned.length}
                    </span>
                  </div>
                )}
              </div>

              <input
                type="range"
                min={0}
                max={Math.max(0, cleaned.length - 1)}
                value={cursor}
                onChange={(e) => {
                  setPlaying(false);
                  setCursor(Number(e.target.value));
                }}
                className="w-full accent-emerald-600"
              />

              <div className="text-[11px] text-slate-500 flex flex-wrap justify-between gap-2">
                <span>
                  Cleaned samples: {cleaned.length} (filtered {metrics.discardedLowAccuracy} low-accuracy &gt;50m,{' '}
                  {metrics.discardedJumps} speed spikes &gt;180 km/h)
                </span>
                <span>Green line: Recorded GPS · Dashed indigo: Planned path</span>
              </div>
            </div>
          )}

          {/* Driver Events Timeline */}
          {trip.driverEvents && trip.driverEvents.length > 0 && (
            <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Recorded Driver Events ({trip.driverEvents.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto text-xs">
                {trip.driverEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5"
                  >
                    <span className="font-medium text-slate-800 truncate">{ev.label}</span>
                    <span className="font-mono text-[11px] text-slate-500 shrink-0">
                      {ev.timestamp.replace('T', ' ').slice(11, 19)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
