import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BellRing,
  Camera,
  Car,
  CheckCircle2,
  Clock,
  LogOut,
  MapPin,
  Play,
  Radio,
  X,
} from 'lucide-react';
import { compressImageToDataUrl } from '../../services/driverApp.service';
import type {
  CabStatusRecord,
  DriverDutyLogRecord,
  DriverRecord,
  VehicleRecord,
} from '../../types/fleet';

interface DriverDutyPanelProps {
  driver: DriverRecord;
  vehicles: VehicleRecord[];
  activeDutyLog: DriverDutyLogRecord | null;
  cabStatus: CabStatusRecord | null;
  dutyCompleteAllowed: boolean;
  dutyCompleteBlockMessage: string | null;
  pendingDropNames: string[];
  busy: boolean;
  onStartDuty: (params: {
    vehicle: VehicleRecord;
    startOdometer: number | null;
    startOdometerPhotoDataUrl: string | null;
  }) => Promise<void>;
  onCompleteDuty: (dutyLog: DriverDutyLogRecord) => Promise<void>;
  onEndDuty: (params: {
    dutyLog: DriverDutyLogRecord;
    endOdometer: number | null;
    endOdometerPhotoDataUrl: string | null;
  }) => Promise<void>;
}

function formatDurationHm(fromIso: string): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(fromIso).getTime()) / 60000));
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`;
}

export const DriverDutyPanel: React.FC<DriverDutyPanelProps> = ({
  driver,
  vehicles,
  activeDutyLog,
  cabStatus,
  dutyCompleteAllowed,
  dutyCompleteBlockMessage,
  pendingDropNames,
  busy,
  onStartDuty,
  onCompleteDuty,
  onEndDuty,
}) => {
  const [startModalOpen, setStartModalOpen] = useState(false);
  const [confirmFreeOpen, setConfirmFreeOpen] = useState(false);
  const [blockedHintOpen, setBlockedHintOpen] = useState(false);
  const [endModalOpen, setEndModalOpen] = useState(false);

  const compliantVehicles = useMemo(
    () => vehicles.filter((v) => v.status === 'Active' && v.complianceStatus === 'Compliant'),
    [vehicles]
  );

  const defaultSelectedVehicleId = useMemo(() => {
    if (
      driver.defaultVehicleId &&
      compliantVehicles.some((v) => v.id === driver.defaultVehicleId)
    ) {
      return driver.defaultVehicleId;
    }
    return compliantVehicles[0]?.id ?? '';
  }, [compliantVehicles, driver.defaultVehicleId]);

  const [selectedVehicleId, setSelectedVehicleId] = useState<string>(defaultSelectedVehicleId);
  const [startOdo, setStartOdo] = useState<string>('');
  const [startPhotoUrl, setStartPhotoUrl] = useState<string | null>(null);
  const [endOdo, setEndOdo] = useState<string>('');
  const [endPhotoUrl, setEndPhotoUrl] = useState<string | null>(null);
  const [elapsedLabel, setElapsedLabel] = useState<string>('00h 00m');
  const [photoBusy, setPhotoBusy] = useState(false);

  useEffect(() => {
    setSelectedVehicleId(defaultSelectedVehicleId);
  }, [defaultSelectedVehicleId]);

  useEffect(() => {
    if (!activeDutyLog) return;
    setElapsedLabel(formatDurationHm(activeDutyLog.checkInAt));
    const timer = window.setInterval(() => {
      setElapsedLabel(formatDurationHm(activeDutyLog.checkInAt));
    }, 30000);
    return () => window.clearInterval(timer);
  }, [activeDutyLog]);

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
    await onStartDuty({
      vehicle,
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

  const liveStatus = cabStatus?.status ?? (activeDutyLog?.status === 'DUTY_COMPLETE' ? 'FREE' : activeDutyLog ? 'ON_TRIP' : 'OFF_DUTY');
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
                Tap START DUTY to check in your cab and receive rosters.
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
            START DUTY
          </button>

          {compliantVehicles.length === 0 && (
            <p className="text-xs text-rose-700 font-semibold">
              No compliant active vehicle found under your vendor. Contact your dispatcher.
            </p>
          )}
        </div>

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
                {busy ? 'Checking In...' : 'Confirm & START DUTY'}
              </button>
            </form>
          </div>
        )}
      </>
    );
  }

  const isMarkedFree = liveStatus === 'FREE' || activeDutyLog.status === 'DUTY_COMPLETE';

  return (
    <>
      <div className="bg-slate-900 text-white rounded-2xl p-4 space-y-3.5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold">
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
                  : 'ON DUTY / TRIP ACTIVE'}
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

          {typeof activeDutyLog.startOdometer === 'number' && (
            <div className="text-right">
              <div className="text-[11px] text-slate-400">Start Odo</div>
              <div className="text-sm font-bold font-mono tabular-nums">
                {activeDutyLog.startOdometer} km
              </div>
            </div>
          )}
        </div>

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
          <button
            type="button"
            disabled={busy}
            onClick={handleDutyCompleteTap}
            className={`w-full min-h-[54px] rounded-xl text-sm font-extrabold tracking-wide inline-flex items-center justify-center gap-2 transition disabled:opacity-50 ${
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
            className="w-full min-h-[48px] rounded-xl bg-rose-600 text-white text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-rose-700 disabled:opacity-50"
          >
            <LogOut className="w-4 h-4" />
            GO OFF DUTY (END DAY)
          </button>
        </div>
      </div>

      {/* One-Tap Confirmation Modal: Cab is free now? */}
      {confirmFreeOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-sm p-5 space-y-4 shadow-2xl text-slate-900">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900">Cab is free now?</h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Your current GPS location will be sent to the Control Desk so the supervisor can
                  allocate your next roster immediately.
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
              <h2 className="text-base font-bold text-slate-900">Go Off Duty (End Day)</h2>
              <button
                type="button"
                onClick={() => setEndModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Elapsed duty time today: <strong className="font-mono">{elapsedLabel}</strong>. Your
              cab will be marked Off Duty quietly.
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
              {busy ? 'Ending Duty...' : 'Confirm GO OFF DUTY'}
            </button>
          </form>
        </div>
      )}
    </>
  );
};
