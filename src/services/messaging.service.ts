import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import {
  buildCreateAuditFields,
  buildUpdateAuditFields,
  writeAuditLog,
} from '../lib/auditFields';
import { extractFriendlyErrorMessage, handleFirestoreError, OperationType } from '../lib/firestoreError';
import { buildDefaultRosterConfig, haversineKm } from '../lib/rosterEngine';
import { maskPhoneNumber } from './employees.service';
import { createOrGetTripShareLink } from './tracking.service';
import type { UserRecord } from '../types/auth';
import type { EmployeeRecord } from '../types/employee';
import type { GuardRecord } from '../types/guard';
import type { ShiftRecord, SiteRecord } from '../types/masters';
import type {
  DueMessageCandidate,
  MessageChannel,
  MessageLanguage,
  MessageRecord,
  MessageStatus,
  MessageTemplateRecord,
  MessageTrigger,
  MessageType,
  RecipientType,
  RosterMessagingCoverage,
  SendAdapterResult,
  SendMessageMeta,
} from '../types/messaging';
import type { LiveLocationRecord, RosterConfigRecord, TripRecord } from '../types/roster';

const MAX_WHATSAPP_URL_CHARS = 1850;

function makeDocId(prefix: string, seed = ''): string {
  const cleanSeed = seed.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 28);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${cleanSeed ? `${cleanSeed}_` : ''}${Date.now().toString(36)}_${rand}`;
}

export const MESSAGE_TYPE_META: Record<
  MessageType,
  { label: string; recipientType: RecipientType; defaultTrigger: MessageTrigger }
> = {
  DRIVER_ROSTER: {
    label: 'Driver — Roster / Trip Details',
    recipientType: 'DRIVER',
    defaultTrigger: 'ROSTER_PUBLISH',
  },
  DRIVER_UPDATE: {
    label: 'Driver — Updated / Re-allocated Trip',
    recipientType: 'DRIVER',
    defaultTrigger: 'REALLOCATION',
  },
  DRIVER_CANCELLED: {
    label: 'Driver — Trip Cancelled',
    recipientType: 'DRIVER',
    defaultTrigger: 'TRIP_CANCELLED',
  },
  EMP_BOOKING: {
    label: 'Employee — Booking Confirmation',
    recipientType: 'EMPLOYEE',
    defaultTrigger: 'ROSTER_PUBLISH',
  },
  EMP_CAB_CHANGE: {
    label: 'Employee — Cab / Driver Changed',
    recipientType: 'EMPLOYEE',
    defaultTrigger: 'TAXI_DEPLOYED',
  },
  EMP_ARRIVING: {
    label: 'Employee — Cab Arriving Soon',
    recipientType: 'EMPLOYEE',
    defaultTrigger: 'CAB_ARRIVING',
  },
  EMP_DELAY: {
    label: 'Employee — Delay Alert',
    recipientType: 'EMPLOYEE',
    defaultTrigger: 'DELAY_ALERT',
  },
  EMP_CANCELLED: {
    label: 'Employee — Trip Cancelled',
    recipientType: 'EMPLOYEE',
    defaultTrigger: 'TRIP_CANCELLED',
  },
};

export const TEMPLATE_PLACEHOLDERS: Array<{ key: string; label: string; scope: 'ALL' | 'DRIVER' | 'EMPLOYEE' }> = [
  { key: '{trip_id}', label: 'Trip / Route Code', scope: 'ALL' },
  { key: '{date}', label: 'Trip Date', scope: 'ALL' },
  { key: '{shift}', label: 'Shift Name/Time', scope: 'ALL' },
  { key: '{direction}', label: 'PICKUP / DROP', scope: 'ALL' },
  { key: '{cab_no}', label: 'Cab Reg No', scope: 'ALL' },
  { key: '{vehicle_type}', label: 'Vehicle Type', scope: 'ALL' },
  { key: '{driver_name}', label: 'Driver Name', scope: 'ALL' },
  { key: '{driver_phone}', label: 'Driver Phone', scope: 'EMPLOYEE' },
  { key: '{site_name}', label: 'Site / Office Name', scope: 'ALL' },
  { key: '{guard_details}', label: 'Guard Summary', scope: 'ALL' },
  { key: '{first_pickup_time}', label: 'First Pickup Time', scope: 'DRIVER' },
  { key: '{first_pickup_point}', label: 'First Pickup Landmark', scope: 'DRIVER' },
  { key: '{employee_count}', label: 'Employee Count', scope: 'DRIVER' },
  { key: '{stops_list}', label: 'Ordered Stops List', scope: 'DRIVER' },
  { key: '{driver_app_link}', label: 'Driver App Link', scope: 'DRIVER' },
  { key: '{greeting}', label: 'Time-Based Greeting (Morning / Afternoon / Evening)', scope: 'EMPLOYEE' },
  { key: '{employee_name}', label: 'Employee Name', scope: 'EMPLOYEE' },
  { key: '{pickup_time}', label: 'Pickup Time', scope: 'EMPLOYEE' },
  { key: '{pickup_point}', label: 'Pickup Point', scope: 'EMPLOYEE' },
  { key: '{guard_line}', label: 'Guard Note (if assigned)', scope: 'EMPLOYEE' },
  { key: '{eta_minutes}', label: 'Live ETA (min)', scope: 'EMPLOYEE' },
  { key: '{delay_minutes}', label: 'Delay (min)', scope: 'EMPLOYEE' },
  { key: '{new_eta}', label: 'Updated ETA Time', scope: 'EMPLOYEE' },
  { key: '{tracking_link}', label: 'Live Tracking URL', scope: 'EMPLOYEE' },
];

export const DEFAULT_TEMPLATES: Array<{
  id: string;
  messageType: MessageType;
  language: MessageLanguage;
  name: string;
  body: string;
}> = [
  {
    id: 'default_DRIVER_ROSTER_en',
    messageType: 'DRIVER_ROSTER',
    language: 'en',
    name: 'Driver Roster / Trip Details (English)',
    body: 'Hello {driver_name}, trip {trip_id} on {date} ({shift}, {direction}). Cab {cab_no}. First pickup {first_pickup_time} at {first_pickup_point}. Employees: {employee_count}. Stops: {stops_list}. Guard: {guard_details}. Drop: {site_name}. Open trip: {driver_app_link}',
  },
  {
    id: 'default_DRIVER_ROSTER_hi',
    messageType: 'DRIVER_ROSTER',
    language: 'hi',
    name: 'Driver Roster / Trip Details (Hindi - Roman)',
    body: 'Namaste {driver_name}, {date} ({shift}, {direction}) ki trip {trip_id}. Cab {cab_no}. Pehla pickup {first_pickup_time} par {first_pickup_point}. Karamchari: {employee_count}. Stops: {stops_list}. Guard: {guard_details}. Drop: {site_name}. App kholein: {driver_app_link}',
  },
  {
    id: 'default_DRIVER_ROSTER_hi_devanagari',
    messageType: 'DRIVER_ROSTER',
    language: 'hi_devanagari',
    name: 'Driver Roster / Trip Details (हिन्दी - देवनागरी)',
    body: 'नमस्ते {driver_name}, {date} ({shift}, {direction}) की ट्रिप {trip_id}। कैब {cab_no}। पहला पिकअप {first_pickup_time} बजे {first_pickup_point} पर। कर्मचारी: {employee_count}। स्टॉप्स: {stops_list}। गार्ड: {guard_details}। ड्रॉप: {site_name}। ऐप खोलें: {driver_app_link}',
  },
  {
    id: 'default_DRIVER_UPDATE_en',
    messageType: 'DRIVER_UPDATE',
    language: 'en',
    name: 'Driver Re-allocated / Updated Trip (English)',
    body: 'UPDATE: Hello {driver_name}, trip {trip_id} on {date} ({shift}, {direction}) has updated dispatch. Cab {cab_no}. First pickup {first_pickup_time} at {first_pickup_point}. Employees: {employee_count}. Stops: {stops_list}. Guard: {guard_details}. Drop: {site_name}. Open trip: {driver_app_link}',
  },
  {
    id: 'default_DRIVER_UPDATE_hi',
    messageType: 'DRIVER_UPDATE',
    language: 'hi',
    name: 'Driver Re-allocated / Updated Trip (Hindi - Roman)',
    body: 'UPDATE: Namaste {driver_name}, {date} ({shift}, {direction}) ki trip {trip_id} badli gayi hai. Cab {cab_no}. Pehla pickup {first_pickup_time} par {first_pickup_point}. Karamchari: {employee_count}. Stops: {stops_list}. Guard: {guard_details}. Drop: {site_name}. App kholein: {driver_app_link}',
  },
  {
    id: 'default_DRIVER_UPDATE_hi_devanagari',
    messageType: 'DRIVER_UPDATE',
    language: 'hi_devanagari',
    name: 'Driver Re-allocated / Updated Trip (हिन्दी - देवनागरी)',
    body: 'अपडेट: नमस्ते {driver_name}, {date} ({shift}, {direction}) की ट्रिप {trip_id} बदल दी गई है। कैब {cab_no}। पहला पिकअप {first_pickup_time} बजे {first_pickup_point} पर। कर्मचारी: {employee_count}। स्टॉप्स: {stops_list}। गार्ड: {guard_details}। ड्रॉप: {site_name}। ऐप खोलें: {driver_app_link}',
  },
  {
    id: 'default_DRIVER_CANCELLED_en',
    messageType: 'DRIVER_CANCELLED',
    language: 'en',
    name: 'Driver Trip Cancelled (English)',
    body: 'CANCELLED: Hello {driver_name}, trip {trip_id} on {date} ({shift}, {direction}) is cancelled. Please do not proceed to pickup. Open app: {driver_app_link}',
  },
  {
    id: 'default_DRIVER_CANCELLED_hi',
    messageType: 'DRIVER_CANCELLED',
    language: 'hi',
    name: 'Driver Trip Cancelled (Hindi - Roman)',
    body: 'RADD: Namaste {driver_name}, {date} ({shift}, {direction}) ki trip {trip_id} radd kar di gayi hai. Kripya pickup ke liye na jayein. App kholein: {driver_app_link}',
  },
  {
    id: 'default_DRIVER_CANCELLED_hi_devanagari',
    messageType: 'DRIVER_CANCELLED',
    language: 'hi_devanagari',
    name: 'Driver Trip Cancelled (हिन्दी - देवनागरी)',
    body: 'रद्द: नमस्ते {driver_name}, {date} ({shift}, {direction}) की ट्रिप {trip_id} रद्द कर दी गई है। कृपया पिकअप के लिए न जाएं। ऐप खोलें: {driver_app_link}',
  },
  {
    id: 'default_EMP_BOOKING_en',
    messageType: 'EMP_BOOKING',
    language: 'en',
    name: 'Employee Booking Confirmation (English)',
    body: '{greeting} {employee_name}, your {date} {shift} {direction} cab is {cab_no} ({vehicle_type}). Driver: {driver_name}{driver_phone_paren}. Pickup at {pickup_time} from {pickup_point}.{guard_line} Track cab: {tracking_link}',
  },
  {
    id: 'default_EMP_BOOKING_hi',
    messageType: 'EMP_BOOKING',
    language: 'hi',
    name: 'Employee Booking Confirmation (Hindi - Roman)',
    body: '{greeting} {employee_name}, {date} {shift} {direction} ke liye aapki cab {cab_no} ({vehicle_type}) hai. Driver: {driver_name}{driver_phone_paren}. Pickup samay {pickup_time}, sthan {pickup_point}.{guard_line} Live track: {tracking_link}',
  },
  {
    id: 'default_EMP_BOOKING_hi_devanagari',
    messageType: 'EMP_BOOKING',
    language: 'hi_devanagari',
    name: 'Employee Booking Confirmation (हिन्दी - देवनागरी)',
    body: '{greeting} {employee_name}, {date} {shift} {direction} के लिए आपकी कैब {cab_no} ({vehicle_type}) है। ड्राइवर: {driver_name}{driver_phone_paren}। पिकअप समय {pickup_time}, स्थान {pickup_point}।{guard_line} लाइव ट्रैक: {tracking_link}',
  },
  {
    id: 'default_EMP_ARRIVING_en',
    messageType: 'EMP_ARRIVING',
    language: 'en',
    name: 'Employee Cab Arriving Soon (English)',
    body: '{greeting} {employee_name}, cab {cab_no} is {eta_minutes} min away from {pickup_point}. Driver {driver_name}{driver_phone_paren}. Please be ready.',
  },
  {
    id: 'default_EMP_ARRIVING_hi',
    messageType: 'EMP_ARRIVING',
    language: 'hi',
    name: 'Employee Cab Arriving Soon (Hindi - Roman)',
    body: '{greeting} {employee_name}, cab {cab_no} aapke pickup sthan {pickup_point} se {eta_minutes} minute door hai. Driver {driver_name}{driver_phone_paren}. Kripya taiyar rahein.',
  },
  {
    id: 'default_EMP_ARRIVING_hi_devanagari',
    messageType: 'EMP_ARRIVING',
    language: 'hi_devanagari',
    name: 'Employee Cab Arriving Soon (हिन्दी - देवनागरी)',
    body: '{greeting} {employee_name}, कैब {cab_no} आपके पिकअप स्थान {pickup_point} से {eta_minutes} मिनट दूर है। ड्राइवर {driver_name}{driver_phone_paren}। कृपया तैयार रहें।',
  },
  {
    id: 'default_EMP_DELAY_en',
    messageType: 'EMP_DELAY',
    language: 'en',
    name: 'Employee Delay Alert (English)',
    body: '{greeting} {employee_name}, update: Your cab {cab_no} is running {delay_minutes} min late. New ETA: {new_eta}. Track: {tracking_link}',
  },
  {
    id: 'default_EMP_DELAY_hi',
    messageType: 'EMP_DELAY',
    language: 'hi',
    name: 'Employee Delay Alert (Hindi - Roman)',
    body: '{greeting} {employee_name}, update: Aapki cab {cab_no} {delay_minutes} minute late chal rahi hai. Naya samay: {new_eta}. Live track: {tracking_link}',
  },
  {
    id: 'default_EMP_DELAY_hi_devanagari',
    messageType: 'EMP_DELAY',
    language: 'hi_devanagari',
    name: 'Employee Delay Alert (हिन्दी - देवनागरी)',
    body: '{greeting} {employee_name}, अपडेट: आपकी कैब {cab_no} {delay_minutes} मिनट देरी से चल रही है। नया समय: {new_eta}। लाइव ट्रैक: {tracking_link}',
  },
  {
    id: 'default_EMP_CAB_CHANGE_en',
    messageType: 'EMP_CAB_CHANGE',
    language: 'en',
    name: 'Employee Cab / Driver Changed (English)',
    body: '{greeting} {employee_name}, cab change for {date} {shift}: New cab {cab_no} ({vehicle_type}), Driver {driver_name}{driver_phone_paren}. Pickup stays {pickup_time} at {pickup_point}. Track: {tracking_link}',
  },
  {
    id: 'default_EMP_CAB_CHANGE_hi',
    messageType: 'EMP_CAB_CHANGE',
    language: 'hi',
    name: 'Employee Cab / Driver Changed (Hindi - Roman)',
    body: '{greeting} {employee_name}, {date} {shift} ke liye cab badli hai: Nayi cab {cab_no} ({vehicle_type}), Driver {driver_name}{driver_phone_paren}. Pickup {pickup_time} par {pickup_point} rahega. Track: {tracking_link}',
  },
  {
    id: 'default_EMP_CAB_CHANGE_hi_devanagari',
    messageType: 'EMP_CAB_CHANGE',
    language: 'hi_devanagari',
    name: 'Employee Cab / Driver Changed (हिन्दी - देवनागरी)',
    body: '{greeting} {employee_name}, {date} {shift} के लिए कैब बदली गई है: नई कैब {cab_no} ({vehicle_type}), ड्राइवर {driver_name}{driver_phone_paren}। पिकअप {pickup_time} बजे {pickup_point} पर ही रहेगा। ट्रैक: {tracking_link}',
  },
  {
    id: 'default_EMP_CANCELLED_en',
    messageType: 'EMP_CANCELLED',
    language: 'en',
    name: 'Employee Trip Cancelled (English)',
    body: '{greeting} {employee_name}, notice: Your {date} {shift} {direction} cab trip ({trip_id}) has been cancelled. Contact your transport desk for assistance.',
  },
  {
    id: 'default_EMP_CANCELLED_hi',
    messageType: 'EMP_CANCELLED',
    language: 'hi',
    name: 'Employee Trip Cancelled (Hindi - Roman)',
    body: '{greeting} {employee_name}, suchna: Aapki {date} {shift} {direction} cab trip ({trip_id}) radd kar di gayi hai. Jankari ke liye transport desk se sampark karein.',
  },
  {
    id: 'default_EMP_CANCELLED_hi_devanagari',
    messageType: 'EMP_CANCELLED',
    language: 'hi_devanagari',
    name: 'Employee Trip Cancelled (हिन्दी - देवनागरी)',
    body: '{greeting} {employee_name}, सूचना: आपकी {date} {shift} {direction} कैब ट्रिप ({trip_id}) रद्द कर दी गई है। जानकारी के लिए ट्रांसपोर्ट डेस्क से संपर्क करें।',
  },
];

// ---------------------------------------------------------------------------
// ZERO-COST PAID PROVIDER EXTENSION POINT (INTENTIONALLY NOT IMPLEMENTED)
// ---------------------------------------------------------------------------
export interface PaidProviderExtensionResult {
  configured: false;
  provider: 'NONE';
  message: string;
}

export async function sendPaidProviderStub(): Promise<PaidProviderExtensionResult> {
  return {
    configured: false,
    provider: 'NONE',
    message: 'Zero-cost free channels active. Paid SMS / WhatsApp Business API providers are disabled.',
  };
}

// ---------------------------------------------------------------------------
// PHONE NORMALIZATION & VALIDATION
// ---------------------------------------------------------------------------
export function validatePhoneForMessaging(
  rawPhone: string | null | undefined,
  countryCode = '+91'
): {
  valid: boolean;
  waDigits: string;
  smsTarget: string;
  display: string;
  error: string | null;
} {
  const ccDigits = (countryCode || '+91').replace(/\D/g, '') || '91';
  const raw = (rawPhone ?? '').trim();
  if (!raw) {
    return {
      valid: false,
      waDigits: '',
      smsTarget: '',
      display: 'No phone',
      error: 'No phone',
    };
  }
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) {
    if (ccDigits === '91' && !/^[6-9]/.test(digits)) {
      return {
        valid: false,
        waDigits: '',
        smsTarget: '',
        display: raw,
        error: 'Indian mobile number must start with 6-9',
      };
    }
    return {
      valid: true,
      waDigits: `${ccDigits}${digits}`,
      smsTarget: `+${ccDigits}${digits}`,
      display: `+${ccDigits} ${digits}`,
      error: null,
    };
  }
  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits.slice(1))) {
    const clean10 = digits.slice(1);
    return {
      valid: true,
      waDigits: `${ccDigits}${clean10}`,
      smsTarget: `+${ccDigits}${clean10}`,
      display: `+${ccDigits} ${clean10}`,
      error: null,
    };
  }
  if (digits.length === ccDigits.length + 10 && digits.startsWith(ccDigits)) {
    const clean10 = digits.slice(ccDigits.length);
    if (ccDigits === '91' && !/^[6-9]/.test(clean10)) {
      return {
        valid: false,
        waDigits: '',
        smsTarget: '',
        display: raw,
        error: 'Indian mobile number must start with 6-9',
      };
    }
    return {
      valid: true,
      waDigits: digits,
      smsTarget: `+${digits}`,
      display: `+${ccDigits} ${clean10}`,
      error: null,
    };
  }
  if (digits.length >= 11 && digits.length <= 15 && raw.startsWith('+')) {
    return {
      valid: true,
      waDigits: digits,
      smsTarget: `+${digits}`,
      display: `+${digits}`,
      error: null,
    };
  }
  return {
    valid: false,
    waDigits: '',
    smsTarget: '',
    display: raw,
    error: `Invalid ${digits.length}-digit number (need 10 digits)`,
  };
}

export function formatPhoneForUi(phone: string, viewer: UserRecord): string {
  if (viewer.orgType === 'vendor' || viewer.orgType === 'subvendor') {
    return maskPhoneNumber(phone);
  }
  return phone || 'No phone';
}

// ---------------------------------------------------------------------------
// QUIET HOURS & URL HELPERS
// ---------------------------------------------------------------------------
export function isInsideQuietHours(cfg?: Partial<RosterConfigRecord> | null, now = new Date()): boolean {
  if (!cfg?.quietHoursEnabled) return false;
  const startStr = cfg.quietHoursStart || '22:00';
  const endStr = cfg.quietHoursEnd || '06:00';
  const [sh, sm] = startStr.split(':').map(Number);
  const [eh, em] = endStr.split(':').map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return false;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (startMin === endMin) return false;
  if (startMin < endMin) {
    return nowMin >= startMin && nowMin < endMin;
  }
  return nowMin >= startMin || nowMin < endMin;
}

export function isMobileWhatsAppClient(userAgent?: string): boolean {
  const ua =
    userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  return /Android|iPhone|iPad|iPod|IEMobile|Opera Mini/i.test(ua);
}

export function buildWhatsAppChatUrl(
  waDigits: string,
  text: string,
  mode: 'auto' | 'web' | 'app' = 'auto',
  userAgent?: string
): string {
  const encodedText = encodeURIComponent(text);
  const useWeb =
    mode === 'web' || (mode === 'auto' && !isMobileWhatsAppClient(userAgent));
  if (useWeb) {
    return waDigits
      ? `https://web.whatsapp.com/send?phone=${waDigits}&text=${encodedText}`
      : `https://web.whatsapp.com/send?text=${encodedText}`;
  }
  return waDigits
    ? `https://wa.me/${waDigits}?text=${encodedText}`
    : `https://wa.me/?text=${encodedText}`;
}

export function buildWhatsAppUrls(
  waDigits: string,
  text: string,
  mode: 'auto' | 'web' | 'app' = 'auto'
): { primaryUrl: string; parts: string[]; truncated: boolean } {
  const full = buildWhatsAppChatUrl(waDigits, text, mode);
  if (full.length <= MAX_WHATSAPP_URL_CHARS) {
    return { primaryUrl: full, parts: [full], truncated: false };
  }
  // Split cleanly into 2 parts on line/sentence boundary if long route message exceeds safe URL limit
  const mid = Math.floor(text.length / 2);
  let splitIdx = text.lastIndexOf('\n', mid);
  if (splitIdx < mid * 0.4) splitIdx = text.lastIndexOf('. ', mid);
  if (splitIdx < mid * 0.4) splitIdx = mid;
  const part1 = `${text.slice(0, splitIdx).trim()} (1/2)`;
  const part2 = `(2/2) ${text.slice(splitIdx).trim()}`;
  const url1 = buildWhatsAppChatUrl(waDigits, part1, mode);
  const url2 = buildWhatsAppChatUrl(waDigits, part2, mode);
  return {
    primaryUrl: url1,
    parts: [url1, url2],
    truncated: true,
  };
}

function triggerAnchorHref(url: string, newTab: boolean): void {
  if (typeof document === 'undefined') return;
  const a = document.createElement('a');
  a.href = url;
  if (newTab) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

// ---------------------------------------------------------------------------
// UNIFIED ZERO-COST CHANNEL ADAPTER
// ---------------------------------------------------------------------------
export async function sendMessage(
  channel: MessageChannel,
  to: string,
  text: string,
  meta: SendMessageMeta = {}
): Promise<SendAdapterResult> {
  const countryCode = meta.countryCode || '+91';

  if (channel === 'copy') {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return { ok: true, channel };
      }
      if (typeof document !== 'undefined') {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        return { ok: true, channel };
      }
    } catch (err) {
      return {
        ok: false,
        channel,
        error: err instanceof Error ? err.message : 'Clipboard copy failed',
      };
    }
    return { ok: false, channel, error: 'Clipboard not available' };
  }

  if (channel === 'share') {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: meta.title || 'FleetOps Trip Message',
          text,
        });
        return { ok: true, channel };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Share cancelled';
        return { ok: false, channel, error: msg };
      }
    }
    const copied = await sendMessage('copy', to, text, meta);
    return {
      ok: copied.ok,
      channel: 'share',
      error: copied.ok ? 'Web Share unavailable — copied to clipboard instead' : copied.error,
    };
  }

  if (channel === 'email') {
    const email = (meta.email || to || '').trim();
    if (!email || !email.includes('@')) {
      return { ok: false, channel, error: 'Recipient email address missing' };
    }
    const subject = encodeURIComponent(meta.subject || 'FleetOps Cab Trip Details');
    const body = encodeURIComponent(text);
    const mailUrl = `mailto:${email}?subject=${subject}&body=${body}`;
    triggerAnchorHref(mailUrl, false);
    return { ok: true, channel, url: mailUrl };
  }

  if (channel === 'inApp') {
    // In-app delivery happens via Firestore messages + Driver App live listener
    return { ok: true, channel };
  }

  const phoneCheck = validatePhoneForMessaging(to, countryCode);
  if (!phoneCheck.valid) {
    return {
      ok: false,
      channel,
      error: phoneCheck.error || 'Invalid phone number',
    };
  }

  if (channel === 'whatsapp') {
    const { primaryUrl, parts, truncated } = buildWhatsAppUrls(phoneCheck.waDigits, text);
    triggerAnchorHref(primaryUrl, true);
    return { ok: true, channel, url: primaryUrl, urlParts: parts, truncated };
  }

  if (channel === 'sms') {
    const smsUrl = `sms:${phoneCheck.smsTarget}?body=${encodeURIComponent(text)}`;
    triggerAnchorHref(smsUrl, false);
    return { ok: true, channel, url: smsUrl };
  }

  return { ok: false, channel, error: 'Unsupported channel' };
}

// ---------------------------------------------------------------------------
// TEMPLATE RESOLUTION & RENDERING
// ---------------------------------------------------------------------------
export function resolveTemplate(params: {
  templates: MessageTemplateRecord[];
  clientId?: string | null;
  messageType: MessageType;
  language: MessageLanguage;
}): { id: string; body: string; name: string } {
  const { templates, clientId, messageType, language } = params;
  // 1. Client-specific template in target language
  const exactClient = templates.find(
    (t) =>
      !t.isDeleted &&
      t.clientId === clientId &&
      t.messageType === messageType &&
      t.language === language
  );
  if (exactClient) return exactClient;

  // 2. Global ('ALL') template in target language
  const globalLang = templates.find(
    (t) =>
      !t.isDeleted &&
      t.clientId === 'ALL' &&
      t.messageType === messageType &&
      t.language === language
  );
  if (globalLang) return globalLang;

  // 3. Built-in default in target language
  const builtIn = DEFAULT_TEMPLATES.find(
    (t) => t.messageType === messageType && t.language === language
  );
  if (builtIn) return builtIn;

  // 4. Roman Hindi fallback if Devanagari template is unavailable
  if (language === 'hi_devanagari') {
    const romanHi = DEFAULT_TEMPLATES.find(
      (t) => t.messageType === messageType && t.language === 'hi'
    );
    if (romanHi) return romanHi;
  }

  // 5. English fallback
  const eng = DEFAULT_TEMPLATES.find(
    (t) => t.messageType === messageType && t.language === 'en'
  );
  return (
    eng ?? {
      id: `fallback_${messageType}`,
      name: messageType,
      body: 'Trip {trip_id} on {date}: Cab {cab_no}, Driver {driver_name}.',
    }
  );
}

export function getTimeBasedGreeting(
  timeRef?: Date | string | null,
  language: MessageLanguage = 'en'
): string {
  let hour = new Date().getHours();
  if (timeRef instanceof Date && !Number.isNaN(timeRef.getTime())) {
    hour = timeRef.getHours();
  } else if (typeof timeRef === 'string') {
    const m = timeRef.trim().match(/^(\d{1,2}):(\d{2})/);
    if (m) {
      const parsed = Number(m[1]);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 23) hour = parsed;
    }
  }

  let slot: 'morning' | 'afternoon' | 'evening' = 'evening';
  if (hour >= 4 && hour < 12) slot = 'morning';
  else if (hour >= 12 && hour < 17) slot = 'afternoon';

  if (language === 'hi_devanagari') {
    if (slot === 'morning') return 'सुप्रभात';
    if (slot === 'afternoon') return 'शुभ दोपहर';
    return 'शुभ संध्या';
  }
  if (language === 'hi') {
    if (slot === 'morning') return 'Shubh Prabhat';
    if (slot === 'afternoon') return 'Shubh Dopahar';
    return 'Shubh Sandhya';
  }
  if (slot === 'morning') return 'Good Morning';
  if (slot === 'afternoon') return 'Good Afternoon';
  return 'Good Evening';
}

export function ensureEmployeeGreetingBody(templateBody: string): string {
  const trimmed = templateBody.trim();
  if (!trimmed) return templateBody;
  if (
    trimmed.includes('{greeting}') ||
    /^(good morning|good afternoon|good evening|shubh prabhat|shubh dopahar|shubh sandhya|सुप्रभात|शुभ दोपहर|शुभ संध्या)/i.test(
      trimmed
    )
  ) {
    return templateBody;
  }
  if (/^(hi|hello|namaste|नमस्ते)\s+/i.test(trimmed)) {
    return trimmed.replace(/^(hi|hello|namaste|नमस्ते)\s+/i, '{greeting} ');
  }
  if (trimmed.includes('{employee_name}')) {
    return `{greeting} {employee_name}, ${trimmed}`;
  }
  return `{greeting}, ${trimmed}`;
}

export function renderTemplateString(templateBody: string, vars: Record<string, string>): string {
  let out = templateBody;
  for (const [k, v] of Object.entries(vars)) {
    const token = k.startsWith('{') ? k : `{${k}}`;
    out = out.split(token).join(v ?? '');
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

export function getOriginUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return '';
}

function buildDriverStopsSummary(
  trip: TripRecord,
  includeEmployeePhones: boolean
): {
  firstPickupTime: string;
  firstPickupPoint: string;
  stopsList: string;
} {
  const ordered = [...(trip.stops ?? [])].sort((a, b) => a.sequence - b.sequence);
  if (ordered.length === 0) {
    return {
      firstPickupTime: trip.shiftTime || '—',
      firstPickupPoint: 'Site Campus',
      stopsList: 'No stops',
    };
  }
  const first = ordered[0];
  const firstLandmark = (first.address || first.zoneName || 'Pickup Point').split(',')[0].trim();
  const stopsList = ordered
    .map((s) => {
      const firstName = (s.employeeName || 'Emp').trim().split(/\s+/)[0] || 'Emp';
      const landmark = (s.address || s.zoneName || 'Stop').split(',')[0].trim().slice(0, 28);
      const phonePart = includeEmployeePhones && s.phone ? ` ${s.phone}` : '';
      return `${s.sequence}. ${firstName} (${landmark}, ${s.plannedTime || '—'}${phonePart})`;
    })
    .join('; ');

  return {
    firstPickupTime: first.plannedTime || trip.shiftTime || '—',
    firstPickupPoint: firstLandmark,
    stopsList,
  };
}

function buildGuardSummary(trip: TripRecord, guard?: GuardRecord | null): string {
  const required = Boolean(trip.guard?.required || trip.escortNeeded);
  if (!required) return 'None';
  const gName = trip.guard?.guardName || guard?.name || 'To be assigned';
  const gPhone = trip.guard?.guardPhone || guard?.phone || '';
  const gPoint = trip.guard?.pickupPoint ? ` @ ${trip.guard.pickupPoint}` : '';
  return gPhone ? `${gName} (${gPhone})${gPoint}` : `${gName}${gPoint}`;
}

export function buildDriverMessageVars(params: {
  trip: TripRecord;
  siteName: string;
  shiftLabel: string;
  includeEmployeePhones: boolean;
  guard?: GuardRecord | null;
}): Record<string, string> {
  const { trip, siteName, shiftLabel, includeEmployeePhones, guard } = params;
  const { firstPickupTime, firstPickupPoint, stopsList } = buildDriverStopsSummary(
    trip,
    includeEmployeePhones
  );
  const cabNo = trip.taxiDetails?.isExternalTaxi
    ? trip.taxiDetails.cabRegNo || trip.vehicleRegNo || 'External Taxi'
    : trip.vehicleRegNo || 'Unassigned';
  const driverName = trip.taxiDetails?.isExternalTaxi
    ? trip.taxiDetails.driverName || trip.driverName || 'Driver'
    : trip.driverName || 'Driver';

  const origin = getOriginUrl();
  const driverLink = origin ? `${origin}/driver` : '/driver';

  return {
    trip_id: trip.routeCode || trip.id,
    date: trip.date,
    shift:
      shiftLabel ||
      (trip.shiftTime
        ? `${trip.direction === 'PICKUP' ? 'Login' : 'Logout'} ${trip.shiftTime}`
        : trip.shiftId === 'MULTI'
        ? trip.direction === 'PICKUP'
          ? 'Login'
          : 'Logout'
        : trip.shiftId),
    direction: trip.direction,
    cab_no: cabNo,
    vehicle_type: trip.vehicleTypeName || 'Cab',
    driver_name: driverName,
    first_pickup_time: firstPickupTime,
    first_pickup_point: firstPickupPoint,
    employee_count: String(trip.stops?.length ?? 0),
    stops_list: stopsList,
    guard_details: buildGuardSummary(trip, guard),
    site_name: siteName || 'Office Campus',
    driver_app_link: driverLink,
  };
}

export function buildEmployeeMessageVars(params: {
  trip: TripRecord;
  stop: TripRecord['stops'][number];
  siteName: string;
  shiftLabel: string;
  trackingUrl: string;
  includeDriverPhone: boolean;
  etaMin?: number | null;
  delayMin?: number | null;
  guard?: GuardRecord | null;
  language?: MessageLanguage;
  greetingTimeRef?: Date | string | null;
}): Record<string, string> {
  const {
    trip,
    stop,
    siteName,
    shiftLabel,
    trackingUrl,
    includeDriverPhone,
    etaMin,
    delayMin,
    guard,
    language = 'en',
    greetingTimeRef,
  } = params;

  const isTaxi = Boolean(trip.taxiDetails?.isExternalTaxi);
  const cabNo = isTaxi
    ? trip.taxiDetails?.cabRegNo || trip.vehicleRegNo || 'Assigned Cab'
    : trip.vehicleRegNo || 'Assigned Cab';
  const vehicleType = isTaxi
    ? trip.taxiDetails?.vehicleTypeName || trip.vehicleTypeName || 'Taxi'
    : trip.vehicleTypeName || 'Cab';
  const driverName = isTaxi
    ? trip.taxiDetails?.driverName || trip.driverName || 'Assigned Driver'
    : trip.driverName || 'Assigned Driver';
  const rawDriverPhone = isTaxi
    ? trip.taxiDetails?.driverPhone || trip.driverPhone || ''
    : trip.driverPhone || '';

  const driverPhone = includeDriverPhone && rawDriverPhone ? rawDriverPhone : '';
  const driverPhoneParen = driverPhone ? ` (${driverPhone})` : '';

  const required = Boolean(trip.guard?.required || trip.escortNeeded);
  const guardName = trip.guard?.guardName || guard?.name || '';
  const guardPhone = trip.guard?.guardPhone || guard?.phone || '';
  const guardLine = required
    ? guardName
      ? ` Security guard: ${guardName}${guardPhone ? ` (${guardPhone})` : ''}.`
      : ' Security guard will be on board.'
    : '';

  const pickupPoint = (stop.address || stop.zoneName || 'your pickup stop').split(',')[0].trim();
  const effectiveEta = etaMin ?? 8;
  const effectiveDelay = delayMin ?? 15;
  const newEtaDate = new Date(Date.now() + effectiveEta * 60_000);
  const newEta = `${String(newEtaDate.getHours()).padStart(2, '0')}:${String(
    newEtaDate.getMinutes()
  ).padStart(2, '0')}`;

  return {
    trip_id: trip.routeCode || trip.id,
    date: trip.date,
    shift:
      shiftLabel ||
      (trip.shiftTime
        ? `${trip.direction === 'PICKUP' ? 'Login' : 'Logout'} ${trip.shiftTime}`
        : trip.shiftId === 'MULTI'
        ? trip.direction === 'PICKUP'
          ? 'Login'
          : 'Logout'
        : trip.shiftId),
    direction: trip.direction,
    cab_no: cabNo,
    vehicle_type: vehicleType,
    driver_name: driverName,
    driver_phone: driverPhone || 'via Desk',
    driver_phone_paren: driverPhoneParen,
    greeting: getTimeBasedGreeting(greetingTimeRef ?? new Date(), language),
    employee_name: stop.employeeName || 'Employee',
    pickup_time: stop.plannedTime || trip.shiftTime || '—',
    pickup_point: pickupPoint,
    site_name: siteName || 'Office Campus',
    guard_details: buildGuardSummary(trip, guard),
    guard_line: guardLine,
    eta_minutes: String(effectiveEta),
    delay_minutes: String(effectiveDelay),
    new_eta: newEta,
    tracking_link: trackingUrl,
  };
}

// ---------------------------------------------------------------------------
// SAMPLE DATA FOR TESTING MODE (PRE-PUBLISHED / PREVIEW)
// ---------------------------------------------------------------------------
export function buildSamplePreviewBundle(templates: MessageTemplateRecord[], clientId = 'ALL') {
  const origin = getOriginUrl() || 'https://fleetops.app';
  const sampleTrip: TripRecord = {
    id: 'TRP_DEMO_101',
    rosterId: 'RST_DEMO_101',
    routeId: 'RT-DEL-07',
    routeCode: 'RT-DEL-07',
    clientId: clientId || 'ALL',
    siteId: 'SITE_DEMO',
    shiftId: 'SHIFT_2200',
    date: new Date().toISOString().slice(0, 10),
    direction: 'PICKUP',
    shiftTime: '22:00',
    nightShift: true,
    vehicleTypeId: 'VT_INNOVA',
    vehicleTypeName: 'Innova (6+1)',
    vendorId: 'VND_DEMO',
    subVendorId: null,
    vehicleId: 'VEH_DEMO',
    vehicleRegNo: 'DL01AB4321',
    driverId: 'DRV_DEMO',
    driverName: 'Ramesh Kumar',
    driverPhone: '+91 98110 11223',
    escortNeeded: true,
    guard: {
      required: true,
      assignmentMode: 'NAMED_GUARD',
      suppliedBy: 'Vendor',
      guardId: 'GRD_DEMO',
      guardName: 'Suresh Nair',
      guardPhone: '+91 98110 77889',
      pickupPoint: 'Dwarka Sector 10 Metro Gate',
      pickupTime: '20:45',
      status: 'Assigned',
      boarded: false,
      chargeable: true,
    },
    stops: [
      {
        sequence: 1,
        employeeDocId: 'EMP_1',
        employeeId: 'E101',
        employeeName: 'Ananya Verma',
        gender: 'Female',
        phone: '+91 98110 22334',
        address: 'Dwarka Sector 10, New Delhi 110075 (SAMPLE ONLY)',
        zoneId: 'Z1',
        zoneName: 'Dwarka',
        lat: 28.5823,
        lng: 77.05,
        plannedTime: '20:50',
        distanceFromPrevKm: 2.1,
        travelMinFromPrev: 6,
        detourKm: 0,
        detourMin: 0,
        directKmToSite: 12,
        directMinToSite: 28,
        escortRequired: true,
        specialNeeds: false,
      },
      {
        sequence: 2,
        employeeDocId: 'EMP_2',
        employeeId: 'E102',
        employeeName: 'Vikram Menon',
        gender: 'Male',
        phone: '+91 98110 33445',
        address: 'Janakpuri West Metro Gate, New Delhi 110058 (SAMPLE ONLY)',
        zoneId: 'Z2',
        zoneName: 'Janakpuri',
        lat: 28.6292,
        lng: 77.0777,
        plannedTime: '21:10',
        distanceFromPrevKm: 4.5,
        travelMinFromPrev: 14,
        detourKm: 1.2,
        detourMin: 4,
        directKmToSite: 8,
        directMinToSite: 18,
        escortRequired: false,
        specialNeeds: false,
      },
    ],
    employeeIds: ['EMP_1', 'EMP_2'],
    status: 'Vehicle & Driver Assigned',
    isActive: true,
    isDeleted: false,
    createdBy: 'demo',
    updatedBy: 'demo',
    createdAt: null,
    updatedAt: null,
  };

  const trackingUrl = `${origin}/track/trk_demo_preview`;
  const driverVars = buildDriverMessageVars({
    trip: sampleTrip,
    siteName: 'Delhi Cyber Campus Gate 2',
    shiftLabel: 'Night Shift (22:00)',
    includeEmployeePhones: false,
  });
  const empVars = buildEmployeeMessageVars({
    trip: sampleTrip,
    stop: sampleTrip.stops[0],
    siteName: 'Delhi Cyber Campus Gate 2',
    shiftLabel: 'Night Shift (22:00)',
    trackingUrl,
    includeDriverPhone: true,
    etaMin: 7,
    delayMin: 15,
  });

  return DEFAULT_TEMPLATES.map((def) => {
    const resolved = resolveTemplate({
      templates,
      clientId,
      messageType: def.messageType,
      language: def.language,
    });
    const isDriver = MESSAGE_TYPE_META[def.messageType].recipientType === 'DRIVER';
    const langEmpVars = isDriver
      ? driverVars
      : {
          ...empVars,
          greeting: getTimeBasedGreeting(new Date(), def.language),
        };
    const body = isDriver ? resolved.body : ensureEmployeeGreetingBody(resolved.body);
    return {
      key: `${def.messageType}_${def.language}`,
      messageType: def.messageType,
      language: def.language,
      name: resolved.name,
      text: renderTemplateString(body, langEmpVars),
    };
  });
}

// ---------------------------------------------------------------------------
// FIRESTORE CRUD: MESSAGE TEMPLATES
// ---------------------------------------------------------------------------
export async function listMessageTemplates(
  currentUser: UserRecord
): Promise<MessageTemplateRecord[]> {
  try {
    let q;
    if (currentUser.orgType === 'client') {
      q = query(
        collection(db, 'messageTemplates'),
        where('clientId', 'in', ['ALL', currentUser.orgId]),
        limit(200)
      );
    } else {
      q = query(collection(db, 'messageTemplates'), where('isDeleted', '==', false), limit(300));
    }
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as MessageTemplateRecord)
      .filter((t) => !t.isDeleted);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'messageTemplates');
  }
}

export async function saveMessageTemplate(params: {
  actorUid: string;
  clientId: string;
  messageType: MessageType;
  language: MessageLanguage;
  name: string;
  body: string;
  existingId?: string;
}): Promise<MessageTemplateRecord> {
  const { actorUid, clientId, messageType, language, name, body, existingId } = params;
  const cleanClient = (clientId || 'ALL').trim() || 'ALL';
  const docId =
    existingId ||
    `tpl_${cleanClient.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32)}_${messageType}_${language}`.slice(
      0,
      120
    );

  try {
    const payload = {
      id: docId,
      clientId: cleanClient,
      messageType,
      language,
      name: name.trim().slice(0, 120) || MESSAGE_TYPE_META[messageType].label,
      body: body.trim().slice(0, 1600),
      isDefault: cleanClient === 'ALL',
      ...buildCreateAuditFields(actorUid),
    };
    const existingSnap = await getDoc(doc(db, 'messageTemplates', docId));
    if (existingSnap.exists()) {
      await updateDoc(doc(db, 'messageTemplates', docId), {
        name: payload.name,
        body: payload.body,
        ...buildUpdateAuditFields(actorUid),
      });
    } else {
      await setDoc(doc(db, 'messageTemplates', docId), payload);
    }

    await writeAuditLog({
      userId: actorUid,
      action: 'MESSAGE_TEMPLATE_SAVED',
      entity: 'messageTemplates',
      entityId: docId,
      after: { clientId: cleanClient, messageType, language },
    });

    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `messageTemplates/${docId}`);
  }
}

export async function seedDefaultMessageTemplatesForClient(
  actorUid: string,
  clientId: string,
  existingTemplates?: MessageTemplateRecord[]
): Promise<number> {
  const cleanClient = (clientId || 'ALL').trim() || 'ALL';
  const existingKeys = new Set(
    (existingTemplates ?? [])
      .filter((t) => !t.isDeleted && t.clientId === cleanClient)
      .map((t) => `${t.messageType}__${t.language}`)
  );

  const missing = DEFAULT_TEMPLATES.filter(
    (def) => !existingKeys.has(`${def.messageType}__${def.language}`)
  );
  if (missing.length === 0) return 0;

  const clientSlug = cleanClient.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  const toCreate: Array<{ docId: string; payload: Record<string, unknown> }> = [];

  for (const def of missing) {
    const docId = `tpl_${clientSlug}_${def.messageType}_${def.language}`.slice(0, 120);
    if (!existingTemplates) {
      const snap = await getDoc(doc(db, 'messageTemplates', docId));
      if (snap.exists()) continue;
    }
    toCreate.push({
      docId,
      payload: {
        id: docId,
        clientId: cleanClient,
        messageType: def.messageType,
        language: def.language,
        name: def.name.slice(0, 120),
        body: def.body.slice(0, 1600),
        isDefault: cleanClient === 'ALL',
        ...buildCreateAuditFields(actorUid),
      },
    });
  }

  if (toCreate.length === 0) return 0;

  const batch = writeBatch(db);
  for (const item of toCreate) {
    batch.set(doc(db, 'messageTemplates', item.docId), item.payload);
  }
  await batch.commit();
  return toCreate.length;
}

// ---------------------------------------------------------------------------
// FIRESTORE CRUD & SCOPING: MESSAGES LOG & QUEUE
// ---------------------------------------------------------------------------
export async function listScopedMessages(
  currentUser: UserRecord,
  dateFilter?: string
): Promise<MessageRecord[]> {
  try {
    const col = collection(db, 'messages');
    const constraints = [];
    if (currentUser.orgType === 'client') {
      constraints.push(where('clientId', '==', currentUser.orgId));
      constraints.push(where('isDeleted', '==', false));
    } else if (currentUser.orgType === 'vendor') {
      constraints.push(where('vendorId', '==', currentUser.orgId));
      constraints.push(where('recipientType', '==', 'DRIVER'));
      constraints.push(where('isDeleted', '==', false));
    } else if (currentUser.orgType === 'subvendor') {
      constraints.push(where('subVendorId', '==', currentUser.orgId));
      constraints.push(where('recipientType', '==', 'DRIVER'));
      constraints.push(where('isDeleted', '==', false));
    } else {
      constraints.push(where('isDeleted', '==', false));
    }
    if (dateFilter) {
      constraints.push(where('date', '==', dateFilter));
    }
    const snap = await getDocs(query(col, ...constraints, limit(500)));
    return snap.docs
      .map((d) => d.data() as MessageRecord)
      .filter((m) => !m.isDeleted)
      .sort((a, b) => {
        const at = a.sentAt || a.openedAt || a.date || '';
        const bt = b.sentAt || b.openedAt || b.date || '';
        return bt.localeCompare(at);
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'messages');
  }
}

export function subscribeDriverMessages(
  driverId: string,
  onData: (rows: MessageRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  if (!driverId) {
    onData([]);
    return () => undefined;
  }
  const q = query(
    collection(db, 'messages'),
    where('recipientType', '==', 'DRIVER'),
    where('recipientId', '==', driverId),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs
        .map((d) => d.data() as MessageRecord)
        .filter((m) => !m.isDeleted)
        .sort((a, b) => {
          const at = String(a.sentAt || a.date || '');
          const bt = String(b.sentAt || b.date || '');
          return bt.localeCompare(at);
        });
      onData(rows);
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export async function markDriverMessageRead(
  actorUid: string,
  messageId: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'messages', messageId), {
      readByRecipient: true,
      readAt: new Date().toISOString(),
      ...buildUpdateAuditFields(actorUid),
    });
  } catch {
    // Non-blocking in driver view
  }
}

export async function updateMessageRecordStatus(params: {
  currentUser: UserRecord;
  messageId: string;
  status: MessageStatus;
  channel?: MessageChannel;
  skipReason?: string | null;
  finalText?: string;
  phone?: string;
}): Promise<void> {
  const { currentUser, messageId, status, channel, skipReason, finalText, phone } = params;
  const actorUid = currentUser.uid ?? currentUser.email;
  const nowIso = new Date().toISOString();

  const patch: Record<string, unknown> = {
    status,
    ...buildUpdateAuditFields(actorUid),
  };
  if (channel) patch.channel = channel;
  if (skipReason !== undefined) patch.skipReason = skipReason;
  if (finalText !== undefined) patch.finalText = finalText.slice(0, 1800);
  if (phone !== undefined) {
    const check = validatePhoneForMessaging(phone);
    patch.phone = check.display !== 'Missing' ? check.display : phone.trim();
    patch.phoneValid = check.valid;
    patch.phoneError = check.error;
  }
  if (status === 'Opened') {
    patch.openedAt = nowIso;
  }
  if (status === 'Sent') {
    patch.sentAt = nowIso;
    patch.sentBy = actorUid;
    patch.sentByName = currentUser.name || currentUser.email;
  }

  try {
    await updateDoc(doc(db, 'messages', messageId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `messages/${messageId}`);
  }
}

export async function saveDirectMessageLog(params: {
  currentUser: UserRecord;
  trip?: TripRecord | null;
  recipientType: RecipientType;
  recipientId: string;
  recipientName: string;
  phone: string;
  email?: string | null;
  messageType: MessageType;
  trigger: MessageTrigger;
  channel: MessageChannel;
  templateId: string;
  finalText: string;
  status: MessageStatus;
  language?: MessageLanguage;
  trackingUrl?: string | null;
}): Promise<MessageRecord> {
  const {
    currentUser,
    trip,
    recipientType,
    recipientId,
    recipientName,
    phone,
    email,
    messageType,
    trigger,
    channel,
    templateId,
    finalText,
    status,
    language = 'en',
    trackingUrl = null,
  } = params;
  const actorUid = currentUser.uid ?? currentUser.email;
  const nowIso = new Date().toISOString();
  const id = makeDocId('msg', `${trip?.id || 'test'}_${recipientId}`);
  const check = validatePhoneForMessaging(phone);

  const payload = {
    id,
    tripId: trip?.id || 'TEST_TRIP',
    rosterId: trip?.rosterId ?? null,
    clientId: trip?.clientId || (currentUser.orgType === 'client' ? currentUser.orgId : 'ALL'),
    siteId: trip?.siteId ?? null,
    shiftId: trip?.shiftId ?? null,
    vendorId: trip?.vendorId ?? (currentUser.orgType === 'vendor' ? currentUser.orgId : null),
    subVendorId:
      trip?.subVendorId ?? (currentUser.orgType === 'subvendor' ? currentUser.orgId : null),
    date: trip?.date || nowIso.slice(0, 10),
    routeCode: trip?.routeCode ?? null,
    messageType,
    trigger,
    recipientType,
    recipientId,
    recipientName: recipientName.slice(0, 120),
    phone: check.valid ? check.display : (phone || '').trim().slice(0, 24),
    phoneValid: check.valid,
    phoneError: check.error,
    email: email ?? null,
    language,
    channel,
    templateId,
    finalText: finalText.slice(0, 1800),
    trackingUrl,
    status,
    skipReason: null,
    sentBy: status === 'Sent' ? actorUid : null,
    sentByName: status === 'Sent' ? currentUser.name || currentUser.email : null,
    sentAt: status === 'Sent' ? nowIso : null,
    openedAt: status === 'Opened' ? nowIso : null,
    readByRecipient: false,
    readAt: null,
    etaMin: null,
    delayMin: null,
    plannedTime: null,
    ...buildCreateAuditFields(actorUid),
  };

  try {
    await setDoc(doc(db, 'messages', id), payload);
    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `messages/${id}`);
  }
}

// ---------------------------------------------------------------------------
// TRIP / ROSTER BATCH MESSAGE PREPARATION
// ---------------------------------------------------------------------------
export async function prepareMessagesForTrips(params: {
  currentUser: UserRecord;
  trips: TripRecord[];
  includeDriver?: boolean;
  includeEmployees?: boolean;
  driverMessageType?: 'DRIVER_ROSTER' | 'DRIVER_UPDATE' | 'DRIVER_CANCELLED';
  employeeMessageType?:
    | 'EMP_BOOKING'
    | 'EMP_CAB_CHANGE'
    | 'EMP_ARRIVING'
    | 'EMP_DELAY'
    | 'EMP_CANCELLED';
  trigger: MessageTrigger;
  templates?: MessageTemplateRecord[];
  sitesById?: Map<string, SiteRecord>;
  shiftsById?: Map<string, ShiftRecord>;
  employeesById?: Map<string, EmployeeRecord>;
  guardsById?: Map<string, GuardRecord>;
  configByClientId?: Map<string, RosterConfigRecord>;
  onlyEmployeeDocIds?: Set<string>;
  etaMinutesOverride?: number | null;
  delayMinutesOverride?: number | null;
  persistToFirestore?: boolean;
}): Promise<{
  messages: MessageRecord[];
  driverCount: number;
  employeeCount: number;
  skippedOptOutCount: number;
  invalidPhoneCount: number;
  persistedCount: number;
  persistError: string | null;
}> {
  const {
    currentUser,
    trips,
    includeDriver = true,
    driverMessageType = 'DRIVER_ROSTER',
    employeeMessageType = 'EMP_BOOKING',
    trigger,
    sitesById,
    shiftsById,
    employeesById,
    guardsById,
    configByClientId,
    onlyEmployeeDocIds,
    etaMinutesOverride,
    delayMinutesOverride,
    persistToFirestore = true,
  } = params;

  const isVendorScoped = currentUser.orgType === 'vendor' || currentUser.orgType === 'subvendor';
  // Vendor & sub-vendor roles can NEVER prepare/message employees
  const includeEmployees = isVendorScoped ? false : (params.includeEmployees ?? true);
  const actorUid = currentUser.uid ?? currentUser.email;

  const templates =
    params.templates ?? (await listMessageTemplates(currentUser).catch(() => []));

  const clientCfgCache = new Map<string, RosterConfigRecord>();
  const getCfg = async (cid: string): Promise<RosterConfigRecord> => {
    if (configByClientId?.has(cid)) return configByClientId.get(cid)!;
    if (clientCfgCache.has(cid)) return clientCfgCache.get(cid)!;
    try {
      const snap = await getDoc(doc(db, 'rosterConfigs', cid));
      const base = {
        ...buildDefaultRosterConfig(cid),
        isActive: true,
        isDeleted: false,
        createdBy: actorUid,
        updatedBy: actorUid,
        createdAt: null,
        updatedAt: null,
      };
      const loaded = snap.exists()
        ? ({ ...base, ...(snap.data() as Partial<RosterConfigRecord>) } as RosterConfigRecord)
        : base;
      clientCfgCache.set(cid, loaded);
      return loaded;
    } catch {
      const fallback = {
        ...buildDefaultRosterConfig(cid),
        isActive: true,
        isDeleted: false,
        createdBy: actorUid,
        updatedBy: actorUid,
        createdAt: null,
        updatedAt: null,
      };
      clientCfgCache.set(cid, fallback);
      return fallback;
    }
  };

  const prepared: MessageRecord[] = [];
  let driverCount = 0;
  let employeeCount = 0;
  let skippedOptOutCount = 0;
  let invalidPhoneCount = 0;

  for (const trip of trips) {
    if (trip.isDeleted) continue;
    const cfg = await getCfg(trip.clientId);
    const countryCode = cfg.messagingCountryCode || '+91';
    const siteName = sitesById?.get(trip.siteId)?.name || 'Office Campus';
    const shiftRec = shiftsById?.get(trip.shiftId);
    const dirLabel = trip.direction === 'PICKUP' ? 'Login' : 'Logout';
    const shiftLabel =
      shiftRec && shiftRec.id !== 'MULTI'
        ? `${shiftRec.name} (${trip.shiftTime || (trip.direction === 'PICKUP' ? shiftRec.loginTime : shiftRec.logoutTime)})`
        : trip.shiftTime
        ? `${dirLabel} ${trip.shiftTime}`
        : dirLabel;
    const guardRec = trip.guard?.guardId ? guardsById?.get(trip.guard.guardId) : undefined;

    // Generate / fetch tokenised zero-PII tracking URL if trip has cab/taxi and we are preparing employee messages
    let trackingUrl = '';
    if (includeEmployees && (trip.vehicleRegNo || trip.taxiDetails?.cabRegNo)) {
      try {
        const share = await createOrGetTripShareLink({
          currentUser,
          trip,
          siteName,
        });
        const origin = getOriginUrl();
        trackingUrl = origin ? `${origin}/track/${share.token}` : `/track/${share.token}`;
      } catch {
        trackingUrl = trip.activeShareToken
          ? `${getOriginUrl()}/track/${trip.activeShareToken}`
          : '';
      }
    }

    // 1. Driver Message
    if (includeDriver) {
      const isTaxi = Boolean(trip.taxiDetails?.isExternalTaxi);
      const driverId = isTaxi
        ? `taxi_${trip.id}`
        : trip.driverId || `unassigned_${trip.id}`;
      const driverName = isTaxi
        ? trip.taxiDetails?.driverName || trip.driverName || 'Taxi Driver'
        : trip.driverName || 'Unassigned Driver';
      const driverPhone = isTaxi
        ? trip.taxiDetails?.driverPhone || trip.driverPhone || ''
        : trip.driverPhone || '';

      if (isTaxi || trip.driverId || trip.driverName) {
        const phoneCheck = validatePhoneForMessaging(driverPhone, countryCode);
        if (!phoneCheck.valid) invalidPhoneCount++;
        const tpl = resolveTemplate({
          templates,
          clientId: trip.clientId,
          messageType: driverMessageType,
          language: 'en',
        });
        const vars = buildDriverMessageVars({
          trip,
          siteName,
          shiftLabel,
          includeEmployeePhones: Boolean(cfg.includeEmpPhoneInDriverMsg),
          guard: guardRec,
        });
        const finalText = renderTemplateString(tpl.body, vars).slice(0, 1800);
        const safeTripId = trip.id.replace(/[^a-zA-Z0-9_-]/g, '_');
        const safeDriverKey = driverId.replace(/[^a-zA-Z0-9_-]/g, '_');
        const id = `msg_${safeTripId}_${driverMessageType}_${safeDriverKey}`.slice(0, 124);

        prepared.push({
          id,
          tripId: trip.id,
          rosterId: trip.rosterId ?? null,
          clientId: trip.clientId,
          siteId: trip.siteId,
          shiftId: trip.shiftId,
          vendorId: trip.vendorId ?? null,
          subVendorId: trip.subVendorId ?? null,
          date: trip.date,
          routeCode: trip.routeCode ?? trip.routeId,
          messageType: driverMessageType,
          trigger,
          recipientType: 'DRIVER',
          recipientId: driverId,
          recipientName: driverName.slice(0, 120),
          phone: (phoneCheck.valid ? phoneCheck.display : driverPhone).slice(0, 24),
          phoneValid: phoneCheck.valid,
          phoneError: phoneCheck.error,
          email: null,
          language: 'en',
          channel: 'whatsapp',
          templateId: tpl.id,
          finalText,
          trackingUrl: null,
          status: 'Prepared',
          skipReason: null,
          sentBy: null,
          sentByName: null,
          sentAt: null,
          openedAt: null,
          readByRecipient: false,
          readAt: null,
          etaMin: null,
          delayMin: null,
          plannedTime: trip.stops?.[0]?.plannedTime ?? trip.shiftTime ?? null,
          ...buildCreateAuditFields(actorUid),
          createdAt: null,
          updatedAt: null,
        });
        driverCount++;
      }
    }

    // 2. Employee Messages
    if (includeEmployees) {
      for (const stop of trip.stops ?? []) {
        if (onlyEmployeeDocIds && !onlyEmployeeDocIds.has(stop.employeeDocId)) {
          continue;
        }
        const empMaster =
          employeesById?.get(stop.employeeDocId) ?? employeesById?.get(stop.employeeId);
        const optedOut = Boolean(empMaster?.doNotMessage);
        const hindiLang: MessageLanguage =
          cfg.hindiScript === 'devanagari' ? 'hi_devanagari' : 'hi';
        const lang: MessageLanguage = empMaster?.preferredLanguage === 'hi' ? hindiLang : 'en';
        const rawPhone = (stop.phone || empMaster?.phone || '').trim();
        const phoneMissing = rawPhone.length === 0;
        const phoneCheck = validatePhoneForMessaging(rawPhone, countryCode);
        if (!optedOut && !phoneCheck.valid) invalidPhoneCount++;
        if (optedOut) skippedOptOutCount++;

        const tpl = resolveTemplate({
          templates,
          clientId: trip.clientId,
          messageType: employeeMessageType,
          language: lang,
        });
        const vars = buildEmployeeMessageVars({
          trip,
          stop,
          siteName,
          shiftLabel,
          trackingUrl: trackingUrl || 'Shared shortly',
          includeDriverPhone: cfg.includeDriverPhoneInEmpMsg !== false,
          etaMin: etaMinutesOverride,
          delayMin: delayMinutesOverride ?? stop.delayMin,
          guard: guardRec,
          language: lang,
        });
        const finalText = renderTemplateString(
          ensureEmployeeGreetingBody(tpl.body),
          vars
        ).slice(0, 1800);
        const safeTripId = trip.id.replace(/[^a-zA-Z0-9_-]/g, '_');
        const safeEmpKey = stop.employeeDocId.replace(/[^a-zA-Z0-9_-]/g, '_');
        const id = `msg_${safeTripId}_${employeeMessageType}_${safeEmpKey}`.slice(0, 124);

        prepared.push({
          id,
          tripId: trip.id,
          rosterId: trip.rosterId ?? null,
          clientId: trip.clientId,
          siteId: trip.siteId,
          shiftId: trip.shiftId,
          vendorId: trip.vendorId ?? null,
          subVendorId: trip.subVendorId ?? null,
          date: trip.date,
          routeCode: trip.routeCode ?? trip.routeId,
          messageType: employeeMessageType,
          trigger,
          recipientType: 'EMPLOYEE',
          recipientId: stop.employeeDocId,
          recipientName: stop.employeeName.slice(0, 120),
          phone: (phoneCheck.valid ? phoneCheck.display : rawPhone).slice(0, 24),
          phoneValid: phoneCheck.valid,
          phoneError: phoneCheck.error,
          email: empMaster?.email ?? null,
          language: lang,
          channel: 'whatsapp',
          templateId: tpl.id,
          finalText,
          trackingUrl: trackingUrl || null,
          status: optedOut || phoneMissing ? 'Skipped' : 'Prepared',
          skipReason: optedOut
            ? 'Employee Do-Not-Message opt-out'
            : phoneMissing
            ? 'No phone'
            : null,
          sentBy: null,
          sentByName: null,
          sentAt: null,
          openedAt: null,
          readByRecipient: false,
          readAt: null,
          etaMin: etaMinutesOverride ?? null,
          delayMin: delayMinutesOverride ?? stop.delayMin ?? null,
          plannedTime: stop.plannedTime ?? null,
          ...buildCreateAuditFields(actorUid),
          createdAt: null,
          updatedAt: null,
        });
        if (!optedOut) employeeCount++;
      }
    }
  }

  let persistedCount = 0;
  let persistError: string | null = null;
  if (persistToFirestore && prepared.length > 0) {
    try {
      const existingById = new Map<string, MessageRecord>();
      await Promise.all(
        prepared.map(async (m) => {
          try {
            const snap = await getDoc(doc(db, 'messages', m.id));
            if (snap.exists()) {
              existingById.set(m.id, snap.data() as MessageRecord);
            }
          } catch {
            // Ignore read miss
          }
        })
      );

      for (let idx = 0; idx < prepared.length; idx++) {
        const ex = existingById.get(prepared[idx].id);
        if (ex && (ex.status === 'Sent' || ex.status === 'Opened' || ex.status === 'Skipped')) {
          prepared[idx] = {
            ...ex,
            finalText: (ex.finalText || prepared[idx].finalText).slice(0, 1800),
          };
        }
      }

      for (let i = 0; i < prepared.length; i += 350) {
        const chunk = prepared.slice(i, i + 350);
        const batch = writeBatch(db);
        let ops = 0;
        for (const msg of chunk) {
          const ex = existingById.get(msg.id);
          const safeText = msg.finalText.slice(0, 1800);
          if (!ex) {
            const { createdAt: _c, updatedAt: _u, ...rest } = msg;
            batch.set(doc(db, 'messages', msg.id), {
              ...rest,
              finalText: safeText,
              recipientName: msg.recipientName.slice(0, 120),
              phone: msg.phone.slice(0, 24),
              ...buildCreateAuditFields(actorUid),
            });
            ops++;
          } else if (ex.status === 'Prepared' && ex.finalText !== safeText) {
            batch.update(doc(db, 'messages', msg.id), {
              finalText: safeText,
              phone: msg.phone.slice(0, 24),
              phoneValid: msg.phoneValid,
              phoneError: msg.phoneError,
              templateId: msg.templateId,
              trackingUrl: msg.trackingUrl,
              ...buildUpdateAuditFields(actorUid),
            });
            ops++;
          }
        }
        if (ops > 0) {
          await batch.commit();
          persistedCount += ops;
        }
      }
    } catch (err) {
      persistError = extractFriendlyErrorMessage(err);
      console.warn('Could not persist prepared messages to Firestore:', err);
    }
  }

  return {
    messages: prepared,
    driverCount,
    employeeCount,
    skippedOptOutCount,
    invalidPhoneCount,
    persistedCount,
    persistError,
  };
}

// ---------------------------------------------------------------------------
// DUE MESSAGES ENGINE (PICKUP REMINDERS + LIVE GPS ARRIVING & DELAY)
// ---------------------------------------------------------------------------
export function computeDueMessages(params: {
  trips: TripRecord[];
  liveLocationsByVehicleId: Map<string, LiveLocationRecord>;
  configsByClientId: Map<string, RosterConfigRecord>;
  sentMessages: MessageRecord[];
  shiftsById: Map<string, ShiftRecord>;
}): DueMessageCandidate[] {
  const { trips, liveLocationsByVehicleId, configsByClientId, sentMessages, shiftsById } = params;
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const sentSet = new Set(
    sentMessages
      .filter((m) => m.status === 'Sent' || m.status === 'Opened')
      .map((m) => `${m.tripId}_${m.messageType}`)
  );

  const due: DueMessageCandidate[] = [];

  for (const trip of trips) {
    if (trip.isDeleted || trip.status === 'Cancelled' || trip.status === 'Completed' || trip.status === 'No-show') {
      continue;
    }
    const cfg = configsByClientId.get(trip.clientId);
    const quiet = isInsideQuietHours(cfg, now);
    const reminderLeadMin = Number(cfg?.pickupReminderLeadMin) || 45;
    const arrivalAlertMin = Number(cfg?.arrivalAlertMin) || 10;
    const arrivalDistanceM = Number(cfg?.arrivalAlertDistanceM) || 1500;
    const delayBufferMin = Number(cfg?.delayBufferMin) || 10;

    // 1. Live GPS 'Cab arriving soon' & 'Delay' triggers
    const liveLoc = trip.vehicleId ? liveLocationsByVehicleId.get(trip.vehicleId) : undefined;
    if (trip.status === 'In Progress' && liveLoc) {
      const nextStop = trip.stops.find((s) => !s.boardingStatus || s.boardingStatus === 'Pending');
      if (nextStop) {
        let distM = Infinity;
        if (nextStop.lat != null && nextStop.lng != null) {
          distM = haversineKm(liveLoc.lat, liveLoc.lng, nextStop.lat, nextStop.lng) * 1000;
        }
        const eta = liveLoc.etaMin ?? null;
        if (
          ((eta !== null && eta <= arrivalAlertMin) || distM <= arrivalDistanceM) &&
          !sentSet.has(`${trip.id}_EMP_ARRIVING`)
        ) {
          due.push({
            id: `due_arr_${trip.id}`,
            kind: 'CAB_ARRIVING',
            title: `Cab ${trip.vehicleRegNo || 'Assigned'} arriving for ${nextStop.employeeName}`,
            subtitle: `${trip.routeCode || trip.routeId} · ${
              eta !== null ? `${eta} min away` : `${Math.round(distM)} m away`
            }`,
            tripId: trip.id,
            rosterId: trip.rosterId,
            clientId: trip.clientId,
            date: trip.date,
            shiftTime: trip.shiftTime,
            recipientCount: 1,
            messageType: 'EMP_ARRIVING',
            recipientType: 'EMPLOYEE',
            quietHoursSuppressed: quiet,
            etaMin: eta ?? Math.max(1, Math.round(distM / 350)),
            employeeDocIds: [nextStop.employeeDocId],
          });
        }

        const delayMin = liveLoc.delayMin ?? 0;
        if (delayMin >= delayBufferMin && !sentSet.has(`${trip.id}_EMP_DELAY`)) {
          const pendingIds = trip.stops
            .filter((s) => !s.boardingStatus || s.boardingStatus === 'Pending')
            .map((s) => s.employeeDocId);
          if (pendingIds.length > 0) {
            due.push({
              id: `due_dly_${trip.id}`,
              kind: 'DELAY_ALERT',
              title: `Delay alert: ${trip.vehicleRegNo || trip.routeCode} (+${delayMin} min)`,
              subtitle: `Notify ${pendingIds.length} remaining passenger(s) on ${trip.routeCode || trip.routeId}`,
              tripId: trip.id,
              rosterId: trip.rosterId,
              clientId: trip.clientId,
              date: trip.date,
              shiftTime: trip.shiftTime,
              recipientCount: pendingIds.length,
              messageType: 'EMP_DELAY',
              recipientType: 'EMPLOYEE',
              quietHoursSuppressed: quiet,
              delayMin,
              employeeDocIds: pendingIds,
            });
          }
        }
      }
    }

    // 2. Time-based pickup reminder window for today's trips
    if (trip.date === todayIso && !sentSet.has(`${trip.id}_EMP_BOOKING`)) {
      const firstTime =
        trip.stops?.[0]?.plannedTime ||
        trip.shiftTime ||
        shiftsById.get(trip.shiftId)?.loginTime ||
        '';
      if (/^\d{2}:\d{2}$/.test(firstTime)) {
        const [hh, mm] = firstTime.split(':').map(Number);
        const startMin = hh * 60 + mm;
        const diff = startMin - nowMinutes;
        if (diff >= -15 && diff <= reminderLeadMin && (trip.stops?.length ?? 0) > 0) {
          due.push({
            id: `due_rem_${trip.id}`,
            kind: 'PICKUP_REMINDER',
            title: `Pickup reminder: ${trip.routeCode || trip.routeId} (${firstTime})`,
            subtitle: `${trip.stops.length} employee(s) · Cab ${
              trip.vehicleRegNo || 'Unassigned'
            }`,
            tripId: trip.id,
            rosterId: trip.rosterId,
            clientId: trip.clientId,
            date: trip.date,
            shiftTime: firstTime,
            recipientCount: trip.stops.length,
            messageType: 'EMP_BOOKING',
            recipientType: 'EMPLOYEE',
            quietHoursSuppressed: quiet,
          });
        }
      }
    }
  }

  return due.sort((a, b) => Number(a.quietHoursSuppressed) - Number(b.quietHoursSuppressed));
}

// ---------------------------------------------------------------------------
// ROSTER COVERAGE REPORT & AUDIT TRAIL
// ---------------------------------------------------------------------------
export function buildRosterCoverageReports(
  messages: MessageRecord[],
  trips: TripRecord[]
): RosterMessagingCoverage[] {
  const byRoster = new Map<
    string,
    {
      rosterId: string;
      date: string;
      clientId: string;
      siteId: string;
      shiftId: string;
      tripIds: Set<string>;
      driverRecipientIds: Set<string>;
      empRecipientIds: Set<string>;
      driversSent: Set<string>;
      driversSkipped: Set<string>;
      empSent: Set<string>;
      empSkipped: Set<string>;
      sentBy: Map<string, { userId: string; userName: string; count: number }>;
    }
  >();

  for (const trip of trips) {
    if (trip.isDeleted || !trip.rosterId) continue;
    let bucket = byRoster.get(trip.rosterId);
    if (!bucket) {
      bucket = {
        rosterId: trip.rosterId,
        date: trip.date,
        clientId: trip.clientId,
        siteId: trip.siteId,
        shiftId: trip.shiftId,
        tripIds: new Set(),
        driverRecipientIds: new Set(),
        empRecipientIds: new Set(),
        driversSent: new Set(),
        driversSkipped: new Set(),
        empSent: new Set(),
        empSkipped: new Set(),
        sentBy: new Map(),
      };
      byRoster.set(trip.rosterId, bucket);
    }
    bucket.tripIds.add(trip.id);
    if (trip.driverId) bucket.driverRecipientIds.add(trip.driverId);
    for (const s of trip.stops ?? []) {
      bucket.empRecipientIds.add(s.employeeDocId);
    }
  }

  for (const m of messages) {
    if (!m.rosterId) continue;
    let bucket = byRoster.get(m.rosterId);
    if (!bucket) {
      bucket = {
        rosterId: m.rosterId,
        date: m.date,
        clientId: m.clientId,
        siteId: m.siteId || '',
        shiftId: m.shiftId || '',
        tripIds: new Set([m.tripId]),
        driverRecipientIds: new Set(),
        empRecipientIds: new Set(),
        driversSent: new Set(),
        driversSkipped: new Set(),
        empSent: new Set(),
        empSkipped: new Set(),
        sentBy: new Map(),
      };
      byRoster.set(m.rosterId, bucket);
    }
    if (m.recipientType === 'DRIVER') {
      bucket.driverRecipientIds.add(m.recipientId);
      if (m.status === 'Sent') bucket.driversSent.add(m.recipientId);
      if (m.status === 'Skipped') bucket.driversSkipped.add(m.recipientId);
    } else {
      bucket.empRecipientIds.add(m.recipientId);
      if (m.status === 'Sent') bucket.empSent.add(m.recipientId);
      if (m.status === 'Skipped') bucket.empSkipped.add(m.recipientId);
    }
    if (m.status === 'Sent' && m.sentBy) {
      const prev = bucket.sentBy.get(m.sentBy) ?? {
        userId: m.sentBy,
        userName: m.sentByName || m.sentBy,
        count: 0,
      };
      prev.count += 1;
      bucket.sentBy.set(m.sentBy, prev);
    }
  }

  return Array.from(byRoster.values())
    .map((b) => {
      const driversTotal = b.driverRecipientIds.size;
      const driversSent = b.driversSent.size;
      const driversSkipped = b.driversSkipped.size;
      const employeesTotal = b.empRecipientIds.size;
      const employeesSent = b.empSent.size;
      const employeesSkipped = b.empSkipped.size;
      return {
        rosterId: b.rosterId,
        date: b.date,
        clientId: b.clientId,
        siteId: b.siteId,
        shiftId: b.shiftId,
        driversTotal,
        driversSent,
        driversPending: Math.max(0, driversTotal - driversSent - driversSkipped),
        driversSkipped,
        employeesTotal,
        employeesSent,
        employeesPending: Math.max(0, employeesTotal - employeesSent - employeesSkipped),
        employeesSkipped,
        sentByBreakdown: Array.from(b.sentBy.values()).sort((x, y) => y.count - x.count),
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

export async function recordRosterMessagingAudit(params: {
  actorUid: string;
  coverage: RosterMessagingCoverage;
}): Promise<void> {
  const { actorUid, coverage } = params;
  await writeAuditLog({
    userId: actorUid,
    action: 'ROSTER_MESSAGING_SENT',
    entity: 'rosters',
    entityId: coverage.rosterId,
    after: {
      date: coverage.date,
      driversSent: coverage.driversSent,
      driversPending: coverage.driversPending,
      employeesSent: coverage.employeesSent,
      employeesPending: coverage.employeesPending,
      employeesSkipped: coverage.employeesSkipped,
    },
  });
}
