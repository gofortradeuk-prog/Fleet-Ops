import type { AuditFields } from './auth';

export type MessageChannel = 'whatsapp' | 'sms' | 'copy' | 'share' | 'email' | 'inApp';

export type RecipientType = 'DRIVER' | 'EMPLOYEE';

export type MessageLanguage = 'en' | 'hi' | 'hi_devanagari';

export type MessageType =
  | 'DRIVER_ROSTER'
  | 'DRIVER_UPDATE'
  | 'DRIVER_CANCELLED'
  | 'EMP_BOOKING'
  | 'EMP_CAB_CHANGE'
  | 'EMP_ARRIVING'
  | 'EMP_DELAY'
  | 'EMP_CANCELLED';

export type MessageStatus = 'Prepared' | 'Opened' | 'Sent' | 'Skipped' | 'Failed';

export type MessageTrigger =
  | 'ROSTER_PUBLISH'
  | 'DRIVER_ASSIGNED'
  | 'REALLOCATION'
  | 'TAXI_DEPLOYED'
  | 'TRIP_CANCELLED'
  | 'PICKUP_REMINDER'
  | 'CAB_ARRIVING'
  | 'DELAY_ALERT'
  | 'MANUAL'
  | 'TEST';

export interface MessageRecord extends AuditFields {
  id: string;
  tripId: string;
  rosterId?: string | null;
  clientId: string;
  siteId?: string | null;
  shiftId?: string | null;
  vendorId?: string | null;
  subVendorId?: string | null;
  date: string;
  routeCode?: string | null;
  messageType: MessageType;
  trigger: MessageTrigger;
  recipientType: RecipientType;
  recipientId: string;
  recipientName: string;
  phone: string;
  phoneValid: boolean;
  phoneError?: string | null;
  email?: string | null;
  language: MessageLanguage;
  channel: MessageChannel;
  templateId: string;
  finalText: string;
  trackingUrl?: string | null;
  status: MessageStatus;
  skipReason?: string | null;
  sentBy?: string | null;
  sentByName?: string | null;
  sentAt?: string | null;
  openedAt?: string | null;
  readByRecipient?: boolean;
  readAt?: string | null;
  etaMin?: number | null;
  delayMin?: number | null;
  plannedTime?: string | null;
}

export interface MessageTemplateRecord extends AuditFields {
  id: string;
  clientId: string;
  messageType: MessageType;
  language: MessageLanguage;
  name: string;
  body: string;
  isDefault?: boolean;
}

export interface SendMessageMeta {
  subject?: string;
  title?: string;
  countryCode?: string;
  email?: string | null;
  messageId?: string;
  driverId?: string;
  tripId?: string;
}

export interface SendAdapterResult {
  ok: boolean;
  channel: MessageChannel;
  url?: string;
  urlParts?: string[];
  truncated?: boolean;
  error?: string;
}

export interface DueMessageCandidate {
  id: string;
  kind: 'PICKUP_REMINDER' | 'CAB_ARRIVING' | 'DELAY_ALERT';
  title: string;
  subtitle: string;
  tripId: string;
  rosterId?: string | null;
  clientId: string;
  date: string;
  shiftTime?: string;
  recipientCount: number;
  messageType: MessageType;
  recipientType: RecipientType;
  quietHoursSuppressed: boolean;
  etaMin?: number | null;
  delayMin?: number | null;
  employeeDocIds?: string[];
}

export interface RosterMessagingCoverage {
  rosterId: string;
  date: string;
  clientId: string;
  siteId: string;
  shiftId: string;
  driversTotal: number;
  driversSent: number;
  driversPending: number;
  driversSkipped: number;
  employeesTotal: number;
  employeesSent: number;
  employeesPending: number;
  employeesSkipped: number;
  sentByBreakdown: Array<{ userId: string; userName: string; count: number }>;
}
