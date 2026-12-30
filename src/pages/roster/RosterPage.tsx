import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpCircle,
  CalendarPlus,
  Car,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  GitMerge,
  GripVertical,
  Lock,
  Map as MapIcon,
  MessageCircle,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Scissors,
  Search,
  Send,
  Settings2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Table2,
  Trash2,
  Unlock,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import { SendQueueModal } from '../../components/messaging/SendQueueModal';
import { CreateFromMasterModal } from '../../components/roster/CreateFromMasterModal';
import { DailyRosterExportModal } from '../../components/roster/DailyRosterExportModal';
import { DailyBillingSheetPanel } from '../../components/roster/DailyBillingSheetPanel';
import {
  DeleteRosterModal,
  type DeleteRosterModalMode,
} from '../../components/roster/DeleteRosterModal';
import { RosterAllocationPanel } from '../../components/roster/RosterAllocationPanel';
import { RosterClubbingModal } from '../../components/roster/RosterClubbingModal';
import { RosterCreateModal } from '../../components/roster/RosterCreateModal';
import { RosterMapView } from '../../components/roster/RosterMapView';
import { TimeBandsPanel } from '../../components/roster/TimeBandsPanel';
import { checkZoneMissingRate } from '../../services/masterRosterGenerator.service';
import {
  buildTimeBandsForRoster,
  computeFleetGapByBand,
  generateRoutesByTimeBands,
  resolveTimeBandWidthMin,
  toPersistedTimeBands,
} from '../../lib/timeBands';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import { writeAuditLog } from '../../lib/auditFields';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { computeGoogleRouteMatrixLookup } from '../../lib/googleDistanceMatrix';
import {
  DETOUR_BILLING_ORIGIN,
  calculateDetourDistanceKm,
  calculateRouteBillingDistance,
} from '../../lib/detourDistance';
import {
  buildRosterRecreatePrefill,
  type RosterRecreatePrefill,
} from '../../lib/rosterDelete';
import { computeTripGuardAmounts } from '../../lib/rateResolver';
import {
  allocateCabsToRoutes,
  buildDefaultRouteGuardInfo,
  buildDefaultRosterConfig,
  computeFleetGapSummary,
  generateRoutesForRoster,
  getEligibleFleetForDate,
  getEligibleGuardsForDate,
  mergeGuardRules,
  preserveRouteMeta,
  resequenceRouteCodes,
  sequenceAndMetricsForEmployees,
  shiftWithRouteTime,
} from '../../lib/rosterEngine';
import {
  downloadSingleRosterExcel,
  exportRosterToExcel,
  exportRosterToPdf,
  filterRoutesForScope,
  isRouteAssigned,
  snapshotFromRosterRecord,
  type RosterExportUserScope,
} from '../../lib/rosterExport';
import {
  listScopedEmployees,
  listScopedShiftsForEmployees,
} from '../../services/employees.service';
import {
  listScopedAvailability,
  listScopedDrivers,
  listScopedVehicles,
} from '../../services/fleet.service';
import { listScopedGuards } from '../../services/guards.service';
import {
  listClients,
  listSites,
  listVehicleTypes,
  listZones,
} from '../../services/masters.service';
import { listScopedRateCards } from '../../services/rateCards.service';
import {
  controlledEditPublishedRoster,
  createRostersBatch,
  getRosterConfig,
  listScopedRosters,
  listTripsForDate,
  parseDailyRosterExcel,
  publishRoster,
  updateRosterDoc,
  updateRouteAllocationAndSyncTrip,
} from '../../services/roster.service';
import {
  listScopedClientsSitesZones,
  listScopedVendors,
} from '../../services/vendors.service';
import {
  prepareMessagesForTrips,
  sendMessage,
} from '../../services/messaging.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type { EmployeeRecord } from '../../types/employee';
import type {
  DriverRecord,
  FleetAvailabilityRecord,
  VehicleRecord,
} from '../../types/fleet';
import type { GuardRecord, RosterGuardSummary, RouteGuardInfo } from '../../types/guard';
import type {
  ShiftRecord,
  SiteRecord,
  VehicleTypeRecord,
  ZoneRecord,
} from '../../types/masters';
import type { MessageRecord } from '../../types/messaging';
import type { RateCardRecord } from '../../types/rateCard';
import type {
  DistanceMatrixLookup,
  RosterClubHistoryEntry,
  RosterConfigRecord,
  RosterExclusionReason,
  RosterRecord,
  RosterRoute,
  RosterStatus,
  TripRecord,
} from '../../types/roster';

const MAPS_KEY_PRESENT = Boolean(
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim()
);

const RoutesLibBridge: React.FC<{
  onRoutesLib: (lib: google.maps.RoutesLibrary | null) => void;
}> = ({ onRoutesLib }) => {
  const routesLib = useMapsLibrary('routes');
  useEffect(() => {
    onRoutesLib(routesLib);
  }, [routesLib, onRoutesLib]);
  return null;
};

export const RosterPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const canCreate = usePermission('roster', 'create');
  const canEdit = usePermission('roster', 'edit');
  const canDelete = usePermission('roster', 'delete');
  const canApprove = usePermission('roster', 'approve');
  const canExport = usePermission('roster', 'export');

  const isVendorPortal =
    userProfile?.orgType === 'vendor' || userProfile?.orgType === 'subvendor';

  const [routesLib, setRoutesLib] = useState<google.maps.RoutesLibrary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Master & Fleet State
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<VehicleTypeRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [guards, setGuards] = useState<GuardRecord[]>([]);
  const [rateCards, setRateCards] = useState<RateCardRecord[]>([]);
  const [availability, setAvailability] = useState<FleetAvailabilityRecord[]>([]);

  // Rosters & Config State
  const [rosters, setRosters] = useState<RosterRecord[]>([]);
  const [selectedRosterId, setSelectedRosterId] = useState('');
  const [activeConfig, setActiveConfig] = useState<RosterConfigRecord>(() => ({
    ...buildDefaultRosterConfig('default'),
    isActive: true,
    isDeleted: false,
    createdBy: 'system',
    updatedBy: 'system',
    createdAt: null,
    updatedAt: null,
  }));
  const [sameDateTrips, setSameDateTrips] = useState<TripRecord[]>([]);

  // Filters & Workspace Views
  const [filterClientId, setFilterClientId] = useState('');
  const [filterDate, setFilterDate] = useState('');
  const [workspaceTab, setWorkspaceTab] = useState<'routes' | 'employees' | 'allocation' | 'billing'>(
    'routes'
  );
  const [routesViewMode, setRoutesViewMode] = useState<'list' | 'map'>('list');

  // Modals & Controlled Edit & Guard Actions
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createFromMasterOpen, setCreateFromMasterOpen] = useState(false);
  const [dailyExportOpen, setDailyExportOpen] = useState(false);
  const [showDeleteList, setShowDeleteList] = useState(false);
  const [selectedDeleteRosterIds, setSelectedDeleteRosterIds] = useState<string[]>([]);
  const [deleteModalState, setDeleteModalState] = useState<{
    mode: DeleteRosterModalMode;
    initialRosters: RosterRecord[];
  } | null>(null);
  const [recreatePrefill, setRecreatePrefill] = useState<RosterRecreatePrefill | null>(null);
  const [exportOnlyAssigned, setExportOnlyAssigned] = useState(false);
  const [clubbingModalOpen, setClubbingModalOpen] = useState(false);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [controlledEditModalOpen, setControlledEditModalOpen] = useState(false);
  const [controlledEditReason, setControlledEditReason] = useState('');
  const [activeControlledReason, setActiveControlledReason] = useState<string | null>(null);
  const [selectedRouteIds, setSelectedRouteIds] = useState<string[]>([]);
  const [selectedBandId, setSelectedBandId] = useState('');
  const [replaceGuardModal, setReplaceGuardModal] = useState<{
    routeId: string;
    routeCode: string;
    currentGuardId: string | null;
    currentGuardName: string | null;
  } | null>(null);
  const [replaceGuardNewId, setReplaceGuardNewId] = useState('');
  const [replaceGuardReason, setReplaceGuardReason] = useState('');
  const [extraRouteModalOpen, setExtraRouteModalOpen] = useState(false);
  const [extraRouteVtId, setExtraRouteVtId] = useState('');
  const [extraRouteBandId, setExtraRouteBandId] = useState('');
  const [extraRouteEmpIds, setExtraRouteEmpIds] = useState<string[]>([]);
  const [extraRouteSearch, setExtraRouteSearch] = useState('');
  const [extraRouteScope, setExtraRouteScope] = useState<'UNROUTED' | 'ROUTED' | 'ALL'>('ALL');
  const [splitRouteModal, setSplitRouteModal] = useState<RosterRoute | null>(null);
  const [splitMoveEmpIds, setSplitMoveEmpIds] = useState<string[]>([]);
  const [splitNewVtId, setSplitNewVtId] = useState('');

  // Drag-and-drop & Manual Employee Add
  const [dragState, setDragState] = useState<{
    employeeDocId: string;
    sourceRouteId: string;
  } | null>(null);
  const [dragOverStopKey, setDragOverStopKey] = useState<string | null>(null);
  const [empSearch, setEmpSearch] = useState('');
  const [manualEmpAddId, setManualEmpAddId] = useState('');

  // Messaging Centre Integration
  const [publishMsgReady, setPublishMsgReady] = useState<{
    rosterId: string;
    driverCount: number;
    employeeCount: number;
  } | null>(null);
  const [msgQueueModal, setMsgQueueModal] = useState<{
    title: string;
    subtitle?: string;
    messages: MessageRecord[];
    trips: TripRecord[];
    loading: boolean;
  } | null>(null);

  const loadWorkspace = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    try {
      const vndList = await listScopedVendors(userProfile).catch(() => [] as VendorRecord[]);
      const vendorClientIds = Array.from(
        new Set(vndList.flatMap((v) => v.clientIds ?? []))
      );

      let cliList: ClientRecord[] = [];
      let siteList: SiteRecord[] = [];
      let zoneList: ZoneRecord[] = [];

      if (userProfile.orgType === 'vendor' || userProfile.orgType === 'subvendor') {
        const scoped = await listScopedClientsSitesZones(userProfile, vndList);
        cliList = scoped.clients;
        siteList = scoped.sites;
        zoneList = scoped.zones;
      } else {
        [cliList, siteList, zoneList] = await Promise.all([
          listClients(userProfile),
          listSites(userProfile),
          listZones(userProfile),
        ]);
      }

      const [shList, vtList, empList, vehList, drvList, grdList, rcList, availList, rosList] =
        await Promise.all([
          listScopedShiftsForEmployees(userProfile, vendorClientIds),
          listVehicleTypes(),
          listScopedEmployees(userProfile, vendorClientIds),
          listScopedVehicles(userProfile),
          listScopedDrivers(userProfile),
          userProfile.orgType === 'client'
            ? Promise.resolve([] as GuardRecord[])
            : listScopedGuards(userProfile).catch(() => [] as GuardRecord[]),
          listScopedRateCards(userProfile).catch(() => [] as RateCardRecord[]),
          listScopedAvailability(userProfile),
          listScopedRosters(userProfile),
        ]);

      setVendors(vndList.filter((v) => !v.isDeleted));
      setClients(cliList.filter((c) => !c.isDeleted && c.status === 'active'));
      setSites(siteList.filter((s) => !s.isDeleted && s.status === 'active'));
      setZones(zoneList.filter((z) => !z.isDeleted && z.status === 'active'));
      setShifts(shList.filter((s) => !s.isDeleted && s.status === 'active'));
      setVehicleTypes(vtList.filter((vt) => !vt.isDeleted && vt.status === 'active'));
      setEmployees(empList.filter((e) => !e.isDeleted));
      setVehicles(vehList.filter((v) => !v.isDeleted));
      setDrivers(drvList.filter((d) => !d.isDeleted));
      setGuards(grdList.filter((g) => !g.isDeleted));
      setRateCards(rcList.filter((rc) => !rc.isDeleted));
      setAvailability(availList.filter((a) => !a.isDeleted));
      setRosters(rosList);

      setSelectedRosterId((prev) => {
        if (prev && rosList.some((r) => r.id === prev)) return prev;
        return rosList[0]?.id ?? '';
      });
    } catch (err) {
      console.error(err);
      showToast({
        title: 'Failed to load roster workspace',
        description: err instanceof Error ? err.message : 'Please refresh.',
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [userProfile, showToast]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const filteredRosters = useMemo(() => {
    return rosters.filter((r) => {
      if (filterClientId && r.clientId !== filterClientId) return false;
      if (filterDate && r.date !== filterDate) return false;
      return true;
    });
  }, [rosters, filterClientId, filterDate]);

  const activeRoster = useMemo(
    () =>
      filteredRosters.find((r) => r.id === selectedRosterId) ??
      filteredRosters[0] ??
      null,
    [filteredRosters, selectedRosterId]
  );

  // Reset controlled-edit session, route selection, & band filter when switching rosters
  useEffect(() => {
    setActiveControlledReason(null);
    setControlledEditReason('');
    setSelectedRouteIds([]);
    setSelectedBandId('');
  }, [activeRoster?.id]);

  // Load client RosterConfig & same-date Trips whenever activeRoster changes
  useEffect(() => {
    if (!activeRoster || !userProfile) return;
    let active = true;

    async function loadContext() {
      try {
        const [cfg, trips] = await Promise.all([
          getRosterConfig(activeRoster!.clientId),
          listTripsForDate(userProfile!, activeRoster!.date).catch(() => [] as TripRecord[]),
        ]);
        if (!active) return;
        setActiveConfig(cfg);
        setSameDateTrips(trips);
      } catch (err) {
        console.error(err);
      }
    }
    loadContext();
    return () => {
      active = false;
    };
  }, [activeRoster?.id, activeRoster?.clientId, activeRoster?.date, userProfile]);

  const activeSite = useMemo(
    () => sites.find((s) => s.id === activeRoster?.siteId) ?? null,
    [sites, activeRoster?.siteId]
  );

  const activeShift = useMemo<ShiftRecord | null>(() => {
    if (!activeRoster) return null;
    const found = shifts.find((s) => s.id === activeRoster.shiftId);
    if (found) return found;
    if (activeRoster.shiftId === 'MULTI' || activeRoster.shiftMode === 'MULTI') {
      const times = (activeRoster.uploadedRosterRows ?? [])
        .map((r) => r.shiftTime || '')
        .filter(Boolean)
        .sort();
      const firstTime = times[0] || (activeRoster.direction === 'PICKUP' ? '09:00' : '18:00');
      const hasNight = (activeRoster.uploadedRosterRows ?? []).some((r) => {
        if (!r.shiftTime) return false;
        const h = Number(r.shiftTime.split(':')[0]);
        return Number.isFinite(h) && (h >= 20 || h < 6);
      });
      return {
        id: 'MULTI',
        clientId: activeRoster.clientId,
        name:
          activeRoster.direction === 'PICKUP'
            ? 'Multi-time LOGIN'
            : 'Multi-time LOGOUT',
        loginTime: activeRoster.direction === 'PICKUP' ? firstTime : '',
        logoutTime: activeRoster.direction === 'DROP' ? firstTime : '',
        tripType: activeRoster.direction,
        nightFlag: hasNight,
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        bufferMinutes: 0,
        status: 'active',
        isActive: true,
        isDeleted: false,
        createdBy: 'system',
        updatedBy: 'system',
        createdAt: null,
        updatedAt: null,
      };
    }
    return null;
  }, [shifts, activeRoster]);

  const uploadedRowByEmpDocId = useMemo(() => {
    const map = new Map<string, NonNullable<RosterRecord['uploadedRosterRows']>[number]>();
    for (const row of activeRoster?.uploadedRosterRows ?? []) {
      map.set(row.employeeDocId, row);
    }
    return map;
  }, [activeRoster]);

  const zoneMissingRateMap = useMemo(() => {
    const map = new Map<string, string | null>();
    if (!activeRoster || isVendorPortal) return map;
    for (const z of zones) {
      if (z.clientId !== activeRoster.clientId) continue;
      map.set(
        z.id,
        checkZoneMissingRate({
          zoneId: z.id,
          clientId: activeRoster.clientId,
          date: activeRoster.date,
          rateCards,
        }).warning
      );
    }
    return map;
  }, [activeRoster, isVendorPortal, zones, rateCards]);

  const activeClient = useMemo(
    () => clients.find((c) => c.id === activeRoster?.clientId) ?? null,
    [clients, activeRoster?.clientId]
  );

  const clientEmployees = useMemo(
    () =>
      activeRoster
        ? employees.filter(
            (e) => e.clientId === activeRoster.clientId && e.status === 'Active'
          )
        : [],
    [employees, activeRoster]
  );

  const employeesByDocId = useMemo(
    () => new Map(employees.map((e) => [e.id, e])),
    [employees]
  );

  const zonesById = useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones]);

  const vendorNamesById = useMemo(() => {
    const rec: Record<string, string> = {};
    vendors.forEach((v) => {
      rec[v.id] = v.tradeName || v.legalName;
    });
    return rec;
  }, [vendors]);

  // Resolve roster's included & excluded employees
  const { rosterAllEmployees, excludedMap, eligibleRoutingEmployees } = useMemo(() => {
    if (!activeRoster) {
      return {
        rosterAllEmployees: [] as EmployeeRecord[],
        excludedMap: new Map<string, RosterExclusionReason>(),
        eligibleRoutingEmployees: [] as EmployeeRecord[],
      };
    }

    const removedSet = new Set(activeRoster.removedEmployeeIds ?? []);
    const manualSet = new Set(activeRoster.manualEmployeeIds ?? []);
    const uploadedSet = new Set(
      (activeRoster.uploadedRosterRows ?? []).map((u) => u.employeeDocId)
    );

    const list: EmployeeRecord[] = [];
    const seen = new Set<string>();

    if (activeRoster.employeeSource === 'EXCEL') {
      for (const emp of clientEmployees) {
        if (
          (uploadedSet.has(emp.id) || manualSet.has(emp.id)) &&
          !removedSet.has(emp.id)
        ) {
          list.push(emp);
          seen.add(emp.id);
        }
      }
    } else {
      // MASTER or MIXED
      for (const emp of clientEmployees) {
        const matchesMaster =
          emp.defaultShiftId === activeRoster.shiftId &&
          emp.siteId === activeRoster.siteId;
        if (
          (matchesMaster || manualSet.has(emp.id) || uploadedSet.has(emp.id)) &&
          !removedSet.has(emp.id)
        ) {
          list.push(emp);
          seen.add(emp.id);
        }
      }
    }

    // Ensure any manually added employee even from another site/shift of same client shows up
    for (const mId of manualSet) {
      if (!seen.has(mId) && !removedSet.has(mId)) {
        const emp = employeesByDocId.get(mId);
        if (emp && emp.status === 'Active') {
          list.push(emp);
          seen.add(mId);
        }
      }
    }

    const exMap = new Map<string, RosterExclusionReason>();
    (activeRoster.excludedEmployees ?? []).forEach((ex) => {
      exMap.set(ex.employeeDocId, ex.reason);
    });

    const routingEmps = list.filter((e) => !exMap.has(e.id));

    return {
      rosterAllEmployees: list,
      excludedMap: exMap,
      eligibleRoutingEmployees: routingEmps,
    };
  }, [activeRoster, clientEmployees, employeesByDocId]);

  const isMultiTimeRoster = Boolean(
    activeRoster && (activeRoster.shiftMode === 'MULTI' || activeRoster.shiftId === 'MULTI')
  );
  const timeBandWidthMin = resolveTimeBandWidthMin(activeConfig);
  const timeBands = useMemo(() => {
    if (!activeRoster || !isMultiTimeRoster) return [];
    return buildTimeBandsForRoster({
      employees: eligibleRoutingEmployees,
      uploadedRows: activeRoster.uploadedRosterRows,
      direction: activeRoster.direction,
      bandWidthMin: timeBandWidthMin,
      shifts,
      config: activeConfig,
      existingBands: activeRoster.bands ?? [],
      clientId: activeRoster.clientId,
    });
  }, [activeRoster, isMultiTimeRoster, eligibleRoutingEmployees, timeBandWidthMin, shifts, activeConfig]);

  const bandGaps = useMemo(
    () => (activeRoster ? computeFleetGapByBand(timeBands, activeRoster.routes) : []),
    [timeBands, activeRoster]
  );

  const visibleRoutes = useMemo(() => {
    if (!activeRoster) return [];
    if (!selectedBandId) return activeRoster.routes;
    return activeRoster.routes.filter((r) => r.bandId === selectedBandId);
  }, [activeRoster, selectedBandId]);

  const rosterExportScope = useMemo<RosterExportUserScope>(
    () => ({
      uid: userProfile?.uid ?? '',
      name: userProfile?.name || userProfile?.email || userProfile?.uid || 'User',
      orgType: userProfile?.orgType ?? 'platform',
      orgId: userProfile?.orgId ?? '',
      maskEmployeePhones: isVendorPortal,
    }),
    [userProfile, isVendorPortal]
  );

  const activeRosterExportStats = useMemo(() => {
    if (!activeRoster) return { total: 0, assigned: 0, unassigned: 0 };
    const scoped = filterRoutesForScope(activeRoster.routes ?? [], rosterExportScope);
    const assigned = scoped.filter((r) => isRouteAssigned(r)).length;
    return {
      total: scoped.length,
      assigned,
      unassigned: scoped.length - assigned,
    };
  }, [activeRoster, rosterExportScope]);

  const handleDownloadSingleCabDriverExcel = async () => {
    if (!activeRoster || !userProfile) return;
    if (activeRosterExportStats.assigned === 0) return;
    setBusyAction('export_r5');
    try {
      const shiftLabel =
        activeRoster.shiftMode === 'MULTI' || activeRoster.shiftId === 'MULTI'
          ? ''
          : activeRoster.direction === 'PICKUP'
          ? activeShift?.loginTime
          : activeShift?.logoutTime;
      const snapshot = snapshotFromRosterRecord({
        roster: activeRoster,
        clientName: activeClient?.name ?? activeRoster.clientId,
        siteName: activeSite?.name ?? activeRoster.siteId,
        shiftLabel,
        vendorNamesById,
      });
      const { filename, stats } = await downloadSingleRosterExcel({
        snapshot,
        scope: rosterExportScope,
        onlyAssignedRoutes: exportOnlyAssigned,
      });
      await writeAuditLog({
        userId: userProfile.uid ?? '',
        action: 'ROSTER_EXCEL_EXPORT',
        entity: 'rosters',
        entityId: activeRoster.id,
        after: {
          filename,
          direction: activeRoster.direction,
          date: activeRoster.date,
          routeCount: stats.routeCount,
          assignedRouteCount: stats.assignedRouteCount,
          unassignedRouteCount: stats.unassignedRouteCount,
          employeeCount: stats.employeeCount,
          onlyAssignedRoutes: exportOnlyAssigned,
          maskedEmployeePhones: rosterExportScope.maskEmployeePhones,
          orgType: userProfile.orgType,
        },
      });
      showToast({
        title: `Downloaded ${filename}`,
        description: `${stats.routeCount} route(s), ${stats.employeeCount} employee row(s).`,
        variant: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Export failed',
        description: err instanceof Error ? err.message : 'Unable to generate Excel file.',
        variant: 'error',
      });
    } finally {
      setBusyAction(null);
    }
  };

  // Busy vehicle/driver/guard IDs from OTHER rosters/trips at same date + shift + direction
  const { busyVehicleIds, busyDriverIds, busyGuardIds } = useMemo(() => {
    const busyVeh = new Set<string>();
    const busyDrv = new Set<string>();
    const busyGrd = new Set<string>();
    if (!activeRoster) {
      return { busyVehicleIds: busyVeh, busyDriverIds: busyDrv, busyGuardIds: busyGrd };
    }

    for (const trip of sameDateTrips) {
      if (trip.isDeleted) continue;
      if (trip.status === 'Cancelled' || trip.status === 'Completed') continue;
      if (trip.rosterId === activeRoster.id) continue;
      if (trip.shiftId === activeRoster.shiftId && trip.direction === activeRoster.direction) {
        if (trip.vehicleId) busyVeh.add(trip.vehicleId);
        if (trip.driverId) busyDrv.add(trip.driverId);
        if (trip.guardId) busyGrd.add(trip.guardId);
      }
    }
    return { busyVehicleIds: busyVeh, busyDriverIds: busyDrv, busyGuardIds: busyGrd };
  }, [sameDateTrips, activeRoster]);

  const { eligibleVehicles, eligibleDrivers } = useMemo(() => {
    if (!activeRoster) {
      return { eligibleVehicles: [] as VehicleRecord[], eligibleDrivers: [] as DriverRecord[] };
    }
    return getEligibleFleetForDate({
      clientId: activeRoster.clientId,
      date: activeRoster.date,
      vehicles,
      drivers,
      vendors,
      availability,
      busyVehicleIds,
      busyDriverIds,
    });
  }, [activeRoster, vehicles, drivers, vendors, availability, busyVehicleIds, busyDriverIds]);

  const eligibleGuards = useMemo(() => {
    if (!activeRoster) return [] as GuardRecord[];
    return getEligibleGuardsForDate({
      clientId: activeRoster.clientId,
      date: activeRoster.date,
      guards,
      availability,
      vendors,
      busyGuardIds,
    });
  }, [activeRoster, guards, availability, vendors, busyGuardIds]);

  const guardRules = useMemo(() => mergeGuardRules(activeConfig), [activeConfig]);

  const guardSummary = useMemo<RosterGuardSummary>(() => {
    if (!activeRoster) {
      return {
        guardRoutesCount: 0,
        guardsRequiredCount: 0,
        guardsAssignedCount: 0,
        guardsAvailableCount: 0,
        shortfallCount: 0,
        estClientCharge: 0,
        estVendorCharge: 0,
        estSubVendorCharge: 0,
      };
    }

    const guardRoutes = activeRoster.routes.filter((r) =>
      Boolean(r.guard?.required || r.escortNeeded)
    );
    const guardRoutesCount = guardRoutes.length;
    const guardsRequiredCount = guardRoutesCount;

    let guardsAssignedCount = 0;
    let vendorToAssignCount = 0;
    const usedNamedIds = new Set<string>();

    for (const r of guardRoutes) {
      if (r.guard?.assignmentMode === 'NAMED_GUARD' && r.guard.guardId) {
        guardsAssignedCount++;
        usedNamedIds.add(r.guard.guardId);
      } else if (r.guard?.assignmentMode === 'VENDOR_TO_ASSIGN') {
        guardsAssignedCount++;
        vendorToAssignCount++;
      }
    }

    const guardsAvailableCount = eligibleGuards.length;
    const remainingPool = Math.max(0, guardsAvailableCount - usedNamedIds.size);
    const unassignedNeedingGuard = Math.max(0, guardsRequiredCount - guardsAssignedCount);
    const shortfallCount = Math.max(
      0,
      unassignedNeedingGuard - remainingPool,
      guardsRequiredCount - vendorToAssignCount - guardsAvailableCount
    );

    let estClientCharge = 0;
    let estVendorCharge = 0;
    let estSubVendorCharge = 0;

    if (rateCards.length > 0 && activeShift) {
      for (const r of guardRoutes) {
        const amounts = computeTripGuardAmounts({
          tripDate: activeRoster.date,
          clientId: activeRoster.clientId,
          siteId: activeRoster.siteId,
          zoneId: r.primaryZoneId,
          vehicleTypeId: r.vehicleTypeId,
          tripType: activeRoster.direction,
          shift: activeShift,
          nightShift: r.nightShift,
          vendorId: r.vendorId,
          subVendorId: r.subVendorId,
          guard: r.guard,
          escortNeeded: r.escortNeeded,
          rateCards,
          guardRules,
          assumeBoardedForEstimate: true,
        });
        estClientCharge += amounts.clientGuardAmount;
        estVendorCharge += amounts.vendorGuardAmount;
        estSubVendorCharge += amounts.subVendorGuardAmount;
      }
    }

    return {
      guardRoutesCount,
      guardsRequiredCount,
      guardsAssignedCount,
      guardsAvailableCount,
      shortfallCount,
      estClientCharge: Math.round(estClientCharge),
      estVendorCharge: Math.round(estVendorCharge),
      estSubVendorCharge: Math.round(estSubVendorCharge),
    };
  }, [activeRoster, eligibleGuards.length, rateCards, activeShift, guardRules]);

  const fleetGap = useMemo(
    () =>
      computeFleetGapSummary({
        routes: activeRoster?.routes ?? [],
        vehicleTypes,
        eligibleVehicles,
      }),
    [activeRoster?.routes, vehicleTypes, eligibleVehicles]
  );

  // Whether planner can edit routes right now (Draft/Generated/Allocated OR unlocked controlled edit)
  const isPublishedLocked =
    activeRoster?.status === 'Published' || activeRoster?.status === 'Completed';
  const canMutateRoutes =
    !isVendorPortal &&
    canEdit &&
    Boolean(activeRoster) &&
    (!isPublishedLocked || Boolean(activeControlledReason));

  const patchLocalRoster = (rosterId: string, patch: Partial<RosterRecord>) => {
    setRosters((prev) =>
      prev.map((r) => (r.id === rosterId ? { ...r, ...patch } : r))
    );
  };

  const commitRoutesChange = async (
    nextRoutes: RosterRoute[],
    nextStatus?: RosterStatus,
    extraPatch?: Partial<Pick<RosterRecord, 'clubHistory' | 'manualEmployeeIds' | 'removedEmployeeIds'>>
  ) => {
    if (!userProfile?.uid || !activeRoster) return;

    if (isPublishedLocked) {
      if (!activeControlledReason || !activeShift) {
        setControlledEditModalOpen(true);
        return;
      }
      await controlledEditPublishedRoster({
        actorUid: userProfile.uid,
        roster: activeRoster,
        shift: activeShift,
        vehicleTypes,
        updatedRoutes: nextRoutes,
        reason: activeControlledReason,
      });
      patchLocalRoster(activeRoster.id, {
        routes: nextRoutes,
        controlledEditCount: (activeRoster.controlledEditCount ?? 0) + 1,
        lastControlledEditReason: activeControlledReason,
      });
      showToast({
        title: 'Controlled edit saved & trips synced',
        description: `Reason logged: ${activeControlledReason}`,
        variant: 'success',
      });
      return;
    }

    const resolvedStatus = nextStatus ?? activeRoster.status;
    await updateRosterDoc(userProfile.uid, activeRoster.id, {
      routes: nextRoutes,
      status: resolvedStatus,
      ...(extraPatch ?? {}),
    });
    patchLocalRoster(activeRoster.id, {
      routes: nextRoutes,
      status: resolvedStatus,
      ...(extraPatch ?? {}),
    });
  };

  // 8A Handlers
  const handleCreateRosters = async (payload: Parameters<
    React.ComponentProps<typeof RosterCreateModal>['onCreate']
  >[0]) => {
    if (!userProfile?.uid) return;
    const created = await createRostersBatch(userProfile.uid, {
      clientId: payload.clientId,
      siteId: payload.siteId,
      shiftId: payload.shiftId,
      startDate: payload.startDate,
      endDate: payload.endDate,
      direction: payload.direction,
      title: payload.title,
      recurrenceRule: payload.recurrenceRule,
      employeeSource: payload.employeeSource,
      uploadedRosterRows: payload.uploadedRows,
    });
    setRosters((prev) => [...created, ...prev]);
    if (created[0]) {
      setSelectedRosterId(created[0].id);
    }
    showToast({
      title: `Created ${created.length} roster(s)`,
      description:
        created.length > 1
          ? `Date range ${payload.startDate} to ${payload.endDate}`
          : `${payload.startDate} · ${payload.direction}`,
      variant: 'success',
    });
  };

  const handleToggleExclusion = async (
    emp: EmployeeRecord,
    reason: RosterExclusionReason | 'ACTIVE'
  ) => {
    if (!userProfile?.uid || !activeRoster || isPublishedLocked) return;
    const nextExclusions = (activeRoster.excludedEmployees ?? []).filter(
      (ex) => ex.employeeDocId !== emp.id
    );
    if (reason !== 'ACTIVE') {
      nextExclusions.push({
        employeeDocId: emp.id,
        employeeId: emp.employeeId,
        reason,
      });
    }
    await updateRosterDoc(userProfile.uid, activeRoster.id, {
      excludedEmployees: nextExclusions,
    });
    patchLocalRoster(activeRoster.id, { excludedEmployees: nextExclusions });
  };

  const handleAddManualEmployee = async () => {
    if (!userProfile?.uid || !activeRoster || !manualEmpAddId || isPublishedLocked) return;
    const nextManual = Array.from(
      new Set([...(activeRoster.manualEmployeeIds ?? []), manualEmpAddId])
    );
    const nextRemoved = (activeRoster.removedEmployeeIds ?? []).filter(
      (id) => id !== manualEmpAddId
    );
    await updateRosterDoc(userProfile.uid, activeRoster.id, {
      manualEmployeeIds: nextManual,
      removedEmployeeIds: nextRemoved,
    });
    patchLocalRoster(activeRoster.id, {
      manualEmployeeIds: nextManual,
      removedEmployeeIds: nextRemoved,
    });
    setManualEmpAddId('');
    showToast({ title: 'Employee added to roster', variant: 'success' });
  };

  const handleRemoveRosterEmployee = async (empDocId: string) => {
    if (!userProfile?.uid || !activeRoster || isPublishedLocked) return;
    const nextRemoved = Array.from(
      new Set([...(activeRoster.removedEmployeeIds ?? []), empDocId])
    );
    const nextManual = (activeRoster.manualEmployeeIds ?? []).filter((id) => id !== empDocId);
    await updateRosterDoc(userProfile.uid, activeRoster.id, {
      removedEmployeeIds: nextRemoved,
      manualEmployeeIds: nextManual,
    });
    patchLocalRoster(activeRoster.id, {
      removedEmployeeIds: nextRemoved,
      manualEmployeeIds: nextManual,
    });
  };

  const handleAppendDailyExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !userProfile?.uid || !activeRoster || isPublishedLocked) return;
    setBusyAction('excel');
    try {
      const clientShifts = shifts.filter((s) => s.clientId === activeRoster.clientId);
      const parsed = await parseDailyRosterExcel(
        file,
        clientEmployees,
        clientShifts,
        activeRoster.direction
      );
      await updateRosterDoc(userProfile.uid, activeRoster.id, {
        employeeSource: 'EXCEL',
        uploadedRosterRows: parsed.matchedRows,
      });
      patchLocalRoster(activeRoster.id, {
        employeeSource: 'EXCEL',
        uploadedRosterRows: parsed.matchedRows,
      });
      showToast({
        title: `Loaded ${parsed.matchedRows.length} employee(s) from Excel`,
        description:
          parsed.unknownEmployeeIds.length > 0
            ? `${parsed.unknownEmployeeIds.length} unknown ID(s) skipped.`
            : undefined,
        variant: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Excel import failed',
        description: err instanceof Error ? err.message : 'Check file format.',
        variant: 'error',
      });
    } finally {
      setBusyAction(null);
      e.target.value = '';
    }
  };

  // 8B Auto Route Generation (SINGLE shift OR per-band for MULTI rosters)
  const handleGenerateRoutes = async (onlyBandId?: string) => {
    if (!activeRoster || !activeSite || !activeShift || !userProfile?.uid) return;
    if (eligibleRoutingEmployees.length === 0) {
      showToast({
        title: 'No eligible employees',
        description: 'All employees are excluded on Leave/WFH or missing from this roster.',
        variant: 'warning',
      });
      return;
    }

    setBusyAction('generate');
    try {
      let matrix: DistanceMatrixLookup | undefined;
      if (activeConfig.useGoogleDistanceMatrix && routesLib) {
        try {
          const points = [
            { lat: activeSite.lat, lng: activeSite.lng },
            { lat: DETOUR_BILLING_ORIGIN.lat, lng: DETOUR_BILLING_ORIGIN.lng },
            ...eligibleRoutingEmployees
              .filter((e) => typeof e.lat === 'number' && typeof e.lng === 'number')
              .map((e) => ({ lat: e.lat as number, lng: e.lng as number })),
          ];
          matrix = await computeGoogleRouteMatrixLookup(routesLib, points);
        } catch {
          showToast({
            title: 'Google Distance Matrix unavailable',
            description: 'Automatically fell back to Haversine distance routing.',
            variant: 'warning',
          });
        }
      }

      if (isMultiTimeRoster && timeBands.length > 0) {
        const generated = generateRoutesByTimeBands({
          bands: timeBands,
          existingRoutes: activeRoster.routes,
          clientId: activeRoster.clientId,
          site: activeSite,
          direction: activeRoster.direction,
          vehicleTypes,
          zones,
          config: activeConfig,
          matrix,
          uploadedRows: activeRoster.uploadedRosterRows,
          onlyBandId,
        });
        const persistedBands = toPersistedTimeBands(timeBands);
        await updateRosterDoc(userProfile.uid, activeRoster.id, {
          routes: generated,
          bands: persistedBands,
          status: 'Routes Generated',
        });
        setRosters((prev) =>
          prev.map((r) =>
            r.id === activeRoster.id
              ? { ...r, routes: generated, bands: persistedBands, status: 'Routes Generated' }
              : r
          )
        );
        setWorkspaceTab('routes');
        showToast({
          title: onlyBandId
            ? `Regenerated routes for band (${timeBands.find((b) => b.bandId === onlyBandId)?.referenceTime ?? onlyBandId})`
            : `Generated ${generated.length} route(s) across ${timeBands.length} time band(s)`,
          description: `Covered ${eligibleRoutingEmployees.length} active employee(s).`,
          variant: 'success',
        });
      } else {
        const generated = generateRoutesForRoster({
          employees: eligibleRoutingEmployees,
          existingRoutes: activeRoster.routes,
          site: activeSite,
          shift: activeShift,
          direction: activeRoster.direction,
          vehicleTypes,
          zones,
          config: activeConfig,
          matrix,
          uploadedRows: activeRoster.uploadedRosterRows,
        });

        await commitRoutesChange(generated, 'Routes Generated');
        setWorkspaceTab('routes');
        showToast({
          title: `Generated ${generated.length} optimized route(s)`,
          description: `Covered ${eligibleRoutingEmployees.length} active employee(s).`,
          variant: 'success',
        });
      }
    } catch (err) {
      showToast({
        title: 'Route generation failed',
        description: err instanceof Error ? err.message : 'Please try again.',
        variant: 'error',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleLockBand = async (bandId: string) => {
    if (!activeRoster || !userProfile?.uid) return;
    const targetBand = timeBands.find((b) => b.bandId === bandId);
    if (!targetBand) return;
    const nextLocked = !targetBand.locked;
    const nextBands = toPersistedTimeBands(
      timeBands.map((b) => (b.bandId === bandId ? { ...b, locked: nextLocked } : b))
    );
    const nextRoutes = activeRoster.routes.map((r) =>
      r.bandId === bandId ? { ...r, locked: nextLocked } : r
    );
    await updateRosterDoc(userProfile.uid, activeRoster.id, {
      bands: nextBands,
      routes: nextRoutes,
    });
    setRosters((prev) =>
      prev.map((r) =>
        r.id === activeRoster.id ? { ...r, bands: nextBands, routes: nextRoutes } : r
      )
    );
    showToast({
      title: nextLocked
        ? `Locked band ${targetBand.referenceTime}`
        : `Unlocked band ${targetBand.referenceTime}`,
      variant: 'success',
    });
  };

  const handleToggleRouteLock = async (routeId: string) => {
    if (!activeRoster || !canMutateRoutes) return;
    const next = activeRoster.routes.map((r) =>
      r.id === routeId ? { ...r, locked: !r.locked } : r
    );
    await commitRoutesChange(next);
  };

  const handleChangeRouteVehicleType = async (routeId: string, vtId: string) => {
    if (!activeRoster || !activeSite || !activeShift || !canMutateRoutes) return;
    const vt = vehicleTypes.find((v) => v.id === vtId);
    if (!vt) return;
    const next = activeRoster.routes.map((r) => {
      if (r.id !== routeId) return r;
      const emps = r.stops
        .map((s) => employeesByDocId.get(s.employeeDocId))
        .filter((e): e is EmployeeRecord => Boolean(e));
      const rebuilt = sequenceAndMetricsForEmployees({
        routeId: r.id,
        routeCode: r.code,
        employees: emps,
        site: activeSite,
        shift: shiftWithRouteTime(r, activeShift, activeRoster.direction),
        direction: activeRoster.direction,
        vehicleType: vt,
        zonesById,
        config: activeConfig,
        locked: r.locked,
        existingAllocation: r,
        existingGuard: r.guard,
        uploadedRows: activeRoster.uploadedRosterRows,
        isClubbed: r.isClubbed,
        clubGroupId: r.clubGroupId,
        originalZoneIds: r.originalZoneIds,
      });
      return preserveRouteMeta(r, rebuilt);
    });
    await commitRoutesChange(next);
  };

  const recomputeRouteWithGuard = (route: RosterRoute, nextGuard: RouteGuardInfo): RosterRoute => {
    const empCount = route.stops.length;
    const guardSeats = nextGuard.required && guardRules.guardOccupiesSeat ? 1 : 0;
    const nextSeatsUsed = empCount + guardSeats;
    const baseWarnings = route.safetyWarnings.filter((w) => !w.startsWith('Capacity exceeded:'));
    if (nextSeatsUsed > route.usableSeats) {
      baseWarnings.push(
        `Capacity exceeded: ${empCount} employee(s)${
          guardSeats ? ' + 1 Guard seat' : ''
        } = ${nextSeatsUsed} seats > ${route.vehicleTypeName} (${route.usableSeats} seats).`
      );
    }
    return {
      ...route,
      guard: nextGuard,
      escortNeeded: Boolean(nextGuard.required),
      seatsUsed: nextSeatsUsed,
      safetyWarnings: baseWarnings,
    };
  };

  const buildManualGuardState = (
    route: RosterRoute,
    required: boolean
  ): RouteGuardInfo => {
    const base = buildDefaultRouteGuardInfo({
      required,
      autoReason: required ? 'Manual' : null,
      advisoryReason: route.guard?.advisoryReason ?? null,
      existingGuard: required
        ? {
            ...(route.guard ?? ({} as RouteGuardInfo)),
            autoRequiredReason: 'Manual',
            source: 'MANUAL_TICK',
            chargeable: true,
          }
        : null,
      stops: route.stops,
      site: activeSite!,
      shift: activeShift!,
      direction: activeRoster!.direction,
      guardRules,
    });
    if (required) {
      const hasNamed =
        route.guard?.required &&
        route.guard?.assignmentMode === 'NAMED_GUARD' &&
        Boolean(route.guard?.guardId);
      const hasVendorAssign =
        route.guard?.required && route.guard?.assignmentMode === 'VENDOR_TO_ASSIGN';
      return {
        ...base,
        required: true,
        chargeable: true,
        autoRequiredReason: 'Manual',
        source: 'MANUAL_TICK',
        assignmentMode: hasNamed
          ? 'NAMED_GUARD'
          : hasVendorAssign
          ? 'VENDOR_TO_ASSIGN'
          : 'TICKED',
        tickedBy: userProfile?.uid ?? route.guard?.tickedBy ?? null,
        tickedAt: new Date().toISOString(),
        advisoryReason: route.guard?.advisoryReason ?? null,
      };
    }
    return {
      ...base,
      required: false,
      chargeable: false,
      autoRequiredReason: null,
      source: null,
      assignmentMode: 'NONE',
      tickedBy: null,
      tickedAt: null,
      guardId: null,
      guardName: null,
      guardPhone: null,
      suppliedBy: null,
      supplierId: null,
      status: 'Not Required',
      boarded: false,
      boardedAt: null,
      notBoardedReason: null,
      advisoryReason: route.guard?.advisoryReason ?? null,
    };
  };

  const persistRouteGuardUpdate = async (
    nextRoutes: RosterRoute[],
    targetRoute?: RosterRoute,
    toastTitle?: string,
    warningDetail?: string
  ) => {
    if (!activeRoster || !userProfile?.uid) return;
    try {
      if (isVendorPortal) {
        if (!targetRoute) return;
        await updateRouteAllocationAndSyncTrip({
          actorUid: userProfile.uid,
          roster: activeRoster,
          updatedRoutes: nextRoutes,
          targetRoute,
        });
        patchLocalRoster(activeRoster.id, { routes: nextRoutes });
      } else {
        await commitRoutesChange(nextRoutes);
      }
      if (warningDetail) {
        showToast({
          title: toastTitle || 'Guard updated',
          description: warningDetail,
          variant: 'warning',
        });
      } else if (toastTitle) {
        showToast({ title: toastTitle, variant: 'success' });
      }
    } catch (err) {
      showToast({
        title: 'Could not update guard',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    }
  };

  const handleToggleRouteGuardRequired = async (route: RosterRoute, required: boolean) => {
    if (!activeSite || !activeShift || !activeRoster) return;
    if (!isVendorPortal && isPublishedLocked && !activeControlledReason) {
      setControlledEditModalOpen(true);
      return;
    }
    const nextGuard = buildManualGuardState(route, required);
    const updatedRoute = recomputeRouteWithGuard(route, nextGuard);
    const nextRoutes = activeRoster.routes.map((r) => (r.id === route.id ? updatedRoute : r));
    const overCapWarning =
      required && updatedRoute.seatsUsed > updatedRoute.usableSeats
        ? `Over capacity (${updatedRoute.seatsUsed}/${updatedRoute.usableSeats} seats). Move an employee or upsize the cab.`
        : undefined;
    await persistRouteGuardUpdate(
      nextRoutes,
      updatedRoute,
      required ? `Guard enabled for ${route.code}` : `Guard removed from ${route.code}`,
      overCapWarning
    );
  };

  const handleAssignNamedGuard = async (route: RosterRoute, guardId: string) => {
    if (!activeSite || !activeShift || !activeRoster) return;
    const baseGuard =
      route.guard ??
      buildDefaultRouteGuardInfo({
        required: true,
        autoReason: 'Manual',
        stops: route.stops,
        site: activeSite,
        shift: activeShift,
        direction: activeRoster.direction,
        guardRules,
      });

    if (!guardId) {
      const cleared: RouteGuardInfo = {
        ...baseGuard,
        required: true,
        assignmentMode: 'NONE',
        guardId: null,
        guardName: null,
        guardPhone: null,
        suppliedBy: null,
        supplierId: null,
        status: 'Required',
      };
      const updated = recomputeRouteWithGuard(route, cleared);
      await persistRouteGuardUpdate(
        activeRoster.routes.map((r) => (r.id === route.id ? updated : r)),
        updated
      );
      return;
    }

    const g = guards.find((item) => item.id === guardId);
    if (!g) return;
    const nextGuard: RouteGuardInfo = {
      ...baseGuard,
      required: true,
      assignmentMode: 'NAMED_GUARD',
      guardId: g.id,
      guardName: g.name,
      guardPhone: g.phone,
      suppliedBy: g.suppliedBy,
      supplierId: g.supplierId,
      status: 'Assigned',
    };
    const updated = recomputeRouteWithGuard(route, nextGuard);
    await persistRouteGuardUpdate(
      activeRoster.routes.map((r) => (r.id === route.id ? updated : r)),
      updated,
      `Assigned guard ${g.name} to ${route.code}`
    );
  };

  const handleToggleVendorAssignGuard = async (route: RosterRoute, vendorToAssign: boolean) => {
    if (!activeSite || !activeShift || !activeRoster) return;
    const baseGuard =
      route.guard ??
      buildDefaultRouteGuardInfo({
        required: true,
        autoReason: 'Manual',
        stops: route.stops,
        site: activeSite,
        shift: activeShift,
        direction: activeRoster.direction,
        guardRules,
      });

    const nextGuard: RouteGuardInfo = {
      ...baseGuard,
      required: true,
      assignmentMode: vendorToAssign ? 'VENDOR_TO_ASSIGN' : 'NONE',
      guardId: null,
      guardName: vendorToAssign ? 'Guard on board (Vendor to assign)' : null,
      guardPhone: null,
      suppliedBy: vendorToAssign ? 'Vendor' : null,
      supplierId: vendorToAssign ? route.subVendorId || route.vendorId || null : null,
      status: vendorToAssign ? 'Assigned' : 'Required',
    };
    const updated = recomputeRouteWithGuard(route, nextGuard);
    await persistRouteGuardUpdate(
      activeRoster.routes.map((r) => (r.id === route.id ? updated : r)),
      updated
    );
  };

  const handlePatchRouteGuardMeta = async (
    route: RosterRoute,
    patch: Partial<Pick<RouteGuardInfo, 'pickupPoint' | 'pickupTime' | 'chargeable' | 'remark'>>
  ) => {
    if (!activeSite || !activeShift || !activeRoster) return;
    const baseGuard =
      route.guard ??
      buildDefaultRouteGuardInfo({
        required: true,
        autoReason: 'Manual',
        stops: route.stops,
        site: activeSite,
        shift: activeShift,
        direction: activeRoster.direction,
        guardRules,
      });
    const nextGuard: RouteGuardInfo = {
      ...baseGuard,
      ...patch,
    };
    const updated = recomputeRouteWithGuard(route, nextGuard);
    await persistRouteGuardUpdate(
      activeRoster.routes.map((r) => (r.id === route.id ? updated : r)),
      updated
    );
  };

  const handleBulkTickGuardRoutes = async (
    targetRoutes: RosterRoute[],
    markRequired: boolean,
    scopeLabel: string
  ) => {
    if (!activeRoster || !activeSite || !activeShift || targetRoutes.length === 0) return;
    if (!isVendorPortal && isPublishedLocked && !activeControlledReason) {
      setControlledEditModalOpen(true);
      return;
    }
    const targetIds = new Set(targetRoutes.filter((r) => !r.locked).map((r) => r.id));
    if (targetIds.size === 0) return;
    let overCapCount = 0;
    const nextRoutes = activeRoster.routes.map((r) => {
      if (!targetIds.has(r.id)) return r;
      const nextGuard = buildManualGuardState(r, markRequired);
      const updated = recomputeRouteWithGuard(r, nextGuard);
      if (markRequired && updated.seatsUsed > updated.usableSeats) overCapCount++;
      return updated;
    });
    try {
      await commitRoutesChange(nextRoutes);
      setSelectedRouteIds([]);
      showToast({
        title: markRequired
          ? `Guard ticked on ${targetIds.size} ${scopeLabel}`
          : `Cleared Guard on ${targetIds.size} ${scopeLabel}`,
        description:
          overCapCount > 0
            ? `${overCapCount} route(s) are now over capacity. Upsize cab or move an employee.`
            : undefined,
        variant: overCapCount > 0 ? 'warning' : 'success',
      });
    } catch (err) {
      showToast({
        title: 'Could not update guard',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    }
  };

  const handleBulkMarkGuardOnSelected = async (markRequired: boolean) => {
    if (!activeRoster || selectedRouteIds.length === 0) return;
    const selectedSet = new Set(selectedRouteIds);
    const chosen = activeRoster.routes.filter((r) => selectedSet.has(r.id));
    await handleBulkTickGuardRoutes(chosen, markRequired, 'selected route(s)');
  };

  const handleConfirmReplaceGuard = async () => {
    if (!replaceGuardModal || !activeRoster || !userProfile?.uid) return;
    if (replaceGuardReason.trim().length < 5) {
      showToast({ title: 'Enter a replacement reason (min 5 chars)', variant: 'warning' });
      return;
    }
    const newGuard = guards.find((g) => g.id === replaceGuardNewId);
    if (!newGuard) {
      showToast({ title: 'Select a compliant replacement guard', variant: 'warning' });
      return;
    }

    const route = activeRoster.routes.find((r) => r.id === replaceGuardModal.routeId);
    if (!route || !route.guard) return;

    const nextGuard: RouteGuardInfo = {
      ...route.guard,
      required: true,
      assignmentMode: 'NAMED_GUARD',
      guardId: newGuard.id,
      guardName: newGuard.name,
      guardPhone: newGuard.phone,
      suppliedBy: newGuard.suppliedBy,
      supplierId: newGuard.supplierId,
      status: route.guard.boarded ? 'Boarded' : 'Assigned',
      replacedFromGuardId: replaceGuardModal.currentGuardId,
      replacedReason: replaceGuardReason.trim(),
    };
    const updated = recomputeRouteWithGuard(route, nextGuard);
    const nextRoutes = activeRoster.routes.map((r) => (r.id === route.id ? updated : r));
    await persistRouteGuardUpdate(nextRoutes, updated);

    await writeAuditLog({
      userId: userProfile.uid,
      action: 'ROSTER_GUARD_REPLACED',
      entity: 'rosters',
      entityId: activeRoster.id,
      before: {
        routeCode: route.code,
        guardId: replaceGuardModal.currentGuardId,
        guardName: replaceGuardModal.currentGuardName,
      },
      after: {
        routeCode: route.code,
        guardId: newGuard.id,
        guardName: newGuard.name,
        reason: replaceGuardReason.trim(),
      },
    });

    setReplaceGuardModal(null);
    setReplaceGuardNewId('');
    setReplaceGuardReason('');
    showToast({
      title: `Guard replaced on ${route.code}`,
      description: `Audit logged (${newGuard.name}).`,
      variant: 'success',
    });
  };

  const handleMoveEmployeeBetweenRoutes = async (
    employeeDocId: string,
    sourceRouteId: string,
    targetRouteId: string
  ) => {
    if (
      !activeRoster ||
      !activeSite ||
      !activeShift ||
      !canMutateRoutes ||
      sourceRouteId === targetRouteId
    ) {
      return;
    }

    const src = activeRoster.routes.find((r) => r.id === sourceRouteId);
    const tgt = activeRoster.routes.find((r) => r.id === targetRouteId);
    if (!src || !tgt) return;
    if (src.locked || tgt.locked) {
      showToast({
        title: 'Route is locked',
        description: 'Unlock both routes before moving passengers.',
        variant: 'warning',
      });
      return;
    }

    const empToMove = employeesByDocId.get(employeeDocId);
    if (!empToMove) return;

    const vtMap = new Map(vehicleTypes.map((v) => [v.id, v]));
    const srcEmps = src.stops
      .filter((s) => s.employeeDocId !== employeeDocId)
      .map((s) => employeesByDocId.get(s.employeeDocId))
      .filter((e): e is EmployeeRecord => Boolean(e));
    const tgtEmps = [
      ...tgt.stops
        .map((s) => employeesByDocId.get(s.employeeDocId))
        .filter((e): e is EmployeeRecord => Boolean(e)),
      empToMove,
    ];

    const updatedRoutes: RosterRoute[] = [];
    for (const r of activeRoster.routes) {
      if (r.id === sourceRouteId) {
        if (srcEmps.length === 0) continue; // drop empty source route without renaming remaining routes
        const vt = vtMap.get(r.vehicleTypeId) ?? vehicleTypes[0];
        const nextSrcZones = Array.from(new Set(srcEmps.map((e) => e.zoneId).filter(Boolean)));
        const rebuiltSrc = sequenceAndMetricsForEmployees({
          routeId: r.id,
          routeCode: r.code,
          employees: srcEmps,
          site: activeSite,
          shift: shiftWithRouteTime(r, activeShift, activeRoster.direction),
          direction: activeRoster.direction,
          vehicleType: vt,
          zonesById,
          config: activeConfig,
          existingAllocation: r,
          existingGuard: r.guard,
          uploadedRows: activeRoster.uploadedRosterRows,
          isClubbed: r.isClubbed,
          clubGroupId: r.clubGroupId,
          originalZoneIds: nextSrcZones.length > 0 ? nextSrcZones : r.originalZoneIds,
        });
        updatedRoutes.push(preserveRouteMeta(r, rebuiltSrc));
      } else if (r.id === targetRouteId) {
        const vt = vtMap.get(r.vehicleTypeId) ?? vehicleTypes[0];
        const nextTgtZones = Array.from(
          new Set([...(r.originalZoneIds ?? r.zoneIds ?? []), empToMove.zoneId].filter(Boolean))
        );
        const rebuiltTgt = sequenceAndMetricsForEmployees({
          routeId: r.id,
          routeCode: r.code,
          employees: tgtEmps,
          site: activeSite,
          shift: shiftWithRouteTime(r, activeShift, activeRoster.direction),
          direction: activeRoster.direction,
          vehicleType: vt,
          zonesById,
          config: activeConfig,
          existingAllocation: r,
          existingGuard: r.guard,
          uploadedRows: activeRoster.uploadedRosterRows,
          isClubbed: r.isClubbed,
          clubGroupId: r.clubGroupId,
          originalZoneIds: nextTgtZones.length > 0 ? nextTgtZones : r.originalZoneIds,
        });
        updatedRoutes.push(preserveRouteMeta(r, rebuiltTgt));
      } else {
        updatedRoutes.push(r);
      }
    }

    const resequencedRoutes = resequenceRouteCodes(updatedRoutes);
    const updatedTarget = resequencedRoutes.find((r) => r.id === targetRouteId);
    await commitRoutesChange(resequencedRoutes);
    showToast({
      title: `Moved ${empToMove.name} to ${updatedTarget?.code ?? tgt.code}`,
      variant: 'info',
    });
  };

  const handleReorderStopInRoute = async (
    routeId: string,
    fromIndex: number,
    toIndex: number
  ) => {
    if (!activeRoster || !activeSite || !activeShift || !canMutateRoutes) return;
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;

    const targetRoute = activeRoster.routes.find((r) => r.id === routeId);
    if (!targetRoute || targetRoute.locked) return;
    if (fromIndex >= targetRoute.stops.length || toIndex >= targetRoute.stops.length) return;

    const reorderedStops = [...targetRoute.stops];
    const [moved] = reorderedStops.splice(fromIndex, 1);
    reorderedStops.splice(toIndex, 0, moved);

    const orderedEmps: EmployeeRecord[] = reorderedStops.map((s) => {
      const existing = employeesByDocId.get(s.employeeDocId);
      if (existing) return existing;
      return {
        id: s.employeeDocId,
        employeeId: s.employeeId,
        name: s.employeeName,
        gender: s.gender,
        phone: s.phone,
        email: '',
        clientId: activeRoster.clientId,
        siteId: activeRoster.siteId,
        zoneId: s.zoneId,
        homeAddress: s.address,
        pickupPoint: s.address,
        preferredDropPoint: s.address,
        pincode: '',
        lat: s.lat,
        lng: s.lng,
        defaultShiftId: targetRoute.shiftId || activeRoster.shiftId,
        escortRequired: s.escortRequired,
        specialNeeds: s.specialNeeds,
        status: 'Active',
        isActive: true,
        isDeleted: false,
        createdBy: 'system',
        updatedBy: 'system',
        createdAt: null,
        updatedAt: null,
      };
    });

    const vt =
      vehicleTypes.find((v) => v.id === targetRoute.vehicleTypeId) ?? vehicleTypes[0];
    if (!vt) return;

    const rebuilt = preserveRouteMeta(
      targetRoute,
      sequenceAndMetricsForEmployees({
        routeId: targetRoute.id,
        routeCode: targetRoute.code,
        employees: orderedEmps,
        site: activeSite,
        shift: shiftWithRouteTime(targetRoute, activeShift, activeRoster.direction),
        direction: activeRoster.direction,
        vehicleType: vt,
        zonesById,
        config: activeConfig,
        existingAllocation: targetRoute,
        existingGuard: targetRoute.guard,
        uploadedRows: activeRoster.uploadedRosterRows,
        isClubbed: targetRoute.isClubbed,
        clubGroupId: targetRoute.clubGroupId,
        originalZoneIds: targetRoute.originalZoneIds,
        preserveOrder: true,
      })
    );

    const nextRoutes = activeRoster.routes.map((r) => (r.id === routeId ? rebuilt : r));
    await commitRoutesChange(nextRoutes);
    showToast({
      title: `Updated stop sequence on ${targetRoute.code}`,
      description: `${moved.employeeName} moved to stop #${toIndex + 1}. Times & distances recalculated.`,
      variant: 'info',
    });
  };

  const openExtraRouteModal = () => {
    if (!activeRoster || !canMutateRoutes) return;
    const defaultVt = [...vehicleTypes]
      .filter((v) => v.status === 'active' && !v.isDeleted)
      .sort((a, b) => a.usableSeats - b.usableSeats)[0] ?? vehicleTypes[0];
    setExtraRouteVtId(defaultVt?.id ?? '');
    setExtraRouteBandId(
      selectedBandId || timeBands[0]?.bandId || activeRoster.bands?.[0]?.bandId || ''
    );
    setExtraRouteEmpIds([]);
    setExtraRouteSearch('');
    setExtraRouteScope(unroutedEmployees.length > 0 ? 'UNROUTED' : 'ALL');
    setExtraRouteModalOpen(true);
  };

  const handleConfirmCreateExtraRoute = async () => {
    if (!activeRoster || !activeSite || !activeShift || !canMutateRoutes) return;
    const vt =
      vehicleTypes.find((v) => v.id === extraRouteVtId) ??
      [...vehicleTypes].sort((a, b) => a.usableSeats - b.usableSeats)[0];
    if (!vt) return;

    const chosenBand = timeBands.find((b) => b.bandId === extraRouteBandId);
    const bandMeta: Pick<RosterRoute, 'bandId' | 'shiftTime' | 'shiftId' | 'nightShift'> =
      chosenBand
        ? {
            bandId: chosenBand.bandId,
            shiftTime: chosenBand.referenceTime,
            shiftId: chosenBand.shiftId,
            nightShift: chosenBand.nightFlag,
          }
        : { nightShift: Boolean(activeShift.nightFlag) };
    const bandCodePrefix = chosenBand
      ? `B${chosenBand.referenceTime.replace(':', '')}`
      : isMultiTimeRoster && activeRoster.routes[0]?.code.match(/^B\d{4}-\d+/i)
      ? activeRoster.routes[0].code.split('-')[0].toUpperCase()
      : null;

    const chosenEmps = extraRouteEmpIds
      .map((id) => employeesByDocId.get(id))
      .filter((e): e is EmployeeRecord => Boolean(e));
    const chosenIdSet = new Set(chosenEmps.map((e) => e.id));

    // Remove chosen employees from any unlocked source routes and recalculate those routes
    const movedFromCount = new Set<string>();
    const nextRoutes: RosterRoute[] = [];
    for (const r of activeRoster.routes) {
      const hasMoved = r.stops.some((s) => chosenIdSet.has(s.employeeDocId));
      if (!hasMoved || r.locked) {
        nextRoutes.push(r);
        continue;
      }
      const remainingStops = r.stops.filter((s) => !chosenIdSet.has(s.employeeDocId));
      r.stops.forEach((s) => {
        if (chosenIdSet.has(s.employeeDocId)) movedFromCount.add(s.employeeDocId);
      });
      if (remainingStops.length === 0) {
        continue;
      }
      const remainingEmps = remainingStops
        .map((s) => employeesByDocId.get(s.employeeDocId))
        .filter((e): e is EmployeeRecord => Boolean(e));
      const srcVt = vehicleTypes.find((v) => v.id === r.vehicleTypeId) ?? vt;
      const rebuiltSrc = sequenceAndMetricsForEmployees({
        routeId: r.id,
        routeCode: r.code,
        employees: remainingEmps,
        site: activeSite,
        shift: shiftWithRouteTime(r, activeShift, activeRoster.direction),
        direction: activeRoster.direction,
        vehicleType: srcVt,
        zonesById,
        config: activeConfig,
        uploadedRows: activeRoster.uploadedRosterRows,
        originalZoneIds: r.originalZoneIds ?? r.zoneIds,
      });
      nextRoutes.push(
        preserveRouteMeta(r, {
          ...rebuiltSrc,
          vendorId: r.vendorId,
          subVendorId: r.subVendorId,
          vehicleId: r.vehicleId,
          vehicleRegNo: r.vehicleRegNo,
          driverId: r.driverId,
          driverName: r.driverName,
          driverPhone: r.driverPhone,
          allocationStatus: r.allocationStatus,
          guard: r.guard,
          isClubbed: r.isClubbed,
          clubGroupId: r.clubGroupId,
        })
      );
    }

    const zoneId = chosenEmps[0]?.zoneId ?? activeSite.zoneId;
    const zoneCode = zonesById.get(zoneId)?.code ?? zoneId.slice(0, 4).toUpperCase();
    const provisionalCode = bandCodePrefix
      ? `${bandCodePrefix}-99`
      : `${activeRoster.direction === 'PICKUP' ? 'PK' : 'DR'}-${zoneCode}-99`;
    const newRouteId = `${chosenBand ? `${chosenBand.bandId}_` : ''}rt_extra_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 5)}`;

    const built = sequenceAndMetricsForEmployees({
      routeId: newRouteId,
      routeCode: provisionalCode,
      employees: chosenEmps,
      site: activeSite,
      shift: shiftWithRouteTime(bandMeta, activeShift, activeRoster.direction),
      direction: activeRoster.direction,
      vehicleType: vt,
      zonesById,
      config: activeConfig,
      uploadedRows: activeRoster.uploadedRosterRows,
      originalZoneIds:
        chosenEmps.length > 0
          ? Array.from(new Set(chosenEmps.map((e) => e.zoneId).filter(Boolean)))
          : [zoneId],
    });
    const newRoute = preserveRouteMeta(bandMeta, built);

    if (chosenBand) {
      let lastIdx = -1;
      for (let i = 0; i < nextRoutes.length; i++) {
        if (nextRoutes[i].bandId === chosenBand.bandId) lastIdx = i;
      }
      if (lastIdx >= 0) nextRoutes.splice(lastIdx + 1, 0, newRoute);
      else nextRoutes.push(newRoute);
    } else {
      nextRoutes.push(newRoute);
    }

    // Track any newly added master employees in manualEmployeeIds so they remain part of the roster
    const existingRosterEmpIds = new Set(rosterAllEmployees.map((e) => e.id));
    const newlyAddedIds = chosenEmps
      .map((e) => e.id)
      .filter((id) => !existingRosterEmpIds.has(id));
    const extraPatch: Partial<Pick<RosterRecord, 'manualEmployeeIds' | 'removedEmployeeIds'>> = {};
    if (newlyAddedIds.length > 0) {
      extraPatch.manualEmployeeIds = Array.from(
        new Set([...(activeRoster.manualEmployeeIds ?? []), ...newlyAddedIds])
      );
      extraPatch.removedEmployeeIds = (activeRoster.removedEmployeeIds ?? []).filter(
        (id) => !chosenIdSet.has(id)
      );
    }

    const resequenced = resequenceRouteCodes(nextRoutes);
    const createdFinal = resequenced.find((r) => r.id === newRouteId);
    await commitRoutesChange(resequenced, undefined, extraPatch);
    setExtraRouteModalOpen(false);
    showToast({
      title: `Created extra route ${createdFinal?.code ?? newRoute.code}`,
      description:
        chosenEmps.length > 0
          ? `Assigned ${chosenEmps.length} employee(s)${
              movedFromCount.size > 0 ? ` (${movedFromCount.size} moved from existing route(s))` : ''
            } and updated route sequence.`
          : 'Empty route added — drag or move employees into it.',
      variant: 'success',
    });
  };

  const openSplitRouteModal = (route: RosterRoute) => {
    if (!canMutateRoutes || route.locked || route.stops.length < 2) return;
    const half = Math.ceil(route.stops.length / 2);
    setSplitRouteModal(route);
    setSplitMoveEmpIds(route.stops.slice(half).map((s) => s.employeeDocId));
    setSplitNewVtId(route.vehicleTypeId);
  };

  const executeSplitRoute = async (
    sourceRoute: RosterRoute,
    moveEmpIds: string[],
    newVehicleTypeId?: string
  ) => {
    if (!activeRoster || !activeSite || !activeShift || !canMutateRoutes || sourceRoute.locked) {
      return;
    }
    const moveSet = new Set(moveEmpIds);
    const stayEmps = sourceRoute.stops
      .filter((s) => !moveSet.has(s.employeeDocId))
      .map((s) => employeesByDocId.get(s.employeeDocId))
      .filter((e): e is EmployeeRecord => Boolean(e));
    const moveEmps = sourceRoute.stops
      .filter((s) => moveSet.has(s.employeeDocId))
      .map((s) => employeesByDocId.get(s.employeeDocId))
      .filter((e): e is EmployeeRecord => Boolean(e));

    if (stayEmps.length === 0 || moveEmps.length === 0) {
      showToast({
        title: 'Cannot split route',
        description: 'Keep at least 1 employee on each route when splitting.',
        variant: 'warning',
      });
      return;
    }

    const stayVt =
      vehicleTypes.find((v) => v.id === sourceRoute.vehicleTypeId) ?? vehicleTypes[0];
    const newVt =
      vehicleTypes.find((v) => v.id === (newVehicleTypeId || sourceRoute.vehicleTypeId)) ?? stayVt;
    const effectiveShift = shiftWithRouteTime(sourceRoute, activeShift, activeRoster.direction);

    const stayZones = Array.from(new Set(stayEmps.map((e) => e.zoneId).filter(Boolean)));
    const moveZones = Array.from(new Set(moveEmps.map((e) => e.zoneId).filter(Boolean)));

    const rebuiltStay = preserveRouteMeta(
      sourceRoute,
      sequenceAndMetricsForEmployees({
        routeId: sourceRoute.id,
        routeCode: sourceRoute.code,
        employees: stayEmps,
        site: activeSite,
        shift: effectiveShift,
        direction: activeRoster.direction,
        vehicleType: stayVt,
        zonesById,
        config: activeConfig,
        existingAllocation: sourceRoute,
        existingGuard: sourceRoute.guard,
        uploadedRows: activeRoster.uploadedRosterRows,
        isClubbed: stayZones.length > 1,
        clubGroupId: stayZones.length > 1 ? sourceRoute.clubGroupId : null,
        originalZoneIds: stayZones.length > 0 ? stayZones : sourceRoute.originalZoneIds,
      })
    );

    const bandPrefixMatch = /^(B\d{4})-\d+/i.exec(sourceRoute.code);
    const newZoneCode =
      zonesById.get(moveZones[0] ?? activeSite.zoneId)?.code ??
      (moveZones[0] ?? 'ZN').slice(0, 4).toUpperCase();
    const provisionalCode = bandPrefixMatch
      ? `${bandPrefixMatch[1].toUpperCase()}-99`
      : `${activeRoster.direction === 'PICKUP' ? 'PK' : 'DR'}-${newZoneCode}-99`;
    const splitId = `${sourceRoute.bandId ? `${sourceRoute.bandId}_` : ''}rt_split_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 5)}`;

    const builtNew = preserveRouteMeta(
      sourceRoute,
      sequenceAndMetricsForEmployees({
        routeId: splitId,
        routeCode: provisionalCode,
        employees: moveEmps,
        site: activeSite,
        shift: effectiveShift,
        direction: activeRoster.direction,
        vehicleType: newVt,
        zonesById,
        config: activeConfig,
        uploadedRows: activeRoster.uploadedRosterRows,
        isClubbed: false,
        clubGroupId: null,
        originalZoneIds: moveZones,
      })
    );

    const nextRoutes: RosterRoute[] = [];
    for (const r of activeRoster.routes) {
      if (r.id === sourceRoute.id) {
        nextRoutes.push(rebuiltStay, builtNew);
      } else {
        nextRoutes.push(r);
      }
    }

    const resequenced = resequenceRouteCodes(nextRoutes);
    const finalStay = resequenced.find((r) => r.id === sourceRoute.id);
    const finalNew = resequenced.find((r) => r.id === splitId);
    await commitRoutesChange(resequenced);
    setSplitRouteModal(null);
    showToast({
      title: `Split into ${finalStay?.code ?? sourceRoute.code} & ${finalNew?.code ?? builtNew.code}`,
      description: `${stayEmps.length} passenger(s) stayed · ${moveEmps.length} moved to new route.`,
      variant: 'success',
    });
  };

  const handleConfirmSplitRoute = async () => {
    if (!splitRouteModal) return;
    await executeSplitRoute(splitRouteModal, splitMoveEmpIds, splitNewVtId);
  };

  const handleDeleteEmptyRoute = async (routeId: string) => {
    if (!activeRoster || !canMutateRoutes) return;
    const target = activeRoster.routes.find((r) => r.id === routeId);
    if (!target || target.locked || target.stops.length > 0) return;
    const resequenced = resequenceRouteCodes(
      activeRoster.routes.filter((r) => r.id !== routeId)
    );
    await commitRoutesChange(resequenced);
    showToast({
      title: `Removed empty route ${target.code}`,
      description: 'Remaining routes re-sequenced automatically.',
      variant: 'info',
    });
  };

  // 8C Cab Allocation
  const handleAutoAllocateCabs = async () => {
    if (!activeRoster || !canMutateRoutes) return;
    if (activeRoster.routes.length === 0) {
      showToast({
        title: 'Generate routes first',
        variant: 'warning',
      });
      return;
    }

    setBusyAction('allocate');
    try {
      const { routes: allocatedRoutes, fleetGap: nextGap } = allocateCabsToRoutes({
        routes: activeRoster.routes,
        clientId: activeRoster.clientId,
        siteId: activeRoster.siteId,
        date: activeRoster.date,
        config: activeConfig,
        vehicles,
        drivers,
        vendors,
        vehicleTypes,
        availability,
        busyVehicleIds,
        busyDriverIds,
      });

      await commitRoutesChange(allocatedRoutes, 'Cabs Allocated');
      setWorkspaceTab('allocation');
      showToast({
        title: `Allocated ${nextGap.totalAllocated}/${nextGap.totalRequired} cab(s)`,
        description:
          nextGap.totalShortfall > 0
            ? `Shortfall of ${nextGap.totalShortfall} cab(s) detected. Try Club Routes!`
            : 'All routes covered with compliant cabs and drivers.',
        variant: nextGap.totalShortfall > 0 ? 'warning' : 'success',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateRouteAllocation = async (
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
  ) => {
    if (!activeRoster || !userProfile?.uid) return;
    const nextRoutes = activeRoster.routes.map((r) =>
      r.id === routeId ? { ...r, ...patch } : r
    );
    const targetRoute = nextRoutes.find((r) => r.id === routeId);
    if (!targetRoute) return;

    await updateRouteAllocationAndSyncTrip({
      actorUid: userProfile.uid,
      roster: activeRoster,
      updatedRoutes: nextRoutes,
      targetRoute,
    });
    patchLocalRoster(activeRoster.id, { routes: nextRoutes });
    showToast({ title: `Updated allocation for ${targetRoute.code}`, variant: 'success' });
  };

  // 8D Clubbing Handlers
  const handleApplyClubbing = async (
    nextRoutes: RosterRoute[],
    historyEntry: RosterClubHistoryEntry
  ) => {
    if (!activeRoster) return;
    const resequenced = resequenceRouteCodes(nextRoutes);
    const nextHistory = [...(activeRoster.clubHistory ?? []), historyEntry].slice(-30);
    await commitRoutesChange(resequenced, 'Routes Generated', {
      clubHistory: nextHistory,
    });
    patchLocalRoster(activeRoster.id, { clubHistory: nextHistory });
    showToast({
      title: 'Routes clubbed successfully',
      description: historyEntry.summary,
      variant: 'success',
    });
  };

  const handleUndoClubbing = async (entry: RosterClubHistoryEntry) => {
    if (!activeRoster || !entry.snapshotRoutes || !userProfile?.uid) return;
    const undoEntry: RosterClubHistoryEntry = {
      id: `ch_undo_${Date.now().toString(36)}`,
      timestamp: new Date().toISOString(),
      actorUid: userProfile.uid,
      action: 'UNDO',
      summary: `Undid "${entry.summary}"`,
      routeCountBefore: activeRoster.routes.length,
      routeCountAfter: entry.snapshotRoutes.length,
      seatUtilBeforePct: 0,
      seatUtilAfterPct: entry.seatUtilBeforePct,
      totalKmBefore: 0,
      totalKmAfter: entry.totalKmBefore,
      guardsBefore: activeRoster.routes.filter((r) => Boolean(r.guard?.required || r.escortNeeded)).length,
      guardsAfter: entry.guardsBefore,
      clubbedRouteIds: [],
    };
    const nextHistory = [...(activeRoster.clubHistory ?? []), undoEntry].slice(-30);
    await commitRoutesChange(entry.snapshotRoutes, 'Routes Generated', {
      clubHistory: nextHistory,
    });
    patchLocalRoster(activeRoster.id, { clubHistory: nextHistory });
    showToast({
      title: 'Clubbing undone',
      description: `Restored ${entry.snapshotRoutes.length} original routes.`,
      variant: 'info',
    });
  };

  const buildSyntheticTripForRoute = useCallback(
    (route: RosterRoute): TripRecord | null => {
      if (!activeRoster || !userProfile) return null;
      const existing = sameDateTrips.find(
        (t) =>
          !t.isDeleted &&
          (t.rosterId === activeRoster.id || t.date === activeRoster.date) &&
          t.routeId === route.id
      );
      if (existing) return existing;
      const vt = vehicleTypes.find((v) => v.id === route.vehicleTypeId);
      const shiftTime = activeShift
        ? activeRoster.direction === 'PICKUP'
          ? activeShift.loginTime
          : activeShift.logoutTime
        : '';
      return {
        id: `${activeRoster.id}_${route.id}`,
        rosterId: activeRoster.id,
        routeId: route.id,
        routeCode: route.code,
        date: activeRoster.date,
        clientId: activeRoster.clientId,
        siteId: activeRoster.siteId,
        shiftId: activeRoster.shiftId,
        shiftTime,
        direction: activeRoster.direction,
        vehicleTypeId: route.vehicleTypeId,
        vehicleTypeName: vt?.name ?? route.vehicleTypeName ?? route.vehicleTypeId,
        vendorId: route.vendorId ?? null,
        subVendorId: route.subVendorId ?? null,
        vehicleId: route.vehicleId ?? null,
        vehicleRegNo: route.vehicleRegNo ?? null,
        driverId: route.driverId ?? null,
        driverName: route.driverName ?? null,
        driverPhone: route.driverPhone ?? null,
        guardId: route.guard?.guardId ?? null,
        guard: route.guard,
        escortNeeded: Boolean(route.guard?.required || route.escortNeeded),
        isClubbed: route.isClubbed,
        originalZoneIds: route.originalZoneIds ?? [],
        stops: route.stops,
        employeeIds: route.stops.map((s) => s.employeeDocId),
        totalKm: route.totalKm,
        totalDurationMin: route.totalDurationMin,
        status: activeRoster.status === 'Published' ? 'Planned' : 'Planned',
        isActive: true,
        isDeleted: false,
        createdBy: userProfile.uid ?? userProfile.email,
        updatedBy: userProfile.uid ?? userProfile.email,
        createdAt: null,
        updatedAt: null,
      };
    },
    [activeRoster, activeShift, sameDateTrips, userProfile, vehicleTypes]
  );

  const openMessagingForRoutes = useCallback(
    async (
      targetRoutes: RosterRoute[],
      opts: {
        includeDriver: boolean;
        includeEmployees: boolean;
        onlyEmployeeDocIds?: Set<string>;
        title: string;
        subtitle?: string;
        quickSingleWhatsApp?: boolean;
      }
    ) => {
      if (!activeRoster || !userProfile) return;
      const targetTrips = targetRoutes
        .map((r) => buildSyntheticTripForRoute(r))
        .filter((t): t is TripRecord => Boolean(t));
      if (targetTrips.length === 0) return;

      const hasPersistedTrips = targetTrips.some((t) =>
        sameDateTrips.some((st) => st.id === t.id)
      );

      if (!opts.quickSingleWhatsApp) {
        setMsgQueueModal({
          title: opts.title,
          subtitle: opts.subtitle,
          messages: [],
          trips: targetTrips,
          loading: true,
        });
      }

      try {
        const res = await prepareMessagesForTrips({
          currentUser: userProfile,
          trips: targetTrips,
          includeDriver: opts.includeDriver,
          includeEmployees: isVendorPortal ? false : opts.includeEmployees,
          trigger: activeRoster.status === 'Published' ? 'ROSTER_PUBLISH' : 'MANUAL',
          sitesById: new Map(sites.map((s) => [s.id, s])),
          shiftsById: new Map(shifts.map((s) => [s.id, s])),
          employeesById: employeesByDocId,
          guardsById: new Map(guards.map((g) => [g.id, g])),
          configByClientId: new Map([[activeRoster.clientId, activeConfig]]),
          onlyEmployeeDocIds: opts.onlyEmployeeDocIds,
          persistToFirestore: activeRoster.status === 'Published' || hasPersistedTrips,
        });

        if (opts.quickSingleWhatsApp && res.messages.length === 1) {
          const single = res.messages[0];
          if (single.phoneValid && single.status !== 'Skipped') {
            const sendRes = await sendMessage('whatsapp', single.phone, single.finalText, {
              countryCode: activeConfig.messagingCountryCode || '+91',
            });
            if (sendRes.ok) {
              showToast({
                title: `WhatsApp opened for ${single.recipientName}`,
                description: single.trackingUrl
                  ? 'Includes zero-PII live tracking link.'
                  : undefined,
                variant: 'success',
              });
              return;
            }
          }
          setMsgQueueModal({
            title: opts.title,
            subtitle: opts.subtitle,
            messages: res.messages,
            trips: targetTrips,
            loading: false,
          });
          return;
        }

        setMsgQueueModal({
          title: opts.title,
          subtitle: opts.subtitle,
          messages: res.messages,
          trips: targetTrips,
          loading: false,
        });
      } catch (err) {
        setMsgQueueModal(null);
        showToast({
          title: 'Failed to prepare messages',
          description: err instanceof Error ? err.message : 'Unable to prepare messages.',
          variant: 'error',
        });
      }
    },
    [
      activeConfig,
      activeRoster,
      buildSyntheticTripForRoute,
      employeesByDocId,
      guards,
      isVendorPortal,
      sameDateTrips,
      shifts,
      showToast,
      sites,
      userProfile,
    ]
  );

  // 8E Publish
  const handlePublishRoster = async () => {
    if (!activeRoster || !activeSite || !activeShift || !userProfile?.uid) return;
    setBusyAction('publish');
    try {
      const res = await publishRoster({
        actorUid: userProfile.uid,
        currentUser: userProfile,
        roster: activeRoster,
        site: activeSite,
        shift: activeShift,
        vehicleTypes,
        employeesById: employeesByDocId,
        guardsById: new Map(guards.map((g) => [g.id, g])),
      });
      patchLocalRoster(activeRoster.id, {
        status: 'Published',
        publishedAt: new Date().toISOString(),
        publishedBy: userProfile.uid,
      });
      setPublishConfirmOpen(false);
      if (res.messagePersistError) {
        setPublishMsgReady(null);
        showToast({
          title: `Roster published (${res.tripCount} trip(s)) — messages not queued yet`,
          description: `${res.messagePersistError} Open Messaging Centre to click Prepare Queue.`,
          variant: 'warning',
        });
      } else {
        setPublishMsgReady({
          rosterId: activeRoster.id,
          driverCount: res.preparedDriverCount,
          employeeCount: res.preparedEmployeeCount,
        });
        showToast({
          title: `Roster published & ${res.tripCount} trip(s) created`,
          description:
            res.preparedDriverCount > 0 || res.preparedEmployeeCount > 0
              ? `Ready in Messaging Centre: ${res.preparedDriverCount} driver & ${res.preparedEmployeeCount} employee message(s).`
              : 'Trips created. Open Messaging Centre or click Prepare Queue to generate messages.',
          variant: 'success',
        });
      }
      void listTripsForDate(userProfile, activeRoster.date)
        .then(setSameDateTrips)
        .catch(() => undefined);
    } catch (err) {
      showToast({
        title: 'Publish failed',
        description: err instanceof Error ? err.message : 'Unable to publish roster.',
        variant: 'error',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleShortfallAction = (
    action: 'REQUEST_EXTRA_CABS' | 'SPLIT_SHIFT' | 'ESCALATE'
  ) => {
    if (action === 'REQUEST_EXTRA_CABS') {
      showToast({
        title: 'Extra cab request prepared',
        description:
          'Vendors with shortfall routes marked "Vendor to assign" will be alerted upon Publish.',
        variant: 'info',
      });
    } else if (action === 'SPLIT_SHIFT') {
      showToast({
        title: 'Split shift recommendation',
        description:
          'Create a staggered +30 min shift or remove half the employees to a second roster batch so cabs can run back-to-back.',
        variant: 'info',
      });
    } else {
      showToast({
        title: 'Escalation flagged to Transport Admin',
        description: `Shortfall of ${fleetGap.totalShortfall} cab(s) logged for emergency vendor sourcing.`,
        variant: 'warning',
      });
    }
  };

  const unroutedEmployees = useMemo(() => {
    if (!activeRoster) return [];
    const routedIds = new Set(
      activeRoster.routes.flatMap((r) => r.stops.map((s) => s.employeeDocId))
    );
    return eligibleRoutingEmployees.filter((e) => !routedIds.has(e.id));
  }, [activeRoster, eligibleRoutingEmployees]);

  const currentRouteByEmpId = useMemo(() => {
    const map = new Map<string, { routeId: string; routeCode: string; locked: boolean }>();
    if (!activeRoster) return map;
    for (const r of activeRoster.routes) {
      for (const s of r.stops) {
        map.set(s.employeeDocId, { routeId: r.id, routeCode: r.code, locked: Boolean(r.locked) });
      }
    }
    return map;
  }, [activeRoster]);

  const extraRouteCandidateCounts = useMemo(() => {
    const byId = new Map<string, EmployeeRecord>();
    for (const e of rosterAllEmployees) byId.set(e.id, e);
    for (const e of clientEmployees) byId.set(e.id, e);
    const allList = Array.from(byId.values());
    const unroutedIds = new Set(unroutedEmployees.map((e) => e.id));
    let routedCount = 0;
    for (const e of allList) {
      if (currentRouteByEmpId.has(e.id)) routedCount += 1;
    }
    return {
      all: allList,
      unroutedCount: unroutedIds.size,
      routedCount,
      unroutedIds,
      rosterIds: new Set(rosterAllEmployees.map((e) => e.id)),
    };
  }, [rosterAllEmployees, clientEmployees, unroutedEmployees, currentRouteByEmpId]);

  const filteredExtraRouteEmployees = useMemo(() => {
    const q = extraRouteSearch.trim().toLowerCase();
    const { all, unroutedIds, rosterIds } = extraRouteCandidateCounts;
    return all
      .filter((emp) => {
        const isRouted = currentRouteByEmpId.has(emp.id);
        const isUnrouted = unroutedIds.has(emp.id);
        if (extraRouteScope === 'UNROUTED' && !isUnrouted) return false;
        if (extraRouteScope === 'ROUTED' && !isRouted) return false;
        if (q) {
          const z = zonesById.get(emp.zoneId);
          const rt = currentRouteByEmpId.get(emp.id);
          const hay = `${emp.name} ${emp.employeeId} ${z?.name || ''} ${z?.code || ''} ${
            rt?.routeCode || ''
          }`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const rank = (emp: EmployeeRecord) => {
          if (unroutedIds.has(emp.id)) return 0;
          if (currentRouteByEmpId.has(emp.id)) return 1;
          if (rosterIds.has(emp.id)) return 2;
          return 3;
        };
        const rDiff = rank(a) - rank(b);
        if (rDiff !== 0) return rDiff;
        return a.name.localeCompare(b.name);
      });
  }, [extraRouteCandidateCounts, extraRouteScope, extraRouteSearch, currentRouteByEmpId, zonesById]);

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
        Loading Roster & Route Optimization workspace...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {MAPS_KEY_PRESENT && <RoutesLibBridge onRoutesLib={setRoutesLib} />}

      {/* Header & Top Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Roster, Route Optimization & Clubbing
            </h1>
            <p className="mt-0.5 text-sm text-slate-500">
              Plan daily or recurring shift rosters, auto-sequence stops with safety guards, allocate compliant cabs, and club routes.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!isVendorPortal &&
              userProfile?.orgType === 'platform' &&
              (userProfile.role === 'SUPER_ADMIN' || userProfile.role === 'ADMIN') && (
                <Link
                  to="/roster/master-data"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100"
                >
                  <Database className="h-4 w-4" />
                  Master Data
                </Link>
              )}

            {!isVendorPortal && (
              <Link
                to="/settings"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Settings2 className="h-4 w-4" />
                Client Constraints
              </Link>
            )}

            {canExport && activeRoster && activeRoster.routes.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    exportRosterToExcel({
                      roster: activeRoster,
                      clientName: activeClient?.name ?? activeRoster.clientId,
                      siteName: activeSite?.name ?? activeRoster.siteId,
                      shiftName: activeShift?.name ?? activeRoster.shiftId,
                      vendorNamesById,
                      maskEmployeePhones:
                        userProfile?.orgType === 'vendor' ||
                        userProfile?.orgType === 'subvendor',
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                  Export Excel
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportRosterToPdf({
                      roster: activeRoster,
                      clientName: activeClient?.name ?? activeRoster.clientId,
                      siteName: activeSite?.name ?? activeRoster.siteId,
                      shiftName: activeShift?.name ?? activeRoster.shiftId,
                      vendorNamesById,
                      zones,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-4 w-4 text-red-600" />
                  Trip Sheet PDF
                </button>
              </>
            )}

            {!isVendorPortal && canCreate && (
              <>
                <button
                  type="button"
                  onClick={() => setCreateFromMasterOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 shadow-xs"
                >
                  <Database className="h-4 w-4" />
                  Create from Master
                </button>
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <CalendarPlus className="h-4 w-4" />
                  New Roster
                </button>
              </>
            )}
          </div>
        </div>

        {/* Filter & Roster Selector Bar */}
        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
          {!isVendorPortal && (
            <select
              value={filterClientId}
              onChange={(e) => setFilterClientId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="">All Clients</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          )}

          <input
            type="date"
            value={filterDate}
            onChange={(e) => setFilterDate(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700"
          />
          {filterDate && (
            <button
              type="button"
              onClick={() => setFilterDate('')}
              className="text-xs font-medium text-teal-600 hover:underline"
            >
              Clear Date
            </button>
          )}

          <div className="flex-1 min-w-[260px]">
            <select
              value={activeRoster?.id ?? ''}
              onChange={(e) => setSelectedRosterId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm font-semibold text-slate-900"
            >
              {filteredRosters.length === 0 && (
                <option value="">No rosters match filter</option>
              )}
              {filteredRosters.map((r) => {
                const cli = clients.find((c) => c.id === r.clientId);
                const sh = shifts.find((s) => s.id === r.shiftId);
                const dirLabel = r.direction === 'PICKUP' ? 'LOGIN' : 'LOGOUT';
                const shLabel =
                  r.shiftId === 'MULTI' || r.shiftMode === 'MULTI'
                    ? r.title || `${r.date} ${dirLabel}`
                    : sh?.name ?? r.shiftId;
                return (
                  <option key={r.id} value={r.id}>
                    {r.date} · {dirLabel} · {cli?.code ?? r.clientId} · {shLabel} [
                    {r.status}] ({r.routes.length} routes)
                  </option>
                );
              })}
            </select>
          </div>

          {canExport && (
            <button
              type="button"
              onClick={() => setDailyExportOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Daily Export
            </button>
          )}

          {activeRoster && (
            <button
              type="button"
              onClick={() => setWorkspaceTab('billing')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Daily Billing Sheet
            </button>
          )}

          {canDelete && !isVendorPortal && (
            <>
              <button
                type="button"
                onClick={() => setShowDeleteList((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                  showDeleteList
                    ? 'border-red-300 bg-red-50 text-red-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {showDeleteList ? 'Hide Roster List' : 'Manage / Delete List'}
              </button>
              <button
                type="button"
                disabled={filteredRosters.length === 0}
                onClick={() =>
                  setDeleteModalState({
                    mode: 'date',
                    initialRosters: filteredRosters,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete all rosters of this date
              </button>
            </>
          )}
        </div>

        {/* Multi-select Roster List for Safe Deletion */}
        {canDelete && !isVendorPortal && showDeleteList && (
          <div className="border-t border-slate-100 pt-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={
                    filteredRosters.length > 0 &&
                    filteredRosters.every((r) => selectedDeleteRosterIds.includes(r.id))
                  }
                  onChange={(e) =>
                    setSelectedDeleteRosterIds(
                      e.target.checked ? filteredRosters.map((r) => r.id) : []
                    )
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-red-600"
                />
                Select all visible ({filteredRosters.length})
              </label>
              <button
                type="button"
                disabled={selectedDeleteRosterIds.length === 0}
                onClick={() => {
                  const chosen = rosters.filter((r) =>
                    selectedDeleteRosterIds.includes(r.id)
                  );
                  if (chosen.length > 0) {
                    setDeleteModalState({ mode: 'selected', initialRosters: chosen });
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete selected ({selectedDeleteRosterIds.length})
              </button>
            </div>

            {filteredRosters.length === 0 ? (
              <p className="text-xs text-slate-500">No rosters match the current filter.</p>
            ) : (
              <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                {filteredRosters.map((r) => {
                  const cli = clients.find((c) => c.id === r.clientId);
                  const st = sites.find((s) => s.id === r.siteId);
                  const dirLabel = r.direction === 'PICKUP' ? 'LOGIN' : 'LOGOUT';
                  const checked = selectedDeleteRosterIds.includes(r.id);
                  return (
                    <label
                      key={r.id}
                      className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 ${
                        checked ? 'bg-red-50/50' : 'bg-white'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedDeleteRosterIds((prev) =>
                              e.target.checked
                                ? [...prev, r.id]
                                : prev.filter((id) => id !== r.id)
                            )
                          }
                          className="h-3.5 w-3.5 rounded border-slate-300 text-red-600"
                        />
                        <span className="font-mono font-semibold text-slate-900">{r.date}</span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            dirLabel === 'LOGIN'
                              ? 'bg-sky-100 text-sky-800'
                              : 'bg-indigo-100 text-indigo-800'
                          }`}
                        >
                          {dirLabel}
                        </span>
                        <span className="font-medium text-slate-800">
                          {cli?.code ?? r.clientId} · {st?.name ?? r.siteId}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                          {r.status}
                        </span>
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {r.routes.length} routes ·{' '}
                        {r.routes.filter((rt) => Boolean(rt.vehicleId || rt.vehicleRegNo)).length} cabs
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {!activeRoster ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center space-y-3">
          <Users className="mx-auto h-9 w-9 text-slate-400" />
          <h2 className="text-base font-semibold text-slate-900">
            No roster selected yet
          </h2>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            {isVendorPortal
              ? 'Published or vendor-assigned rosters will appear here automatically once a planner assigns routes to your fleet.'
              : 'Create a shift roster from Employee Master or Daily Excel upload to begin route optimization and cab allocation.'}
          </p>
          {!isVendorPortal && canCreate && (
            <button
              type="button"
              onClick={() => setCreateModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              <CalendarPlus className="h-4 w-4" />
              Create First Roster
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Active Roster Lifecycle & Action Strip */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-2.5">
                <span
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                    activeRoster.status === 'Published'
                      ? 'bg-emerald-100 text-emerald-800'
                      : activeRoster.status === 'Cabs Allocated'
                      ? 'bg-teal-100 text-teal-800'
                      : activeRoster.status === 'Routes Generated'
                      ? 'bg-teal-100 text-teal-800'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {activeRoster.status}
                </span>
                <span
                  className={`rounded-md px-2.5 py-1 text-xs font-bold ${
                    activeRoster.direction === 'PICKUP'
                      ? 'bg-sky-100 text-sky-800'
                      : 'bg-indigo-100 text-indigo-800'
                  }`}
                >
                  {activeRoster.direction === 'PICKUP' ? 'LOGIN' : 'LOGOUT'}
                </span>
                <span className="text-sm font-bold text-slate-900">
                  {activeClient?.name ?? activeRoster.clientId} ·{' '}
                  {activeSite?.name ?? activeRoster.siteId}
                </span>
                <span className="text-xs font-semibold text-slate-700">
                  {activeRoster.date}
                </span>
                <span className="text-xs text-slate-500">
                  · {activeShift?.name ?? activeRoster.shiftId}
                  {activeShift?.nightFlag && ' · Night Shift'}
                  {(activeRoster.shiftMode === 'MULTI' || activeRoster.shiftId === 'MULTI') && (
                    <span className="ml-1.5 rounded bg-teal-50 border border-teal-200 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">
                      MULTI-TIME ({timeBands.length} bands)
                    </span>
                  )}
                </span>
              </div>

              {!isVendorPortal && (
                <div className="flex flex-wrap items-center gap-2">
                  {isPublishedLocked && !activeControlledReason && canEdit && (
                    <button
                      type="button"
                      onClick={() => setControlledEditModalOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      Unlock Controlled Edit
                    </button>
                  )}

                  {canMutateRoutes && (
                    <>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handleGenerateRoutes()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                      >
                        <Play className="h-3.5 w-3.5" />
                        {busyAction === 'generate'
                          ? 'Generating...'
                          : activeRoster.routes.length > 0
                          ? 'Re-optimize Unlocked'
                          : 'Generate Routes'}
                      </button>

                      <button
                        type="button"
                        disabled={busyAction !== null || activeRoster.routes.length === 0}
                        onClick={handleAutoAllocateCabs}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40"
                      >
                        <Car className="h-3.5 w-3.5" />
                        {busyAction === 'allocate' ? 'Allocating...' : 'Auto-Allocate Cabs'}
                      </button>

                      <button
                        type="button"
                        disabled={activeRoster.routes.filter((r) => !r.locked).length === 0}
                        onClick={() => {
                          const scope = visibleRoutes.filter((r) => !r.locked);
                          const allTicked =
                            scope.length > 0 &&
                            scope.every((r) => Boolean(r.guard?.required || r.escortNeeded));
                          void handleBulkTickGuardRoutes(
                            scope,
                            !allTicked,
                            selectedBandId ? 'band route(s)' : 'route(s)'
                          );
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-40 ${
                          guardSummary.guardRoutesCount > 0
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                        title="Quickly tick or clear Guard (client requested) on all unlocked routes in view"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Guard ({guardSummary.guardRoutesCount}/{activeRoster.routes.length})
                      </button>

                      <button
                        type="button"
                        disabled={activeRoster.routes.filter((r) => !r.locked).length < 2}
                        onClick={() => setClubbingModalOpen(true)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-40 ${
                          fleetGap.totalShortfall > 0
                            ? 'bg-teal-600 text-white hover:bg-teal-700 animate-pulse'
                            : 'border border-teal-200 bg-teal-50 text-teal-700 hover:bg-teal-100'
                        }`}
                      >
                        <GitMerge className="h-3.5 w-3.5" />
                        Club Routes
                        {fleetGap.totalShortfall > 0 && ` (-${fleetGap.totalShortfall} short)`}
                      </button>
                    </>
                  )}

                  {!isPublishedLocked && canApprove && activeRoster.routes.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setPublishConfirmOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Publish & Create Trips
                    </button>
                  )}

                  {canDelete && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteModalState({
                            mode: 'recreate',
                            initialRosters: [activeRoster],
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Delete and re-create
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteModalState({
                            mode: 'single',
                            initialRosters: [activeRoster],
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete roster
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Active Constraints Summary Strip */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
              <span>
                Roster Pool: <strong className="text-slate-800">{eligibleRoutingEmployees.length}</strong>{' '}
                active ({excludedMap.size} Leave/WFH)
              </span>
              <span>
                Routes: <strong className="text-slate-800">{activeRoster.routes.length}</strong>
              </span>
              <span>
                Constraints: max <strong>{activeConfig.maxSeatsPerVehicle}</strong> seats ·{' '}
                <strong>{activeConfig.maxRouteDurationMin}m</strong> route ·{' '}
                <strong>{activeConfig.maxDetourMin}m / {activeConfig.maxDetourKm}km</strong> detour
              </span>
              <span>
                Engine:{' '}
                <strong>
                  {activeConfig.useGoogleDistanceMatrix && MAPS_KEY_PRESENT
                    ? 'Google Route Matrix'
                    : 'Haversine Proximity'}
                </strong>
              </span>
              {activeControlledReason && (
                <span className="rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-900">
                  Controlled Edit Active: {activeControlledReason}
                </span>
              )}
              {activeRoster.lastControlledEditReason && !activeControlledReason && (
                <span className="text-amber-700">
                  Last post-publish edit ({activeRoster.controlledEditCount ?? 1}):{' '}
                  {activeRoster.lastControlledEditReason}
                </span>
              )}
            </div>

            {/* STEP R5: Cab & Driver Excel Export Strip */}
            {canExport && activeRosterExportStats.total > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 pt-2.5">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={activeRosterExportStats.assigned === 0 || busyAction === 'export_r5'}
                    onClick={() => void handleDownloadSingleCabDriverExcel()}
                    title={
                      activeRosterExportStats.assigned === 0
                        ? 'Allocate at least one cab and driver to enable this export'
                        : 'Download styled 3-sheet Excel workbook with cab and driver details'
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    {busyAction === 'export_r5'
                      ? 'Generating Excel...'
                      : 'Download Excel (cab and driver)'}
                  </button>

                  {activeRosterExportStats.unassigned > 0 && (
                    <>
                      <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {activeRosterExportStats.unassigned} routes not assigned
                      </span>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={exportOnlyAssigned}
                          onChange={(e) => setExportOnlyAssigned(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                        />
                        Only assigned routes
                      </label>
                    </>
                  )}
                </div>

                {activeRosterExportStats.assigned === 0 && (
                  <span className="text-xs text-slate-500">
                    Assign at least one cab &amp; driver to enable download.
                  </span>
                )}
              </div>
            )}
          </div>

          {publishMsgReady && publishMsgReady.rosterId === activeRoster.id && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
              <div className="flex items-center gap-2.5">
                <MessageSquare className="h-4 w-4 text-emerald-700 shrink-0" />
                <span>
                  Messages ready: <strong>Drivers ({publishMsgReady.driverCount})</strong>
                  {!isVendorPortal && (
                    <>
                      , <strong>Employees ({publishMsgReady.employeeCount})</strong>
                    </>
                  )}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void openMessagingForRoutes(activeRoster.routes, {
                      includeDriver: true,
                      includeEmployees: !isVendorPortal,
                      title: `Send Roster Messages — ${activeRoster.date}`,
                      subtitle: `${activeClient?.name ?? activeRoster.clientId} · ${activeShift?.name ?? activeRoster.shiftId} (${activeRoster.direction})`,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
                >
                  <Send className="h-3.5 w-3.5" />
                  SEND MESSAGES
                </button>
                <Link
                  to={`/messaging?date=${encodeURIComponent(activeRoster.date)}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  Open Messaging Centre
                </Link>
                <button
                  type="button"
                  onClick={() => setPublishMsgReady(null)}
                  className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Workspace Sub-tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200">
            <div className="flex gap-6 text-sm">
              <button
                type="button"
                onClick={() => setWorkspaceTab('routes')}
                className={`border-b-2 pb-2.5 font-medium ${
                  workspaceTab === 'routes'
                    ? 'border-slate-900 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Routes ({activeRoster.routes.length})
              </button>
              <button
                type="button"
                onClick={() => setWorkspaceTab('allocation')}
                className={`border-b-2 pb-2.5 font-medium flex items-center gap-1.5 ${
                  workspaceTab === 'allocation'
                    ? 'border-slate-900 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Cab Allocation & Fleet Gap
                {fleetGap.totalShortfall > 0 && (
                  <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                    -{fleetGap.totalShortfall}
                  </span>
                )}
              </button>
              {!isVendorPortal && (
                <button
                  type="button"
                  onClick={() => setWorkspaceTab('employees')}
                  className={`border-b-2 pb-2.5 font-medium ${
                    workspaceTab === 'employees'
                      ? 'border-slate-900 text-slate-900'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Employees & Leave/WFH ({rosterAllEmployees.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setWorkspaceTab('billing')}
                className={`border-b-2 pb-2.5 font-medium ${
                  workspaceTab === 'billing'
                    ? 'border-slate-900 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Daily Billing Sheet
              </button>
            </div>

            {workspaceTab === 'routes' && (
              <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5 mb-1.5">
                <button
                  type="button"
                  onClick={() => setRoutesViewMode('list')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                    routesViewMode === 'list'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Table2 className="h-3.5 w-3.5" />
                  List & Drag-Drop
                </button>
                <button
                  type="button"
                  onClick={() => setRoutesViewMode('map')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                    routesViewMode === 'map'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <MapIcon className="h-3.5 w-3.5" />
                  Colour-Coded Map
                </button>
              </div>
            )}
          </div>

          {/* TAB 1: ROUTES */}
          {workspaceTab === 'routes' && (
            <>
              {isMultiTimeRoster && timeBands.length > 0 && (
                <TimeBandsPanel
                  bands={timeBands}
                  bandGaps={bandGaps}
                  direction={activeRoster.direction}
                  bandWidthMin={timeBandWidthMin}
                  selectedBandId={selectedBandId}
                  canMutate={!isVendorPortal && canMutateRoutes}
                  busyAction={busyAction}
                  onSelectBand={setSelectedBandId}
                  onGenerateBand={(bId) => void handleGenerateRoutes(bId)}
                  onToggleLockBand={(bId) => void handleToggleLockBand(bId)}
                />
              )}

              {routesViewMode === 'map' && activeSite ? (
                <RosterMapView
                  routes={visibleRoutes}
                  site={activeSite}
                  direction={activeRoster.direction}
                />
              ) : activeRoster.routes.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-3">
                  <p className="text-sm font-medium text-slate-800">
                    No routes generated for this roster yet.
                  </p>
                  <p className="text-xs text-slate-500">
                    Review the employee list, click &quot;Generate Routes&quot;, or add an extra route manually.
                  </p>
                  {!isVendorPortal && canMutateRoutes && (
                    <button
                      type="button"
                      onClick={openExtraRouteModal}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Create Extra Route
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Guard Route Allocation Summary Panel */}
                  <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Shield className="h-4 w-4 text-emerald-700" />
                        <h3 className="text-sm font-semibold text-slate-900">
                          Guard Allocation & Billing Summary
                        </h3>
                        <span className="text-xs text-slate-500">
                          (Night window {guardRules.nightStartTime}–{guardRules.nightEndTime} ·{' '}
                          {guardRules.guardOccupiesSeat ? 'Guard takes 1 cab seat' : 'No seat deduction'})
                        </span>
                      </div>

                      {!isVendorPortal && canMutateRoutes && (
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700">
                            <input
                              type="checkbox"
                              checked={
                                activeRoster.routes.filter((r) => !r.locked).length > 0 &&
                                activeRoster.routes
                                  .filter((r) => !r.locked)
                                  .every((r) => selectedRouteIds.includes(r.id))
                              }
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedRouteIds(
                                    activeRoster.routes.filter((r) => !r.locked).map((r) => r.id)
                                  );
                                } else {
                                  setSelectedRouteIds([]);
                                }
                              }}
                              className="h-3.5 w-3.5 rounded border-slate-300"
                            />
                            Select All Unlocked
                          </label>
                          <button
                            type="button"
                            disabled={selectedRouteIds.length === 0}
                            onClick={() => handleBulkMarkGuardOnSelected(true)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Tick guard on selected routes ({selectedRouteIds.length})
                          </button>
                          <button
                            type="button"
                            disabled={visibleRoutes.filter((r) => !r.locked).length === 0}
                            onClick={() =>
                              void handleBulkTickGuardRoutes(
                                visibleRoutes,
                                true,
                                selectedBandId ? 'band route(s)' : 'route(s)'
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40"
                          >
                            {selectedBandId ? 'Tick guard on band routes' : 'Tick guard on all routes'}
                          </button>
                          {selectedRouteIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleBulkMarkGuardOnSelected(false)}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Clear Guard
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={openExtraRouteModal}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Extra Route
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
                      <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                        <p className="text-[11px] text-slate-500">Guard Routes</p>
                        <p className="text-base font-bold text-slate-900">
                          {guardSummary.guardRoutesCount} / {activeRoster.routes.length}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                        <p className="text-[11px] text-slate-500">Guards Required</p>
                        <p className="text-base font-bold text-slate-900">
                          {guardSummary.guardsRequiredCount}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                        <p className="text-[11px] text-slate-500">Assigned / Vendor</p>
                        <p className="text-base font-bold text-emerald-700">
                          {guardSummary.guardsAssignedCount}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                        <p className="text-[11px] text-slate-500">Available Compliant</p>
                        <p className="text-base font-bold text-slate-900">
                          {guardSummary.guardsAvailableCount}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                        <p className="text-[11px] text-slate-500">Guard Shortfall</p>
                        <p
                          className={`text-base font-bold ${
                            guardSummary.shortfallCount > 0 ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          {guardSummary.shortfallCount}
                        </p>
                      </div>
                      {(userProfile?.orgType === 'platform' ||
                        userProfile?.orgType === 'client') && (
                        <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                          <p className="text-[11px] text-slate-500">Est. Client Guard ₹</p>
                          <p className="text-base font-bold text-slate-900">
                            ₹{guardSummary.estClientCharge.toLocaleString('en-IN')}
                          </p>
                        </div>
                      )}
                      {(userProfile?.orgType === 'platform' ||
                        userProfile?.orgType === 'vendor') && (
                        <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                          <p className="text-[11px] text-slate-500">Est. Vendor Guard ₹</p>
                          <p className="text-base font-bold text-slate-900">
                            ₹{guardSummary.estVendorCharge.toLocaleString('en-IN')}
                          </p>
                        </div>
                      )}
                      {userProfile?.orgType === 'subvendor' && (
                        <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                          <p className="text-[11px] text-slate-500">Est. Sub-vendor Guard ₹</p>
                          <p className="text-base font-bold text-slate-900">
                            ₹{guardSummary.estSubVendorCharge.toLocaleString('en-IN')}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>

                  {unroutedEmployees.length > 0 && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                      <strong>{unroutedEmployees.length} active employee(s)</strong> are not yet placed in any route (click &quot;Generate Routes&quot; or assign below):{' '}
                      {unroutedEmployees.map((e) => e.name).join(', ')}
                    </div>
                  )}

                  {visibleRoutes.map((route) => {
                    const allocColor =
                      route.allocationStatus === 'Allocated'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : route.allocationStatus === 'Vendor to assign'
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : 'bg-red-50 text-red-700 border-red-200';

                    const guardRequired = Boolean(route.guard?.required || route.escortNeeded);
                    const capacityExceeded = route.seatsUsed > route.usableSeats;
                    const upsizeOption = capacityExceeded
                      ? [...vehicleTypes]
                          .sort((a, b) => a.usableSeats - b.usableSeats)
                          .find((vt) => vt.usableSeats >= route.seatsUsed)
                      : undefined;
                    const spareTargetRoutes = capacityExceeded
                      ? activeRoster.routes.filter(
                          (r2) =>
                            r2.id !== route.id && !r2.locked && r2.seatsUsed < r2.usableSeats
                        )
                      : [];
                    const usedGuardsOnOtherRoutes = new Set(
                      activeRoster.routes
                        .filter((r2) => r2.id !== route.id && r2.guard?.guardId)
                        .map((r2) => r2.guard!.guardId!)
                    );
                    const routeEligibleGuards = eligibleGuards.filter((g) => {
                      if (usedGuardsOnOtherRoutes.has(g.id) && g.id !== route.guard?.guardId) {
                        return false;
                      }
                      if (userProfile?.orgType === 'vendor') {
                        return (
                          g.supplierId === userProfile.orgId ||
                          g.parentVendorId === userProfile.orgId
                        );
                      }
                      if (userProfile?.orgType === 'subvendor') {
                        return g.supplierId === userProfile.orgId;
                      }
                      return true;
                    });
                    const canAssignGuardOnRoute = isVendorPortal
                      ? guardRequired && (canEdit || canApprove)
                      : canMutateRoutes && !route.locked;

                    const routeGuardEstimate =
                      guardRequired && rateCards.length > 0 && activeShift
                        ? computeTripGuardAmounts({
                            tripDate: activeRoster.date,
                            clientId: activeRoster.clientId,
                            siteId: activeRoster.siteId,
                            zoneId: route.primaryZoneId,
                            vehicleTypeId: route.vehicleTypeId,
                            tripType: activeRoster.direction,
                            shift: activeShift,
                            nightShift: route.nightShift,
                            vendorId: route.vendorId,
                            subVendorId: route.subVendorId,
                            guard: route.guard,
                            escortNeeded: route.escortNeeded,
                            rateCards,
                            guardRules,
                            assumeBoardedForEstimate: true,
                          })
                        : null;

                    return (
                      <div
                        key={route.id}
                        onDragOver={(e) => {
                          if (canMutateRoutes && !route.locked && dragState) {
                            e.preventDefault();
                          }
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragState && canMutateRoutes && !route.locked) {
                            handleMoveEmployeeBetweenRoutes(
                              dragState.employeeDocId,
                              dragState.sourceRouteId,
                              route.id
                            );
                            setDragState(null);
                          }
                        }}
                        className={`rounded-xl border bg-white overflow-hidden transition-colors ${
                          route.locked
                            ? 'border-amber-300'
                            : dragState && dragState.sourceRouteId !== route.id
                            ? 'border-teal-300 ring-1 ring-teal-200'
                            : 'border-slate-200'
                        }`}
                      >
                        {/* Route Header */}
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-4 py-3">
                          <div className="flex flex-wrap items-center gap-2.5">
                            {!isVendorPortal && canMutateRoutes && !route.locked && (
                              <input
                                type="checkbox"
                                checked={selectedRouteIds.includes(route.id)}
                                onChange={(e) =>
                                  setSelectedRouteIds((prev) =>
                                    e.target.checked
                                      ? [...prev, route.id]
                                      : prev.filter((id) => id !== route.id)
                                  )
                                }
                                title="Select route for bulk Guard marking"
                                className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                              />
                            )}
                            <span className="font-mono text-sm font-bold text-slate-900">
                              {route.code}
                            </span>
                            {route.isClubbed && (
                              <span className="rounded bg-teal-100 px-2 py-0.5 text-[11px] font-semibold text-teal-800">
                                Clubbed ({route.originalZoneIds.length} zone
                                {route.originalZoneIds.length > 1 ? 's' : ''})
                              </span>
                            )}
                            {guardRequired && (
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                                <ShieldCheck className="h-3 w-3" />
                                {route.guard?.assignmentMode === 'NAMED_GUARD' &&
                                route.guard.guardName
                                  ? `Guard · ${route.guard.guardName}`
                                  : route.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'
                                  ? 'Guard · Vendor to assign'
                                  : route.guard?.assignmentMode === 'TICKED'
                                  ? 'Guard · Client requested'
                                  : 'Guard on board'}
                              </span>
                            )}
                            <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${allocColor}`}>
                              {route.allocationStatus}
                              {route.vehicleRegNo ? ` · ${route.vehicleRegNo}` : ''}
                              {route.vendorId && !route.vehicleRegNo
                                ? ` · ${vendorNamesById[route.vendorId] ?? route.vendorId}`
                                : ''}
                            </span>
                            <span
                              className={`text-xs ${
                                capacityExceeded ? 'font-bold text-red-700' : 'text-slate-600'
                              }`}
                            >
                              {route.seatsUsed}/{route.usableSeats} seats · {route.totalKm} km ·{' '}
                              {route.totalDurationMin} min
                              {(() => {
                                const detourSum = calculateRouteBillingDistance(
                                  route.stops,
                                  activeRoster.direction
                                );
                                if (detourSum.billingKm === null) return null;
                                return (
                                  <span
                                    title={`Official billing basis (${
                                      activeRoster.direction === 'DROP' ? 'from' : 'to'
                                    } ${DETOUR_BILLING_ORIGIN.address})`}
                                    className="ml-1.5 inline-flex items-center rounded bg-teal-50 px-1.5 py-0.5 text-[11px] font-semibold text-teal-800"
                                  >
                                    Billing: {detourSum.billingKm.toFixed(2)} km
                                  </span>
                                );
                              })()}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {route.driverId && (
                              <button
                                type="button"
                                onClick={() =>
                                  void openMessagingForRoutes([route], {
                                    includeDriver: true,
                                    includeEmployees: false,
                                    title: `Message Driver — ${route.code}`,
                                    subtitle: `${route.driverName || 'Driver'} · ${route.vehicleRegNo || 'Unassigned'}`,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                              >
                                <MessageCircle className="h-3.5 w-3.5" />
                                Msg Driver
                              </button>
                            )}
                            {!isVendorPortal && route.stops.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  void openMessagingForRoutes([route], {
                                    includeDriver: false,
                                    includeEmployees: true,
                                    title: `Message Employees — ${route.code}`,
                                    subtitle: `${route.stops.length} passenger(s) · ${route.vehicleRegNo || 'Cab pending'}`,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                              >
                                <MessageSquare className="h-3.5 w-3.5" />
                                Msg Employees
                              </button>
                            )}
                            {!isVendorPortal && canMutateRoutes && (
                              <>
                                <select
                                  value={route.vehicleTypeId}
                                  disabled={route.locked}
                                  onChange={(e) =>
                                    handleChangeRouteVehicleType(route.id, e.target.value)
                                  }
                                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 disabled:opacity-50"
                                >
                                  {vehicleTypes.map((vt) => (
                                    <option key={vt.id} value={vt.id}>
                                      {vt.name} ({vt.usableSeats} seats)
                                    </option>
                                  ))}
                                </select>

                                {!route.locked && route.stops.length >= 2 && (
                                  <button
                                    type="button"
                                    onClick={() => openSplitRouteModal(route)}
                                    title="Split this route into two routes"
                                    className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-1 text-xs font-medium text-indigo-800 hover:bg-indigo-100"
                                  >
                                    <Scissors className="h-3.5 w-3.5" />
                                    Split
                                  </button>
                                )}

                                {!route.locked && route.stops.length === 0 && (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteEmptyRoute(route.id)}
                                    title="Remove empty route"
                                    className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    Remove
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => handleToggleRouteLock(route.id)}
                                  className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-medium ${
                                    route.locked
                                      ? 'border-amber-400 bg-amber-50 text-amber-800'
                                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  {route.locked ? (
                                    <>
                                      <Lock className="h-3.5 w-3.5" /> Locked
                                    </>
                                  ) : (
                                    <>
                                      <Unlock className="h-3.5 w-3.5" /> Lock
                                    </>
                                  )}
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Capacity Exceeded Banner with 1-click Upsize or Move Employee */}
                        {capacityExceeded && canMutateRoutes && !route.locked && (
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800">
                            <span className="font-medium">
                              Cab capacity exceeded ({route.seatsUsed}/{route.usableSeats} seats
                              {guardRequired && guardRules.guardOccupiesSeat
                                ? ' including 1 Guard seat'
                                : ''}
                              ). Move an employee or upsize the vehicle:
                            </span>
                            <div className="flex flex-wrap items-center gap-2">
                              {upsizeOption && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleChangeRouteVehicleType(route.id, upsizeOption.id)
                                  }
                                  className="inline-flex items-center gap-1 rounded bg-red-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-800"
                                >
                                  <ArrowUpCircle className="h-3.5 w-3.5" />
                                  Upsize to {upsizeOption.name} ({upsizeOption.usableSeats} seats)
                                </button>
                              )}
                              {spareTargetRoutes.length > 0 && route.stops.length > 0 && (
                                <select
                                  value=""
                                  onChange={(e) => {
                                    if (e.target.value) {
                                      const lastStop = route.stops[route.stops.length - 1];
                                      handleMoveEmployeeBetweenRoutes(
                                        lastStop.employeeDocId,
                                        route.id,
                                        e.target.value
                                      );
                                    }
                                  }}
                                  className="rounded border border-red-300 bg-white px-2 py-1 text-[11px] font-medium text-red-800"
                                >
                                  <option value="">
                                    Move {route.stops[route.stops.length - 1].employeeName} to...
                                  </option>
                                  {spareTargetRoutes.map((r2) => (
                                    <option key={r2.id} value={r2.id}>
                                      {r2.code} ({r2.seatsUsed}/{r2.usableSeats} seats)
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                          </div>
                        )}

                        {route.safetyWarnings.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 border-b border-red-100 bg-red-50/70 px-4 py-2 text-xs font-medium text-red-700">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span>{route.safetyWarnings.join(' · ')}</span>
                          </div>
                        )}

                        {/* Guard Allocation & Stop Details Bar */}
                        {(guardRequired || (!isVendorPortal && canMutateRoutes && !route.locked)) && (
                          <div className="border-b border-emerald-100 bg-emerald-50/40 px-4 py-2.5 text-xs space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-3">
                                {!isVendorPortal && canMutateRoutes && !route.locked ? (
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-slate-900">
                                    <input
                                      type="checkbox"
                                      checked={guardRequired}
                                      onChange={(e) =>
                                        handleToggleRouteGuardRequired(route, e.target.checked)
                                      }
                                      className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                                    />
                                    Guard (client requested)
                                  </label>
                                ) : (
                                  <span className="font-semibold text-emerald-900">
                                    Guard (client requested)
                                  </span>
                                )}

                                {!guardRequired &&
                                  guardRules.showGuardAdvisory !== false &&
                                  route.guard?.advisoryReason && (
                                    <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                                      <AlertTriangle className="h-3 w-3 shrink-0" />
                                      Advisory: {route.guard.advisoryReason}
                                    </span>
                                  )}

                                {guardRequired && route.guard?.autoRequiredReason && (
                                  <span className="rounded bg-white px-2 py-0.5 text-[11px] text-slate-600 border border-emerald-200">
                                    {route.guard.autoRequiredReason === 'Manual'
                                      ? 'Client requested'
                                      : `Rule: ${route.guard.autoRequiredReason}`}
                                  </span>
                                )}

                                {guardRequired && !isVendorPortal && canMutateRoutes && !route.locked && (
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
                                    <input
                                      type="checkbox"
                                      checked={route.guard?.chargeable !== false}
                                      onChange={(e) =>
                                        handlePatchRouteGuardMeta(route, {
                                          chargeable: e.target.checked,
                                        })
                                      }
                                      className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                                    />
                                    Chargeable
                                  </label>
                                )}

                                {guardRequired && routeGuardEstimate && routeGuardEstimate.eligibleForBilling && (
                                  <span className="text-[11px] font-medium text-emerald-800">
                                    {(userProfile?.orgType === 'platform' ||
                                      userProfile?.orgType === 'client') &&
                                      `Client: ₹${routeGuardEstimate.clientGuardAmount} `}
                                    {(userProfile?.orgType === 'platform' ||
                                      userProfile?.orgType === 'vendor') &&
                                      `Vendor: ₹${routeGuardEstimate.vendorGuardAmount}`}
                                  </span>
                                )}
                              </div>

                              {guardRequired &&
                                route.guard?.assignmentMode === 'NAMED_GUARD' &&
                                route.guard.guardId &&
                                canAssignGuardOnRoute && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReplaceGuardModal({
                                        routeId: route.id,
                                        routeCode: route.code,
                                        currentGuardId: route.guard?.guardId ?? null,
                                        currentGuardName: route.guard?.guardName ?? null,
                                      });
                                      setReplaceGuardNewId('');
                                      setReplaceGuardReason('');
                                    }}
                                    className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                                  >
                                    <RefreshCw className="h-3 w-3" />
                                    Replace Guard
                                  </button>
                                )}
                            </div>

                            {guardRequired && (
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
                                <label className="flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700">
                                  <input
                                    type="checkbox"
                                    disabled={!canAssignGuardOnRoute}
                                    checked={route.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'}
                                    onChange={(e) =>
                                      handleToggleVendorAssignGuard(route, e.target.checked)
                                    }
                                    className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                                  />
                                  Guard on board – vendor to assign
                                </label>

                                {route.guard?.assignmentMode !== 'VENDOR_TO_ASSIGN' && (
                                  <select
                                    disabled={!canAssignGuardOnRoute}
                                    value={route.guard?.guardId ?? ''}
                                    onChange={(e) => handleAssignNamedGuard(route, e.target.value)}
                                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 disabled:bg-slate-50"
                                  >
                                    <option value="">— Assign Compliant Guard —</option>
                                    {route.guard?.guardId &&
                                      !routeEligibleGuards.some(
                                        (g) => g.id === route.guard?.guardId
                                      ) && (
                                        <option value={route.guard.guardId}>
                                          {route.guard.guardName} ({route.guard.guardPhone || 'Assigned'})
                                        </option>
                                      )}
                                    {routeEligibleGuards.map((g) => (
                                      <option key={g.id} value={g.id}>
                                        {g.name} ({g.suppliedBy} · {g.phone})
                                      </option>
                                    ))}
                                  </select>
                                )}

                                <input
                                  type="text"
                                  disabled={!canAssignGuardOnRoute}
                                  defaultValue={route.guard?.pickupPoint ?? ''}
                                  onBlur={(e) => {
                                    if (e.target.value !== (route.guard?.pickupPoint ?? '')) {
                                      handlePatchRouteGuardMeta(route, {
                                        pickupPoint: e.target.value,
                                      });
                                    }
                                  }}
                                  placeholder="Guard pickup point"
                                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 disabled:bg-slate-50"
                                />

                                <input
                                  type="time"
                                  disabled={!canAssignGuardOnRoute}
                                  defaultValue={route.guard?.pickupTime ?? ''}
                                  onBlur={(e) => {
                                    if (e.target.value !== (route.guard?.pickupTime ?? '')) {
                                      handlePatchRouteGuardMeta(route, {
                                        pickupTime: e.target.value,
                                      });
                                    }
                                  }}
                                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 disabled:bg-slate-50"
                                />

                                <input
                                  type="text"
                                  disabled={!canAssignGuardOnRoute}
                                  defaultValue={route.guard?.remark ?? ''}
                                  onBlur={(e) => {
                                    if (e.target.value !== (route.guard?.remark ?? '')) {
                                      handlePatchRouteGuardMeta(route, { remark: e.target.value });
                                    }
                                  }}
                                  placeholder="Guard remark (optional)"
                                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 disabled:bg-slate-50"
                                />
                              </div>
                            )}
                          </div>
                        )}

                        {/* Stops Table */}
                        <div className="overflow-x-auto">
                          <table className="min-w-full divide-y divide-slate-100 text-xs">
                            <thead>
                              <tr className="text-left font-semibold uppercase tracking-wider text-slate-500">
                                <th className="py-2 pl-4 pr-2 w-10">#</th>
                                <th className="py-2 pr-3">Time</th>
                                <th className="py-2 pr-3">Employee</th>
                                <th className="py-2 pr-3">Gender</th>
                                <th className="py-2 pr-3">Zone</th>
                                <th className="py-2 pr-3">Pickup / Drop Point</th>
                                <th
                                  className="py-2 pr-3"
                                  title={`Distance ${
                                    activeRoster.direction === 'DROP' ? 'from' : 'to'
                                  } ${DETOUR_BILLING_ORIGIN.address} (official billing basis)`}
                                >
                                  Distance (km)
                                </th>
                                <th className="py-2 pr-3">Detour</th>
                                {canMutateRoutes && !route.locked && (
                                  <th className="py-2 pr-4 text-right">Move Route</th>
                                )}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {guardRequired && (
                                <tr className="bg-emerald-50/70">
                                  <td className="py-2 pl-4 pr-2 font-bold text-emerald-800">
                                    GUARD
                                  </td>
                                  <td className="py-2 pr-3 font-mono font-semibold text-emerald-900">
                                    {route.guard?.pickupTime || '—'}
                                  </td>
                                  <td className="py-2 pr-3">
                                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-900">
                                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                                      {route.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'
                                        ? 'Guard on board (Vendor to assign)'
                                        : route.guard?.guardName || 'Guard Required (Unassigned)'}
                                    </span>
                                    {route.guard?.guardPhone && (
                                      <span className="ml-1.5 text-emerald-700">
                                        ({route.guard.guardPhone})
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2 pr-3 font-medium text-emerald-800">Guard</td>
                                  <td className="py-2 pr-3 text-emerald-800">GUARD STOP</td>
                                  <td className="py-2 pr-3 text-emerald-900 max-w-xs truncate">
                                    {route.guard?.pickupPoint || '—'}
                                  </td>
                                  <td className="py-2 pr-3 text-emerald-700">—</td>
                                  <td className="py-2 pr-3 text-emerald-700">
                                    {route.guard?.chargeable === false ? 'Non-billable' : '1 seat'}
                                  </td>
                                  {canMutateRoutes && !route.locked && <td className="py-2 pr-4" />}
                                </tr>
                              )}
                              {route.stops.map((stop, stopIdx) => {
                                const stopKey = `${route.id}_${stop.employeeDocId}`;
                                const isDragOver =
                                  dragOverStopKey === stopKey &&
                                  dragState?.sourceRouteId === route.id &&
                                  dragState.employeeDocId !== stop.employeeDocId;
                                return (
                                <tr
                                  key={stop.employeeDocId}
                                  draggable={canMutateRoutes && !route.locked}
                                  onDragStart={() =>
                                    setDragState({
                                      employeeDocId: stop.employeeDocId,
                                      sourceRouteId: route.id,
                                    })
                                  }
                                  onDragOver={(e) => {
                                    if (
                                      canMutateRoutes &&
                                      !route.locked &&
                                      dragState &&
                                      dragState.sourceRouteId === route.id &&
                                      dragState.employeeDocId !== stop.employeeDocId
                                    ) {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      setDragOverStopKey(stopKey);
                                    }
                                  }}
                                  onDragLeave={() => {
                                    if (dragOverStopKey === stopKey) setDragOverStopKey(null);
                                  }}
                                  onDrop={(e) => {
                                    if (
                                      canMutateRoutes &&
                                      !route.locked &&
                                      dragState &&
                                      dragState.sourceRouteId === route.id &&
                                      dragState.employeeDocId !== stop.employeeDocId
                                    ) {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      const fromIdx = route.stops.findIndex(
                                        (s) => s.employeeDocId === dragState.employeeDocId
                                      );
                                      setDragOverStopKey(null);
                                      setDragState(null);
                                      if (fromIdx >= 0) {
                                        void handleReorderStopInRoute(route.id, fromIdx, stopIdx);
                                      }
                                    }
                                  }}
                                  onDragEnd={() => {
                                    setDragOverStopKey(null);
                                    setDragState(null);
                                  }}
                                  className={
                                    isDragOver
                                      ? 'bg-teal-50/80 ring-1 ring-inset ring-teal-400'
                                      : canMutateRoutes && !route.locked
                                      ? 'cursor-grab hover:bg-slate-50'
                                      : ''
                                  }
                                >
                                  <td className="py-2 pl-4 pr-2 font-semibold text-slate-700">
                                    <div className="flex items-center gap-1">
                                      {canMutateRoutes && !route.locked && (
                                        <GripVertical className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                                      )}
                                      <span className="w-4 text-center">{stop.sequence}</span>
                                      {canMutateRoutes && !route.locked && route.stops.length >= 2 && (
                                        <div className="flex flex-col -my-1 ml-0.5">
                                          <button
                                            type="button"
                                            disabled={stopIdx === 0}
                                            title="Move stop earlier"
                                            onClick={() =>
                                              void handleReorderStopInRoute(
                                                route.id,
                                                stopIdx,
                                                stopIdx - 1
                                              )
                                            }
                                            className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-800 disabled:opacity-25 disabled:hover:bg-transparent"
                                          >
                                            <ArrowUp className="h-3 w-3" />
                                          </button>
                                          <button
                                            type="button"
                                            disabled={stopIdx === route.stops.length - 1}
                                            title="Move stop later"
                                            onClick={() =>
                                              void handleReorderStopInRoute(
                                                route.id,
                                                stopIdx,
                                                stopIdx + 1
                                              )
                                            }
                                            className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-800 disabled:opacity-25 disabled:hover:bg-transparent"
                                          >
                                            <ArrowDown className="h-3 w-3" />
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-2 pr-3 font-mono font-semibold text-slate-900">
                                    <div>{stop.plannedTime}</div>
                                    <div className="text-[10px] font-sans font-semibold text-slate-500">
                                      {activeRoster.direction === 'PICKUP' ? 'Login' : 'Logout'}
                                      {uploadedRowByEmpDocId.get(stop.employeeDocId)?.shiftTime
                                        ? ` · ${uploadedRowByEmpDocId.get(stop.employeeDocId)?.shiftTime}`
                                        : ''}
                                    </div>
                                  </td>
                                  <td className="py-2 pr-3">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-medium text-slate-900">
                                        {stop.employeeName}
                                      </span>
                                      <span className="text-slate-400">({stop.employeeId})</span>
                                      {!isVendorPortal && (
                                        <button
                                          type="button"
                                          title={`Send WhatsApp cab details to ${stop.employeeName}`}
                                          onClick={() =>
                                            void openMessagingForRoutes([route], {
                                              includeDriver: false,
                                              includeEmployees: true,
                                              onlyEmployeeDocIds: new Set([stop.employeeDocId]),
                                              title: `Message ${stop.employeeName}`,
                                              subtitle: `${route.code} · Stop #${stop.sequence} (${stop.plannedTime})`,
                                              quickSingleWhatsApp: true,
                                            })
                                          }
                                          className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 p-1 text-emerald-700 hover:bg-emerald-100"
                                        >
                                          <MessageCircle className="h-3 w-3" />
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-2 pr-3 text-slate-600">{stop.gender}</td>
                                  <td className="py-2 pr-3 text-slate-700">
                                    <div>{stop.zoneName}</div>
                                    {!isVendorPortal && zoneMissingRateMap.get(stop.zoneId) && (
                                      <span
                                        title={zoneMissingRateMap.get(stop.zoneId) ?? ''}
                                        className="inline-block rounded bg-amber-100 px-1 py-0.5 text-[9px] font-semibold text-amber-800"
                                      >
                                        No rate
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2 pr-3 text-slate-600 max-w-xs truncate">
                                    {stop.address}
                                  </td>
                                  <td className="py-2 pr-3 whitespace-nowrap">
                                    {(() => {
                                      const distRes =
                                        typeof stop.detourOriginKm === 'number' &&
                                        Number.isFinite(stop.detourOriginKm)
                                          ? {
                                              km: stop.detourOriginKm,
                                              method: stop.distanceMethod ?? 'HAVERSINE_ROAD',
                                            }
                                          : calculateDetourDistanceKm(stop, activeRoster.direction);
                                      if (distRes.km === null) {
                                        return (
                                          <span
                                            title="Missing GPS coordinates for stop"
                                            className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                                          >
                                            No GPS
                                          </span>
                                        );
                                      }
                                      return (
                                        <span
                                          title={`${distRes.km.toFixed(2)} km ${
                                            activeRoster.direction === 'DROP' ? 'from' : 'to'
                                          } ${DETOUR_BILLING_ORIGIN.address} (${
                                            distRes.method === 'GOOGLE_MATRIX'
                                              ? 'Google Route Matrix'
                                              : 'Haversine × 1.28'
                                          })`}
                                          className="font-mono font-semibold text-teal-800"
                                        >
                                          {distRes.km.toFixed(2)} km
                                        </span>
                                      );
                                    })()}
                                  </td>
                                  <td className="py-2 pr-3">
                                    <span
                                      className={
                                        stop.detourMin > activeConfig.maxDetourMin
                                          ? 'font-semibold text-red-600'
                                          : 'text-slate-600'
                                      }
                                    >
                                      +{stop.detourMin}m ({stop.detourKm}km)
                                    </span>
                                  </td>
                                  {canMutateRoutes && !route.locked && (
                                    <td className="py-2 pr-4 text-right">
                                      <select
                                        value=""
                                        onChange={(e) => {
                                          if (e.target.value === '__NEW_ROUTE__') {
                                            void executeSplitRoute(route, [stop.employeeDocId]);
                                          } else if (e.target.value) {
                                            handleMoveEmployeeBetweenRoutes(
                                              stop.employeeDocId,
                                              route.id,
                                              e.target.value
                                            );
                                          }
                                        }}
                                        className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] text-slate-700"
                                      >
                                        <option value="">Move to...</option>
                                        {route.stops.length >= 2 && (
                                          <option value="__NEW_ROUTE__">+ Split to new route</option>
                                        )}
                                        {activeRoster.routes
                                          .filter((r2) => r2.id !== route.id && !r2.locked)
                                          .map((r2) => (
                                            <option key={r2.id} value={r2.id}>
                                              {r2.code} ({r2.seatsUsed}/{r2.usableSeats})
                                            </option>
                                          ))}
                                      </select>
                                    </td>
                                  )}
                                </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* TAB 2: CAB ALLOCATION & FLEET GAP */}
          {workspaceTab === 'allocation' && (
            <RosterAllocationPanel
              currentUser={userProfile!}
              routes={activeRoster.routes}
              fleetGap={fleetGap}
              vendors={vendors}
              eligibleVehicles={eligibleVehicles}
              allVehicles={vehicles}
              vehicleTypes={vehicleTypes}
              busyVehicleIds={busyVehicleIds}
              eligibleDrivers={eligibleDrivers}
              allDrivers={drivers}
              zones={zones}
              direction={activeRoster.direction}
              canEditAllocation={
                isVendorPortal
                  ? canEdit || canApprove
                  : canMutateRoutes
              }
              onUpdateRouteAllocation={handleUpdateRouteAllocation}
              onOpenClubbing={() => setClubbingModalOpen(true)}
              onShortfallAction={handleShortfallAction}
              guardMode={guardRules.guardMode ?? 'MANUAL'}
              guardOccupiesSeat={Boolean(guardRules.guardOccupiesSeat)}
              showGuardAdvisory={guardRules.showGuardAdvisory !== false}
              onToggleRouteGuard={handleToggleRouteGuardRequired}
            />
          )}

          {/* TAB 3: EMPLOYEES & LEAVE/WFH */}
          {workspaceTab === 'employees' && !isVendorPortal && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    type="text"
                    value={empSearch}
                    onChange={(e) => setEmpSearch(e.target.value)}
                    placeholder="Search roster employees..."
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm w-60"
                  />
                  {!isPublishedLocked && canEdit && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                      <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                      Replace via Daily Excel
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        onChange={handleAppendDailyExcel}
                        className="hidden"
                      />
                    </label>
                  )}
                </div>

                {!isPublishedLocked && canEdit && (
                  <div className="flex items-center gap-2">
                    <select
                      value={manualEmpAddId}
                      onChange={(e) => setManualEmpAddId(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs max-w-[240px]"
                    >
                      <option value="">+ Add employee from master...</option>
                      {clientEmployees
                        .filter(
                          (e) => !rosterAllEmployees.some((re) => re.id === e.id)
                        )
                        .map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.name} ({e.employeeId})
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={!manualEmpAddId}
                      onClick={handleAddManualEmployee}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  </div>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead>
                    <tr className="text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-3">Employee</th>
                      <th className="py-2 pr-3">Login/Logout &amp; Time</th>
                      <th className="py-2 pr-3">Gender</th>
                      <th className="py-2 pr-3">Zone</th>
                      <th className="py-2 pr-3">Address / Landmark</th>
                      <th className="py-2 pr-3">Attendance / Exclusion</th>
                      {!isPublishedLocked && canEdit && (
                        <th className="py-2 text-right">Remove</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {rosterAllEmployees
                      .filter((e) => {
                        const q = empSearch.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          e.name.toLowerCase().includes(q) ||
                          e.employeeId.toLowerCase().includes(q) ||
                          e.homeAddress.toLowerCase().includes(q)
                        );
                      })
                      .map((emp) => {
                        const excl = excludedMap.get(emp.id);
                        const upRow = uploadedRowByEmpDocId.get(emp.id);
                        const dirLabel =
                          (upRow?.direction ?? activeRoster.direction) === 'PICKUP'
                            ? 'Login'
                            : 'Logout';
                        const timeLabel =
                          upRow?.shiftTime || emp.lastShiftTime || '—';
                        const rateWarn = zoneMissingRateMap.get(emp.zoneId);
                        return (
                          <tr key={emp.id} className={excl ? 'bg-slate-50/80 opacity-75' : ''}>
                            <td className="py-2.5 pr-3">
                              <span className="font-semibold text-slate-900">{emp.name}</span>
                              <span className="ml-1.5 text-slate-400">({emp.employeeId})</span>
                            </td>
                            <td className="py-2.5 pr-3 whitespace-nowrap">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  dirLabel === 'Login'
                                    ? 'bg-sky-50 text-sky-700'
                                    : 'bg-indigo-50 text-indigo-700'
                                }`}
                              >
                                {dirLabel}
                              </span>
                              <span className="ml-1.5 font-mono text-slate-700">
                                {timeLabel}
                              </span>
                            </td>
                            <td className="py-2.5 pr-3 text-slate-600">{emp.gender}</td>
                            <td className="py-2.5 pr-3 text-slate-700">
                              <div>{zonesById.get(emp.zoneId)?.name ?? emp.zoneId}</div>
                              {!isVendorPortal && rateWarn && (
                                <span
                                  title={rateWarn}
                                  className="inline-block rounded bg-amber-100 px-1 py-0.5 text-[9px] font-semibold text-amber-800"
                                >
                                  No rate
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-600 max-w-xs truncate">
                              {upRow?.address || emp.pickupPoint || emp.homeAddress || (
                                <span className="text-amber-700 font-medium">Address missing</span>
                              )}
                            </td>
                            <td className="py-2.5 pr-3">
                              <select
                                disabled={isPublishedLocked || !canEdit}
                                value={excl ?? 'ACTIVE'}
                                onChange={(e) =>
                                  handleToggleExclusion(
                                    emp,
                                    e.target.value as RosterExclusionReason | 'ACTIVE'
                                  )
                                }
                                className={`rounded border px-2 py-1 text-xs font-medium ${
                                  excl
                                    ? 'border-amber-300 bg-amber-50 text-amber-800'
                                    : 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                }`}
                              >
                                <option value="ACTIVE">Present (Include)</option>
                                <option value="Leave">On Leave (Exclude)</option>
                                <option value="WFH">WFH (Exclude)</option>
                              </select>
                            </td>
                            {!isPublishedLocked && canEdit && (
                              <td className="py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveRosterEmployee(emp.id)}
                                  className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                  title="Remove from roster"
                                >
                                  <UserMinus className="h-4 w-4" />
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: DAILY BILLING SHEET */}
          {workspaceTab === 'billing' && userProfile && (
            <DailyBillingSheetPanel
              activeRoster={activeRoster}
              dateRosters={filteredRosters}
              rateCards={rateCards}
              clients={clients}
              vendors={vendors}
              vehicles={vehicles}
              zones={zones}
              shifts={shifts}
              vehicleTypes={vehicleTypes}
              guardRules={guardRules}
              userProfile={userProfile}
              onExported={(msg) =>
                showToast({
                  title: msg,
                  variant: 'success',
                })
              }
            />
          )}
        </>
      )}

      {/* Create Roster Modal */}
      <RosterCreateModal
        open={createModalOpen}
        onClose={() => {
          setCreateModalOpen(false);
          setRecreatePrefill(null);
        }}
        clients={clients}
        sites={sites}
        shifts={shifts}
        employees={employees}
        defaultClientId={filterClientId || activeRoster?.clientId || clients[0]?.id || ''}
        prefill={recreatePrefill}
        onCreate={async (payload) => {
          await handleCreateRosters(payload);
          setRecreatePrefill(null);
        }}
      />

      {/* Step R3: Create from Master Modal */}
      {!isVendorPortal && userProfile?.uid && (
        <CreateFromMasterModal
          open={createFromMasterOpen}
          actorUid={userProfile.uid}
          clients={clients}
          sites={sites}
          zones={zones}
          shifts={shifts}
          employees={employees}
          rateCards={rateCards}
          defaultClientId={filterClientId || activeRoster?.clientId || clients[0]?.id || ''}
          defaultDate={filterDate || ''}
          prefill={recreatePrefill}
          onClose={() => {
            setCreateFromMasterOpen(false);
            setRecreatePrefill(null);
          }}
          onCreated={({ date: createdDate, rosterIds, message }) => {
            setCreateFromMasterOpen(false);
            setRecreatePrefill(null);
            setFilterDate(createdDate);
            if (rosterIds[0]) setSelectedRosterId(rosterIds[0]);
            showToast({
              variant: 'success',
              title: 'Daily roster(s) ready',
              description: message,
            });
            void loadWorkspace();
          }}
        />
      )}

      {/* Delete / Delete & Re-create Roster Modal */}
      {deleteModalState && userProfile?.uid && (
        <DeleteRosterModal
          open={Boolean(deleteModalState)}
          mode={deleteModalState.mode}
          actorUid={userProfile.uid}
          allRosters={rosters}
          initialRosters={deleteModalState.initialRosters}
          clients={clients}
          sites={sites}
          defaultDate={filterDate || activeRoster?.date || new Date().toISOString().slice(0, 10)}
          defaultClientId={filterClientId || activeRoster?.clientId || ''}
          onClose={() => setDeleteModalState(null)}
          onEditWithReason={(r) => {
            setSelectedRosterId(r.id);
            setControlledEditModalOpen(true);
          }}
          onDeleted={({ mode, deleted, blocked, recreateSourceRoster }) => {
            const deletedIds = new Set(deleted.map((d) => d.rosterId));
            const deletedTripIds = new Set(deleted.flatMap((d) => d.deletedTripIds));
            setDeleteModalState(null);
            setSelectedDeleteRosterIds((prev) => prev.filter((id) => !deletedIds.has(id)));
            setRosters((prev) => prev.filter((r) => !deletedIds.has(r.id)));
            setSameDateTrips((prev) =>
              prev.filter((t) => !deletedIds.has(t.rosterId) && !deletedTripIds.has(t.id))
            );
            if (deletedIds.has(selectedRosterId)) {
              setSelectedRosterId('');
            }
            const totalTrips = deleted.reduce((s, d) => s + d.deletedTripIds.length, 0);
            if (deleted.length > 0) {
              showToast({
                title: `Deleted ${deleted.length} roster(s)`,
                description:
                  blocked.length > 0
                    ? `Removed ${totalTrips} unstarted trip(s) and freed assigned fleet. ${blocked.length} blocked roster(s) were skipped.`
                    : `Removed ${totalTrips} unstarted trip(s) and freed assigned vehicles, drivers, and guards.`,
                variant: blocked.length > 0 ? 'warning' : 'success',
              });
            } else if (blocked.length > 0) {
              showToast({
                title: 'No rosters were deleted',
                description: blocked[0].reason,
                variant: 'error',
              });
            }
            if (mode === 'recreate' && recreateSourceRoster && deleted.length > 0) {
              const prefill = buildRosterRecreatePrefill(recreateSourceRoster, employeesByDocId);
              setRecreatePrefill(prefill);
              if (prefill.shiftMode === 'MULTI' || recreateSourceRoster.employeeSource === 'MASTER') {
                setCreateFromMasterOpen(true);
              } else {
                setCreateModalOpen(true);
              }
            }
          }}
        />
      )}

      {/* Clubbing Modal */}
      {activeRoster && activeSite && activeShift && userProfile?.uid && (
        <RosterClubbingModal
          open={clubbingModalOpen}
          onClose={() => setClubbingModalOpen(false)}
          routes={activeRoster.routes}
          clubHistory={activeRoster.clubHistory ?? []}
          fleetGap={fleetGap}
          employeesByDocId={employeesByDocId}
          site={activeSite}
          shift={activeShift}
          direction={activeRoster.direction}
          vehicleTypes={vehicleTypes}
          zones={zones}
          config={activeConfig}
          eligibleVehicles={eligibleVehicles}
          clientId={activeRoster.clientId}
          tripDate={activeRoster.date}
          rateCards={rateCards}
          userOrgType={userProfile.orgType}
          actorUid={userProfile.uid}
          onApplyClubbing={handleApplyClubbing}
          onUndoClubbing={handleUndoClubbing}
        />
      )}

      {/* Replace Guard Modal (Mandatory Reason + Audit Log) */}
      {replaceGuardModal && activeRoster && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center gap-2.5 text-amber-700">
              <RefreshCw className="h-5 w-5" />
              <h3 className="font-display text-lg font-bold text-slate-900">
                Replace Guard · {replaceGuardModal.routeCode}
              </h3>
            </div>
            <p className="text-xs text-slate-600">
              Current guard:{' '}
              <strong>{replaceGuardModal.currentGuardName || 'Unassigned'}</strong>. Select a
              compliant replacement guard and provide a mandatory audit reason.
            </p>
            <label className="block text-xs font-medium text-slate-700">
              Replacement Compliant Guard *
              <select
                value={replaceGuardNewId}
                onChange={(e) => setReplaceGuardNewId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="">— Select Replacement Guard —</option>
                {eligibleGuards
                  .filter((g) => {
                    if (g.id === replaceGuardModal.currentGuardId) return false;
                    if (userProfile?.orgType === 'vendor') {
                      return (
                        g.supplierId === userProfile.orgId ||
                        g.parentVendorId === userProfile.orgId
                      );
                    }
                    if (userProfile?.orgType === 'subvendor') {
                      return g.supplierId === userProfile.orgId;
                    }
                    return true;
                  })
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.suppliedBy} · {g.phone})
                    </option>
                  ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Mandatory Replacement Reason *
              <textarea
                rows={3}
                value={replaceGuardReason}
                onChange={(e) => setReplaceGuardReason(e.target.value)}
                placeholder="e.g. Original guard reported unwell; replaced with standby security guard..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </label>
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setReplaceGuardModal(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!replaceGuardNewId || replaceGuardReason.trim().length < 5}
                onClick={handleConfirmReplaceGuard}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
              >
                Confirm Guard Replacement
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Publish Confirmation Modal */}
      {publishConfirmOpen && activeRoster && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center gap-2.5 text-emerald-700">
              <CheckCircle2 className="h-5 w-5" />
              <h3 className="font-display text-lg font-bold text-slate-900">
                Publish Roster & Create Trips
              </h3>
            </div>
            <p className="text-sm text-slate-600">
              Publishing locks this roster and creates{' '}
              <strong>{activeRoster.routes.length}</strong> operational trip(s) for{' '}
              <strong>{activeRoster.date}</strong>. Assigned vendors will receive instant portal notifications.
            </p>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 space-y-1">
              <div>
                • Allocated routes: <strong>{fleetGap.totalAllocated}</strong> /{' '}
                {activeRoster.routes.length}
              </div>
              <div>
                • Guard-mandated routes:{' '}
                <strong>{guardSummary.guardRoutesCount}</strong> ({guardSummary.guardsAssignedCount}{' '}
                assigned / vendor-assigned)
              </div>
              {guardSummary.shortfallCount > 0 && (
                <div className="text-amber-700 font-medium">
                  • Note: {guardSummary.shortfallCount} guard-mandated route(s) have a Guard shortfall.
                </div>
              )}
              {fleetGap.totalShortfall > 0 && (
                <div className="text-amber-700 font-medium">
                  • Note: {fleetGap.totalShortfall} route(s) will be created in &quot;Vendor Pending&quot; status.
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPublishConfirmOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === 'publish'}
                onClick={handlePublishRoster}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {busyAction === 'publish' ? 'Publishing...' : 'Confirm Publish'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Controlled Post-Publish Edit Modal */}
      {controlledEditModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center gap-2.5 text-amber-700">
              <ShieldAlert className="h-5 w-5" />
              <h3 className="font-display text-lg font-bold text-slate-900">
                Controlled Post-Publish Edit
              </h3>
            </div>
            <p className="text-xs text-slate-600">
              This roster is already Published and locked. Enter a mandatory audit reason to unlock edits and sync changes to active trips.
            </p>
            <textarea
              rows={3}
              value={controlledEditReason}
              onChange={(e) => setControlledEditReason(e.target.value)}
              placeholder="e.g. Last-minute cab breakdown replaced with DL01AB9988, or added late shift joiner..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setControlledEditModalOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={controlledEditReason.trim().length < 5}
                onClick={() => {
                  setActiveControlledReason(controlledEditReason.trim());
                  setControlledEditModalOpen(false);
                }}
                className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40"
              >
                Unlock Edits
              </button>
            </div>
          </div>
        </div>
      )}

      {msgQueueModal && userProfile && (
        <SendQueueModal
          isOpen={Boolean(msgQueueModal)}
          onClose={() => setMsgQueueModal(null)}
          title={msgQueueModal.title}
          subtitle={msgQueueModal.subtitle}
          messages={msgQueueModal.messages}
          currentUser={userProfile}
          tripsForCoverage={msgQueueModal.trips}
          countryCode={activeConfig.messagingCountryCode || '+91'}
          loading={msgQueueModal.loading}
          onMessagesChange={(updater) =>
            setMsgQueueModal((prev) =>
              prev ? { ...prev, messages: updater(prev.messages) } : null
            )
          }
        />
      )}

      {dailyExportOpen && userProfile && (
        <DailyRosterExportModal
          open={dailyExportOpen}
          onClose={() => setDailyExportOpen(false)}
          rosters={rosters}
          clients={clients}
          sites={sites}
          shifts={shifts}
          vendorNamesById={vendorNamesById}
          userProfile={userProfile}
          defaultDate={filterDate || activeRoster?.date || new Date().toISOString().slice(0, 10)}
          defaultClientId={filterClientId || activeRoster?.clientId || ''}
          onExported={({ filename, routeCount, employeeCount }) =>
            showToast({
              title: `Downloaded ${filename}`,
              description: `${routeCount} route(s), ${employeeCount} employee row(s).`,
              variant: 'success',
            })
          }
          onError={(message) =>
            showToast({
              title: 'Daily export failed',
              description: message,
              variant: 'error',
            })
          }
        />
      )}

      {extraRouteModalOpen && activeRoster && (() => {
        const selectedVt = vehicleTypes.find((vt) => vt.id === extraRouteVtId);
        const overCapacity =
          Boolean(selectedVt) && extraRouteEmpIds.length > (selectedVt?.usableSeats ?? 0);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]">
            <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">Create Extra Route</h3>
                  <p className="text-xs text-slate-500">
                    Select employees by Name or Emp ID to include (or move from an existing route). Leave empty to create a blank route.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setExtraRouteModalOpen(false)}
                  className="rounded px-2 py-1 text-xs text-slate-500 hover:bg-slate-100"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs font-medium text-slate-700 space-y-1">
                  <span>Vehicle Type</span>
                  <select
                    value={extraRouteVtId}
                    onChange={(e) => setExtraRouteVtId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                  >
                    {vehicleTypes
                      .filter((vt) => vt.status === 'active' && !vt.isDeleted)
                      .map((vt) => (
                        <option key={vt.id} value={vt.id}>
                          {vt.name} ({vt.usableSeats} seats)
                        </option>
                      ))}
                  </select>
                </label>

                {isMultiTimeRoster && timeBands.length > 0 && (
                  <label className="text-xs font-medium text-slate-700 space-y-1">
                    <span>Shift Time Band</span>
                    <select
                      value={extraRouteBandId}
                      onChange={(e) => setExtraRouteBandId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                    >
                      {timeBands.map((b) => (
                        <option key={b.bandId} value={b.bandId}>
                          {b.referenceTime} ({b.employeeCount} emp)
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              {/* Employee Picker with Search & Scope Filter */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setExtraRouteScope('ALL')}
                      className={`rounded-md px-2.5 py-1 transition-colors ${
                        extraRouteScope === 'ALL'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      All Staff ({extraRouteCandidateCounts.all.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setExtraRouteScope('UNROUTED')}
                      className={`rounded-md px-2.5 py-1 transition-colors ${
                        extraRouteScope === 'UNROUTED'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Unrouted ({extraRouteCandidateCounts.unroutedCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setExtraRouteScope('ROUTED')}
                      className={`rounded-md px-2.5 py-1 transition-colors ${
                        extraRouteScope === 'ROUTED'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      On Routes ({extraRouteCandidateCounts.routedCount})
                    </button>
                  </div>
                  <span className="text-[11px] font-medium text-slate-500">
                    {extraRouteEmpIds.length} selected
                    {selectedVt ? ` / ${selectedVt.usableSeats} seats` : ''}
                  </span>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={extraRouteSearch}
                    onChange={(e) => setExtraRouteSearch(e.target.value)}
                    placeholder="Search employee name, Emp ID, zone, or route code…"
                    className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                {extraRouteEmpIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {extraRouteEmpIds.map((id) => {
                      const emp = employeesByDocId.get(id);
                      if (!emp) return null;
                      return (
                        <span
                          key={id}
                          className="inline-flex items-center gap-1 rounded bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800 border border-teal-200"
                        >
                          <span>{emp.name}</span>
                          <span className="font-mono text-teal-600">({emp.employeeId})</span>
                          <button
                            type="button"
                            onClick={() =>
                              setExtraRouteEmpIds((prev) => prev.filter((item) => item !== id))
                            }
                            className="ml-0.5 text-teal-600 hover:text-teal-900"
                            aria-label={`Remove ${emp.name}`}
                          >
                            ×
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}

                {overCapacity && (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
                    Selected {extraRouteEmpIds.length} employee(s), which exceeds the {selectedVt?.usableSeats} usable seat capacity of {selectedVt?.name}. Consider picking a larger vehicle type.
                  </p>
                )}

                <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                  {filteredExtraRouteEmployees.length === 0 ? (
                    <div className="px-3 py-6 text-center text-xs text-slate-500">
                      {extraRouteCandidateCounts.all.length === 0
                        ? 'No active employees found for this client. An empty route can still be created.'
                        : extraRouteScope === 'UNROUTED' && extraRouteCandidateCounts.unroutedCount === 0
                        ? 'All roster employees are already assigned to routes. Switch to "All Staff" or "On Routes" to pick employees.'
                        : 'No employees match your search.'}
                    </div>
                  ) : (
                    filteredExtraRouteEmployees.map((emp) => {
                      const checked = extraRouteEmpIds.includes(emp.id);
                      const routeInfo = currentRouteByEmpId.get(emp.id);
                      const isLocked = Boolean(routeInfo?.locked);
                      const isUnrouted = extraRouteCandidateCounts.unroutedIds.has(emp.id);
                      const inRoster = extraRouteCandidateCounts.rosterIds.has(emp.id);
                      const z = zonesById.get(emp.zoneId);
                      return (
                        <label
                          key={emp.id}
                          className={`flex items-center justify-between gap-3 px-3 py-2 text-xs ${
                            isLocked
                              ? 'cursor-not-allowed bg-slate-50/70 opacity-60'
                              : checked
                              ? 'cursor-pointer bg-teal-50/50'
                              : 'cursor-pointer hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              disabled={isLocked}
                              checked={checked}
                              onChange={(e) =>
                                setExtraRouteEmpIds((prev) =>
                                  e.target.checked
                                    ? [...prev, emp.id]
                                    : prev.filter((id) => id !== emp.id)
                                )
                              }
                              className="h-3.5 w-3.5 rounded border-slate-300 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-slate-900 truncate">
                                  {emp.name}
                                </span>
                                <span className="font-mono text-[11px] font-medium text-slate-600">
                                  {emp.employeeId}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {z ? `${z.name} (${z.code})` : emp.zoneId || 'No zone'}
                              </div>
                            </div>
                          </div>

                          <span
                            className={`shrink-0 text-[11px] font-medium ${
                              isLocked
                                ? 'text-slate-500'
                                : routeInfo
                                ? 'text-amber-700'
                                : isUnrouted
                                ? 'text-teal-700'
                                : !inRoster
                                ? 'text-slate-500'
                                : 'text-slate-500'
                            }`}
                          >
                            {isLocked
                              ? `Locked · ${routeInfo?.routeCode}`
                              : routeInfo
                              ? `Move from ${routeInfo.routeCode}`
                              : isUnrouted
                              ? 'Unrouted'
                              : !inRoster
                              ? 'Add from Master'
                              : 'Roster'}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setExtraRouteModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmCreateExtraRoute()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {extraRouteEmpIds.length > 0
                    ? `Create Route (${extraRouteEmpIds.length})`
                    : 'Create Empty Route'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {splitRouteModal && activeRoster && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Split Route {splitRouteModal.code}
                </h3>
                <p className="text-xs text-slate-500">
                  Tick the employees to move into a new route. Both routes will re-sequence stops and route numbers automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSplitRouteModal(null)}
                className="rounded px-2 py-1 text-xs text-slate-500 hover:bg-slate-100"
              >
                Close
              </button>
            </div>

            <label className="block text-xs font-medium text-slate-700 space-y-1">
              <span>Vehicle Type for New Route</span>
              <select
                value={splitNewVtId}
                onChange={(e) => setSplitNewVtId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
              >
                {vehicleTypes
                  .filter((vt) => vt.status === 'active' && !vt.isDeleted)
                  .map((vt) => (
                    <option key={vt.id} value={vt.id}>
                      {vt.name} ({vt.usableSeats} seats)
                    </option>
                  ))}
              </select>
            </label>

            <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
              {splitRouteModal.stops.map((stop) => {
                const moveChecked = splitMoveEmpIds.includes(stop.employeeDocId);
                return (
                  <label
                    key={stop.employeeDocId}
                    className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs ${
                      moveChecked ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={moveChecked}
                        onChange={(e) =>
                          setSplitMoveEmpIds((prev) =>
                            e.target.checked
                              ? [...prev, stop.employeeDocId]
                              : prev.filter((id) => id !== stop.employeeDocId)
                          )
                        }
                        className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                      />
                      <div>
                        <p className="font-medium text-slate-900">
                          {stop.employeeName}{' '}
                          <span className="font-normal text-slate-500">({stop.employeeId})</span>
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {stop.plannedTime} · {stop.zoneName} · {stop.address}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-semibold ${
                        moveChecked
                          ? 'bg-indigo-100 text-indigo-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {moveChecked ? 'New Route' : `Stay on ${splitRouteModal.code}`}
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="flex items-center justify-between text-xs text-slate-600">
              <span>
                Staying: <strong>{splitRouteModal.stops.length - splitMoveEmpIds.length}</strong> · Moving to new route:{' '}
                <strong>{splitMoveEmpIds.length}</strong>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSplitRouteModal(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    splitMoveEmpIds.length === 0 ||
                    splitMoveEmpIds.length >= splitRouteModal.stops.length
                  }
                  onClick={() => void handleConfirmSplitRoute()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
                >
                  <Scissors className="h-3.5 w-3.5" />
                  Split Route
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
