import type { AuditFields } from './auth';

export type NotificationEventType =
  | 'ROSTER_PUBLISHED'
  | 'ROSTER_DELETED'
  | 'TRIP_ALLOCATED'
  | 'TRIP_REASSIGNED'
  | 'DOC_EXPIRING'
  | 'DOC_EXPIRED'
  | 'DOC_APPROVED'
  | 'DOC_REJECTED'
  | 'INVOICE_GENERATED'
  | 'PAYMENT_RECORDED'
  | 'DISPUTE_RAISED';

export const NOTIFICATION_EVENT_META: Record<
  NotificationEventType,
  {
    label: string;
    category: 'Roster & Trips' | 'Compliance' | 'Billing';
    description: string;
    placeholders: string[];
  }
> = {
  ROSTER_PUBLISHED: {
    label: 'Roster Published',
    category: 'Roster & Trips',
    description: 'Sent when a shift roster is published to operations and vendors.',
    placeholders: ['recipientName', 'rosterCode', 'date', 'shiftName', 'siteName', 'tripCount', 'actionUrl'],
  },
  ROSTER_DELETED: {
    label: 'Roster Deleted (Trip Cancelled)',
    category: 'Roster & Trips',
    description: 'Sent when a published roster is deleted and its unstarted trips are cancelled.',
    placeholders: ['recipientName', 'rosterCode', 'date', 'siteName', 'reason', 'tripCount', 'actionUrl'],
  },
  TRIP_ALLOCATED: {
    label: 'Trip Allocated',
    category: 'Roster & Trips',
    description: 'Sent when a cab, driver, or vendor is allocated to a trip.',
    placeholders: ['recipientName', 'tripCode', 'cabRegNo', 'driverName', 'date', 'shiftName', 'actionUrl'],
  },
  TRIP_REASSIGNED: {
    label: 'Trip Reassigned / Cab Replaced',
    category: 'Roster & Trips',
    description: 'Sent when a trip cab or driver is swapped or reallocated.',
    placeholders: ['recipientName', 'tripCode', 'cabRegNo', 'previousCabRegNo', 'driverName', 'reason', 'actionUrl'],
  },
  DOC_EXPIRING: {
    label: 'Document Expiring Soon',
    category: 'Compliance',
    description: 'Sent before vehicle, driver, vendor, or guard documents expire.',
    placeholders: ['recipientName', 'entityLabel', 'docType', 'expiryDate', 'daysLeft', 'actionUrl'],
  },
  DOC_EXPIRED: {
    label: 'Document Expired',
    category: 'Compliance',
    description: 'Sent when a compliance document expires and blocks allocation.',
    placeholders: ['recipientName', 'entityLabel', 'docType', 'expiryDate', 'actionUrl'],
  },
  DOC_APPROVED: {
    label: 'Document Approved',
    category: 'Compliance',
    description: 'Sent when an uploaded compliance document passes verification.',
    placeholders: ['recipientName', 'entityLabel', 'docType', 'expiryDate', 'actionUrl'],
  },
  DOC_REJECTED: {
    label: 'Document Rejected',
    category: 'Compliance',
    description: 'Sent when a submitted compliance document is rejected with a reason.',
    placeholders: ['recipientName', 'entityLabel', 'docType', 'rejectReason', 'actionUrl'],
  },
  INVOICE_GENERATED: {
    label: 'Invoice / Statement Generated',
    category: 'Billing',
    description: 'Sent when a monthly client invoice or vendor payable statement is generated.',
    placeholders: ['recipientName', 'invoiceNumber', 'partyName', 'billingMonth', 'amount', 'actionUrl'],
  },
  PAYMENT_RECORDED: {
    label: 'Payment Recorded',
    category: 'Billing',
    description: 'Sent when a payment is logged against an invoice or payable statement.',
    placeholders: ['recipientName', 'invoiceNumber', 'partyName', 'amount', 'outstandingAmount', 'actionUrl'],
  },
  DISPUTE_RAISED: {
    label: 'Invoice Dispute Raised',
    category: 'Billing',
    description: 'Sent when a billing dispute is opened on an invoice or statement.',
    placeholders: ['recipientName', 'invoiceNumber', 'partyName', 'reason', 'actionUrl'],
  },
};

export interface EventChannelPreference {
  inApp: boolean;
  email: boolean;
}

export interface UserNotificationPreferences extends AuditFields {
  id: string;
  uid: string;
  digestMode: 'IMMEDIATE' | 'DAILY_DIGEST';
  soundEnabled: boolean;
  pushEnabled: boolean;
  events: Record<NotificationEventType, EventChannelPreference>;
}

export interface NotificationEmailTemplate {
  eventType: NotificationEventType;
  enabled: boolean;
  subjectTemplate: string;
  bodyTemplate: string;
}

export interface NotificationTemplatesConfig extends AuditFields {
  id: 'notificationTemplates';
  templates: Record<NotificationEventType, NotificationEmailTemplate>;
}

export interface IntegrationSettingsConfig extends AuditFields {
  id: 'integrations';
  googleMapsApiKey?: string;
  emailIntegrationNote?: string;
  retentionAutoPurgeEnabled?: boolean;
}
