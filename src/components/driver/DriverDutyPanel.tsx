import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BellRing,
  Camera,
  Car,
  CheckCircle2,
  Clock,
  ExternalLink,
  LocateFixed,
  LogOut,
  MapPin,
  Play,
  Radio,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  buildGoogleMapsPinUrl,
  evaluateShiftProgress,
  getDriverSlotLabel,
} from '../../lib/cabTrackerMath';
import {
  acquireMobileGpsFix,
  readSavedAssignedCabId,
  readSavedDriverSlot,
  saveAssignedCabId,
  saveDriverSlot,
  type MobileGpsFix,
} from '../../services/cabTracker.service';
import { compressImageToDataUrl } from '../../services/driverApp.service';
import type {
  CabStatusRecord,
  DriverDutyLogRecord,
  DriverRecord,
  DriverShiftSlot,
  VehicleRecord,
} from '../../types/fleet';
import type { SiteRecord, ZoneRecord } from '../../types/masters';

interface DriverDutyPanelProps {
  driver: DriverRecord;
  vehicles: VehicleRecord[];
  activeDutyLog: DriverDutyLogRecord | null;
  cabStatus: CabStatusRecord | null;
  sites?: SiteRecord[];
  zones?: ZoneRecord[];
  dutyCompleteAllowed: boolean;
  dutyCompleteBlockMessage: string | null;
  pendingDropNames: string[];
  busy: boolean;
  lastGpsFixAtMs?: number | null;
  lastGpsAccuracyM?: number | null;
  lastSpeedKmph?: number | null;
  onStartDuty: (params: {
    vehicle: VehicleRecord;
    driverSlot: DriverShiftSlot;
    startOdometer: number | null;
    startOdometerPhotoDataUrl: string | null;
  }) => Promise<void>;
  onCompleteDuty: (dutyLog: DriverDutyLogRecord) => Promise<void>;
  onEndDuty: (params: {
    dutyLog: DriverDutyLogRecord;
    endOdometer: number | null;
    endOdometerPhotoDataUrl: string | null;
    concludedReason?: string | null;
  }) => Promise<void>;
  onPunchLocation?: (params: {
    dutyLog: DriverDutyLogRecord;
    fix: MobileGpsFix | null;
    locationText: string;
    notes?: string;
  }) => Promise<void>;
}

export const DriverDutyPanel: React.FC<DriverDutyPanelProps> = ({
  driver,
  vehicles,
  activeDutyLog,
  cabStatus,
  sites = [],
  zones = [],
  dutyCompleteAllowed,
  dutyCompleteBlockMessage,
  pendingDropNames,
  busy,
  lastGpsFixAtMs = null,
  lastGpsAccuracyM = null,
  lastSpeedKmph = null,
  onStartDuty,
  onCompleteDuty,
  onEndDuty,
  onPunchLocation,
}) => {
  const [startModalOpen, setStartModalOpen] = useState(false);
  const [confirmFreeOpen, setConfirmFreeOpen] = useState(false);
  const [blockedHintOpen, setBlockedHintOpen] = useState(false);
  const [endModalOpen, setEndModalOpen] = useState(false);

  // Location Punch modal state
  const [punchModalOpen, setPunchModalOpen] = useState(false);
  const [punchAcquiring, setPunchAcquiring] = useState(false);
  const [punchFix, setPunchFix] = useState<MobileGpsFix | null>(null);
  const [punchLocationText, setPunchLocationText] = useState('');
  const [punchNotes, setPunchNotes] = useState('');
  const [punchError, setPunchError] = useState<string | null>(null);
  const [punchPermissionDenied, setPunchPermissionDenied] = useState(false);
  const [punchSubmitting, setPunchSubmitting] = useState(false);
  const [lastPunchSummary, setLastPunchSummary] = useState<{
    locationText: string;
    time: string;
  } | null>(null);

  // 14-Hour Shift Auto-Conclusion modal
  const [concluded14hOpen, setConcluded14hOpen] = useState(false);
  const autoConcludedLogIdRef = useRef<string | null>(null);

  const compliantVehicles = useMemo(
    () => vehicles.filter((v) => v.status === 'Active' && v.complianceStatus === 'Compliant'),
    [vehicles]
  );

  const defaultSelectedVehicleId = useMemo(() => {
    const savedId = readSavedAssignedCabId(driver.id);
    if (savedId && compliantVehicles.some((v) => v.id === savedId)) {
      return savedId;
    }
    if (
      driver.defaultVehicleId &&
      compliantVehicles.some((v) => v.id === driver.defaultVehicleId)
    ) {
      return driver.defaultVehicleId;
    }
    return compliantVehicles[0]?.id ?? '';
  }, [compliantVehicles, driver.defaultVehicleId, driver.id]);

  const [selectedVehicleId, setSelectedVehicleId] = useState<string>(defaultSelectedVehicleId);
  const [selectedSlot, setSelectedSlot] = useState<DriverShiftSlot>(() =>
    readSavedDriverSlot(driver.id)
  );
  const [startOdo, setStartOdo] = useState<string>('');
  const [startPhotoUrl, setStartPhotoUrl] = useState<string | null>(null);
  const [endOdo, setEndOdo] = useState<string>('');
  const [endPhotoUrl, setEndPhotoUrl] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [photoBusy, setPhotoBusy] = useState(false);

  useEffect(() => {
    setSelectedVehicleId(defaultSelectedVehicleId);
  }, [defaultSelectedVehicleId]);

  useEffect(() => {
    setSelectedSlot(readSavedDriverSlot(driver.id));
  }, [driver.id]);

  // 1-second ticker for continuous 12h shift elapsed clock & 14h policy guard
  useEffect(() => {
    if (!activeDutyLog) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeDutyLog]);

  const shiftProgress = useMemo(() => {
    if (!activeDutyLog) return null;
    return evaluateShiftProgress(activeDutyLog.checkInAt, nowMs);
  }, [activeDutyLog, nowMs]);

  // Auto-conclude shift when 14-hour maximum policy (12h + 2h grace buffer) is reached
  useEffect(() => {
    if (!activeDutyLog || !shiftProgress?.shouldAutoConclude || busy) return;
    if (autoConcludedLogIdRef.current === activeDutyLog.id) return;
    autoConcludedLogIdRef.current = activeDutyLog.id;
    setConcluded14hOpen(true);
    void onEndDuty({
      dutyLog: activeDutyLog,
      endOdometer: null,
      endOdometerPhotoDataUrl: null,
      concludedReason: 'shift_limit_exceeded',
    });
  }, [activeDutyLog, busy, onEndDuty, shiftProgress?.shouldAutoConclude]);

  useEffect(() => {
    if (dutyCompleteAllowed) setBlockedHintOpen(false);
  }, [dutyCompleteAllowed]);

  const handleCapture = async (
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

  const handleConfirmStartDuty = async (e: React.FormEvent) => {
    e.preventDefault();
    const vehicle = compliantVehicles.find((v) => v.id === selectedVehicleId);
    if (!vehicle) return;
    saveAssignedCabId(vehicle.id, driver.id);
    saveDriverSlot(selectedSlot, driver.id);
    await onStartDuty({
      vehicle,
      driverSlot: selectedSlot,
      startOdometer: startOdo.trim() ? Number(startOdo) : null,
      startOdometerPhotoDataUrl: startPhotoUrl,
    });
    setStartModalOpen(false);
    setStartOdo('');
    setStartPhotoUrl(null);
  };

  const handleDutyCompleteTap = () => {
    if (!dutyCompleteAllowed) {
      setBlockedHintOpen(true);
      return;
    }
    setBlockedHintOpen(false);
    setConfirmFreeOpen(true);
  };

  const handleConfirmCabFree = async () => {
    if (!activeDutyLog) return;
    await onCompleteDuty(activeDutyLog);
    setConfirmFreeOpen(false);
  };

  const handleConfirmEndDuty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDutyLog) return;
    await onEndDuty({
      dutyLog: activeDutyLog,
      endOdometer: endOdo.trim() ? Number(endOdo) : null,
      endOdometerPhotoDataUrl: endPhotoUrl,
    });
    setEndModalOpen(false);
    setEndOdo('');
    setEndPhotoUrl(null);
  };

  const capturePunchGps = async () => {
    setPunchAcquiring(true);
    setPunchError(null);
    setPunchPermissionDenied(false);
    try {
      const res = await acquireMobileGpsFix(sites, zones);
      if (res.ok && res.fix) {
        setPunchFix(res.fix);
        setPunchLocationText(
          res.locationText || `${res.fix.lat.toFixed(5)}°N, ${res.fix.lng.toFixed(5)}°E`
        );
      } else {
        setPunchFix(null);
        setPunchPermissionDenied(res.permissionDenied);
        setPunchError(res.errorMessage || 'Could not acquire GPS fix.');
      }
    } finally {
      setPunchAcquiring(false);
    }
  };

  const handleOpenPunchModal = () => {
    setPunchModalOpen(true);
    setPunchNotes('');
    void capturePunchGps();
  };

  const handleConfirmPunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDutyLog || !onPunchLocation) return;
    if (!punchLocationText.trim() && !punchFix) return;
    setPunchSubmitting(true);
    try {
      await onPunchLocation({
        dutyLog: activeDutyLog,
        fix: punchFix,
        locationText:
          punchLocationText.trim() ||
          (punchFix ? `${punchFix.lat.toFixed(5)}°N, ${punchFix.lng.toFixed(5)}°E` : 'Manual Hub'),
        notes: punchNotes.trim() || undefined,
      });
      setLastPunchSummary({
        locationText: punchLocationText.trim() || 'Recorded via GPS',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
      setPunchModalOpen(false);
    } finally {
      setPunchSubmitting(false);
    }
  };

  const liveStatus =
    cabStatus?.status ??
    (activeDutyLog?.status === 'DUTY_COMPLETE' ? 'FREE' : activeDutyLog ? 'ON_TRIP' : 'OFF_DUTY');
  const directive = cabStatus?.supervisorDirective;

  if (!activeDutyLog) {
    return (
      <>
        <div className="bg-white border-2 border-slate-200 rounded-2xl p-4 space-y-3.5 shadow-xs">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                Daily Duty Status
              </div>
              <div className="text-lg font-extrabold text-slate-900 mt-0.5">CAB OFF DUTY</div>
              <p className="text-xs text-slate-600 mt-0.5">
                Start your dynamic 12h shift with mobile GPS punch-in.
              </p>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
              <Car className="w-6 h-6" />
            </div>
          </div>

          <button
            type="button"
            disabled={busy || compliantVehicles.length === 0}
            onClick={() => setStartModalOpen(true)}
            className="w-full min-h-[54px] rounded-xl bg-emerald-600 text-white text-base font-extrabold tracking-wide inline-flex items-center justify-center gap-2 hover:bg-emerald-700 active:scale-[0.99] transition disabled:opacity-50 shadow-sm"
          >
            <Play className="w-5 h-5 fill-current" />
            START DUTY / PUNCH IN
          </button>

          {compliantVehicles.length === 0 && (
            <p className="text-xs text-rose-700 font-semibold">
              No compliant active vehicle found under your vendor. Contact your dispatcher.
            </p>
          )}
        </div>

        {/* 14-Hour Maximum Shift Concluded Modal */}
        {concluded14hOpen && (
          <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl border-2 border-amber-400 w-full max-w-sm p-6 text-center space-y-4 shadow-2xl">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center">
                <ShieldAlert className="w-8 h-8" />
              </div>
              <div className="space-y-1.5">
                <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-amber-900 bg-amber-100 px-3 py-1 rounded-full inline-block">
                  14-Hour Shift Policy Enforced
                </div>
                <h2 className="text-xl font-extrabold text-slate-900">Duty Concluded</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Your continuous duty shift and attendance were automatically concluded after{' '}
                  <strong>12h standard shift + 2h grace buffer (14h max)</strong>. Your cab is now
                  marked Off Duty for handover.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConcluded14hOpen(false)}
                className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-extrabold"
              >
                Acknowledge
              </button>
            </div>
          </div>
        )}

        {startModalOpen && (
          <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-end sm:items-center justify-center p-4">
            <form
              onSubmit={(e) => void handleConfirmStartDuty(e)}
              className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">Start Duty &amp; Confirm Cab</h2>
                <button
                  type="button"
                  onClick={() => setStartModalOpen(false)}
                  className="p-2 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-3">
                {/* 1st / 2nd Driver Designation */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Driver Designation (2 Drivers / Cab)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: 'first' as const, title: '1st Driver', sub: 'Morning / Day (12h)' },
                        { id: 'second' as const, title: '2nd Driver', sub: 'Night / Relief (12h)' },
                      ] as const
                    ).map((slot) => (
                      <button
                        key={slot.id}
                        type="button"
                        onClick={() => setSelectedSlot(slot.id)}
                        className={`rounded-xl border-2 p-2.5 text-left transition ${
                          selectedSlot === slot.id
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-950'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <div className="text-xs font-extrabold">{slot.title}</div>
                        <div className="text-[10px] opacity-80 mt-0.5">{slot.sub}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Select Vehicle
                  </label>
                  <select
                    value={selectedVehicleId}
                    onChange={(e) => setSelectedVehicleId(e.target.value)}
                    required
                    className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3 text-sm font-mono font-semibold"
                  >
                    {compliantVehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.regNo} — {v.make || v.vehicleTypeId} ({v.seatingCapacity} seats)
                        {v.id === driver.defaultVehicleId ? ' ★ Default' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Start Odometer (km, optional)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={startOdo}
                    onChange={(e) => setStartOdo(e.target.value)}
                    placeholder="e.g. 48210"
                    className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3.5 text-base font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Odometer Photo (optional)
                  </label>
                  <label className="min-h-[46px] rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 flex items-center justify-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer hover:bg-slate-100">
                    <Camera className="w-4 h-4" />
                    {photoBusy
                      ? 'Compressing...'
                      : startPhotoUrl
                      ? 'Photo captured — tap to retake'
                      : 'Take Start Odometer Photo'}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => void handleCapture(e.target.files?.[0], setStartPhotoUrl)}
                    />
                  </label>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy || photoBusy || !selectedVehicleId}
                className="w-full min-h-[52px] rounded-xl bg-emerald-600 text-white text-sm font-extrabold hover:bg-emerald-700 disabled:opacity-50"
              >
                {busy ? 'Capturing GPS & Checking In...' : 'Confirm & START DUTY'}
              </button>
            </form>
          </div>
        )}
      </>
    );
  }

  const isMarkedFree = liveStatus === 'FREE' || activeDutyLog.status === 'DUTY_COMPLETE';
  const elapsedLabel = shiftProgress?.elapsedLabel ?? '00h 00m 00s';
  const slotLabel = getDriverSlotLabel(activeDutyLog.driverSlot);

  return (
    <>
      <div className="bg-slate-900 text-white rounded-2xl p-4 space-y-3.5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  isMarkedFree
                    ? 'bg-emerald-400 animate-ping'
                    : liveStatus === 'SOS'
                    ? 'bg-rose-500 animate-ping'
                    : 'bg-teal-400 animate-pulse'
                }`}
              />
              <span
                className={
                  isMarkedFree
                    ? 'text-emerald-300'
                    : liveStatus === 'SOS'
                    ? 'text-rose-300'
                    : 'text-teal-300'
                }
              >
                {isMarkedFree
                  ? 'CAB FREE — READY FOR NEXT ROSTER'
                  : liveStatus === 'ALLOCATED'
                  ? 'NEXT ROSTER ALLOCATED'
                  : liveStatus === 'SOS'
                  ? 'SOS ACTIVE'
                  : 'ON DUTY — 12H SHIFT ACTIVE'}
              </span>
              <span className="rounded bg-slate-800 border border-slate-700 px-1.5 py-0.5 text-[10px] font-mono text-amber-300">
                {slotLabel}
              </span>
            </div>
            <div className="text-xl font-extrabold font-mono mt-0.5 tracking-tight">
              {activeDutyLog.vehicleRegNo}
            </div>
            <div className="text-xs text-slate-300 font-mono tabular-nums flex items-center gap-1.5 mt-0.5">
              <Clock className="w-3.5 h-3.5" />
              Since{' '}
              {new Date(activeDutyLog.checkInAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}{' '}
              · {elapsedLabel}
            </div>
          </div>

          <div className="text-right space-y-0.5 shrink-0">
            {typeof activeDutyLog.startOdometer === 'number' && (
              <div>
                <div className="text-[10px] text-slate-400">Start Odo</div>
                <div className="text-xs font-bold font-mono tabular-nums">
                  {activeDutyLog.startOdometer} km
                </div>
              </div>
            )}
            <div className="text-[10px] font-mono text-teal-300">
              {lastGpsFixAtMs
                ? `GPS ${lastGpsAccuracyM != null ? `±${lastGpsAccuracyM}m` : 'OK'}`
                : 'GPS Locking'}
              {lastSpeedKmph !== null ? ` · ${lastSpeedKmph} km/h` : ''}
            </div>
          </div>
        </div>

        {/* Dynamic 12h Shift + 2h Grace Buffer Progress Bar */}
        {shiftProgress && (
          <div className="rounded-xl bg-slate-800/80 border border-slate-700 px-3 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-bold">
              <span
                className={
                  shiftProgress.phase === 'EXCEEDED'
                    ? 'text-rose-300'
                    : shiftProgress.phase === 'BUFFER'
                    ? 'text-amber-300'
                    : 'text-slate-300'
                }
              >
                {shiftProgress.phase === 'EXCEEDED'
                  ? '14h Limit Reached'
                  : shiftProgress.phase === 'BUFFER'
                  ? '+2h Grace Buffer Active'
                  : 'Dynamic 12h Shift'}
              </span>
              <span className="font-mono text-slate-300">{shiftProgress.remainingLabel}</span>
            </div>
            <div className="relative h-2 w-full rounded-full bg-slate-700 overflow-hidden">
              <div
                className={`h-full transition-all duration-500 ${
                  shiftProgress.phase === 'EXCEEDED'
                    ? 'bg-rose-500'
                    : shiftProgress.phase === 'BUFFER'
                    ? 'bg-amber-400'
                    : 'bg-emerald-400'
                }`}
                style={{ width: `${shiftProgress.progressPct}%` }}
              />
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-white/80"
                style={{ left: `${shiftProgress.standardMarkerPct}%` }}
                title="12h standard shift mark"
              />
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
              <span>0h</span>
              <span>12h Shift</span>
              <span>14h Max</span>
            </div>
          </div>
        )}

        {/* Last Punched Standing Location Confirmation */}
        {lastPunchSummary && (
          <div className="rounded-xl bg-amber-500/15 border border-amber-400/50 px-3 py-2 text-[11px] text-amber-200 flex items-center justify-between gap-2">
            <span className="truncate flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 shrink-0 text-amber-300" />
              <span className="truncate">Punched: {lastPunchSummary.locationText}</span>
            </span>
            <span className="font-mono shrink-0 text-amber-300">{lastPunchSummary.time}</span>
          </div>
        )}

        {/* Supervisor Notification Confirmed State */}
        {isMarkedFree && (
          <div className="rounded-xl bg-emerald-950/80 border border-emerald-500/60 px-3.5 py-2.5 space-y-1">
            <div className="flex items-center gap-2 text-xs font-extrabold text-emerald-300">
              <Radio className="w-4 h-4 shrink-0" />
              <span>Supervisor notified. Wait for next roster.</span>
            </div>
            {cabStatus?.address && (
              <div className="text-[11px] text-emerald-200/80 flex items-center gap-1">
                <MapPin className="w-3 h-3 shrink-0" />
                <span>{cabStatus.address}</span>
              </div>
            )}
          </div>
        )}

        {/* Live Supervisor Directive Banner */}
        {directive && directive !== 'NONE' && (
          <div className="rounded-xl bg-amber-400 text-slate-950 px-3.5 py-2.5 space-y-0.5">
            <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider">
              <BellRing className="w-4 h-4 shrink-0" />
              <span>
                Supervisor Instruction:{' '}
                {directive === 'STANDBY'
                  ? 'Stay on Standby Near Pickup Zone'
                  : directive === 'RETURN_TO_BASE'
                  ? 'Return to Base / Yard'
                  : 'Released — Tap GO OFF DUTY'}
              </span>
            </div>
            {cabStatus?.supervisorDirectiveNote && (
              <p className="text-xs font-semibold text-slate-900">
                {cabStatus.supervisorDirectiveNote}
              </p>
            )}
          </div>
        )}

        {/* Blocked Hint if Employees Not Dropped */}
        {(!dutyCompleteAllowed || blockedHintOpen) && dutyCompleteBlockMessage && (
          <div className="rounded-xl bg-rose-950/90 border border-rose-500/70 px-3.5 py-2.5 text-xs text-rose-100 space-y-1">
            <div className="flex items-center gap-1.5 font-extrabold text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{dutyCompleteBlockMessage}</span>
            </div>
            {pendingDropNames.length > 0 && (
              <p className="text-[11px] text-rose-200">
                Pending: {pendingDropNames.slice(0, 4).join(', ')}
                {pendingDropNames.length > 4 ? ` +${pendingDropNames.length - 4} more` : ''}
              </p>
            )}
          </div>
        )}

        {/* Large Mobile-First Action Buttons */}
        <div className="space-y-2.5 pt-1">
          {onPunchLocation && (
            <button
              type="button"
              disabled={busy}
              onClick={handleOpenPunchModal}
              className="w-full min-h-[48px] rounded-xl bg-amber-400 text-slate-950 text-sm font-extrabold tracking-wide inline-flex items-center justify-center gap-2 hover:bg-amber-300 active:scale-[0.99] transition disabled:opacity-50"
            >
              <LocateFixed className="w-4 h-4" />
              PUNCH CAB LOCATION (MOBILE GPS)
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={handleDutyCompleteTap}
            className={`w-full min-h-[52px] rounded-xl text-sm font-extrabold tracking-wide inline-flex items-center justify-center gap-2 transition disabled:opacity-50 ${
              isMarkedFree
                ? 'bg-emerald-700/80 border border-emerald-500 text-emerald-100 hover:bg-emerald-700'
                : dutyCompleteAllowed
                ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400 shadow-sm'
                : 'bg-slate-800 border border-rose-500/60 text-rose-200 cursor-not-allowed'
            }`}
          >
            <CheckCircle2 className="w-5 h-5" />
            {!dutyCompleteAllowed
              ? 'Drop all employees first'
              : isMarkedFree
              ? 'CAB FREE SENT (TAP TO REFRESH GPS)'
              : 'DUTY COMPLETE — CAB IS FREE'}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => setEndModalOpen(true)}
            className="w-full min-h-[46px] rounded-xl bg-rose-600 text-white text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-rose-700 disabled:opacity-50"
          >
            <LogOut className="w-4 h-4" />
            END DUTY / PUNCH OUT
          </button>
        </div>
      </div>

      {/* Punch Cab Location Modal (Real Mobile GPS + Landmark Edit) */}
      {punchModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-end sm:items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmPunch(e)}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-2xl text-slate-900"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center">
                  <LocateFixed className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-slate-900">Punch Cab Location</h2>
                  <p className="text-[11px] text-slate-500">
                    {activeDutyLog.vehicleRegNo} · {slotLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPunchModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {punchAcquiring ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-center space-y-1.5">
                <RefreshCw className="w-5 h-5 text-amber-700 animate-spin mx-auto" />
                <div className="text-xs font-bold text-amber-950">Acquiring Mobile GPS...</div>
                <p className="text-[11px] text-amber-800">
                  Capturing phone satellite coordinates for verified punch.
                </p>
              </div>
            ) : punchFix ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-emerald-900">
                    {punchFix.source === 'mobile-gps' ? 'Satellite GPS Locked' : 'Network GPS Fix'}
                  </span>
                  <span className="font-mono text-[11px] text-emerald-800">
                    ±{punchFix.accuracyM}m
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono text-emerald-800">
                  <span>
                    {punchFix.lat.toFixed(5)}, {punchFix.lng.toFixed(5)}
                  </span>
                  <a
                    href={buildGoogleMapsPinUrl(punchFix.lat, punchFix.lng)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 underline font-sans font-semibold"
                  >
                    Maps <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 space-y-2 text-xs text-rose-900">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>
                    {punchError || 'Unable to acquire phone GPS.'}
                    {punchPermissionDenied && ' Enable Location in site/app permissions and retry.'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void capturePunchGps()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry Mobile GPS
                </button>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Standing Location / Landmark
                </label>
                <input
                  type="text"
                  required
                  value={punchLocationText}
                  onChange={(e) => setPunchLocationText(e.target.value)}
                  placeholder="e.g. Cyber Hub Parking Gate 2"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Notes (optional)
                </label>
                <input
                  type="text"
                  value={punchNotes}
                  onChange={(e) => setPunchNotes(e.target.value)}
                  placeholder="Waiting for next pickup / at hub bay"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setPunchModalOpen(false)}
                className="min-h-[48px] rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={punchSubmitting || punchAcquiring || !punchLocationText.trim()}
                className="min-h-[48px] rounded-xl bg-amber-400 text-slate-950 text-xs font-extrabold hover:bg-amber-300 disabled:opacity-50"
              >
                {punchSubmitting ? 'Saving...' : 'Confirm Punch'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* One-Tap Confirmation Modal: Cab is free now? */}
      {confirmFreeOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-sm p-5 space-y-4 shadow-2xl text-slate-900">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900">Cab is free now?</h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Your current GPS location will be logged and sent to the Control Desk so the
                  supervisor can allocate your next roster immediately.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmFreeOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmFreeOpen(false)}
                className="min-h-[50px] rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-bold hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmCabFree()}
                className="min-h-[50px] rounded-xl bg-emerald-600 text-white text-sm font-extrabold hover:bg-emerald-700 disabled:opacity-50"
              >
                {busy ? 'Sending...' : 'Yes, Cab Free'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Go Off Duty Closing Modal */}
      {endModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-end sm:items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmEndDuty(e)}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-2xl text-slate-900"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">End Duty / Punch Out</h2>
              <button
                type="button"
                onClick={() => setEndModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Elapsed duty time today: <strong className="font-mono">{elapsedLabel}</strong> (
              {slotLabel}). Your attendance and punch-out GPS will be logged.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Closing Odometer (km, optional)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={endOdo}
                  onChange={(e) => setEndOdo(e.target.value)}
                  placeholder="e.g. 48395"
                  className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3.5 text-base font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Closing Odometer Photo (optional)
                </label>
                <label className="min-h-[46px] rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 flex items-center justify-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <Camera className="w-4 h-4" />
                  {photoBusy
                    ? 'Compressing...'
                    : endPhotoUrl
                    ? 'Photo captured — tap to retake'
                    : 'Take End Odometer Photo'}
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => void handleCapture(e.target.files?.[0], setEndPhotoUrl)}
                  />
                </label>
              </div>
            </div>
            <button
              type="submit"
              disabled={busy || photoBusy}
              className="w-full min-h-[50px] rounded-xl bg-rose-600 text-white text-sm font-bold hover:bg-rose-700 disabled:opacity-50"
            >
              {busy ? 'Ending Duty...' : 'Confirm END DUTY / PUNCH OUT'}
            </button>
          </form>
        </div>
      )}
    </>
  );
};
