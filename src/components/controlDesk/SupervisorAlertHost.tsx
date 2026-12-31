import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { collection, doc, getDoc, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  MessageSquare,
  Phone,
  Radio,
  Siren,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { db } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  getSoundPrefs,
  isWebAudioUnlocked,
  playCabFreeChime,
  playEscalationAlarm,
  playLocationPunchChime,
  playSosSiren,
  playTestBeep,
  requestDesktopNotificationPermission,
  saveSoundPrefs,
  showDesktopNotification,
  unlockWebAudio,
  type SupervisorSoundPrefs,
} from '../../lib/soundAlerts';
import { LOCATION_PUNCH_EVENT_META } from '../../lib/cabTrackerMath';
import { subscribeScopedLocationPunches } from '../../services/cabTracker.service';
import {
  acknowledgeFreeCabEvent,
  escalateFreeCabEvent,
  formatAlertTime,
  formatCabFreeHeadline,
  formatFreeDuration,
  snoozeFreeCabEvent,
  subscribeScopedCabStatuses,
  subscribeScopedFreeCabEvents,
} from '../../services/controlDesk.service';
import { listVehicleTypes } from '../../services/masters.service';
import {
  listScopedRosterConfigs,
  listScopedTrips,
  resolveAlert,
} from '../../services/trips.service';
import { listScopedUsers } from '../../services/users.service';
import { listScopedClientsSitesZones, listScopedVendors } from '../../services/vendors.service';
import { prepareMessagesForTrips } from '../../services/messaging.service';
import type { UserRecord, VendorRecord } from '../../types/auth';
import type { CabStatusRecord, FreeCabEventRecord } from '../../types/fleet';
import type { AlertRecord } from '../../types/guard';
import type { SiteRecord, VehicleTypeRecord } from '../../types/masters';
import type { MessageRecord } from '../../types/messaging';
import type { RosterConfigRecord, TripRecord } from '../../types/roster';
import type { TaxiReasonCode } from '../../types/taxi';
import { DualMapViewport } from '../maps/DualMapViewport';
import { SendQueueModal } from '../messaging/SendQueueModal';
import { DeployTaxiModal } from '../taxi/DeployTaxiModal';
import { AllocateRosterDrawer } from './AllocateRosterDrawer';

const URGENT_TRIP_ALERT_CATEGORIES = new Set([
  'DRIVER_REJECTED_TRIP',
  'DRIVER_ACCEPT_TIMEOUT',
  'CAB_RUNNING_LATE',
  'TRIP_NOT_STARTED',
]);

function mapAlertCategoryToTaxiReason(category: string): TaxiReasonCode {
  if (category === 'DRIVER_REJECTED_TRIP') return 'DRIVER_DENIED';
  if (category === 'DRIVER_ACCEPT_TIMEOUT') return 'DRIVER_NO_SHOW';
  if (category === 'CAB_RUNNING_LATE' || category === 'TRIP_NOT_STARTED') return 'DRIVER_LATE_PICKUP';
  return 'CAB_DENIED';
}

export const SupervisorAlertHost: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const isSupervisorCapable = useMemo(() => {
    if (!userProfile) return false;
    return (
      userProfile.role === 'SUPER_ADMIN' ||
      userProfile.role === 'ADMIN' ||
      userProfile.role === 'SUPERVISOR_DISPATCHER' ||
      Boolean(userProfile.permissions?.controlDesk?.view) ||
      Boolean(userProfile.permissions?.trips?.approve)
    );
  }, [userProfile]);

  const canDeployTaxi = Boolean(
    userProfile?.role === 'SUPER_ADMIN' ||
      userProfile?.role === 'ADMIN' ||
      userProfile?.permissions?.taxi?.create
  );

  const userKey = userProfile?.uid ?? userProfile?.email ?? null;
  const [prefs, setPrefs] = useState<SupervisorSoundPrefs>(() => getSoundPrefs(userKey));
  const prefsRef = useRef<SupervisorSoundPrefs>(prefs);
  prefsRef.current = prefs;
  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(() => isWebAudioUnlocked());
  const [notifPerm, setNotifPerm] = useState<NotificationPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'denied'
  );

  useEffect(() => {
    setPrefs(getSoundPrefs(userKey));
  }, [userKey]);

  const [openEvents, setOpenEvents] = useState<FreeCabEventRecord[]>([]);
  const [cabStatuses, setCabStatuses] = useState<CabStatusRecord[]>([]);
  const [urgentAlerts, setUrgentAlerts] = useState<AlertRecord[]>([]);
  const [alertUsers, setAlertUsers] = useState<UserRecord[]>([]);
  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<VehicleTypeRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [configsMap, setConfigsMap] = useState<Map<string, RosterConfigRecord>>(new Map());
  const [timingCfg, setTimingCfg] = useState({
    alertRepeatIntervalSec: 25,
    escalationMin: 3,
    snoozeDurationMin: 5,
  });
  const [updatedDetailsPrompt, setUpdatedDetailsPrompt] = useState<{
    trip: TripRecord;
    headline: string;
  } | null>(null);
  const [msgModal, setMsgModal] = useState<{
    title: string;
    subtitle?: string;
    messages: MessageRecord[];
    trips: TripRecord[];
    loading: boolean;
  } | null>(null);

  const [queueIndex, setQueueIndex] = useState(0);
  const [urgentIndex, setUrgentIndex] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [drawerEvent, setDrawerEvent] = useState<FreeCabEventRecord | null>(null);
  const [deployTaxiAlert, setDeployTaxiAlert] = useState<AlertRecord | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const prevEventsRef = useRef<Map<string, FreeCabEventRecord>>(new Map());
  const prevCabStatusRef = useRef<Map<string, CabStatusRecord>>(new Map());
  const prevUrgentAlertIdsRef = useRef<Set<string>>(new Set());
  const seenPunchIdsRef = useRef<Set<string> | null>(null);
  const escalatedIdsRef = useRef<Set<string>>(new Set());
  const selfHandledIdsRef = useRef<Set<string>>(new Set());
  const drawerEventRef = useRef<FreeCabEventRecord | null>(null);
  drawerEventRef.current = drawerEvent;
  const baseTitleRef = useRef<string>(
    typeof document !== 'undefined' ? document.title : 'FleetOps – Employee Transport'
  );

  // Load timing thresholds, reference data & admin targets for escalation/taxi notifications
  useEffect(() => {
    if (!userProfile || !isSupervisorCapable) return;
    let cancelled = false;
    const loadSettings = async () => {
      try {
        const [cfgMap, users, tripRows, vendorRows, vtRows] = await Promise.all([
          listScopedRosterConfigs(userProfile, userProfile.assignedClientIds),
          userProfile.orgType === 'platform'
            ? listScopedUsers(userProfile).catch(() => [])
            : Promise.resolve([]),
          listScopedTrips(userProfile).catch(() => [] as TripRecord[]),
          listScopedVendors(userProfile).catch(() => [] as VendorRecord[]),
          listVehicleTypes().catch(() => [] as VehicleTypeRecord[]),
        ]);
        const masters = await listScopedClientsSitesZones(userProfile, vendorRows).catch(() => ({
          clients: [],
          sites: [] as SiteRecord[],
          zones: [],
        }));
        if (cancelled) return;
        const primary = Array.from(cfgMap.values())[0];
        if (primary) {
          setTimingCfg({
            alertRepeatIntervalSec: primary.alertRepeatIntervalSec ?? 25,
            escalationMin: primary.escalationMin ?? 3,
            snoozeDurationMin: primary.snoozeDurationMin ?? 5,
          });
        }
        setConfigsMap(cfgMap);
        setAlertUsers(users);
        setTrips(tripRows);
        setVendors(vendorRows);
        setVehicleTypes(vtRows);
        setSites(masters.sites);
      } catch {
        // fallback defaults
      }
    };
    void loadSettings();
    return () => {
      cancelled = true;
    };
  }, [userProfile, isSupervisorCapable]);

  // Real-time listeners on open freeCabEvents & cabStatus
  useEffect(() => {
    if (!userProfile || !isSupervisorCapable) return;
    const unsubEvents = subscribeScopedFreeCabEvents(
      userProfile,
      (rows) => {
        const prevMap = prevEventsRef.current;
        const selfUid = userProfile.uid ?? userProfile.email;

        // Detect events acknowledged OR allocated by ANOTHER supervisor while open on our screen
        if (prevMap.size > 0) {
          for (const [id, prevEv] of prevMap.entries()) {
            if (prevEv.acknowledged) continue;
            const stillOpen = rows.find((r) => r.id === id && !r.acknowledged);
            if (!stillOpen && !selfHandledIdsRef.current.has(id)) {
              const updated = rows.find((r) => r.id === id);
              if (updated && updated.acknowledgedBy && updated.acknowledgedBy !== selfUid) {
                const handler =
                  updated.allocatedByName || updated.acknowledgedByName || 'another supervisor';
                showToast({
                  variant: 'info',
                  title: `Handled by ${handler}`,
                  description: `${updated.regNo} alert was closed.`,
                });
                if (drawerEventRef.current?.id === id) {
                  setDrawerEvent(null);
                }
              } else if (!updated) {
                // Event left the active == true query (likely allocated/closed by another supervisor)
                void getDoc(doc(db, 'freeCabEvents', id))
                  .then((snap) => {
                    if (!snap.exists()) return;
                    const resolved = snap.data() as FreeCabEventRecord;
                    const handlerUid = resolved.allocatedBy || resolved.acknowledgedBy;
                    if (handlerUid && handlerUid !== selfUid) {
                      const handler =
                        resolved.allocatedByName ||
                        resolved.acknowledgedByName ||
                        'another supervisor';
                      showToast({
                        variant: 'info',
                        title: `Handled by ${handler}`,
                        description: `${resolved.regNo} alert was closed.`,
                      });
                      if (drawerEventRef.current?.id === id) {
                        setDrawerEvent(null);
                      }
                    }
                  })
                  .catch(() => undefined);
              }
            }
          }
        }

        // Trigger instant notification + sound on brand-new unacknowledged alert
        const livePrefs = prefsRef.current;
        for (const ev of rows) {
          if (!prevMap.has(ev.id) && !ev.acknowledged) {
            if (!livePrefs.muted && isWebAudioUnlocked()) {
              playCabFreeChime(livePrefs.volumePct, livePrefs.muted);
            }
            if (typeof document !== 'undefined' && document.hidden) {
              showDesktopNotification(
                `CAB FREE · ${ev.regNo}`,
                formatCabFreeHeadline(ev),
                `cab-free-${ev.id}`
              );
            }
          }
        }

        const nextMap = new Map<string, FreeCabEventRecord>();
        rows.forEach((r) => nextMap.set(r.id, r));
        prevEventsRef.current = nextMap;
        setOpenEvents(rows);
      },
      true
    );

    const unsubCabs = subscribeScopedCabStatuses(userProfile, (cabs) => {
      const prevCabs = prevCabStatusRef.current;
      if (prevCabs.size > 0) {
        for (const c of cabs) {
          const prev = prevCabs.get(c.vehicleId);
          if (prev && prev.status !== 'OFF_DUTY' && c.status === 'OFF_DUTY') {
            showToast({
              variant: 'info',
              title: `${c.regNo} went off duty`,
              description: `${c.driverName || 'Driver'} completed shift at ${formatAlertTime(
                c.lastUpdated
              )}.`,
            });
          } else if ((!prev || prev.status !== 'SOS') && c.status === 'SOS') {
            const livePrefs = prefsRef.current;
            if (!livePrefs.muted && isWebAudioUnlocked()) {
              playSosSiren(livePrefs.volumePct, livePrefs.muted);
            }
            showToast({
              variant: 'error',
              title: `SOS ALERT · ${c.regNo}`,
              description: `Driver ${c.driverName || ''} triggered emergency SOS.`,
            });
          }
        }
      }
      const next = new Map<string, CabStatusRecord>();
      cabs.forEach((c) => next.set(c.vehicleId, c));
      prevCabStatusRef.current = next;
      setCabStatuses(cabs);
    });

    const alertQuery =
      userProfile.orgType === 'vendor'
        ? query(
            collection(db, 'alerts'),
            where('vendorId', '==', userProfile.orgId),
            where('status', '==', 'Open'),
            limit(40)
          )
        : userProfile.orgType === 'subvendor'
        ? query(
            collection(db, 'alerts'),
            where('subVendorId', '==', userProfile.orgId),
            where('status', '==', 'Open'),
            limit(40)
          )
        : userProfile.orgType === 'client'
        ? query(
            collection(db, 'alerts'),
            where('clientId', '==', userProfile.orgId),
            where('status', '==', 'Open'),
            limit(40)
          )
        : query(collection(db, 'alerts'), where('status', '==', 'Open'), limit(40));

    const unsubUrgentAlerts = onSnapshot(
      alertQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as AlertRecord)
          .filter((a) => !a.isDeleted && URGENT_TRIP_ALERT_CATEGORIES.has(a.category));

        const prevIds = prevUrgentAlertIdsRef.current;
        const livePrefs = prefsRef.current;
        for (const a of list) {
          if (!prevIds.has(a.id)) {
            if (!livePrefs.muted && isWebAudioUnlocked()) {
              playEscalationAlarm(livePrefs.volumePct, livePrefs.muted);
            }
            if (typeof document !== 'undefined' && document.hidden) {
              showDesktopNotification(
                'Driver rejected / delayed',
                a.message,
                `urgent-alert-${a.id}`
              );
            }
            // Refresh trips snapshot so DeployTaxiModal has latest trip info
            void listScopedTrips(userProfile).then(setTrips).catch(() => undefined);
          }
        }
        prevUrgentAlertIdsRef.current = new Set(list.map((a) => a.id));
        setUrgentAlerts(list);
      },
      () => {
        setUrgentAlerts([]);
      }
    );

    const unsubPunches = subscribeScopedLocationPunches(
      userProfile,
      (rows) => {
        const incomingIds = new Set(rows.map((r) => r.id));
        if (seenPunchIdsRef.current !== null) {
          const fresh = rows.filter((r) => !seenPunchIdsRef.current!.has(r.id));
          if (fresh.length > 0) {
            const latest = fresh[0];
            const meta = LOCATION_PUNCH_EVENT_META[latest.eventType] ?? {
              label: 'Location Punched',
            };
            const livePrefs = prefsRef.current;
            if (!livePrefs.muted && isWebAudioUnlocked()) {
              playLocationPunchChime(livePrefs.volumePct, livePrefs.muted);
            }
            if (typeof document !== 'undefined' && document.hidden) {
              showDesktopNotification(
                `${meta.label} · ${latest.vehicleRegNo}`,
                `${latest.driverName}: ${latest.locationText}`,
                `gps-punch-${latest.id}`
              );
            }
            showToast({
              variant: latest.eventType === 'shift_concluded_14h' ? 'warning' : 'info',
              title: `${meta.label} · ${latest.vehicleRegNo}`,
              description: `${latest.driverName} — ${latest.locationText}`,
            });
          }
        }
        seenPunchIdsRef.current = incomingIds;
      },
      25
    );

    return () => {
      unsubEvents();
      unsubCabs();
      unsubUrgentAlerts();
      unsubPunches();
    };
  }, [userProfile, isSupervisorCapable]);

  // Live 1s ticker for elapsed free-since timers
  useEffect(() => {
    if (!isSupervisorCapable) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isSupervisorCapable]);

  const unackQueue = useMemo(() => {
    return openEvents.filter((ev) => {
      if (ev.acknowledged) return false;
      if (ev.snoozedUntilMs && ev.snoozedUntilMs > nowMs) return false;
      return true;
    });
  }, [openEvents, nowMs]);

  const activeSosCabs = useMemo(
    () => cabStatuses.filter((c) => c.status === 'SOS'),
    [cabStatuses]
  );

  // Escalation watcher + repeating Web Audio chime
  useEffect(() => {
    if (!userProfile || !isSupervisorCapable) return;

    const repeatMs = Math.max(5, timingCfg.alertRepeatIntervalSec) * 1000;
    const soundTimer = setInterval(() => {
      if (prefs.muted || !audioUnlocked) return;
      if (activeSosCabs.length > 0) {
        playSosSiren(prefs.volumePct, prefs.muted);
        return;
      }
      if (urgentAlerts.length > 0) {
        playEscalationAlarm(prefs.volumePct, prefs.muted);
        return;
      }
      if (unackQueue.length > 0) {
        const hasEscalated = unackQueue.some((e) => (e.escalationLevel ?? 0) >= 1);
        if (hasEscalated) {
          playEscalationAlarm(prefs.volumePct, prefs.muted);
        } else {
          playCabFreeChime(prefs.volumePct, prefs.muted);
        }
      }
    }, repeatMs);

    const escTimer = setInterval(() => {
      const thresholdMs = Math.max(1, timingCfg.escalationMin) * 60000;
      for (const ev of openEvents) {
        if (ev.acknowledged) continue;
        if (ev.snoozedUntilMs && ev.snoozedUntilMs > Date.now()) continue;
        if ((ev.escalationLevel ?? 0) >= 1 || escalatedIdsRef.current.has(ev.id)) continue;
        if (Date.now() - ev.freeAtMs >= thresholdMs) {
          escalatedIdsRef.current.add(ev.id);
          const livePrefs = prefsRef.current;
          if (!livePrefs.muted && isWebAudioUnlocked()) {
            playEscalationAlarm(livePrefs.volumePct, livePrefs.muted);
          }
          if (typeof document !== 'undefined' && document.hidden) {
            showDesktopNotification(
              `ESCALATED · ${ev.regNo}`,
              `Unacknowledged Cab Free alert exceeded ${timingCfg.escalationMin} min: ${formatCabFreeHeadline(ev)}`,
              `cab-free-esc-${ev.id}`
            );
          }
          void escalateFreeCabEvent(ev, userProfile, alertUsers).catch(() => {
            escalatedIdsRef.current.delete(ev.id);
          });
        }
      }
    }, 5000);

    return () => {
      clearInterval(soundTimer);
      clearInterval(escTimer);
    };
  }, [
    userProfile,
    isSupervisorCapable,
    timingCfg.alertRepeatIntervalSec,
    timingCfg.escalationMin,
    prefs.muted,
    prefs.volumePct,
    audioUnlocked,
    activeSosCabs.length,
    urgentAlerts.length,
    unackQueue,
    openEvents,
    alertUsers,
  ]);

  // Browser tab title flash while unacknowledged alerts exist
  useEffect(() => {
    if (typeof document === 'undefined' || !isSupervisorCapable) return;
    const count = unackQueue.length + activeSosCabs.length + urgentAlerts.length;
    if (count === 0) {
      document.title = baseTitleRef.current;
      return;
    }
    let flip = false;
    const flash = setInterval(() => {
      flip = !flip;
      if (activeSosCabs.length > 0) {
        document.title = flip ? `(${count}) SOS ALERT! | FleetOps` : baseTitleRef.current;
      } else if (urgentAlerts.length > 0) {
        document.title = flip ? `(${count}) TRIP DELAY/DENIAL | FleetOps` : baseTitleRef.current;
      } else {
        document.title = flip ? `(${count}) CAB FREE | FleetOps` : baseTitleRef.current;
      }
    }, 1000);
    return () => {
      clearInterval(flash);
      document.title = baseTitleRef.current;
    };
  }, [isSupervisorCapable, unackQueue.length, activeSosCabs.length, urgentAlerts.length]);

  useEffect(() => {
    if (queueIndex >= unackQueue.length && unackQueue.length > 0) {
      setQueueIndex(0);
    }
  }, [queueIndex, unackQueue.length]);

  useEffect(() => {
    if (urgentIndex >= urgentAlerts.length && urgentAlerts.length > 0) {
      setUrgentIndex(0);
    }
  }, [urgentIndex, urgentAlerts.length]);

  if (!isSupervisorCapable || !userProfile) return null;

  const activeEvent = unackQueue[queueIndex] ?? null;
  const activeUrgentAlert = urgentAlerts[urgentIndex] ?? null;

  const handleEnableAlerts = async () => {
    const ok = await playTestBeep(prefs.volumePct);
    setAudioUnlocked(ok || (await unlockWebAudio()));
    const perm = await requestDesktopNotificationPermission();
    setNotifPerm(perm);
    const updated = saveSoundPrefs({ unlocked: true, muted: false }, userKey);
    setPrefs(updated);
    showToast({
      variant: 'success',
      title: 'Sound & desktop alerts enabled',
      description: 'Supervisor Cab Free & SOS alerts are armed.',
    });
  };

  const handleToggleMute = async () => {
    if (!audioUnlocked) {
      await handleEnableAlerts();
      return;
    }
    const next = saveSoundPrefs({ muted: !prefs.muted }, userKey);
    setPrefs(next);
  };

  const handleVolumeChange = (val: number) => {
    const next = saveSoundPrefs({ volumePct: val }, userKey);
    setPrefs(next);
  };

  const handleTogglePopups = () => {
    const next = saveSoundPrefs({ popupsEnabled: !prefs.popupsEnabled }, userKey);
    setPrefs(next);
  };

  const handleAcknowledge = async (ev: FreeCabEventRecord) => {
    setBusyId(ev.id);
    selfHandledIdsRef.current.add(ev.id);
    try {
      await acknowledgeFreeCabEvent(ev, userProfile);
      showToast({
        variant: 'success',
        title: `Acknowledged ${ev.regNo}`,
        description: 'Cab remains FREE on Control Desk until allocated.',
      });
    } catch (err) {
      selfHandledIdsRef.current.delete(ev.id);
      showToast({
        variant: 'error',
        title: 'Acknowledge failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSnooze = async (ev: FreeCabEventRecord) => {
    setBusyId(ev.id);
    try {
      await snoozeFreeCabEvent(ev, userProfile, timingCfg.snoozeDurationMin);
      showToast({
        variant: 'info',
        title: `Snoozed ${ev.regNo} for ${timingCfg.snoozeDurationMin} min`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Snooze failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setBusyId(null);
    }
  };

  const freeCount = cabStatuses.filter((c) => c.status === 'FREE').length;

  return (
    <>
      {/* Persistent Supervisor Audio & Alert Arm Bar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs ${
          !audioUnlocked
            ? 'border-red-300 bg-red-600 text-white'
            : activeSosCabs.length > 0
            ? 'border-red-300 bg-red-50 text-red-900'
            : unackQueue.length > 0
            ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
            : 'border-slate-200 bg-slate-50 text-slate-700'
        }`}
      >
        <div className="flex flex-wrap items-center gap-3">
          {!audioUnlocked ? (
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleEnableAlerts()}
                className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-red-800 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-900 transition-colors"
              >
                <VolumeX className="h-3.5 w-3.5" />
                Sound blocked - click to enable
              </button>
              <button
                type="button"
                onClick={() => void handleEnableAlerts()}
                className="inline-flex items-center gap-1.5 rounded-md bg-white px-2.5 py-1 text-xs font-bold text-red-700 shadow-sm hover:bg-red-50 transition-colors"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Enable alerts
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleToggleMute()}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-medium ${
                prefs.muted
                  ? 'border-amber-300 bg-amber-100 text-amber-900'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {prefs.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5 text-emerald-600" />}
              {prefs.muted ? 'Muted' : 'Sound ON'}
            </button>
          )}

          <label className="hidden sm:inline-flex items-center gap-1.5">
            <span className={!audioUnlocked ? 'text-white/90' : 'text-slate-500'}>Vol</span>
            <input
              type="range"
              min={0}
              max={100}
              value={prefs.volumePct}
              onChange={(e) => handleVolumeChange(Number(e.target.value))}
              className="w-20 accent-emerald-600"
              aria-label="Alert sound volume"
            />
          </label>

          <button
            type="button"
            onClick={handleTogglePopups}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-medium ${
              !audioUnlocked
                ? 'border-white/40 bg-red-700/60 text-white'
                : prefs.popupsEnabled
                ? 'border-slate-300 bg-white text-slate-700'
                : 'border-amber-300 bg-amber-50 text-amber-900'
            }`}
          >
            {prefs.popupsEnabled ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
            Popups {prefs.popupsEnabled ? 'ON' : 'OFF'}
          </button>

          {notifPerm === 'default' && (
            <button
              type="button"
              onClick={() => void requestDesktopNotificationPermission().then(setNotifPerm)}
              className={`underline font-medium ${
                !audioUnlocked ? 'text-white' : 'text-teal-600'
              }`}
            >
              Allow desktop alerts
            </button>
          )}
        </div>

        <div className="flex items-center gap-3">
          {activeSosCabs.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white animate-pulse">
              <Siren className="h-3.5 w-3.5" />
              {activeSosCabs.length} SOS ACTIVE
            </span>
          )}
          <Link
            to="/control-desk"
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold tabular-nums ${
              !audioUnlocked
                ? 'bg-red-800/70 text-white hover:bg-red-800'
                : 'bg-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            <Radio className="h-3.5 w-3.5 text-emerald-400" />
            Control Desk · {freeCount} Free ({unackQueue.length} unack)
          </Link>
        </div>
      </div>

      {/* Global Centered Instant Popup for Unacknowledged 'CAB FREE' Alert */}
      {prefs.popupsEnabled && activeEvent && !drawerEvent && (
        <div className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-2xl overflow-hidden rounded-2xl border-2 border-emerald-500 bg-white shadow-2xl">
            {/* Banner Header */}
            <div
              className={`px-5 py-4 text-white flex items-start justify-between gap-3 ${
                (activeEvent.escalationLevel ?? 0) >= 1 ? 'bg-red-700' : 'bg-emerald-700'
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider opacity-95">
                  {(activeEvent.escalationLevel ?? 0) >= 1 ? (
                    <>
                      <AlertTriangle className="h-4 w-4 animate-bounce" />
                      ESCALATED CAB FREE ALERT · SLA BREACHED
                    </>
                  ) : (
                    <>
                      <Radio className="h-4 w-4 animate-pulse" />
                      INSTANT CAB FREE ALERT
                    </>
                  )}
                </div>
                <h2 className="font-display text-base sm:text-lg font-bold leading-snug">
                  {formatCabFreeHeadline(activeEvent)}
                </h2>
              </div>

              {unackQueue.length > 1 && (
                <div className="flex items-center gap-1 rounded-lg bg-black/25 px-2 py-1 text-xs font-semibold tabular-nums shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setQueueIndex((i) => (i - 1 + unackQueue.length) % unackQueue.length)
                    }
                    className="p-0.5 hover:bg-white/10 rounded"
                    aria-label="Previous alert"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span>
                    {queueIndex + 1} of {unackQueue.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQueueIndex((i) => (i + 1) % unackQueue.length)}
                    className="p-0.5 hover:bg-white/10 rounded"
                    aria-label="Next alert"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            {/* Body */}
            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2.5 text-sm">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-display text-base font-bold text-slate-900">
                        {activeEvent.regNo}
                      </span>
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                        {activeEvent.vehicleTypeName || 'Cab'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 font-medium">
                      Driver: {activeEvent.driverName}
                    </p>
                    {activeEvent.driverPhone && (
                      <a
                        href={`tel:${activeEvent.driverPhone}`}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-600 hover:underline"
                      >
                        <Phone className="h-3.5 w-3.5" />
                        {activeEvent.driverPhone}
                      </a>
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" /> Free Duration
                      </span>
                      <span className="font-bold text-emerald-700 tabular-nums">
                        {formatFreeDuration(activeEvent.freeAtMs, nowMs)}
                      </span>
                    </div>
                    <div className="flex items-start gap-1.5 pt-1 text-slate-700">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-600 mt-0.5" />
                      <span>{activeEvent.address}</span>
                    </div>
                    {activeEvent.lastTripSummary && (
                      <p className="pt-1 text-[11px] text-slate-500 border-t border-slate-100 mt-1">
                        Last trip: {activeEvent.lastTripSummary}
                      </p>
                    )}
                  </div>
                </div>

                {/* Mini-map */}
                <div>
                  {activeEvent.lat != null && activeEvent.lng != null ? (
                    <DualMapViewport
                      cabMarkers={[
                        {
                          id: activeEvent.vehicleId,
                          lat: activeEvent.lat,
                          lng: activeEvent.lng,
                          regNo: activeEvent.regNo,
                          driverName: activeEvent.driverName,
                          status: 'FREE',
                        },
                      ]}
                      selectedMarkerId={activeEvent.vehicleId}
                      heightClass="h-44"
                      defaultZoom={14}
                      showEngineBadge={false}
                    />
                  ) : (
                    <div className="flex h-44 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-500">
                      GPS coordinates pending from driver phone
                    </div>
                  )}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === activeEvent.id}
                    onClick={() => void handleAcknowledge(activeEvent)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Check className="h-4 w-4 text-emerald-600" />
                    ACKNOWLEDGE
                  </button>
                  <button
                    type="button"
                    disabled={busyId === activeEvent.id}
                    onClick={() => void handleSnooze(activeEvent)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                  >
                    <Clock className="h-4 w-4" />
                    SNOOZE {timingCfg.snoozeDurationMin} MIN
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setDrawerEvent(activeEvent)}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-700"
                >
                  ALLOCATE ROSTER
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Global Urgent Popup for Driver Rejected / Timeout / Running Late / Not Started */}
      {prefs.popupsEnabled && activeUrgentAlert && !drawerEvent && !deployTaxiAlert && !activeEvent && (
        <div className="fixed inset-0 z-[68] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-xl overflow-hidden rounded-2xl border-2 border-rose-500 bg-white shadow-2xl">
            <div className="bg-rose-700 px-5 py-4 text-white flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider opacity-95">
                  <AlertTriangle className="h-4 w-4" />
                  {activeUrgentAlert.category.replace(/_/g, ' ')}
                </div>
                <h2 className="font-display text-base sm:text-lg font-bold leading-snug">
                  Driver rejected / delayed. Allocate another cab or Deploy Taxi
                </h2>
              </div>

              {urgentAlerts.length > 1 && (
                <div className="flex items-center gap-1 rounded-lg bg-black/25 px-2 py-1 text-xs font-semibold tabular-nums shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setUrgentIndex((i) => (i - 1 + urgentAlerts.length) % urgentAlerts.length)
                    }
                    className="p-0.5 hover:bg-white/10 rounded"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span>
                    {urgentIndex + 1} of {urgentAlerts.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setUrgentIndex((i) => (i + 1) % urgentAlerts.length)}
                    className="p-0.5 hover:bg-white/10 rounded"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-950">
                {activeUrgentAlert.message}
              </div>

              {(() => {
                const matchedTrip = activeUrgentAlert.tripId
                  ? trips.find((t) => t.id === activeUrgentAlert.tripId) ?? null
                  : null;
                if (!matchedTrip) return null;
                return (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                    <div className="font-bold text-slate-900">
                      Trip: {matchedTrip.routeCode || matchedTrip.routeId} · {matchedTrip.date}{' '}
                      {matchedTrip.shiftTime || ''}
                    </div>
                    <div className="text-slate-600">
                      Cab: <span className="font-mono">{matchedTrip.vehicleRegNo || 'Unassigned'}</span>{' '}
                      · Driver: {matchedTrip.driverName || '—'} · {matchedTrip.stops?.length ?? 0} employees
                    </div>
                  </div>
                );
              })()}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  disabled={busyId === activeUrgentAlert.id}
                  onClick={async () => {
                    setBusyId(activeUrgentAlert.id);
                    try {
                      await resolveAlert({
                        actorUid: userProfile.uid ?? userProfile.email,
                        alertId: activeUrgentAlert.id,
                        nextStatus: 'Acknowledged',
                      });
                      showToast({ variant: 'info', title: 'Alert acknowledged' });
                    } catch (err) {
                      showToast({
                        variant: 'error',
                        title: 'Acknowledge failed',
                        description: extractFriendlyErrorMessage(err),
                      });
                    } finally {
                      setBusyId(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Check className="h-4 w-4 text-emerald-600" />
                  ACKNOWLEDGE
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await resolveAlert({
                        actorUid: userProfile.uid ?? userProfile.email,
                        alertId: activeUrgentAlert.id,
                        nextStatus: 'Acknowledged',
                      }).catch(() => undefined);
                      navigate('/trips');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-800 hover:bg-slate-50"
                  >
                    ALLOCATE CAB
                  </button>

                  {canDeployTaxi && (
                    <button
                      type="button"
                      onClick={() => setDeployTaxiAlert(activeUrgentAlert)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-extrabold text-slate-950 shadow-sm hover:bg-amber-400"
                    >
                      DEPLOY TAXI
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* One-click Allocate Next Roster Drawer opened from Popup */}
      <AllocateRosterDrawer
        isOpen={Boolean(drawerEvent)}
        currentUser={userProfile}
        freeCabEvent={drawerEvent}
        cabStatus={
          drawerEvent
            ? cabStatuses.find((c) => c.vehicleId === drawerEvent.vehicleId) ?? null
            : null
        }
        onClose={() => setDrawerEvent(null)}
        onAllocated={() => {
          if (drawerEvent) selfHandledIdsRef.current.add(drawerEvent.id);
          setDrawerEvent(null);
        }}
        onDirectiveSent={() => {
          if (drawerEvent) selfHandledIdsRef.current.add(drawerEvent.id);
          setDrawerEvent(null);
        }}
      />

      {/* Deploy Taxi Modal opened directly from Urgent Denial / Delay Popup */}
      {deployTaxiAlert && (
        <DeployTaxiModal
          isOpen={Boolean(deployTaxiAlert)}
          currentUser={userProfile}
          initialTrip={
            deployTaxiAlert.tripId
              ? trips.find((t) => t.id === deployTaxiAlert.tripId) ?? null
              : null
          }
          initialReason={mapAlertCategoryToTaxiReason(deployTaxiAlert.category)}
          triggerAlertId={deployTaxiAlert.id}
          eligibleTrips={trips.filter(
            (t) =>
              !t.isDeleted &&
              !['Completed', 'Cancelled', 'No-show', 'Taxi Deployed'].includes(t.status) &&
              !t.taxiDetails?.isExternalTaxi
          )}
          vendors={vendors}
          vehicleTypes={vehicleTypes}
          sites={sites}
          configsMap={configsMap}
          onClose={() => setDeployTaxiAlert(null)}
          onDeployed={(res) => {
            showToast({
              variant: 'success',
              title: `Taxi ${res.deployment.taxiRegNo} deployed`,
              description: `Deduction ₹${res.deduction.amount} (${res.deduction.status}) recorded.`,
            });
            const matched = trips.find((t) => t.id === res.deployment.primaryTripId);
            if (matched) {
              const patchedTrip: TripRecord = {
                ...matched,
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
              };
              setUpdatedDetailsPrompt({
                trip: patchedTrip,
                headline: `Taxi ${res.deployment.taxiRegNo} assigned to ${patchedTrip.routeCode || patchedTrip.routeId}`,
              });
            }
            setDeployTaxiAlert(null);
          }}
        />
      )}

      {updatedDetailsPrompt && !msgModal && (
        <div className="fixed bottom-4 right-4 z-[72] max-w-md rounded-xl border border-emerald-400 bg-white p-4 shadow-2xl">
          <div className="flex items-start gap-3">
            <MessageSquare className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="text-xs font-bold text-slate-900">
                {updatedDetailsPrompt.headline}
              </div>
              <p className="text-xs text-slate-600">
                Cab or driver changed — notify driver and employees now?
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const target = updatedDetailsPrompt.trip;
                    setUpdatedDetailsPrompt(null);
                    setMsgModal({
                      title: `Send Updated Details — ${target.routeCode || target.routeId}`,
                      subtitle: `${target.date} · Cab ${target.vehicleRegNo || 'Updated'}`,
                      messages: [],
                      trips: [target],
                      loading: true,
                    });
                    const prep = await prepareMessagesForTrips({
                      currentUser: userProfile,
                      trips: [target],
                      includeDriver: true,
                      includeEmployees: true,
                      driverMessageType: 'DRIVER_UPDATE',
                      employeeMessageType: 'EMP_CAB_CHANGE',
                      trigger: 'TAXI_DEPLOYED',
                      sitesById: new Map(sites.map((s) => [s.id, s])),
                      configByClientId: configsMap,
                    });
                    setMsgModal({
                      title: `Send Updated Details — ${target.routeCode || target.routeId}`,
                      subtitle: `${target.date} · Cab ${target.vehicleRegNo || 'Updated'}`,
                      messages: prep.messages,
                      trips: [target],
                      loading: false,
                    });
                  }}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                >
                  Send updated details
                </button>
                <button
                  type="button"
                  onClick={() => setUpdatedDetailsPrompt(null)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {msgModal && (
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
    </>
  );
};
