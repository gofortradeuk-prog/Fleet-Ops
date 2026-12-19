import React, { useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Gauge,
  LocateFixed,
  RefreshCw,
  Settings,
  ShieldCheck,
  Smartphone,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import {
  ANDROID_FOREGROUND_NOTIFICATION_BODY,
  openNativeAppSettings,
  type TrackingHealthSnapshot,
} from '../../services/nativeDriver.service';

interface DriverTrackingHealthProps {
  health: TrackingHealthSnapshot;
  trackingActive: boolean;
  pushReason: string | null;
  onRequestPushPermission: () => Promise<void>;
  onConfirmAlwaysLocation: (confirmed: boolean) => void;
  onConfirmBatteryExempt: (confirmed: boolean) => void;
  onRefreshHealth: () => Promise<void>;
  onSyncQueue: () => Promise<void>;
}

const ANDROID_OEM_TIPS = [
  {
    brand: 'Samsung (One UI)',
    steps: 'Settings → Apps → FleetOps Driver → Battery → select "Unrestricted". Remove from Sleeping apps.',
  },
  {
    brand: 'Xiaomi / Redmi / POCO (MIUI / HyperOS)',
    steps: 'Settings → Apps → FleetOps Driver → Battery saver → "No restrictions", and enable "Autostart".',
  },
  {
    brand: 'OnePlus / Oppo / Realme (ColorOS)',
    steps: 'Settings → Apps → FleetOps Driver → Battery usage → enable "Allow background activity" and "Allow auto-launch".',
  },
  {
    brand: 'Vivo / iQOO (FuntouchOS)',
    steps: 'Settings → Battery → Background power consumption management → FleetOps Driver → "Don’t restrict background power".',
  },
];

function formatAgeSec(tsMs: number | null): string {
  if (!tsMs) return 'No fix yet';
  const sec = Math.max(0, Math.round((Date.now() - tsMs) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${Math.floor(min / 60)}h ago`;
}

export const DriverTrackingHealth: React.FC<DriverTrackingHealthProps> = ({
  health,
  trackingActive,
  pushReason,
  onRequestPushPermission,
  onConfirmAlwaysLocation,
  onConfirmBatteryExempt,
  onRefreshHealth,
  onSyncQueue,
}) => {
  const [oemExpanded, setOemExpanded] = useState(false);
  const [busyPush, setBusyPush] = useState(false);
  const [busyRefresh, setBusyRefresh] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);

  const locationOk =
    health.locationPermission === 'ok' &&
    (!health.isNative || health.alwaysLocationConfirmed);
  const batteryOk =
    health.platform !== 'android' || health.batteryOptimizationConfirmed;
  const pushOk = health.pushPermission === 'granted';

  const issuesCount =
    (locationOk ? 0 : 1) +
    (batteryOk ? 0 : 1) +
    (pushOk ? 0 : 1) +
    (health.online ? 0 : 1) +
    (health.gpsError ? 1 : 0);

  const handleOpenSettings = async () => {
    const opened = await openNativeAppSettings();
    if (!opened) {
      setSettingsNotice(
        health.platform === 'web'
          ? 'In your browser, tap the lock / site icon in the address bar → Permissions → allow Location and Notifications.'
          : 'Open device Settings → Apps → FleetOps Driver to adjust permissions.'
      );
      window.setTimeout(() => setSettingsNotice(null), 5000);
    }
  };

  const handleEnablePush = async () => {
    setBusyPush(true);
    try {
      await onRequestPushPermission();
    } finally {
      setBusyPush(false);
    }
  };

  const handleRefresh = async () => {
    setBusyRefresh(true);
    try {
      await onRefreshHealth();
    } finally {
      setBusyRefresh(false);
    }
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Overall Readiness Banner */}
      <div
        className={`rounded-2xl border p-4 ${
          issuesCount === 0
            ? 'border-teal-200 bg-teal-50/90'
            : 'border-amber-200 bg-amber-50'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                issuesCount === 0
                  ? 'bg-teal-600 text-white'
                  : 'bg-amber-500 text-white'
              }`}
            >
              {issuesCount === 0 ? (
                <ShieldCheck className="h-5 w-5" />
              ) : (
                <AlertTriangle className="h-5 w-5" />
              )}
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                {issuesCount === 0
                  ? 'Tracking Health: Ready for Trip'
                  : `Tracking Health: ${issuesCount} Action${issuesCount > 1 ? 's' : ''} Needed`}
              </h2>
              <p className="mt-0.5 text-xs text-slate-700 leading-relaxed">
                {health.isNative
                  ? `Running as native ${health.platform === 'android' ? 'Android' : 'iOS'} app with background GPS service.`
                  : 'Running in browser PWA mode. Package with Capacitor for lock-screen background GPS.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={busyRefresh}
            onClick={() => void handleRefresh()}
            aria-label="Refresh tracking health"
            className="min-h-[38px] min-w-[38px] shrink-0 rounded-xl border border-slate-200 bg-white text-slate-700 flex items-center justify-center hover:bg-slate-50"
          >
            <RefreshCw className={`h-4 w-4 ${busyRefresh ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {settingsNotice && (
          <div className="mt-3 rounded-xl bg-white/90 border border-slate-200 px-3 py-2 text-[11px] font-medium text-slate-700">
            {settingsNotice}
          </div>
        )}
      </div>

      {/* Checklist Item 1: Location "Always" Permission */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <LocateFixed
              className={`mt-0.5 h-5 w-5 shrink-0 ${
                locationOk ? 'text-teal-600' : 'text-amber-600'
              }`}
            />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  1. Location Permission (&ldquo;Always&rdquo;)
                </h3>
                <span
                  className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                    locationOk
                      ? 'bg-teal-50 text-teal-800 border border-teal-200'
                      : 'bg-amber-50 text-amber-800 border border-amber-200'
                  }`}
                >
                  {locationOk ? 'Ready' : health.locationPermissionLabel}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                {health.platform === 'android'
                  ? 'Select "Allow all the time" and enable "Use precise location" so GPS continues when your screen is locked during a trip.'
                  : health.platform === 'ios'
                  ? 'Select "Always" and turn ON "Precise Location" in iOS Settings so live location keeps updating while navigating in another app.'
                  : 'Allow Location access in your browser. For lock-screen tracking, install the native Android/iOS app.'}
              </p>
            </div>
          </div>
        </div>

        {health.gpsError && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-medium text-rose-800">
            {health.gpsError}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleOpenSettings()}
            className="min-h-[42px] px-3.5 rounded-xl bg-teal-700 text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-teal-800 transition-colors"
          >
            <Settings className="h-3.5 w-3.5" />
            Open Location Settings
          </button>

          {health.isNative && (
            <button
              type="button"
              onClick={() => onConfirmAlwaysLocation(!health.alwaysLocationConfirmed)}
              className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                health.alwaysLocationConfirmed
                  ? 'border-teal-300 bg-teal-50 text-teal-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {health.alwaysLocationConfirmed ? '“Always” Confirmed' : 'I Set “Always”'}
            </button>
          )}
        </div>
      </div>

      {/* Checklist Item 2: Android Battery-Optimisation Exemption */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex items-start gap-2.5">
          <BatteryCharging
            className={`mt-0.5 h-5 w-5 shrink-0 ${
              batteryOk ? 'text-teal-600' : 'text-amber-600'
            }`}
          />
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                2. Battery Optimisation Exemption
              </h3>
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                  batteryOk
                    ? 'bg-teal-50 text-teal-800 border border-teal-200'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                }`}
              >
                {health.platform !== 'android'
                  ? 'Android Only'
                  : health.batteryOptimizationConfirmed
                  ? 'Unrestricted'
                  : 'Check Required'}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              {health.platform === 'android'
                ? 'Prevent Android Doze mode from stopping trip GPS by setting Battery usage to "Unrestricted" for FleetOps Driver.'
                : 'On Android phones, drivers should set Battery usage to "Unrestricted" so the OS never kills background trip tracking. iOS manages background location automatically.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {health.platform === 'android' && (
            <>
              <button
                type="button"
                onClick={() => void handleOpenSettings()}
                className="min-h-[42px] px-3.5 rounded-xl bg-teal-700 text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-teal-800 transition-colors"
              >
                <Settings className="h-3.5 w-3.5" />
                Open App Settings
              </button>
              <button
                type="button"
                onClick={() => onConfirmBatteryExempt(!health.batteryOptimizationConfirmed)}
                className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                  health.batteryOptimizationConfirmed
                    ? 'border-teal-300 bg-teal-50 text-teal-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {health.batteryOptimizationConfirmed ? 'Confirmed Unrestricted' : 'I Turned Off Optimization'}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setOemExpanded((p) => !p)}
            className="min-h-[42px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
          >
            Brand-wise Steps
            {oemExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        {oemExpanded && (
          <div className="space-y-2 rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
            {ANDROID_OEM_TIPS.map((tip) => (
              <div key={tip.brand} className="border-b border-slate-200/70 pb-2 last:border-b-0 last:pb-0">
                <div className="font-bold text-slate-800">{tip.brand}</div>
                <div className="text-slate-600 mt-0.5">{tip.steps}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Checklist Item 3: Native Push Notifications (FCM) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex items-start gap-2.5">
          <Bell
            className={`mt-0.5 h-5 w-5 shrink-0 ${
              pushOk ? 'text-teal-600' : 'text-amber-600'
            }`}
          />
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                3. Push Notifications (FCM)
              </h3>
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                  pushOk
                    ? 'bg-teal-50 text-teal-800 border border-teal-200'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                }`}
              >
                {health.pushPermission === 'granted'
                  ? health.pushTokenActive
                    ? 'Active'
                    : 'Granted'
                  : health.pushPermission === 'denied'
                  ? 'Blocked'
                  : health.pushPermission === 'unsupported'
                  ? 'Unavailable'
                  : 'Enable'}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Receive instant native alerts when a new trip is dispatched, reassigned to a taxi, or delayed—even when the app is closed.
            </p>
            {pushReason && (
              <p className="mt-1.5 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                {pushReason}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {health.pushPermission !== 'granted' ? (
            <button
              type="button"
              disabled={busyPush}
              onClick={() => void handleEnablePush()}
              className="min-h-[42px] px-3.5 rounded-xl bg-teal-700 text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-teal-800 disabled:opacity-50"
            >
              <Bell className="h-3.5 w-3.5" />
              {busyPush ? 'Enabling...' : 'Enable Notifications'}
            </button>
          ) : (
            <button
              type="button"
              disabled={busyPush}
              onClick={() => void handleEnablePush()}
              className="min-h-[42px] px-3.5 rounded-xl border border-teal-200 bg-teal-50 text-teal-800 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busyPush ? 'animate-spin' : ''}`} />
              Refresh FCM Token
            </button>
          )}
          {health.pushPermission === 'denied' && (
            <button
              type="button"
              onClick={() => void handleOpenSettings()}
              className="min-h-[42px] px-3.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Settings className="h-3.5 w-3.5" />
              Open Settings
            </button>
          )}
        </div>
      </div>

      {/* Checklist Item 4: Adaptive Battery-Saving GPS Cadence */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex items-start gap-2.5">
          <Zap className="mt-0.5 h-5 w-5 shrink-0 text-teal-600" />
          <div className="flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                4. Battery-Saving Adaptive GPS
              </h3>
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                  health.cadenceMode === 'moving'
                    ? 'bg-teal-50 text-teal-800 border border-teal-200'
                    : 'bg-slate-100 text-slate-700 border border-slate-200'
                }`}
              >
                {health.cadenceMode === 'moving'
                  ? `Moving · ${health.cadenceIntervalSec}s`
                  : `Stationary · ${health.cadenceIntervalSec}s`}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Automatically increases GPS frequency when your cab is moving (&ge;5 km/h or &ge;25m shift) and reduces frequency to save battery while parked or stopped at signals.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-xl bg-teal-50/70 border border-teal-100 p-2.5">
            <div className="font-bold text-teal-900">When Moving</div>
            <div className="text-[11px] text-teal-700 mt-0.5">Every 10–15s or 50m</div>
          </div>
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
            <div className="font-bold text-slate-800">When Stationary</div>
            <div className="text-[11px] text-slate-600 mt-0.5">Every ~60s (battery saver)</div>
          </div>
        </div>
      </div>

      {/* Live Diagnostics Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Smartphone className="h-4 w-4 text-teal-700" />
          <h3 className="text-sm font-bold text-slate-900">Live Tracking Diagnostics</h3>
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs tabular-nums">
          <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
            <div className="text-[11px] text-slate-500">Foreground Service</div>
            <div className="font-bold text-slate-900 mt-0.5">
              {trackingActive
                ? health.isNative
                  ? 'Active Notification'
                  : health.wakeLockActive
                  ? 'Screen Wake Lock'
                  : 'Browser Active'
                : 'Standby (No Trip)'}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
            <div className="text-[11px] text-slate-500">Last GPS Fix</div>
            <div className="font-bold font-mono text-slate-900 mt-0.5">
              {formatAgeSec(health.lastFixAtMs)}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
            <div className="text-[11px] text-slate-500 inline-flex items-center gap-1">
              <Gauge className="h-3 w-3" />
              Speed / Accuracy
            </div>
            <div className="font-bold font-mono text-slate-900 mt-0.5">
              {health.currentSpeedKmph !== null ? `${health.currentSpeedKmph} km/h` : '—'}
              {health.lastAccuracyM !== null ? ` · ±${health.lastAccuracyM}m` : ''}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
            <div className="text-[11px] text-slate-500">Network / Battery</div>
            <div className="font-bold text-slate-900 mt-0.5 inline-flex items-center gap-1.5">
              {health.online ? (
                <Wifi className="h-3.5 w-3.5 text-teal-600" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-rose-600" />
              )}
              <span>{health.online ? 'Online' : 'Offline'}</span>
              {health.batteryPct !== null && (
                <span className="font-mono text-slate-500">· {health.batteryPct}%</span>
              )}
            </div>
          </div>
        </div>

        {health.isNative && (
          <div className="rounded-xl bg-teal-50/70 border border-teal-100 px-3 py-2 text-[11px] text-teal-900">
            <strong>Android Notification Text:</strong> {ANDROID_FOREGROUND_NOTIFICATION_BODY}
          </div>
        )}

        <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs">
          <div>
            <span className="text-slate-500">Pending offline queue: </span>
            <span className="font-mono font-bold text-slate-900">{health.queuedCount}</span>
          </div>
          {health.queuedCount > 0 && health.online && (
            <button
              type="button"
              onClick={() => void onSyncQueue()}
              className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800"
            >
              Sync Now
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
