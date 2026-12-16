import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Car,
  CheckCircle2,
  Clock,
  Home,
  Layers,
  MapPin,
  PauseCircle,
  Power,
  RefreshCw,
  ShieldCheck,
  SkipForward,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  allocateTripToFreeCab,
  applyNoRosterDirective,
  formatAlertTime,
  formatFreeDuration,
  rankUnallocatedTripsForFreeCab,
  type RankedTripCandidate,
} from '../../services/controlDesk.service';
import { listScopedDrivers, listScopedVehicles } from '../../services/fleet.service';
import { listVehicleTypes } from '../../services/masters.service';
import { listScopedRosterConfigs, listScopedTrips } from '../../services/trips.service';
import { listScopedClientsSitesZones, listScopedVendors } from '../../services/vendors.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import type {
  CabStatusRecord,
  DriverDutyLogRecord,
  DriverRecord,
  FreeCabEventRecord,
  SupervisorDirective,
  VehicleRecord,
} from '../../types/fleet';
import type { SiteRecord, VehicleTypeRecord } from '../../types/masters';
import type { RosterConfigRecord, TripRecord } from '../../types/roster';
import { DeployTaxiModal } from '../taxi/DeployTaxiModal';

interface AllocateRosterDrawerProps {
  isOpen: boolean;
  currentUser: UserRecord;
  cabStatus?: CabStatusRecord | null;
  freeCabEvent?: FreeCabEventRecord | null;
  dutyLogs?: DriverDutyLogRecord[];
  onClose: () => void;
  onAllocated?: (tripId: string) => void;
  onDirectiveSent?: (directive: Exclude<SupervisorDirective, 'NONE'>) => void;
}

export const AllocateRosterDrawer: React.FC<AllocateRosterDrawerProps> = ({
  isOpen,
  currentUser,
  cabStatus,
  freeCabEvent,
  dutyLogs = [],
  onClose,
  onAllocated,
  onDirectiveSent,
}) => {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(false);
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [sendingDirective, setSendingDirective] = useState<string | null>(null);
  const [directiveNote, setDirectiveNote] = useState('');
  const [skippedTripIds, setSkippedTripIds] = useState<string[]>([]);

  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [vehicleTypesList, setVehicleTypesList] = useState<VehicleTypeRecord[]>([]);
  const [clientsMap, setClientsMap] = useState<Record<string, ClientRecord>>({});
  const [sitesMap, setSitesMap] = useState<Record<string, SiteRecord>>({});
  const [vehicleTypesMap, setVehicleTypesMap] = useState<Record<string, VehicleTypeRecord>>({});
  const [rosterConfigsMap, setRosterConfigsMap] = useState<Record<string, RosterConfigRecord>>({});
  const [deployTaxiTrip, setDeployTaxiTrip] = useState<TripRecord | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const targetCab = useMemo(() => {
    if (freeCabEvent) {
      return {
        vehicleId: freeCabEvent.vehicleId,
        regNo: freeCabEvent.regNo,
        vehicleTypeId: freeCabEvent.vehicleTypeId,
        vehicleTypeName: freeCabEvent.vehicleTypeName ?? null,
        usableSeats: freeCabEvent.usableSeats ?? null,
        driverId: freeCabEvent.driverId,
        driverName: freeCabEvent.driverName,
        driverPhone: freeCabEvent.driverPhone ?? null,
        vendorId: freeCabEvent.vendorId,
        subVendorId: freeCabEvent.subVendorId ?? null,
        clientIds: freeCabEvent.clientIds ?? [],
        lat: freeCabEvent.lat,
        lng: freeCabEvent.lng,
        address: freeCabEvent.address,
        freeSinceMs: freeCabEvent.freeAtMs,
        freeSince: freeCabEvent.freeAt,
        dutyStartAt: freeCabEvent.dutyStartAt ?? null,
      };
    }
    if (cabStatus) {
      return {
        vehicleId: cabStatus.vehicleId,
        regNo: cabStatus.regNo,
        vehicleTypeId: cabStatus.vehicleTypeId,
        vehicleTypeName: cabStatus.vehicleTypeName ?? null,
        usableSeats: cabStatus.usableSeats ?? null,
        driverId: cabStatus.driverId,
        driverName: cabStatus.driverName ?? 'Driver',
        driverPhone: cabStatus.driverPhone ?? null,
        vendorId: cabStatus.vendorId,
        subVendorId: cabStatus.subVendorId ?? null,
        clientIds: cabStatus.clientIds ?? [],
        lat: cabStatus.lat,
        lng: cabStatus.lng,
        address: cabStatus.address ?? cabStatus.nearestZoneName ?? cabStatus.nearestSiteName ?? 'GPS',
        freeSinceMs: cabStatus.freeSinceMs ?? cabStatus.lastUpdatedMs,
        freeSince: cabStatus.freeSince ?? cabStatus.lastUpdated,
        dutyStartAt: cabStatus.dutyStartAt ?? null,
      };
    }
    return null;
  }, [cabStatus, freeCabEvent]);

  const loadData = async () => {
    if (!isOpen) return;
    setLoading(true);
    try {
      const [tripRows, vehRows, drvRows, vendorRows, vtRows] = await Promise.all([
        listScopedTrips(currentUser),
        listScopedVehicles(currentUser),
        listScopedDrivers(currentUser),
        listScopedVendors(currentUser),
        listVehicleTypes(),
      ]);
      const scopedMasters = await listScopedClientsSitesZones(currentUser, vendorRows);
      const clientIds = Array.from(
        new Set([...tripRows.map((t) => t.clientId), ...scopedMasters.clients.map((c) => c.id)])
      );
      const cfgMap = await listScopedRosterConfigs(currentUser, clientIds);

      setTrips(tripRows);
      setVehicles(vehRows);
      setDrivers(drvRows);
      setVendors(vendorRows);
      setVehicleTypesList(vtRows);

      const cMap: Record<string, ClientRecord> = {};
      scopedMasters.clients.forEach((c) => {
        cMap[c.id] = c;
      });
      setClientsMap(cMap);

      const sMap: Record<string, SiteRecord> = {};
      scopedMasters.sites.forEach((s) => {
        sMap[s.id] = s;
      });
      setSitesMap(sMap);

      const vMap: Record<string, VehicleTypeRecord> = {};
      vtRows.forEach((vt) => {
        vMap[vt.id] = vt;
      });
      setVehicleTypesMap(vMap);

      const rMap: Record<string, RosterConfigRecord> = {};
      cfgMap.forEach((rc, key) => {
        rMap[key] = rc;
      });
      setRosterConfigsMap(rMap);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not load unallocated trips',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setSkippedTripIds([]);
    setDirectiveNote('');
    void loadData();
  }, [isOpen, targetCab?.vehicleId]);

  useEffect(() => {
    if (!isOpen) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isOpen]);

  const vehicle = useMemo(
    () => vehicles.find((v) => v.id === targetCab?.vehicleId) ?? null,
    [vehicles, targetCab?.vehicleId]
  );

  const driver = useMemo(
    () => (targetCab?.driverId ? drivers.find((d) => d.id === targetCab.driverId) ?? null : null),
    [drivers, targetCab?.driverId]
  );

  const matchResult = useMemo(() => {
    if (!targetCab) return { ranked: [], clubSuggestions: [] };
    return rankUnallocatedTripsForFreeCab({
      cab: targetCab,
      trips,
      vehicles,
      drivers,
      clients: clientsMap,
      sites: sitesMap,
      vehicleTypes: vehicleTypesMap,
      rosterConfigs: rosterConfigsMap,
      dutyLogs,
    });
  }, [
    targetCab,
    trips,
    vehicles,
    drivers,
    clientsMap,
    sitesMap,
    vehicleTypesMap,
    rosterConfigsMap,
    dutyLogs,
  ]);

  const visibleRanked = useMemo(
    () => matchResult.ranked.filter((r) => !skippedTripIds.includes(r.trip.id)),
    [matchResult.ranked, skippedTripIds]
  );

  const handleAssignTrip = async (candidate: RankedTripCandidate) => {
    if (!vehicle || !driver) {
      showToast({
        variant: 'error',
        title: 'Cab or driver record missing',
        description: 'Cannot dispatch without active vehicle and driver records.',
      });
      return;
    }
    setAssigningId(candidate.trip.id);
    try {
      const cfg = rosterConfigsMap[candidate.trip.clientId];
      await allocateTripToFreeCab({
        supervisor: currentUser,
        trip: candidate.trip,
        vehicle,
        driver,
        vehicleType: vehicleTypesMap[vehicle.vehicleTypeId] ?? null,
        freeCabEvent: freeCabEvent ?? null,
        deadKm: candidate.deadKm,
        driverAcceptTimeoutMin: cfg?.driverAcceptTimeoutMin ?? 30,
      });
      showToast({
        variant: 'success',
        title: `Assigned ${vehicle.regNo} to ${candidate.trip.routeCode || candidate.trip.id}`,
        description: `Driver ${driver.name} notified. Dead km logged: ${candidate.deadKm} km.`,
      });
      onAllocated?.(candidate.trip.id);
      onClose();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Allocation failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setAssigningId(null);
    }
  };

  const handleDirective = async (directive: Exclude<SupervisorDirective, 'NONE'>) => {
    if (!targetCab) return;
    const vehObj =
      vehicle ??
      ({
        id: targetCab.vehicleId,
        regNo: targetCab.regNo,
        vehicleTypeId: targetCab.vehicleTypeId,
        seatingCapacity: targetCab.usableSeats ?? 4,
        ownerVendorId: targetCab.subVendorId ?? targetCab.vendorId,
        parentVendorId: targetCab.subVendorId ? targetCab.vendorId : null,
        assignedClientIds: targetCab.clientIds ?? [],
      } as VehicleRecord);

    setSendingDirective(directive);
    try {
      await applyNoRosterDirective({
        supervisor: currentUser,
        vehicle: vehObj,
        cabStatus: cabStatus ?? null,
        freeCabEvent: freeCabEvent ?? null,
        directive,
        note: directiveNote,
      });
      const labels: Record<Exclude<SupervisorDirective, 'NONE'>, string> = {
        STANDBY: 'Standby instruction sent to driver',
        RETURN_TO_BASE: 'Return to base instruction sent',
        RELEASE_OFF_DUTY: 'Driver released to go off duty',
      };
      showToast({
        variant: 'info',
        title: labels[directive],
        description: `${targetCab.regNo} · ${targetCab.driverName}`,
      });
      onDirectiveSent?.(directive);
      onClose();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not send directive',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSendingDirective(null);
    }
  };

  if (!isOpen || !targetCab) return null;

  return (
    <div className="fixed inset-0 z-[70] flex justify-end bg-slate-950/55 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-2xl flex-col bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xl border-l border-slate-200 dark:border-slate-700">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4 bg-emerald-50/70 dark:bg-emerald-950/30">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-600 text-white">
                <Car className="h-4 w-4" />
              </span>
              <h2 className="font-display text-lg font-bold tracking-tight">
                Allocate Next Roster · {targetCab.regNo}
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>Driver: {targetCab.driverName}</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                {targetCab.address}
              </span>
              <span>·</span>
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                <Clock className="h-3.5 w-3.5" />
                Free for {formatFreeDuration(targetCab.freeSinceMs, nowMs)}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadData()}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
              title="Refresh candidate trips"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
              aria-label="Close roster allocation drawer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Compliance & capacity snapshot */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-4 py-3 text-xs">
            <div className="flex items-center gap-4">
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Vehicle Type</p>
                <p className="font-semibold">
                  {targetCab.vehicleTypeName || vehicleTypesMap[targetCab.vehicleTypeId]?.name || 'Cab'}{' '}
                  ({vehicleTypesMap[targetCab.vehicleTypeId]?.usableSeats ?? targetCab.usableSeats ?? 4}{' '}
                  seats)
                </p>
              </div>
              <div className="h-6 w-px bg-slate-200 dark:bg-slate-700" />
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Compliance</p>
                <p
                  className={`font-semibold inline-flex items-center gap-1 ${
                    vehicle?.allocatable && driver?.allocatable
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-red-600'
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {vehicle?.allocatable && driver?.allocatable
                    ? 'Active & Compliant'
                    : 'Blocked / Check Docs'}
                </p>
              </div>
            </div>
            {skippedTripIds.length > 0 && (
              <button
                type="button"
                onClick={() => setSkippedTripIds([])}
                className="text-xs font-medium text-blue-600 hover:underline"
              >
                Show {skippedTripIds.length} skipped
              </button>
            )}
          </div>

          {/* Club-Route Shortfall Suggestions */}
          {matchResult.clubSuggestions.length > 0 && (
            <div className="rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/30 p-3.5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-indigo-900 dark:text-indigo-200">
                <Layers className="h-4 w-4 text-indigo-600" />
                Clubbing Opportunity to Reduce Shortfall
              </div>
              <div className="space-y-1.5">
                {matchResult.clubSuggestions.map((cs) => (
                  <p key={cs.tripIds.join('_')} className="text-xs text-indigo-800 dark:text-indigo-300">
                    • {cs.summary}
                  </p>
                ))}
              </div>
            </div>
          )}

          {/* Ranked Trips */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Unallocated & Pending Trips ({visibleRanked.length})
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Ranked by dead km, pickup gap, capacity & duty limit
              </span>
            </div>

            {loading ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
                Scoring unallocated rosters and dead-head distances…
              </div>
            ) : visibleRanked.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No pending unallocated trips found for today or upcoming shifts.
                </p>
                <p className="text-xs text-slate-500">
                  Use the directives below to place the cab on Standby, Return to Base, or Release.
                </p>
              </div>
            ) : (
              visibleRanked.map((cand, idx) => {
                const isTopMatch = idx === 0 && cand.eligible && cand.fitScore >= 70;
                return (
                  <div
                    key={cand.trip.id}
                    className={`rounded-xl border p-4 transition-colors ${
                      isTopMatch
                        ? 'border-emerald-400 bg-emerald-50/40 dark:border-emerald-600 dark:bg-emerald-950/20'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-sm font-bold">
                            {cand.trip.routeCode || cand.trip.id}
                          </span>
                          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                            {cand.clientName} · {cand.trip.direction}
                          </span>
                          {isTopMatch && (
                            <span className="inline-flex items-center gap-1 rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                              <Sparkles className="h-3 w-3" />
                              BEST MATCH
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300">
                          {cand.siteName} · {cand.trip.date} at{' '}
                          <span className="font-semibold tabular-nums">{cand.firstPickupTime}</span> ·{' '}
                          Pickup: {cand.firstPickupLabel}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className={`text-base font-bold tabular-nums ${
                            cand.fitScore >= 78
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : cand.fitScore >= 55
                              ? 'text-amber-600'
                              : 'text-slate-500'
                          }`}
                        >
                          {cand.fitScore}/100
                        </div>
                        <p className="text-[11px] text-slate-500">{cand.fitLabel}</p>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 px-3 py-2 text-xs">
                      <div>
                        <span className="text-[10px] text-slate-500 block">Dead Km</span>
                        <span className="font-semibold tabular-nums">
                          {cand.deadKm.toFixed(1)} km (~{cand.estimatedReachMin}m)
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500 block">Passengers / Cap</span>
                        <span className="font-semibold inline-flex items-center gap-1 tabular-nums">
                          <Users className="h-3 w-3 text-slate-400" />
                          {cand.seatFitLabel}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500 block">Duty Remaining</span>
                        <span className="font-semibold tabular-nums">
                          {cand.remainingDutyHours}h left
                        </span>
                      </div>
                    </div>

                    {(cand.reasons.length > 0 || cand.warnings.length > 0 || cand.blockingReason) && (
                      <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                        {cand.reasons.map((r) => (
                          <span
                            key={r}
                            className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            {r}
                          </span>
                        ))}
                        {cand.warnings.map((w) => (
                          <span
                            key={w}
                            className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400"
                          >
                            <AlertTriangle className="h-3 w-3" />
                            {w}
                          </span>
                        ))}
                        {cand.blockingReason && (
                          <span className="inline-flex items-center gap-1 font-semibold text-red-600">
                            <AlertTriangle className="h-3 w-3" />
                            {cand.blockingReason}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setSkippedTripIds((prev) => [...prev, cand.trip.id])}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <SkipForward className="h-3.5 w-3.5" />
                        SKIP
                      </button>
                      {(currentUser.role === 'SUPER_ADMIN' ||
                        currentUser.role === 'ADMIN' ||
                        currentUser.permissions?.taxi?.create) && (
                        <button
                          type="button"
                          onClick={() => setDeployTaxiTrip(cand.trip)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/50 px-3 py-1.5 text-xs font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100"
                        >
                          CAB DENIED – DEPLOY TAXI
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={!cand.eligible || assigningId === cand.trip.id}
                        onClick={() => void handleAssignTrip(cand)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
                      >
                        {assigningId === cand.trip.id ? (
                          'Assigning…'
                        ) : (
                          <>
                            ASSIGN TO THIS CAB
                            <ArrowRight className="h-3.5 w-3.5" />
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* No roster now -> Directive controls */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  No Roster Now — Send Driver Instruction
                </h4>
                <p className="text-[11px] text-slate-500">
                  Closes the Cab Free alert and notifies the driver immediately on their duty screen.
                </p>
              </div>
              <span className="text-[11px] text-slate-400 tabular-nums">
                Free since {formatAlertTime(targetCab.freeSince)}
              </span>
            </div>

            <input
              type="text"
              value={directiveNote}
              onChange={(e) => setDirectiveNote(e.target.value)}
              placeholder="Optional note for driver (e.g. Wait near Gate 2 for 18:30 shift)"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
            />

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                disabled={sendingDirective !== null}
                onClick={() => void handleDirective('STANDBY')}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-700 px-3 py-2 text-xs font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100"
              >
                <PauseCircle className="h-3.5 w-3.5" />
                Standby at location
              </button>
              <button
                type="button"
                disabled={sendingDirective !== null}
                onClick={() => void handleDirective('RETURN_TO_BASE')}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 dark:bg-blue-950/40 dark:border-blue-700 px-3 py-2 text-xs font-semibold text-blue-900 dark:text-blue-200 hover:bg-blue-100"
              >
                <Home className="h-3.5 w-3.5" />
                Return to base
              </button>
              <button
                type="button"
                disabled={sendingDirective !== null}
                onClick={() => void handleDirective('RELEASE_OFF_DUTY')}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100"
              >
                <Power className="h-3.5 w-3.5" />
                Release / Off duty
              </button>
            </div>
          </div>
        </div>
      </div>

      {deployTaxiTrip && (
        <DeployTaxiModal
          isOpen={Boolean(deployTaxiTrip)}
          currentUser={currentUser}
          initialTrip={deployTaxiTrip}
          initialReason="CAB_DENIED"
          eligibleTrips={trips.filter(
            (t) =>
              !t.isDeleted &&
              !['Completed', 'Cancelled', 'No-show', 'Taxi Deployed'].includes(t.status) &&
              !t.taxiDetails?.isExternalTaxi
          )}
          vendors={vendors}
          vehicleTypes={vehicleTypesList}
          sites={Object.values(sitesMap)}
          configsMap={new Map(Object.entries(rosterConfigsMap))}
          onClose={() => setDeployTaxiTrip(null)}
          onDeployed={async (res) => {
            showToast({
              variant: 'success',
              title: `Taxi ${res.deployment.taxiRegNo} deployed`,
              description: `Deduction ₹${res.deduction.amount} recorded.`,
            });
            onAllocated?.(res.deployment.primaryTripId);
          }}
        />
      )}
    </div>
  );
};
