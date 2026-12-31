import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Battery,
  CalendarCheck2,
  Check,
  Clock,
  ExternalLink,
  FlaskConical,
  Gauge,
  LocateFixed,
  MapPin,
  Navigation,
  Phone,
  Radio,
  RefreshCw,
  Route as RouteIcon,
  Search,
  Share2,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { DualMapViewport, type DualMapCabMarker } from '../../components/maps/DualMapViewport';
import { DeployTaxiModal } from '../../components/taxi/DeployTaxiModal';
import { TripPlaybackModal } from '../../components/trips/TripPlaybackModal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import {
  buildGoogleMapsPinUrl,
  formatRelativeAgeLabel,
  LOCATION_PUNCH_EVENT_META,
} from '../../lib/cabTrackerMath';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { subscribeScopedLocationPunches } from '../../services/cabTracker.service';
import { subscribeScopedCabStatuses } from '../../services/controlDesk.service';
import { listScopedShiftsForEmployees } from '../../services/employees.service';
import { getTodayIso } from '../../services/fleet.service';
import { listVehicleTypes } from '../../services/masters.service';
import {
  buildPlannedWaypoints,
  computeNextStopAndEta,
  createOrGetTripShareLink,
  deriveCabMarkerStatus,
  runInstantSimulatedTripGps,
  scanActiveTripsForStaleAndLateAlerts,
  subscribeScopedLiveLocations,
} from '../../services/tracking.service';
import {
  canShowFullPassengerPhones,
  formatStopPhoneForViewer,
  listScopedAlerts,
  listScopedRosterConfigs,
  listScopedTrips,
  resolveAlert,
} from '../../services/trips.service';
import { listScopedClientsSitesZones, listScopedVendors } from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type { CabStatusRecord, LocationPunchRecord } from '../../types/fleet';
import type { AlertRecord } from '../../types/guard';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type {
  LiveCabMarkerStatus,
  LiveLocationRecord,
  RosterConfigRecord,
  TripRecord,
} from '../../types/roster';
import type { TaxiReasonCode } from '../../types/taxi';

const TRACKING_ALERT_CATEGORIES = new Set([
  'OVERSPEED',
  'ROUTE_DEVIATION',
  'LONG_UNPLANNED_STOP',
  'TRIP_NOT_STARTED',
  'NO_GPS_SIGNAL',
  'CAB_RUNNING_LATE',
  'DRIVER_REJECTED_TRIP',
  'DRIVER_ACCEPT_TIMEOUT',
  'SOS',
  'GUARD_NOT_BOARDED',
]);

function markerBadgeClasses(status: LiveCabMarkerStatus | string): string {
  switch (status) {
    case 'On time':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'Delayed':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'SOS':
      return 'bg-red-50 text-red-800 border-red-300';
    case 'No signal':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export const LiveTrackingPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const canEditTrips = usePermission('trips', 'edit');
  const canApproveTrips = usePermission('trips', 'approve');
  const canManage = canEditTrips || canApproveTrips;
  const canCreateTaxi = usePermission('taxi', 'create');
  const canDeployTaxi = Boolean(
    userProfile?.role === 'SUPER_ADMIN' || userProfile?.role === 'ADMIN' || canCreateTaxi
  );

  const todayIso = useMemo(() => getTodayIso(), []);
  const [loading, setLoading] = useState(true);
  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<VehicleTypeRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [configsMap, setConfigsMap] = useState<Map<string, RosterConfigRecord>>(new Map());
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [liveLocations, setLiveLocations] = useState<LiveLocationRecord[]>([]);
  const [cabStatuses, setCabStatuses] = useState<CabStatusRecord[]>([]);
  const [recentPunches, setRecentPunches] = useState<LocationPunchRecord[]>([]);
  const [pulsingVehicleIds, setPulsingVehicleIds] = useState<Set<string>>(() => new Set());
  const seenPunchIdsRef = React.useRef<Set<string> | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [dateScope, setDateScope] = useState<'TODAY' | 'ALL'>('TODAY');
  const [focusMovingOnly, setFocusMovingOnly] = useState(false);
  const [clientFilter, setClientFilter] = useState('ALL');
  const [vendorFilter, setVendorFilter] = useState('ALL');
  const [subVendorFilter, setSubVendorFilter] = useState('ALL');
  const [zoneFilter, setZoneFilter] = useState('ALL');
  const [shiftFilter, setShiftFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | LiveCabMarkerStatus>('ALL');

  // Selection & modals
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [playbackTrip, setPlaybackTrip] = useState<TripRecord | null>(null);
  const [taxiModalTarget, setTaxiModalTarget] = useState<{
    trip: TripRecord;
    reason: TaxiReasonCode;
    alertId?: string | null;
  } | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [simulating, setSimulating] = useState(false);

  const loadData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    try {
      const [tripsRes, vendorsRes, alertsRes, vtRes] = await Promise.all([
        listScopedTrips(userProfile),
        listScopedVendors(userProfile),
        listScopedAlerts(userProfile).catch(() => []),
        listVehicleTypes().catch(() => [] as VehicleTypeRecord[]),
      ]);

      const masterRes = await listScopedClientsSitesZones(userProfile, vendorsRes);
      const clientIds = Array.from(
        new Set([
          ...tripsRes.map((t) => t.clientId),
          ...masterRes.clients.map((c) => c.id),
        ])
      );
      const [shiftsRes, cfgMap] = await Promise.all([
        listScopedShiftsForEmployees(userProfile, clientIds).catch(() => []),
        listScopedRosterConfigs(userProfile, clientIds),
      ]);

      setTrips(tripsRes);
      setClients(masterRes.clients);
      setSites(masterRes.sites);
      setZones(masterRes.zones);
      setShifts(shiftsRes);
      setVehicleTypes(vtRes.filter((v) => !v.isDeleted && v.status === 'active'));
      setVendors(vendorsRes);
      setConfigsMap(cfgMap);
      setAlerts(alertsRes);
    } catch (err) {
      showToast({
        title: 'Tracking Load Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [userProfile, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Subscribe to real-time liveLocations scoped to the caller role
  useEffect(() => {
    if (!userProfile) return;
    const unsub = subscribeScopedLiveLocations({
      currentUser: userProfile,
      activeClientTrips: trips,
      onData: setLiveLocations,
    });
    return () => unsub();
  }, [userProfile, trips]);

  // Subscribe to On-Duty cabStatus & recent mobile GPS location punches (non-client users)
  useEffect(() => {
    if (!userProfile || userProfile.orgType === 'client') return;
    const unsubCabs = subscribeScopedCabStatuses(userProfile, setCabStatuses);
    const unsubPunches = subscribeScopedLocationPunches(
      userProfile,
      (rows) => {
        setRecentPunches(rows);
        const ids = new Set(rows.map((r) => r.id));
        if (seenPunchIdsRef.current !== null) {
          const fresh = rows.filter((r) => !seenPunchIdsRef.current!.has(r.id));
          if (fresh.length > 0) {
            const vIds = fresh.map((f) => f.vehicleId);
            setPulsingVehicleIds((prev) => {
              const next = new Set(prev);
              vIds.forEach((v) => next.add(v));
              return next;
            });
            window.setTimeout(() => {
              setPulsingVehicleIds((prev) => {
                const next = new Set(prev);
                vIds.forEach((v) => next.delete(v));
                return next;
              });
            }, 12_000);
          }
        }
        seenPunchIdsRef.current = ids;
      },
      25
    );
    return () => {
      unsubCabs();
      unsubPunches();
    };
  }, [userProfile]);

  const liveByVehicle = useMemo(() => {
    const map: Record<string, LiveLocationRecord> = {};
    for (const loc of liveLocations) {
      map[loc.vehicleId] = loc;
    }
    return map;
  }, [liveLocations]);

  // Run background stale / not-started / no-signal check for dispatchers/admins
  useEffect(() => {
    if (!userProfile || !canManage || trips.length === 0) return;
    const configsRecord: Record<string, RosterConfigRecord> = {};
    configsMap.forEach((v, k) => {
      configsRecord[k] = v;
    });
    const uid = userProfile.uid ?? userProfile.email;
    void scanActiveTripsForStaleAndLateAlerts({
      actorUid: uid,
      trips,
      liveByVehicle,
      configsByClient: configsRecord,
    }).then((created) => {
      if (created > 0) {
        void listScopedAlerts(userProfile).then(setAlerts).catch(() => undefined);
      }
    });
  }, [userProfile, canManage, trips, liveByVehicle, configsMap]);

  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);
  const zoneMap = useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones]);
  const shiftMap = useMemo(() => new Map(shifts.map((s) => [s.id, s])), [shifts]);
  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);

  const primaryVendors = useMemo(
    () => vendors.filter((v) => v.level !== 'subvendor'),
    [vendors]
  );
  const subVendors = useMemo(
    () =>
      vendors.filter(
        (v) =>
          v.level === 'subvendor' &&
          (vendorFilter === 'ALL' || v.parentVendorId === vendorFilter)
      ),
    [vendors, vendorFilter]
  );

  // Build unified enriched live tracking items
  const enrichedTrips = useMemo(() => {
    const isClientViewer = userProfile?.orgType === 'client';

    return trips
      .filter((t) => {
        if (t.status === 'Cancelled' || t.status === 'No-show') return false;
        // STRICT RBAC: Client Viewers see ONLY In Progress trips carrying their employees
        if (isClientViewer && t.status !== 'In Progress') return false;
        if (dateScope === 'TODAY' && t.date !== todayIso) return false;
        if (clientFilter !== 'ALL' && t.clientId !== clientFilter) return false;
        if (vendorFilter !== 'ALL' && t.vendorId !== vendorFilter) return false;
        if (subVendorFilter !== 'ALL' && t.subVendorId !== subVendorFilter) return false;
        if (zoneFilter !== 'ALL' && !(t.originalZoneIds ?? []).includes(zoneFilter)) return false;
        if (shiftFilter !== 'ALL' && t.shiftId !== shiftFilter) return false;
        if (search.trim()) {
          const q = search.trim().toLowerCase();
          const hit =
            (t.vehicleRegNo || '').toLowerCase().includes(q) ||
            (t.driverName || '').toLowerCase().includes(q) ||
            (t.routeCode || t.routeId).toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .map((trip) => {
        const liveLoc = trip.vehicleId ? liveByVehicle[trip.vehicleId] : undefined;
        const cfg = configsMap.get(trip.clientId);
        const site = siteMap.get(trip.siteId) ?? null;

        const lat =
          liveLoc?.lat ??
          trip.liveLocation?.lat ??
          trip.stops[0]?.lat ??
          site?.lat ??
          null;
        const lng =
          liveLoc?.lng ??
          trip.liveLocation?.lng ??
          trip.stops[0]?.lng ??
          site?.lng ??
          null;

        const hasLiveSignal = Boolean(liveLoc || trip.liveLocation);
        const updatedAtMs = liveLoc?.updatedAtEpochMs
          ? liveLoc.updatedAtEpochMs
          : trip.liveLocation?.updatedAt
          ? new Date(trip.liveLocation.updatedAt).getTime()
          : trip.startedAt
          ? new Date(trip.startedAt).getTime()
          : Date.now();

        const etaInfo =
          lat !== null && lng !== null
            ? computeNextStopAndEta({
                trip,
                site,
                lat,
                lng,
                avgSpeedKmph: cfg?.avgCitySpeedKmph ?? 24,
              })
            : {
                nextStop: null,
                nextStopLabel: 'Awaiting coordinates',
                nextStopArea: site?.name || 'Campus',
                etaMin: null,
                delayMin: 0,
              };

        const derivedStatus: LiveCabMarkerStatus = liveLoc?.status
          ? liveLoc.status
          : deriveCabMarkerStatus({
              trip,
              updatedAtEpochMs: updatedAtMs,
              delayMin: etaInfo.delayMin,
              noSignalAlertMin: cfg?.noSignalAlertMin ?? 5,
              etaBufferAlertMin: cfg?.etaBufferAlertMin ?? 10,
            });

        return {
          trip,
          liveLoc: liveLoc ?? null,
          lat,
          lng,
          hasLiveSignal,
          speedKmph: liveLoc?.speedKmph ?? trip.liveLocation?.speedKmph ?? 0,
          heading: liveLoc?.heading ?? trip.liveLocation?.heading ?? 0,
          batteryPct: liveLoc?.batteryPct ?? null,
          nextStopLabel: liveLoc?.nextStopLabel ?? etaInfo.nextStopLabel,
          etaMin: liveLoc?.etaMin ?? etaInfo.etaMin,
          delayMin: liveLoc?.delayMin ?? etaInfo.delayMin,
          markerStatus: derivedStatus,
          site,
          config: cfg ?? null,
        };
      })
      .filter((item) => statusFilter === 'ALL' || item.markerStatus === statusFilter);
  }, [
    userProfile?.orgType,
    trips,
    dateScope,
    todayIso,
    clientFilter,
    vendorFilter,
    subVendorFilter,
    zoneFilter,
    shiftFilter,
    search,
    liveByVehicle,
    configsMap,
    siteMap,
    statusFilter,
  ]);

  // Maintain valid selection
  useEffect(() => {
    if (enrichedTrips.length === 0) {
      setSelectedTripId(null);
      return;
    }
    if (!selectedTripId || !enrichedTrips.some((e) => e.trip.id === selectedTripId)) {
      setSelectedTripId(enrichedTrips[0].trip.id);
    }
  }, [enrichedTrips, selectedTripId]);

  const selectedEntry = useMemo(
    () => enrichedTrips.find((e) => e.trip.id === selectedTripId) ?? null,
    [enrichedTrips, selectedTripId]
  );

  // Reset copied state when switching selected trip
  useEffect(() => {
    setCopiedShare(false);
    if (selectedEntry?.trip.activeShareToken && typeof window !== 'undefined') {
      setShareUrl(`${window.location.origin}/track/${selectedEntry.trip.activeShareToken}`);
    } else {
      setShareUrl(null);
    }
  }, [selectedEntry?.trip.id, selectedEntry?.trip.activeShareToken]);

  const statusCounts = useMemo(() => {
    const counts: Record<LiveCabMarkerStatus, number> = {
      'On time': 0,
      Delayed: 0,
      'Not started': 0,
      SOS: 0,
      'No signal': 0,
    };
    for (const item of enrichedTrips) {
      counts[item.markerStatus] += 1;
    }
    return counts;
  }, [enrichedTrips]);

  const latestPunchByVehicle = useMemo(() => {
    const map = new Map<string, LocationPunchRecord>();
    for (const p of recentPunches) {
      if (!map.has(p.vehicleId)) map.set(p.vehicleId, p);
    }
    return map;
  }, [recentPunches]);

  const onDutyFreeCabs = useMemo(() => {
    if (userProfile?.orgType === 'client' || focusMovingOnly) return [];
    const activeTripVehicleIds = new Set(
      enrichedTrips.map((e) => e.trip.vehicleId).filter(Boolean) as string[]
    );
    return cabStatuses.filter((c) => {
      if (c.status === 'OFF_DUTY') return false;
      if (activeTripVehicleIds.has(c.vehicleId)) return false;
      if (typeof c.lat !== 'number' || typeof c.lng !== 'number') return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        if (
          !(c.regNo || '').toLowerCase().includes(q) &&
          !(c.driverName || '').toLowerCase().includes(q) &&
          !(c.address || '').toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [userProfile?.orgType, focusMovingOnly, enrichedTrips, cabStatuses, search]);

  const cabMarkers: DualMapCabMarker[] = useMemo(() => {
    const tripMarkers: DualMapCabMarker[] = enrichedTrips
      .filter((e) => {
        if (typeof e.lat !== 'number' || typeof e.lng !== 'number') return false;
        if (focusMovingOnly && e.trip.status !== 'In Progress' && e.speedKmph <= 0) return false;
        return true;
      })
      .map((e) => ({
        id: e.trip.id,
        lat: Number(e.lat),
        lng: Number(e.lng),
        regNo: e.trip.vehicleRegNo || e.trip.routeCode || 'Cab',
        driverName: e.trip.driverName || undefined,
        status: e.markerStatus,
        heading: e.heading,
        speedKmph: e.speedKmph,
      }));

    const freeMarkers: DualMapCabMarker[] = onDutyFreeCabs.map((c) => ({
      id: `cab_free_${c.vehicleId}`,
      lat: Number(c.lat),
      lng: Number(c.lng),
      regNo: c.regNo,
      driverName: c.driverName || undefined,
      status: c.status === 'SOS' ? 'SOS' : 'FREE',
      heading: 0,
      speedKmph: 0,
    }));

    return [...tripMarkers, ...freeMarkers];
  }, [enrichedTrips, focusMovingOnly, onDutyFreeCabs]);

  const selectedStopMarkers = useMemo(() => {
    if (!selectedEntry) return [];
    return selectedEntry.trip.stops
      .filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number' && s.lat !== 0)
      .map((s) => ({
        id: `${s.employeeDocId}_${s.sequence}`,
        sequence: s.sequence,
        lat: Number(s.lat),
        lng: Number(s.lng),
        label: s.employeeName,
        sublabel: s.plannedTime,
        status: s.boardingStatus,
      }));
  }, [selectedEntry]);

  const selectedSiteMarker = useMemo(() => {
    const s = selectedEntry?.site;
    if (!s || typeof s.lat !== 'number' || typeof s.lng !== 'number') return null;
    return {
      lat: s.lat,
      lng: s.lng,
      label: s.name,
      radiusM: s.rules?.geofenceRadiusMeters ?? selectedEntry?.config?.geofenceRadiusM ?? 100,
    };
  }, [selectedEntry]);

  const selectedPlannedPath = useMemo(() => {
    if (!selectedEntry) return [];
    return buildPlannedWaypoints(selectedEntry.trip, selectedEntry.site).map((w) => ({
      lat: w.lat,
      lng: w.lng,
    }));
  }, [selectedEntry]);

  const selectedGeofences = useMemo(() => {
    if (!selectedEntry) return [];
    const r = selectedEntry.config?.geofenceRadiusM ?? 100;
    const list = selectedStopMarkers.map((s) => ({
      lat: s.lat,
      lng: s.lng,
      radiusM: r,
      color: '#0d9488',
    }));
    if (selectedSiteMarker) {
      list.push({
        lat: selectedSiteMarker.lat,
        lng: selectedSiteMarker.lng,
        radiusM: selectedSiteMarker.radiusM ?? r,
        color: '#059669',
      });
    }
    return list;
  }, [selectedEntry, selectedStopMarkers, selectedSiteMarker]);

  const openTrackingAlerts = useMemo(
    () =>
      alerts.filter(
        (a) =>
          (a.status === 'Open' || a.status === 'Acknowledged') &&
          TRACKING_ALERT_CATEGORIES.has(a.category)
      ),
    [alerts]
  );

  const handleShareLink = async () => {
    if (!userProfile || !selectedEntry) return;
    setSharing(true);
    try {
      const rec = await createOrGetTripShareLink({
        currentUser: userProfile,
        trip: selectedEntry.trip,
        siteName: selectedEntry.site?.name ?? selectedEntry.trip.siteId,
        liveLoc: selectedEntry.liveLoc,
      });
      const fullUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}/track/${rec.token}`
          : `/track/${rec.token}`;
      setShareUrl(fullUrl);
      try {
        await navigator.clipboard.writeText(fullUrl);
        setCopiedShare(true);
        window.setTimeout(() => setCopiedShare(false), 2500);
      } catch {
        // Optional clipboard
      }
      showToast({
        title: 'Employee Tracking Link Ready',
        description: 'Zero-PII cab tracking link copied (expires in 12 hours).',
        variant: 'success',
      });
      await loadData();
    } catch (err) {
      showToast({
        title: 'Link Creation Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setSharing(false);
    }
  };

  const handleSimulateGps = async () => {
    if (!userProfile?.uid || !selectedEntry) return;
    setSimulating(true);
    try {
      const res = await runInstantSimulatedTripGps({
        actorUid: userProfile.uid,
        trip: selectedEntry.trip,
        site: selectedEntry.site,
        config: selectedEntry.config,
        injectSpeedOrDeviationAlert: true,
      });
      showToast({
        title: 'GPS Track Simulated',
        description: `Published ${res.pointsWritten} sample points (${res.gpsKm ?? 0} km) and live alert.`,
        variant: 'success',
      });
      await loadData();
    } catch (err) {
      showToast({
        title: 'Simulation Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setSimulating(false);
    }
  };

  const handleAlertStatus = async (alertId: string, nextStatus: 'Acknowledged' | 'Resolved') => {
    if (!userProfile) return;
    const actorUid = userProfile.uid ?? userProfile.email;
    try {
      await resolveAlert({ actorUid, alertId, nextStatus });
      showToast({ title: `Alert ${nextStatus}`, variant: 'success' });
      await loadData();
    } catch (err) {
      showToast({
        title: 'Alert Update Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Navigation className="w-6 h-6 text-emerald-600" />
            Live Fleet Tracking &amp; Alerts
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {userProfile?.orgType === 'client'
              ? 'Live view of active In Progress cabs carrying your employees.'
              : 'Real-time cab positions, geofence compliance, ETA monitoring, and route playback.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setFocusMovingOnly((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition ${
              focusMovingOnly
                ? 'border-emerald-600 bg-emerald-600 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <LocateFixed className="w-3.5 h-3.5" />
            {focusMovingOnly ? 'Moving Only' : 'Focus Moving Only'}
          </button>

          {userProfile?.orgType !== 'client' && (
            <Link
              to="/duty-attendance"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-teal-200 bg-teal-50 text-xs font-semibold text-teal-800 hover:bg-teal-100"
            >
              <CalendarCheck2 className="w-3.5 h-3.5" />
              Duty &amp; GPS Punches
            </Link>
          )}

          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setDateScope('TODAY')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
                dateScope === 'TODAY'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Today ({todayIso})
            </button>
            <button
              type="button"
              onClick={() => setDateScope('ALL')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
                dateScope === 'ALL'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Active Dates
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Status Filter Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
        <button
          type="button"
          onClick={() => setStatusFilter('ALL')}
          className={`rounded-xl border px-3.5 py-2.5 text-left transition ${
            statusFilter === 'ALL'
              ? 'border-slate-900 bg-slate-900 text-white'
              : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] opacity-80">Tracked Cabs</div>
          <div className="text-lg font-bold font-mono tabular-nums mt-0.5">
            {enrichedTrips.length}
          </div>
        </button>

        {(
          [
            { key: 'On time', dot: 'bg-emerald-500' },
            { key: 'Delayed', dot: 'bg-amber-500' },
            { key: 'Not started', dot: 'bg-slate-500' },
            { key: 'SOS', dot: 'bg-red-600' },
            { key: 'No signal', dot: 'bg-rose-500' },
          ] as const
        ).map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() =>
              setStatusFilter((prev) => (prev === item.key ? 'ALL' : item.key))
            }
            className={`rounded-xl border px-3.5 py-2.5 text-left transition ${
              statusFilter === item.key
                ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
              <span className={`w-2 h-2 rounded-full ${item.dot}`} />
              {item.key}
            </div>
            <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-0.5">
              {statusCounts[item.key]}
            </div>
          </button>
        ))}
      </div>

      {/* Multi-Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter cab reg no, driver, or route code..."
            className="w-full pl-9 pr-3 py-1.5 border border-slate-200 rounded-lg text-sm"
          />
        </div>

        {clients.length > 1 && (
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
        )}

        {primaryVendors.length > 0 && userProfile?.orgType !== 'client' && (
          <select
            value={vendorFilter}
            onChange={(e) => {
              setVendorFilter(e.target.value);
              setSubVendorFilter('ALL');
            }}
            className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
          >
            <option value="ALL">All Vendors</option>
            {primaryVendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.tradeName || v.legalName}
              </option>
            ))}
          </select>
        )}

        {subVendors.length > 0 && userProfile?.orgType !== 'client' && (
          <select
            value={subVendorFilter}
            onChange={(e) => setSubVendorFilter(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
          >
            <option value="ALL">All Sub-vendors</option>
            {subVendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.tradeName || v.legalName}
              </option>
            ))}
          </select>
        )}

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
      </div>

      {/* Main Split Map + Side Cab List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left List Panel */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[680px]">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Active Cabs &amp; Trips ({enrichedTrips.length})
            </span>
            <span className="text-[11px] text-slate-500">Click cab to focus</span>
          </div>

          <div className="overflow-y-auto divide-y divide-slate-100 flex-1">
            {loading ? (
              <div className="p-8 text-center text-xs text-slate-500">Loading active cabs...</div>
            ) : enrichedTrips.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {userProfile?.orgType === 'client'
                  ? 'No In Progress trips currently running for your account.'
                  : 'No active cabs match current filters.'}
              </div>
            ) : (
              enrichedTrips.map((item) => {
                const isSelected = item.trip.id === selectedTripId;
                const shiftName =
                  shiftMap.get(item.trip.shiftId)?.name ??
                  (item.trip.shiftTime
                    ? `${item.trip.direction === 'PICKUP' ? 'Login' : 'Logout'} ${item.trip.shiftTime}`
                    : item.trip.shiftId === 'MULTI'
                    ? item.trip.direction === 'PICKUP'
                      ? 'Login'
                      : 'Logout'
                    : item.trip.shiftId);
                return (
                  <button
                    key={item.trip.id}
                    type="button"
                    onClick={() => setSelectedTripId(item.trip.id)}
                    className={`w-full text-left px-4 py-3 transition hover:bg-slate-50 ${
                      isSelected ? 'bg-teal-50/80 ring-1 ring-inset ring-teal-400/60' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-slate-900 font-mono flex items-center gap-1.5">
                          <span>{item.trip.vehicleRegNo || 'Unassigned Cab'}</span>
                          {(item.trip.gpsExempt ||
                            item.trip.status === 'Taxi Deployed' ||
                            item.trip.taxiDetails?.isExternalTaxi) && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-[10px] font-sans font-semibold text-amber-900">
                              GPS Exempt
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-600">
                          {item.trip.routeCode || item.trip.routeId} · {shiftName}
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold shrink-0 ${markerBadgeClasses(
                          item.markerStatus
                        )}`}
                      >
                        {item.markerStatus}
                      </span>
                    </div>

                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
                      <span className="truncate">
                        {item.trip.driverName || 'No Driver'} · {item.nextStopLabel}
                      </span>
                      <span className="font-mono tabular-nums shrink-0 ml-2 text-slate-700 font-semibold">
                        {item.etaMin != null ? `ETA ${item.etaMin}m` : item.trip.status}
                      </span>
                    </div>
                  </button>
                );
              })
            )}

            {onDutyFreeCabs.length > 0 && (
              <div className="border-t border-slate-200 bg-emerald-50/40">
                <div className="px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-emerald-800 flex items-center justify-between">
                  <span>On-Duty Mobile GPS ({onDutyFreeCabs.length})</span>
                  <span className="font-normal normal-case text-emerald-700">Between trips</span>
                </div>
                {onDutyFreeCabs.map((cab) => {
                  const punch = latestPunchByVehicle.get(cab.vehicleId);
                  const isPulsing = pulsingVehicleIds.has(cab.vehicleId);
                  return (
                    <div
                      key={cab.vehicleId}
                      className={`px-4 py-2.5 border-t border-emerald-100 text-xs transition ${
                        isPulsing ? 'bg-amber-100/80' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-slate-900 flex items-center gap-1.5">
                          <span
                            className={`w-2 h-2 rounded-full bg-emerald-500 ${
                              isPulsing ? 'animate-ping' : ''
                            }`}
                          />
                          {cab.regNo}
                        </span>
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200">
                          {cab.status === 'SOS' ? 'SOS' : 'FREE · GPS'}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-600 truncate">
                        {cab.driverName || 'Driver'} · {punch?.locationText || cab.address || 'Standing location'}
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500">
                        <span>
                          {formatRelativeAgeLabel(punch?.timestampMs ?? cab.lastUpdatedMs ?? null)}
                          {punch?.accuracyM != null ? ` · ±${punch.accuracyM}m` : ''}
                        </span>
                        {cab.lat != null && cab.lng != null && (
                          <a
                            href={buildGoogleMapsPinUrl(cab.lat, cab.lng)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline"
                          >
                            Google Maps
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Map & Selected Cab Telemetry Panel */}
        <div className="lg:col-span-8 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-2">
            <DualMapViewport
              cabMarkers={cabMarkers}
              stopMarkers={selectedStopMarkers}
              siteMarker={selectedSiteMarker}
              plannedPath={selectedPlannedPath}
              geofences={selectedGeofences}
              selectedMarkerId={selectedEntry?.trip.id ?? null}
              onSelectMarker={(id) => setSelectedTripId(id)}
              heightClass="h-[440px]"
            />
          </div>

          {/* Selected Cab Detail Drawer */}
          {selectedEntry && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Radio className="w-4 h-4 text-emerald-600" />
                    <h2 className="text-base font-bold text-slate-900">
                      {selectedEntry.trip.vehicleRegNo || 'Unassigned Cab'} —{' '}
                      {selectedEntry.trip.routeCode || selectedEntry.trip.routeId}
                    </h2>
                    <span
                      className={`inline-flex px-2 py-0.5 rounded border text-[11px] font-semibold ${markerBadgeClasses(
                        selectedEntry.markerStatus
                      )}`}
                    >
                      {selectedEntry.markerStatus}
                    </span>
                    {(selectedEntry.trip.gpsExempt ||
                      selectedEntry.trip.status === 'Taxi Deployed' ||
                      selectedEntry.trip.taxiDetails?.isExternalTaxi) && (
                      <span className="inline-flex px-2 py-0.5 rounded border border-amber-300 bg-amber-100 text-[11px] font-semibold text-amber-900">
                        Taxi · GPS Exempt
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {clientMap.get(selectedEntry.trip.clientId)?.name ?? selectedEntry.trip.clientId}{' '}
                    · {selectedEntry.site?.name ?? selectedEntry.trip.siteId}
                    {selectedEntry.trip.vendorId
                      ? ` · ${
                          vendorMap.get(selectedEntry.trip.vendorId)?.tradeName ??
                          selectedEntry.trip.vendorId
                        }`
                      : ''}
                    {(selectedEntry.trip.originalZoneIds ?? []).length > 0 &&
                      ` · ${(selectedEntry.trip.originalZoneIds ?? [])
                        .map((z) => zoneMap.get(z)?.code ?? z)
                        .join(', ')}`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPlaybackTrip(selectedEntry.trip)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <RouteIcon className="w-3.5 h-3.5 text-emerald-600" />
                    Replay
                  </button>

                  {canDeployTaxi &&
                    selectedEntry.trip.status !== 'Completed' &&
                    selectedEntry.trip.status !== 'Cancelled' &&
                    selectedEntry.trip.status !== 'No-show' &&
                    selectedEntry.trip.status !== 'Taxi Deployed' &&
                    !selectedEntry.trip.rateLocked && (
                      <button
                        type="button"
                        onClick={() =>
                          setTaxiModalTarget({
                            trip: selectedEntry.trip,
                            reason:
                              selectedEntry.markerStatus === 'Delayed'
                                ? 'DRIVER_LATE_PICKUP'
                                : 'CAB_DENIED',
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                      >
                        DEPLOY TAXI
                      </button>
                    )}

                  {canManage && (
                    <>
                      <button
                        type="button"
                        disabled={sharing}
                        onClick={() => void handleShareLink()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                      >
                        {copiedShare ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Share2 className="w-3.5 h-3.5 text-teal-600" />
                        )}
                        {copiedShare ? 'Link Copied' : sharing ? 'Creating...' : 'Track My Cab Link'}
                      </button>

                      <button
                        type="button"
                        disabled={simulating}
                        onClick={() => void handleSimulateGps()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-100 disabled:opacity-50"
                      >
                        <FlaskConical className="w-3.5 h-3.5" />
                        {simulating ? 'Simulating...' : 'Simulate GPS'}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {shareUrl && (
                <div className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900 flex items-center justify-between gap-2">
                  <div className="truncate">
                    <span className="font-semibold">Employee Share Link (No Phone PII): </span>
                    <span className="font-mono">{shareUrl}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(shareUrl).catch(() => undefined);
                      setCopiedShare(true);
                      window.setTimeout(() => setCopiedShare(false), 2000);
                    }}
                    className="shrink-0 rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800"
                  >
                    {copiedShare ? 'Copied' : 'Copy'}
                  </button>
                </div>
              )}

              {/* Telemetry KPI Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <div className="text-slate-500">Driver</div>
                  <div className="font-semibold text-slate-900 mt-0.5 truncate">
                    {selectedEntry.trip.driverName || 'Unassigned'}
                  </div>
                  {selectedEntry.trip.driverPhone &&
                    canShowFullPassengerPhones(userProfile, selectedEntry.trip) && (
                      <div className="text-[11px] text-slate-500 font-mono flex items-center gap-1 mt-0.5">
                        <Phone className="w-3 h-3" />
                        {selectedEntry.trip.driverPhone}
                      </div>
                    )}
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <div className="text-slate-500">Next Stop &amp; ETA</div>
                  <div className="font-semibold text-slate-900 mt-0.5 truncate">
                    {selectedEntry.nextStopLabel}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-emerald-700 mt-0.5 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {selectedEntry.etaMin != null ? `${selectedEntry.etaMin} min` : '—'}
                    {selectedEntry.delayMin > 0 && (
                      <span className="text-amber-700"> (+{selectedEntry.delayMin}m delay)</span>
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <div className="text-slate-500">Live Speed</div>
                  <div className="text-sm font-bold text-slate-900 font-mono tabular-nums mt-0.5 flex items-center gap-1">
                    <Gauge className="w-3.5 h-3.5 text-slate-500" />
                    {selectedEntry.speedKmph} km/h
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <div className="text-slate-500">Device Battery</div>
                  <div className="text-sm font-bold text-slate-900 font-mono tabular-nums mt-0.5 flex items-center gap-1">
                    <Battery className="w-3.5 h-3.5 text-slate-500" />
                    {selectedEntry.batteryPct != null ? `${selectedEntry.batteryPct}%` : '—'}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <div className="text-slate-500">Coordinates</div>
                  <div className="text-[11px] font-semibold text-slate-900 font-mono tabular-nums mt-0.5 flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-slate-500 shrink-0" />
                    {selectedEntry.lat != null && selectedEntry.lng != null
                      ? `${selectedEntry.lat.toFixed(4)}, ${selectedEntry.lng.toFixed(4)}`
                      : 'Waiting GPS'}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500">
                    <span>
                      {selectedEntry.liveLoc?.updatedAtEpochMs
                        ? formatRelativeAgeLabel(selectedEntry.liveLoc.updatedAtEpochMs)
                        : '—'}
                      {selectedEntry.liveLoc?.accuracyM != null
                        ? ` · ±${Math.round(selectedEntry.liveLoc.accuracyM)}m`
                        : ''}
                    </span>
                    {selectedEntry.lat != null && selectedEntry.lng != null && (
                      <a
                        href={buildGoogleMapsPinUrl(selectedEntry.lat, selectedEntry.lng)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 font-semibold text-teal-700 hover:underline"
                      >
                        Maps
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    )}
                  </div>
                </div>
              </div>

              {/* Passengers / Stops List */}
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" />
                  Employees on Route ({selectedEntry.trip.stops.length})
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                  {selectedEntry.trip.stops.map((stop) => (
                    <div
                      key={`${stop.employeeDocId}_${stop.sequence}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          #{stop.sequence} · {stop.employeeName}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          Plan {stop.plannedTime} ·{' '}
                          {formatStopPhoneForViewer(
                            stop.phone || '',
                            userProfile,
                            selectedEntry.trip
                          )}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded text-[11px] font-semibold border ${
                          stop.boardingStatus === 'Boarded'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : stop.boardingStatus === 'No-show'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : stop.boardingStatus === 'Cancelled'
                            ? 'bg-slate-100 text-slate-500 border-slate-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}
                      >
                        {stop.boardingStatus || 'Pending'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Live GPS & SLA Alerts Feed */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <ShieldAlert className="w-4 h-4 text-rose-600" />
            Live GPS &amp; Geofence Alerts ({openTrackingAlerts.length})
          </div>
          <span className="text-xs text-slate-500">
            Overspeed · Route Deviation · Long Stop · Late Start · No Signal · SOS
          </span>
        </div>

        {openTrackingAlerts.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500 text-center">
            No open GPS, geofence, or delay alerts right now.
          </div>
        ) : (
          <div className="space-y-2 max-h-60 overflow-y-auto">
                {openTrackingAlerts.map((alert) => {
                  const matchedTrip = alert.tripId
                    ? trips.find((t) => t.id === alert.tripId) ?? null
                    : null;
                  const canTaxiForAlert =
                    canDeployTaxi &&
                    matchedTrip &&
                    matchedTrip.status !== 'Completed' &&
                    matchedTrip.status !== 'Cancelled' &&
                    matchedTrip.status !== 'No-show' &&
                    matchedTrip.status !== 'Taxi Deployed' &&
                    !matchedTrip.rateLocked;
                  const alertReason: TaxiReasonCode =
                    alert.category === 'DRIVER_REJECTED_TRIP'
                      ? 'DRIVER_DENIED'
                      : alert.category === 'DRIVER_ACCEPT_TIMEOUT'
                      ? 'DRIVER_NO_SHOW'
                      : 'DRIVER_LATE_PICKUP';

                  return (
                    <div
                      key={alert.id}
                      className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50/60 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-rose-900">
                              {alert.category}
                            </span>
                            <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-white border border-rose-200 text-rose-700">
                              {alert.severity}
                            </span>
                            <span className="text-[11px] text-slate-500">{alert.status}</span>
                          </div>
                          <p className="text-slate-800 mt-0.5">{alert.message}</p>
                        </div>
                      </div>

                      {canManage && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {canTaxiForAlert && matchedTrip && (
                            <button
                              type="button"
                              onClick={() =>
                                setTaxiModalTarget({
                                  trip: matchedTrip,
                                  reason: alertReason,
                                  alertId: alert.id,
                                })
                              }
                              className="px-2.5 py-1 rounded bg-amber-600 text-white font-semibold hover:bg-amber-700"
                            >
                              DEPLOY TAXI
                            </button>
                          )}
                          {alert.status === 'Open' && (
                            <button
                              type="button"
                              onClick={() => void handleAlertStatus(alert.id, 'Acknowledged')}
                              className="px-2.5 py-1 rounded border border-amber-300 bg-white text-amber-800 font-semibold hover:bg-amber-50"
                            >
                              Acknowledge
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleAlertStatus(alert.id, 'Resolved')}
                            className="px-2.5 py-1 rounded border border-emerald-300 bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                          >
                            Resolve
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
          </div>
        )}
      </div>

      {/* Live Mobile GPS Location Punches Feed */}
      {userProfile?.orgType !== 'client' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <LocateFixed className="w-4 h-4 text-teal-600" />
              Live Mobile GPS Punches ({recentPunches.length})
            </div>
            <Link
              to="/duty-attendance"
              className="text-xs font-semibold text-teal-700 hover:underline inline-flex items-center gap-1"
            >
              Open Full Attendance &amp; Punch Logs
              <ExternalLink className="w-3 h-3" />
            </Link>
          </div>

          {recentPunches.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500 text-center">
              No mobile GPS location punches recorded yet. Drivers can punch location from the Driver Mobile App.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-60 overflow-y-auto">
              {recentPunches.slice(0, 12).map((p) => {
                const meta = LOCATION_PUNCH_EVENT_META[p.eventType] ?? {
                  label: p.eventType,
                  toneClass: 'bg-slate-100 text-slate-700 border-slate-200',
                };
                const isPulsing = pulsingVehicleIds.has(p.vehicleId);
                return (
                  <div
                    key={p.id}
                    className={`rounded-lg border p-3 text-xs space-y-1 transition ${
                      isPulsing
                        ? 'border-amber-400 bg-amber-50'
                        : 'border-slate-200 bg-slate-50/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-slate-900">{p.vehicleRegNo}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${meta.toneClass}`}
                      >
                        {meta.label}
                      </span>
                    </div>
                    <div className="text-slate-700 font-medium truncate">{p.driverName}</div>
                    <div className="text-[11px] text-slate-600 line-clamp-2 flex items-start gap-1">
                      <MapPin className="w-3 h-3 shrink-0 mt-0.5 text-teal-600" />
                      <span>{p.locationText}</span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500 pt-1">
                      <span>
                        {formatRelativeAgeLabel(p.timestampMs)}
                        {p.accuracyM != null ? ` · ±${p.accuracyM}m` : ''}
                      </span>
                      <a
                        href={buildGoogleMapsPinUrl(p.lat, p.lng)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 font-semibold text-teal-700 hover:underline"
                      >
                        Pin
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {playbackTrip && (
        <TripPlaybackModal
          trip={playbackTrip}
          site={siteMap.get(playbackTrip.siteId) ?? null}
          config={configsMap.get(playbackTrip.clientId) ?? null}
          actorUid={userProfile?.uid ?? userProfile?.email}
          onClose={() => setPlaybackTrip(null)}
          onSimulated={loadData}
        />
      )}

      {taxiModalTarget && userProfile && (
        <DeployTaxiModal
          isOpen
          currentUser={userProfile}
          initialTrip={taxiModalTarget.trip}
          initialReason={taxiModalTarget.reason}
          triggerAlertId={taxiModalTarget.alertId ?? null}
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
          onClose={() => setTaxiModalTarget(null)}
          onDeployed={async (res) => {
            showToast({
              title: 'Replacement Taxi Deployed',
              description: `Taxi ${res.deployment.taxiRegNo} deployed; ₹${res.deduction.amount.toLocaleString()} deduction logged.`,
              variant: 'success',
            });
            await loadData();
          }}
        />
      )}
    </div>
  );
};
