import React, { useMemo, useState } from 'react';
import { CheckCircle2, Lock, ShieldCheck, X, XCircle } from 'lucide-react';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  approveTripClosureAndLockRate,
  buildTripRateSnapshot,
  rejectTripClosure,
  submitTripClosure,
} from '../../services/trips.service';
import type { UserRecord } from '../../types/auth';
import type { GuardRulesConfig } from '../../types/guard';
import type { ShiftRecord } from '../../types/masters';
import type { RateCardRecord } from '../../types/rateCard';
import type { TripRecord } from '../../types/roster';

interface TripClosureModalProps {
  trip: TripRecord;
  currentUser: UserRecord;
  rateCards: RateCardRecord[];
  shift?: ShiftRecord | null;
  guardRules: GuardRulesConfig;
  requireApproval: boolean;
  billDeadKmPerRateCard?: boolean;
  billClientUsingTaxiVehicleType?: boolean;
  canEditTrips: boolean;
  canApproveTrips: boolean;
  onClose: () => void;
  onSaved: (msg: string) => Promise<void> | void;
}

export const TripClosureModal: React.FC<TripClosureModalProps> = ({
  trip,
  currentUser,
  rateCards,
  shift,
  guardRules,
  requireApproval,
  billDeadKmPerRateCard = false,
  billClientUsingTaxiVehicleType = false,
  canEditTrips,
  canApproveTrips,
  onClose,
  onSaved,
}) => {
  const [actualKm, setActualKm] = useState<string>(
    String(trip.closure?.actualKm ?? trip.actualKm ?? trip.totalKm ?? 0)
  );
  const [actualDurationMin, setActualDurationMin] = useState<string>(
    String(trip.closure?.actualDurationMin ?? trip.actualDurationMin ?? trip.totalDurationMin ?? 0)
  );
  const [tollAmount, setTollAmount] = useState<string>(String(trip.closure?.tollAmount ?? 0));
  const [parkingAmount, setParkingAmount] = useState<string>(
    String(trip.closure?.parkingAmount ?? 0)
  );
  const [waitingMinutes, setWaitingMinutes] = useState<string>(
    String(trip.closure?.waitingMinutes ?? 0)
  );
  const [penaltyAmount, setPenaltyAmount] = useState<string>(
    String(trip.closure?.penaltyAmount ?? 0)
  );
  const [penaltyReason, setPenaltyReason] = useState<string>(trip.closure?.penaltyReason ?? '');
  const [closureNotes, setClosureNotes] = useState<string>(trip.closure?.closureNotes ?? '');
  const [gpsApprovalReason, setGpsApprovalReason] = useState<string>(
    trip.gpsApprovalReason ?? ''
  );
  const [rejectReason, setRejectReason] = useState<string>('');
  const [showRejectBox, setShowRejectBox] = useState<boolean>(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isTaxiGpsExempt = Boolean(
    trip.gpsExempt || trip.status === 'Taxi Deployed' || trip.taxiDetails?.isExternalTaxi
  );
  const isGpsMissing = trip.gpsStatus === 'GPS_NOT_AVAILABLE' && !isTaxiGpsExempt;
  const odometerKm =
    typeof trip.startOdometer === 'number' &&
    typeof trip.endOdometer === 'number' &&
    trip.endOdometer >= trip.startOdometer
      ? Number((trip.endOdometer - trip.startOdometer).toFixed(1))
      : null;

  const locked = Boolean(trip.rateLocked);
  const previewSnapshot = useMemo(() => {
    if (trip.rateLocked && trip.rateSnapshot) {
      return trip.rateSnapshot;
    }
    return buildTripRateSnapshot({
      trip,
      actualKm: Number(actualKm) || 0,
      waitingMinutes: Number(waitingMinutes) || 0,
      tollAmount: Number(tollAmount) || 0,
      parkingAmount: Number(parkingAmount) || 0,
      penaltyAmount: Number(penaltyAmount) || 0,
      rateCards,
      shift,
      guardRules,
      billDeadKmPerRateCard,
      billClientUsingTaxiVehicleType,
      lockedBy: currentUser.name || currentUser.email,
    });
  }, [
    trip,
    actualKm,
    waitingMinutes,
    tollAmount,
    parkingAmount,
    penaltyAmount,
    rateCards,
    shift,
    guardRules,
    billDeadKmPerRateCard,
    billClientUsingTaxiVehicleType,
    currentUser,
  ]);

  const showClientRates =
    currentUser.orgType === 'platform' || currentUser.orgType === 'client';
  const showVendorRates =
    currentUser.orgType === 'platform' || currentUser.orgType === 'vendor';
  const showSubVendorRates =
    (currentUser.orgType === 'platform' ||
      currentUser.orgType === 'vendor' ||
      currentUser.orgType === 'subvendor') &&
    Boolean(trip.subVendorId);

  const handleSubmitClosure = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (isGpsMissing && gpsApprovalReason.trim().length < 4 && !requireApproval) {
      setError('GPS Not Available: enter a manual verification reason (min 4 characters) to mark Billable.');
      return;
    }
    setSaving(true);
    try {
      const res = await submitTripClosure({
        currentUser,
        trip,
        closureInput: {
          actualKm: Number(actualKm) || 0,
          actualDurationMin: Number(actualDurationMin) || 0,
          tollAmount: Number(tollAmount) || 0,
          parkingAmount: Number(parkingAmount) || 0,
          waitingMinutes: Number(waitingMinutes) || 0,
          penaltyAmount: Number(penaltyAmount) || 0,
          penaltyReason,
          closureNotes,
          gpsApprovalReason: gpsApprovalReason.trim() || undefined,
        },
        rateCards,
        shift,
        guardRules,
        requireApproval,
        billDeadKmPerRateCard,
        billClientUsingTaxiVehicleType,
      });
      await onSaved(
        res.autoApproved
          ? 'Trip closed, marked Billable, and rates locked.'
          : 'Trip closure submitted for approval.'
      );
      onClose();
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleApproveAndLock = async () => {
    setError(null);
    if (isGpsMissing && gpsApprovalReason.trim().length < 4) {
      setError('GPS Not Available: enter a manual verification reason (min 4 characters) before locking rates.');
      return;
    }
    setSaving(true);
    try {
      await approveTripClosureAndLockRate({
        currentUser,
        trip: {
          ...trip,
          closure: {
            actualKm: Number(actualKm) || 0,
            actualDurationMin: Number(actualDurationMin) || 0,
            tollAmount: Number(tollAmount) || 0,
            parkingAmount: Number(parkingAmount) || 0,
            waitingMinutes: Number(waitingMinutes) || 0,
            penaltyAmount: Number(penaltyAmount) || 0,
            penaltyReason: penaltyReason || null,
            closureNotes: closureNotes || null,
            closureStatus: 'Pending Approval',
          },
        },
        rateCards,
        shift,
        guardRules,
        billDeadKmPerRateCard,
        billClientUsingTaxiVehicleType,
        gpsApprovalReason: gpsApprovalReason.trim() || undefined,
      });
      await onSaved('Trip closure approved: Billable & rates permanently locked.');
      onClose();
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleReject = async () => {
    setError(null);
    setSaving(true);
    try {
      await rejectTripClosure({
        currentUser,
        trip,
        reason: rejectReason,
      });
      await onSaved('Trip closure rejected and returned for correction.');
      onClose();
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">
                Trip Closure &amp; Rate Lock — {trip.routeCode ?? trip.routeId}
              </h2>
              {locked && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-700">
                  <Lock className="w-3 h-3" />
                  Rate Locked · Billable
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {trip.date} · Planned: {trip.totalKm ?? 0} km / {trip.totalDurationMin ?? 0} min ·
              Closure Status: {trip.closure?.closureStatus ?? 'Open'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmitClosure} className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {locked && trip.rateLockedAt && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                Approved by <strong>{trip.rateLockedBy || 'Approver'}</strong> on{' '}
                {trip.rateLockedAt.replace('T', ' ').slice(0, 16)}. Snapshot rates are frozen
                against future rate card edits.
              </span>
            </div>
          )}

          {trip.closure?.closureStatus === 'Rejected' && trip.closure.rejectionReason && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <strong>Returned for Correction:</strong> {trip.closure.rejectionReason}
            </div>
          )}

          {/* GPS vs Planned vs Odometer Audit Comparison */}
          <div
            className={`rounded-lg border p-3 space-y-2 text-xs ${
              isGpsMissing
                ? 'border-rose-200 bg-rose-50'
                : trip.kmVarianceFlagged
                ? 'border-amber-200 bg-amber-50'
                : 'border-slate-200 bg-slate-50'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-900">
              <span>Distance Telemetry Audit (Planned vs GPS vs Odometer)</span>
              {isTaxiGpsExempt ? (
                <span className="rounded bg-amber-600 px-2 py-0.5 text-[11px] text-white">
                  External Taxi — GPS Exempt
                </span>
              ) : isGpsMissing ? (
                <span className="rounded bg-rose-600 px-2 py-0.5 text-[11px] text-white">
                  GPS Not Available — Manual Reason Required
                </span>
              ) : trip.kmVarianceFlagged ? (
                <span className="rounded bg-amber-600 px-2 py-0.5 text-[11px] text-white">
                  Variance Alert: {trip.kmVariancePct?.toFixed(1)}%
                </span>
              ) : (
                <span className="rounded bg-emerald-600 px-2 py-0.5 text-[11px] text-white">
                  GPS Verified
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
              <div className="rounded bg-white px-2.5 py-1.5 border border-slate-200">
                <div className="text-slate-500 font-sans">Planned Km</div>
                <div className="font-bold text-slate-900">{(trip.totalKm ?? 0).toFixed(1)} km</div>
              </div>
              <div className="rounded bg-white px-2.5 py-1.5 border border-slate-200">
                <div className="text-slate-500 font-sans">GPS Km</div>
                <div className="font-bold text-slate-900">
                  {isGpsMissing
                    ? 'Unavailable'
                    : trip.gpsKm != null
                    ? `${trip.gpsKm.toFixed(1)} km`
                    : 'Pending'}
                </div>
              </div>
              <div className="rounded bg-white px-2.5 py-1.5 border border-slate-200">
                <div className="text-slate-500 font-sans">Driver Odometer</div>
                <div className="font-bold text-slate-900">
                  {odometerKm != null ? `${odometerKm.toFixed(1)} km` : '—'}
                </div>
              </div>
            </div>
            {isGpsMissing && !locked && (
              <label className="block text-[11px] font-medium text-rose-900 pt-1">
                Manual Verification Reason (required for billing without GPS) *
                <input
                  type="text"
                  value={gpsApprovalReason}
                  onChange={(e) => setGpsApprovalReason(e.target.value)}
                  placeholder="e.g. Verified via driver odometer start/end photo and client toll slip"
                  className="mt-1 w-full rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                />
              </label>
            )}
            {trip.gpsApprovalReason && locked && (
              <div className="text-[11px] text-slate-700">
                <strong>Manual GPS Override Note:</strong> {trip.gpsApprovalReason}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Actual Distance (km)
              <input
                type="number"
                min={0}
                max={5000}
                step="0.1"
                disabled={locked || !canEditTrips}
                value={actualKm}
                onChange={(e) => setActualKm(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-50"
              />
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Actual Duration (min)
              <input
                type="number"
                min={0}
                max={2880}
                disabled={locked || !canEditTrips}
                value={actualDurationMin}
                onChange={(e) => setActualDurationMin(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-50"
              />
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Waiting Minutes
              <input
                type="number"
                min={0}
                max={1440}
                disabled={locked || !canEditTrips}
                value={waitingMinutes}
                onChange={(e) => setWaitingMinutes(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-50"
              />
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Toll Amount (INR)
              <input
                type="number"
                min={0}
                step="0.01"
                disabled={locked || !canEditTrips}
                value={tollAmount}
                onChange={(e) => setTollAmount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-50"
              />
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Parking Amount (INR)
              <input
                type="number"
                min={0}
                step="0.01"
                disabled={locked || !canEditTrips}
                value={parkingAmount}
                onChange={(e) => setParkingAmount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-50"
              />
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Penalty Deduction (INR)
              <input
                type="number"
                min={0}
                step="0.01"
                disabled={locked || !canEditTrips}
                value={penaltyAmount}
                onChange={(e) => setPenaltyAmount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-50"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Penalty Reason
              <input
                type="text"
                disabled={locked || !canEditTrips}
                value={penaltyReason}
                onChange={(e) => setPenaltyReason(e.target.value)}
                placeholder="Late arrival, no AC, missing guard..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Closure Notes
              <input
                type="text"
                disabled={locked || !canEditTrips}
                value={closureNotes}
                onChange={(e) => setClosureNotes(e.target.value)}
                placeholder="Toll receipt ref, route deviation note..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50"
              />
            </label>
          </div>

          {/* Role-Isolated Rate Snapshot Preview */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-700">
              {locked ? 'Frozen Rate Snapshot' : 'Estimated Rate Snapshot (as of Trip Date)'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              {showClientRates && (
                <div className="bg-white rounded-lg border border-slate-200 p-3 space-y-1 font-mono tabular-nums">
                  <div className="font-sans font-semibold text-slate-800 flex items-center justify-between gap-1">
                    <span>Client Billable</span>
                    {previewSnapshot.servedByTaxi && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px]">
                        {previewSnapshot.annexureNote || 'Served by taxi'}
                      </span>
                    )}
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Base</span>
                    <span>₹{previewSnapshot.clientBaseRate.toFixed(0)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Guard + Night</span>
                    <span>
                      ₹{(previewSnapshot.clientGuardAmount + previewSnapshot.clientNightAmount).toFixed(0)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Wait + Toll + Park</span>
                    <span>
                      ₹
                      {(
                        previewSnapshot.clientWaitingAmount +
                        previewSnapshot.clientTollAmount +
                        previewSnapshot.clientParkingAmount
                      ).toFixed(0)}
                    </span>
                  </div>
                  {Number(trip.deadKm ?? 0) > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Dead Km ({Number(trip.deadKm).toFixed(1)} km)</span>
                      <span>
                        {previewSnapshot.deadKmBilled
                          ? `₹${Number(previewSnapshot.clientDeadKmAmount ?? 0).toFixed(0)}`
                          : 'Unbilled'}
                      </span>
                    </div>
                  )}
                  {previewSnapshot.clientPenaltyAmount > 0 && (
                    <div className="flex justify-between text-rose-600">
                      <span>Penalty</span>
                      <span>-₹{previewSnapshot.clientPenaltyAmount.toFixed(0)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-slate-900 border-t border-slate-100 pt-1">
                    <span>Total</span>
                    <span>₹{previewSnapshot.clientTotalBillable.toFixed(0)}</span>
                  </div>
                </div>
              )}

              {showVendorRates && (
                <div className="bg-white rounded-lg border border-slate-200 p-3 space-y-1 font-mono tabular-nums">
                  <div className="font-sans font-semibold text-slate-800 flex items-center justify-between gap-1">
                    <span>Vendor Payable</span>
                    {previewSnapshot.vendorPayableNote && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-800 text-[10px]">
                        {previewSnapshot.vendorPayableNote}
                      </span>
                    )}
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Base</span>
                    <span>₹{previewSnapshot.vendorBaseRate.toFixed(0)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Guard + Night</span>
                    <span>
                      ₹{(previewSnapshot.vendorGuardAmount + previewSnapshot.vendorNightAmount).toFixed(0)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Wait + Toll + Park</span>
                    <span>
                      ₹
                      {(
                        previewSnapshot.vendorWaitingAmount +
                        previewSnapshot.vendorTollAmount +
                        previewSnapshot.vendorParkingAmount
                      ).toFixed(0)}
                    </span>
                  </div>
                  {Number(trip.deadKm ?? 0) > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Dead Km ({Number(trip.deadKm).toFixed(1)} km)</span>
                      <span>
                        {previewSnapshot.deadKmBilled
                          ? `₹${Number(previewSnapshot.vendorDeadKmAmount ?? 0).toFixed(0)}`
                          : 'Unbilled'}
                      </span>
                    </div>
                  )}
                  {previewSnapshot.vendorPenaltyAmount > 0 && (
                    <div className="flex justify-between text-rose-600">
                      <span>Penalty</span>
                      <span>-₹{previewSnapshot.vendorPenaltyAmount.toFixed(0)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-slate-900 border-t border-slate-100 pt-1">
                    <span>Total</span>
                    <span>₹{previewSnapshot.vendorTotalPayable.toFixed(0)}</span>
                  </div>
                </div>
              )}

              {showSubVendorRates && (
                <div className="bg-white rounded-lg border border-slate-200 p-3 space-y-1 font-mono tabular-nums">
                  <div className="font-sans font-semibold text-slate-800">Sub-vendor Payable</div>
                  <div className="flex justify-between text-slate-600">
                    <span>Base</span>
                    <span>₹{previewSnapshot.subVendorBaseRate.toFixed(0)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Guard + Night</span>
                    <span>
                      ₹
                      {(
                        previewSnapshot.subVendorGuardAmount + previewSnapshot.subVendorNightAmount
                      ).toFixed(0)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Wait + Toll + Park</span>
                    <span>
                      ₹
                      {(
                        previewSnapshot.subVendorWaitingAmount +
                        previewSnapshot.subVendorTollAmount +
                        previewSnapshot.subVendorParkingAmount
                      ).toFixed(0)}
                    </span>
                  </div>
                  <div className="flex justify-between font-bold text-slate-900 border-t border-slate-100 pt-1">
                    <span>Total</span>
                    <span>₹{previewSnapshot.subVendorTotalPayable.toFixed(0)}</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {showRejectBox && !locked && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 space-y-2">
              <label className="block text-xs font-semibold text-rose-900">
                Rejection Reason *
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="e.g. Toll receipt amount mismatch"
                  className="flex-1 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleReject()}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
                >
                  Confirm Reject
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>

            {!locked && (
              <div className="flex flex-wrap items-center gap-2">
                {canApproveTrips && (
                  <>
                    {trip.closure && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setShowRejectBox((v) => !v)}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-rose-300 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Reject
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleApproveAndLock()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      Approve &amp; Lock Rate
                    </button>
                  </>
                )}

                {canEditTrips && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {saving
                      ? 'Saving...'
                      : requireApproval
                      ? 'Submit Closure'
                      : 'Close & Mark Billable'}
                  </button>
                )}
              </div>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
