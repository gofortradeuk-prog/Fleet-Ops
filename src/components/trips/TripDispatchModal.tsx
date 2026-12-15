import React, { useMemo, useState } from 'react';
import { AlertTriangle, Car, RefreshCw, Send, ShieldCheck, Truck, Users, X } from 'lucide-react';
import { getEligibleFleetForDate } from '../../lib/rosterEngine';
import {
  assignCompliantCabAndDriver,
  assignVendorOrUpdateStatus,
  delegateTripToSubVendor,
  reallocateTripAssets,
} from '../../services/trips.service';
import type { UserRecord, VendorRecord } from '../../types/auth';
import type { DriverRecord, FleetAvailabilityRecord, VehicleRecord } from '../../types/fleet';
import type { TripRecord, TripTaxiDeployment } from '../../types/roster';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';

interface TripDispatchModalProps {
  trip: TripRecord;
  currentUser: UserRecord;
  vendors: VendorRecord[];
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  availability: FleetAvailabilityRecord[];
  allTripsSameDate: TripRecord[];
  initialMode?: 'ASSIGN' | 'DELEGATE' | 'REALLOCATE';
  onClose: () => void;
  onSaved: (msg: string) => Promise<void> | void;
}

const REALLOCATION_REASONS = [
  'Vehicle breakdown',
  'Driver absent',
  'Compliance expiry hold',
  'Vendor capacity shortage',
  'Client schedule change',
];

export const TripDispatchModal: React.FC<TripDispatchModalProps> = ({
  trip,
  currentUser,
  vendors,
  vehicles,
  drivers,
  availability,
  allTripsSameDate,
  initialMode = 'ASSIGN',
  onClose,
  onSaved,
}) => {
  const isPlatformOrClient =
    currentUser.orgType === 'platform' || currentUser.orgType === 'client';
  const isVendorUser = currentUser.orgType === 'vendor';
  const isSubVendorUser = currentUser.orgType === 'subvendor';

  const [mode, setMode] = useState<'ASSIGN' | 'DELEGATE' | 'REALLOCATE'>(initialMode);
  const [vendorId, setVendorId] = useState<string>(
    trip.vendorId ?? (isVendorUser ? currentUser.orgId : '')
  );
  const [subVendorId, setSubVendorId] = useState<string>(
    trip.subVendorId ?? (isSubVendorUser ? currentUser.orgId : '')
  );
  const [useTaxi, setUseTaxi] = useState<boolean>(Boolean(trip.taxiDetails?.isExternalTaxi));
  const [vehicleId, setVehicleId] = useState<string>(trip.vehicleId ?? '');
  const [driverId, setDriverId] = useState<string>(trip.driverId ?? '');
  const [markDispatched, setMarkDispatched] = useState<boolean>(true);
  const [remark, setRemark] = useState<string>('');
  const [reallocReasonPreset, setReallocReasonPreset] = useState<string>('Vehicle breakdown');
  const [reallocReasonCustom, setReallocReasonCustom] = useState<string>('');

  const [taxiSupplier, setTaxiSupplier] = useState(trip.taxiDetails?.supplierName ?? '');
  const [taxiCabRegNo, setTaxiCabRegNo] = useState(trip.taxiDetails?.cabRegNo ?? '');
  const [taxiDriverName, setTaxiDriverName] = useState(trip.taxiDetails?.driverName ?? '');
  const [taxiDriverPhone, setTaxiDriverPhone] = useState(trip.taxiDetails?.driverPhone ?? '');
  const [taxiFixedAmount, setTaxiFixedAmount] = useState<string>(
    trip.taxiDetails?.fixedAmount != null ? String(trip.taxiDetails.fixedAmount) : ''
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const primaryVendors = useMemo(
    () =>
      vendors.filter(
        (v) =>
          !v.isDeleted &&
          v.level === 'vendor' &&
          (v.status === 'Active' || v.status === 'active')
      ),
    [vendors]
  );

  const scopedSubVendors = useMemo(() => {
    const activeVendor = vendorId || trip.vendorId || '';
    return vendors.filter(
      (v) =>
        !v.isDeleted &&
        v.level === 'subvendor' &&
        (v.status === 'Active' || v.status === 'active') &&
        (!activeVendor || v.parentVendorId === activeVendor)
    );
  }, [vendors, vendorId, trip.vendorId]);

  const busyIds = useMemo(() => {
    const busyV = new Set<string>();
    const busyD = new Set<string>();
    for (const t of allTripsSameDate) {
      if (t.id === trip.id) continue;
      if (t.status === 'Cancelled' || t.status === 'Completed' || t.status === 'No-show') continue;
      if (t.shiftId === trip.shiftId) {
        if (t.vehicleId) busyV.add(t.vehicleId);
        if (t.driverId) busyD.add(t.driverId);
      }
    }
    return { busyV, busyD };
  }, [allTripsSameDate, trip.id, trip.shiftId]);

  const { eligibleVehicles, eligibleDrivers } = useMemo(() => {
    const base = getEligibleFleetForDate({
      clientId: trip.clientId,
      date: trip.date,
      vehicles,
      drivers,
      vendors,
      availability,
      busyVehicleIds: busyIds.busyV,
      busyDriverIds: busyIds.busyD,
    });

    const ownerScope =
      subVendorId ||
      (isSubVendorUser ? currentUser.orgId : '') ||
      vendorId ||
      (isVendorUser ? currentUser.orgId : '');

    const fv = ownerScope
      ? base.eligibleVehicles.filter(
          (v) => v.ownerVendorId === ownerScope || v.parentVendorId === ownerScope
        )
      : base.eligibleVehicles;

    const fd = ownerScope
      ? base.eligibleDrivers.filter(
          (d) => d.ownerVendorId === ownerScope || d.parentVendorId === ownerScope
        )
      : base.eligibleDrivers;

    return { eligibleVehicles: fv, eligibleDrivers: fd };
  }, [
    trip.clientId,
    trip.date,
    vehicles,
    drivers,
    vendors,
    availability,
    busyIds,
    subVendorId,
    vendorId,
    isVendorUser,
    isSubVendorUser,
    currentUser.orgId,
  ]);

  const handleVehicleChange = (nextVehicleId: string) => {
    setVehicleId(nextVehicleId);
    const v = vehicles.find((x) => x.id === nextVehicleId);
    if (v?.defaultDriverId && eligibleDrivers.some((d) => d.id === v.defaultDriverId)) {
      setDriverId(v.defaultDriverId);
    }
  };

  const buildTaxiObj = (): TripTaxiDeployment | null =>
    useTaxi
      ? {
          isExternalTaxi: true,
          supplierName: taxiSupplier.trim(),
          cabRegNo: taxiCabRegNo.trim().toUpperCase(),
          driverName: taxiDriverName.trim(),
          driverPhone: taxiDriverPhone.trim(),
          fixedAmount: taxiFixedAmount.trim() ? Number(taxiFixedAmount) : null,
          notes: remark.trim(),
        }
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      if (mode === 'DELEGATE') {
        const sub = scopedSubVendors.find((s) => s.id === subVendorId);
        if (!sub) {
          throw new Error('Select a valid sub-vendor under the assigned vendor.');
        }
        await delegateTripToSubVendor({
          currentUser,
          trip,
          subVendor: sub,
          remark,
        });
        await onSaved(`Delegated to sub-vendor ${sub.tradeName || sub.legalName}.`);
        onClose();
        return;
      }

      if (mode === 'REALLOCATE') {
        const fullReason =
          reallocReasonCustom.trim().length > 0
            ? `${reallocReasonPreset}: ${reallocReasonCustom.trim()}`
            : reallocReasonPreset;
        const selectedVehicle = !useTaxi
          ? eligibleVehicles.find((v) => v.id === vehicleId) ?? null
          : null;
        const selectedDriver = !useTaxi
          ? eligibleDrivers.find((d) => d.id === driverId) ?? null
          : null;

        await reallocateTripAssets({
          currentUser,
          trip,
          vendorId: vendorId || trip.vendorId || null,
          subVendorId: subVendorId || null,
          vehicle: selectedVehicle,
          driver: selectedDriver,
          taxiDetails: buildTaxiObj(),
          reason: fullReason,
        });
        await onSaved('Trip re-allocated and stakeholders notified.');
        onClose();
        return;
      }

      // ASSIGN mode
      if (!useTaxi && !vehicleId && !driverId && isPlatformOrClient && vendorId && vendorId !== trip.vendorId) {
        await assignVendorOrUpdateStatus({
          currentUser,
          trip,
          vendorId,
          subVendorId: subVendorId || null,
          nextStatus: subVendorId ? 'Sub-vendor Assigned' : 'Vendor Assigned',
          remark,
        });
        await onSaved('Vendor assigned to trip for cab & driver allocation.');
        onClose();
        return;
      }

      const selectedVehicle = !useTaxi
        ? eligibleVehicles.find((v) => v.id === vehicleId) ?? null
        : null;
      const selectedDriver = !useTaxi
        ? eligibleDrivers.find((d) => d.id === driverId) ?? null
        : null;

      await assignCompliantCabAndDriver({
        currentUser,
        trip,
        vendorId: isPlatformOrClient ? vendorId || null : trip.vendorId,
        subVendorId: isSubVendorUser ? trip.subVendorId : subVendorId || null,
        vehicle: selectedVehicle,
        driver: selectedDriver,
        taxiDetails: buildTaxiObj(),
        markDispatched,
        remark,
      });
      await onSaved(
        markDispatched
          ? 'Compliant vehicle & driver assigned and trip dispatched.'
          : 'Compliant vehicle & driver assigned to trip.'
      );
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
            <h2 className="text-base font-bold text-slate-900">
              Dispatch &amp; Fleet Allocation — {trip.routeCode ?? trip.routeId}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {trip.date} · {trip.direction} · {trip.vehicleTypeName || trip.vehicleTypeId} ·{' '}
              {trip.stops.length} stop(s)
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

        {/* Mode Tabs */}
        <div className="px-5 pt-3 border-b border-slate-200 flex gap-2">
          <button
            type="button"
            onClick={() => setMode('ASSIGN')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition ${
              mode === 'ASSIGN'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <Car className="w-3.5 h-3.5" />
              Assign Cab / Vendor
            </span>
          </button>

          {!isSubVendorUser && (trip.vendorId || isVendorUser) && (
            <button
              type="button"
              onClick={() => setMode('DELEGATE')}
              className={`px-3 py-2 text-xs font-semibold border-b-2 transition ${
                mode === 'DELEGATE'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5" />
                Delegate to Sub-vendor
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setMode('REALLOCATE')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition ${
              mode === 'REALLOCATE'
                ? 'border-amber-600 text-amber-800'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5" />
              Re-allocate (Breakdown / Absent)
            </span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {mode === 'REALLOCATE' && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 space-y-2.5">
              <div className="text-xs font-semibold text-amber-900">
                Mandatory Re-allocation Reason (notifies Client, Vendor &amp; Sub-vendor)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={reallocReasonPreset}
                  onChange={(e) => setReallocReasonPreset(e.target.value)}
                  className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-medium text-slate-800"
                >
                  {REALLOCATION_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={reallocReasonCustom}
                  onChange={(e) => setReallocReasonCustom(e.target.value)}
                  placeholder="Optional details (e.g. KA01AB1234 punctured)..."
                  className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs"
                />
              </div>
            </div>
          )}

          {/* Vendor / Sub-vendor selection */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {isPlatformOrClient && mode !== 'DELEGATE' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Primary Vendor
                </label>
                <select
                  value={vendorId}
                  onChange={(e) => {
                    setVendorId(e.target.value);
                    setSubVendorId('');
                    setVehicleId('');
                    setDriverId('');
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Unassigned (Planned)</option>
                  {primaryVendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.tradeName || v.legalName} ({v.code})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!isSubVendorUser && (
              <div className={mode === 'DELEGATE' ? 'sm:col-span-2' : ''}>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Sub-vendor {mode === 'DELEGATE' ? '*' : '(Optional)'}
                </label>
                <select
                  value={subVendorId}
                  onChange={(e) => {
                    setSubVendorId(e.target.value);
                    setVehicleId('');
                    setDriverId('');
                  }}
                  required={mode === 'DELEGATE'}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">
                    {mode === 'DELEGATE'
                      ? 'Choose sub-vendor to delegate...'
                      : 'Direct by Primary Vendor'}
                  </option>
                  {scopedSubVendors.map((sv) => (
                    <option key={sv.id} value={sv.id}>
                      {sv.tradeName || sv.legalName} ({sv.code})
                    </option>
                  ))}
                </select>
                {scopedSubVendors.length === 0 && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    No active sub-vendors linked under this vendor.
                  </p>
                )}
              </div>
            )}
          </div>

          {mode !== 'DELEGATE' && (
            <>
              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs text-slate-700">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    Showing <strong>{eligibleVehicles.length}</strong> compliant vehicles &amp;{' '}
                    <strong>{eligibleDrivers.length}</strong> compliant drivers available on{' '}
                    {trip.date}
                  </span>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useTaxi}
                    onChange={(e) => setUseTaxi(e.target.checked)}
                    className="rounded border-slate-300 text-slate-900"
                  />
                  External Taxi
                </label>
              </div>

              {!useTaxi ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Compliant Vehicle
                    </label>
                    <select
                      value={vehicleId}
                      onChange={(e) => handleVehicleChange(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="">Select compliant vehicle...</option>
                      {eligibleVehicles.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.regNo} · {v.seatingCapacity} seats ({v.fuelType})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Compliant Driver
                    </label>
                    <select
                      value={driverId}
                      onChange={(e) => setDriverId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="">Select compliant driver...</option>
                      {eligibleDrivers.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} · {d.phone}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 p-3.5 space-y-3 bg-slate-50/60">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <Truck className="w-4 h-4 text-slate-600" />
                    Ad-hoc / External Taxi Deployment
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={taxiSupplier}
                      onChange={(e) => setTaxiSupplier(e.target.value)}
                      placeholder="Taxi Agency / Supplier name"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                    <input
                      type="text"
                      value={taxiCabRegNo}
                      onChange={(e) => setTaxiCabRegNo(e.target.value)}
                      placeholder="Cab Registration No. *"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm uppercase font-mono"
                      required={useTaxi}
                    />
                    <input
                      type="text"
                      value={taxiDriverName}
                      onChange={(e) => setTaxiDriverName(e.target.value)}
                      placeholder="Driver Name *"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      required={useTaxi}
                    />
                    <input
                      type="tel"
                      value={taxiDriverPhone}
                      onChange={(e) => setTaxiDriverPhone(e.target.value)}
                      placeholder="Driver Phone"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                    />
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={taxiFixedAmount}
                      onChange={(e) => setTaxiFixedAmount(e.target.value)}
                      placeholder="Fixed Taxi Amount (INR, optional)"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono sm:col-span-2"
                    />
                  </div>
                </div>
              )}

              {mode === 'ASSIGN' && (useTaxi || (vehicleId && driverId)) && (
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={markDispatched}
                    onChange={(e) => setMarkDispatched(e.target.checked)}
                    className="rounded border-slate-300 text-slate-900"
                  />
                  Mark trip as Dispatched immediately (push to Driver App)
                </label>
              )}
            </>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Dispatch / Allocation Remark (logged in status history)
            </label>
            <input
              type="text"
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder="Optional note for vendor / driver..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {saving
                ? 'Saving...'
                : mode === 'DELEGATE'
                ? 'Delegate to Sub-vendor'
                : mode === 'REALLOCATE'
                ? 'Confirm Re-allocation'
                : markDispatched && (useTaxi || (vehicleId && driverId))
                ? 'Assign & Dispatch'
                : 'Save Allocation'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
