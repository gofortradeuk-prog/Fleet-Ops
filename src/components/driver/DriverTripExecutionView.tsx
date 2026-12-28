import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Flag,
  FlaskConical,
  KeyRound,
  MapPin,
  Navigation,
  PhoneCall,
  Play,
  Radar,
  Shield,
  ShieldAlert,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import {
  buildGoogleMapsTripUrl,
  compressImageToDataUrl,
  getTodayIso,
  maskPassengerPhone,
  type DriverAlertIssueCategory,
} from '../../services/driverApp.service';
import type { GuardMode } from '../../types/guard';
import type {
  DriverChecklistState,
  RosterStop,
  TripGeofenceSuggestion,
  TripRecord,
} from '../../types/roster';

interface DriverTripExecutionViewProps {
  trip: TripRecord;
  clientName: string;
  siteName: string;
  shiftName: string;
  maxWaitMinAtPickup: number;
  busy: boolean;
  onBack: () => void;
  onStartTrip: (params: {
    trip: TripRecord;
    checklist: DriverChecklistState;
    startOdometer: number | null;
    startOdometerPhotoDataUrl: string | null;
    guardBoarded: boolean;
    guardNotBoardedNote?: string;
  }) => Promise<void>;
  onStopArrived: (trip: TripRecord, stopSequence: number) => Promise<void>;
  onStopCallAttempt: (trip: TripRecord, stopSequence: number) => Promise<void>;
  onStopBoarded: (trip: TripRecord, stopSequence: number, otpVerified: boolean) => Promise<void>;
  onStopDropped: (trip: TripRecord, stopSequence: number) => Promise<void>;
  onStopNoShow: (params: {
    trip: TripRecord;
    stopSequence: number;
    reason: string;
    photoDataUrl: string | null;
  }) => Promise<void>;
  onReachedDrop: (trip: TripRecord) => Promise<void>;
  onCompleteTrip: (params: {
    trip: TripRecord;
    endOdometer: number | null;
    tollAmount: number;
    parkingAmount: number;
    notes: string;
    endOdometerPhotoDataUrl: string | null;
    tollReceiptPhotoDataUrl: string | null;
  }) => Promise<void>;
  onSubmitIssue: (params: {
    trip: TripRecord;
    issueType: DriverAlertIssueCategory;
    description: string;
    photoDataUrl: string | null;
  }) => Promise<void>;
  geofencePrompt?: TripGeofenceSuggestion | null;
  onConfirmGeofence?: (suggestion: TripGeofenceSuggestion) => Promise<void>;
  onDismissGeofence?: (suggestion: TripGeofenceSuggestion) => void;
  onSimulateGps?: (trip: TripRecord) => Promise<void>;
  simulatingGps?: boolean;
  guardMode?: GuardMode;
  requireGuardBoardedConfirm?: boolean;
}

export const DriverTripExecutionView: React.FC<DriverTripExecutionViewProps> = ({
  trip,
  clientName,
  siteName,
  shiftName,
  maxWaitMinAtPickup,
  busy,
  onBack,
  onStartTrip,
  onStopArrived,
  onStopCallAttempt,
  onStopBoarded,
  onStopDropped,
  onStopNoShow,
  onReachedDrop,
  onCompleteTrip,
  onSubmitIssue,
  geofencePrompt,
  onConfirmGeofence,
  onDismissGeofence,
  onSimulateGps,
  simulatingGps,
  guardMode = 'MANUAL',
  requireGuardBoardedConfirm = false,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [photoBusy, setPhotoBusy] = useState(false);

  // Start Trip modal state
  const [startModalOpen, setStartModalOpen] = useState(false);
  const [vehicleClean, setVehicleClean] = useState(true);
  const [acWorking, setAcWorking] = useState(true);
  const [gpsOn, setGpsOn] = useState(true);
  const [docsCarried, setDocsCarried] = useState(true);
  const [startOdo, setStartOdo] = useState('');
  const [startOdoPhoto, setStartOdoPhoto] = useState<string | null>(null);
  const [guardBoarded, setGuardBoarded] = useState(true);
  const [guardIssueNote, setGuardIssueNote] = useState('');

  // OTP modal state
  const [otpStop, setOtpStop] = useState<RosterStop | null>(null);
  const [otpDigits, setOtpDigits] = useState('');
  const [otpError, setOtpError] = useState<string | null>(null);

  // No-Show modal state
  const [noShowStop, setNoShowStop] = useState<RosterStop | null>(null);
  const [noShowReason, setNoShowReason] = useState('Employee unreachable after wait window');
  const [noShowPhoto, setNoShowPhoto] = useState<string | null>(null);

  // Complete Trip modal state
  const [completeModalOpen, setCompleteModalOpen] = useState(false);
  const [endOdo, setEndOdo] = useState('');
  const [tollAmount, setTollAmount] = useState('0');
  const [parkingAmount, setParkingAmount] = useState('0');
  const [completionNotes, setCompletionNotes] = useState('');
  const [endOdoPhoto, setEndOdoPhoto] = useState<string | null>(null);
  const [tollPhoto, setTollPhoto] = useState<string | null>(null);

  // Issue Report modal state
  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [issueType, setIssueType] = useState<DriverAlertIssueCategory>('traffic');
  const [issueDesc, setIssueDesc] = useState('');
  const [issuePhoto, setIssuePhoto] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const isStarted = trip.status === 'In Progress' || trip.status === 'Completed';
  const isCompleted = trip.status === 'Completed' || trip.status === 'Cancelled' || trip.status === 'No-show';
  const guardRequired = Boolean(trip.guard?.required || trip.escortNeeded);
  const guardConfirmOptional = guardMode !== 'AUTO' && !requireGuardBoardedConfirm;

  const todayIso = getTodayIso();
  const canShowPhoneCall =
    !isCompleted && (trip.date === todayIso || trip.status === 'In Progress' || trip.status === 'Dispatched');

  const nextPendingStop = useMemo(
    () => trip.stops.find((s) => !s.boardingStatus || s.boardingStatus === 'Pending') ?? null,
    [trip.stops]
  );

  const allStopsHandled = trip.stops.every(
    (s) =>
      s.boardingStatus === 'Boarded' ||
      s.boardingStatus === 'Dropped' ||
      s.dropped ||
      s.boardingStatus === 'No-show' ||
      s.boardingStatus === 'Cancelled'
  );

  const reachedDropRecorded = (trip.driverEvents ?? []).some((e) => e.type === 'REACHED_DROP');

  const handlePhotoPick = async (
    file: File | undefined,
    setter: (dataUrl: string | null) => void
  ) => {
    if (!file) return;
    setPhotoBusy(true);
    try {
      const compressed = await compressImageToDataUrl(file, 960, 0.65);
      setter(compressed);
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleStartTripSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onStartTrip({
      trip,
      checklist: {
        vehicleClean,
        acWorking,
        gpsOn,
        docsCarried,
        completedAt: new Date().toISOString(),
      },
      startOdometer: startOdo.trim() ? Number(startOdo) : null,
      startOdometerPhotoDataUrl: startOdoPhoto,
      guardBoarded,
      guardNotBoardedNote: guardIssueNote.trim() || undefined,
    });
    setStartModalOpen(false);
  };

  const handleBoardTap = async (stop: RosterStop) => {
    if (trip.otpEnabled && stop.otp) {
      setOtpStop(stop);
      setOtpDigits('');
      setOtpError(null);
      return;
    }
    await onStopBoarded(trip, stop.sequence, false);
  };

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpStop) return;
    if (otpDigits.trim() !== String(otpStop.otp || '').trim()) {
      setOtpError('Incorrect 4-digit OTP. Ask employee to check their pass.');
      return;
    }
    await onStopBoarded(trip, otpStop.sequence, true);
    setOtpStop(null);
    setOtpDigits('');
  };

  const handleNoShowSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noShowStop) return;
    await onStopNoShow({
      trip,
      stopSequence: noShowStop.sequence,
      reason: noShowReason.trim() || 'Employee did not report',
      photoDataUrl: noShowPhoto,
    });
    setNoShowStop(null);
    setNoShowPhoto(null);
  };

  const handleCompleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onCompleteTrip({
      trip,
      endOdometer: endOdo.trim() ? Number(endOdo) : null,
      tollAmount: Number(tollAmount || 0),
      parkingAmount: Number(parkingAmount || 0),
      notes: completionNotes.trim(),
      endOdometerPhotoDataUrl: endOdoPhoto,
      tollReceiptPhotoDataUrl: tollPhoto,
    });
    setCompleteModalOpen(false);
  };

  const handleIssueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issueDesc.trim()) return;
    await onSubmitIssue({
      trip,
      issueType,
      description: issueDesc.trim(),
      photoDataUrl: issuePhoto,
    });
    setIssueModalOpen(false);
    setIssueDesc('');
    setIssuePhoto(null);
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Sticky Trip Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-3 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 inline-flex items-center gap-1 hover:bg-slate-50"
          >
            <ChevronLeft className="w-4 h-4" />
            Trips
          </button>

          <div className="text-center">
            <div className="text-sm font-bold text-slate-900">{trip.routeCode || trip.routeId}</div>
            <div className="text-[11px] font-mono text-slate-500">
              {trip.date} · {trip.shiftTime || shiftName} · {trip.direction}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIssueModalOpen(true)}
            className="min-h-[44px] px-3 rounded-xl border border-amber-300 bg-amber-50 text-xs font-bold text-amber-900 inline-flex items-center gap-1"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Issue
          </button>
        </div>

        <div className="text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <span>
            {clientName} · {siteName}
          </span>
          <span className="font-mono font-semibold text-slate-900">
            {trip.actualKm ?? trip.totalKm ?? 0} km · {trip.status}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <a
            href={buildGoogleMapsTripUrl(trip, nextPendingStop)}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[48px] rounded-xl bg-teal-600 text-white text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-teal-700"
          >
            <Navigation className="w-4 h-4" />
            Navigate
          </a>

          {!isStarted && !isCompleted ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setStartModalOpen(true)}
              className="min-h-[48px] rounded-xl bg-emerald-600 text-white text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-emerald-700 disabled:opacity-50"
            >
              <Play className="w-4 h-4 fill-current" />
              Start Trip
            </button>
          ) : !isCompleted ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setCompleteModalOpen(true)}
              className="min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-slate-800 disabled:opacity-50"
            >
              <Flag className="w-4 h-4" />
              Complete Trip
            </button>
          ) : (
            <div className="min-h-[48px] rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold inline-flex items-center justify-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              Completed
            </div>
          )}
        </div>
      </div>

      {/* Guard Check Card */}
      {guardRequired && (
        <div
          className={`rounded-2xl border p-4 space-y-1.5 ${
            trip.guard?.boarded || trip.escortVerified
              ? 'bg-emerald-50 border-emerald-200'
              : 'bg-amber-50 border-amber-200'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              {trip.guard?.boarded || trip.escortVerified ? (
                <Shield className="w-4 h-4 text-emerald-700" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-700" />
              )}
              <span>
                Guard on board
                {trip.guard?.guardName ? ` — ${trip.guard.guardName}` : ''}
              </span>
            </div>
            <span className="text-xs font-bold">
              {trip.guard?.boarded || trip.escortVerified
                ? 'Confirmed'
                : trip.guard?.assignmentMode === 'TICKED'
                ? 'Guard on board'
                : trip.guard?.status || 'Guard on board'}
            </span>
          </div>
          {trip.guard?.pickupPoint && (
            <p className="text-xs text-slate-700">
              Pickup Point: {trip.guard.pickupPoint}{' '}
              {trip.guard.pickupTime ? `@ ${trip.guard.pickupTime}` : ''}
            </p>
          )}
        </div>
      )}

      {/* Geofence One-Tap Prompt */}
      {geofencePrompt && !isCompleted && (
        <div className="rounded-2xl border-2 border-emerald-500 bg-emerald-50 p-4 space-y-2.5 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <Radar className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-extrabold uppercase tracking-wider text-emerald-800">
                  Geofence Auto-Detected
                </div>
                <div className="text-sm font-bold text-slate-900 mt-0.5">
                  {geofencePrompt.label}
                </div>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onConfirmGeofence?.(geofencePrompt)}
              className="min-h-[44px] rounded-xl bg-emerald-600 text-white text-xs font-extrabold hover:bg-emerald-700 disabled:opacity-50"
            >
              {geofencePrompt.kind === 'ARRIVED_STOP'
                ? `Confirm Arrived #${geofencePrompt.stopSequence}`
                : 'Confirm Reached Office'}
            </button>
            <button
              type="button"
              onClick={() => onDismissGeofence?.(geofencePrompt)}
              className="min-h-[44px] rounded-xl border border-emerald-300 bg-white text-xs font-bold text-emerald-900 hover:bg-emerald-100/60"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Stops List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-1">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Ordered Stops ({trip.stops.length})
          </h2>
          <div className="flex items-center gap-2">
            {onSimulateGps && !isCompleted && (
              <button
                type="button"
                disabled={simulatingGps}
                onClick={() => void onSimulateGps(trip)}
                className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-bold text-teal-700 hover:bg-teal-100 disabled:opacity-50"
              >
                <FlaskConical className="w-3 h-3" />
                {simulatingGps ? 'Simulating...' : 'Simulate GPS'}
              </button>
            )}
            {trip.otpEnabled && (
              <span className="text-xs font-semibold text-teal-700 inline-flex items-center gap-1">
                <KeyRound className="w-3.5 h-3.5" />
                OTP Enabled
              </span>
            )}
          </div>
        </div>

        {trip.stops.map((stop) => {
          const status = stop.dropped ? 'Dropped' : stop.boardingStatus || 'Pending';
          const isPending = status === 'Pending';
          const isBoardedNotDropped = status === 'Boarded' && !stop.dropped;
          const arrived = Boolean(stop.waitingStartedAt);
          const waitSeconds = arrived
            ? Math.max(0, Math.floor((nowMs - new Date(stop.waitingStartedAt!).getTime()) / 1000))
            : 0;
          const waitRequiredSec = Math.max(0, maxWaitMinAtPickup * 60);
          const callCount = stop.callAttemptCount ?? 0;
          const canMarkNoShow = arrived && waitSeconds >= waitRequiredSec && callCount >= 1;

          const mm = String(Math.floor(waitSeconds / 60)).padStart(2, '0');
          const ss = String(waitSeconds % 60).padStart(2, '0');

          return (
            <div
              key={`${stop.employeeDocId}_${stop.sequence}`}
              className={`bg-white border rounded-2xl p-4 space-y-3 ${
                status === 'Dropped' || status === 'Boarded'
                  ? 'border-emerald-200 bg-emerald-50/30'
                  : status === 'No-show'
                  ? 'border-amber-200 bg-amber-50/30'
                  : 'border-slate-200'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono font-bold text-slate-500">
                      #{stop.sequence}
                    </span>
                    <span className="text-base font-bold text-slate-900 truncate">
                      {stop.employeeName}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5 flex items-start gap-1">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    <span>{stop.address}</span>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-xs font-mono font-bold text-slate-900">
                    {stop.plannedTime || '—'}
                  </div>
                  <div
                    className={`text-xs font-bold mt-0.5 ${
                      status === 'Dropped' || status === 'Boarded'
                        ? 'text-emerald-700'
                        : status === 'No-show'
                        ? 'text-amber-700'
                        : 'text-slate-500'
                    }`}
                  >
                    {status}
                    {stop.actualTime ? ` @ ${stop.actualTime}` : ''}
                  </div>
                </div>
              </div>

              {/* Call Masked Passenger Row */}
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                <span className="font-mono text-slate-600">
                  {canShowPhoneCall ? maskPassengerPhone(stop.phone) : 'Phone masked'}
                  {callCount > 0 ? ` · ${callCount} call(s)` : ''}
                </span>
                {canShowPhoneCall && stop.phone && (
                  <a
                    href={`tel:${stop.phone}`}
                    onClick={() => void onStopCallAttempt(trip, stop.sequence)}
                    className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 bg-white text-slate-900 font-bold inline-flex items-center gap-1.5 hover:bg-slate-50"
                  >
                    <PhoneCall className="w-3.5 h-3.5 text-teal-600" />
                    Call
                  </a>
                )}
              </div>

              {/* Action Controls when Trip is In Progress and Stop is Pending */}
              {trip.status === 'In Progress' && isPending && (
                <div className="space-y-2.5 pt-1">
                  {!arrived ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onStopArrived(trip, stop.sequence)}
                      className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800 disabled:opacity-50"
                    >
                      Arrived at Stop #{stop.sequence}
                    </button>
                  ) : (
                    <>
                      <div className="flex items-center justify-between rounded-xl bg-slate-100 px-3 py-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                          <Clock className="w-3.5 h-3.5" />
                          Waiting Timer (Min {maxWaitMinAtPickup}m)
                        </span>
                        <span className="font-mono font-bold tabular-nums text-slate-900">
                          {mm}:{ss}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleBoardTap(stop)}
                          className="min-h-[48px] rounded-xl bg-emerald-600 text-white text-sm font-bold inline-flex items-center justify-center gap-1.5 hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <UserCheck className="w-4 h-4" />
                          Boarded
                        </button>
                        <button
                          type="button"
                          disabled={busy || !canMarkNoShow}
                          onClick={() => setNoShowStop(stop)}
                          title={
                            canMarkNoShow
                              ? 'Mark employee as No-show'
                              : `Wait ${maxWaitMinAtPickup} min and attempt 1 call first`
                          }
                          className="min-h-[48px] rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-sm font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
                        >
                          <UserX className="w-4 h-4" />
                          No-show
                        </button>
                      </div>

                      {!canMarkNoShow && (
                        <p className="text-[11px] text-slate-500">
                          No-show unlocks after {maxWaitMinAtPickup} min wait &amp; at least 1 call
                          attempt.
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}

              {trip.status === 'In Progress' && isBoardedNotDropped && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onStopDropped(trip, stop.sequence)}
                  className="w-full min-h-[46px] rounded-xl bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-emerald-800 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Mark Dropped
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Reached Drop / Complete Footer Action */}
      {trip.status === 'In Progress' && allStopsHandled && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5">
          {!reachedDropRecorded ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onReachedDrop(trip)}
              className="w-full min-h-[50px] rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 disabled:opacity-50"
            >
              Reached {trip.direction === 'PICKUP' ? 'Office Site Drop' : 'Final Drop Point'}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => setCompleteModalOpen(true)}
              className="w-full min-h-[50px] rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 disabled:opacity-50"
            >
              Complete Trip &amp; Enter Closing Odometer
            </button>
          )}
        </div>
      )}

      {/* Start Trip Checklist Modal */}
      {startModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleStartTripSubmit(e)}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Pre-Trip Check &amp; Start</h3>
              <button
                type="button"
                onClick={() => setStartModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 text-sm">
              {[
                { label: 'Vehicle clean & seatbelts working', val: vehicleClean, set: setVehicleClean },
                { label: 'AC cooling & lights working', val: acWorking, set: setAcWorking },
                { label: 'GPS / Phone location active', val: gpsOn, set: setGpsOn },
                { label: 'All cab & licence docs carried', val: docsCarried, set: setDocsCarried },
              ].map((item) => (
                <label
                  key={item.label}
                  className="flex items-center justify-between p-3 rounded-xl border border-slate-200 cursor-pointer"
                >
                  <span className="font-medium text-slate-800">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={item.val}
                    onChange={(e) => item.set(e.target.checked)}
                    className="w-5 h-5 rounded border-slate-300"
                  />
                </label>
              ))}
            </div>

            {guardRequired && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 space-y-2">
                <div className="text-xs font-bold text-amber-900">
                  {guardConfirmOptional
                    ? 'Guard on board (Optional confirmation)'
                    : 'Guard Boarding Confirmation Required'}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setGuardBoarded(true)}
                    className={`min-h-[42px] rounded-xl text-xs font-bold border ${
                      guardBoarded
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-700 border-slate-200'
                    }`}
                  >
                    Guard Boarded
                  </button>
                  <button
                    type="button"
                    onClick={() => setGuardBoarded(false)}
                    className={`min-h-[42px] rounded-xl text-xs font-bold border ${
                      !guardBoarded
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-white text-slate-700 border-slate-200'
                    }`}
                  >
                    Guard Not Here
                  </button>
                </div>
                {!guardBoarded && (
                  <input
                    type="text"
                    value={guardIssueNote}
                    onChange={(e) => setGuardIssueNote(e.target.value)}
                    placeholder="Reason guard not boarded (alerts control desk)"
                    className="w-full min-h-[40px] rounded-lg border border-rose-200 bg-white px-3 text-xs"
                  />
                )}
              </div>
            )}

            <div className="space-y-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Start Odometer (km)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  required
                  min={0}
                  value={startOdo}
                  onChange={(e) => setStartOdo(e.target.value)}
                  placeholder="Enter current odometer reading"
                  className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3.5 text-base font-mono"
                />
              </div>

              <label className="min-h-[46px] rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 flex items-center justify-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <Camera className="w-4 h-4" />
                {photoBusy
                  ? 'Compressing...'
                  : startOdoPhoto
                  ? 'Odometer photo captured'
                  : 'Capture Odometer Photo (optional)'}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => void handlePhotoPick(e.target.files?.[0], setStartOdoPhoto)}
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={busy || photoBusy || !vehicleClean || !gpsOn}
              className="w-full min-h-[50px] rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 disabled:opacity-50"
            >
              {busy ? 'Starting...' : 'Confirm & Start Trip'}
            </button>
          </form>
        </div>
      )}

      {/* Boarding OTP Verification Modal */}
      {otpStop && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleOtpSubmit(e)}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-sm p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Employee Boarding OTP</h3>
              <button
                type="button"
                onClick={() => setOtpStop(null)}
                className="p-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Ask <strong>{otpStop.employeeName}</strong> for their 4-digit boarding OTP.
            </p>
            {otpError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-700">
                {otpError}
              </div>
            )}
            <input
              type="text"
              inputMode="numeric"
              maxLength={4}
              required
              autoFocus
              value={otpDigits}
              onChange={(e) => setOtpDigits(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="0000"
              className="w-full min-h-[54px] rounded-xl border border-slate-300 text-center text-2xl font-mono font-bold tracking-[0.4em]"
            />
            <button
              type="submit"
              disabled={busy || otpDigits.length < 4}
              className="w-full min-h-[48px] rounded-xl bg-emerald-600 text-white text-sm font-bold disabled:opacity-50"
            >
              Verify OTP &amp; Mark Boarded
            </button>
          </form>
        </div>
      )}

      {/* No-Show Confirmation Modal */}
      {noShowStop && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleNoShowSubmit(e)}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Confirm Employee No-show</h3>
              <button
                type="button"
                onClick={() => setNoShowStop(null)}
                className="p-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Recording No-show for <strong>{noShowStop.employeeName}</strong>.
            </p>
            <textarea
              rows={2}
              required
              value={noShowReason}
              onChange={(e) => setNoShowReason(e.target.value)}
              className="w-full rounded-xl border border-slate-300 p-3 text-sm"
            />
            <label className="min-h-[46px] rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 flex items-center justify-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <Camera className="w-4 h-4" />
              {noShowPhoto ? 'Pickup spot photo captured' : 'Take Pickup Gate Photo (optional)'}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => void handlePhotoPick(e.target.files?.[0], setNoShowPhoto)}
              />
            </label>
            <button
              type="submit"
              disabled={busy || photoBusy}
              className="w-full min-h-[48px] rounded-xl bg-amber-600 text-white text-sm font-bold disabled:opacity-50"
            >
              Confirm No-show
            </button>
          </form>
        </div>
      )}

      {/* Complete Trip Closure Modal */}
      {completeModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleCompleteSubmit(e)}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Complete Trip &amp; Closure</h3>
              <button
                type="button"
                onClick={() => setCompleteModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  End Odometer (km)
                  {typeof trip.startOdometer === 'number'
                    ? ` (Start: ${trip.startOdometer} km)`
                    : ''}
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  required
                  min={typeof trip.startOdometer === 'number' ? trip.startOdometer : 0}
                  value={endOdo}
                  onChange={(e) => setEndOdo(e.target.value)}
                  placeholder="Enter closing odometer reading"
                  className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3.5 text-base font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Toll Charges (₹)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={tollAmount}
                    onChange={(e) => setTollAmount(e.target.value)}
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Parking Charges (₹)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={parkingAmount}
                    onChange={(e) => setParkingAmount(e.target.value)}
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="min-h-[44px] rounded-xl border border-dashed border-slate-300 bg-slate-50 px-2.5 flex items-center justify-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer text-center">
                  <Camera className="w-3.5 h-3.5 shrink-0" />
                  {endOdoPhoto ? 'End Odo Photo OK' : 'End Odo Photo'}
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => void handlePhotoPick(e.target.files?.[0], setEndOdoPhoto)}
                  />
                </label>

                <label className="min-h-[44px] rounded-xl border border-dashed border-slate-300 bg-slate-50 px-2.5 flex items-center justify-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer text-center">
                  <Camera className="w-3.5 h-3.5 shrink-0" />
                  {tollPhoto ? 'Receipt Photo OK' : 'Toll Receipt'}
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => void handlePhotoPick(e.target.files?.[0], setTollPhoto)}
                  />
                </label>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Driver Remarks (optional)
                </label>
                <textarea
                  rows={2}
                  value={completionNotes}
                  onChange={(e) => setCompletionNotes(e.target.value)}
                  placeholder="Any route diversions or gate delays..."
                  className="w-full rounded-xl border border-slate-300 p-2.5 text-sm"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy || photoBusy}
              className="w-full min-h-[50px] rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 disabled:opacity-50"
            >
              {busy ? 'Submitting...' : 'Submit & Complete Trip'}
            </button>
          </form>
        </div>
      )}

      {/* Issue Report Modal */}
      {issueModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleIssueSubmit(e)}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Report Trip Issue</h3>
              <button
                type="button"
                onClick={() => setIssueModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {(
                ['breakdown', 'accident', 'traffic', 'employee issue', 'vehicle problem'] as const
              ).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setIssueType(cat)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold border capitalize ${
                    issueType === cat
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <textarea
              rows={3}
              required
              value={issueDesc}
              onChange={(e) => setIssueDesc(e.target.value)}
              placeholder="Describe what happened..."
              className="w-full rounded-xl border border-slate-300 p-3 text-sm"
            />

            <label className="min-h-[46px] rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 flex items-center justify-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <Camera className="w-4 h-4" />
              {issuePhoto ? 'Issue photo attached' : 'Attach Photo (optional)'}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => void handlePhotoPick(e.target.files?.[0], setIssuePhoto)}
              />
            </label>

            <button
              type="submit"
              disabled={busy || photoBusy || !issueDesc.trim()}
              className="w-full min-h-[48px] rounded-xl bg-amber-600 text-white text-sm font-bold disabled:opacity-50"
            >
              Send Alert to Control Desk
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
