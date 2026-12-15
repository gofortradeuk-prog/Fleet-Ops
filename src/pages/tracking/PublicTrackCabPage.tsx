import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Car,
  Clock,
  Gauge,
  MapPin,
  Navigation,
  ShieldCheck,
} from 'lucide-react';
import { useParams } from 'react-router-dom';
import { DualMapViewport } from '../../components/maps/DualMapViewport';
import {
  loadPublicTrackingLink,
  subscribePublicTrackingLink,
} from '../../services/tracking.service';
import type { TrackingLinkRecord } from '../../types/roster';

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'On time':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'Delayed':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'SOS':
      return 'bg-red-50 text-red-800 border-red-300';
    case 'No signal':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export const PublicTrackCabPage: React.FC = () => {
  const { token = '' } = useParams<{ token: string }>();
  const [loading, setLoading] = useState(true);
  const [record, setRecord] = useState<TrackingLinkRecord | null>(null);
  const [expired, setExpired] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void loadPublicTrackingLink(token).then((res) => {
      if (!active) return;
      setRecord(res.record);
      setExpired(res.expired);
      setLoading(false);
    });

    const unsub = subscribePublicTrackingLink(token, (res) => {
      if (!active) return;
      setRecord(res.record);
      setExpired(res.expired);
      setLoading(false);
    });

    return () => {
      active = false;
      unsub();
    };
  }, [token]);

  const remainingText = useMemo(() => {
    if (!record) return '';
    const diffMs = Math.max(0, record.expiresAtMs - nowMs);
    const hrs = Math.floor(diffMs / 3600_000);
    const mins = Math.floor((diffMs % 3600_000) / 60_000);
    return `${hrs}h ${mins}m remaining`;
  }, [record, nowMs]);

  const cabMarkers = useMemo(() => {
    if (!record || typeof record.lat !== 'number' || typeof record.lng !== 'number') {
      return [];
    }
    return [
      {
        id: record.vehicleRegNo,
        lat: record.lat,
        lng: record.lng,
        regNo: record.vehicleRegNo,
        driverName: record.driverFirstName,
        status: record.status,
        heading: record.heading ?? undefined,
        speedKmph: record.speedKmph ?? undefined,
      },
    ];
  }, [record]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 max-w-md w-full text-center space-y-2 shadow-sm">
          <Navigation className="w-7 h-7 text-blue-600 mx-auto animate-pulse" />
          <p className="text-sm font-semibold text-slate-900">Loading live cab location...</p>
          <p className="text-xs text-slate-500">Connecting to live trip feed.</p>
        </div>
      </div>
    );
  }

  if (expired || !record) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 max-w-md w-full text-center space-y-3 shadow-sm">
          <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">
            Tracking link expired or unavailable
          </h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            This live cab tracking link is no longer active because the trip has ended or its
            security window elapsed. Please contact your transport coordinator if you need an
            updated link.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="bg-slate-950 text-white px-4 py-3.5 border-b border-slate-800">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center font-bold text-xs shrink-0">
              FO
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">
                Track My Cab · {record.vehicleRegNo}
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {record.routeCode} · {record.siteName} ({record.direction})
              </div>
            </div>
          </div>

          <span
            className={`shrink-0 inline-flex items-center px-2.5 py-1 rounded border text-xs font-semibold ${statusBadgeClass(
              record.status
            )}`}
          >
            {record.status}
          </span>
        </div>
      </header>

      <main className="max-w-3xl mx-auto p-4 space-y-4">
        {/* Privacy Guarantee Notice */}
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            Privacy-protected live cab view (passenger details &amp; phone numbers hidden)
          </span>
          <span className="font-mono tabular-nums text-[11px] text-emerald-800 shrink-0">
            {remainingText}
          </span>
        </div>

        {/* Live Telemetry Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-slate-500 flex items-center gap-1">
              <Car className="w-3.5 h-3.5" />
              Cab &amp; Driver
            </div>
            <div className="text-sm font-bold text-slate-900 font-mono mt-1">
              {record.vehicleRegNo}
            </div>
            <div className="text-[11px] text-slate-600 mt-0.5">
              Driver: {record.driverFirstName}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-slate-500 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              Estimated Arrival
            </div>
            <div className="text-sm font-bold text-emerald-700 font-mono tabular-nums mt-1">
              {record.etaMin != null ? `${record.etaMin} min` : 'Updating'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">Live ETA</div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-slate-500 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5" />
              Next Stop Area
            </div>
            <div className="text-sm font-bold text-slate-900 mt-1 truncate">
              {record.nextStopArea}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">{record.direction}</div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-slate-500 flex items-center gap-1">
              <Gauge className="w-3.5 h-3.5" />
              Current Speed
            </div>
            <div className="text-sm font-bold text-slate-900 font-mono tabular-nums mt-1">
              {record.speedKmph} km/h
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">Live telemetry</div>
          </div>
        </div>

        {/* Map */}
        <div className="bg-white border border-slate-200 rounded-xl p-2">
          {cabMarkers.length > 0 ? (
            <DualMapViewport
              cabMarkers={cabMarkers}
              selectedMarkerId={record.vehicleRegNo}
              heightClass="h-[380px] sm:h-[440px]"
              defaultZoom={14}
            />
          ) : (
            <div className="h-[320px] flex flex-col items-center justify-center text-center p-6 bg-slate-50 rounded-lg border border-dashed border-slate-300">
              <Navigation className="w-8 h-8 text-slate-400 mb-2" />
              <p className="text-sm font-semibold text-slate-800">
                Waiting for first GPS ping from cab {record.vehicleRegNo}
              </p>
              <p className="text-xs text-slate-500 mt-1 max-w-sm">
                The map will automatically display the cab position as soon as the trip starts
                transmitting location updates.
              </p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
