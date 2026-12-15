import React, { useEffect, useMemo, useState } from 'react';
import { Camera, Car, CheckCircle2, Clock, LogOut, Play, X } from 'lucide-react';
import { compressImageToDataUrl } from '../../services/driverApp.service';
import type { DriverDutyLogRecord, DriverRecord, VehicleRecord } from '../../types/fleet';

interface DriverDutyPanelProps {
  driver: DriverRecord;
  vehicles: VehicleRecord[];
  activeDutyLog: DriverDutyLogRecord | null;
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
  busy,
  onStartDuty,
  onCompleteDuty,
  onEndDuty,
}) => {
  const [startModalOpen, setStartModalOpen] = useState(false);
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

  if (!activeDutyLog) {
    return (
      <>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Daily Duty Check-In
              </div>
              <div className="text-base font-bold text-slate-900 mt-0.5">You are Off Duty</div>
              <p className="text-xs text-slate-600 mt-0.5">
                Confirm your cab before accepting or starting trips today.
              </p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
              <Car className="w-5 h-5" />
            </div>
          </div>

          <button
            type="button"
            disabled={busy || compliantVehicles.length === 0}
            onClick={() => setStartModalOpen(true)}
            className="w-full min-h-[50px] rounded-xl bg-emerald-600 text-white text-sm font-bold tracking-wide inline-flex items-center justify-center gap-2 hover:bg-emerald-700 active:scale-[0.99] transition disabled:opacity-50"
          >
            <Play className="w-4 h-4 fill-current" />
            START DUTY
          </button>

          {compliantVehicles.length === 0 && (
            <p className="text-xs text-rose-700 font-medium">
              No compliant active vehicle found under your vendor. Contact your dispatcher.
            </p>
          )}
        </div>

        {startModalOpen && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-4">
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
                className="w-full min-h-[50px] rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 disabled:opacity-50"
              >
                {busy ? 'Checking In...' : 'Confirm & Start Duty'}
              </button>
            </form>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <div className="bg-slate-900 text-white rounded-2xl p-4 space-y-3 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              {activeDutyLog.status === 'DUTY_COMPLETE' ? 'DUTY COMPLETE' : 'ON DUTY'}
            </div>
            <div className="text-lg font-bold font-mono mt-0.5">{activeDutyLog.vehicleRegNo}</div>
            <div className="text-xs text-slate-300 font-mono tabular-nums flex items-center gap-1.5 mt-0.5">
              <Clock className="w-3.5 h-3.5" />
              Checked in {new Date(activeDutyLog.checkInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {elapsedLabel}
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

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          {activeDutyLog.status === 'ON_DUTY' ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onCompleteDuty(activeDutyLog)}
              className="min-h-[46px] rounded-xl bg-slate-800 border border-slate-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:bg-slate-700 disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              DUTY COMPLETE
            </button>
          ) : (
            <div className="min-h-[46px] rounded-xl bg-emerald-950/60 border border-emerald-700/60 text-emerald-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              Trips Complete
            </div>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => setEndModalOpen(true)}
            className="min-h-[46px] rounded-xl bg-rose-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:bg-rose-700 disabled:opacity-50"
          >
            <LogOut className="w-4 h-4" />
            GO OFF DUTY
          </button>
        </div>
      </div>

      {endModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmEndDuty(e)}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Go Off Duty</h2>
              <button
                type="button"
                onClick={() => setEndModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Elapsed duty time today: <strong className="font-mono">{elapsedLabel}</strong>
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
              {busy ? 'Ending Duty...' : 'Confirm Off Duty'}
            </button>
          </form>
        </div>
      )}
    </>
  );
};
