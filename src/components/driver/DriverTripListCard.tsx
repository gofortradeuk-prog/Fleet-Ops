import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Clock,
  MapPin,
  Shield,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type { TripRecord } from '../../types/roster';

interface DriverTripListCardProps {
  trip: TripRecord;
  clientName: string;
  siteName: string;
  shiftName: string;
  busy: boolean;
  onAccept: (trip: TripRecord) => Promise<void>;
  onReject: (trip: TripRecord, reason: string) => Promise<void>;
  onOpenTrip: (trip: TripRecord) => void;
  onTimeoutEscalate?: (trip: TripRecord) => Promise<void>;
}

export const DriverTripListCard: React.FC<DriverTripListCardProps> = ({
  trip,
  clientName,
  siteName,
  shiftName,
  busy,
  onAccept,
  onReject,
  onOpenTrip,
  onTimeoutEscalate,
}) => {
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [remainingSec, setRemainingSec] = useState<number | null>(null);
  const escalatedRef = useRef<boolean>(false);

  const isTerminal =
    trip.status === 'Completed' || trip.status === 'Cancelled' || trip.status === 'No-show';
  const isAcceptedOrActive =
    Boolean(trip.driverAcceptedAt) ||
    trip.status === 'Dispatched' ||
    trip.status === 'In Progress' ||
    isTerminal;
  const needsResponse = !isAcceptedOrActive && !isTerminal;

  useEffect(() => {
    if (!needsResponse || !trip.driverAcceptDeadlineAt) {
      setRemainingSec(null);
      return;
    }

    const computeRemaining = () => {
      const diff = Math.floor(
        (new Date(trip.driverAcceptDeadlineAt!).getTime() - Date.now()) / 1000
      );
      setRemainingSec(diff);
      if (diff <= 0 && !escalatedRef.current && onTimeoutEscalate) {
        escalatedRef.current = true;
        void onTimeoutEscalate(trip);
      }
    };

    computeRemaining();
    const t = window.setInterval(computeRemaining, 1000);
    return () => window.clearInterval(t);
  }, [needsResponse, onTimeoutEscalate, trip]);

  const formatCountdown = (sec: number): string => {
    if (sec <= 0) return 'SLA Expired';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const guardRequired = Boolean(trip.guard?.required || trip.escortNeeded);

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectReason.trim()) return;
    await onReject(trip, rejectReason.trim());
    setRejectModalOpen(false);
    setRejectReason('');
  };

  return (
    <>
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-base font-bold text-slate-900">
                {trip.routeCode || trip.routeId}
              </span>
              <span className="text-xs font-mono font-semibold text-indigo-700">
                {trip.direction}
              </span>
              {needsResponse && trip.supervisorAllocAt && (
                <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-600 text-white">
                  Control Desk Push
                </span>
              )}
            </div>
            <div className="text-xs text-slate-600 mt-0.5">
              {clientName} · {siteName}
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
              {trip.shiftTime || shiftName}
            </div>
            <div className="text-[11px] font-mono text-slate-500">{trip.date}</div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-xs bg-slate-50 rounded-xl p-2.5 border border-slate-100">
          <div className="flex items-center gap-1.5 text-slate-700">
            <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="font-mono font-semibold tabular-nums">{trip.stops.length} pax</span>
          </div>
          <div className="flex items-center gap-1.5 text-slate-700">
            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="font-mono font-semibold tabular-nums">
              {trip.actualKm ?? trip.totalKm ?? 0} km
            </span>
          </div>
          <div className="text-right font-semibold text-slate-800 truncate">{trip.status}</div>
        </div>

        {guardRequired && (
          <div className="flex items-center gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-900">
            <Shield className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              Guard Required
              {trip.guard?.guardName ? `: ${trip.guard.guardName}` : ''}
            </span>
          </div>
        )}

        {needsResponse ? (
          <div className="space-y-2.5 pt-1">
            {remainingSec !== null && (
              <div
                className={`flex items-center justify-between text-xs font-semibold px-3 py-1.5 rounded-lg ${
                  remainingSec <= 300
                    ? 'bg-rose-50 text-rose-700 border border-rose-200'
                    : 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  Accept within SLA
                </span>
                <span className="font-mono tabular-nums">{formatCountdown(remainingSec)}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => setRejectModalOpen(true)}
                className="min-h-[48px] rounded-xl border border-rose-300 bg-rose-50 text-rose-800 text-sm font-bold inline-flex items-center justify-center gap-1.5 hover:bg-rose-100 disabled:opacity-50"
              >
                <XCircle className="w-4 h-4" />
                Reject
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onAccept(trip)}
                className="min-h-[48px] rounded-xl bg-emerald-600 text-white text-sm font-bold inline-flex items-center justify-center gap-1.5 hover:bg-emerald-700 disabled:opacity-50"
              >
                <Check className="w-4 h-4" />
                Accept
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onOpenTrip(trip)}
            className={`w-full min-h-[48px] rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 transition ${
              trip.status === 'In Progress'
                ? 'bg-sky-600 text-white hover:bg-sky-700'
                : isTerminal
                ? 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                : 'bg-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            <span>
              {trip.status === 'In Progress'
                ? 'Continue Active Trip'
                : isTerminal
                ? 'View Completed Trip'
                : 'Open Trip & Start'}
            </span>
            <ArrowRight className="w-4 h-4" />
          </button>
        )}
      </div>

      {rejectModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleRejectSubmit(e)}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Reject Trip Allocation</h3>
              <button
                type="button"
                onClick={() => setRejectModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Trip <strong>{trip.routeCode || trip.routeId}</strong> will be returned to your vendor
              for immediate re-allocation.
            </p>
            <div className="flex flex-wrap gap-2">
              {['Vehicle breakdown', 'Personal emergency', 'Previous trip delayed', 'Health issue'].map(
                (preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRejectReason(preset)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {preset}
                  </button>
                )
              )}
            </div>
            <textarea
              rows={3}
              required
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Enter reason for rejecting trip..."
              className="w-full rounded-xl border border-slate-300 p-3 text-sm"
            />
            <button
              type="submit"
              disabled={busy || !rejectReason.trim()}
              className="w-full min-h-[48px] rounded-xl bg-rose-600 text-white text-sm font-bold disabled:opacity-50"
            >
              Confirm Rejection
            </button>
          </form>
        </div>
      )}
    </>
  );
};
