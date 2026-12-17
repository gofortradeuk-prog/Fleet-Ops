import React, { useMemo, useState } from 'react';
import {
  Car,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  MessageCircle,
  MessageSquare,
  Printer,
  Shield,
  UserX,
  X,
} from 'lucide-react';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { prepareMessagesForTrips } from '../../services/messaging.service';
import { buildEmployeeTaxiUpdateMessages } from '../../services/taxi.service';
import {
  assignVendorOrUpdateStatus,
  canShowFullPassengerPhones,
  computeDelayMinutes,
  formatStopPhoneForViewer,
  updateTripEmployeeBoarding,
} from '../../services/trips.service';
import type { UserRecord } from '../../types/auth';
import type { MessageRecord } from '../../types/messaging';
import type { RosterStop, TripRecord } from '../../types/roster';
import { SendQueueModal } from '../messaging/SendQueueModal';

interface TripSheetModalProps {
  trip: TripRecord;
  currentUser: UserRecord;
  clientName: string;
  siteName: string;
  shiftName: string;
  vendorName: string;
  subVendorName?: string;
  canEditTrips: boolean;
  onClose: () => void;
  onSaved: (msg: string) => Promise<void> | void;
}

export const TripSheetModal: React.FC<TripSheetModalProps> = ({
  trip,
  currentUser,
  clientName,
  siteName,
  shiftName,
  vendorName,
  subVendorName,
  canEditTrips,
  onClose,
  onSaved,
}) => {
  const [stops, setStops] = useState<RosterStop[]>(() =>
    trip.stops.map((s) => ({
      ...s,
      boardingStatus: s.boardingStatus ?? 'Pending',
      actualTime: s.actualTime ?? null,
      delayMin: s.delayMin ?? null,
      otpVerified: Boolean(s.otpVerified),
      boardingRemark: s.boardingRemark ?? '',
    }))
  );
  const [tripRemark, setTripRemark] = useState<string>(trip.remarks ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedEmpId, setCopiedEmpId] = useState<string | null>(null);
  const [msgModal, setMsgModal] = useState<{
    title: string;
    messages: MessageRecord[];
    loading: boolean;
  } | null>(null);

  const isVendorScoped =
    currentUser.orgType === 'vendor' || currentUser.orgType === 'subvendor';
  const phonesVisible = canShowFullPassengerPhones(currentUser, trip);
  const isFinalized =
    trip.status === 'Cancelled' || trip.status === 'No-show' || Boolean(trip.rateLocked);

  const handleOpenMessaging = async (includeDriver: boolean, includeEmployees: boolean) => {
    setMsgModal({
      title: includeDriver && !includeEmployees
        ? `Message Driver — ${trip.routeCode ?? trip.routeId}`
        : `Message Employees — ${trip.routeCode ?? trip.routeId}`,
      messages: [],
      loading: true,
    });
    try {
      const res = await prepareMessagesForTrips({
        currentUser,
        trips: [trip],
        includeDriver,
        includeEmployees: isVendorScoped ? false : includeEmployees,
        driverMessageType:
          trip.status === 'Cancelled'
            ? 'DRIVER_CANCELLED'
            : trip.taxiDetails?.isExternalTaxi
            ? 'DRIVER_UPDATE'
            : 'DRIVER_ROSTER',
        employeeMessageType:
          trip.status === 'Cancelled'
            ? 'EMP_CANCELLED'
            : trip.taxiDetails?.isExternalTaxi
            ? 'EMP_CAB_CHANGE'
            : 'EMP_BOOKING',
        trigger: trip.taxiDetails?.isExternalTaxi ? 'TAXI_DEPLOYED' : 'MANUAL',
      });
      setMsgModal({
        title: includeDriver && !includeEmployees
          ? `Message Driver — ${trip.routeCode ?? trip.routeId}`
          : `Message Employees — ${trip.routeCode ?? trip.routeId}`,
        messages: res.messages,
        loading: false,
      });
    } catch (err) {
      setMsgModal(null);
      setError(extractFriendlyErrorMessage(err));
    }
  };

  const taxiEmployeeMessages = useMemo(() => {
    if (!trip.taxiDetails?.isExternalTaxi) return [];
    return buildEmployeeTaxiUpdateMessages({
      trips: [trip],
      taxiRegNo: trip.taxiDetails.cabRegNo || trip.vehicleRegNo || 'External Taxi',
      taxiDriverName: trip.taxiDetails.driverName || trip.driverName || 'Taxi Driver',
      taxiDriverPhone: trip.taxiDetails.driverPhone || trip.driverPhone || '',
    });
  }, [trip]);

  const updateStop = (idx: number, patch: Partial<RosterStop>) => {
    setStops((prev) =>
      prev.map((s, i) => {
        if (i !== idx) return s;
        const merged = { ...s, ...patch };
        if (patch.actualTime !== undefined && merged.plannedTime) {
          merged.delayMin = computeDelayMinutes(merged.plannedTime, patch.actualTime);
        }
        return merged;
      })
    );
  };

  const handleSaveBoarding = async (markAllNoShow = false) => {
    setError(null);
    setSaving(true);
    try {
      await updateTripEmployeeBoarding({
        currentUser,
        trip,
        stops,
        markAllNoShow,
        remark: tripRemark,
      });
      await onSaved(
        markAllNoShow
          ? 'Trip marked as No-show.'
          : 'Employee boarding status & pickup delays saved.'
      );
      onClose();
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleCancelTrip = async () => {
    setError(null);
    setSaving(true);
    try {
      await assignVendorOrUpdateStatus({
        currentUser,
        trip,
        nextStatus: 'Cancelled',
        remark: tripRemark || 'Cancelled from Trip Sheet',
      });
      await onSaved('Trip marked as Cancelled.');
      onClose();
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const guardRequired = Boolean(trip.guard?.required || trip.escortNeeded);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-4xl overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Trip Sheet — {trip.routeCode ?? trip.routeId}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {trip.date} · {trip.direction} · {clientName} · {siteName} · {shiftName}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(trip.driverId || trip.taxiDetails?.isExternalTaxi) && (
              <button
                type="button"
                onClick={() => void handleOpenMessaging(true, false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Message driver
              </button>
            )}
            {!isVendorScoped && trip.stops.length > 0 && (
              <button
                type="button"
                onClick={() => void handleOpenMessaging(false, true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-xs font-medium text-indigo-800 hover:bg-indigo-100"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Message employees of this trip
              </button>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Sheet
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {/* Metadata Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs border border-slate-200 rounded-lg p-3.5 bg-slate-50/70">
            <div>
              <div className="text-slate-500">Vendor / Sub-vendor</div>
              <div className="font-semibold text-slate-900 mt-0.5">{vendorName}</div>
              {subVendorName && (
                <div className="text-slate-600 mt-0.5">Sub: {subVendorName}</div>
              )}
            </div>
            <div>
              <div className="text-slate-500">Cab &amp; Driver</div>
              <div className="font-semibold text-slate-900 mt-0.5 font-mono">
                {trip.vehicleRegNo || 'Unassigned'}
              </div>
              <div className="text-slate-600 mt-0.5">
                {trip.driverName || 'No Driver'}
                {trip.driverPhone ? ` · ${trip.driverPhone}` : ''}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Planned Distance / Time</div>
              <div className="font-semibold text-slate-900 mt-0.5 font-mono tabular-nums">
                {trip.totalKm ?? 0} km · {trip.totalDurationMin ?? 0} min
              </div>
              {trip.taxiDetails?.isExternalTaxi && (
                <div className="text-amber-700 font-medium mt-0.5">
                  External Taxi ({trip.taxiDetails.supplierName || 'Ad-hoc'})
                </div>
              )}
            </div>
            <div>
              <div className="text-slate-500">Trip Status &amp; Privacy</div>
              <div className="font-semibold text-slate-900 mt-0.5">{trip.status}</div>
              <div className="text-slate-500 mt-0.5">
                {phonesVisible
                  ? 'Phones visible (authorized)'
                  : 'Employee phones masked'}
              </div>
            </div>
          </div>

          {/* Replacement Taxi Details & Employee Alerts */}
          {trip.taxiDetails?.isExternalTaxi && (
            <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-3.5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-amber-950 flex items-center gap-1.5">
                  <Car className="w-4 h-4 text-amber-700" />
                  Replacement Taxi Deployed (GPS Exempt) — {trip.taxiDetails.cabRegNo}
                </div>
                <span className="text-[11px] font-mono text-amber-900">
                  Driver: {trip.taxiDetails.driverName} ({trip.taxiDetails.driverPhone || '—'})
                  {trip.originalVehicleRegNo
                    ? ` · Replaces ${trip.originalVehicleRegNo}`
                    : ''}
                </span>
              </div>
              {taxiEmployeeMessages.length > 0 && (
                <div className="space-y-1.5 pt-1 border-t border-amber-200/80">
                  <div className="text-[11px] font-semibold text-amber-900">
                    Updated Cab Details — Send to Employees:
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {taxiEmployeeMessages.map((emp) => (
                      <div
                        key={emp.employeeDocId}
                        className="flex items-center justify-between gap-2 rounded bg-white border border-amber-200 px-2.5 py-1.5"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">
                            {emp.employeeName}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono truncate">
                            Stop @ {emp.plannedTime} · {phonesVisible ? emp.phone : 'Masked'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(emp.message).catch(() => undefined);
                              setCopiedEmpId(emp.employeeDocId);
                              window.setTimeout(() => setCopiedEmpId(null), 1800);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            {copiedEmpId === emp.employeeDocId ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            {copiedEmpId === emp.employeeDocId ? 'Copied' : 'Copy'}
                          </button>
                          <a
                            href={emp.whatsappUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-200 bg-emerald-50 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
                          >
                            <MessageCircle className="w-3 h-3" />
                            WA
                          </a>
                          <a
                            href={emp.smsUrl}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <MessageSquare className="w-3 h-3" />
                            SMS
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Guard Stop Banner */}
          {guardRequired && (
            <div className="flex items-start justify-between gap-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 font-semibold text-amber-900">
                  <Shield className="w-4 h-4 text-amber-600" />
                  GUARD STOP —{' '}
                  {trip.guard?.guardName
                    ? `${trip.guard.guardName} (${trip.guard.guardPhone || '—'})`
                    : trip.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'
                    ? 'Guard on board – vendor to assign'
                    : 'Guard Required'}
                </div>
                <div className="text-amber-800">
                  {trip.guard?.pickupPoint || 'At route origin / first employee stop'} · Status:{' '}
                  {trip.guard?.boarded ? 'Boarded' : trip.guard?.status ?? 'Pending'}
                </div>
              </div>
              <div className="font-mono font-semibold text-amber-900 shrink-0">
                {trip.guard?.pickupTime || trip.shiftTime || '—'}
              </div>
            </div>
          )}

          {/* Employee Boarding Table */}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Ordered Employee Stops ({stops.length})
              </h3>
              {trip.otpEnabled && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700">
                  <KeyRound className="w-3.5 h-3.5" />
                  Boarding OTP Enabled
                </span>
              )}
            </div>

            <div className="divide-y divide-slate-100">
              {stops.map((s, idx) => {
                const phoneDisplay = formatStopPhoneForViewer(s.phone, currentUser, trip);
                const delay = s.delayMin;
                return (
                  <div
                    key={`${s.employeeDocId}_${s.sequence}`}
                    className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-mono font-bold text-slate-500">
                          #{s.sequence}
                        </span>
                        <span className="font-semibold text-sm text-slate-900">
                          {s.employeeName}
                        </span>
                        <span className="text-xs text-slate-500 font-mono">
                          {s.employeeId} · {s.gender} · {phoneDisplay}
                        </span>
                        {trip.otpEnabled && s.otp && (
                          <span className="px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-[11px] font-mono font-semibold text-indigo-800">
                            OTP {s.otp}
                            {s.otpVerified ? ' (Verified)' : ''}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600 mt-0.5">
                        {s.zoneName} · {s.address}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="text-xs text-slate-600 font-mono">
                        Plan: <strong>{s.plannedTime || '—'}</strong>
                      </div>
                      <input
                        type="time"
                        disabled={!canEditTrips || isFinalized}
                        value={s.actualTime ?? ''}
                        onChange={(e) =>
                          updateStop(idx, { actualTime: e.target.value || null })
                        }
                        title="Actual pickup/drop time"
                        className="rounded border border-slate-300 px-2 py-1 text-xs font-mono disabled:bg-slate-50"
                      />
                      {typeof delay === 'number' && (
                        <span
                          className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded ${
                            delay > 10
                              ? 'bg-rose-50 text-rose-700'
                              : delay > 0
                              ? 'bg-amber-50 text-amber-800'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {delay > 0 ? `+${delay}m` : `${delay}m`}
                        </span>
                      )}

                      {trip.otpEnabled && canEditTrips && !isFinalized && (
                        <label className="inline-flex items-center gap-1 text-[11px] text-slate-700 cursor-pointer px-1">
                          <input
                            type="checkbox"
                            checked={Boolean(s.otpVerified)}
                            onChange={(e) => updateStop(idx, { otpVerified: e.target.checked })}
                            className="rounded border-slate-300"
                          />
                          OTP OK
                        </label>
                      )}

                      <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden text-xs">
                        {(['Boarded', 'No-show', 'Cancelled'] as const).map((st) => {
                          const active = s.boardingStatus === st;
                          return (
                            <button
                              key={st}
                              type="button"
                              disabled={!canEditTrips || isFinalized}
                              onClick={() =>
                                updateStop(idx, {
                                  boardingStatus: st,
                                  actualTime:
                                    st === 'Boarded' && !s.actualTime
                                      ? new Date().toISOString().slice(11, 16)
                                      : s.actualTime,
                                })
                              }
                              className={`px-2.5 py-1 font-medium transition disabled:opacity-60 ${
                                active
                                  ? st === 'Boarded'
                                    ? 'bg-emerald-600 text-white'
                                    : st === 'No-show'
                                    ? 'bg-amber-600 text-white'
                                    : 'bg-rose-600 text-white'
                                  : 'bg-white text-slate-600 hover:bg-slate-50'
                              }`}
                            >
                              {st}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Operational Remarks & Status History */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Trip Sheet Remarks
              </label>
              <textarea
                rows={3}
                disabled={!canEditTrips || isFinalized}
                value={tripRemark}
                onChange={(e) => setTripRemark(e.target.value)}
                placeholder="Notes on employee delays, gate wait, route change..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50"
              />
            </div>

            <div className="border border-slate-200 rounded-lg p-3 space-y-2 max-h-44 overflow-y-auto">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                Status Change Audit Log
              </div>
              {trip.statusHistory && trip.statusHistory.length > 0 ? (
                <div className="space-y-1.5 text-xs">
                  {trip.statusHistory
                    .slice()
                    .reverse()
                    .map((h, i) => (
                      <div
                        key={`${h.timestamp}_${i}`}
                        className="flex items-start justify-between gap-2 border-b border-slate-100 pb-1 last:border-0"
                      >
                        <div>
                          <span className="font-semibold text-slate-800">{h.status}</span>
                          {h.remark && (
                            <span className="text-slate-600"> — {h.remark}</span>
                          )}
                          <div className="text-[11px] text-slate-400">
                            by {h.userName || h.userId}
                          </div>
                        </div>
                        <span className="text-[11px] font-mono text-slate-400 shrink-0">
                          {h.timestamp.replace('T', ' ').slice(0, 16)}
                        </span>
                      </div>
                    ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">No recorded status transitions yet.</p>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
          {canEditTrips && !isFinalized ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveBoarding(true)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
              >
                <UserX className="w-3.5 h-3.5" />
                Mark Trip No-show
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleCancelTrip()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-300 bg-rose-50 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
              >
                Cancel Trip
              </button>
            </div>
          ) : (
            <div className="text-xs text-slate-500">
              {trip.rateLocked ? 'Rates locked — read-only view' : 'View-only mode'}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
            {canEditTrips && !isFinalized && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveBoarding(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save Boarding & Times'}
              </button>
            )}
          </div>
        </div>
      </div>

      {msgModal && (
        <SendQueueModal
          isOpen={Boolean(msgModal)}
          onClose={() => setMsgModal(null)}
          title={msgModal.title}
          subtitle={`${trip.date} · ${trip.vehicleRegNo || 'Cab pending'} · ${siteName}`}
          messages={msgModal.messages}
          currentUser={currentUser}
          tripsForCoverage={[trip]}
          loading={msgModal.loading}
          onMessagesChange={(updater) =>
            setMsgModal((prev) =>
              prev ? { ...prev, messages: updater(prev.messages) } : null
            )
          }
        />
      )}
    </div>
  );
};
