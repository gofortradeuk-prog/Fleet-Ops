import type {
  DriverDutyLogRecord,
  DriverShiftSlot,
  LocationPunchEventType,
  LocationPunchRecord,
} from '../types/fleet';

// ---------------------------------------------------------------------------
// DYNAMIC 12-HOUR SHIFT + 2-HOUR GRACE BUFFER (14H MAX POLICY)
// ---------------------------------------------------------------------------
export const SHIFT_STANDARD_HOURS = 12;
export const SHIFT_BUFFER_HOURS = 2;
export const SHIFT_MAX_HOURS = SHIFT_STANDARD_HOURS + SHIFT_BUFFER_HOURS; // 14h

export const SHIFT_STANDARD_MS = SHIFT_STANDARD_HOURS * 60 * 60 * 1000;
export const SHIFT_BUFFER_MS = SHIFT_BUFFER_HOURS * 60 * 60 * 1000;
export const SHIFT_MAX_MS = SHIFT_MAX_HOURS * 60 * 60 * 1000;

export type ShiftPolicyPhase = 'STANDARD' | 'BUFFER' | 'EXCEEDED';

export interface ShiftProgressSnapshot {
  elapsedMs: number;
  elapsedLabel: string;
  progressPct: number; // 0..100 against 14h max
  standardMarkerPct: number; // ~85.7%
  phase: ShiftPolicyPhase;
  remainingStandardMs: number;
  remainingMaxMs: number;
  remainingLabel: string;
  shouldAutoConclude: boolean;
}

export function formatElapsedHms(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

export function formatElapsedHm(ms: number): string {
  const safeMin = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(safeMin / 60);
  const m = safeMin % 60;
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`;
}

export function evaluateShiftProgress(
  checkInAtIso: string,
  nowMs = Date.now(),
  extraOffsetMs = 0
): ShiftProgressSnapshot {
  const startMs = new Date(checkInAtIso).getTime();
  const baseElapsed = Number.isFinite(startMs) ? Math.max(0, nowMs - startMs) : 0;
  const elapsedMs = Math.max(0, baseElapsed + Math.max(0, extraOffsetMs));

  const phase: ShiftPolicyPhase =
    elapsedMs >= SHIFT_MAX_MS
      ? 'EXCEEDED'
      : elapsedMs >= SHIFT_STANDARD_MS
      ? 'BUFFER'
      : 'STANDARD';

  const remainingStandardMs = Math.max(0, SHIFT_STANDARD_MS - elapsedMs);
  const remainingMaxMs = Math.max(0, SHIFT_MAX_MS - elapsedMs);

  let remainingLabel = '';
  if (phase === 'EXCEEDED') {
    remainingLabel = '14h limit reached — auto-concluding';
  } else if (phase === 'BUFFER') {
    remainingLabel = `Grace buffer left: ${formatElapsedHm(remainingMaxMs)}`;
  } else {
    remainingLabel = `${formatElapsedHm(remainingStandardMs)} to 12h shift`;
  }

  return {
    elapsedMs,
    elapsedLabel: formatElapsedHms(elapsedMs),
    progressPct: Math.min(100, Number(((elapsedMs / SHIFT_MAX_MS) * 100).toFixed(1))),
    standardMarkerPct: Number(((SHIFT_STANDARD_MS / SHIFT_MAX_MS) * 100).toFixed(1)),
    phase,
    remainingStandardMs,
    remainingMaxMs,
    remainingLabel,
    shouldAutoConclude: phase === 'EXCEEDED',
  };
}

// ---------------------------------------------------------------------------
// DRIVER DESIGNATION SLOT HELPERS (1ST / 2ND DRIVER PER CAB)
// ---------------------------------------------------------------------------
export function getDriverSlotLabel(slot?: DriverShiftSlot | null): string {
  return slot === 'second' ? '2nd Driver' : '1st Driver';
}

export function getDriverSlotShiftDescription(slot?: DriverShiftSlot | null): string {
  return slot === 'second'
    ? 'Night / Secondary (12h + 2h buffer)'
    : 'Morning / Primary (12h + 2h buffer)';
}

// ---------------------------------------------------------------------------
// PUNCH EVENT LABELS & HUB COORDINATE HELPERS
// ---------------------------------------------------------------------------
export const LOCATION_PUNCH_EVENT_META: Record<
  LocationPunchEventType,
  { label: string; shortLabel: string; toneClass: string }
> = {
  location_punch: {
    label: 'Location Punch',
    shortLabel: 'Punched',
    toneClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  duty_started: {
    label: 'Duty Started',
    shortLabel: 'Start',
    toneClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  reported_at_hub: {
    label: 'Reported at Hub / Free',
    shortLabel: 'Free / Hub',
    toneClass: 'bg-teal-50 text-teal-800 border-teal-200',
  },
  duty_ended: {
    label: 'Duty Ended',
    shortLabel: 'End',
    toneClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  shift_concluded_14h: {
    label: '14h Limit Auto-Concluded',
    shortLabel: '14h Auto',
    toneClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
};

export function makeGeoCacheKey(lat: number, lng: number): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

export function buildGoogleMapsPinUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export function formatRelativeAgeLabel(tsMs: number | null | undefined, nowMs = Date.now()): string {
  if (!tsMs || !Number.isFinite(tsMs)) return 'No GPS yet';
  const diffSec = Math.max(0, Math.floor((nowMs - tsMs) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ${min % 60}m ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

// ---------------------------------------------------------------------------
// CAB-WISE MONTHLY LOCATION PUNCH OVERVIEW & ATTENDANCE KPIS
// ---------------------------------------------------------------------------
export interface CabPunchSummaryRow {
  vehicleId: string;
  vehicleRegNo: string;
  driverNames: string[];
  totalPunches: number;
  uniqueSpots: string[];
  activeDays: number;
  lastPunchAt: string;
  lastLocationText: string;
  lastLat: number;
  lastLng: number;
  lastEventType: LocationPunchEventType;
}

export function aggregateCabWisePunchOverview(
  punches: LocationPunchRecord[]
): CabPunchSummaryRow[] {
  const byCab = new Map<
    string,
    {
      vehicleId: string;
      vehicleRegNo: string;
      drivers: Set<string>;
      spots: Set<string>;
      days: Set<string>;
      count: number;
      latest: LocationPunchRecord;
    }
  >();

  for (const p of punches) {
    if (p.isDeleted) continue;
    const key = p.vehicleId || p.vehicleRegNo;
    const spotLabel = (p.locationText || '').trim() || `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}`;
    const dayKey = p.dutyDate || p.timestamp.slice(0, 10);

    const existing = byCab.get(key);
    if (!existing) {
      byCab.set(key, {
        vehicleId: p.vehicleId,
        vehicleRegNo: p.vehicleRegNo,
        drivers: new Set(p.driverName ? [p.driverName] : []),
        spots: new Set([spotLabel]),
        days: new Set([dayKey]),
        count: 1,
        latest: p,
      });
    } else {
      existing.count += 1;
      if (p.driverName) existing.drivers.add(p.driverName);
      existing.spots.add(spotLabel);
      existing.days.add(dayKey);
      if (p.timestampMs > existing.latest.timestampMs) {
        existing.latest = p;
      }
    }
  }

  return Array.from(byCab.values())
    .map((entry) => ({
      vehicleId: entry.vehicleId,
      vehicleRegNo: entry.vehicleRegNo,
      driverNames: Array.from(entry.drivers),
      totalPunches: entry.count,
      uniqueSpots: Array.from(entry.spots),
      activeDays: entry.days.size,
      lastPunchAt: entry.latest.timestamp,
      lastLocationText:
        entry.latest.locationText ||
        `${entry.latest.lat.toFixed(4)}, ${entry.latest.lng.toFixed(4)}`,
      lastLat: entry.latest.lat,
      lastLng: entry.latest.lng,
      lastEventType: entry.latest.eventType,
    }))
    .sort((a, b) => b.totalPunches - a.totalPunches || a.vehicleRegNo.localeCompare(b.vehicleRegNo));
}

export interface AttendanceSummaryKpis {
  total: number;
  activeOnDuty: number;
  completed: number;
  firstDrivers: number;
  secondDrivers: number;
  autoConcluded14h: number;
}

export function computeAttendanceSummaryKpis(
  logs: DriverDutyLogRecord[]
): AttendanceSummaryKpis {
  let activeOnDuty = 0;
  let completed = 0;
  let firstDrivers = 0;
  let secondDrivers = 0;
  let autoConcluded14h = 0;

  for (const log of logs) {
    if (log.isDeleted) continue;
    if (log.status === 'OFF_DUTY') {
      completed += 1;
    } else {
      activeOnDuty += 1;
    }
    if (log.driverSlot === 'second') {
      secondDrivers += 1;
    } else {
      firstDrivers += 1;
    }
    if (log.concludedReason === 'shift_limit_exceeded') {
      autoConcluded14h += 1;
    }
  }

  return {
    total: activeOnDuty + completed,
    activeOnDuty,
    completed,
    firstDrivers,
    secondDrivers,
    autoConcluded14h,
  };
}

// ---------------------------------------------------------------------------
// CSV EXPORT HELPER (FORMULA-INJECTION SAFE)
// ---------------------------------------------------------------------------
export function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  const guarded = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export function buildCsvDocument(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(sanitizeCsvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

export function triggerCsvDownload(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
