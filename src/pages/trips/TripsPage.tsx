import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  Clock,
  Eye,
  MapPin,
  Play,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { getEligibleGuardsForDate, mergeGuardRules } from '../../lib/rosterEngine';
import { listScopedShiftsForEmployees } from '../../services/employees.service';
import { getTodayIso, listScopedAvailability } from '../../services/fleet.service';
import { listScopedGuards } from '../../services/guards.service';
import {
  canUserOverrideTripGuard,
  completeTrip,
  listScopedAlerts,
  listScopedRosterConfigs,
  listScopedTrips,
  replaceTripGuard,
  resolveAlert,
  startTripWithGuardCheck,
  supervisorOverrideTripGuard,
} from '../../services/trips.service';
import {
  listScopedClientsSitesZones,
  listScopedVendors,
} from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type { FleetAvailabilityRecord } from '../../types/fleet';
import type {
  AlertRecord,
  GuardRecord,
  RouteGuardAssignmentMode,
} from '../../types/guard';
import type { ShiftRecord, SiteRecord } from '../../types/masters';
import type { RosterConfigRecord, TripRecord, TripStatus } from '../../types/roster';

export const TripsPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const todayIso = getTodayIso();

  const canEditTrips = usePermission('trips', 'edit');
  const canApproveTrips = usePermission('trips', 'approve');
  const canOverride = canUserOverrideTripGuard(userProfile);

  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [guards, setGuards] = useState<GuardRecord[]>([]);
  const [availability, setAvailability] = useState<FleetAvailabilityRecord[]>([]);
  const [configsMap, setConfigsMap] = useState<Map<string, RosterConfigRecord>>(new Map());

  const [loading, setLoading] = useState(true);
  const [busyTripId, setBusyTripId] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [clientFilter, setClientFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TripStatus>('ALL');
  const [guardOnlyFilter, setGuardOnlyFilter] = useState(false);

  // Start Trip & Guard Boarding Modal
  const [startTripTarget, setStartTripTarget] = useState<TripRecord | null>(null);
  const [guardBoardedChoice, setGuardBoardedChoice] = useState<'BOARDED' | 'NOT_BOARDED'>('BOARDED');
  const [notBoardedReason, setNotBoardedReason] = useState('');
  const [startBlockedPromptOverride, setStartBlockedPromptOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');

  // Standalone Supervisor Override Modal
  const [overrideTripTarget, setOverrideTripTarget] = useState<TripRecord | null>(null);
  const [standaloneOverrideReason, setStandaloneOverrideReason] = useState('');

  // Replace Guard Modal
  const [replaceTripTarget, setReplaceTripTarget] = useState<TripRecord | null>(null);
  const [replaceMode, setReplaceMode] = useState<RouteGuardAssignmentMode>('NAMED_GUARD');
  const [replaceGuardId, setReplaceGuardId] = useState('');
  const [replacePickupPoint, setReplacePickupPoint] = useState('');
  const [replacePickupTime, setReplacePickupTime] = useState('');
  const [replaceReason, setReplaceReason] = useState('');

  // Stops Drawer / Modal
  const [stopsTripTarget, setStopsTripTarget] = useState<TripRecord | null>(null);

  const loadWorkspace = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    try {
      const [tripRows, alertRows, vendorRows, guardRows, availRows] = await Promise.all([
        listScopedTrips(userProfile),
        listScopedAlerts(userProfile),
        listScopedVendors(userProfile),
        listScopedGuards(userProfile),
        listScopedAvailability(userProfile),
      ]);

      const scopedMasters = await listScopedClientsSitesZones(userProfile, vendorRows);
      const clientIds = Array.from(
        new Set([
          ...tripRows.map((t) => t.clientId),
          ...scopedMasters.clients.map((c) => c.id),
        ])
      );
      const [shiftRows, cfgMap] = await Promise.all([
        listScopedShiftsForEmployees(userProfile, clientIds),
        listScopedRosterConfigs(userProfile, clientIds),
      ]);

      setTrips(tripRows);
      setAlerts(alertRows);
      setClients(scopedMasters.clients);
      setSites(scopedMasters.sites);
      setShifts(shiftRows);
      setVendors(vendorRows);
      setGuards(guardRows);
      setAvailability(availRows);
      setConfigsMap(cfgMap);
    } catch (err) {
      showToast({
        title: 'Failed to load trips',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [userProfile, showToast]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);
  const shiftMap = useMemo(() => new Map(shifts.map((s) => [s.id, s])), [shifts]);
  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);

  const filteredTrips = useMemo(() => {
    const q = search.trim().toLowerCase();
    return trips.filter((t) => {
      if (dateFilter && t.date !== dateFilter) return false;
      if (clientFilter !== 'ALL' && t.clientId !== clientFilter) return false;
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      if (guardOnlyFilter && !(t.guard?.required || t.escortNeeded)) return false;
      if (!q) return true;
      const hay = [
        t.routeCode ?? t.routeId,
        t.vehicleRegNo ?? '',
        t.driverName ?? '',
        t.driverPhone ?? '',
        t.guard?.guardName ?? '',
        t.guard?.guardPhone ?? '',
        clientMap.get(t.clientId)?.name ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [trips, search, dateFilter, clientFilter, statusFilter, guardOnlyFilter, clientMap]);

  const openAlerts = useMemo(
    () => alerts.filter((a) => a.status !== 'Resolved'),
    [alerts]
  );

  const stats = useMemo(() => {
    const guardRequiredTrips = filteredTrips.filter((t) => t.guard?.required || t.escortNeeded);
    const boardedCount = guardRequiredTrips.filter(
      (t) => t.guard?.boarded || t.escortVerified
    ).length;
    const overrideCount = guardRequiredTrips.filter((t) => t.guard?.supervisorOverride).length;
    return {
      total: filteredTrips.length,
      guardRequired: guardRequiredTrips.length,
      boarded: boardedCount,
      openAlerts: openAlerts.length,
      overrides: overrideCount,
    };
  }, [filteredTrips, openAlerts]);

  const openStartModal = (trip: TripRecord) => {
    setStartTripTarget(trip);
    setGuardBoardedChoice('BOARDED');
    setNotBoardedReason('');
    setStartBlockedPromptOverride(false);
    setOverrideReason('');
  };

  const handleConfirmStartTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile || !startTripTarget) return;
    const cfg = configsMap.get(startTripTarget.clientId);
    const rules = mergeGuardRules(cfg);
    const guardRequired = Boolean(startTripTarget.guard?.required || startTripTarget.escortNeeded);

    setBusyTripId(startTripTarget.id);
    try {
      const result = await startTripWithGuardCheck({
        currentUser: userProfile,
        trip: startTripTarget,
        guardRules: rules,
        boarded: guardRequired ? guardBoardedChoice === 'BOARDED' : false,
        notBoardedReason,
      });

      if (result.blockedByRule) {
        setStartBlockedPromptOverride(true);
        showToast({
          title: 'Trip Start Blocked',
          description: result.message,
          variant: 'warning',
        });
        await loadWorkspace();
        return;
      }

      showToast({
        title: 'Trip Started',
        description: result.message,
        variant: 'success',
      });
      setStartTripTarget(null);
      await loadWorkspace();
    } catch (err) {
      showToast({
        title: 'Cannot Start Trip',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setBusyTripId(null);
    }
  };

  const handleOverrideAndStartFromStartModal = async () => {
    if (!userProfile || !startTripTarget) return;
    setBusyTripId(startTripTarget.id);
    try {
      await supervisorOverrideTripGuard({
        currentUser: userProfile,
        trip: startTripTarget,
        reason: overrideReason,
      });
      showToast({
        title: 'Supervisor Override Logged',
        description: `Trip ${startTripTarget.routeCode ?? startTripTarget.routeId} started with supervisor override.`,
        variant: 'success',
      });
      setStartTripTarget(null);
      await loadWorkspace();
    } catch (err) {
      showToast({
        title: 'Override Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setBusyTripId(null);
    }
  };

  const handleStandaloneOverrideSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile || !overrideTripTarget) return;
    setBusyTripId(overrideTripTarget.id);
    try {
      await supervisorOverrideTripGuard({
        currentUser: userProfile,
        trip: overrideTripTarget,
        reason: standaloneOverrideReason,
      });
      showToast({
        title: 'Supervisor Override Saved',
        description: `Route ${overrideTripTarget.routeCode ?? overrideTripTarget.routeId} started under override.`,
        variant: 'success',
      });
      setOverrideTripTarget(null);
      setStandaloneOverrideReason('');
      await loadWorkspace();
    } catch (err) {
      showToast({
        title: 'Override Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setBusyTripId(null);
    }
  };

  const openReplaceModal = (trip: TripRecord) => {
    setReplaceTripTarget(trip);
    setReplaceMode(trip.guard?.assignmentMode === 'VENDOR_TO_ASSIGN' ? 'VENDOR_TO_ASSIGN' : 'NAMED_GUARD');
    setReplaceGuardId(trip.guard?.guardId ?? '');
    setReplacePickupPoint(trip.guard?.pickupPoint ?? trip.stops[0]?.address ?? '');
    setReplacePickupTime(trip.guard?.pickupTime ?? trip.stops[0]?.plannedTime ?? '');
    setReplaceReason('');
  };

  const replaceEligibleGuards = useMemo(() => {
    if (!replaceTripTarget) return [];
    return getEligibleGuardsForDate({
      guards,
      availability,
      vendors,
      date: replaceTripTarget.date,
      clientId: replaceTripTarget.clientId,
    });
  }, [replaceTripTarget, guards, availability, vendors]);

  const handleConfirmReplaceGuard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile || !replaceTripTarget) return;
    const actorUid = userProfile.uid ?? userProfile.email;
    const selectedGuard =
      replaceMode === 'NAMED_GUARD'
        ? guards.find((g) => g.id === replaceGuardId) ?? null
        : null;

    setBusyTripId(replaceTripTarget.id);
    try {
      await replaceTripGuard({
        actorUid,
        trip: replaceTripTarget,
        mode: replaceMode,
        newGuard: selectedGuard,
        pickupPoint: replacePickupPoint,
        pickupTime: replacePickupTime,
        reason: replaceReason,
      });
      showToast({
        title: 'Guard Updated',
        description: `Guard assignment updated for ${replaceTripTarget.routeCode ?? replaceTripTarget.routeId}.`,
        variant: 'success',
      });
      setReplaceTripTarget(null);
      await loadWorkspace();
    } catch (err) {
      showToast({
        title: 'Replace Guard Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setBusyTripId(null);
    }
  };

  const handleCompleteTrip = async (trip: TripRecord) => {
    if (!userProfile) return;
    const actorUid = userProfile.uid ?? userProfile.email;
    setBusyTripId(trip.id);
    try {
      await completeTrip({ actorUid, trip });
      showToast({
        title: 'Trip Completed',
        description: `Route ${trip.routeCode ?? trip.routeId} marked Completed.`,
        variant: 'success',
      });
      await loadWorkspace();
    } catch (err) {
      showToast({
        title: 'Action Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setBusyTripId(null);
    }
  };

  const handleAlertStatus = async (alertId: string, nextStatus: 'Acknowledged' | 'Resolved') => {
    if (!userProfile) return;
    const actorUid = userProfile.uid ?? userProfile.email;
    try {
      await resolveAlert({ actorUid, alertId, nextStatus });
      showToast({ title: `Alert ${nextStatus}`, variant: 'success' });
      await loadWorkspace();
    } catch (err) {
      showToast({
        title: 'Alert Update Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    }
  };

  const renderGuardStatusBadge = (trip: TripRecord) => {
    const req = Boolean(trip.guard?.required || trip.escortNeeded);
    if (!req) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-xs font-medium">
          No Guard
        </span>
      );
    }
    if (trip.guard?.boarded || trip.escortVerified) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-semibold">
          <ShieldCheck className="w-3.5 h-3.5" />
          Boarded
        </span>
      );
    }
    if (trip.guard?.supervisorOverride) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold">
          <ShieldAlert className="w-3.5 h-3.5" />
          Supervisor Override
        </span>
      );
    }
    if (trip.guard?.status === 'Not Boarded' || trip.guard?.status === 'Absent') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold">
          <ShieldAlert className="w-3.5 h-3.5" />
          Not Boarded
        </span>
      );
    }
    if (trip.guard?.assignmentMode === 'VENDOR_TO_ASSIGN') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-semibold">
          <Shield className="w-3.5 h-3.5" />
          Vendor to Assign
        </span>
      );
    }
    if (trip.guard?.guardId) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-xs font-semibold">
          <Shield className="w-3.5 h-3.5" />
          Assigned
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-xs font-semibold">
        <ShieldAlert className="w-3.5 h-3.5" />
        Guard Required
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Trips & Guard Execution</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Confirm Guard boarding at trip start, handle missing-guard alerts and supervisor overrides, and complete active trips.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadWorkspace()}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Visible Trips</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{stats.total}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Guard Required Routes</div>
          <div className="text-2xl font-bold text-indigo-700 mt-1">{stats.guardRequired}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Guard Boarded</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">{stats.boarded}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Supervisor Overrides</div>
          <div className="text-2xl font-bold text-amber-700 mt-1">{stats.overrides}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Open Guard Alerts</div>
          <div className="text-2xl font-bold text-rose-700 mt-1">{stats.openAlerts}</div>
        </div>
      </div>

      {/* Open Alerts Panel */}
      {openAlerts.length > 0 && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-rose-900 font-semibold text-sm">
              <AlertTriangle className="w-4 h-4 text-rose-600" />
              Active Guard & Trip Alerts ({openAlerts.length})
            </div>
          </div>
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {openAlerts.map((alert) => (
              <div
                key={alert.id}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 bg-white border border-rose-200 rounded-lg px-3 py-2 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-semibold">
                      {alert.category}
                    </span>
                    <span className="font-medium text-slate-800">{alert.message}</span>
                  </div>
                </div>
                {(canEditTrips || canApproveTrips) && (
                  <div className="flex items-center gap-2 shrink-0">
                    {alert.status === 'Open' && (
                      <button
                        type="button"
                        onClick={() => void handleAlertStatus(alert.id, 'Acknowledged')}
                        className="px-2.5 py-1 rounded border border-amber-300 bg-amber-50 text-amber-800 font-medium hover:bg-amber-100"
                      >
                        Acknowledge
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleAlertStatus(alert.id, 'Resolved')}
                      className="px-2.5 py-1 rounded border border-emerald-300 bg-emerald-50 text-emerald-800 font-medium hover:bg-emerald-100"
                    >
                      Resolve
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search route, cab reg, driver, guard..."
            className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm"
          />
        </div>
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="px-3 py-2 border border-slate-200 rounded-lg text-sm"
          title="Filter by trip date"
        />
        {dateFilter && (
          <button
            type="button"
            onClick={() => setDateFilter('')}
            className="text-xs text-slate-600 hover:text-slate-900 underline"
          >
            All dates
          </button>
        )}
        <select
          value={clientFilter}
          onChange={(e) => setClientFilter(e.target.value)}
          className="px-3 py-2 border border-slate-200 rounded-lg text-sm"
        >
          <option value="ALL">All Clients</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | TripStatus)}
          className="px-3 py-2 border border-slate-200 rounded-lg text-sm"
        >
          <option value="ALL">All Statuses</option>
          <option value="Scheduled">Scheduled</option>
          <option value="Vendor Pending">Vendor Pending</option>
          <option value="Driver Assigned">Driver Assigned</option>
          <option value="In Progress">In Progress</option>
          <option value="Completed">Completed</option>
          <option value="Cancelled">Cancelled</option>
        </select>
        <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer select-none px-2">
          <input
            type="checkbox"
            checked={guardOnlyFilter}
            onChange={(e) => setGuardOnlyFilter(e.target.checked)}
            className="rounded border-slate-300 text-indigo-600"
          />
          Guard Required Only
        </label>
        <button
          type="button"
          onClick={() => setDateFilter(todayIso)}
          className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Today ({todayIso})
        </button>
      </div>

      {/* Trips Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading trips...</div>
        ) : filteredTrips.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            No trips found matching current filters. Publish a roster in Roster to generate trips.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Route & Schedule</th>
                  <th className="px-4 py-3">Client / Vendor</th>
                  <th className="px-4 py-3">Cab & Driver</th>
                  <th className="px-4 py-3">Guard & Boarding</th>
                  <th className="px-4 py-3">Trip Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTrips.map((trip) => {
                  const clientName = clientMap.get(trip.clientId)?.name ?? trip.clientId;
                  const siteName = siteMap.get(trip.siteId)?.name ?? trip.siteId;
                  const shiftName = shiftMap.get(trip.shiftId)?.name ?? trip.shiftId;
                  const vendorName = trip.vendorId
                    ? vendorMap.get(trip.vendorId)?.legalName ?? trip.vendorId
                    : 'Unassigned';
                  const guardReq = Boolean(trip.guard?.required || trip.escortNeeded);
                  const clientCfg = configsMap.get(trip.clientId);
                  const guardRules = mergeGuardRules(clientCfg);
                  const canStart =
                    trip.status !== 'In Progress' &&
                    trip.status !== 'Completed' &&
                    trip.status !== 'Cancelled';
                  const needsOverride =
                    guardReq &&
                    canStart &&
                    guardRules.blockTripStartWithoutGuard &&
                    trip.guard?.status === 'Not Boarded' &&
                    !trip.guard?.supervisorOverride;

                  return (
                    <tr key={trip.id} className="hover:bg-slate-50/70 align-top">
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-slate-900">
                          {trip.routeCode ?? trip.routeId}
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          {trip.date} · {trip.direction} · {shiftName}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {siteName} · {trip.stops.length} emp stop(s)
                          {trip.totalKm ? ` · ${trip.totalKm} km` : ''}
                        </div>
                        {trip.nightShift && (
                          <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-slate-800 text-white text-[11px] font-medium">
                            Night Shift
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-medium text-slate-900">{clientName}</div>
                        <div className="text-xs text-slate-500 mt-0.5">Vendor: {vendorName}</div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-1.5 font-medium text-slate-900">
                          <Car className="w-3.5 h-3.5 text-slate-400" />
                          {trip.vehicleRegNo || 'Unassigned Cab'}
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          {trip.driverName || 'No Driver'}
                          {trip.driverPhone ? ` · ${trip.driverPhone}` : ''}
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          {trip.vehicleTypeName || trip.vehicleTypeId}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {renderGuardStatusBadge(trip)}
                          {guardReq && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${
                                trip.guard?.chargeable !== false
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {trip.guard?.chargeable !== false ? 'Chargeable' : 'Non-Chargeable'}
                            </span>
                          )}
                        </div>
                        {guardReq && (
                          <div className="text-xs text-slate-700 space-y-0.5">
                            <div>
                              {trip.guard?.guardName
                                ? `${trip.guard.guardName} (${trip.guard.guardPhone || '—'})`
                                : trip.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'
                                ? 'Guard on board – vendor to assign'
                                : 'No Guard Assigned'}
                            </div>
                            {(trip.guard?.pickupPoint || trip.guard?.pickupTime) && (
                              <div className="text-[11px] text-indigo-700 flex items-center gap-1">
                                <MapPin className="w-3 h-3 shrink-0" />
                                <span>
                                  GUARD STOP: {trip.guard.pickupPoint || 'First Stop'}{' '}
                                  {trip.guard.pickupTime ? `@ ${trip.guard.pickupTime}` : ''}
                                </span>
                              </div>
                            )}
                            {trip.guard?.notBoardedReason && (
                              <div className="text-[11px] text-rose-700">
                                Reason: {trip.guard.notBoardedReason}
                              </div>
                            )}
                            {trip.guard?.supervisorOverride && (
                              <div className="text-[11px] text-amber-800">
                                Override by {trip.guard.supervisorOverrideBy}:{' '}
                                {trip.guard.supervisorOverrideReason}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex px-2.5 py-1 rounded-full text-xs font-semibold ${
                            trip.status === 'Completed'
                              ? 'bg-emerald-100 text-emerald-800'
                              : trip.status === 'In Progress'
                              ? 'bg-sky-100 text-sky-800'
                              : trip.status === 'Cancelled'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {trip.status}
                        </span>
                        {trip.actualStartTime && (
                          <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            Started {trip.actualStartTime}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setStopsTripTarget(trip)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Stops
                          </button>

                          {guardReq && canStart && (canEditTrips || canApproveTrips) && (
                            <button
                              type="button"
                              onClick={() => openReplaceModal(trip)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              Replace Guard
                            </button>
                          )}

                          {canStart && (canEditTrips || canApproveTrips) && (
                            <button
                              type="button"
                              disabled={busyTripId === trip.id}
                              onClick={() => openStartModal(trip)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50"
                            >
                              <Play className="w-3.5 h-3.5" />
                              Start Trip
                            </button>
                          )}

                          {needsOverride && canOverride && (
                            <button
                              type="button"
                              onClick={() => {
                                setOverrideTripTarget(trip);
                                setStandaloneOverrideReason('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700"
                            >
                              <ShieldAlert className="w-3.5 h-3.5" />
                              Supervisor Override
                            </button>
                          )}

                          {trip.status === 'In Progress' && (canEditTrips || canApproveTrips) && (
                            <button
                              type="button"
                              disabled={busyTripId === trip.id}
                              onClick={() => void handleCompleteTrip(trip)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Complete
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Start Trip & Guard Boarding Confirmation Modal */}
      {startTripTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Start Trip — {startTripTarget.routeCode ?? startTripTarget.routeId}
                </h2>
                <p className="text-xs text-slate-500">
                  {startTripTarget.date} · {startTripTarget.vehicleRegNo || 'Unassigned Cab'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStartTripTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmStartTrip} className="p-5 space-y-4">
              {Boolean(startTripTarget.guard?.required || startTripTarget.escortNeeded) ? (
                <>
                  <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3.5 space-y-1 text-xs">
                    <div className="font-semibold text-indigo-900 flex items-center gap-1.5">
                      <Shield className="w-4 h-4 text-indigo-600" />
                      Guard Boarding Confirmation Required
                    </div>
                    <div className="text-indigo-800">
                      Assigned:{' '}
                      {startTripTarget.guard?.guardName
                        ? `${startTripTarget.guard.guardName} (${startTripTarget.guard.guardPhone || '—'})`
                        : startTripTarget.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'
                        ? 'Guard on board – vendor to assign'
                        : 'Unassigned Guard'}
                    </div>
                    {startTripTarget.guard?.pickupPoint && (
                      <div className="text-indigo-700">
                        GUARD STOP: {startTripTarget.guard.pickupPoint}{' '}
                        {startTripTarget.guard.pickupTime
                          ? `@ ${startTripTarget.guard.pickupTime}`
                          : ''}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setGuardBoardedChoice('BOARDED');
                        setStartBlockedPromptOverride(false);
                      }}
                      className={`p-3 rounded-xl border text-left transition ${
                        guardBoardedChoice === 'BOARDED'
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div className="font-semibold text-sm flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-600" />
                        Guard Boarded
                      </div>
                      <div className="text-xs opacity-80 mt-0.5">
                        Confirm guard is physically inside the cab
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setGuardBoardedChoice('NOT_BOARDED')}
                      className={`p-3 rounded-xl border text-left transition ${
                        guardBoardedChoice === 'NOT_BOARDED'
                          ? 'border-rose-600 bg-rose-50 text-rose-900'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div className="font-semibold text-sm flex items-center gap-1.5">
                        <ShieldAlert className="w-4 h-4 text-rose-600" />
                        Guard Not Boarded
                      </div>
                      <div className="text-xs opacity-80 mt-0.5">
                        Raises supervisor alert & checks block rule
                      </div>
                    </button>
                  </div>

                  {guardBoardedChoice === 'NOT_BOARDED' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Reason Guard Did Not Board *
                      </label>
                      <textarea
                        rows={2}
                        value={notBoardedReason}
                        onChange={(e) => setNotBoardedReason(e.target.value)}
                        placeholder="e.g. Guard did not report at pickup stop, replacement requested..."
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                        required
                      />
                    </div>
                  )}

                  {startBlockedPromptOverride && (
                    <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 space-y-2.5">
                      <div className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-amber-600" />
                        Trip Start Blocked by Client Guard Rule
                      </div>
                      <p className="text-xs text-amber-800">
                        This client enforces &ldquo;Block trip start without guard&rdquo;. An alert
                        has been raised. Only an authorized supervisor can log an override reason
                        to start this trip.
                      </p>
                      {canOverride ? (
                        <div className="space-y-2">
                          <label className="block text-xs font-semibold text-amber-950">
                            Supervisor Override Reason (saved in audit log) *
                          </label>
                          <input
                            type="text"
                            value={overrideReason}
                            onChange={(e) => setOverrideReason(e.target.value)}
                            placeholder="e.g. Verified alternate security escort with site manager"
                            className="w-full px-3 py-2 border border-amber-300 rounded-lg text-sm bg-white"
                          />
                          <button
                            type="button"
                            disabled={busyTripId === startTripTarget.id}
                            onClick={() => void handleOverrideAndStartFromStartModal()}
                            className="w-full px-4 py-2 rounded-lg bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 disabled:opacity-50"
                          >
                            Log Supervisor Override & Start Trip
                          </button>
                        </div>
                      ) : (
                        <p className="text-xs font-medium text-rose-700">
                          Your role does not have supervisor override permission. Ask an Admin or
                          Roster Planner to approve the override.
                        </p>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <p className="text-sm text-slate-600">
                  No Guard is required on this route. Confirm to mark trip In Progress.
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setStartTripTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyTripId === startTripTarget.id}
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50"
                >
                  {busyTripId === startTripTarget.id ? 'Processing...' : 'Confirm & Start Trip'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Standalone Supervisor Override Modal */}
      {overrideTripTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                Supervisor Override — {overrideTripTarget.routeCode ?? overrideTripTarget.routeId}
              </h2>
              <button
                type="button"
                onClick={() => setOverrideTripTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleStandaloneOverrideSubmit} className="p-5 space-y-4">
              <p className="text-xs text-slate-600">
                This action allows the trip to start without a confirmed Guard on board and writes
                an immutable entry to the audit log.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Override Reason (min 5 characters) *
                </label>
                <textarea
                  rows={3}
                  value={standaloneOverrideReason}
                  onChange={(e) => setStandaloneOverrideReason(e.target.value)}
                  placeholder="Enter operational justification..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  required
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOverrideTripTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-sm text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyTripId === overrideTripTarget.id}
                  className="px-4 py-2 rounded-lg bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 disabled:opacity-50"
                >
                  Approve Override & Start
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Replace Guard Modal */}
      {replaceTripTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                Replace Guard — {replaceTripTarget.routeCode ?? replaceTripTarget.routeId}
              </h2>
              <button
                type="button"
                onClick={() => setReplaceTripTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmReplaceGuard} className="p-5 space-y-4">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setReplaceMode('NAMED_GUARD')}
                  className={`flex-1 py-2 px-3 rounded-lg border text-xs font-semibold ${
                    replaceMode === 'NAMED_GUARD'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                      : 'border-slate-200 text-slate-600'
                  }`}
                >
                  Select Compliant Guard
                </button>
                <button
                  type="button"
                  onClick={() => setReplaceMode('VENDOR_TO_ASSIGN')}
                  className={`flex-1 py-2 px-3 rounded-lg border text-xs font-semibold ${
                    replaceMode === 'VENDOR_TO_ASSIGN'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                      : 'border-slate-200 text-slate-600'
                  }`}
                >
                  Guard on board – vendor to assign
                </button>
              </div>

              {replaceMode === 'NAMED_GUARD' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Compliant Available Guards ({replaceEligibleGuards.length})
                  </label>
                  <select
                    value={replaceGuardId}
                    onChange={(e) => setReplaceGuardId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                    required
                  >
                    <option value="">Select Guard...</option>
                    {replaceEligibleGuards.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} · {g.phone} · {g.suppliedBy}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    GUARD STOP Pickup Point
                  </label>
                  <input
                    type="text"
                    value={replacePickupPoint}
                    onChange={(e) => setReplacePickupPoint(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Pickup Time
                  </label>
                  <input
                    type="time"
                    value={replacePickupTime}
                    onChange={(e) => setReplacePickupTime(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Reason for Guard Change (audit logged) *
                </label>
                <input
                  type="text"
                  value={replaceReason}
                  onChange={(e) => setReplaceReason(e.target.value)}
                  placeholder="e.g. Original guard on medical leave"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  required
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReplaceTripTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-sm text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyTripId === replaceTripTarget.id}
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50"
                >
                  Save Guard Assignment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stops Viewer Modal (includes GUARD STOP) */}
      {stopsTripTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Route Stops — {stopsTripTarget.routeCode ?? stopsTripTarget.routeId}
                </h2>
                <p className="text-xs text-slate-500">
                  {stopsTripTarget.date} · {stopsTripTarget.direction}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStopsTripTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 max-h-[70vh] overflow-y-auto space-y-2.5">
              {Boolean(stopsTripTarget.guard?.required || stopsTripTarget.escortNeeded) && (
                <div className="flex items-start justify-between gap-3 p-3 rounded-xl bg-indigo-50 border border-indigo-200">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-indigo-700 text-white text-[11px] font-bold">
                        GUARD STOP
                      </span>
                      <span className="font-semibold text-sm text-indigo-950">
                        {stopsTripTarget.guard?.guardName ||
                          (stopsTripTarget.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'
                            ? 'Guard on board – vendor to assign'
                            : 'Unassigned Guard')}
                      </span>
                    </div>
                    <div className="text-xs text-indigo-800">
                      {stopsTripTarget.guard?.pickupPoint || 'At route origin / first employee stop'}
                    </div>
                  </div>
                  <div className="text-xs font-semibold text-indigo-900 shrink-0">
                    {stopsTripTarget.guard?.pickupTime || '—'}
                  </div>
                </div>
              )}

              {stopsTripTarget.stops.map((s) => (
                <div
                  key={`${s.employeeDocId}_${s.sequence}`}
                  className="flex items-start justify-between gap-3 p-3 rounded-xl border border-slate-200"
                >
                  <div>
                    <div className="font-semibold text-sm text-slate-900">
                      #{s.sequence} {s.employeeName}{' '}
                      <span className="text-xs font-normal text-slate-500">
                        ({s.employeeId} · {s.gender})
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {s.zoneName} · {s.address}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-semibold text-slate-800">{s.plannedTime}</div>
                    <div className="text-[11px] text-slate-500">{s.phone}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
