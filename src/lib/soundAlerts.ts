const SOUND_PREFS_PREFIX = 'fleetops_sound_prefs_v1';

export interface SupervisorSoundPrefs {
  unlocked: boolean;
  muted: boolean;
  volumePct: number;
  popupsEnabled: boolean;
  darkMode: boolean;
  wallboardMode: boolean;
}

const DEFAULT_PREFS: SupervisorSoundPrefs = {
  unlocked: false,
  muted: false,
  volumePct: 80,
  popupsEnabled: true,
  darkMode: false,
  wallboardMode: false,
};

let sharedAudioCtx: AudioContext | null = null;

function resolvePrefsStorageKey(userKey?: string | null): string {
  const clean = (userKey || '').trim().toLowerCase().replace(/[^a-z0-9_@.-]/g, '_');
  return clean ? `${SOUND_PREFS_PREFIX}_${clean}` : SOUND_PREFS_PREFIX;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

export function getSoundPrefs(userKey?: string | null): SupervisorSoundPrefs {
  try {
    const key = resolvePrefsStorageKey(userKey);
    const raw = localStorage.getItem(key) ?? (userKey ? localStorage.getItem(SOUND_PREFS_PREFIX) : null);
    if (!raw) return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<SupervisorSoundPrefs>) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveSoundPrefs(
  partial: Partial<SupervisorSoundPrefs>,
  userKey?: string | null
): SupervisorSoundPrefs {
  const next = { ...getSoundPrefs(userKey), ...partial };
  try {
    localStorage.setItem(resolvePrefsStorageKey(userKey), JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export function isWebAudioUnlocked(): boolean {
  return Boolean(sharedAudioCtx && sharedAudioCtx.state === 'running');
}

export async function unlockWebAudio(): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

function playToneSequence(
  notes: Array<{ freq: number; startOffset: number; duration: number; type?: OscillatorType }>,
  volumePct: number,
  muted = false
): boolean {
  if (muted || volumePct <= 0) return false;
  const ctx = getAudioContext();
  if (!ctx) return false;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  if (ctx.state !== 'running') return false;

  const gainLevel = Math.max(0.01, Math.min(1, volumePct / 100)) * 0.35;
  const now = ctx.currentTime;

  for (const n of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = n.type ?? 'triangle';
    osc.frequency.setValueAtTime(n.freq, now + n.startOffset);

    gain.gain.setValueAtTime(0.0001, now + n.startOffset);
    gain.gain.exponentialRampToValueAtTime(gainLevel, now + n.startOffset + 0.02);
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      now + n.startOffset + Math.max(0.06, n.duration)
    );

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + n.startOffset);
    osc.stop(now + n.startOffset + n.duration + 0.03);
  }
  return true;
}

/** Crisp, distinctive two-tone chime for 'CAB FREE' instant alerts */
export function playCabFreeChime(volumePct = 80, muted = false): boolean {
  return playToneSequence(
    [
      { freq: 659.25, startOffset: 0, duration: 0.16, type: 'sine' },
      { freq: 880, startOffset: 0.17, duration: 0.22, type: 'sine' },
      { freq: 1046.5, startOffset: 0.41, duration: 0.28, type: 'triangle' },
    ],
    volumePct,
    muted
  );
}

/** Pleasant harmonic chime played when a driver punches cab GPS location */
export function playLocationPunchChime(volumePct = 85, muted = false): boolean {
  return playToneSequence(
    [
      { freq: 784, startOffset: 0, duration: 0.24, type: 'sine' },
      { freq: 1046.5, startOffset: 0.11, duration: 0.38, type: 'triangle' },
      { freq: 523.25, startOffset: 0.11, duration: 0.32, type: 'sine' },
    ],
    volumePct,
    muted
  );
}

/** Urgent rising alarm when a Cab Free alert crosses escalation SLA */
export function playEscalationAlarm(volumePct = 85, muted = false): boolean {
  return playToneSequence(
    [
      { freq: 587.33, startOffset: 0, duration: 0.14, type: 'sawtooth' },
      { freq: 783.99, startOffset: 0.16, duration: 0.14, type: 'sawtooth' },
      { freq: 1046.5, startOffset: 0.32, duration: 0.24, type: 'sawtooth' },
      { freq: 1046.5, startOffset: 0.62, duration: 0.24, type: 'triangle' },
    ],
    Math.min(100, volumePct + 10),
    muted
  );
}

/** High-urgency siren for active SOS events */
export function playSosSiren(volumePct = 95, muted = false): boolean {
  return playToneSequence(
    [
      { freq: 920, startOffset: 0, duration: 0.18, type: 'sawtooth' },
      { freq: 620, startOffset: 0.2, duration: 0.18, type: 'sawtooth' },
      { freq: 920, startOffset: 0.4, duration: 0.18, type: 'sawtooth' },
      { freq: 620, startOffset: 0.6, duration: 0.22, type: 'sawtooth' },
    ],
    volumePct,
    muted
  );
}

/** Pleasant driver trip assignment ping */
export function playTripAssignedPing(volumePct = 85): boolean {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate([180, 90, 220]);
    }
  } catch {
    // ignore vibration errors
  }
  return playToneSequence(
    [
      { freq: 523.25, startOffset: 0, duration: 0.12, type: 'sine' },
      { freq: 783.99, startOffset: 0.13, duration: 0.2, type: 'sine' },
    ],
    volumePct,
    false
  );
}

export async function playTestBeep(volumePct = 80): Promise<boolean> {
  const unlocked = await unlockWebAudio();
  if (!unlocked) return false;
  return playCabFreeChime(volumePct, false);
}

export async function requestDesktopNotificationPermission(): Promise<NotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'denied';
  }
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function showDesktopNotification(
  title: string,
  body: string,
  tag = 'fleetops-alert'
): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, {
      body,
      tag,
      requireInteraction: true,
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore focus restriction
      }
      n.close();
    };
  } catch {
    // ignore notification creation failures in restricted iframes
  }
}
