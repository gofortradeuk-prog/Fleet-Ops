import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Bell,
  CalendarDays,
  CheckCheck,
  ChevronRight,
  Clock,
  LocateFixed,
  LogOut,
  MessageSquare,
  Navigation,
  RefreshCw,
  ShieldCheck,
  UserCircle2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { DriverAuthGate } from '../../components/driver/DriverAuthGate';
import { DriverDutyPanel } from '../../components/driver/DriverDutyPanel';
import { DriverProfileTab } from '../../components/driver/DriverProfileTab';
import { DriverSosModal } from '../../components/driver/DriverSosModal';
import { DriverTrackingHealth } from '../../components/driver/DriverTrackingHealth';
import { DriverTripExecutionView } from '../../components/driver/DriverTripExecutionView';
import { DriverTripListCard } from '../../components/driver/DriverTripListCard';
import { PWAInstallButton } from '../../components/driver/PWAInstallButton';
import { auth } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import {
  cacheDriverSnapshot,
  checkTripStopsAllDropped,
  escalateAcceptTimeoutAlert,
  evaluateDriverAppEligibility,
  executeAcceptTrip,
  executeCompleteDutyCycle,
  executeCompleteTrip,
  executeEndDuty,
  executeReachedDrop,
  executeRejectTrip,
  executeStartDuty,
  executeStartTrip,
  executeStopArrival,
  executeStopBoarded,
  executeStopCallAttempt,
  executeStopDropped,
  executeStopNoShow,
  executeSubmitDriverIssue,
  executeTriggerSos,
  fetchDriverAppSettings,
  fetchDriverByIdForSimulation,
  flushDriverMutationQueue,
  getOrCreateDriverDeviceId,
  getTodayIso,
  listenForDeviceSessionTakeover,
  loadDriverDocuments,
  loadDriverDutyLogs,
  loadDriverMasterLookups,
  loadDriverSitesAndZones,
  loadDriverVehicles,
  playNewTripChime,
  pushDriverLiveGps,
  readCachedDriverSnapshot,
  readQueuedDriverMutations,
  resolveDriverForFirebaseUser,
  runOrQueueDriverMutation,
  signOutDriverApp,
  subscribeDriverCabStatus,
  subscribeDriverTrips,
  type DriverAlertIssueCategory,
  type DriverMasterLookups,
} from '../../services/driverApp.service';
import { handleTripRejectedOrExpiredToFreeCab } from '../../services/controlDesk.service';
import {
  acquireMobileGpsFix,
  flushOfflineLocationPunches,
  publishOnDutyMobileGps,
  recordLocationPunch,
  resolveStandingLocationName,
  type MobileGpsFix,
} from '../../services/cabTracker.service';
import {
  markDriverMessageRead,
  subscribeDriverMessages,
} from '../../services/messaging.service';
import { subscribeDriverTaxiReassignments } from '../../services/taxi.service';
import { playTripAssignedPing } from '../../lib/soundAlerts';
import {
  finalizeTripGpsMetrics,
  flushOfflineTrackPoints,
  publishDriverLivePositionAndTrack,
  runInstantSimulatedTripGps,
  saveDriverTrackingConsent,
} from '../../services/tracking.service';
import {
  ANDROID_FOREGROUND_NOTIFICATION_BODY,
  ANDROID_FOREGROUND_NOTIFICATION_TITLE,
  checkDriverPushPermission,
  createAdaptiveGpsState,
  evaluateAdaptiveGpsSample,
  getDeviceBatteryPct,
  getNativePlatform,
  initDriverPushNotifications,
  isNativeDriverApp,
  listenNativeAppState,
  probeWebLocationPermission,
  readAlwaysLocationConfirmed,
  readBatteryExemptionConfirmed,
  saveAlwaysLocationConfirmed,
  saveBatteryExemptionConfirmed,
  startDriverLocationWatch,
  type HealthStatusState,
  type TrackingCadenceMode,
  type TrackingHealthSnapshot,
} from '../../services/nativeDriver.service';
import type {
  CabStatusRecord,
  DriverDutyLogRecord,
  DriverRecord,
  DriverShiftSlot,
  VehicleRecord,
} from '../../types/fleet';
import type { SiteRecord, ZoneRecord } from '../../types/masters';
import type {
  DriverChecklistState,
  TripGeofenceSuggestion,
  TripRecord,
} from '../../types/roster';
import type { TaxiDeploymentRecord } from '../../types/taxi';
import type { MessageRecord } from '../../types/messaging';
import type { VendorDocumentRecord } from '../../types/vendor';

type DriverBottomTab = 'today' | 'upcoming' | 'active' | 'health' | 'profile';

export const DriverAppPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const simulateDriverId = searchParams.get('simulateDriverId');
  const { userProfile, authReady } = useAuth();

  const [fbUser, setFbUser] = useState<FirebaseUser | null>(() => auth.currentUser);
  const [authInitialized, setAuthInitialized] = useState(false);

  const deviceId = useMemo(() => getOrCreateDriverDeviceId(), []);
  const [enablePhoneOtp, setEnablePhoneOtp] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [driver, setDriver] = useState<DriverRecord | null>(null);
  const [blockedDriver, setBlockedDriver] = useState<DriverRecord | null>(null);
  const [blockedReason, setBlockedReason] = useState<string | null>(null);
  const [allBlockReasons, setAllBlockReasons] = useState<string[]>([]);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [deviceRevoked, setDeviceRevoked] = useState(false);

  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [documents, setDocuments] = useState<VendorDocumentRecord[]>([]);
  const [dutyLogs, setDutyLogs] = useState<DriverDutyLogRecord[]>([]);
  const [cabStatus, setCabStatus] = useState<CabStatusRecord | null>(null);
  const [driverSites, setDriverSites] = useState<SiteRecord[]>([]);
  const [driverZones, setDriverZones] = useState<ZoneRecord[]>([]);
  const [lookups, setLookups] = useState<DriverMasterLookups>({
    clients: {},
    sites: {},
    shifts: {},
    vehicleTypes: {},
    rosterConfigs: {},
    globalSettings: {
      enableDriverPhoneOtp: false,
      emergencyContactPhones: [],
      driverAcceptTimeoutMin: 30,
    },
  });

  const [activeTab, setActiveTab] = useState<DriverBottomTab>('today');
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [sosModalOpen, setSosModalOpen] = useState(false);
  const [sosActive, setSosActive] = useState(false);
  const [newTripAlertBanner, setNewTripAlertBanner] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [gpsHealthError, setGpsHealthError] = useState<string | null>(null);
  const [backgroundedWarning, setBackgroundedWarning] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [liveSpeedKmph, setLiveSpeedKmph] = useState<number | null>(null);
  const [liveAccuracyM, setLiveAccuracyM] = useState<number | null>(null);
  const [lastFixAtMs, setLastFixAtMs] = useState<number | null>(null);
  const [cadenceMode, setCadenceMode] = useState<TrackingCadenceMode>('moving');
  const [cadenceIntervalSec, setCadenceIntervalSec] = useState<number>(12);
  const [batteryPctState, setBatteryPctState] = useState<number | null>(null);
  const [locPermissionState, setLocPermissionState] = useState<HealthStatusState>('unknown');
  const [alwaysLocConfirmed, setAlwaysLocConfirmed] = useState<boolean>(() =>
    readAlwaysLocationConfirmed()
  );
  const [batteryExemptConfirmed, setBatteryExemptConfirmed] = useState<boolean>(() =>
    readBatteryExemptionConfirmed()
  );
  const [pushPermission, setPushPermission] = useState<
    'granted' | 'denied' | 'prompt' | 'unsupported'
  >('prompt');
  const [pushTokenActive, setPushTokenActive] = useState(false);
  const [pushReason, setPushReason] = useState<string | null>(null);
  const [geofencePrompt, setGeofencePrompt] = useState<TripGeofenceSuggestion | null>(null);
  const [dismissedGeofenceIds, setDismissedGeofenceIds] = useState<Set<string>>(() => new Set());
  const [taxiReassignments, setTaxiReassignments] = useState<TaxiDeploymentRecord[]>([]);
  const [simulatingGps, setSimulatingGps] = useState(false);
  const [savingConsent, setSavingConsent] = useState(false);
  const [driverMessages, setDriverMessages] = useState<MessageRecord[]>([]);
  const [messagesOpen, setMessagesOpen] = useState(false);

  const isNativeApp = useMemo(() => isNativeDriverApp(), []);
  const driverPlatform = useMemo(() => getNativePlatform(), []);

  const seenTripIdsRef = useRef<Set<string> | null>(null);
  const seenMsgIdsRef = useRef<Set<string> | null>(null);
  const lastDirectiveRef = useRef<string>('NONE');
  const adaptiveGpsRef = useRef(createAdaptiveGpsState());
  const latestCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const wakeLockSentinelRef = useRef<{ release: () => Promise<void> } | null>(null);

  const canSimulateDriver = Boolean(
    simulateDriverId &&
      userProfile &&
      (userProfile.role === 'SUPER_ADMIN' ||
        userProfile.role === 'ADMIN' ||
        userProfile.permissions?.trips?.edit ||
        userProfile.permissions?.drivers?.view)
  );
  const isSimulationMode = Boolean(simulateDriverId && canSimulateDriver);

  const actorUid = useMemo(
    () => fbUser?.uid || userProfile?.uid || driver?.id || 'driver_session',
    [driver?.id, fbUser?.uid, userProfile?.uid]
  );

  const handleQueueSync = useCallback(async () => {
    const mutationCount = await flushDriverMutationQueue(driver?.id);
    const trackCount = await flushOfflineTrackPoints().catch(() => 0);
    const punchCount = await flushOfflineLocationPunches().catch(() => 0);
    return mutationCount + trackCount + punchCount;
  }, [driver?.id]);

  const onlineStatus = useOnlineStatus(handleQueueSync);

  // Sync queued count badge on load
  useEffect(() => {
    onlineStatus.setPendingCount(readQueuedDriverMutations(driver?.id).length);
  }, [driver?.id, onlineStatus]);

  // Listen to Firebase Auth state directly so Google & Phone OTP work smoothly
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
      setAuthInitialized(true);
    });
    return () => unsub();
  }, []);

  // Load public setting for Phone OTP toggle
  useEffect(() => {
    void fetchDriverAppSettings().then((s) => {
      setEnablePhoneOtp(s.enableDriverPhoneOtp);
    });
  }, []);

  const hydrateDriverWorkspace = useCallback(async () => {
    if (!authInitialized) return;
    if (simulateDriverId && !authReady) return;

    setLoading(true);
    setLookupError(null);
    setDeviceRevoked(false);

    try {
      // Simulator mode for Admins
      if (simulateDriverId) {
        if (!canSimulateDriver) {
          setDriver(null);
          setBlockedDriver(null);
          setLookupError(
            'Admin simulation requires an active Portal session with trips.edit or drivers.view permission.'
          );
          setLoading(false);
          return;
        }
        const simDriver = await fetchDriverByIdForSimulation(simulateDriverId);
        if (!simDriver) {
          setDriver(null);
          setLookupError('Simulated driver record not found.');
          setLoading(false);
          return;
        }
        const [docs, vehs, dLogs, geoRef] = await Promise.all([
          loadDriverDocuments(simDriver.id),
          loadDriverVehicles(simDriver),
          loadDriverDutyLogs(simDriver.id),
          loadDriverSitesAndZones(),
        ]);
        setDocuments(docs);
        setVehicles(vehs);
        setDutyLogs(dLogs);
        setDriverSites(geoRef.sites);
        setDriverZones(geoRef.zones);
        setBlockedDriver(null);
        setBlockedReason(null);
        setDriver(simDriver);
        setLoading(false);
        return;
      }

      // Standard Driver Auth flow
      if (!fbUser) {
        setDriver(null);
        setBlockedDriver(null);
        setBlockedReason(null);
        setLoading(false);
        return;
      }

      const resolved = await resolveDriverForFirebaseUser(fbUser, deviceId);
      if (!resolved.driver) {
        setDriver(null);
        setBlockedDriver(null);
        setLookupError(resolved.blockReason || 'Driver account not found.');
        setLoading(false);
        return;
      }

      const docs = await loadDriverDocuments(resolved.driver.id);
      setDocuments(docs);
      const eligibility = evaluateDriverAppEligibility(resolved.driver, docs);
      if (!eligibility.allowed) {
        setDriver(null);
        setBlockedDriver(resolved.driver);
        setBlockedReason(eligibility.primaryReason);
        setAllBlockReasons(eligibility.allReasons);
        setLoading(false);
        return;
      }

      const [vehs, dLogs, geoRef] = await Promise.all([
        loadDriverVehicles(resolved.driver),
        loadDriverDutyLogs(resolved.driver.id),
        loadDriverSitesAndZones(),
      ]);
      setVehicles(vehs);
      setDutyLogs(dLogs);
      setDriverSites(geoRef.sites);
      setDriverZones(geoRef.zones);
      setBlockedDriver(null);
      setBlockedReason(null);
      setAllBlockReasons([]);
      setDriver(resolved.driver);
    } catch (err) {
      // Offline fallback to cached driver snapshot if network unavailable
      if (simulateDriverId) {
        const cached = readCachedDriverSnapshot(simulateDriverId);
        if (cached) {
          setDriver(cached.driver);
          setTrips(cached.trips);
          setVehicles(cached.vehicles);
          setDocuments(cached.documents);
          setDutyLogs(cached.dutyLogs);
          setLookups(cached.lookups);
        }
      }
      setLookupError(err instanceof Error ? err.message : 'Unable to load driver workspace');
    } finally {
      setLoading(false);
    }
  }, [authInitialized, authReady, canSimulateDriver, deviceId, fbUser, simulateDriverId]);

  useEffect(() => {
    void hydrateDriverWorkspace();
  }, [hydrateDriverWorkspace]);

  // Single-active-device takeover listener (skipped in Admin Simulator mode)
  useEffect(() => {
    if (!driver || isSimulationMode) return;
    return listenForDeviceSessionTakeover(driver.id, deviceId, () => {
      setDeviceRevoked(true);
    });
  }, [deviceId, driver, isSimulationMode]);

  // Real-time Trips listener + Offline Cache update + New Trip Sound/Vibrate alert
  useEffect(() => {
    if (!driver) return;

    // Seed immediately from offline cache while live listener connects
    const cached = readCachedDriverSnapshot(driver.id);
    if (cached) {
      setTrips(cached.trips);
      setLookups(cached.lookups);
    }

    const unsub = subscribeDriverTrips(
      driver.id,
      (incomingTrips) => {
        setTrips(incomingTrips);

        const incomingIds = new Set(incomingTrips.map((t) => t.id));
        if (seenTripIdsRef.current !== null) {
          const newlyAdded = incomingTrips.filter(
            (t) =>
              !seenTripIdsRef.current!.has(t.id) &&
              t.status !== 'Completed' &&
              t.status !== 'Cancelled'
          );
          if (newlyAdded.length > 0) {
            playNewTripChime();
            setNewTripAlertBanner(
              `New trip assigned: ${newlyAdded[0].routeCode || newlyAdded[0].routeId} (${
                newlyAdded[0].date
              } · ${newlyAdded[0].shiftTime || ''})`
            );
          }
        }
        seenTripIdsRef.current = incomingIds;

        void loadDriverMasterLookups(incomingTrips).then((masterLookups) => {
          setLookups(masterLookups);
          cacheDriverSnapshot({
            driverId: driver.id,
            cachedAt: new Date().toISOString(),
            driver,
            trips: incomingTrips,
            vehicles,
            documents,
            dutyLogs,
            lookups: masterLookups,
          });
        });
      },
      () => {
        // Offline read error falls back silently to cached trips
      }
    );

    return () => unsub();
  }, [documents, driver, dutyLogs, vehicles]);

  // Active duty log & cab status for today
  const todayIso = getTodayIso();
  const activeDutyLog = useMemo(
    () =>
      dutyLogs.find(
        (l) => l.dutyDate === todayIso && (l.status === 'ON_DUTY' || l.status === 'DUTY_COMPLETE')
      ) ?? null,
    [dutyLogs, todayIso]
  );

  const activeVehicle = useMemo(() => {
    const vid = activeDutyLog?.vehicleId || driver?.currentDutyVehicleId || driver?.defaultVehicleId;
    if (!vid) return null;
    return vehicles.find((v) => v.id === vid) ?? null;
  }, [activeDutyLog?.vehicleId, driver?.currentDutyVehicleId, driver?.defaultVehicleId, vehicles]);

  // Live cabStatus subscription (receives supervisor directives + shows Free Cab confirmation)
  useEffect(() => {
    const vehicleId = activeDutyLog?.vehicleId || driver?.currentDutyVehicleId;
    if (!vehicleId) {
      setCabStatus(null);
      return;
    }
    const unsub = subscribeDriverCabStatus(vehicleId, (nextStatus) => {
      setCabStatus(nextStatus);
      const nextDirective = nextStatus?.supervisorDirective || 'NONE';
      if (nextDirective !== 'NONE' && nextDirective !== lastDirectiveRef.current) {
        playTripAssignedPing(80);
      }
      lastDirectiveRef.current = nextDirective;
    });
    return () => unsub();
  }, [activeDutyLog?.vehicleId, driver?.currentDutyVehicleId]);

  // Real-time in-app Messaging Centre messages for Driver (zero-cost in-app alert)
  useEffect(() => {
    if (!driver?.id) {
      setDriverMessages([]);
      return;
    }
    const unsub = subscribeDriverMessages(driver.id, (rows) => {
      setDriverMessages(rows);
      const unreadIds = new Set(rows.filter((r) => !r.readByRecipient).map((r) => r.id));
      if (seenMsgIdsRef.current !== null) {
        const fresh = rows.find((r) => !r.readByRecipient && !seenMsgIdsRef.current!.has(r.id));
        if (fresh) {
          playNewTripChime();
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate([180, 90, 180]);
          }
          setNewTripAlertBanner(
            `Message (${fresh.routeCode || fresh.tripId}): ${fresh.finalText.slice(0, 80)}${
              fresh.finalText.length > 80 ? '...' : ''
            }`
          );
        }
      }
      seenMsgIdsRef.current = unreadIds;
    });
    return () => unsub();
  }, [driver?.id]);

  // Active & filtered trip lists
  const todayTrips = useMemo(
    () => trips.filter((t) => t.date === todayIso && t.status !== 'Cancelled'),
    [todayIso, trips]
  );

  const upcomingTrips = useMemo(
    () => trips.filter((t) => t.date > todayIso && t.status !== 'Cancelled'),
    [todayIso, trips]
  );

  const activeTrip = useMemo(() => {
    if (selectedTripId) {
      const found = trips.find((t) => t.id === selectedTripId);
      if (found) return found;
    }
    return trips.find((t) => t.status === 'In Progress') ?? null;
  }, [selectedTripId, trips]);

  // Active trips eligible for GPS capture: In Progress, SOS active, or within X min before shiftTime
  const inProgressTrip = useMemo(
    () => trips.find((t) => t.status === 'In Progress') ?? null,
    [trips]
  );

  const dutyCompleteGate = useMemo(() => {
    if (!inProgressTrip) {
      return { allowed: true, blockMessage: null, pendingNames: [] as string[] };
    }
    const check = checkTripStopsAllDropped(inProgressTrip);
    if (!check.ready) {
      return {
        allowed: false,
        blockMessage: 'Drop all employees first',
        pendingNames: check.pendingNames,
      };
    }
    return { allowed: true, blockMessage: null, pendingNames: [] as string[] };
  }, [inProgressTrip]);

  const preStartTrackingTrip = useMemo(() => {
    if (inProgressTrip) return null;
    const now = new Date();
    for (const t of todayTrips) {
      if (t.status === 'Completed' || t.status === 'Cancelled' || t.status === 'No-show') {
        continue;
      }
      if (!t.shiftTime || !/^\d{2}:\d{2}$/.test(t.shiftTime)) continue;
      const leadMin = lookups.rosterConfigs[t.clientId]?.trackingLeadMinBeforeStart ?? 15;
      if (leadMin <= 0) continue;
      const [hh, mm] = t.shiftTime.split(':').map(Number);
      const startDt = new Date();
      startDt.setHours(hh, mm, 0, 0);
      const diffMin = (startDt.getTime() - now.getTime()) / 60_000;
      if (diffMin <= leadMin && diffMin >= -120) {
        return t;
      }
    }
    return null;
  }, [inProgressTrip, todayTrips, lookups.rosterConfigs]);

  const trackedTrip = inProgressTrip ?? preStartTrackingTrip;
  const hasTrackingConsent = Boolean(driver?.trackingConsentAt) || isSimulationMode;
  const trackingActive = Boolean(
    driver && hasTrackingConsent && (trackedTrip || sosActive || activeDutyLog)
  );

  // Real-time listener for trips reassigned from this driver to an external taxi (Phase 9D)
  useEffect(() => {
    if (!driver?.id) {
      setTaxiReassignments([]);
      return;
    }
    const unsub = subscribeDriverTaxiReassignments(driver.id, setTaxiReassignments);
    return () => unsub();
  }, [driver?.id]);

  const todayTaxiReassignments = useMemo(
    () => taxiReassignments.filter((r) => r.date === todayIso),
    [taxiReassignments, todayIso]
  );

  // Screen Wake Lock + backgrounding detector during live tracking
  useEffect(() => {
    if (!trackingActive) {
      setWakeLockActive(false);
      setBackgroundedWarning(false);
      if (wakeLockSentinelRef.current) {
        void wakeLockSentinelRef.current.release().catch(() => undefined);
        wakeLockSentinelRef.current = null;
      }
      return;
    }

    const requestWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (kind: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (nav.wakeLock && document.visibilityState === 'visible') {
          const sentinel = await nav.wakeLock.request('screen');
          wakeLockSentinelRef.current = sentinel;
          setWakeLockActive(true);
        }
      } catch {
        setWakeLockActive(false);
      }
    };

    void requestWakeLock();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (!isNativeApp) {
          setBackgroundedWarning(true);
        }
        setWakeLockActive(false);
      } else {
        setBackgroundedWarning(false);
        void requestWakeLock();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (wakeLockSentinelRef.current) {
        void wakeLockSentinelRef.current.release().catch(() => undefined);
        wakeLockSentinelRef.current = null;
      }
      setWakeLockActive(false);
    };
  }, [isNativeApp, trackingActive]);

  // Refresh tracking health probes (permissions, battery, native foreground state)
  const refreshTrackingHealth = useCallback(async () => {
    const [pushPerm, batPct, webLoc] = await Promise.all([
      checkDriverPushPermission(),
      getDeviceBatteryPct(),
      isNativeApp ? Promise.resolve<HealthStatusState>('unknown') : probeWebLocationPermission(),
    ]);
    setPushPermission(pushPerm);
    setBatteryPctState(batPct);
    if (!isNativeApp) {
      setLocPermissionState(webLoc);
    } else if (lastFixAtMs && !gpsHealthError) {
      setLocPermissionState('ok');
    }
    setAlwaysLocConfirmed(readAlwaysLocationConfirmed());
    setBatteryExemptConfirmed(readBatteryExemptionConfirmed());
  }, [gpsHealthError, isNativeApp, lastFixAtMs]);

  useEffect(() => {
    if (!driver) return;
    void refreshTrackingHealth();
    let cleanup: () => void = () => undefined;
    void listenNativeAppState((isActive) => {
      if (isActive) {
        setBackgroundedWarning(false);
        void refreshTrackingHealth();
      }
    }).then((unsub) => {
      cleanup = unsub;
    });
    return () => cleanup();
  }, [driver, refreshTrackingHealth]);

  // Initialize native FCM push notifications (or Web Push fallback) using existing /deviceTokens
  useEffect(() => {
    if (!driver || !fbUser || isSimulationMode) return;
    let disposed = false;
    let cleanupPush: () => void = () => undefined;

    void initDriverPushNotifications({
      uid: fbUser.uid,
      driverId: driver.id,
      requestPermission: false,
      onToken: () => {
        if (!disposed) setPushTokenActive(true);
      },
      onNotificationReceived: (title, body) => {
        if (disposed) return;
        playNewTripChime();
        setNewTripAlertBanner(body ? `${title}: ${body}` : title);
      },
      onNotificationTapped: () => {
        if (!disposed) setActiveTab('today');
      },
    }).then(({ result, cleanup }) => {
      if (disposed) {
        cleanup();
        return;
      }
      cleanupPush = cleanup;
      setPushPermission(result.permission);
      setPushTokenActive(Boolean(result.token));
      setPushReason(result.reason ?? null);
    });

    return () => {
      disposed = true;
      cleanupPush();
    };
  }, [driver, fbUser, isSimulationMode]);

  const handleRequestPushPermission = useCallback(async () => {
    if (!driver || !fbUser) return;
    const { result } = await initDriverPushNotifications({
      uid: fbUser.uid,
      driverId: driver.id,
      requestPermission: true,
      onToken: () => setPushTokenActive(true),
      onNotificationReceived: (title, body) => {
        playNewTripChime();
        setNewTripAlertBanner(body ? `${title}: ${body}` : title);
      },
    });
    setPushPermission(result.permission);
    setPushTokenActive(Boolean(result.token));
    setPushReason(result.reason ?? null);
  }, [driver, fbUser]);

  // Background geolocation (Capacitor foreground service on native, Web Geolocation fallback)
  // + adaptive battery-saving cadence (reduces writes when stationary, ramps up when moving)
  // Reuses existing pushDriverLiveGps & publishDriverLivePositionAndTrack (liveLocations + trackPoints)
  useEffect(() => {
    if (!driver || !trackingActive) {
      setGpsHealthError(null);
      return;
    }

    const activeCfg = trackedTrip ? lookups.rosterConfigs[trackedTrip.clientId] ?? null : null;
    let disposed = false;
    let stopWatcher: (() => Promise<void>) | null = null;

    void startDriverLocationWatch({
      backgroundTitle: ANDROID_FOREGROUND_NOTIFICATION_TITLE,
      backgroundMessage: ANDROID_FOREGROUND_NOTIFICATION_BODY,
      distanceFilterM: Math.min(25, activeCfg?.gpsUpdateDistanceM ?? 25),
      requestPermissions: true,
      onLocation: (sample) => {
        if (disposed) return;
        setGpsHealthError(null);
        setLocPermissionState('ok');
        latestCoordsRef.current = { lat: sample.lat, lng: sample.lng };
        setLiveSpeedKmph(sample.speedKmph);
        setLiveAccuracyM(sample.accuracyM);
        setLastFixAtMs(sample.timestampMs);

        const decision = evaluateAdaptiveGpsSample({
          state: adaptiveGpsRef.current,
          sample,
          configuredIntervalSec: activeCfg?.gpsUpdateIntervalSec ?? 12,
          configuredDistanceM: activeCfg?.gpsUpdateDistanceM ?? 50,
          noSignalAlertMin: activeCfg?.noSignalAlertMin ?? 5,
        });
        setCadenceMode(decision.mode);
        setCadenceIntervalSec(Math.round(decision.intervalMs / 1000));

        if (!decision.shouldPublish) {
          return;
        }

        const readBatteryAndPublish = async () => {
          const batteryPct = await getDeviceBatteryPct();
          if (!disposed) setBatteryPctState(batteryPct);

          await pushDriverLiveGps({
            actorUid,
            driver,
            tripId: trackedTrip?.id ?? null,
            vehicleId: activeDutyLog?.vehicleId ?? trackedTrip?.vehicleId ?? null,
            lat: sample.lat,
            lng: sample.lng,
            speedKmph: sample.speedKmph,
            heading: sample.heading,
          });

          if (trackedTrip) {
            const site = lookups.sites[trackedTrip.siteId] ?? null;
            const res = await publishDriverLivePositionAndTrack({
              actorUid,
              trip: {
                ...trackedTrip,
                vehicleId:
                  trackedTrip.vehicleId ?? activeDutyLog?.vehicleId ?? null,
              },
              site,
              config: activeCfg,
              lat: sample.lat,
              lng: sample.lng,
              speedKmph: sample.speedKmph,
              heading: sample.heading,
              accuracyM: sample.accuracyM,
              batteryPct,
            });
            if (
              res.geofenceSuggestion &&
              !dismissedGeofenceIds.has(res.geofenceSuggestion.id)
            ) {
              setGeofencePrompt(res.geofenceSuggestion);
            }
          } else if (activeDutyLog?.vehicleId) {
            const address = await resolveStandingLocationName(
              sample.lat,
              sample.lng,
              driverSites,
              driverZones
            ).catch(() => null);
            await publishOnDutyMobileGps({
              actorUid,
              driver,
              vehicle: { id: activeDutyLog.vehicleId },
              lat: sample.lat,
              lng: sample.lng,
              address,
            });
          }
        };

        void readBatteryAndPublish();
      },
      onError: (err) => {
        if (disposed) return;
        if (err.code === 'NOT_AUTHORIZED') {
          setLocPermissionState('error');
        }
        setGpsHealthError(err.message);
      },
    }).then((handle) => {
      if (disposed) {
        void handle.stop();
        return;
      }
      stopWatcher = handle.stop;
    });

    return () => {
      disposed = true;
      if (stopWatcher) {
        void stopWatcher();
      }
    };
  }, [
    activeDutyLog?.vehicleId,
    actorUid,
    dismissedGeofenceIds,
    driver,
    driverSites,
    driverZones,
    lookups.rosterConfigs,
    lookups.sites,
    sosActive,
    trackedTrip,
    trackingActive,
  ]);

  const showTempNotice = (msg: string) => {
    setBannerNotice(msg);
    window.setTimeout(() => {
      setBannerNotice((cur) => (cur === msg ? null : cur));
    }, 4500);
  };

  const getCurrentCoords = (): { lat: number | null; lng: number | null } => ({
    lat: latestCoordsRef.current?.lat ?? null,
    lng: latestCoordsRef.current?.lng ?? null,
  });

  const captureBestEffortCoords = async (): Promise<{
    lat: number | null;
    lng: number | null;
  }> => {
    if (latestCoordsRef.current) return latestCoordsRef.current;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return { lat: null, lng: null };
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          latestCoordsRef.current = coords;
          resolve(coords);
        },
        () => resolve({ lat: null, lng: null }),
        { enableHighAccuracy: true, timeout: 4500, maximumAge: 15000 }
      );
    });
  };

  // ---------------------------------------------------------------------------
  // ACTION HANDLERS (ONLINE + OFFLINE QUEUE FALLBACK)
  // ---------------------------------------------------------------------------
  const handleStartDuty = async (params: {
    vehicle: VehicleRecord;
    driverSlot: DriverShiftSlot;
    startOdometer: number | null;
    startOdometerPhotoDataUrl: string | null;
  }) => {
    if (!driver) return;
    setBusy(true);
    try {
      const gpsResult = await acquireMobileGpsFix(driverSites, driverZones).catch(() => null);
      const fallback = !gpsResult?.fix ? await captureBestEffortCoords() : null;
      const lat = gpsResult?.fix?.lat ?? fallback?.lat ?? null;
      const lng = gpsResult?.fix?.lng ?? fallback?.lng ?? null;
      if (lat != null && lng != null) {
        latestCoordsRef.current = { lat, lng };
        setLastFixAtMs(gpsResult?.fix?.timestampMs ?? Date.now());
        if (gpsResult?.fix) {
          setLiveAccuracyM(gpsResult.fix.accuracyM);
          setLiveSpeedKmph(gpsResult.fix.speedKmph);
        }
      }
      const checkInLocationText =
        gpsResult?.locationText ??
        (lat != null && lng != null
          ? await resolveStandingLocationName(lat, lng, driverSites, driverZones).catch(() => null)
          : null);

      const res = await runOrQueueDriverMutation({
        kind: 'START_DUTY',
        driverId: driver.id,
        actorUid,
        payload: {
          driver,
          vehicle: params.vehicle,
          driverSlot: params.driverSlot,
          startOdometer: params.startOdometer,
          startOdometerPhotoDataUrl: params.startOdometerPhotoDataUrl,
          lat,
          lng,
          checkInLocationText,
        },
        onlineExecutor: async () => {
          const created = await executeStartDuty({
            actorUid,
            driver,
            vehicle: params.vehicle,
            driverSlot: params.driverSlot,
            startOdometer: params.startOdometer,
            startOdometerPhotoDataUrl: params.startOdometerPhotoDataUrl,
            lat,
            lng,
            checkInLocationText,
          });
          setDutyLogs((prev) => [created, ...prev]);
          if (lat != null && lng != null) {
            await recordLocationPunch({
              actorUid,
              driver,
              vehicle: params.vehicle,
              dutyId: created.id,
              dutyDate: created.dutyDate,
              driverSlot: params.driverSlot,
              eventType: 'duty_started',
              locationText: checkInLocationText || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
              lat,
              lng,
              accuracyM: gpsResult?.fix?.accuracyM ?? null,
              speedKmph: gpsResult?.fix?.speedKmph ?? 0,
              heading: gpsResult?.fix?.heading ?? 0,
              punchSource: gpsResult?.fix?.source ?? 'mobile-gps',
              updateLiveCab: false,
            }).catch(() => undefined);
          }
        },
      });
      if (res.queued) {
        const optimistic: DriverDutyLogRecord = {
          id: `offline_${Date.now()}`,
          driverId: driver.id,
          driverName: driver.name,
          driverPhone: driver.phone || null,
          driverSlot: params.driverSlot,
          vehicleId: params.vehicle.id,
          vehicleRegNo: params.vehicle.regNo,
          ownerVendorId: driver.ownerVendorId,
          parentVendorId: driver.parentVendorId ?? null,
          dutyDate: todayIso,
          status: 'ON_DUTY',
          checkInAt: new Date().toISOString(),
          checkInLat: lat,
          checkInLng: lng,
          checkInLocationText,
          startOdometer: params.startOdometer,
          isActive: true,
          isDeleted: false,
          createdBy: actorUid,
          updatedBy: actorUid,
          createdAt: null,
          updatedAt: null,
        };
        setDutyLogs((prev) => [optimistic, ...prev]);
        onlineStatus.setPendingCount(readQueuedDriverMutations(driver.id).length);
        showTempNotice('Offline: Duty check-in queued for sync.');
      } else {
        showTempNotice(`Duty started with cab ${params.vehicle.regNo}.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteDuty = async (dutyLog: DriverDutyLogRecord) => {
    if (!driver) return;
    if (!dutyCompleteGate.allowed) {
      showTempNotice(dutyCompleteGate.blockMessage || 'Drop all employees first');
      return;
    }
    setBusy(true);
    try {
      const capturedAtIso = new Date().toISOString();
      const gpsResult = await acquireMobileGpsFix(driverSites, driverZones).catch(() => null);
      const fallback = !gpsResult?.fix ? await captureBestEffortCoords() : null;
      const lat = gpsResult?.fix?.lat ?? fallback?.lat ?? null;
      const lng = gpsResult?.fix?.lng ?? fallback?.lng ?? null;
      const locationText =
        gpsResult?.locationText ??
        (lat != null && lng != null
          ? await resolveStandingLocationName(lat, lng, driverSites, driverZones).catch(() => null)
          : null);
      const vehicleObj =
        activeVehicle ??
        vehicles.find((v) => v.id === dutyLog.vehicleId) ??
        ({
          id: dutyLog.vehicleId,
          regNo: dutyLog.vehicleRegNo,
          vehicleTypeId: '',
          seatingCapacity: 4,
          ownerVendorId: dutyLog.ownerVendorId,
          parentVendorId: dutyLog.parentVendorId ?? null,
          assignedClientIds: [],
        } as unknown as VehicleRecord);

      const res = await runOrQueueDriverMutation({
        kind: 'COMPLETE_DUTY',
        driverId: driver.id,
        actorUid,
        payload: {
          dutyLog,
          driver,
          vehicle: vehicleObj,
          activeTrip: inProgressTrip,
          sites: driverSites,
          zones: driverZones,
          lat,
          lng,
          capturedAtIso,
        },
        onlineExecutor: async () => {
          const out = await executeCompleteDutyCycle({
            actorUid,
            dutyLog,
            driver,
            vehicle: vehicleObj,
            activeTrip: inProgressTrip,
            sites: driverSites,
            zones: driverZones,
            lat,
            lng,
            capturedAtIso,
          });
          setDutyLogs((prev) => prev.map((l) => (l.id === out.dutyLog.id ? out.dutyLog : l)));
          if (lat != null && lng != null) {
            await recordLocationPunch({
              actorUid,
              driver,
              vehicle: vehicleObj,
              dutyId: dutyLog.id,
              dutyDate: dutyLog.dutyDate,
              driverSlot: dutyLog.driverSlot,
              eventType: 'reported_at_hub',
              locationText: locationText || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
              lat,
              lng,
              accuracyM: gpsResult?.fix?.accuracyM ?? null,
              speedKmph: gpsResult?.fix?.speedKmph ?? 0,
              heading: gpsResult?.fix?.heading ?? 0,
              punchSource: gpsResult?.fix?.source ?? 'mobile-gps',
              updateLiveCab: false,
            }).catch(() => undefined);
          }
        },
      });
      if (res.queued) {
        setDutyLogs((prev) =>
          prev.map((l) =>
            l.id === dutyLog.id ? { ...l, status: 'DUTY_COMPLETE', dutyCompletedAt: capturedAtIso } : l
          )
        );
        onlineStatus.setPendingCount(readQueuedDriverMutations(driver.id).length);
        showTempNotice('Offline: Cab Free queued with original GPS & timestamp.');
      } else {
        showTempNotice('Supervisor notified. Wait for next roster.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleEndDuty = async (params: {
    dutyLog: DriverDutyLogRecord;
    endOdometer: number | null;
    endOdometerPhotoDataUrl: string | null;
    concludedReason?: string | null;
  }) => {
    if (!driver) return;
    setBusy(true);
    try {
      const gpsResult = await acquireMobileGpsFix(driverSites, driverZones).catch(() => null);
      const fallback = !gpsResult?.fix ? getCurrentCoords() : null;
      const lat = gpsResult?.fix?.lat ?? fallback?.lat ?? null;
      const lng = gpsResult?.fix?.lng ?? fallback?.lng ?? null;
      const checkOutLocationText =
        gpsResult?.locationText ??
        (lat != null && lng != null
          ? await resolveStandingLocationName(lat, lng, driverSites, driverZones).catch(() => null)
          : null);
      const vehicleObj =
        activeVehicle ?? vehicles.find((v) => v.id === params.dutyLog.vehicleId) ?? null;
      const isShiftLimit = params.concludedReason === 'shift_limit_exceeded';

      const res = await runOrQueueDriverMutation({
        kind: 'END_DUTY',
        driverId: driver.id,
        actorUid,
        payload: {
          driver,
          dutyLog: params.dutyLog,
          vehicle: vehicleObj,
          endOdometer: params.endOdometer,
          endOdometerPhotoDataUrl: params.endOdometerPhotoDataUrl,
          lat,
          lng,
          checkOutLocationText,
          concludedReason: params.concludedReason ?? null,
        },
        onlineExecutor: async () => {
          const updated = await executeEndDuty({
            actorUid,
            driver,
            dutyLog: params.dutyLog,
            vehicle: vehicleObj,
            endOdometer: params.endOdometer,
            endOdometerPhotoDataUrl: params.endOdometerPhotoDataUrl,
            lat,
            lng,
            checkOutLocationText,
            concludedReason: params.concludedReason ?? null,
          });
          setDutyLogs((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
          if (lat != null && lng != null) {
            await recordLocationPunch({
              actorUid,
              driver,
              vehicle: vehicleObj ?? {
                id: params.dutyLog.vehicleId,
                regNo: params.dutyLog.vehicleRegNo,
                ownerVendorId: params.dutyLog.ownerVendorId,
                parentVendorId: params.dutyLog.parentVendorId ?? null,
              },
              dutyId: params.dutyLog.id,
              dutyDate: params.dutyLog.dutyDate,
              driverSlot: params.dutyLog.driverSlot,
              eventType: isShiftLimit ? 'shift_concluded_14h' : 'duty_ended',
              locationText: checkOutLocationText || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
              lat,
              lng,
              accuracyM: gpsResult?.fix?.accuracyM ?? null,
              speedKmph: gpsResult?.fix?.speedKmph ?? 0,
              heading: gpsResult?.fix?.heading ?? 0,
              punchSource: gpsResult?.fix?.source ?? 'mobile-gps',
              notes: isShiftLimit ? 'Auto-concluded at 14h max shift policy' : null,
              updateLiveCab: false,
            }).catch(() => undefined);
          }
        },
      });
      if (res.queued) {
        setDutyLogs((prev) =>
          prev.map((l) =>
            l.id === params.dutyLog.id
              ? {
                  ...l,
                  status: 'OFF_DUTY',
                  checkOutLat: lat,
                  checkOutLng: lng,
                  checkOutLocationText,
                  concludedReason: params.concludedReason ?? null,
                }
              : l
          )
        );
        onlineStatus.setPendingCount(readQueuedDriverMutations(driver.id).length);
        showTempNotice('Offline: Off-duty sign-off queued.');
      } else {
        showTempNotice(
          isShiftLimit
            ? 'Duty auto-concluded after 14h max shift limit.'
            : 'Signed off duty for today.'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePunchLocation = async (params: {
    dutyLog: DriverDutyLogRecord;
    fix: MobileGpsFix | null;
    locationText: string;
    notes?: string;
  }) => {
    if (!driver) return;
    if (!params.fix) {
      showTempNotice('Enable mobile GPS permission to punch cab location.');
      return;
    }
    setBusy(true);
    try {
      const vehicleObj =
        activeVehicle ??
        vehicles.find((v) => v.id === params.dutyLog.vehicleId) ?? {
          id: params.dutyLog.vehicleId,
          regNo: params.dutyLog.vehicleRegNo,
          ownerVendorId: params.dutyLog.ownerVendorId,
          parentVendorId: params.dutyLog.parentVendorId ?? null,
        };
      const out = await recordLocationPunch({
        actorUid,
        driver,
        vehicle: vehicleObj,
        dutyId: params.dutyLog.id,
        dutyDate: params.dutyLog.dutyDate,
        driverSlot: params.dutyLog.driverSlot,
        eventType: 'location_punch',
        locationText: params.locationText,
        lat: params.fix.lat,
        lng: params.fix.lng,
        accuracyM: params.fix.accuracyM,
        speedKmph: params.fix.speedKmph,
        heading: params.fix.heading,
        punchSource: params.fix.source,
        notes: params.notes || null,
        updateLiveCab: true,
      });
      latestCoordsRef.current = { lat: params.fix.lat, lng: params.fix.lng };
      setLastFixAtMs(params.fix.timestampMs);
      setLiveAccuracyM(params.fix.accuracyM);
      setLiveSpeedKmph(params.fix.speedKmph);
      showTempNotice(
        out.queued
          ? 'Offline: Cab GPS location punch saved and queued for sync.'
          : `Cab GPS location punched: ${params.locationText}`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptTrip = async (trip: TripRecord) => {
    if (!driver) return;
    setBusy(true);
    try {
      const { lat, lng } = getCurrentCoords();
      const res = await runOrQueueDriverMutation({
        kind: 'ACCEPT_TRIP',
        driverId: driver.id,
        actorUid,
        payload: { driver, tripId: trip.id, lat, lng },
        onlineExecutor: async () => {
          await executeAcceptTrip({ actorUid, driver, trip, lat, lng });
        },
      });
      if (res.queued) {
        setTrips((prev) =>
          prev.map((t) =>
            t.id === trip.id
              ? { ...t, status: 'Dispatched', driverAcceptedAt: new Date().toISOString() }
              : t
          )
        );
        onlineStatus.setPendingCount(readQueuedDriverMutations(driver.id).length);
        showTempNotice('Offline: Trip acceptance queued.');
      } else {
        showTempNotice(`Accepted trip ${trip.routeCode || trip.routeId}.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRejectTrip = async (trip: TripRecord, reason: string) => {
    if (!driver) return;
    setBusy(true);
    try {
      const vehicleObj = activeVehicle ?? vehicles.find((v) => v.id === trip.vehicleId) ?? null;
      const res = await runOrQueueDriverMutation({
        kind: 'REJECT_TRIP',
        driverId: driver.id,
        actorUid,
        payload: {
          driver,
          tripId: trip.id,
          reason,
          vehicle: vehicleObj,
          dutyLog: activeDutyLog,
          sites: driverSites,
          zones: driverZones,
        },
        onlineExecutor: async () => {
          await executeRejectTrip({
            actorUid,
            driver,
            trip,
            reason,
            vehicle: vehicleObj,
            dutyLog: activeDutyLog,
            sites: driverSites,
            zones: driverZones,
          });
        },
      });
      setTrips((prev) => prev.filter((t) => t.id !== trip.id));
      if (selectedTripId === trip.id) {
        setSelectedTripId(null);
        setActiveTab('today');
      }
      if (res.queued) {
        onlineStatus.setPendingCount(readQueuedDriverMutations(driver.id).length);
        showTempNotice('Offline: Trip rejection queued.');
      } else {
        showTempNotice('Trip returned to dispatch queue; cab marked FREE.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTimeoutEscalate = useCallback(
    async (trip: TripRecord) => {
      if (!driver || !navigator.onLine) return;
      try {
        await escalateAcceptTimeoutAlert({ actorUid, driver, trip });
        if (trip.supervisorAllocAt && !trip.driverAcceptedAt) {
          const vehicleObj =
            activeVehicle ?? vehicles.find((v) => v.id === trip.vehicleId) ?? null;
          await handleTripRejectedOrExpiredToFreeCab({
            actorUid,
            trip,
            driver,
            vehicle: vehicleObj,
            dutyLog: activeDutyLog,
            sites: driverSites,
            zones: driverZones,
            reason: 'Accept timeout SLA expired',
          });
        }
      } catch {
        // Avoid duplicate toast noise on timeout SLA
      }
    },
    [activeDutyLog, activeVehicle, actorUid, driver, driverSites, driverZones, vehicles]
  );

  const handleStartTrip = async (params: {
    trip: TripRecord;
    checklist: DriverChecklistState;
    startOdometer: number | null;
    startOdometerPhotoDataUrl: string | null;
    guardBoarded: boolean;
    guardNotBoardedNote?: string;
  }) => {
    if (!driver) return;
    setBusy(true);
    try {
      const { lat, lng } = getCurrentCoords();
      const res = await runOrQueueDriverMutation({
        kind: 'START_TRIP',
        driverId: driver.id,
        actorUid,
        payload: {
          driver,
          tripId: params.trip.id,
          checklist: params.checklist,
          startOdometer: params.startOdometer,
          startOdometerPhotoDataUrl: params.startOdometerPhotoDataUrl,
          guardBoarded: params.guardBoarded,
          guardNotBoardedNote: params.guardNotBoardedNote,
          lat,
          lng,
        },
        onlineExecutor: async () => {
          await executeStartTrip({
            actorUid,
            driver,
            trip: params.trip,
            checklist: params.checklist,
            startOdometer: params.startOdometer,
            startOdometerPhotoDataUrl: params.startOdometerPhotoDataUrl,
            guardBoarded: params.guardBoarded,
            guardNotBoardedNote: params.guardNotBoardedNote,
            lat,
            lng,
          });
        },
      });
      if (res.queued) {
        setTrips((prev) =>
          prev.map((t) =>
            t.id === params.trip.id
              ? { ...t, status: 'In Progress', startOdometer: params.startOdometer }
              : t
          )
        );
        onlineStatus.setPendingCount(readQueuedDriverMutations(driver.id).length);
        showTempNotice('Offline: Trip start queued for sync.');
      } else {
        showTempNotice('Trip started — drive safely!');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleStopArrived = async (trip: TripRecord, stopSequence: number) => {
    if (!driver) return;
    setBusy(true);
    try {
      const { lat, lng } = getCurrentCoords();
      const nowIso = new Date().toISOString();
      const res = await runOrQueueDriverMutation({
        kind: 'ARRIVED_STOP',
        driverId: driver.id,
        actorUid,
        payload: { driver, tripId: trip.id, stopSequence, lat, lng },
        onlineExecutor: async () => {
          await executeStopArrival({ actorUid, driver, trip, stopSequence, lat, lng });
        },
      });
      if (res.queued) {
        setTrips((prev) =>
          prev.map((t) =>
            t.id === trip.id
              ? {
                  ...t,
                  stops: t.stops.map((s) =>
                    s.sequence === stopSequence ? { ...s, waitingStartedAt: nowIso } : s
                  ),
                }
              : t
          )
        );
        onlineStatus.setPendingCount(readQueuedDriverMutations(driver.id).length);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleStopCallAttempt = async (trip: TripRecord, stopSequence: number) => {
    if (!driver) return;
    await runOrQueueDriverMutation({
      kind: 'CALL_STOP',
      driverId: driver.id,
      actorUid,
      payload: { tripId: trip.id, stopSequence },
      onlineExecutor: async () => {
        await executeStopCallAttempt({ actorUid, trip, stopSequence });
      },
    });
  };

  const handleStopBoarded = async (
    trip: TripRecord,
    stopSequence: number,
    otpVerified: boolean
  ) => {
    if (!driver) return;
    setBusy(true);
    try {
      const { lat, lng } = getCurrentCoords();
      const res = await runOrQueueDriverMutation({
        kind: 'BOARDED_STOP',
        driverId: driver.id,
        actorUid,
        payload: { driver, tripId: trip.id, stopSequence, otpVerified, lat, lng },
        onlineExecutor: async () => {
          await executeStopBoarded({ actorUid, driver, trip, stopSequence, otpVerified, lat, lng });
        },
      });
      if (res.queued) {
        setTrips((prev) =>
          prev.map((t) =>
            t.id === trip.id
              ? {
                  ...t,
                  stops: t.stops.map((s) =>
                    s.sequence === stopSequence
                      ? { ...s, boardingStatus: 'Boarded', otpVerified }
                      : s
                  ),
                }
              : t
          )
        );
        onlineStatus.setPendingCount(readQueuedDriverMutations(driver.id).length);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleStopDropped = async (trip: TripRecord, stopSequence: number) => {
    if (!driver) return;
    setBusy(true);
    try {
      const { lat, lng } = getCurrentCoords();
      const nowIso = new Date().toISOString();
      const res = await runOrQueueDriverMutation({
        kind: 'DROPPED_STOP',
        driverId: driver.id,
        actorUid,
        payload: { driver, tripId: trip.id, stopSequence, lat, lng },
        onlineExecutor: async () => {
          await executeStopDropped({ actorUid, driver, trip, stopSequence, lat, lng });
        },
      });
      if (res.queued) {
        setTrips((prev) =>
          prev.map((t) =>
            t.id === trip.id
              ? {
                  ...t,
                  stops: t.stops.map((s) =>
                    s.sequence === stopSequence
                      ? { ...s, boardingStatus: 'Dropped', dropped: true, droppedAt: nowIso }
                      : s
                  ),
                }
              : t
          )
        );
        onlineStatus.setPendingCount(readQueuedDriverMutations(driver.id).length);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleStopNoShow = async (params: {
    trip: TripRecord;
    stopSequence: number;
    reason: string;
    photoDataUrl: string | null;
  }) => {
    if (!driver) return;
    setBusy(true);
    try {
      const { lat, lng } = getCurrentCoords();
      const res = await runOrQueueDriverMutation({
        kind: 'NO_SHOW_STOP',
        driverId: driver.id,
        actorUid,
        payload: {
          driver,
          tripId: params.trip.id,
          stopSequence: params.stopSequence,
          reason: params.reason,
          photoDataUrl: params.photoDataUrl,
          lat,
          lng,
        },
        onlineExecutor: async () => {
          await executeStopNoShow({
            actorUid,
            driver,
            trip: params.trip,
            stopSequence: params.stopSequence,
            reason: params.reason,
            photoDataUrl: params.photoDataUrl,
            lat,
            lng,
          });
        },
      });
      if (res.queued) {
        setTrips((prev) =>
          prev.map((t) =>
            t.id === params.trip.id
              ? {
                  ...t,
                  stops: t.stops.map((s) =>
                    s.sequence === params.stopSequence ? { ...s, boardingStatus: 'No-show' } : s
                  ),
                }
              : t
          )
        );
        onlineStatus.setPendingCount(readQueuedDriverMutations(driver.id).length);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleReachedDrop = async (trip: TripRecord) => {
    if (!driver) return;
    setBusy(true);
    try {
      const { lat, lng } = getCurrentCoords();
      const res = await runOrQueueDriverMutation({
        kind: 'REACHED_DROP',
        driverId: driver.id,
        actorUid,
        payload: { driver, tripId: trip.id, lat, lng },
        onlineExecutor: async () => {
          await executeReachedDrop({ actorUid, driver, trip, lat, lng });
        },
      });
      if (res.queued) {
        setTrips((prev) =>
          prev.map((t) =>
            t.id === trip.id
              ? {
                  ...t,
                  driverEvents: [
                    ...(t.driverEvents ?? []),
                    {
                      id: `ev_${Date.now()}`,
                      type: 'REACHED_DROP',
                      label: 'Reached drop',
                      timestamp: new Date().toISOString(),
                    },
                  ],
                }
              : t
          )
        );
        onlineStatus.setPendingCount(readQueuedDriverMutations(driver.id).length);
      } else {
        showTempNotice('Drop arrival logged. Enter closing odometer to finish.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteTrip = async (params: {
    trip: TripRecord;
    endOdometer: number | null;
    tollAmount: number;
    parkingAmount: number;
    notes: string;
    endOdometerPhotoDataUrl: string | null;
    tollReceiptPhotoDataUrl: string | null;
  }) => {
    if (!driver) return;
    setBusy(true);
    try {
      const { lat, lng } = getCurrentCoords();
      const res = await runOrQueueDriverMutation({
        kind: 'COMPLETE_TRIP',
        driverId: driver.id,
        actorUid,
        payload: {
          driver,
          tripId: params.trip.id,
          endOdometer: params.endOdometer,
          tollAmount: params.tollAmount,
          parkingAmount: params.parkingAmount,
          notes: params.notes,
          endOdometerPhotoDataUrl: params.endOdometerPhotoDataUrl,
          tollReceiptPhotoDataUrl: params.tollReceiptPhotoDataUrl,
          lat,
          lng,
        },
        onlineExecutor: async () => {
          await executeCompleteTrip({
            actorUid,
            driver,
            trip: params.trip,
            endOdometer: params.endOdometer,
            tollAmount: params.tollAmount,
            parkingAmount: params.parkingAmount,
            notes: params.notes,
            endOdometerPhotoDataUrl: params.endOdometerPhotoDataUrl,
            tollReceiptPhotoDataUrl: params.tollReceiptPhotoDataUrl,
            lat,
            lng,
          });
          const odoKm =
            typeof params.trip.startOdometer === 'number' &&
            typeof params.endOdometer === 'number' &&
            params.endOdometer >= params.trip.startOdometer
              ? Number((params.endOdometer - params.trip.startOdometer).toFixed(1))
              : null;
          await finalizeTripGpsMetrics({
            actorUid,
            trip: params.trip,
            config: lookups.rosterConfigs[params.trip.clientId] ?? null,
            odometerKm: odoKm,
          }).catch(() => undefined);
        },
      });
      if (res.queued) {
        setTrips((prev) =>
          prev.map((t) =>
            t.id === params.trip.id ? { ...t, status: 'Completed', endOdometer: params.endOdometer } : t
          )
        );
        onlineStatus.setPendingCount(readQueuedDriverMutations(driver.id).length);
        showTempNotice('Offline: Trip completion queued for sync.');
      } else {
        showTempNotice('Trip completed and GPS distance audited.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmGeofence = async (suggestion: TripGeofenceSuggestion) => {
    if (!activeTrip || !driver) return;
    setDismissedGeofenceIds((prev) => new Set(prev).add(suggestion.id));
    setGeofencePrompt(null);
    if (suggestion.kind === 'ARRIVED_STOP' && typeof suggestion.stopSequence === 'number') {
      await handleStopArrived(activeTrip, suggestion.stopSequence);
      showTempNotice(`Confirmed arrival at Stop #${suggestion.stopSequence}.`);
    } else if (suggestion.kind === 'REACHED_OFFICE') {
      await handleReachedDrop(activeTrip);
    }
  };

  const handleDismissGeofence = (suggestion: TripGeofenceSuggestion) => {
    setDismissedGeofenceIds((prev) => new Set(prev).add(suggestion.id));
    setGeofencePrompt(null);
  };

  const handleSimulateTripGps = async (trip: TripRecord) => {
    if (!driver) return;
    setSimulatingGps(true);
    try {
      const cfg = lookups.rosterConfigs[trip.clientId] ?? null;
      const site = lookups.sites[trip.siteId] ?? null;
      const res = await runInstantSimulatedTripGps({
        actorUid,
        trip: {
          ...trip,
          vehicleId: trip.vehicleId ?? activeDutyLog?.vehicleId ?? null,
          driverId: trip.driverId ?? driver.id,
        },
        site,
        config: cfg,
        injectSpeedOrDeviationAlert: true,
      });
      showTempNotice(
        `Simulated ${res.pointsWritten} GPS points (${res.gpsKm ?? 0} km)${
          res.geofenceTriggered ? ' · Geofence hit!' : ''
        }`
      );
    } catch (err) {
      showTempNotice(err instanceof Error ? err.message : 'GPS simulation failed.');
    } finally {
      setSimulatingGps(false);
    }
  };

  const handleAcceptConsent = async () => {
    if (!driver) return;
    setSavingConsent(true);
    try {
      const ts = await saveDriverTrackingConsent({ actorUid, driverId: driver.id });
      setDriver((prev) => (prev ? { ...prev, trackingConsentAt: ts } : prev));
      showTempNotice('Location tracking consent saved.');
    } catch (err) {
      showTempNotice(err instanceof Error ? err.message : 'Unable to save tracking consent.');
    } finally {
      setSavingConsent(false);
    }
  };

  const handleSubmitIssue = async (params: {
    trip: TripRecord;
    issueType: DriverAlertIssueCategory;
    description: string;
    photoDataUrl: string | null;
  }) => {
    if (!driver) return;
    setBusy(true);
    try {
      const { lat, lng } = getCurrentCoords();
      const res = await runOrQueueDriverMutation({
        kind: 'ISSUE_REPORT',
        driverId: driver.id,
        actorUid,
        payload: {
          driver,
          tripId: params.trip.id,
          issueType: params.issueType,
          description: params.description,
          photoDataUrl: params.photoDataUrl,
          lat,
          lng,
        },
        onlineExecutor: async () => {
          await executeSubmitDriverIssue({
            actorUid,
            driver,
            trip: params.trip,
            issueType: params.issueType,
            description: params.description,
            photoDataUrl: params.photoDataUrl,
            lat,
            lng,
          });
        },
      });
      if (res.queued) {
        onlineStatus.setPendingCount(readQueuedDriverMutations(driver.id).length);
        showTempNotice('Offline: Issue alert queued for immediate sync.');
      } else {
        showTempNotice('Issue alert sent to Transport Control Desk.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTriggerSos = async (note: string) => {
    if (!driver) return;
    setBusy(true);
    try {
      const { lat, lng } = getCurrentCoords();
      setSosActive(true);
      await runOrQueueDriverMutation({
        kind: 'SOS',
        driverId: driver.id,
        actorUid,
        payload: { driver, tripId: activeTrip?.id ?? null, lat, lng, note },
        onlineExecutor: async () => {
          await executeTriggerSos({
            actorUid,
            driver,
            trip: activeTrip ?? null,
            lat,
            lng,
            note,
          });
        },
      });
      showTempNotice('SOS EMERGENCY ALERT TRANSMITTED!');
    } finally {
      setBusy(false);
    }
  };

  // Gate view when loading / unauthenticated / blocked / device revoked
  if (loading || !driver || blockedDriver || deviceRevoked) {
    return (
      <DriverAuthGate
        loading={loading}
        authEmailOrPhone={fbUser?.email || fbUser?.phoneNumber || null}
        enablePhoneOtp={enablePhoneOtp}
        lookupError={lookupError}
        blockedDriver={blockedDriver}
        blockedReason={blockedReason}
        allBlockReasons={allBlockReasons}
        driverDocuments={documents}
        actorUid={actorUid}
        deviceTakeoverRevoked={deviceRevoked}
        onRetryResolve={hydrateDriverWorkspace}
        onRenewalUploaded={(docItem) => setDocuments((prev) => [docItem, ...prev])}
      />
    );
  }

  const emergencyPhones = Array.from(
    new Set([
      ...lookups.globalSettings.emergencyContactPhones,
      ...Object.values(lookups.rosterConfigs).flatMap((c) => c.emergencyContactPhones || []),
    ])
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-24">
      {/* Simulator Banner for Admins */}
      {isSimulationMode && (
        <div className="bg-teal-900 text-white px-3 py-2 text-xs flex items-center justify-between gap-2">
          <span>
            Admin Simulator: Viewing as <strong>{driver.name}</strong> ({driver.phone})
          </span>
          <Link to="/trips" className="underline font-semibold shrink-0">
            Exit Simulator
          </Link>
        </div>
      )}

      {/* Compact Sticky Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-3 py-2.5">
        <div className="max-w-lg mx-auto flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 truncate">{driver.name}</div>
            <div className="flex items-center gap-2 mt-0.5">
              {onlineStatus.isSyncing ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-700">
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  Syncing ({onlineStatus.pendingCount})
                </span>
              ) : !onlineStatus.isOnline ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700">
                  <WifiOff className="w-3 h-3" />
                  Offline
                  {onlineStatus.pendingCount > 0 ? ` · ${onlineStatus.pendingCount} queued` : ''}
                </span>
              ) : onlineStatus.pendingCount > 0 ? (
                <button
                  type="button"
                  onClick={() => void onlineStatus.runSync()}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 underline"
                >
                  <RefreshCw className="w-3 h-3" />
                  Sync {onlineStatus.pendingCount} pending
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                  <Wifi className="w-3 h-3" />
                  Online
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />

            <button
              type="button"
              onClick={() => setMessagesOpen(true)}
              aria-label="Open driver messages"
              className="relative min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 bg-white text-slate-700 flex items-center justify-center hover:bg-slate-50"
            >
              <MessageSquare className="w-4 h-4" />
              {driverMessages.filter((m) => !m.readByRecipient).length > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {driverMessages.filter((m) => !m.readByRecipient).length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setSosModalOpen(true)}
              className={`min-h-[40px] px-3 rounded-xl text-xs font-extrabold tracking-wide inline-flex items-center gap-1.5 text-white ${
                sosActive ? 'bg-rose-700 animate-pulse' : 'bg-rose-600 hover:bg-rose-700'
              }`}
            >
              <AlertOctagon className="w-4 h-4" />
              SOS
            </button>

            {!isSimulationMode && (
              <button
                type="button"
                onClick={() => void signOutDriverApp()}
                title="Sign out"
                className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 text-slate-600 flex items-center justify-center hover:bg-slate-50"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Persistent Live Tracking & Health Banners */}
      {trackingActive && (
        <button
          type="button"
          onClick={() => setActiveTab('health')}
          className="w-full bg-teal-900 text-white px-3 py-2 text-xs text-left hover:bg-teal-950 transition-colors"
        >
          <div className="max-w-lg mx-auto flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold truncate">
              <LocateFixed className="w-3.5 h-3.5 text-teal-300 animate-pulse shrink-0" />
              <span className="truncate">
                {isNativeApp
                  ? ANDROID_FOREGROUND_NOTIFICATION_BODY
                  : 'Keep this app open for live tracking'}
              </span>
            </span>
            <span className="font-mono tabular-nums text-[11px] text-teal-200 shrink-0">
              {liveSpeedKmph !== null ? `${liveSpeedKmph} km/h` : 'GPS'} ·{' '}
              {cadenceMode === 'stationary' ? `Save ${cadenceIntervalSec}s` : `${cadenceIntervalSec}s`}
            </span>
          </div>
        </button>
      )}

      {gpsHealthError && (
        <div className="bg-rose-700 text-white px-3 py-2.5 text-xs font-semibold">
          <div className="max-w-lg mx-auto flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{gpsHealthError}</span>
          </div>
        </div>
      )}

      {backgroundedWarning && trackingActive && (
        <div className="bg-amber-500 text-slate-950 px-3 py-2 text-xs font-bold">
          <div className="max-w-lg mx-auto flex items-center justify-between gap-2">
            <span>App went to background — keep FleetOps open so GPS updates stay uninterrupted.</span>
            <button
              type="button"
              onClick={() => setBackgroundedWarning(false)}
              className="underline shrink-0"
            >
              OK
            </button>
          </div>
        </div>
      )}

      {/* First-Login GPS Consent Gate */}
      {!hasTrackingConsent && !isSimulationMode && (
        <div className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-6 space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
              <LocateFixed className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Live Trip Location Consent
              </h2>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                To safeguard employees and verify trip distance, FleetOps captures your phone&apos;s
                GPS location <strong>only during active shifts and assigned trips</strong>.
                Tracking stops automatically when your trip completes and you sign off duty.
              </p>
            </div>
            <ul className="text-xs text-slate-700 space-y-1.5 bg-slate-50 rounded-xl p-3 border border-slate-200">
              <li>• Active only from pre-start window until trip completion.</li>
              <li>• Never tracks outside your duty hours.</li>
              <li>• Keeps your screen awake while driving an active route.</li>
            </ul>
            <button
              type="button"
              disabled={savingConsent}
              onClick={() => void handleAcceptConsent()}
              className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-extrabold hover:bg-slate-800 disabled:opacity-50"
            >
              {savingConsent ? 'Saving Consent...' : 'Agree & Enable Trip Tracking'}
            </button>
          </div>
        </div>
      )}

      {/* Main Mobile Container */}
      <main className="max-w-lg mx-auto px-3 pt-3 space-y-4">
        {newTripAlertBanner && (
          <div className="rounded-2xl bg-teal-600 text-white p-3.5 flex items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-2.5 text-xs font-semibold">
              <Bell className="w-4 h-4 shrink-0" />
              <span>{newTripAlertBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setNewTripAlertBanner(null)}
              className="text-xs font-bold underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {bannerNotice && (
          <div className="rounded-xl bg-slate-900 text-white px-3.5 py-2.5 text-xs font-medium flex items-center justify-between">
            <span>{bannerNotice}</span>
          </div>
        )}

        {todayTaxiReassignments.length > 0 && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 space-y-1.5 text-xs text-amber-950">
            <div className="font-extrabold flex items-center gap-1.5 text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              Trip reassigned to taxi
            </div>
            {todayTaxiReassignments.slice(0, 3).map((dep) => (
              <div
                key={dep.id}
                className="rounded-lg bg-white border border-amber-200 px-2.5 py-2 text-[11px] text-slate-800"
              >
                <div className="font-semibold">
                  Route {dep.routeCodes.join(', ')} reassigned to Taxi {dep.taxiRegNo}
                </div>
                <div className="text-slate-600 mt-0.5">
                  Reason: {dep.reasonLabel} · Deduction logged: ₹{dep.deductionAmount.toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'today' && (
          <div className="space-y-4">
            <DriverDutyPanel
              driver={driver}
              vehicles={vehicles}
              activeDutyLog={activeDutyLog}
              cabStatus={cabStatus}
              sites={driverSites}
              zones={driverZones}
              dutyCompleteAllowed={dutyCompleteGate.allowed}
              dutyCompleteBlockMessage={dutyCompleteGate.blockMessage}
              pendingDropNames={dutyCompleteGate.pendingNames}
              busy={busy}
              lastGpsFixAtMs={lastFixAtMs}
              lastGpsAccuracyM={liveAccuracyM}
              lastSpeedKmph={liveSpeedKmph}
              onStartDuty={handleStartDuty}
              onCompleteDuty={handleCompleteDuty}
              onEndDuty={handleEndDuty}
              onPunchLocation={handlePunchLocation}
            />

            <div className="flex items-center justify-between px-1">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Today&apos;s Trips ({todayTrips.length})
              </h2>
              <span className="text-xs font-mono text-slate-500">{todayIso}</span>
            </div>

            {todayTrips.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-1">
                <ShieldCheck className="w-7 h-7 text-slate-300 mx-auto" />
                <div className="text-sm font-bold text-slate-800">No trips scheduled today</div>
                <p className="text-xs text-slate-500">
                  New trip dispatches will alert you automatically here.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {todayTrips.map((t) => (
                  <DriverTripListCard
                    key={t.id}
                    trip={t}
                    clientName={lookups.clients[t.clientId]?.name ?? t.clientId}
                    siteName={lookups.sites[t.siteId]?.name ?? t.siteId}
                    shiftName={lookups.shifts[t.shiftId]?.name ?? t.shiftTime ?? t.shiftId}
                    busy={busy}
                    onAccept={handleAcceptTrip}
                    onReject={handleRejectTrip}
                    onTimeoutEscalate={handleTimeoutEscalate}
                    onOpenTrip={(tripItem) => {
                      setSelectedTripId(tripItem.id);
                      setActiveTab('active');
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'upcoming' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Upcoming Roster Trips ({upcomingTrips.length})
              </h2>
            </div>

            {upcomingTrips.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-1">
                <CalendarDays className="w-7 h-7 text-slate-300 mx-auto" />
                <div className="text-sm font-bold text-slate-800">No upcoming trips yet</div>
                <p className="text-xs text-slate-500">
                  Tomorrow&apos;s published roster trips appear here as soon as assigned.
                </p>
              </div>
            ) : (
              upcomingTrips.map((t) => (
                <DriverTripListCard
                  key={t.id}
                  trip={t}
                  clientName={lookups.clients[t.clientId]?.name ?? t.clientId}
                  siteName={lookups.sites[t.siteId]?.name ?? t.siteId}
                  shiftName={lookups.shifts[t.shiftId]?.name ?? t.shiftTime ?? t.shiftId}
                  busy={busy}
                  onAccept={handleAcceptTrip}
                  onReject={handleRejectTrip}
                  onTimeoutEscalate={handleTimeoutEscalate}
                  onOpenTrip={(tripItem) => {
                    setSelectedTripId(tripItem.id);
                    setActiveTab('active');
                  }}
                />
              ))
            )}
          </div>
        )}

        {activeTab === 'active' && (
          <>
            {activeTrip ? (
              <DriverTripExecutionView
                trip={activeTrip}
                clientName={lookups.clients[activeTrip.clientId]?.name ?? activeTrip.clientId}
                siteName={lookups.sites[activeTrip.siteId]?.name ?? activeTrip.siteId}
                shiftName={
                  lookups.shifts[activeTrip.shiftId]?.name ??
                  activeTrip.shiftTime ??
                  activeTrip.shiftId
                }
                maxWaitMinAtPickup={
                  lookups.rosterConfigs[activeTrip.clientId]?.maxWaitMinAtPickup ?? 3
                }
                guardMode={
                  lookups.rosterConfigs[activeTrip.clientId]?.guardRules?.guardMode ?? 'MANUAL'
                }
                requireGuardBoardedConfirm={Boolean(
                  lookups.rosterConfigs[activeTrip.clientId]?.guardRules?.chargeOnlyIfBoarded
                )}
                busy={busy}
                onBack={() => setActiveTab('today')}
                onStartTrip={handleStartTrip}
                onStopArrived={handleStopArrived}
                onStopCallAttempt={handleStopCallAttempt}
                onStopBoarded={handleStopBoarded}
                onStopDropped={handleStopDropped}
                onStopNoShow={handleStopNoShow}
                onReachedDrop={handleReachedDrop}
                onCompleteTrip={handleCompleteTrip}
                onSubmitIssue={handleSubmitIssue}
                geofencePrompt={geofencePrompt}
                onConfirmGeofence={handleConfirmGeofence}
                onDismissGeofence={handleDismissGeofence}
                onSimulateGps={handleSimulateTripGps}
                simulatingGps={simulatingGps}
              />
            ) : (
              <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-3">
                <Navigation className="w-7 h-7 text-slate-300 mx-auto" />
                <div className="text-sm font-bold text-slate-800">No Active Trip Selected</div>
                <p className="text-xs text-slate-500">
                  Open an accepted trip from Today&apos;s tab to navigate stops and log boarding.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('today')}
                  className="min-h-[44px] px-4 rounded-xl bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1"
                >
                  Go to Today&apos;s Trips
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </>
        )}

        {activeTab === 'health' && (
          <DriverTrackingHealth
            health={
              {
                platform: driverPlatform,
                isNative: isNativeApp,
                locationPermission: locPermissionState,
                locationPermissionLabel:
                  locPermissionState === 'ok'
                    ? 'Allowed'
                    : locPermissionState === 'error'
                    ? 'Denied'
                    : locPermissionState === 'warning'
                    ? 'Prompt Needed'
                    : 'Verify',
                alwaysLocationConfirmed: alwaysLocConfirmed,
                batteryOptimizationConfirmed: batteryExemptConfirmed,
                pushPermission,
                pushTokenActive,
                foregroundServiceActive: isNativeApp && trackingActive,
                wakeLockActive,
                cadenceMode,
                cadenceIntervalSec,
                lastFixAtMs,
                lastAccuracyM: liveAccuracyM,
                currentSpeedKmph: liveSpeedKmph,
                online: onlineStatus.isOnline,
                queuedCount: onlineStatus.pendingCount,
                batteryPct: batteryPctState,
                gpsError: gpsHealthError,
              } satisfies TrackingHealthSnapshot
            }
            trackingActive={trackingActive}
            pushReason={pushReason}
            onRequestPushPermission={handleRequestPushPermission}
            onConfirmAlwaysLocation={(val) => {
              saveAlwaysLocationConfirmed(val);
              setAlwaysLocConfirmed(val);
            }}
            onConfirmBatteryExempt={(val) => {
              saveBatteryExemptionConfirmed(val);
              setBatteryExemptConfirmed(val);
            }}
            onRefreshHealth={refreshTrackingHealth}
            onSyncQueue={async () => {
              await onlineStatus.runSync();
            }}
          />
        )}

        {activeTab === 'profile' && (
          <DriverProfileTab
            driver={driver}
            vehicles={vehicles}
            documents={documents}
            trips={trips}
            dutyLogs={dutyLogs}
            actorUid={actorUid}
            isSimulationMode={isSimulationMode}
            onRenewalUploaded={(docItem) => setDocuments((prev) => [docItem, ...prev])}
          />
        )}
      </main>

      {/* Bottom Thumb Tab Bar */}
      <nav className="fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 pb-[env(safe-area-inset-bottom)]">
        <div className="max-w-lg mx-auto grid grid-cols-5">
          {[
            { id: 'today' as const, label: 'Today', icon: Clock, count: todayTrips.length, warn: false },
            {
              id: 'upcoming' as const,
              label: 'Upcoming',
              icon: CalendarDays,
              count: upcomingTrips.length,
              warn: false,
            },
            {
              id: 'active' as const,
              label: 'Trip',
              icon: Navigation,
              count: inProgressTrip ? 1 : 0,
              warn: false,
            },
            {
              id: 'health' as const,
              label: 'Health',
              icon: ShieldCheck,
              count: 0,
              warn:
                Boolean(gpsHealthError) ||
                locPermissionState === 'error' ||
                (isNativeApp && (!alwaysLocConfirmed || (driverPlatform === 'android' && !batteryExemptConfirmed))) ||
                pushPermission === 'denied',
            },
            { id: 'profile' as const, label: 'Profile', icon: UserCircle2, count: 0, warn: false },
          ].map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[56px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition ${
                  selected ? 'text-teal-700 bg-teal-50/60' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {tab.count > 0 && (
                    <span className="absolute -top-1 -right-2.5 px-1 min-w-[16px] h-[16px] rounded-full bg-slate-900 text-white text-[10px] font-mono flex items-center justify-center">
                      {tab.count}
                    </span>
                  )}
                  {tab.warn && (
                    <span
                      className="absolute -top-0.5 -right-1.5 h-2.5 w-2.5 rounded-full bg-amber-500 ring-2 ring-white"
                      aria-label="Action needed"
                    />
                  )}
                </div>
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <DriverSosModal
        isOpen={sosModalOpen}
        emergencyPhones={emergencyPhones}
        sosActive={sosActive}
        busy={busy}
        onTriggerSos={handleTriggerSos}
        onClose={() => setSosModalOpen(false)}
      />

      {messagesOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full max-w-lg rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-5 h-5 text-emerald-600" />
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900">Supervisor Messages</h2>
                  <p className="text-[11px] text-slate-500">
                    Roster dispatches, cab changes &amp; cancellations
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {driverMessages.some((m) => !m.readByRecipient) && (
                  <button
                    type="button"
                    onClick={() => {
                      const unread = driverMessages.filter((m) => !m.readByRecipient);
                      unread.forEach((m) => void markDriverMessageRead(actorUid, m.id));
                      setDriverMessages((prev) =>
                        prev.map((m) => ({
                          ...m,
                          readByRecipient: true,
                          readAt: m.readAt || new Date().toISOString(),
                        }))
                      );
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-[11px] font-bold text-emerald-800"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    Mark All Read
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMessagesOpen(false)}
                  className="p-2 rounded-lg text-slate-400 hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-4 overflow-y-auto space-y-3">
              {driverMessages.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No supervisor messages yet. Dispatches will appear here automatically.
                </div>
              ) : (
                driverMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded-xl border p-3.5 space-y-2 ${
                      msg.readByRecipient
                        ? 'border-slate-200 bg-slate-50'
                        : 'border-emerald-300 bg-emerald-50/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-slate-900">
                        {msg.routeCode || msg.tripId} · {msg.date}
                      </span>
                      <span className="text-slate-500">
                        {msg.readByRecipient ? 'Read' : 'New'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-800 whitespace-pre-line leading-relaxed">
                      {msg.finalText}
                    </p>
                    {!msg.readByRecipient && (
                      <button
                        type="button"
                        onClick={() => {
                          void markDriverMessageRead(actorUid, msg.id);
                          setDriverMessages((prev) =>
                            prev.map((m) =>
                              m.id === msg.id
                                ? { ...m, readByRecipient: true, readAt: new Date().toISOString() }
                                : m
                            )
                          );
                        }}
                        className="min-h-[36px] w-full rounded-lg bg-slate-900 text-white text-xs font-bold"
                      >
                        Mark as Read
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
