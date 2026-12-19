import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Device } from '@capacitor/device';
import { PushNotifications } from '@capacitor/push-notifications';
import type {
  BackgroundGeolocationPlugin,
  CallbackError,
  Location as NativeLocation,
} from '@capacitor-community/background-geolocation';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { buildCreateAuditFields, buildUpdateAuditFields } from '../lib/auditFields';
import { haversineMeters } from './tracking.service';
import {
  isWebPushSupported,
  listenForegroundPushMessages,
  registerUserPushToken,
} from './pushNotifications.service';

const BackgroundGeolocation =
  registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');

export const ANDROID_TRACKING_CHANNEL_ID = 'fleetops_trips';
export const ANDROID_FOREGROUND_NOTIFICATION_TITLE = 'FleetOps Driver';
export const ANDROID_FOREGROUND_NOTIFICATION_BODY =
  'Trip in progress – location is being shared';

const BATTERY_EXEMPT_ACK_KEY = 'fleetops_native_battery_exempt_ack_v1';
const ALWAYS_LOC_ACK_KEY = 'fleetops_native_always_loc_ack_v1';

export type DriverPlatform = 'android' | 'ios' | 'web';
export type TrackingCadenceMode = 'moving' | 'stationary';
export type HealthStatusState = 'ok' | 'warning' | 'error' | 'unknown';

export interface UnifiedGpsSample {
  lat: number;
  lng: number;
  speedKmph: number;
  heading: number;
  accuracyM: number;
  timestampMs: number;
  simulated: boolean;
  source: 'capacitor-bg' | 'web-geolocation';
}

export interface AdaptiveGpsState {
  mode: TrackingCadenceMode;
  lastPushMs: number;
  lastPushCoords: { lat: number; lng: number } | null;
  stationarySinceMs: number | null;
  consecutiveStationarySamples: number;
}

export interface AdaptiveGpsDecision {
  shouldPublish: boolean;
  mode: TrackingCadenceMode;
  intervalMs: number;
  distanceThresholdM: number;
  movedM: number;
  reason: string;
}

export interface NativePushInitResult {
  platform: DriverPlatform;
  permission: 'granted' | 'denied' | 'prompt' | 'unsupported';
  token: string | null;
  reason?: string;
}

export interface TrackingHealthSnapshot {
  platform: DriverPlatform;
  isNative: boolean;
  locationPermission: HealthStatusState;
  locationPermissionLabel: string;
  alwaysLocationConfirmed: boolean;
  batteryOptimizationConfirmed: boolean;
  pushPermission: 'granted' | 'denied' | 'prompt' | 'unsupported';
  pushTokenActive: boolean;
  foregroundServiceActive: boolean;
  wakeLockActive: boolean;
  cadenceMode: TrackingCadenceMode;
  cadenceIntervalSec: number;
  lastFixAtMs: number | null;
  lastAccuracyM: number | null;
  currentSpeedKmph: number | null;
  online: boolean;
  queuedCount: number;
  batteryPct: number | null;
  gpsError: string | null;
}

export function isNativeDriverApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getNativePlatform(): DriverPlatform {
  try {
    const p = Capacitor.getPlatform();
    if (p === 'android' || p === 'ios') return p;
  } catch {
    // Fallback to web
  }
  return 'web';
}

export function readBatteryExemptionConfirmed(): boolean {
  try {
    return localStorage.getItem(BATTERY_EXEMPT_ACK_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveBatteryExemptionConfirmed(confirmed: boolean): void {
  try {
    localStorage.setItem(BATTERY_EXEMPT_ACK_KEY, confirmed ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function readAlwaysLocationConfirmed(): boolean {
  try {
    return localStorage.getItem(ALWAYS_LOC_ACK_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveAlwaysLocationConfirmed(confirmed: boolean): void {
  try {
    localStorage.setItem(ALWAYS_LOC_ACK_KEY, confirmed ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export async function getDeviceBatteryPct(): Promise<number | null> {
  if (isNativeDriverApp()) {
    try {
      const info = await Device.getBatteryInfo();
      if (typeof info.batteryLevel === 'number' && info.batteryLevel >= 0) {
        return Math.round(info.batteryLevel * 100);
      }
    } catch {
      // Fall through to web API
    }
  }
  try {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number }>;
    };
    if (typeof nav.getBattery === 'function') {
      const bat = await nav.getBattery();
      return Math.round(bat.level * 100);
    }
  } catch {
    return null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// BATTERY-SAVING ADAPTIVE GPS CADENCE ENGINE
// ---------------------------------------------------------------------------
export function createAdaptiveGpsState(): AdaptiveGpsState {
  return {
    mode: 'moving',
    lastPushMs: 0,
    lastPushCoords: null,
    stationarySinceMs: null,
    consecutiveStationarySamples: 0,
  };
}

/**
 * Dynamically adjusts Firestore write frequency to conserve driver phone battery
 * and Firestore write quota while keeping live tracking responsive:
 * - Moving (speed >= 5 km/h or moved >= 25 m): writes every 10–15s (or 50m).
 * - Stationary (speed < 5 km/h and moved < 25 m for >= 30s / 2+ samples):
 *   throttles writes down to ~60s (capped below half of noSignalAlertMin so
 *   stationary cabs at traffic signals do not trigger false No-Signal alerts).
 */
export function evaluateAdaptiveGpsSample(params: {
  state: AdaptiveGpsState;
  sample: UnifiedGpsSample;
  configuredIntervalSec?: number;
  configuredDistanceM?: number;
  noSignalAlertMin?: number;
}): AdaptiveGpsDecision {
  const {
    state,
    sample,
    configuredIntervalSec = 12,
    configuredDistanceM = 50,
    noSignalAlertMin = 5,
  } = params;

  const movingIntervalMs = Math.max(10, Math.min(15, configuredIntervalSec)) * 1000;
  // Cap stationary heartbeat at half the no-signal window (min 25s, default 60s)
  const maxSafeStationaryMs = Math.max(25_000, Math.round(noSignalAlertMin * 60_000 * 0.5));
  const stationaryIntervalMs = Math.min(60_000, maxSafeStationaryMs);

  const movedM = state.lastPushCoords
    ? haversineMeters(
        state.lastPushCoords.lat,
        state.lastPushCoords.lng,
        sample.lat,
        sample.lng
      )
    : 999;

  const isMovingSample = sample.speedKmph >= 5 || movedM >= 25;
  const previousMode = state.mode;

  if (isMovingSample) {
    state.stationarySinceMs = null;
    state.consecutiveStationarySamples = 0;
    state.mode = 'moving';
  } else {
    state.consecutiveStationarySamples += 1;
    if (state.stationarySinceMs === null) {
      state.stationarySinceMs = sample.timestampMs;
    }
    const stationaryDurationMs = sample.timestampMs - state.stationarySinceMs;
    if (state.consecutiveStationarySamples >= 2 || stationaryDurationMs >= 30_000) {
      state.mode = 'stationary';
    }
  }

  const intervalMs = state.mode === 'stationary' ? stationaryIntervalMs : movingIntervalMs;
  const distanceThresholdM = state.mode === 'stationary' ? 35 : configuredDistanceM;
  const elapsedMs = sample.timestampMs - state.lastPushMs;

  if (state.lastPushMs === 0) {
    state.lastPushMs = sample.timestampMs;
    state.lastPushCoords = { lat: sample.lat, lng: sample.lng };
    return {
      shouldPublish: true,
      mode: state.mode,
      intervalMs,
      distanceThresholdM,
      movedM,
      reason: 'initial_fix',
    };
  }

  // Push immediately when transitioning from stationary back to moving
  if (previousMode === 'stationary' && state.mode === 'moving') {
    state.lastPushMs = sample.timestampMs;
    state.lastPushCoords = { lat: sample.lat, lng: sample.lng };
    return {
      shouldPublish: true,
      mode: 'moving',
      intervalMs: movingIntervalMs,
      distanceThresholdM: configuredDistanceM,
      movedM,
      reason: 'resumed_movement',
    };
  }

  if (elapsedMs >= intervalMs || movedM >= distanceThresholdM) {
    state.lastPushMs = sample.timestampMs;
    state.lastPushCoords = { lat: sample.lat, lng: sample.lng };
    return {
      shouldPublish: true,
      mode: state.mode,
      intervalMs,
      distanceThresholdM,
      movedM,
      reason: movedM >= distanceThresholdM ? 'distance_threshold' : 'interval_elapsed',
    };
  }

  return {
    shouldPublish: false,
    mode: state.mode,
    intervalMs,
    distanceThresholdM,
    movedM,
    reason: 'throttled',
  };
}

// ---------------------------------------------------------------------------
// BACKGROUND GEOLOCATION WATCHER (NATIVE CAPACITOR + WEB FALLBACK)
// ---------------------------------------------------------------------------
export interface StartLocationWatchOptions {
  backgroundTitle?: string;
  backgroundMessage?: string;
  distanceFilterM?: number;
  requestPermissions?: boolean;
  onLocation: (sample: UnifiedGpsSample) => void;
  onError: (err: { code: 'NOT_AUTHORIZED' | 'UNAVAILABLE' | 'TIMEOUT' | 'UNKNOWN'; message: string }) => void;
}

export interface LocationWatchHandle {
  source: 'capacitor-bg' | 'web-geolocation';
  stop: () => Promise<void>;
}

function mapNativeLocation(loc: NativeLocation): UnifiedGpsSample {
  const speedKmph =
    typeof loc.speed === 'number' && Number.isFinite(loc.speed) && loc.speed >= 0
      ? Math.round(loc.speed * 3.6)
      : 0;
  const heading =
    typeof loc.bearing === 'number' && Number.isFinite(loc.bearing)
      ? Math.round(loc.bearing)
      : 0;
  const accuracyM =
    typeof loc.accuracy === 'number' && Number.isFinite(loc.accuracy)
      ? Math.round(loc.accuracy)
      : 15;
  return {
    lat: loc.latitude,
    lng: loc.longitude,
    speedKmph,
    heading,
    accuracyM,
    timestampMs: typeof loc.time === 'number' && loc.time > 0 ? loc.time : Date.now(),
    simulated: Boolean(loc.simulated),
    source: 'capacitor-bg',
  };
}

function mapNativeError(error: CallbackError): {
  code: 'NOT_AUTHORIZED' | 'UNAVAILABLE' | 'TIMEOUT' | 'UNKNOWN';
  message: string;
} {
  if (error.code === 'NOT_AUTHORIZED') {
    return {
      code: 'NOT_AUTHORIZED',
      message:
        'Location permission denied. Open Settings and select "Allow all the time" for uninterrupted trip tracking.',
    };
  }
  return {
    code: 'UNAVAILABLE',
    message: error.message || 'Background GPS unavailable. Check that device Location (GPS) is switched ON.',
  };
}

export async function startDriverLocationWatch(
  options: StartLocationWatchOptions
): Promise<LocationWatchHandle> {
  if (isNativeDriverApp()) {
    const watcherId = await BackgroundGeolocation.addWatcher(
      {
        backgroundTitle: options.backgroundTitle ?? ANDROID_FOREGROUND_NOTIFICATION_TITLE,
        backgroundMessage: options.backgroundMessage ?? ANDROID_FOREGROUND_NOTIFICATION_BODY,
        requestPermissions: options.requestPermissions !== false,
        stale: false,
        distanceFilter: Math.max(10, Math.min(50, options.distanceFilterM ?? 25)),
      },
      (position, error) => {
        if (error) {
          options.onError(mapNativeError(error));
          return;
        }
        if (position) {
          options.onLocation(mapNativeLocation(position));
        }
      }
    );

    return {
      source: 'capacitor-bg',
      stop: async () => {
        try {
          await BackgroundGeolocation.removeWatcher({ id: watcherId });
        } catch {
          // Watcher may already be stopped
        }
      },
    };
  }

  // Web / PWA fallback
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    options.onError({
      code: 'UNAVAILABLE',
      message: 'GPS hardware or browser Geolocation API is unavailable on this device.',
    });
    return {
      source: 'web-geolocation',
      stop: async () => undefined,
    };
  }

  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const speedKmph =
        typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed) && pos.coords.speed >= 0
          ? Math.round(pos.coords.speed * 3.6)
          : 0;
      const heading =
        typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
          ? Math.round(pos.coords.heading)
          : 0;
      const accuracyM =
        typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
          ? Math.round(pos.coords.accuracy)
          : 15;
      options.onLocation({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        speedKmph,
        heading,
        accuracyM,
        timestampMs: pos.timestamp || Date.now(),
        simulated: false,
        source: 'web-geolocation',
      });
    },
    (err) => {
      if (err.code === 1) {
        options.onError({
          code: 'NOT_AUTHORIZED',
          message:
            'Location permission denied. Enable GPS permission in browser settings immediately for live trip tracking.',
        });
      } else if (err.code === 2) {
        options.onError({
          code: 'UNAVAILABLE',
          message:
            'GPS signal unavailable or device Location is switched OFF. Turn ON GPS immediately.',
        });
      } else {
        options.onError({
          code: 'TIMEOUT',
          message: 'GPS fix timed out. Move to an open sky view or check location accuracy.',
        });
      }
    },
    { enableHighAccuracy: true, maximumAge: 4000, timeout: 12000 }
  );

  return {
    source: 'web-geolocation',
    stop: async () => {
      navigator.geolocation.clearWatch(watchId);
    },
  };
}

export async function openNativeAppSettings(): Promise<boolean> {
  if (!isNativeDriverApp()) return false;
  try {
    await BackgroundGeolocation.openSettings();
    return true;
  } catch {
    return false;
  }
}

export async function probeWebLocationPermission(): Promise<HealthStatusState> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return 'error';
  try {
    if ('permissions' in navigator && typeof navigator.permissions.query === 'function') {
      const status = await navigator.permissions.query({
        name: 'geolocation' as PermissionName,
      });
      if (status.state === 'granted') return 'ok';
      if (status.state === 'denied') return 'error';
      return 'warning';
    }
  } catch {
    // Permissions API not available on Safari / older WebView
  }
  return 'unknown';
}

// ---------------------------------------------------------------------------
// NATIVE APP LIFECYCLE LISTENER
// ---------------------------------------------------------------------------
export async function listenNativeAppState(
  onChange: (isActive: boolean) => void
): Promise<() => void> {
  if (!isNativeDriverApp()) return () => undefined;
  try {
    const handle = await CapApp.addListener('appStateChange', (state) => {
      onChange(Boolean(state.isActive));
    });
    return () => {
      void handle.remove();
    };
  } catch {
    return () => undefined;
  }
}

// ---------------------------------------------------------------------------
// NATIVE PUSH NOTIFICATIONS (FIREBASE CLOUD MESSAGING)
// Reuses the exact existing Firestore collection /deviceTokens/{tokenId}
// ---------------------------------------------------------------------------
async function persistDriverDeviceToken(params: {
  uid: string;
  driverId: string;
  token: string;
  platform: DriverPlatform;
}): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.uid !== params.uid) return;

  const tokenId = `fcm_drv_${params.driverId}`;
  const ref = doc(db, 'deviceTokens', tokenId);
  const existing = await getDoc(ref).catch(() => null);
  const nowIso = new Date().toISOString();

  let deviceLabel = `${params.platform.toUpperCase()} Driver App`;
  if (isNativeDriverApp()) {
    try {
      const info = await Device.getInfo();
      deviceLabel = `${info.manufacturer} ${info.model} (${params.platform} ${info.osVersion})`.slice(
        0,
        120
      );
    } catch {
      // keep default label
    }
  } else if (typeof navigator !== 'undefined') {
    deviceLabel = navigator.userAgent.slice(0, 120);
  }

  const payload = {
    id: tokenId,
    token: params.token,
    authUid: params.uid,
    userType: 'driver' as const,
    driverId: params.driverId,
    deviceLabel,
    active: true,
    lastSeenAt: nowIso,
  };

  if (existing?.exists()) {
    await updateDoc(ref, {
      ...payload,
      ...buildUpdateAuditFields(params.uid),
    });
  } else {
    await setDoc(ref, {
      ...payload,
      ...buildCreateAuditFields(params.uid),
    });
  }
}

export async function checkDriverPushPermission(): Promise<
  'granted' | 'denied' | 'prompt' | 'unsupported'
> {
  if (isNativeDriverApp()) {
    try {
      const status = await PushNotifications.checkPermissions();
      if (status.receive === 'granted') return 'granted';
      if (status.receive === 'denied') return 'denied';
      return 'prompt';
    } catch {
      return 'unsupported';
    }
  }

  const supported = await isWebPushSupported();
  if (!supported || typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  return 'prompt';
}

export async function initDriverPushNotifications(params: {
  uid: string;
  driverId: string;
  requestPermission?: boolean;
  onToken?: (token: string) => void;
  onNotificationReceived?: (title: string, body: string, data?: Record<string, unknown>) => void;
  onNotificationTapped?: (data?: Record<string, unknown>) => void;
}): Promise<{ result: NativePushInitResult; cleanup: () => void }> {
  const platform = getNativePlatform();

  // Web / PWA fallback reuses existing pushNotifications.service.ts
  if (!isNativeDriverApp()) {
    const webRes = await registerUserPushToken({
      uid: params.uid,
      userType: 'driver',
      driverId: params.driverId,
      requestPermission: params.requestPermission,
    });
    if (webRes.token) params.onToken?.(webRes.token);
    const unsubFg = await listenForegroundPushMessages((title, body) => {
      params.onNotificationReceived?.(title, body);
    });
    return {
      result: {
        platform: 'web',
        permission:
          webRes.permission === 'default' ? 'prompt' : webRes.permission,
        token: webRes.token,
        reason: webRes.reason,
      },
      cleanup: unsubFg,
    };
  }

  // Native Android / iOS via @capacitor/push-notifications (FCM)
  const handles: PluginListenerHandle[] = [];
  const cleanup = () => {
    handles.forEach((h) => void h.remove().catch(() => undefined));
  };

  try {
    let status = await PushNotifications.checkPermissions();
    if (status.receive !== 'granted' && params.requestPermission) {
      status = await PushNotifications.requestPermissions();
    }

    if (status.receive !== 'granted') {
      return {
        result: {
          platform,
          permission: status.receive === 'denied' ? 'denied' : 'prompt',
          token: null,
          reason:
            status.receive === 'denied'
              ? 'Notification permission denied. Enable notifications in app settings to receive trip dispatches.'
              : 'Notification permission not granted yet.',
        },
        cleanup,
      };
    }

    // Create high-priority Android notification channel for trip alerts
    if (platform === 'android') {
      await PushNotifications.createChannel({
        id: ANDROID_TRACKING_CHANNEL_ID,
        name: 'Trip Dispatches & Alerts',
        description: 'New trip assignments, route changes, and SOS alerts',
        importance: 5,
        visibility: 1,
        vibration: true,
        lights: true,
        lightColor: '#0d9488',
      }).catch(() => undefined);
    }

    let resolvedToken: string | null = null;
    const regPromise = new Promise<string | null>((resolve) => {
      const timer = window.setTimeout(() => resolve(null), 8000);
      void PushNotifications.addListener('registration', (token) => {
        window.clearTimeout(timer);
        resolvedToken = token.value;
        params.onToken?.(token.value);
        void persistDriverDeviceToken({
          uid: params.uid,
          driverId: params.driverId,
          token: token.value,
          platform,
        }).catch(() => undefined);
        resolve(token.value);
      }).then((h) => handles.push(h));

      void PushNotifications.addListener('registrationError', () => {
        window.clearTimeout(timer);
        resolve(null);
      }).then((h) => handles.push(h));
    });

    const fgHandle = await PushNotifications.addListener('pushNotificationReceived', (notif) => {
      params.onNotificationReceived?.(
        notif.title || 'FleetOps Trip Update',
        notif.body || '',
        (notif.data as Record<string, unknown> | undefined) ?? undefined
      );
    });
    handles.push(fgHandle);

    const tapHandle = await PushNotifications.addListener(
      'pushNotificationActionPerformed',
      (action) => {
        params.onNotificationTapped?.(
          (action.notification?.data as Record<string, unknown> | undefined) ?? undefined
        );
      }
    );
    handles.push(tapHandle);

    await PushNotifications.register();
    const token = await regPromise;

    return {
      result: {
        platform,
        permission: 'granted',
        token: token ?? resolvedToken,
        reason: token
          ? undefined
          : 'Waiting for FCM token. Verify google-services.json / APNs configuration in native build.',
      },
      cleanup,
    };
  } catch (err) {
    cleanup();
    return {
      result: {
        platform,
        permission: 'unsupported',
        token: null,
        reason: err instanceof Error ? err.message : 'Unable to initialize native push notifications.',
      },
      cleanup: () => undefined,
    };
  }
}
