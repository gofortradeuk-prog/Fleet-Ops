import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  Clock,
  ExternalLink,
  FlaskConical,
  MapPin,
  Maximize2,
  MessageSquare,
  Minimize2,
  Moon,
  Phone,
  Plus,
  Radio,
  RefreshCw,
  Route,
  Search,
  Sun,
  WifiOff,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { AllocateRosterDrawer } from '../../components/controlDesk/AllocateRosterDrawer';
import { DualMapViewport, type DualMapCabMarker } from '../../components/maps/DualMapViewport';
import { SendQueueModal } from '../../components/messaging/SendQueueModal';
import { DeployTaxiModal } from '../../components/taxi/DeployTaxiModal';
import { TripPlaybackModal } from '../../components/trips/TripPlaybackModal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { getSoundPrefs, saveSoundPrefs } from '../../lib/soundAlerts';
import {
  applyNoRosterDirective,
  formatAlertTime,
  formatFreeDuration,
  simulateDutyCompleteEvent,
  subscribeScopedCabStatuses,
  subscribeScopedFreeCabEvents,
} from '../../services/controlDesk.service';
import { listScopedDrivers, listScopedVehicles } from '../../services/fleet.service';
import { listVehicleTypes } from '../../services/masters.service';
import { prepareMessagesForTrips } from '../../services/messaging.service';
import { simulateDriverDenialEvent } from '../../services/taxi.service';
import { listScopedRosterConfigs, listScopedTrips } from '../../services/trips.service';
import { listScopedOrganisations } from '../../services/users.service';
import { listScopedClientsSitesZones } from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type {
  CabOperationalStatus,
  CabStatusRecord,
  DriverRecord,
  FreeCabEventRecord,
  VehicleRecord,
} from '../../types/fleet';
import type { SiteRecord, VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type { MessageRecord } from '../../types/messaging';
import type { RosterConfigRecord, TripRecord } from '../../types/roster';
import type { TaxiReasonCode } from '../../types/taxi';

type StatusTileFilter =
  | 'ALL'
  | 'FREE'
  | 'ON_TRIP'
  | 'ALLOCATED'
  | 'OFF_DUTY'
  | 'SOS'
  | 'NO_SIGNAL'
  | 'IDLE_OVER_THRESHOLD'
  | 'TAXI_DEPLOYED';

function cabBadgeClass(status: CabOperationalStatus | string): string {
  switch (status) {
    case 'FREE':
      return 'bg-emerald-600 text-white';
    case 'ON_TRIP':
      return 'bg-teal-600 text-white';
    case 'ALLOCATED':
      return 'bg-amber-500 text-slate-950';
    case 'SOS':
      return 'bg-red-600 text-white animate-pulse';
    case 'NO_SIGNAL':
      return 'bg-rose-600 text-white';
    default:
      return 'bg-slate-600 text-white';
  }
}

export const ControlDeskPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const userKey = userProfile?.uid ?? userProfile?.email ?? null;
  const initialPrefs = getSoundPrefs(userKey);
  const [darkMode, setDarkMode] = useState(initialPrefs.darkMode);
  const [wallboard, setWallboard] = useState(initialPrefs.wallboardMode);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const p = getSoundPrefs(userKey);
    setDarkMode(p.darkMode);
    setWallboard(p.wallboardMode);
  }, [userKey]);

  const [cabStatuses, setCabStatuses] = useState<CabStatusRecord[]>([]);
  const [openEvents, setOpenEvents] = useState<FreeCabEventRecord[]>([]);
  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<VehicleTypeRecord[]>([]);
  const [configsMap, setConfigsMap] = useState<Map<string, RosterConfigRecord>>(new Map());
  const [thresholds, setThresholds] = useState({
    idleThresholdMin: 30,
    noSignalAlertMin: 5,
  });

  const [loading, setLoading] = useState(true);
  const [testMode, setTestMode] = useState(false);
  const [confirmSimAction, setConfirmSimAction] = useState<'DUTY_COMPLETE' | 'DENIAL' | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [simulatingDenial, setSimulatingDenial] = useState(false);
  const [replayTrip, setReplayTrip] = useState<TripRecord | null>(null);

  // Filters
  const [tileFilter, setTileFilter] = useState<StatusTileFilter>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [clientFilter, setClientFilter] = useState('ALL');
  const [vendorFilter, setVendorFilter] = useState('ALL');
  const [subVendorFilter, setSubVendorFilter] = useState('ALL');
  const [zoneFilter, setZoneFilter] = useState('ALL');
  const [vehicleTypeFilter, setVehicleTypeFilter] = useState('ALL');

  // Interactive panels & modals
  const [selectedCabId, setSelectedCabId] = useState<string | null>(null);
  const [allocateTarget, setAllocateTarget] = useState<{
    cabStatus?: CabStatusRecord | null;
    freeCabEvent?: FreeCabEventRecord | null;
  } | null>(null);

  const [deployTaxiContext, setDeployTaxiContext] = useState<{
    initialTrip?: TripRecord | null;
    initialReason?: TaxiReasonCode;
  } | null>(null);

  const [msgModal, setMsgModal] = useState<{
    title: string;
    subtitle?: string;
    messages: MessageRecord[];
    trips: TripRecord[];
    loading: boolean;
  } | null>(null);

  const isVendorScoped =
    userProfile?.orgType === 'vendor' || userProfile?.orgType === 'subvendor';

  const openCabMessaging = async (
    trip: TripRecord,
    opts: { includeDriver: boolean; includeEmployees: boolean; updated?: boolean }
  ) => {
    if (!userProfile) return;
    setMsgModal({
      title: opts.updated
        ? `Send Updated Details — ${trip.routeCode || trip.routeId}`
        : `Message Trip — ${trip.routeCode || trip.routeId}`,
      subtitle: `${trip.date} · Cab ${trip.vehicleRegNo || 'Assigned'}`,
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
        driverMessageType: opts.updated || trip.taxiDetails?.isExternalTaxi ? 'DRIVER_UPDATE' : 'DRIVER_ROSTER',
        employeeMessageType: opts.updated || trip.taxiDetails?.isExternalTaxi ? 'EMP_CAB_CHANGE' : 'EMP_BOOKING',
        trigger: trip.taxiDetails?.isExternalTaxi ? 'TAXI_DEPLOYED' : opts.updated ? 'REALLOCATION' : 'MANUAL',
        sitesById: new Map(sites.map((s) => [s.id, s])),
        configByClientId: configsMap,
      });
      setMsgModal({
        title: opts.updated
          ? `Send Updated Details — ${trip.routeCode || trip.routeId}`
          : `Message Trip — ${trip.routeCode || trip.routeId}`,
        subtitle: `${trip.date} · Cab ${trip.vehicleRegNo || 'Assigned'}`,
        messages: res.messages,
        trips: [trip],
        loading: false,
      });
    } catch (err) {
      setMsgModal(null);
      showToast({
        variant: 'error',
        title: 'Unable to prepare messages',
        description: extractFriendlyErrorMessage(err),
      });
    }
  };

  const canEdit = Boolean(
    userProfile?.role === 'SUPER_ADMIN' ||
      userProfile?.role === 'ADMIN' ||
      userProfile?.permissions?.controlDesk?.edit ||
      userProfile?.permissions?.trips?.edit
  );
  const canDeployTaxi = Boolean(
    userProfile?.role === 'SUPER_ADMIN' ||
      userProfile?.role === 'ADMIN' ||
      userProfile?.permissions?.taxi?.create
  );
  const isSuperAdmin = Boolean(
    userProfile?.orgType === 'platform' && userProfile?.role === 'SUPER_ADMIN'
  );

  const loadReferenceData = async () => {
    if (!userProfile) return;
    setLoading(true);
    try {
      const [tripRows, vehRows, drvRows, orgRes, vtRows] = await Promise.all([
        listScopedTrips(userProfile),
        listScopedVehicles(userProfile),
        listScopedDrivers(userProfile),
        listScopedOrganisations(userProfile),
        listVehicleTypes(),
      ]);
      const scopedMasters = await listScopedClientsSitesZones(userProfile, orgRes.vendors);
      const clientIds = Array.from(
        new Set([...tripRows.map((t) => t.clientId), ...scopedMasters.clients.map((c) => c.id)])
      );
      const cfgMap = await listScopedRosterConfigs(userProfile, clientIds);

      setTrips(tripRows);
      setVehicles(vehRows);
      setDrivers(drvRows);
      setClients(scopedMasters.clients);
      setVendors(orgRes.vendors);
      setSites(scopedMasters.sites);
      setZones(scopedMasters.zones);
      setVehicleTypes(vtRows);
      setConfigsMap(cfgMap);
      const firstCfg = Array.from(cfgMap.values())[0];
      if (firstCfg) {
        setThresholds({
          idleThresholdMin: firstCfg.idleThresholdMin ?? 30,
          noSignalAlertMin: firstCfg.noSignalAlertMin ?? 5,
        });
      }
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to load Control Desk data',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadReferenceData();
  }, [userProfile]);

  useEffect(() => {
    if (!userProfile) return;
    const unsub1 = subscribeScopedCabStatuses(userProfile, setCabStatuses);
    const unsub2 = subscribeScopedFreeCabEvents(userProfile, setOpenEvents, true);
    return () => {
      unsub1();
      unsub2();
    };
  }, [userProfile]);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const toggleDarkMode = () => {
    const next = !darkMode;
    setDarkMode(next);
    saveSoundPrefs({ darkMode: next }, userKey);
  };

  const toggleWallboard = () => {
    const next = !wallboard;
    setWallboard(next);
    saveSoundPrefs({ wallboardMode: next }, userKey);
  };

  // Merge live cabStatus records with any active vehicles that don't have a cabStatus doc yet
  const mergedCabs: CabStatusRecord[] = useMemo(() => {
    const byId = new Map<string, CabStatusRecord>();
    const drvMap = new Map(drivers.map((d) => [d.id, d]));
    const vtMap = new Map(vehicleTypes.map((vt) => [vt.id, vt]));

    for (const c of cabStatuses) {
      const noSignalMs = thresholds.noSignalAlertMin * 60000;
      let effectiveStatus = c.status;
      if (
        (c.status === 'ON_TRIP' || c.status === 'FREE' || c.status === 'ALLOCATED') &&
        c.lastUpdatedMs &&
        nowMs - c.lastUpdatedMs > noSignalMs &&
        !c.isSimulated
      ) {
        effectiveStatus = 'NO_SIGNAL';
      }
      byId.set(c.vehicleId, { ...c, status: effectiveStatus });
    }

    for (const v of vehicles) {
      if (v.isDeleted || byId.has(v.id)) continue;
      const d = v.currentDutyDriverId
        ? drvMap.get(v.currentDutyDriverId)
        : v.defaultDriverId
        ? drvMap.get(v.defaultDriverId)
        : undefined;
      const vt = vtMap.get(v.vehicleTypeId);
      byId.set(v.id, {
        id: v.id,
        vehicleId: v.id,
        regNo: v.regNo,
        vehicleTypeId: v.vehicleTypeId,
        vehicleTypeName: vt?.name ?? null,
        usableSeats: vt?.usableSeats ?? v.seatingCapacity,
        status: v.currentDutyDriverId ? 'FREE' : 'OFF_DUTY',
        driverId: d?.id ?? null,
        driverName: d?.name ?? null,
        driverPhone: d?.phone ?? null,
        tripId: null,
        tripCode: null,
        clientId: v.assignedClientIds?.[0] ?? null,
        clientIds: v.assignedClientIds ?? [],
        lat: v.lastPhoneLocation?.lat ?? null,
        lng: v.lastPhoneLocation?.lng ?? null,
        address: v.lastPhoneLocation ? 'Last phone GPS' : 'Awaiting duty check-in',
        freeSince: v.currentDutyCheckInAt ?? null,
        freeSinceMs: v.currentDutyCheckInAt
          ? new Date(v.currentDutyCheckInAt).getTime()
          : null,
        lastUpdated: v.lastPhoneLocation?.updatedAt ?? new Date().toISOString(),
        lastUpdatedMs: v.lastPhoneLocation?.updatedAt
          ? new Date(v.lastPhoneLocation.updatedAt).getTime()
          : nowMs,
        vendorId: v.parentVendorId ?? v.ownerVendorId,
        subVendorId: v.parentVendorId ? v.ownerVendorId : null,
        isActive: v.isActive,
        isDeleted: v.isDeleted,
        createdBy: v.createdBy,
        updatedBy: v.updatedBy,
      });
    }

    return Array.from(byId.values()).sort((a, b) => {
      const priority: Record<string, number> = {
        SOS: 0,
        FREE: 1,
        NO_SIGNAL: 2,
        ALLOCATED: 3,
        ON_TRIP: 4,
        OFF_DUTY: 5,
      };
      const pa = priority[a.status] ?? 9;
      const pb = priority[b.status] ?? 9;
      if (pa !== pb) return pa - pb;
      if (a.status === 'FREE' && b.status === 'FREE') {
        return (a.freeSinceMs ?? nowMs) - (b.freeSinceMs ?? nowMs);
      }
      return a.regNo.localeCompare(b.regNo);
    });
  }, [cabStatuses, vehicles, drivers, vehicleTypes, thresholds.noSignalAlertMin, nowMs]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const taxiDeployedTodayCount = useMemo(
    () =>
      trips.filter(
        (t) =>
          !t.isDeleted &&
          t.date === todayIso &&
          (t.status === 'Taxi Deployed' || Boolean(t.taxiDetails?.isExternalTaxi))
      ).length,
    [trips, todayIso]
  );

  const taxiVehicleIdsToday = useMemo(() => {
    const ids = new Set<string>();
    for (const t of trips) {
      if (
        !t.isDeleted &&
        t.date === todayIso &&
        (t.status === 'Taxi Deployed' || Boolean(t.taxiDetails?.isExternalTaxi))
      ) {
        if (t.originalVehicleId) ids.add(t.originalVehicleId);
        if (t.vehicleId) ids.add(t.vehicleId);
      }
    }
    return ids;
  }, [trips, todayIso]);

  const kpis = useMemo(() => {
    const idleThresholdMs = thresholds.idleThresholdMin * 60000;
    return {
      free: mergedCabs.filter((c) => c.status === 'FREE').length,
      onTrip: mergedCabs.filter((c) => c.status === 'ON_TRIP').length,
      allocated: mergedCabs.filter((c) => c.status === 'ALLOCATED').length,
      offDuty: mergedCabs.filter((c) => c.status === 'OFF_DUTY').length,
      sos: mergedCabs.filter((c) => c.status === 'SOS').length,
      noSignal: mergedCabs.filter((c) => c.status === 'NO_SIGNAL').length,
      idleOverThreshold: mergedCabs.filter(
        (c) =>
          c.status === 'FREE' &&
          c.freeSinceMs != null &&
          nowMs - c.freeSinceMs >= idleThresholdMs
      ).length,
    };
  }, [mergedCabs, thresholds.idleThresholdMin, nowMs]);

  const filteredCabs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const idleThresholdMs = thresholds.idleThresholdMin * 60000;

    return mergedCabs.filter((c) => {
      if (tileFilter === 'IDLE_OVER_THRESHOLD') {
        if (
          c.status !== 'FREE' ||
          c.freeSinceMs == null ||
          nowMs - c.freeSinceMs < idleThresholdMs
        ) {
          return false;
        }
      } else if (tileFilter === 'TAXI_DEPLOYED') {
        if (!taxiVehicleIdsToday.has(c.vehicleId)) return false;
      } else if (tileFilter !== 'ALL' && c.status !== tileFilter) {
        return false;
      }

      if (clientFilter !== 'ALL') {
        if (!c.clientIds?.includes(clientFilter) && c.clientId !== clientFilter) return false;
      }
      if (vendorFilter !== 'ALL' && c.vendorId !== vendorFilter) return false;
      if (subVendorFilter !== 'ALL' && c.subVendorId !== subVendorFilter) return false;
      if (zoneFilter !== 'ALL' && c.nearestZoneId !== zoneFilter) return false;
      if (vehicleTypeFilter !== 'ALL' && c.vehicleTypeId !== vehicleTypeFilter) return false;

      if (q) {
        const hay = `${c.regNo} ${c.driverName || ''} ${c.driverPhone || ''} ${
          c.address || ''
        } ${c.tripCode || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    mergedCabs,
    tileFilter,
    taxiVehicleIdsToday,
    clientFilter,
    vendorFilter,
    subVendorFilter,
    zoneFilter,
    vehicleTypeFilter,
    searchTerm,
    thresholds.idleThresholdMin,
    nowMs,
  ]);

  const freeCabsQueue = useMemo(
    () =>
      filteredCabs
        .filter((c) => c.status === 'FREE')
        .sort((a, b) => (a.freeSinceMs ?? nowMs) - (b.freeSinceMs ?? nowMs)),
    [filteredCabs, nowMs]
  );

  const mapMarkers: DualMapCabMarker[] = useMemo(() => {
    return filteredCabs
      .filter((c) => c.lat != null && c.lng != null)
      .map((c) => ({
        id: c.vehicleId,
        lat: c.lat as number,
        lng: c.lng as number,
        regNo: c.regNo,
        driverName: c.driverName ?? undefined,
        status: c.status,
      }));
  }, [filteredCabs]);

  const selectedCab = useMemo(
    () => mergedCabs.find((c) => c.vehicleId === selectedCabId) ?? null,
    [mergedCabs, selectedCabId]
  );

  const clientFocusPoints = useMemo(() => {
    if (clientFilter === 'ALL') return undefined;
    const pts = sites
      .filter(
        (s) =>
          !s.isDeleted &&
          s.clientId === clientFilter &&
          Number.isFinite(s.lat) &&
          Number.isFinite(s.lng)
      )
      .map((s) => ({ lat: Number(s.lat), lng: Number(s.lng) }));
    return pts.length > 0 ? pts : undefined;
  }, [clientFilter, sites]);

  const clientFocusKey =
    clientFilter === 'ALL'
      ? ''
      : `${clientFilter}:${clientFocusPoints?.length ?? 0}`;

  const unallocatedTodayTrips = useMemo(
    () =>
      trips.filter(
        (t) =>
          !t.isDeleted &&
          !['Completed', 'Cancelled', 'No-show'].includes(t.status) &&
          (!t.vehicleId || ['Planned', 'Vendor Assigned', 'Sub-vendor Assigned'].includes(t.status))
      ),
    [trips]
  );

  const eligibleTaxiTrips = useMemo(
    () =>
      trips.filter(
        (t) =>
          !t.isDeleted &&
          !['Completed', 'Cancelled', 'No-show', 'Taxi Deployed'].includes(t.status) &&
          !t.taxiDetails?.isExternalTaxi
      ),
    [trips]
  );

  const findTripForCab = (cab: CabStatusRecord): TripRecord | null => {
    if (cab.tripId) {
      const direct = trips.find((t) => t.id === cab.tripId);
      if (direct) return direct;
    }
    return (
      eligibleTaxiTrips.find(
        (t) => t.vehicleId === cab.vehicleId || (cab.driverId && t.driverId === cab.driverId)
      ) ??
      eligibleTaxiTrips[0] ??
      null
    );
  };

  const handleSimulateDenial = async () => {
    if (!userProfile) return;
    const candidate =
      eligibleTaxiTrips.find((t) => t.date === todayIso && Boolean(t.vehicleId)) ??
      eligibleTaxiTrips.find((t) => Boolean(t.vehicleId)) ??
      eligibleTaxiTrips[0];
    if (!candidate) {
      showToast({
        variant: 'warning',
        title: 'No eligible active trip found',
        description: 'Create or publish at least one non-completed trip first to simulate a denial.',
      });
      return;
    }
    setSimulatingDenial(true);
    try {
      await simulateDriverDenialEvent({
        currentUser: userProfile,
        trip: candidate,
        reason: 'Cab / Driver denied assigned pickup (Simulated Test)',
      });
      showToast({
        variant: 'warning',
        title: `Simulated Denial on ${candidate.routeCode || candidate.id}`,
        description: 'Supervisor alert popup triggered — click DEPLOY TAXI to replace cab.',
      });
      await loadReferenceData();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Denial simulation failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSimulatingDenial(false);
    }
  };

  const handleSimulateDutyComplete = async () => {
    if (!userProfile) return;
    setSimulating(true);
    try {
      const res = await simulateDutyCompleteEvent({
        supervisor: userProfile,
        vehicles,
        drivers,
        vehicleTypes,
        sites,
        zones,
      });
      showToast({
        variant: 'success',
        title: `Simulated Cab Free for ${res.regNo}`,
        description: 'Live popup + chime + allocation ranking triggered.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Simulation failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSimulating(false);
    }
  };

  const primaryVendors = vendors.filter((v) => v.level === 'vendor' && !v.isDeleted);
  const subVendors = vendors.filter(
    (v) =>
      v.level === 'subvendor' &&
      !v.isDeleted &&
      (vendorFilter === 'ALL' || v.parentVendorId === vendorFilter)
  );
  const vendorNameMap = new Map(vendors.map((v) => [v.id, v.legalName]));

  return (
    <div className={darkMode ? 'dark' : ''}>
      <div
        className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4 sm:p-5 space-y-4 ${
          wallboard ? 'text-base' : ''
        }`}
      >
        {/* Top Control Desk Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight flex items-center gap-2">
              <Radio className="h-5 w-5 text-emerald-600" />
              Supervisor Control Desk
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Real-time cab availability, instant Cab Free dispatch, dead-km scoring & external taxi fallback.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin && (
              <div className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1">
                <button
                  type="button"
                  role="switch"
                  aria-checked={testMode}
                  onClick={() => setTestMode((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold transition-colors ${
                    testMode
                      ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  Test mode {testMode ? 'ON' : 'OFF'}
                </button>
                {testMode && (
                  <>
                    <button
                      type="button"
                      disabled={simulating}
                      onClick={() => setConfirmSimAction('DUTY_COMPLETE')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-teal-300 dark:border-teal-700 bg-teal-50 dark:bg-teal-950/50 px-2.5 py-1 text-xs font-semibold text-teal-800 dark:text-teal-200 hover:bg-teal-100 disabled:opacity-50"
                    >
                      {simulating ? 'Simulating…' : 'Simulate Duty Complete'}
                    </button>
                    <button
                      type="button"
                      disabled={simulatingDenial}
                      onClick={() => setConfirmSimAction('DENIAL')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/50 px-2.5 py-1 text-xs font-semibold text-rose-800 dark:text-rose-200 hover:bg-rose-100 disabled:opacity-50"
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                      {simulatingDenial ? 'Simulating…' : 'Simulate Denial'}
                    </button>
                  </>
                )}
              </div>
            )}

            {canDeployTaxi && (
              <button
                type="button"
                onClick={() =>
                  setDeployTaxiContext({
                    initialTrip: unallocatedTodayTrips[0] ?? eligibleTaxiTrips[0] ?? null,
                    initialReason: 'CAB_DENIED',
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400 shadow-sm"
              >
                <Plus className="h-3.5 w-3.5" />
                DEPLOY TAXI
              </button>
            )}

            <button
              type="button"
              onClick={toggleWallboard}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              title="Toggle Wallboard Big Text mode"
            >
              {wallboard ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              {wallboard ? 'Normal' : 'Wallboard'}
            </button>

            <button
              type="button"
              onClick={toggleDarkMode}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              title="Toggle Dark Mode"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5 text-amber-400" /> : <Moon className="h-3.5 w-3.5" />}
              {darkMode ? 'Light' : 'Dark'}
            </button>

            <button
              type="button"
              onClick={() => void loadReferenceData()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Clickable KPI Status Tiles */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
          {(
            [
              {
                key: 'FREE' as StatusTileFilter,
                label: 'FREE',
                value: kpis.free,
                tone: 'border-emerald-300 dark:border-emerald-700 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300',
              },
              {
                key: 'ON_TRIP' as StatusTileFilter,
                label: 'ON TRIP',
                value: kpis.onTrip,
                tone: 'border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300',
              },
              {
                key: 'ALLOCATED' as StatusTileFilter,
                label: 'ALLOCATED',
                value: kpis.allocated,
                tone: 'border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300',
              },
              {
                key: 'OFF_DUTY' as StatusTileFilter,
                label: 'OFF DUTY',
                value: kpis.offDuty,
                tone: 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300',
              },
              {
                key: 'SOS' as StatusTileFilter,
                label: 'SOS',
                value: kpis.sos,
                tone:
                  kpis.sos > 0
                    ? 'border-red-500 bg-red-600 text-white animate-pulse'
                    : 'border-red-200 dark:border-red-900 bg-white dark:bg-slate-900 text-red-700 dark:text-red-400',
              },
              {
                key: 'NO_SIGNAL' as StatusTileFilter,
                label: 'NO SIGNAL',
                value: kpis.noSignal,
                tone: 'border-rose-200 dark:border-rose-900 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-400',
              },
              {
                key: 'IDLE_OVER_THRESHOLD' as StatusTileFilter,
                label: `IDLE > ${thresholds.idleThresholdMin}m`,
                value: kpis.idleOverThreshold,
                tone: 'border-orange-200 dark:border-orange-800 bg-orange-50/70 dark:bg-orange-950/30 text-orange-800 dark:text-orange-300',
              },
            ] as const
          ).map((tile) => {
            const active = tileFilter === tile.key;
            return (
              <button
                key={tile.key}
                type="button"
                onClick={() => setTileFilter((prev) => (prev === tile.key ? 'ALL' : tile.key))}
                className={`rounded-xl border p-3 text-left transition-all ${tile.tone} ${
                  active ? 'ring-2 ring-slate-900 dark:ring-white shadow-sm' : 'hover:opacity-90'
                }`}
              >
                <p className="text-[11px] font-semibold uppercase tracking-wide opacity-80">
                  {tile.label}
                </p>
                <p
                  className={`mt-1 font-display font-bold tabular-nums ${
                    wallboard ? 'text-3xl' : 'text-2xl'
                  }`}
                >
                  {tile.value}
                </p>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() =>
              setTileFilter((prev) => (prev === 'TAXI_DEPLOYED' ? 'ALL' : 'TAXI_DEPLOYED'))
            }
            className={`rounded-xl border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900 p-3 text-left transition-all hover:opacity-90 ${
              tileFilter === 'TAXI_DEPLOYED' ? 'ring-2 ring-slate-900 dark:ring-white shadow-sm' : ''
            }`}
          >
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Taxi Deployed Today
            </p>
            <p
              className={`mt-1 font-display font-bold tabular-nums text-amber-600 dark:text-amber-400 ${
                wallboard ? 'text-3xl' : 'text-2xl'
              }`}
            >
              {taxiDeployedTodayCount}
            </p>
          </button>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search reg no, driver, trip…"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs"
            />
          </div>

          <select
            value={clientFilter}
            onChange={(e) => setClientFilter(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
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
            onChange={(e) => {
              setVendorFilter(e.target.value);
              setSubVendorFilter('ALL');
            }}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Vendors</option>
            {primaryVendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.legalName}
              </option>
            ))}
          </select>

          <select
            value={subVendorFilter}
            onChange={(e) => setSubVendorFilter(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Sub-vendors</option>
            {subVendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.legalName}
              </option>
            ))}
          </select>

          <select
            value={zoneFilter}
            onChange={(e) => setZoneFilter(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Zones</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>

          <select
            value={vehicleTypeFilter}
            onChange={(e) => setVehicleTypeFilter(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Vehicle Types</option>
            {vehicleTypes.map((vt) => (
              <option key={vt.id} value={vt.id}>
                {vt.name}
              </option>
            ))}
          </select>
        </div>

        {/* Main 1-Screen Split: Map + Table on Left (8 cols), Persistent Free Cabs Panel on Right (4 cols) */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* Left / Main Operational View */}
          <div className="xl:col-span-8 space-y-4">
            <DualMapViewport
              cabMarkers={mapMarkers}
              selectedMarkerId={selectedCabId}
              onSelectMarker={(id) => setSelectedCabId(id)}
              focusPoints={clientFocusPoints}
              focusKey={clientFocusKey}
              heightClass="h-[340px]"
              defaultZoom={11}
            />

            {/* Live Cab Table */}
            <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-2.5">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Live Fleet Roster ({filteredCabs.length} cabs)
                  {tileFilter !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => setTileFilter('ALL')}
                      className="ml-2 text-teal-600 hover:underline font-medium"
                    >
                      Clear filter
                    </button>
                  )}
                </span>
                <span className="text-[11px] text-slate-400">
                  Green = Free · Blue = On Trip · Amber = Allocated · Red = SOS
                </span>
              </div>

              <div className="overflow-x-auto max-h-[380px]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 text-[11px] font-semibold uppercase text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="px-3 py-2.5">Cab</th>
                      <th className="px-3 py-2.5">Driver</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5">Location</th>
                      <th className="px-3 py-2.5">Free Since</th>
                      <th className="px-3 py-2.5">Trip</th>
                      <th className="px-3 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredCabs.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                          No cabs match the selected filter.
                        </td>
                      </tr>
                    ) : (
                      filteredCabs.map((cab) => {
                        const isIdleLong =
                          cab.status === 'FREE' &&
                          cab.freeSinceMs != null &&
                          nowMs - cab.freeSinceMs >= thresholds.idleThresholdMin * 60000;
                        const matchingEvent =
                          openEvents.find((e) => e.vehicleId === cab.vehicleId) ?? null;

                        return (
                          <tr
                            key={cab.vehicleId}
                            onClick={() => setSelectedCabId(cab.vehicleId)}
                            className={`cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                              selectedCabId === cab.vehicleId
                                ? 'bg-teal-50/50 dark:bg-teal-950/30'
                                : ''
                            }`}
                          >
                            <td className="px-3 py-2.5 font-semibold whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                {cab.status === 'FREE' && (
                                  <span className="h-2 w-2 rounded-full bg-emerald-500 animate-ping" />
                                )}
                                <span>{cab.regNo}</span>
                              </div>
                              <div className="text-[10px] font-normal text-slate-500">
                                {cab.vehicleTypeName || cab.vehicleTypeId} ·{' '}
                                {vendorNameMap.get(cab.vendorId) || cab.vendorId}
                              </div>
                            </td>

                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <div className="font-medium">{cab.driverName || '—'}</div>
                              {cab.driverPhone && (
                                <a
                                  href={`tel:${cab.driverPhone}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="text-[11px] text-teal-600 hover:underline inline-flex items-center gap-1"
                                >
                                  <Phone className="h-3 w-3" />
                                  {cab.driverPhone}
                                </a>
                              )}
                            </td>

                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold ${cabBadgeClass(
                                  cab.status
                                )}`}
                              >
                                {cab.status.replace('_', ' ')}
                              </span>
                            </td>

                            <td className="px-3 py-2.5 max-w-[200px]">
                              <div className="truncate text-slate-700 dark:text-slate-300">
                                {cab.address || '—'}
                              </div>
                              <div className="text-[10px] text-slate-400 tabular-nums">
                                Updated {formatAlertTime(cab.lastUpdated)}
                              </div>
                            </td>

                            <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                              {cab.status === 'FREE' && cab.freeSinceMs ? (
                                <span
                                  className={`font-bold ${
                                    isIdleLong
                                      ? 'text-red-600 dark:text-red-400'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                  }`}
                                >
                                  {formatFreeDuration(cab.freeSinceMs, nowMs)}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>

                            <td className="px-3 py-2.5 max-w-[160px] truncate text-[11px] text-slate-600 dark:text-slate-300">
                              {cab.tripCode || cab.lastTripSummary || '—'}
                            </td>

                            <td
                              className="px-3 py-2.5 text-right whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {canEdit && cab.status === 'FREE' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setAllocateTarget({
                                        cabStatus: cab,
                                        freeCabEvent: matchingEvent,
                                      })
                                    }
                                    className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                  >
                                    Allocate Roster
                                  </button>
                                )}
                                {canDeployTaxi && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDeployTaxiContext({
                                        initialTrip: findTripForCab(cab),
                                        initialReason: 'CAB_DENIED',
                                      })
                                    }
                                    className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/50 px-2 py-1 text-[11px] font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100"
                                  >
                                    DEPLOY TAXI
                                  </button>
                                )}
                                {cab.tripId && (
                                  <Link
                                    to={`/tracking`}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                                  >
                                    Track
                                  </Link>
                                )}
                                {(() => {
                                  const cabTrip = cab.tripId
                                    ? trips.find((t) => t.id === cab.tripId) ?? null
                                    : null;
                                  if (!cabTrip) return null;
                                  return (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void openCabMessaging(cabTrip, {
                                          includeDriver: true,
                                          includeEmployees: !isVendorScoped,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 rounded-lg border border-teal-300 dark:border-teal-700 bg-teal-50 dark:bg-teal-950/50 px-2 py-1 text-[11px] font-semibold text-teal-800 dark:text-teal-200 hover:bg-teal-100"
                                    >
                                      <MessageSquare className="h-3 w-3" />
                                      Msg
                                    </button>
                                  );
                                })()}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Right Rail: Persistent 'Free Cabs' Live Panel */}
          <div className="xl:col-span-4 space-y-4">
            <div className="rounded-xl border-2 border-emerald-400/70 dark:border-emerald-700 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
              <div className="flex items-center justify-between bg-emerald-600 px-4 py-3 text-white">
                <div className="flex items-center gap-2">
                  <Car className="h-4 w-4" />
                  <h2 className="font-display text-sm font-bold">
                    Free Cabs Waiting ({freeCabsQueue.length})
                  </h2>
                </div>
                <span className="text-[11px] font-medium opacity-90">Oldest first</span>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[420px] overflow-y-auto">
                {freeCabsQueue.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    All on-duty cabs are currently on trips or allocated.
                  </div>
                ) : (
                  freeCabsQueue.map((cab) => {
                    const ev = openEvents.find((e) => e.vehicleId === cab.vehicleId) ?? null;
                    const isOverIdle =
                      cab.freeSinceMs != null &&
                      nowMs - cab.freeSinceMs >= thresholds.idleThresholdMin * 60000;
                    return (
                      <div key={cab.vehicleId} className="p-3.5 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="font-display text-sm font-bold">{cab.regNo}</span>
                              <span className="text-[11px] text-slate-500">
                                ({cab.vehicleTypeName || 'Cab'})
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-300">
                              {cab.driverName} {cab.driverPhone ? `· ${cab.driverPhone}` : ''}
                            </p>
                          </div>
                          <span
                            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-bold tabular-nums ${
                              isOverIdle
                                ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            }`}
                          >
                            <Clock className="h-3 w-3" />
                            {formatFreeDuration(cab.freeSinceMs ?? cab.lastUpdatedMs, nowMs)}
                          </span>
                        </div>

                        <p className="text-[11px] text-slate-600 dark:text-slate-400 flex items-start gap-1">
                          <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-600 mt-0.5" />
                          <span>{cab.address || 'GPS captured'}</span>
                        </p>

                        {cab.lastTripSummary && (
                          <p className="text-[11px] text-slate-400 truncate">
                            Last: {cab.lastTripSummary}
                          </p>
                        )}

                        {canEdit && (
                          <div className="flex items-center justify-end gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                setAllocateTarget({ cabStatus: cab, freeCabEvent: ev })
                              }
                              className="w-full rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                            >
                              Allocate Roster / Directive
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Selected Cab Quick Inspector */}
            {selectedCab && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="font-display text-sm font-bold">
                      {selectedCab.regNo} · Cab Details
                    </h3>
                    <p className="text-xs text-slate-500">
                      {selectedCab.driverName || 'No active driver'} ·{' '}
                      {vendorNameMap.get(selectedCab.vendorId) || selectedCab.vendorId}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedCabId(null)}
                    className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800 p-2.5">
                    <span className="text-[10px] text-slate-500 block">Status</span>
                    <span className="font-bold">{selectedCab.status.replace('_', ' ')}</span>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800 p-2.5">
                    <span className="text-[10px] text-slate-500 block">Last Ping</span>
                    <span className="font-semibold tabular-nums">
                      {formatAlertTime(selectedCab.lastUpdated)}
                    </span>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800 p-2.5">
                    <span className="text-[10px] text-slate-500 block">Free Since</span>
                    <span className="font-semibold tabular-nums">
                      {selectedCab.status === 'FREE' && selectedCab.freeSinceMs
                        ? formatFreeDuration(selectedCab.freeSinceMs, nowMs)
                        : '—'}
                    </span>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800 p-2.5">
                    <span className="text-[10px] text-slate-500 block">Current / Last Trip</span>
                    <span className="font-semibold truncate block">
                      {selectedCab.tripCode || selectedCab.lastTripSummary || '—'}
                    </span>
                  </div>
                </div>

                {selectedCab.address && (
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 flex items-start gap-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-600 mt-0.5" />
                    <span>{selectedCab.address}</span>
                  </p>
                )}

                {(() => {
                  const replayCandidate =
                    (selectedCab.tripId
                      ? trips.find((t) => t.id === selectedCab.tripId)
                      : null) ??
                    (selectedCab.lastTripId
                      ? trips.find((t) => t.id === selectedCab.lastTripId)
                      : null) ??
                    trips.find(
                      (t) =>
                        !t.isDeleted &&
                        (t.vehicleId === selectedCab.vehicleId ||
                          (selectedCab.driverId && t.driverId === selectedCab.driverId))
                    ) ??
                    null;
                  if (!replayCandidate) return null;
                  return (
                    <button
                      type="button"
                      onClick={() => setReplayTrip(replayCandidate)}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-teal-300 dark:border-teal-700 bg-teal-50 dark:bg-teal-950/50 px-3 py-2 text-xs font-semibold text-teal-800 dark:text-teal-200 hover:bg-teal-100"
                    >
                      <Route className="h-3.5 w-3.5" />
                      Open Route Replay ({replayCandidate.routeCode || replayCandidate.routeId})
                    </button>
                  );
                })()}

                {selectedCab.supervisorDirective && selectedCab.supervisorDirective !== 'NONE' && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                    Active directive: <strong>{selectedCab.supervisorDirective}</strong>
                    {selectedCab.supervisorDirectiveNote
                      ? ` — ${selectedCab.supervisorDirectiveNote}`
                      : ''}
                  </div>
                )}

                {canEdit && selectedCab.status !== 'OFF_DUTY' && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        setAllocateTarget({
                          cabStatus: selectedCab,
                          freeCabEvent:
                            openEvents.find((e) => e.vehicleId === selectedCab.vehicleId) ?? null,
                        })
                      }
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      Allocate / Directive
                    </button>
                    {canDeployTaxi && (
                      <button
                        type="button"
                        onClick={() =>
                          setDeployTaxiContext({
                            initialTrip: findTripForCab(selectedCab),
                            initialReason: 'CAB_DENIED',
                          })
                        }
                        className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
                      >
                        DEPLOY TAXI
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (!userProfile) return;
                        void applyNoRosterDirective({
                          supervisor: userProfile,
                          vehicle: {
                            id: selectedCab.vehicleId,
                            regNo: selectedCab.regNo,
                            vehicleTypeId: selectedCab.vehicleTypeId,
                            seatingCapacity: selectedCab.usableSeats ?? 4,
                            ownerVendorId: selectedCab.subVendorId ?? selectedCab.vendorId,
                            parentVendorId: selectedCab.subVendorId ? selectedCab.vendorId : null,
                            assignedClientIds: selectedCab.clientIds ?? [],
                          },
                          cabStatus: selectedCab,
                          directive: 'RELEASE_OFF_DUTY',
                          note: 'Released by Supervisor',
                        }).then(() =>
                          showToast({
                            variant: 'info',
                            title: `Release instruction sent to ${selectedCab.regNo}`,
                          })
                        );
                      }}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Release Driver
                    </button>
                    {(() => {
                      const cabTrip = findTripForCab(selectedCab);
                      if (!cabTrip) return null;
                      return (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              void openCabMessaging(cabTrip, {
                                includeDriver: true,
                                includeEmployees: false,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/50 px-3 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100"
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                            Message Driver
                          </button>
                          {!isVendorScoped && cabTrip.stops.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                void openCabMessaging(cabTrip, {
                                  includeDriver: false,
                                  includeEmployees: true,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 dark:border-teal-800 dark:bg-teal-950/50 px-3 py-1.5 text-xs font-semibold text-teal-800 dark:text-teal-200 hover:bg-teal-100"
                            >
                              <MessageSquare className="h-3.5 w-3.5" />
                              Message Employees
                            </button>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>
            )}

            {/* Open Unallocated Shortfall Trips Summary */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  Trips Needing Cab ({unallocatedTodayTrips.length})
                </h3>
                <Link
                  to="/trips"
                  className="text-[11px] font-medium text-teal-600 hover:underline inline-flex items-center gap-1"
                >
                  Trips
                  <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
              {unallocatedTodayTrips.length === 0 ? (
                <p className="text-xs text-slate-500 inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  No unallocated trips pending.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {unallocatedTodayTrips.slice(0, 6).map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between rounded-lg bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{t.routeCode || t.id}</p>
                        <p className="text-[10px] text-slate-500">
                          {t.date} · {t.shiftTime || 'Shift'} · {t.stops?.length ?? 0} pax
                        </p>
                      </div>
                      {canDeployTaxi && (
                        <button
                          type="button"
                          onClick={() =>
                            setDeployTaxiContext({
                              initialTrip: t,
                              initialReason: 'CAB_DENIED',
                            })
                          }
                          className="shrink-0 rounded bg-amber-100 dark:bg-amber-950/60 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:text-amber-300 hover:bg-amber-200"
                        >
                          DEPLOY TAXI
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Allocate Next Roster Side Drawer */}
      {userProfile && (
        <AllocateRosterDrawer
          isOpen={Boolean(allocateTarget)}
          currentUser={userProfile}
          cabStatus={allocateTarget?.cabStatus ?? null}
          freeCabEvent={allocateTarget?.freeCabEvent ?? null}
          onClose={() => setAllocateTarget(null)}
          onAllocated={() => {
            setAllocateTarget(null);
            void loadReferenceData();
          }}
          onDirectiveSent={() => {
            setAllocateTarget(null);
            void loadReferenceData();
          }}
        />
      )}

      {/* Phase 9D Full Replacement Taxi Deployment Modal */}
      {userProfile && deployTaxiContext && (
        <DeployTaxiModal
          isOpen={Boolean(deployTaxiContext)}
          currentUser={userProfile}
          initialTrip={deployTaxiContext.initialTrip}
          initialReason={deployTaxiContext.initialReason}
          eligibleTrips={eligibleTaxiTrips}
          vendors={vendors}
          vehicleTypes={vehicleTypes}
          sites={sites}
          configsMap={configsMap}
          onClose={() => setDeployTaxiContext(null)}
          onDeployed={async (res) => {
            showToast({
              variant: 'success',
              title: `Taxi ${res.deployment.taxiRegNo} deployed`,
              description: `Deduction ₹${res.deduction.amount} (${res.deduction.status}) recorded.`,
            });
            const deployedTrip = trips.find((t) => t.id === res.deployment.primaryTripId);
            setDeployTaxiContext(null);
            await loadReferenceData();
            if (deployedTrip) {
              void openCabMessaging(
                {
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
                {
                  includeDriver: true,
                  includeEmployees: !isVendorScoped,
                  updated: true,
                }
              );
            }
          }}
        />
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

      {replayTrip && (
        <TripPlaybackModal
          trip={replayTrip}
          site={sites.find((s) => s.id === replayTrip.siteId) ?? null}
          config={configsMap.get(replayTrip.clientId) ?? null}
          actorUid={isSuperAdmin && testMode ? userProfile?.uid ?? userProfile?.email : undefined}
          onClose={() => setReplayTrip(null)}
          onSimulated={loadReferenceData}
        />
      )}

      <ConfirmDialog
        open={confirmSimAction !== null}
        title={
          confirmSimAction === 'DENIAL'
            ? 'Run Simulated Driver Denial?'
            : 'Run Simulated Duty Complete?'
        }
        description={
          confirmSimAction === 'DENIAL'
            ? 'This creates a simulated urgent denial alert on a live trip for testing Supervisor popups and taxi deployment. Continue?'
            : 'This creates a simulated Cab Free event and triggers the live popup, chime, and dispatch ranking. Continue?'
        }
        confirmLabel={confirmSimAction === 'DENIAL' ? 'Simulate Denial' : 'Simulate Duty Complete'}
        variant="primary"
        busy={simulating || simulatingDenial}
        onCancel={() => setConfirmSimAction(null)}
        onConfirm={() => {
          const action = confirmSimAction;
          setConfirmSimAction(null);
          if (action === 'DUTY_COMPLETE') {
            void handleSimulateDutyComplete();
          } else if (action === 'DENIAL') {
            void handleSimulateDenial();
          }
        }}
      />
    </div>
  );
};
