import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  Flag,
  Kanban,
  Lock,
  MapPin,
  MessageCircle,
  MessageSquare,
  Navigation,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Route as RouteIcon,
  Search,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Table as TableIcon,
  UserCheck,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { CompleteTaxiTripModal } from '../../components/taxi/CompleteTaxiTripModal';
import { DeployTaxiModal } from '../../components/taxi/DeployTaxiModal';
import { SendQueueModal } from '../../components/messaging/SendQueueModal';
import { TripClosureModal } from '../../components/trips/TripClosureModal';
import { TripCreateModal } from '../../components/trips/TripCreateModal';
import { TripDispatchModal } from '../../components/trips/TripDispatchModal';
import { TripDisputeModal } from '../../components/trips/TripDisputeModal';
import { TripExcelImportModal } from '../../components/trips/TripExcelImportModal';
import { TripLiveMapDrawer } from '../../components/trips/TripLiveMapDrawer';
import { TripPlaybackModal } from '../../components/trips/TripPlaybackModal';
import { TripSheetModal } from '../../components/trips/TripSheetModal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import {
  DETOUR_BILLING_ORIGIN,
  resolveOfficialTripBillingKm,
} from '../../lib/detourDistance';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { getEligibleGuardsForDate, mergeGuardRules } from '../../lib/rosterEngine';
import {
  listScopedEmployees,
  listScopedShiftsForEmployees,
} from '../../services/employees.service';
import {
  getTodayIso,
  listScopedAvailability,
  listScopedDrivers,
  listScopedVehicles,
} from '../../services/fleet.service';
import { listScopedGuards } from '../../services/guards.service';
import { listVehicleTypes } from '../../services/masters.service';
import { listScopedRateCards } from '../../services/rateCards.service';
import {
  canUserOverrideTripGuard,
  completeTrip,
  listScopedAlerts,
  listScopedRosterConfigs,
  listScopedTrips,
  normalizePhase9TripStatus,
  PHASE9_TRIP_STATUSES,
  replaceTripGuard,
  resolveAlert,
  startTripWithGuardCheck,
  supervisorOverrideTripGuard,
} from '../../services/trips.service';
import { buildDriverWhatsAppTripUrl } from '../../services/driverApp.service';
import { prepareMessagesForTrips } from '../../services/messaging.service';
import {
  listScopedClientsSitesZones,
  listScopedVendors,
} from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type { EmployeeRecord } from '../../types/employee';
import type {
  DriverRecord,
  FleetAvailabilityRecord,
  VehicleRecord,
} from '../../types/fleet';
import type {
  AlertRecord,
  GuardRecord,
  RouteGuardAssignmentMode,
} from '../../types/guard';
import type {
  ShiftRecord,
  SiteRecord,
  VehicleTypeRecord,
  ZoneRecord,
} from '../../types/masters';
import type { RateCardRecord } from '../../types/rateCard';
import type { MessageRecord } from '../../types/messaging';
import type { RosterConfigRecord, TripRecord, TripStatus } from '../../types/roster';

const KANBAN_COLUMNS: Array<{
  key: string;
  label: string;
  statuses: TripStatus[];
}> = [
  { key: 'Planned', label: 'Planned', statuses: ['Planned'] },
  { key: 'Vendor Assigned', label: 'Vendor Assigned', statuses: ['Vendor Assigned'] },
  {
    key: 'Sub-vendor Assigned',
    label: 'Sub-vendor Assigned',
    statuses: ['Sub-vendor Assigned'],
  },
  {
    key: 'Vehicle & Driver Assigned',
    label: 'Cab & Driver Assigned',
    statuses: ['Vehicle & Driver Assigned'],
  },
  { key: 'Dispatched', label: 'Dispatched', statuses: ['Dispatched'] },
  { key: 'In Progress', label: 'In Progress', statuses: ['In Progress'] },
  { key: 'Taxi Deployed', label: 'Taxi Deployed', statuses: ['Taxi Deployed'] },
  { key: 'Completed', label: 'Completed', statuses: ['Completed'] },
  {
    key: 'Cancelled / No-show',
    label: 'Cancelled / No-show',
    statuses: ['Cancelled', 'No-show'],
  },
];

function isTripDelayed(trip: TripRecord): boolean {
  if (!trip.onTime) return true;
  if (trip.stops.some((s) => typeof s.delayMin === 'number' && s.delayMin > 10)) {
    return true;
  }
  return false;
}

function isTripUnallocated(trip: TripRecord): boolean {
  const norm = normalizePhase9TripStatus(trip.status);
  if (
    norm === 'Cancelled' ||
    norm === 'No-show' ||
    norm === 'Completed' ||
    norm === 'Taxi Deployed'
  ) {
    return false;
  }
  const hasTaxi = Boolean(trip.taxiDetails?.isExternalTaxi && trip.taxiDetails.cabRegNo);
  return !hasTaxi && (!trip.vehicleId || !trip.driverId);
}

export const TripsPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const todayIso = getTodayIso();

  const canCreateTrips = usePermission('trips', 'create');
  const canEditTrips = usePermission('trips', 'edit');
  const canApproveTrips = usePermission('trips', 'approve');
  const canCreateTaxi = usePermission('taxi', 'create');
  const canDeployTaxi = Boolean(
    userProfile?.role === 'SUPER_ADMIN' || userProfile?.role === 'ADMIN' || canCreateTaxi
  );
  const canOverride = canUserOverrideTripGuard(userProfile);

  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<VehicleTypeRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [guards, setGuards] = useState<GuardRecord[]>([]);
  const [availability, setAvailability] = useState<FleetAvailabilityRecord[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [rateCards, setRateCards] = useState<RateCardRecord[]>([]);
  const [configsMap, setConfigsMap] = useState<Map<string, RosterConfigRecord>>(new Map());

  const [loading, setLoading] = useState(true);
  const [busyTripId, setBusyTripId] = useState<string | null>(null);

  // View & Filters
  const [viewMode, setViewMode] = useState<'TABLE' | 'KANBAN'>('TABLE');
  const [search, setSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [clientFilter, setClientFilter] = useState('ALL');
  const [vendorFilter, setVendorFilter] = useState('ALL');
  const [zoneFilter, setZoneFilter] = useState('ALL');
  const [shiftFilter, setShiftFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TripStatus>('ALL');
  const [guardOnlyFilter, setGuardOnlyFilter] = useState(false);
  const [disputedOnlyFilter, setDisputedOnlyFilter] = useState(false);
  const [attentionOnlyFilter, setAttentionOnlyFilter] = useState(false);

  // Modals & Drawers
  const [dispatchTripTarget, setDispatchTripTarget] = useState<{
    trip: TripRecord;
    mode: 'ASSIGN' | 'DELEGATE' | 'REALLOCATE';
  } | null>(null);
  const [sheetTripTarget, setSheetTripTarget] = useState<TripRecord | null>(null);
  const [closureTripTarget, setClosureTripTarget] = useState<TripRecord | null>(null);
  const [disputeTripTarget, setDisputeTripTarget] = useState<TripRecord | null>(null);
  const [liveTripTarget, setLiveTripTarget] = useState<TripRecord | null>(null);
  const [playbackTripTarget, setPlaybackTripTarget] = useState<TripRecord | null>(null);
  const [taxiModalTrip, setTaxiModalTrip] = useState<TripRecord | null>(null);
  const [completeTaxiTarget, setCompleteTaxiTarget] = useState<TripRecord | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [excelModalTab, setExcelModalTab] = useState<'TRIPS' | 'CLOSURES' | null>(null);

  // Guard Start Trip & Boarding Confirmation Modal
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

  const loadWorkspace = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    try {
      const [
        tripRows,
        alertRows,
        vendorRows,
        vehicleRows,
        driverRows,
        guardRows,
        availRows,
        vtRows,
        empRows,
        rcRows,
      ] = await Promise.all([
        listScopedTrips(userProfile),
        listScopedAlerts(userProfile),
        listScopedVendors(userProfile),
        listScopedVehicles(userProfile).catch(() => [] as VehicleRecord[]),
        listScopedDrivers(userProfile).catch(() => [] as DriverRecord[]),
        userProfile.orgType === 'client'
          ? Promise.resolve([] as GuardRecord[])
          : listScopedGuards(userProfile).catch(() => [] as GuardRecord[]),
        listScopedAvailability(userProfile).catch(() => [] as FleetAvailabilityRecord[]),
        listVehicleTypes().catch(() => [] as VehicleTypeRecord[]),
        listScopedEmployees(userProfile).catch(() => [] as EmployeeRecord[]),
        listScopedRateCards(userProfile).catch(() => [] as RateCardRecord[]),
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
      setZones(scopedMasters.zones);
      setShifts(shiftRows);
      setVehicleTypes(vtRows.filter((v) => !v.isDeleted && v.status === 'active'));
      setVendors(vendorRows);
      setVehicles(vehicleRows);
      setDrivers(driverRows);
      setGuards(guardRows);
      setAvailability(availRows);
      setEmployees(empRows);
      setRateCards(rcRows);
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
  const zoneMap = useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones]);
  const shiftMap = useMemo(() => new Map(shifts.map((s) => [s.id, s])), [shifts]);
  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);

  // Messaging Centre Integration
  const isVendorScoped =
    userProfile?.orgType === 'vendor' || userProfile?.orgType === 'subvendor';
  const [updatedDetailsBanner, setUpdatedDetailsBanner] = useState<{
    trip: TripRecord;
    label: string;
  } | null>(null);
  const [msgModal, setMsgModal] = useState<{
    title: string;
    subtitle?: string;
    messages: MessageRecord[];
    trips: TripRecord[];
    loading: boolean;
  } | null>(null);

  const openTripMessaging = useCallback(
    async (
      trip: TripRecord,
      opts: { includeDriver: boolean; includeEmployees: boolean; updated?: boolean }
    ) => {
      if (!userProfile) return;
      const isTaxi = Boolean(trip.taxiDetails?.isExternalTaxi);
      const isCancelled = normalizePhase9TripStatus(trip.status) === 'Cancelled';
      setMsgModal({
        title: opts.updated
          ? `Send Updated Details — ${trip.routeCode ?? trip.routeId}`
          : `Message Trip — ${trip.routeCode ?? trip.routeId}`,
        subtitle: `${trip.date} · ${trip.vehicleRegNo || 'Cab pending'} · ${siteMap.get(trip.siteId)?.name ?? trip.siteId}`,
        messages: [],
        trips: [trip],
        loading: true,
      });
      try {
        const res = await prepareMessagesForTrips({
          currentUser: userProfile,
          trips: [trip],
          includeDriver: opts.includeDriver,
          includeEmployees: isVendorScoped ? false : opts.includeEmployees,
          driverMessageType: isCancelled
            ? 'DRIVER_CANCELLED'
            : opts.updated || isTaxi
            ? 'DRIVER_UPDATE'
            : 'DRIVER_ROSTER',
          employeeMessageType: isCancelled
            ? 'EMP_CANCELLED'
            : opts.updated || isTaxi
            ? 'EMP_CAB_CHANGE'
            : 'EMP_BOOKING',
          trigger: isTaxi ? 'TAXI_DEPLOYED' : opts.updated ? 'REALLOCATION' : 'MANUAL',
          sitesById: siteMap,
          shiftsById: shiftMap,
          employeesById: new Map(employees.map((e) => [e.id, e])),
          guardsById: new Map(guards.map((g) => [g.id, g])),
          configByClientId: configsMap,
        });
        setMsgModal({
          title: opts.updated
            ? `Send Updated Details — ${trip.routeCode ?? trip.routeId}`
            : `Message Trip — ${trip.routeCode ?? trip.routeId}`,
          subtitle: `${trip.date} · ${trip.vehicleRegNo || 'Cab pending'} · ${siteMap.get(trip.siteId)?.name ?? trip.siteId}`,
          messages: res.messages,
          trips: [trip],
          loading: false,
        });
      } catch (err) {
        setMsgModal(null);
        showToast({
          title: 'Failed to prepare messages',
          description: extractFriendlyErrorMessage(err),
          variant: 'error',
        });
      }
    },
    [configsMap, employees, guards, isVendorScoped, shiftMap, showToast, siteMap, userProfile]
  );

  const primaryVendors = useMemo(
    () => vendors.filter((v) => !v.isDeleted && v.level === 'vendor'),
    [vendors]
  );

  const filteredTrips = useMemo(() => {
    const q = search.trim().toLowerCase();
    return trips.filter((t) => {
      if (dateFilter && t.date !== dateFilter) return false;
      if (clientFilter !== 'ALL' && t.clientId !== clientFilter) return false;
      if (vendorFilter !== 'ALL' && t.vendorId !== vendorFilter && t.subVendorId !== vendorFilter) {
        return false;
      }
      if (shiftFilter !== 'ALL' && t.shiftId !== shiftFilter) return false;
      if (zoneFilter !== 'ALL') {
        const zIds = t.originalZoneIds ?? [];
        const stopZones = t.stops.map((s) => s.zoneId);
        if (!zIds.includes(zoneFilter) && !stopZones.includes(zoneFilter)) return false;
      }
      if (
        statusFilter !== 'ALL' &&
        normalizePhase9TripStatus(t.status) !== normalizePhase9TripStatus(statusFilter)
      ) {
        return false;
      }
      if (guardOnlyFilter && !(t.guard?.required || t.escortNeeded)) return false;
      if (disputedOnlyFilter && !t.disputed) return false;
      if (attentionOnlyFilter && !isTripDelayed(t) && !isTripUnallocated(t)) return false;
      if (!q) return true;
      const hay = [
        t.id,
        t.routeCode ?? t.routeId,
        t.vehicleRegNo ?? '',
        t.driverName ?? '',
        t.driverPhone ?? '',
        t.guard?.guardName ?? '',
        clientMap.get(t.clientId)?.name ?? '',
        vendorMap.get(t.vendorId ?? '')?.tradeName ?? '',
        ...t.stops.map((s) => `${s.employeeName} ${s.employeeId}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [
    trips,
    search,
    dateFilter,
    clientFilter,
    vendorFilter,
    zoneFilter,
    shiftFilter,
    statusFilter,
    guardOnlyFilter,
    disputedOnlyFilter,
    attentionOnlyFilter,
    clientMap,
    vendorMap,
  ]);

  const openAlerts = useMemo(
    () => alerts.filter((a) => a.status !== 'Resolved'),
    [alerts]
  );

  const stats = useMemo(() => {
    const todayTrips = trips.filter((t) => t.date === todayIso);
    const todayUnallocated = todayTrips.filter(isTripUnallocated).length;
    const todayDelayed = todayTrips.filter(isTripDelayed).length;
    const pendingClosure = filteredTrips.filter(
      (t) => t.closure?.closureStatus === 'Pending Approval'
    ).length;
    const guardRequiredTrips = filteredTrips.filter((t) => t.guard?.required || t.escortNeeded);
    const boardedCount = guardRequiredTrips.filter(
      (t) => t.guard?.boarded || t.escortVerified
    ).length;
    const disputedCount = filteredTrips.filter((t) => t.disputed).length;
    return {
      total: filteredTrips.length,
      todayTotal: todayTrips.length,
      todayUnallocated,
      todayDelayed,
      pendingClosure,
      guardRequired: guardRequiredTrips.length,
      boarded: boardedCount,
      disputed: disputedCount,
      openAlerts: openAlerts.length,
    };
  }, [trips, filteredTrips, todayIso, openAlerts]);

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
    setReplaceMode(
      trip.guard?.assignmentMode === 'VENDOR_TO_ASSIGN' ? 'VENDOR_TO_ASSIGN' : 'NAMED_GUARD'
    );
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
      await completeTrip({
        actorUid,
        actorName: userProfile.name || actorUid,
        trip,
      });
      showToast({
        title: 'Trip Completed',
        description: `Route ${trip.routeCode ?? trip.routeId} marked Completed. Open Closure to lock rates.`,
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

  const renderGuardSummaryLine = (trip: TripRecord) => {
    const req = Boolean(trip.guard?.required || trip.escortNeeded);
    if (!req) return <span className="text-xs text-slate-400">No Guard</span>;
    if (trip.guard?.boarded || trip.escortVerified) {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
          <ShieldCheck className="w-3.5 h-3.5" />
          Boarded · {trip.guard?.guardName || 'Verified'}
        </span>
      );
    }
    if (trip.guard?.supervisorOverride) {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800">
          <ShieldAlert className="w-3.5 h-3.5" />
          Supervisor Override
        </span>
      );
    }
    if (trip.guard?.status === 'Not Boarded' || trip.guard?.status === 'Absent') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700">
          <ShieldAlert className="w-3.5 h-3.5" />
          Not Boarded
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
        <Shield className="w-3.5 h-3.5" />
        {trip.guard?.guardName
          ? trip.guard.guardName
          : trip.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'
          ? 'Vendor to assign'
          : 'Guard Required'}
      </span>
    );
  };

  const getStatusClass = (status: TripStatus) => {
    const norm = normalizePhase9TripStatus(status);
    if (norm === 'Completed') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    if (norm === 'Taxi Deployed') return 'bg-amber-100 text-amber-900 border-amber-300';
    if (norm === 'In Progress') return 'bg-teal-50 text-teal-800 border-teal-200';
    if (norm === 'Dispatched') return 'bg-teal-50 text-teal-800 border-teal-200';
    if (norm === 'Cancelled' || norm === 'No-show')
      return 'bg-rose-50 text-rose-800 border-rose-200';
    if (norm === 'Vehicle & Driver Assigned')
      return 'bg-teal-50 text-teal-800 border-teal-200';
    return 'bg-amber-50 text-amber-800 border-amber-200';
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Trips &amp; Live Dispatch Board</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Assign compliant fleet or delegate to sub-vendors, manage boarding sheets &amp; Guard
            checks, monitor live driver status, and lock billing closures.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('TABLE')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold ${
                viewMode === 'TABLE'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <TableIcon className="w-3.5 h-3.5" />
              Table
            </button>
            <button
              type="button"
              onClick={() => setViewMode('KANBAN')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold ${
                viewMode === 'KANBAN'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Kanban className="w-3.5 h-3.5" />
              Kanban
            </button>
          </div>

          {(canCreateTrips || canEditTrips) && (
            <button
              type="button"
              onClick={() => setExcelModalTab(canCreateTrips ? 'TRIPS' : 'CLOSURES')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel Upload
            </button>
          )}

          {canCreateTrips && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Manual Trip
            </button>
          )}

          <Link
            to="/tracking"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            <Navigation className="w-3.5 h-3.5" />
            Live Tracking
          </Link>

          <button
            type="button"
            onClick={() => void loadWorkspace()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {updatedDetailsBanner && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-950">
          <div className="flex items-center gap-2 font-medium">
            <MessageSquare className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{updatedDetailsBanner.label}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const target = updatedDetailsBanner.trip;
                setUpdatedDetailsBanner(null);
                void openTripMessaging(target, {
                  includeDriver: true,
                  includeEmployees: !isVendorScoped,
                  updated: true,
                });
              }}
              className="rounded-lg bg-emerald-700 px-3 py-1.5 font-bold text-white hover:bg-emerald-800"
            >
              Send updated details
            </button>
            <button
              type="button"
              onClick={() => setUpdatedDetailsBanner(null)}
              className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 font-medium text-emerald-800 hover:bg-emerald-100"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* KPI & Today's Alert Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs font-medium text-slate-500">Visible Trips</div>
          <div className="text-xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
            {stats.total}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">{stats.todayTotal} scheduled today</div>
        </div>

        <button
          type="button"
          onClick={() => {
            setDateFilter(todayIso);
            setAttentionOnlyFilter(true);
          }}
          className="bg-white border border-slate-200 rounded-xl p-3.5 text-left hover:border-amber-300 transition"
        >
          <div className="text-xs font-medium text-slate-500">Today Unallocated</div>
          <div className="text-xl font-bold text-amber-700 mt-1 font-mono tabular-nums">
            {stats.todayUnallocated}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Missing cab or driver</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setDateFilter(todayIso);
            setAttentionOnlyFilter(true);
          }}
          className="bg-white border border-slate-200 rounded-xl p-3.5 text-left hover:border-rose-300 transition"
        >
          <div className="text-xs font-medium text-slate-500">Today Delay Alerts</div>
          <div className="text-xl font-bold text-rose-700 mt-1 font-mono tabular-nums">
            {stats.todayDelayed}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">&gt;10 min pickup delay</div>
        </button>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs font-medium text-slate-500">Pending Closures</div>
          <div className="text-xl font-bold text-teal-700 mt-1 font-mono tabular-nums">
            {stats.pendingClosure}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Awaiting rate lock</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs font-medium text-slate-500">Guard Routes</div>
          <div className="text-xl font-bold text-emerald-700 mt-1 font-mono tabular-nums">
            {stats.boarded}/{stats.guardRequired}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Boarded / required</div>
        </div>

        <button
          type="button"
          onClick={() => setDisputedOnlyFilter((v) => !v)}
          className="bg-white border border-slate-200 rounded-xl p-3.5 text-left hover:border-rose-300 transition"
        >
          <div className="text-xs font-medium text-slate-500">Disputed Trips</div>
          <div className="text-xl font-bold text-rose-700 mt-1 font-mono tabular-nums">
            {stats.disputed}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Open alerts: {stats.openAlerts}</div>
        </button>
      </div>

      {/* Open Alerts Panel */}
      {openAlerts.length > 0 && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-rose-900 font-semibold text-xs">
            <AlertTriangle className="w-4 h-4 text-rose-600" />
            Active Guard &amp; Operational Alerts ({openAlerts.length})
          </div>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {openAlerts.map((alert) => (
              <div
                key={alert.id}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 bg-white border border-rose-200 rounded-lg px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-rose-800">{alert.category}</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-800">{alert.message}</span>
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

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[210px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search route, employee, cab reg, driver..."
              className="w-full pl-9 pr-3 py-1.5 border border-slate-200 rounded-lg text-sm"
            />
          </div>

          <input
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-sm"
          />

          <button
            type="button"
            onClick={() => setDateFilter(dateFilter === todayIso ? '' : todayIso)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
              dateFilter === todayIso
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            Today ({todayIso})
          </button>

          <select
            value={clientFilter}
            onChange={(e) => setClientFilter(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
          >
            <option value="ALL">All Clients</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={vendorFilter}
            onChange={(e) => setVendorFilter(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
          >
            <option value="ALL">All Vendors</option>
            {primaryVendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.tradeName || v.legalName}
              </option>
            ))}
          </select>

          <select
            value={zoneFilter}
            onChange={(e) => setZoneFilter(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
          >
            <option value="ALL">All Zones</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>

          <select
            value={shiftFilter}
            onChange={(e) => setShiftFilter(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
          >
            <option value="ALL">All Shifts</option>
            {shifts.map((sh) => (
              <option key={sh.id} value={sh.id}>
                {sh.name}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | TripStatus)}
            className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
          >
            <option value="ALL">All Statuses</option>
            {PHASE9_TRIP_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 pt-1 border-t border-slate-100">
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={guardOnlyFilter}
              onChange={(e) => setGuardOnlyFilter(e.target.checked)}
              className="rounded border-slate-300"
            />
            Guard Required Only
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={disputedOnlyFilter}
              onChange={(e) => setDisputedOnlyFilter(e.target.checked)}
              className="rounded border-slate-300"
            />
            Disputed Only
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={attentionOnlyFilter}
              onChange={(e) => setAttentionOnlyFilter(e.target.checked)}
              className="rounded border-slate-300"
            />
            Unallocated or Delayed Only
          </label>
          {(dateFilter ||
            clientFilter !== 'ALL' ||
            vendorFilter !== 'ALL' ||
            zoneFilter !== 'ALL' ||
            shiftFilter !== 'ALL' ||
            statusFilter !== 'ALL' ||
            guardOnlyFilter ||
            disputedOnlyFilter ||
            attentionOnlyFilter ||
            search) && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setDateFilter('');
                setClientFilter('ALL');
                setVendorFilter('ALL');
                setZoneFilter('ALL');
                setShiftFilter('ALL');
                setStatusFilter('ALL');
                setGuardOnlyFilter(false);
                setDisputedOnlyFilter(false);
                setAttentionOnlyFilter(false);
              }}
              className="text-slate-500 hover:text-slate-900 underline ml-auto"
            >
              Reset all filters
            </button>
          )}
        </div>
      </div>

      {/* Main Content: Kanban or Table */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Loading trips...
        </div>
      ) : filteredTrips.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
          No trips found matching current filters. Publish a roster or create an ad-hoc trip.
        </div>
      ) : viewMode === 'KANBAN' ? (
        <div className="flex gap-3 overflow-x-auto pb-3">
          {KANBAN_COLUMNS.map((col) => {
            const colTrips = filteredTrips.filter((t) =>
              col.statuses.includes(normalizePhase9TripStatus(t.status))
            );
            return (
              <div
                key={col.key}
                className="min-w-[290px] w-[290px] shrink-0 bg-slate-50 border border-slate-200 rounded-xl flex flex-col max-h-[72vh]"
              >
                <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between bg-white rounded-t-xl">
                  <span className="text-xs font-bold text-slate-800">{col.label}</span>
                  <span className="text-xs font-mono font-semibold text-slate-500">
                    {colTrips.length}
                  </span>
                </div>
                <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1">
                  {colTrips.map((trip) => {
                    const clientName = clientMap.get(trip.clientId)?.name ?? trip.clientId;
                    const vendorName = trip.vendorId
                      ? vendorMap.get(trip.vendorId)?.tradeName ??
                        vendorMap.get(trip.vendorId)?.legalName ??
                        trip.vendorId
                      : 'Unassigned';
                    const delayed = isTripDelayed(trip);
                    const unalloc = isTripUnallocated(trip);
                    return (
                      <div
                        key={trip.id}
                        className="bg-white border border-slate-200 rounded-lg p-3 space-y-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-bold text-slate-900">
                              {trip.routeCode ?? trip.routeId}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {trip.date} · {trip.direction} · {trip.stops.length} stops
                            </div>
                          </div>
                          {trip.rateLocked && (
                            <Lock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          )}
                        </div>

                        <div className="text-[11px] text-slate-700 truncate">
                          {clientName} · {vendorName}
                        </div>

                        <div className="text-[11px] text-slate-600 font-mono">
                          {trip.vehicleRegNo || 'No Cab'} · {trip.driverName || 'No Driver'}
                        </div>

                        <div className="flex flex-wrap gap-1.5 text-[11px]">
                          {(trip.gpsExempt || trip.taxiDetails?.isExternalTaxi) && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold">
                              Taxi · GPS Exempt
                            </span>
                          )}
                          {unalloc && (
                            <span className="text-amber-700 font-semibold">Unallocated</span>
                          )}
                          {delayed && (
                            <span className="text-rose-700 font-semibold">Delayed</span>
                          )}
                          {trip.disputed && (
                            <span className="text-rose-700 font-semibold">Disputed</span>
                          )}
                          {trip.billingStatus === 'Billable' && (
                            <span className="text-emerald-700 font-semibold">Billable</span>
                          )}
                        </div>

                        {renderGuardSummaryLine(trip)}

                        <div className="flex flex-wrap gap-1 pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={() => setSheetTripTarget(trip)}
                            className="px-2 py-1 rounded border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Sheet
                          </button>
                          {(canEditTrips || canApproveTrips) && !trip.rateLocked && (
                            <button
                              type="button"
                              onClick={() =>
                                setDispatchTripTarget({
                                  trip,
                                  mode: trip.vehicleId ? 'REALLOCATE' : 'ASSIGN',
                                })
                              }
                              className="px-2 py-1 rounded border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Dispatch
                            </button>
                          )}
                          {canDeployTaxi &&
                            !trip.rateLocked &&
                            normalizePhase9TripStatus(trip.status) !== 'Completed' &&
                            normalizePhase9TripStatus(trip.status) !== 'Cancelled' &&
                            normalizePhase9TripStatus(trip.status) !== 'No-show' &&
                            normalizePhase9TripStatus(trip.status) !== 'Taxi Deployed' && (
                              <button
                                type="button"
                                onClick={() => setTaxiModalTrip(trip)}
                                className="px-2 py-1 rounded bg-amber-600 text-[11px] font-semibold text-white hover:bg-amber-700"
                              >
                                Deploy Taxi
                              </button>
                            )}
                          {normalizePhase9TripStatus(trip.status) === 'Taxi Deployed' &&
                            (canEditTrips || canApproveTrips) && (
                              <button
                                type="button"
                                onClick={() => setCompleteTaxiTarget(trip)}
                                className="px-2 py-1 rounded bg-emerald-600 text-[11px] font-semibold text-white hover:bg-emerald-700"
                              >
                                Complete Taxi
                              </button>
                            )}
                          <button
                            type="button"
                            onClick={() => setLiveTripTarget(trip)}
                            className="px-2 py-1 rounded border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Live
                          </button>
                          <button
                            type="button"
                            onClick={() => setPlaybackTripTarget(trip)}
                            className="px-2 py-1 rounded border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Replay
                          </button>
                          <button
                            type="button"
                            onClick={() => setClosureTripTarget(trip)}
                            className="px-2 py-1 rounded border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Closure
                          </button>
                          {trip.driverId && (
                            <Link
                              to={`/driver?simulateDriverId=${trip.driverId}`}
                              className="px-2 py-1 rounded border border-teal-200 bg-teal-50 text-[11px] font-medium text-teal-700 hover:bg-teal-100 inline-flex items-center gap-1"
                            >
                              <Smartphone className="w-3 h-3" />
                              Sim
                            </Link>
                          )}
                          {(trip.driverId || (!isVendorScoped && trip.stops.length > 0)) && (
                            <button
                              type="button"
                              onClick={() =>
                                void openTripMessaging(trip, {
                                  includeDriver: Boolean(trip.driverId || trip.taxiDetails?.isExternalTaxi),
                                  includeEmployees: !isVendorScoped && trip.stops.length > 0,
                                })
                              }
                              className="px-2 py-1 rounded border border-emerald-200 bg-emerald-50 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 inline-flex items-center gap-1"
                            >
                              <MessageSquare className="w-3 h-3" />
                              Message
                            </button>
                          )}
                          {trip.driverId && (
                            <a
                              href={buildDriverWhatsAppTripUrl(
                                trip,
                                trip.driverPhone,
                                siteMap.get(trip.siteId)?.name
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2 py-1 rounded border border-emerald-200 bg-emerald-50 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 inline-flex items-center gap-1"
                            >
                              <MessageCircle className="w-3 h-3" />
                              WA
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {colTrips.length === 0 && (
                    <div className="py-6 text-center text-[11px] text-slate-400">Empty</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Table View */
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Route &amp; Schedule</th>
                  <th className="px-4 py-3">Client / Vendor</th>
                  <th className="px-4 py-3">Cab, Driver &amp; Live</th>
                  <th className="px-4 py-3">Guard &amp; Boarding</th>
                  <th className="px-4 py-3">Status &amp; Billing</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTrips.map((trip) => {
                  const clientName = clientMap.get(trip.clientId)?.name ?? trip.clientId;
                  const siteName = siteMap.get(trip.siteId)?.name ?? trip.siteId;
                  const shiftName =
                    shiftMap.get(trip.shiftId)?.name ??
                    (trip.shiftTime
                      ? `${trip.direction === 'PICKUP' ? 'Login' : 'Logout'} ${trip.shiftTime}`
                      : trip.shiftId === 'MULTI'
                      ? trip.direction === 'PICKUP'
                        ? 'Login'
                        : 'Logout'
                      : trip.shiftId);
                  const vendorName = trip.vendorId
                    ? vendorMap.get(trip.vendorId)?.tradeName ??
                      vendorMap.get(trip.vendorId)?.legalName ??
                      trip.vendorId
                    : 'Unassigned';
                  const subVendorName = trip.subVendorId
                    ? vendorMap.get(trip.subVendorId)?.tradeName ??
                      vendorMap.get(trip.subVendorId)?.legalName ??
                      trip.subVendorId
                    : null;

                  const zoneLabel = (trip.originalZoneIds ?? [])
                    .map((zId) => zoneMap.get(zId)?.code ?? zoneMap.get(zId)?.name)
                    .filter(Boolean)
                    .join(', ');

                  const guardReq = Boolean(trip.guard?.required || trip.escortNeeded);
                  const clientCfg = configsMap.get(trip.clientId);
                  const guardRules = mergeGuardRules(clientCfg);
                  const normStatus = normalizePhase9TripStatus(trip.status);
                  const canStart =
                    normStatus !== 'In Progress' &&
                    normStatus !== 'Completed' &&
                    normStatus !== 'Cancelled' &&
                    normStatus !== 'No-show';
                  const needsOverride =
                    guardReq &&
                    canStart &&
                    guardRules.blockTripStartWithoutGuard &&
                    trip.guard?.status === 'Not Boarded' &&
                    !trip.guard?.supervisorOverride;

                  const boardedCount = trip.stops.filter(
                    (s) => s.boardingStatus === 'Boarded'
                  ).length;

                  return (
                    <tr key={trip.id} className="hover:bg-slate-50/70 align-top">
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            {trip.routeCode ?? trip.routeId}
                          </span>
                          {trip.source && trip.source !== 'ROSTER' && (
                            <span className="text-[11px] font-mono text-teal-700">
                              {trip.source}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5 font-mono tabular-nums">
                          {trip.date} · {trip.direction} · {shiftName}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {siteName}
                          {zoneLabel ? ` · ${zoneLabel}` : ''} · {trip.stops.length} stops ·{' '}
                          <span
                            className="font-mono tabular-nums"
                            title={(() => {
                              const resolved = resolveOfficialTripBillingKm(trip);
                              return resolved.source === 'DETOUR_ORIGIN'
                                ? `Official billing basis: ${
                                    trip.direction === 'DROP' ? 'from' : 'to'
                                  } ${DETOUR_BILLING_ORIGIN.address}`
                                : 'Fallback stored trip KM (no stop GPS coordinates)';
                            })()}
                          >
                            {resolveOfficialTripBillingKm(trip).km.toFixed(2)} km
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="font-medium text-slate-900">{clientName}</div>
                        <div className="text-xs text-slate-600 mt-0.5">Vendor: {vendorName}</div>
                        {subVendorName && (
                          <div className="text-xs text-teal-700 mt-0.5">
                            Sub-vendor: {subVendorName}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-1.5 font-medium text-slate-900 font-mono">
                          <Car className="w-3.5 h-3.5 text-slate-400" />
                          {trip.vehicleRegNo || 'Unassigned Cab'}
                          {(trip.gpsExempt || trip.taxiDetails?.isExternalTaxi) && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-[10px] font-sans font-semibold text-amber-900">
                              GPS Exempt
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          {trip.driverName || 'No Driver'}
                          {trip.driverPhone ? ` · ${trip.driverPhone}` : ''}
                        </div>
                        {trip.taxiDetails?.isExternalTaxi && trip.originalVehicleRegNo && (
                          <div className="text-[11px] text-amber-800 mt-0.5">
                            Replaced Cab: {trip.originalVehicleRegNo}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2">
                          <span>{trip.vehicleTypeName || trip.vehicleTypeId}</span>
                          <span>·</span>
                          <button
                            type="button"
                            onClick={() => setLiveTripTarget(trip)}
                            className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-medium"
                          >
                            <Radio className="w-3 h-3" />
                            {trip.driverAppStatus ?? 'OFFLINE'}
                          </button>
                        </div>
                      </td>

                      <td className="px-4 py-3.5 space-y-1">
                        <div>{renderGuardSummaryLine(trip)}</div>
                        <div className="text-xs text-slate-500 font-mono tabular-nums">
                          Pax Boarded: {boardedCount}/{trip.stops.length}
                          {isTripDelayed(trip) && (
                            <span className="text-rose-600 font-sans font-semibold ml-1.5">
                              · Delayed
                            </span>
                          )}
                        </div>
                        {guardReq && (trip.guard?.pickupPoint || trip.guard?.pickupTime) && (
                          <div className="text-[11px] text-teal-700 flex items-center gap-1">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span>
                              GUARD STOP: {trip.guard.pickupPoint || 'First Stop'}{' '}
                              {trip.guard.pickupTime ? `@ ${trip.guard.pickupTime}` : ''}
                            </span>
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3.5 space-y-1">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded border text-xs font-semibold ${getStatusClass(
                            trip.status
                          )}`}
                        >
                          {normStatus}
                        </span>
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          {trip.rateLocked ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                              <Lock className="w-3 h-3" />
                              Billable (Locked)
                            </span>
                          ) : trip.closure?.closureStatus === 'Pending Approval' ? (
                            <span className="font-semibold text-teal-700">Closure Pending</span>
                          ) : trip.closure?.closureStatus === 'Rejected' ? (
                            <span className="font-semibold text-rose-700">Closure Rejected</span>
                          ) : null}
                          {trip.disputed && (
                            <span className="inline-flex items-center gap-1 font-semibold text-rose-700">
                              <Flag className="w-3 h-3" />
                              Dispute ({trip.disputeStatus})
                            </span>
                          )}
                        </div>
                        {trip.actualStartTime && (
                          <div className="text-[11px] text-slate-400 flex items-center gap-1 font-mono">
                            <Clock className="w-3 h-3" />
                            Start {trip.actualStartTime}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5 max-w-[300px]">
                          <button
                            type="button"
                            onClick={() => setSheetTripTarget(trip)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Trip Sheet
                          </button>

                          {(canEditTrips || canApproveTrips) &&
                            !trip.rateLocked &&
                            normStatus !== 'Cancelled' &&
                            normStatus !== 'No-show' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDispatchTripTarget({
                                    trip,
                                    mode: trip.vehicleId || trip.taxiDetails?.isExternalTaxi
                                      ? 'REALLOCATE'
                                      : 'ASSIGN',
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Send className="w-3 h-3" />
                                {trip.vehicleId || trip.taxiDetails?.isExternalTaxi
                                  ? 'Re-allocate'
                                  : 'Dispatch'}
                              </button>
                            )}

                          {guardReq && canStart && (canEditTrips || canApproveTrips) && (
                            <button
                              type="button"
                              onClick={() => openReplaceModal(trip)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-teal-200 bg-teal-50 text-xs font-medium text-teal-700 hover:bg-teal-100"
                            >
                              <UserCheck className="w-3 h-3" />
                              Guard
                            </button>
                          )}

                          {canStart && (canEditTrips || canApproveTrips) && (
                            <button
                              type="button"
                              disabled={busyTripId === trip.id}
                              onClick={() => openStartModal(trip)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
                            >
                              <Play className="w-3 h-3" />
                              Start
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
                              <ShieldAlert className="w-3 h-3" />
                              Override
                            </button>
                          )}

                          {normStatus === 'In Progress' && (canEditTrips || canApproveTrips) && (
                            <button
                              type="button"
                              disabled={busyTripId === trip.id}
                              onClick={() => void handleCompleteTrip(trip)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Complete
                            </button>
                          )}

                          {normStatus === 'Taxi Deployed' && (canEditTrips || canApproveTrips) && (
                            <button
                              type="button"
                              onClick={() => setCompleteTaxiTarget(trip)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Complete Taxi
                            </button>
                          )}

                          {canDeployTaxi &&
                            !trip.rateLocked &&
                            normStatus !== 'Completed' &&
                            normStatus !== 'Cancelled' &&
                            normStatus !== 'No-show' &&
                            normStatus !== 'Taxi Deployed' && (
                              <button
                                type="button"
                                onClick={() => setTaxiModalTrip(trip)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700"
                              >
                                <Car className="w-3 h-3" />
                                Deploy Taxi
                              </button>
                            )}

                          <button
                            type="button"
                            onClick={() => setPlaybackTripTarget(trip)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <RouteIcon className="w-3 h-3 text-emerald-600" />
                            Replay
                          </button>

                          <button
                            type="button"
                            onClick={() => setClosureTripTarget(trip)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <ClipboardCheck className="w-3 h-3" />
                            {trip.rateLocked ? 'Rates' : 'Closure'}
                          </button>

                          <button
                            type="button"
                            onClick={() => setDisputeTripTarget(trip)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium ${
                              trip.disputed
                                ? 'border-rose-300 bg-rose-50 text-rose-700'
                                : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Flag className="w-3 h-3" />
                            Dispute
                          </button>

                          {(canEditTrips || canApproveTrips) &&
                            (trip.driverId || trip.taxiDetails?.isExternalTaxi || (!isVendorScoped && trip.stops.length > 0)) && (
                              <button
                                type="button"
                                onClick={() =>
                                  void openTripMessaging(trip, {
                                    includeDriver: Boolean(
                                      trip.driverId || trip.taxiDetails?.isExternalTaxi
                                    ),
                                    includeEmployees: !isVendorScoped && trip.stops.length > 0,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-teal-200 bg-teal-50 text-xs font-medium text-teal-700 hover:bg-teal-100"
                              >
                                <MessageSquare className="w-3 h-3" />
                                Message
                              </button>
                            )}

                          {trip.driverId && (canEditTrips || canApproveTrips) && (
                            <>
                              <Link
                                to={`/driver?simulateDriverId=${trip.driverId}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-teal-200 bg-teal-50 text-xs font-medium text-teal-700 hover:bg-teal-100"
                              >
                                <Smartphone className="w-3 h-3" />
                                Simulate Driver
                              </Link>
                              <a
                                href={buildDriverWhatsAppTripUrl(
                                  trip,
                                  trip.driverPhone,
                                  siteMap.get(trip.siteId)?.name
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                              >
                                <MessageCircle className="w-3 h-3" />
                                WhatsApp
                              </a>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Phase 9 Modals & Drawers */}
      {dispatchTripTarget && userProfile && (
        <TripDispatchModal
          trip={dispatchTripTarget.trip}
          currentUser={userProfile}
          vendors={vendors}
          vehicles={vehicles}
          drivers={drivers}
          availability={availability}
          allTripsSameDate={trips.filter((t) => t.date === dispatchTripTarget.trip.date)}
          initialMode={dispatchTripTarget.mode}
          onClose={() => setDispatchTripTarget(null)}
          onSaved={async (msg) => {
            const updatedTripSnapshot = dispatchTripTarget.trip;
            showToast({ title: 'Dispatch Updated', description: msg, variant: 'success' });
            await loadWorkspace();
            setUpdatedDetailsBanner({
              trip: updatedTripSnapshot,
              label: `Dispatch updated on ${updatedTripSnapshot.routeCode ?? updatedTripSnapshot.routeId} — ready to notify driver & employees.`,
            });
          }}
        />
      )}

      {sheetTripTarget && userProfile && (
        <TripSheetModal
          trip={sheetTripTarget}
          currentUser={userProfile}
          clientName={clientMap.get(sheetTripTarget.clientId)?.name ?? sheetTripTarget.clientId}
          siteName={siteMap.get(sheetTripTarget.siteId)?.name ?? sheetTripTarget.siteId}
          shiftName={shiftMap.get(sheetTripTarget.shiftId)?.name ?? sheetTripTarget.shiftId}
          vendorName={
            sheetTripTarget.vendorId
              ? vendorMap.get(sheetTripTarget.vendorId)?.tradeName ??
                vendorMap.get(sheetTripTarget.vendorId)?.legalName ??
                sheetTripTarget.vendorId
              : 'Unassigned'
          }
          subVendorName={
            sheetTripTarget.subVendorId
              ? vendorMap.get(sheetTripTarget.subVendorId)?.tradeName ??
                vendorMap.get(sheetTripTarget.subVendorId)?.legalName ??
                sheetTripTarget.subVendorId
              : undefined
          }
          canEditTrips={canEditTrips || canApproveTrips}
          onClose={() => setSheetTripTarget(null)}
          onSaved={async (msg) => {
            showToast({ title: 'Trip Sheet Saved', description: msg, variant: 'success' });
            await loadWorkspace();
          }}
        />
      )}

      {closureTripTarget && userProfile && (
        <TripClosureModal
          trip={closureTripTarget}
          currentUser={userProfile}
          rateCards={rateCards}
          shift={shiftMap.get(closureTripTarget.shiftId) ?? null}
          guardRules={mergeGuardRules(configsMap.get(closureTripTarget.clientId))}
          requireApproval={
            configsMap.get(closureTripTarget.clientId)?.requireTripClosureApproval !== false
          }
          billDeadKmPerRateCard={Boolean(
            configsMap.get(closureTripTarget.clientId)?.billDeadKmPerRateCard
          )}
          billClientUsingTaxiVehicleType={Boolean(
            configsMap.get(closureTripTarget.clientId)?.billClientUsingTaxiVehicleType
          )}
          canEditTrips={canEditTrips}
          canApproveTrips={canApproveTrips}
          onClose={() => setClosureTripTarget(null)}
          onSaved={async (msg) => {
            showToast({ title: 'Trip Closure Updated', description: msg, variant: 'success' });
            await loadWorkspace();
          }}
        />
      )}

      {disputeTripTarget && userProfile && (
        <TripDisputeModal
          trip={disputeTripTarget}
          currentUser={userProfile}
          onClose={() => setDisputeTripTarget(null)}
          onSaved={async (msg) => {
            showToast({ title: 'Dispute Saved', description: msg, variant: 'success' });
            await loadWorkspace();
          }}
        />
      )}

      {liveTripTarget && (
        <TripLiveMapDrawer
          trip={liveTripTarget}
          siteLat={siteMap.get(liveTripTarget.siteId)?.lat}
          siteLng={siteMap.get(liveTripTarget.siteId)?.lng}
          siteName={siteMap.get(liveTripTarget.siteId)?.name ?? liveTripTarget.siteId}
          site={siteMap.get(liveTripTarget.siteId) ?? null}
          config={configsMap.get(liveTripTarget.clientId) ?? null}
          currentUser={userProfile}
          onClose={() => setLiveTripTarget(null)}
          onRefresh={loadWorkspace}
        />
      )}

      {playbackTripTarget && (
        <TripPlaybackModal
          trip={playbackTripTarget}
          site={siteMap.get(playbackTripTarget.siteId) ?? null}
          config={configsMap.get(playbackTripTarget.clientId) ?? null}
          actorUid={userProfile?.uid ?? userProfile?.email}
          onClose={() => setPlaybackTripTarget(null)}
          onSimulated={loadWorkspace}
        />
      )}

      {showCreateModal && userProfile && (
        <TripCreateModal
          currentUser={userProfile}
          defaultDate={dateFilter || todayIso}
          clients={clients}
          sites={sites}
          shifts={shifts}
          zones={zones}
          vehicleTypes={vehicleTypes}
          vendors={vendors}
          vehicles={vehicles}
          drivers={drivers}
          availability={availability}
          employees={employees}
          configsMap={configsMap}
          onClose={() => setShowCreateModal(false)}
          onSaved={async (msg) => {
            showToast({ title: 'Manual Trip Created', description: msg, variant: 'success' });
            await loadWorkspace();
          }}
        />
      )}

      {excelModalTab && userProfile && (
        <TripExcelImportModal
          currentUser={userProfile}
          trips={trips}
          clients={clients}
          sites={sites}
          shifts={shifts}
          zones={zones}
          vehicleTypes={vehicleTypes}
          vendors={vendors}
          employees={employees}
          rateCards={rateCards}
          configsMap={configsMap}
          initialTab={excelModalTab}
          canCreateTrips={canCreateTrips}
          onClose={() => setExcelModalTab(null)}
          onSaved={async (msg) => {
            showToast({ title: 'Excel Processed', description: msg, variant: 'success' });
            await loadWorkspace();
          }}
        />
      )}

      {taxiModalTrip && userProfile && (
        <DeployTaxiModal
          isOpen
          currentUser={userProfile}
          initialTrip={taxiModalTrip}
          eligibleTrips={trips.filter(
            (t) =>
              t.status !== 'Completed' &&
              t.status !== 'Cancelled' &&
              t.status !== 'No-show' &&
              t.status !== 'Taxi Deployed' &&
              !t.rateLocked
          )}
          vendors={vendors}
          vehicleTypes={vehicleTypes}
          sites={sites}
          configsMap={configsMap}
          onClose={() => setTaxiModalTrip(null)}
          onDeployed={async (res) => {
            const deployedTrip = taxiModalTrip;
            showToast({
              title: 'Replacement Taxi Deployed',
              description: `Taxi ${res.deployment.taxiRegNo} deployed; ₹${res.deduction.amount.toLocaleString()} deduction logged.`,
              variant: 'success',
            });
            await loadWorkspace();
            setUpdatedDetailsBanner({
              trip: {
                ...deployedTrip,
                vehicleRegNo: res.deployment.taxiRegNo,
                driverName: res.deployment.taxiDriverName,
                driverPhone: res.deployment.taxiDriverPhone,
                taxiDetails: {
                  isExternalTaxi: true,
                  supplierName: res.deployment.supplierName,
                  cabRegNo: res.deployment.taxiRegNo,
                  driverName: res.deployment.taxiDriverName,
                  driverPhone: res.deployment.taxiDriverPhone,
                  reason: res.deployment.reason,
                  notes: res.deployment.remarks,
                },
              },
              label: `Replacement Taxi ${res.deployment.taxiRegNo} deployed for ${deployedTrip.routeCode ?? deployedTrip.routeId}.`,
            });
          }}
        />
      )}

      {completeTaxiTarget && userProfile && (
        <CompleteTaxiTripModal
          trip={completeTaxiTarget}
          currentUser={userProfile}
          onClose={() => setCompleteTaxiTarget(null)}
          onCompleted={async () => {
            showToast({
              title: 'Taxi Trip Completed',
              description: 'Trip marked Completed (GPS Exempt). Open Closure to lock billing.',
              variant: 'success',
            });
            await loadWorkspace();
          }}
        />
      )}

      {/* Start Trip & Guard Boarding Confirmation Modal */}
      {startTripTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">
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
                  <div className="bg-teal-50 border border-teal-200 rounded-lg p-3.5 space-y-1 text-xs">
                    <div className="font-semibold text-teal-900 flex items-center gap-1.5">
                      <Shield className="w-4 h-4 text-teal-600" />
                      Guard Boarding Confirmation Required
                    </div>
                    <div className="text-teal-800">
                      Assigned:{' '}
                      {startTripTarget.guard?.guardName
                        ? `${startTripTarget.guard.guardName} (${startTripTarget.guard.guardPhone || '—'})`
                        : startTripTarget.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'
                        ? 'Guard on board – vendor to assign'
                        : 'Unassigned Guard'}
                    </div>
                    {startTripTarget.guard?.pickupPoint && (
                      <div className="text-teal-700">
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
                      className={`p-3 rounded-lg border text-left transition ${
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
                      className={`p-3 rounded-lg border text-left transition ${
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
                        Raises supervisor alert &amp; checks block rule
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
                    <div className="bg-amber-50 border border-amber-300 rounded-lg p-3.5 space-y-2.5">
                      <div className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-amber-600" />
                        Trip Start Blocked by Client Guard Rule
                      </div>
                      <p className="text-xs text-amber-800">
                        Only an authorized supervisor can log an override reason to start this
                        trip without a Guard.
                      </p>
                      {canOverride ? (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={overrideReason}
                            onChange={(e) => setOverrideReason(e.target.value)}
                            placeholder="Supervisor override reason (saved in audit log) *"
                            className="w-full px-3 py-2 border border-amber-300 rounded-lg text-sm bg-white"
                          />
                          <button
                            type="button"
                            disabled={busyTripId === startTripTarget.id}
                            onClick={() => void handleOverrideAndStartFromStartModal()}
                            className="w-full px-4 py-2 rounded-lg bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 disabled:opacity-50"
                          >
                            Log Supervisor Override &amp; Start Trip
                          </button>
                        </div>
                      ) : (
                        <p className="text-xs font-medium text-rose-700">
                          Your role does not have supervisor override permission.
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
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50"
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
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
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
              <textarea
                rows={3}
                value={standaloneOverrideReason}
                onChange={(e) => setStandaloneOverrideReason(e.target.value)}
                placeholder="Override reason (min 5 characters) *"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                required
              />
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
                  Approve Override &amp; Start
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Replace Guard Modal */}
      {replaceTripTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden">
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
                      ? 'border-slate-900 bg-slate-50 text-slate-900'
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
                      ? 'border-slate-900 bg-slate-50 text-slate-900'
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
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50"
                >
                  Save Guard Assignment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {msgModal && userProfile && (
        <SendQueueModal
          isOpen={Boolean(msgModal)}
          onClose={() => setMsgModal(null)}
          title={msgModal.title}
          subtitle={msgModal.subtitle}
          messages={msgModal.messages}
          currentUser={userProfile}
          tripsForCoverage={msgModal.trips}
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
