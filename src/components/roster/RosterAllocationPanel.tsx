import React from 'react';
import {
  AlertCircle,
  Car,
  CheckCircle2,
  Clock,
  GitMerge,
  PhoneForwarded,
  ShieldAlert,
} from 'lucide-react';
import {
  DETOUR_BILLING_ORIGIN,
  calculateRouteBillingDistance,
} from '../../lib/detourDistance';
import { resolveLinkedDriverForVehicle } from '../../lib/rosterEngine';
import type { UserRecord, VendorRecord } from '../../types/auth';
import { isAttachedCab, type DriverRecord, type VehicleRecord } from '../../types/fleet';
import type { GuardMode } from '../../types/guard';
import type { ZoneRecord, VehicleTypeRecord } from '../../types/masters';
import type { FleetGapSummary, RosterDirection, RosterRoute } from '../../types/roster';

interface RosterAllocationPanelProps {
  currentUser: UserRecord;
  routes: RosterRoute[];
  fleetGap: FleetGapSummary;
  vendors: VendorRecord[];
  eligibleVehicles: VehicleRecord[];
  allVehicles?: VehicleRecord[];
  vehicleTypes?: VehicleTypeRecord[];
  busyVehicleIds?: Set<string>;
  eligibleDrivers: DriverRecord[];
  allDrivers?: DriverRecord[];
  zones?: ZoneRecord[];
  direction?: RosterDirection;
  canEditAllocation: boolean;
  onUpdateRouteAllocation: (
    routeId: string,
    patch: Partial<
      Pick<
        RosterRoute,
        | 'vendorId'
        | 'subVendorId'
        | 'vehicleId'
        | 'vehicleRegNo'
        | 'driverId'
        | 'driverName'
        | 'driverPhone'
        | 'allocationStatus'
      >
    >
  ) => Promise<void>;
  onOpenClubbing: () => void;
  onShortfallAction: (action: 'REQUEST_EXTRA_CABS' | 'SPLIT_SHIFT' | 'ESCALATE') => void;
  guardMode?: GuardMode;
  guardOccupiesSeat?: boolean;
  showGuardAdvisory?: boolean;
  onToggleRouteGuard?: (route: RosterRoute, checked: boolean) => Promise<void>;
}

export const RosterAllocationPanel: React.FC<RosterAllocationPanelProps> = ({
  currentUser,
  routes,
  fleetGap,
  vendors,
  eligibleVehicles,
  allVehicles,
  vehicleTypes,
  busyVehicleIds,
  eligibleDrivers,
  allDrivers,
  zones,
  direction = 'DROP',
  canEditAllocation,
  onUpdateRouteAllocation,
  onOpenClubbing,
  onShortfallAction,
  guardOccupiesSeat = false,
  showGuardAdvisory = true,
  onToggleRouteGuard,
}) => {
  const isVendorPortal =
    currentUser.orgType === 'vendor' || currentUser.orgType === 'subvendor';

  const primaryVendors = vendors.filter(
    (v) => !v.isDeleted && v.level === 'vendor' && (v.status === 'Active' || v.status === 'active')
  );
  const subVendors = vendors.filter(
    (v) => !v.isDeleted && v.level === 'subvendor' && (v.status === 'Active' || v.status === 'active')
  );

  const usedVehicleIds = new Set(
    routes.map((r) => r.vehicleId).filter((id): id is string => Boolean(id))
  );
  const usedDriverIds = new Set(
    routes.map((r) => r.driverId).filter((id): id is string => Boolean(id))
  );

  const zoneNameById = new Map<string, string>();
  for (const z of zones ?? []) {
    if (z.name?.trim()) zoneNameById.set(z.id, z.name.trim());
  }

  const getRouteZoneLabel = (route: RosterRoute): { display: string; full: string } => {
    const seen = new Set<string>();
    const names: string[] = [];
    const push = (raw?: string | null) => {
      const clean = (raw ?? '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      names.push(clean);
    };

    if (route.primaryZoneId) push(zoneNameById.get(route.primaryZoneId));
    for (const stop of route.stops ?? []) {
      push(stop.zoneName || (stop.zoneId ? zoneNameById.get(stop.zoneId) : ''));
    }
    for (const zid of route.zoneIds ?? []) {
      push(zoneNameById.get(zid));
    }

    if (names.length === 0) {
      return { display: route.code, full: route.code };
    }
    const full = names.join(' + ');
    const display =
      names.length <= 2 ? full : `${names.slice(0, 2).join(' + ')} +${names.length - 2}`;
    return { display, full };
  };

  return (
    <div className="space-y-6">
      {/* Fleet Gap Panel */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Fleet Gap & Compliance Availability
            </h3>
            <p className="text-xs text-slate-500">
              Only active, compliant vehicles and drivers not on maintenance/leave blocks are counted as available.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
              Required: {fleetGap.totalRequired}
            </span>
            <span className="rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
              Allocated: {fleetGap.totalAllocated}
            </span>
            <span
              className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                fleetGap.totalShortfall > 0
                  ? 'bg-red-50 text-red-700'
                  : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              Shortfall: {fleetGap.totalShortfall}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-2 pr-4">Vehicle Type</th>
                <th className="py-2 pr-4">Usable Seats</th>
                <th className="py-2 pr-4">Required</th>
                <th className="py-2 pr-4">Available Compliant</th>
                <th className="py-2 pr-4">Allocated</th>
                <th className="py-2">Shortfall</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {fleetGap.rows.map((row) => (
                <tr key={row.vehicleTypeId}>
                  <td className="py-2.5 pr-4 font-medium text-slate-900">
                    {row.vehicleTypeName}
                  </td>
                  <td className="py-2.5 pr-4 text-slate-600">{row.usableSeats}</td>
                  <td className="py-2.5 pr-4 font-semibold text-slate-900">
                    {row.requiredCount}
                  </td>
                  <td className="py-2.5 pr-4 text-slate-700">{row.availableFleetCount}</td>
                  <td className="py-2.5 pr-4 text-emerald-700 font-medium">
                    {row.allocatedCount}
                  </td>
                  <td className="py-2.5">
                    {row.shortfallCount > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
                        -{row.shortfallCount} short
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Covered
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Shortfall Suggestions & Unassigned Employees */}
        {(fleetGap.totalShortfall > 0 || fleetGap.unassignedEmployeeNames.length > 0) && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-amber-900">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span className="text-sm font-semibold">
                  Fleet Shortfall Action Plan ({fleetGap.unassignedEmployeeNames.length}{' '}
                  unassigned passenger(s))
                </span>
              </div>
              {!isVendorPortal && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={onOpenClubbing}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                  >
                    <GitMerge className="h-3.5 w-3.5" />
                    Club Routes
                  </button>
                  <button
                    type="button"
                    onClick={() => onShortfallAction('REQUEST_EXTRA_CABS')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100"
                  >
                    <PhoneForwarded className="h-3.5 w-3.5" />
                    Request Extra Cabs
                  </button>
                  <button
                    type="button"
                    onClick={() => onShortfallAction('SPLIT_SHIFT')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100"
                  >
                    <Clock className="h-3.5 w-3.5" />
                    Split Shift Timing
                  </button>
                  <button
                    type="button"
                    onClick={() => onShortfallAction('ESCALATE')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Escalate
                  </button>
                </div>
              )}
            </div>

            {fleetGap.unassignedEmployeeNames.length > 0 && (
              <p className="text-xs text-amber-900">
                <strong>Unassigned passengers:</strong>{' '}
                {fleetGap.unassignedEmployeeNames.slice(0, 12).join(', ')}
                {fleetGap.unassignedEmployeeNames.length > 12 &&
                  ` +${fleetGap.unassignedEmployeeNames.length - 12} more`}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Route Cab & Vendor Assignment Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Car className="h-4 w-4 text-slate-700" />
          <h3 className="text-base font-semibold text-slate-900">
            Route-wise Cab, Vendor & Sub-vendor Assignment
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-2 pr-3">Zone / Route</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Primary Vendor</th>
                <th className="py-2 pr-3">Sub-vendor</th>
                <th className="py-2 pr-3">Compliant Cab</th>
                <th className="py-2 pr-3">Compliant Driver</th>
                <th className="py-2">Guard</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {routes.map((route) => {
                const routeSubVendors = subVendors.filter(
                  (sv) => !route.vendorId || sv.parentVendorId === route.vendorId
                );

                const vehicleTypeNameById = new Map<string, string>();
                for (const vt of vehicleTypes ?? []) {
                  vehicleTypeNameById.set(vt.id, vt.name);
                }

                const matchesVendorScope = (v: VehicleRecord): boolean => {
                  if (!route.vendorId && !route.subVendorId) return true;
                  if (route.subVendorId) {
                    return v.ownerVendorId === route.subVendorId;
                  }
                  return (
                    v.ownerVendorId === route.vendorId ||
                    v.parentVendorId === route.vendorId
                  );
                };

                const freeEligibleForRoute = eligibleVehicles.filter(
                  (v) => v.id === route.vehicleId || !usedVehicleIds.has(v.id)
                );

                // 1) Exact match: same vehicle type + selected vendor/sub-vendor
                const matchingVehicles = freeEligibleForRoute.filter(
                  (v) => v.vehicleTypeId === route.vehicleTypeId && matchesVendorScope(v)
                );
                const matchingIds = new Set(matchingVehicles.map((v) => v.id));

                // 2) Fallback when a sub-vendor is picked: primary vendor's own cabs (same type)
                const primaryFleetFallbackVehicles = route.subVendorId
                  ? freeEligibleForRoute.filter(
                      (v) =>
                        !matchingIds.has(v.id) &&
                        v.vehicleTypeId === route.vehicleTypeId &&
                        (v.ownerVendorId === route.vendorId ||
                          v.parentVendorId === route.vendorId)
                    )
                  : [];
                for (const v of primaryFleetFallbackVehicles) matchingIds.add(v.id);

                // 3) Other vehicle types inside the same vendor scope (or all free eligible if no vendor set)
                const otherTypeVehicles = freeEligibleForRoute.filter(
                  (v) =>
                    !matchingIds.has(v.id) &&
                    (matchesVendorScope(v) ||
                      (Boolean(route.vendorId) &&
                        (v.ownerVendorId === route.vendorId ||
                          v.parentVendorId === route.vendorId)))
                );

                // Preserve an already-assigned vehicle even if it is no longer in eligibleVehicles
                const currentAssignedNotListed =
                  route.vehicleId &&
                  !matchingVehicles.some((v) => v.id === route.vehicleId) &&
                  !primaryFleetFallbackVehicles.some((v) => v.id === route.vehicleId) &&
                  !otherTypeVehicles.some((v) => v.id === route.vehicleId)
                    ? (allVehicles ?? []).find((v) => v.id === route.vehicleId) ?? null
                    : null;

                const totalShownCabs =
                  matchingVehicles.length +
                  primaryFleetFallbackVehicles.length +
                  otherTypeVehicles.length +
                  (currentAssignedNotListed ? 1 : 0);

                // Diagnostic reason when zero cabs appear
                let emptyCabHint = '';
                if (totalShownCabs === 0) {
                  const pool = allVehicles ?? [];
                  if (pool.length === 0 && eligibleVehicles.length === 0) {
                    emptyCabHint = 'No vehicles found in fleet.';
                  } else {
                    const nonCompliantCount = pool.filter(
                      (v) =>
                        !v.isDeleted &&
                        v.manualCompliant !== true &&
                        (v.manualCompliant === false ||
                          !v.allocatable ||
                          v.complianceStatus !== 'Compliant')
                    ).length;
                    const inactiveCount = pool.filter(
                      (v) => !v.isDeleted && (v.status || '').toLowerCase() !== 'active'
                    ).length;
                    const busyOtherCount = pool.filter(
                      (v) =>
                        !v.isDeleted &&
                        (usedVehicleIds.has(v.id) || busyVehicleIds?.has(v.id))
                    ).length;
                    const parts: string[] = [];
                    if (route.vendorId || route.subVendorId) {
                      parts.push('none under selected vendor');
                    }
                    if (busyOtherCount > 0) parts.push(`${busyOtherCount} busy`);
                    if (nonCompliantCount > 0) parts.push(`${nonCompliantCount} non-compliant`);
                    if (inactiveCount > 0) parts.push(`${inactiveCount} inactive`);
                    emptyCabHint =
                      parts.length > 0
                        ? `No cabs available (${parts.join(', ')}).`
                        : 'No free compliant cabs.';
                  }
                }

                const selectedVehicle = route.vehicleId
                  ? eligibleVehicles.find((v) => v.id === route.vehicleId) ??
                    (allVehicles ?? []).find((v) => v.id === route.vehicleId) ??
                    null
                  : null;
                const linkedResolution = resolveLinkedDriverForVehicle({
                  vehicle: selectedVehicle,
                  eligibleDrivers,
                  allDrivers,
                  usedDriverIds,
                  currentRouteDriverId: route.driverId,
                });

                const activeOwnerScope = route.subVendorId || route.vendorId;
                const matchingDrivers = eligibleDrivers.filter((d) => {
                  const isOwnSelected = d.id === route.driverId;
                  const isLinkedToSelectedCab =
                    Boolean(linkedResolution.driver && d.id === linkedResolution.driver.id);
                  if (isOwnSelected || isLinkedToSelectedCab) return true;
                  if (usedDriverIds.has(d.id)) return false;
                  if (!activeOwnerScope) return true;
                  return (
                    d.ownerVendorId === activeOwnerScope ||
                    d.parentVendorId === route.vendorId
                  );
                });

                const statusBadge =
                  route.allocationStatus === 'Allocated'
                    ? 'bg-emerald-50 text-emerald-700'
                    : route.allocationStatus === 'Vendor to assign'
                    ? 'bg-amber-50 text-amber-700'
                    : 'bg-red-50 text-red-700';

                const zoneLabel = getRouteZoneLabel(route);
                const billingDist = calculateRouteBillingDistance(route.stops, direction);

                return (
                  <tr key={route.id}>
                    <td className="py-2.5 pr-3 min-w-[160px]" title={`${zoneLabel.full} (${route.code})`}>
                      <span className="font-semibold text-slate-900">{zoneLabel.display}</span>
                      {selectedVehicle && isAttachedCab(selectedVehicle) && (
                        <span
                          title={
                            selectedVehicle.attachedOwnerName
                              ? `Attached cab owner: ${selectedVehicle.attachedOwnerName}`
                              : 'Attached cab'
                          }
                          className="ml-1.5 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-700"
                        >
                          Attach Cab
                        </span>
                      )}
                      <span className="block text-xs text-slate-500">
                        {route.code} · {route.vehicleTypeName} · {route.seatsUsed}/{route.usableSeats} seats
                        {billingDist.billingKm !== null && (
                          <span
                            title={`Official billing basis (${direction === 'DROP' ? 'from' : 'to'} ${DETOUR_BILLING_ORIGIN.address})`}
                            className="ml-1 font-mono font-medium text-teal-700"
                          >
                            · {billingDist.billingKm.toFixed(2)} km
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className={`rounded px-2 py-0.5 text-xs font-medium ${statusBadge}`}>
                        {route.allocationStatus}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 min-w-[160px]">
                      <select
                        disabled={!canEditAllocation || isVendorPortal}
                        value={route.vendorId ?? ''}
                        onChange={(e) => {
                          const nextVendorId = e.target.value || null;
                          onUpdateRouteAllocation(route.id, {
                            vendorId: nextVendorId,
                            subVendorId: null,
                            vehicleId: null,
                            vehicleRegNo: null,
                            driverId: null,
                            driverName: null,
                            driverPhone: null,
                            allocationStatus: nextVendorId ? 'Vendor to assign' : 'Unallocated',
                          });
                        }}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs disabled:bg-slate-50"
                      >
                        <option value="">— Select Vendor —</option>
                        {primaryVendors.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.tradeName || v.legalName}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2.5 pr-3 min-w-[150px]">
                      <select
                        disabled={
                          !canEditAllocation ||
                          currentUser.orgType === 'subvendor' ||
                          !route.vendorId
                        }
                        value={route.subVendorId ?? ''}
                        onChange={(e) => {
                          const nextSubId = e.target.value || null;
                          onUpdateRouteAllocation(route.id, {
                            subVendorId: nextSubId,
                            vehicleId: null,
                            vehicleRegNo: null,
                            driverId: null,
                            driverName: null,
                            driverPhone: null,
                            allocationStatus: route.vendorId ? 'Vendor to assign' : 'Unallocated',
                          });
                        }}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs disabled:bg-slate-50"
                      >
                        <option value="">Direct (Primary Fleet)</option>
                        {routeSubVendors.map((sv) => (
                          <option key={sv.id} value={sv.id}>
                            {sv.tradeName || sv.legalName}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2.5 pr-3 min-w-[170px]">
                      <select
                        disabled={!canEditAllocation}
                        value={route.vehicleId ?? ''}
                        onChange={(e) => {
                          const vehId = e.target.value || null;
                          if (!vehId) {
                            onUpdateRouteAllocation(route.id, {
                              vehicleId: null,
                              vehicleRegNo: null,
                              driverId: null,
                              driverName: null,
                              driverPhone: null,
                              allocationStatus: route.vendorId ? 'Vendor to assign' : 'Unallocated',
                            });
                            return;
                          }

                          const veh = eligibleVehicles.find((v) => v.id === vehId) ?? null;
                          const resolution = resolveLinkedDriverForVehicle({
                            vehicle: veh,
                            eligibleDrivers,
                            allDrivers,
                            usedDriverIds,
                            currentRouteDriverId: route.driverId,
                          });

                          // Prefer the cab's linked/duty driver automatically.
                          // If the cab has no available linked driver, clear a previous cab's linked driver
                          // rather than leaving the wrong driver attached.
                          let nextDriver: DriverRecord | null = resolution.driver;
                          if (!nextDriver && route.driverId) {
                            const prevDriver = eligibleDrivers.find((d) => d.id === route.driverId) ?? null;
                            const prevDriverBelongedToOldCab =
                              Boolean(prevDriver?.defaultVehicleId && prevDriver.defaultVehicleId !== vehId) ||
                              Boolean(selectedVehicle?.defaultDriverId && selectedVehicle.defaultDriverId === route.driverId) ||
                              Boolean(selectedVehicle?.currentDutyDriverId && selectedVehicle.currentDutyDriverId === route.driverId);
                            if (prevDriver && !prevDriverBelongedToOldCab) {
                              nextDriver = prevDriver;
                            }
                          }

                          const resolvedVendorId = route.vendorId ?? veh?.parentVendorId ?? veh?.ownerVendorId ?? null;
                          const isSubVendorOwner = Boolean(veh?.parentVendorId);

                          onUpdateRouteAllocation(route.id, {
                            ...(route.vendorId
                              ? {}
                              : {
                                  vendorId: resolvedVendorId,
                                  subVendorId: isSubVendorOwner ? veh?.ownerVendorId ?? null : null,
                                }),
                            vehicleId: vehId,
                            vehicleRegNo: veh?.regNo ?? null,
                            driverId: nextDriver?.id ?? null,
                            driverName: nextDriver?.name ?? null,
                            driverPhone: nextDriver?.phone ?? null,
                            allocationStatus:
                              vehId && nextDriver
                                ? 'Allocated'
                                : resolvedVendorId
                                ? 'Vendor to assign'
                                : 'Unallocated',
                          });
                        }}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs disabled:bg-slate-50"
                      >
                        <option value="">— Select Cab —</option>
                        {currentAssignedNotListed && (
                          <option value={currentAssignedNotListed.id}>
                            {currentAssignedNotListed.regNo} (Currently assigned){isAttachedCab(currentAssignedNotListed) ? ' [Attach Cab]' : ''}
                          </option>
                        )}
                        {!currentAssignedNotListed &&
                          route.vehicleId &&
                          !matchingVehicles.some((v) => v.id === route.vehicleId) &&
                          !primaryFleetFallbackVehicles.some((v) => v.id === route.vehicleId) &&
                          !otherTypeVehicles.some((v) => v.id === route.vehicleId) && (
                            <option value={route.vehicleId}>
                              {route.vehicleRegNo || route.vehicleId} (Assigned)
                            </option>
                          )}
                        {matchingVehicles.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.regNo} ({v.model || v.fuelType}){isAttachedCab(v) ? ' [Attach Cab]' : ''}
                          </option>
                        ))}
                        {primaryFleetFallbackVehicles.length > 0 && (
                          <optgroup label="Primary Vendor Fleet">
                            {primaryFleetFallbackVehicles.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.regNo} ({v.model || v.fuelType}){isAttachedCab(v) ? ' [Attach Cab]' : ''}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {otherTypeVehicles.length > 0 && (
                          <optgroup label="Other Vehicle Types">
                            {otherTypeVehicles.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.regNo} ({vehicleTypeNameById.get(v.vehicleTypeId) || v.model || v.fuelType}){isAttachedCab(v) ? ' [Attach Cab]' : ''}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                      {emptyCabHint && (
                        <p className="mt-1 text-[10px] font-medium text-amber-700 leading-tight">
                          {emptyCabHint}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 min-w-[170px]">
                      <select
                        disabled={!canEditAllocation}
                        value={route.driverId ?? ''}
                        onChange={(e) => {
                          const drvId = e.target.value || null;
                          const drv = eligibleDrivers.find((d) => d.id === drvId);
                          onUpdateRouteAllocation(route.id, {
                            driverId: drvId,
                            driverName: drv?.name ?? null,
                            driverPhone: drv?.phone ?? null,
                            allocationStatus:
                              route.vehicleId && drvId
                                ? 'Allocated'
                                : route.vendorId
                                ? 'Vendor to assign'
                                : 'Unallocated',
                          });
                        }}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs disabled:bg-slate-50"
                      >
                        <option value="">— Select Driver —</option>
                        {matchingDrivers.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name} ({d.phone})
                          </option>
                        ))}
                      </select>
                      {!route.driverId && selectedVehicle && linkedResolution.driver && canEditAllocation && (
                        <button
                          type="button"
                          onClick={() => {
                            const drv = linkedResolution.driver!;
                            void onUpdateRouteAllocation(route.id, {
                              driverId: drv.id,
                              driverName: drv.name,
                              driverPhone: drv.phone,
                              allocationStatus: 'Allocated',
                            });
                          }}
                          className="mt-1 text-[11px] font-medium text-teal-700 hover:text-teal-900 underline"
                        >
                          Use linked: {linkedResolution.driver.name}
                        </button>
                      )}
                      {!route.driverId && selectedVehicle && linkedResolution.reason === 'ASSIGNED_ELSEWHERE' && linkedResolution.unavailableDriver && (
                        <p className="mt-1 text-[10px] text-amber-700">
                          Linked driver {linkedResolution.unavailableDriver.name} is already assigned
                        </p>
                      )}
                      {!route.driverId && selectedVehicle && linkedResolution.reason === 'NOT_ELIGIBLE' && linkedResolution.unavailableDriver && (
                        <p className="mt-1 text-[10px] text-amber-700">
                          Linked driver {linkedResolution.unavailableDriver.name} is not compliant/active
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 min-w-[180px]">
                      {(() => {
                        const isGuardTicked = Boolean(route.guard?.required || route.escortNeeded);
                        const overCap = isGuardTicked && route.seatsUsed > route.usableSeats;
                        const advisory =
                          !isGuardTicked && showGuardAdvisory && route.guard?.advisoryReason
                            ? route.guard.advisoryReason
                            : null;
                        return (
                          <div className="space-y-1">
                            <label
                              className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                                !canEditAllocation || isVendorPortal || route.locked || !onToggleRouteGuard
                                  ? 'text-slate-400 cursor-not-allowed'
                                  : 'text-slate-800 cursor-pointer'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isGuardTicked}
                                disabled={
                                  !canEditAllocation ||
                                  isVendorPortal ||
                                  route.locked ||
                                  !onToggleRouteGuard
                                }
                                onChange={(e) => {
                                  if (onToggleRouteGuard) {
                                    void onToggleRouteGuard(route, e.target.checked);
                                  }
                                }}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                              />
                              <span>Guard (client requested)</span>
                            </label>
                            {isGuardTicked && overCap && (
                              <p className="text-[11px] font-medium text-amber-700">
                                Over capacity ({route.seatsUsed}/{route.usableSeats}
                                {guardOccupiesSeat ? ' incl. guard' : ''})
                              </p>
                            )}
                            {advisory && (
                              <p
                                className="text-[11px] leading-snug text-amber-700"
                                title={advisory}
                              >
                                Advisory: {advisory}
                              </p>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
