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
import { buildCreateAuditFields, buildUpdateAuditFields, writeAuditLog } from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import type { NotificationRecord, UserRecord } from '../types/auth';
import {
  NOTIFICATION_EVENT_META,
  type NotificationEmailTemplate,
  type NotificationEventType,
  type NotificationTemplatesConfig,
  type UserNotificationPreferences,
} from '../types/notifications';

const ALL_EVENTS = Object.keys(NOTIFICATION_EVENT_META) as NotificationEventType[];

export const DEFAULT_NOTIFICATION_TEMPLATES: Record<
  NotificationEventType,
  NotificationEmailTemplate
> = {
  ROSTER_PUBLISHED: {
    eventType: 'ROSTER_PUBLISHED',
    enabled: true,
    subjectTemplate: 'Roster {{rosterCode}} published for {{date}} ({{shiftName}})',
    bodyTemplate:
      'Hello {{recipientName}},\n\nRoster {{rosterCode}} at {{siteName}} for {{date}} ({{shiftName}}) is now published with {{tripCount}} trip(s).\nReview assignments: {{actionUrl}}',
  },
  ROSTER_DELETED: {
    eventType: 'ROSTER_DELETED',
    enabled: true,
    subjectTemplate: 'Trip cancelled — roster {{rosterCode}} deleted ({{date}})',
    bodyTemplate:
      'Hello {{recipientName}},\n\nTrip cancelled, roster was deleted: {{rosterCode}} at {{siteName}} for {{date}} ({{tripCount}} trip(s)). Reason: {{reason}}.\nOpen Roster: {{actionUrl}}',
  },
  TRIP_ALLOCATED: {
    eventType: 'TRIP_ALLOCATED',
    enabled: true,
    subjectTemplate: 'Trip {{tripCode}} allocated to {{cabRegNo}}',
    bodyTemplate:
      'Hello {{recipientName}},\n\nTrip {{tripCode}} on {{date}} ({{shiftName}}) has been allocated to Cab {{cabRegNo}} (Driver: {{driverName}}).\nOpen Trips: {{actionUrl}}',
  },
  TRIP_REASSIGNED: {
    eventType: 'TRIP_REASSIGNED',
    enabled: true,
    subjectTemplate: 'Trip {{tripCode}} reassigned to {{cabRegNo}}',
    bodyTemplate:
      'Hello {{recipientName}},\n\nTrip {{tripCode}} was reassigned from {{previousCabRegNo}} to Cab {{cabRegNo}} (Driver: {{driverName}}). Reason: {{reason}}.\nView details: {{actionUrl}}',
  },
  DOC_EXPIRING: {
    eventType: 'DOC_EXPIRING',
    enabled: true,
    subjectTemplate: 'Action Required: {{docType}} expiring on {{expiryDate}}',
    bodyTemplate:
      'Hello {{recipientName}},\n\nThe {{docType}} document for {{entityLabel}} expires on {{expiryDate}} ({{daysLeft}} day(s) left). Please upload a renewal to avoid compliance blocking.\nUpload here: {{actionUrl}}',
  },
  DOC_EXPIRED: {
    eventType: 'DOC_EXPIRED',
    enabled: true,
    subjectTemplate: 'Urgent: {{docType}} expired for {{entityLabel}}',
    bodyTemplate:
      'Hello {{recipientName}},\n\n{{docType}} for {{entityLabel}} expired on {{expiryDate}}. Allocation is blocked until a verified renewal is uploaded.\nResolve now: {{actionUrl}}',
  },
  DOC_APPROVED: {
    eventType: 'DOC_APPROVED',
    enabled: true,
    subjectTemplate: 'Document Approved: {{docType}} ({{entityLabel}})',
    bodyTemplate:
      'Hello {{recipientName}},\n\nYour submitted {{docType}} document for {{entityLabel}} (valid until {{expiryDate}}) has been verified and approved.\nCompliance centre: {{actionUrl}}',
  },
  DOC_REJECTED: {
    eventType: 'DOC_REJECTED',
    enabled: true,
    subjectTemplate: 'Document Rejected: {{docType}} ({{entityLabel}})',
    bodyTemplate:
      'Hello {{recipientName}},\n\nYour {{docType}} submission for {{entityLabel}} was rejected. Reason: {{rejectReason}}.\nPlease upload a corrected copy: {{actionUrl}}',
  },
  INVOICE_GENERATED: {
    eventType: 'INVOICE_GENERATED',
    enabled: true,
    subjectTemplate: 'Invoice {{invoiceNumber}} generated ({{billingMonth}})',
    bodyTemplate:
      'Hello {{recipientName}},\n\n{{invoiceNumber}} for {{partyName}} ({{billingMonth}}) has been generated for {{amount}}.\nReview statement: {{actionUrl}}',
  },
  PAYMENT_RECORDED: {
    eventType: 'PAYMENT_RECORDED',
    enabled: true,
    subjectTemplate: 'Payment recorded for {{invoiceNumber}}',
    bodyTemplate:
      'Hello {{recipientName}},\n\nA payment of {{amount}} was recorded for {{invoiceNumber}} ({{partyName}}). Remaining balance: {{outstandingAmount}}.\nView billing: {{actionUrl}}',
  },
  DISPUTE_RAISED: {
    eventType: 'DISPUTE_RAISED',
    enabled: true,
    subjectTemplate: 'Dispute raised on {{invoiceNumber}}',
    bodyTemplate:
      'Hello {{recipientName}},\n\nA billing dispute was raised on {{invoiceNumber}} ({{partyName}}): {{reason}}.\nReview dispute: {{actionUrl}}',
  },
};

export function createDefaultUserNotificationPreferences(uid: string): UserNotificationPreferences {
  const events = {} as UserNotificationPreferences['events'];
  for (const key of ALL_EVENTS) {
    events[key] = { inApp: true, email: true };
  }
  return {
    id: uid,
    uid,
    digestMode: 'IMMEDIATE',
    soundEnabled: true,
    pushEnabled: false,
    events,
    isActive: true,
    isDeleted: false,
    createdBy: uid,
    updatedBy: uid,
    createdAt: null,
    updatedAt: null,
  };
}

export function renderNotificationTemplate(
  template: string,
  vars: Record<string, string | number | undefined | null>
): string {
  return template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_, key: string) => {
    const val = vars[key];
    return val === undefined || val === null ? '' : String(val);
  });
}

function sortNotificationsDesc(rows: NotificationRecord[]): NotificationRecord[] {
  return [...rows].sort((a, b) => {
    const ta =
      a.createdAt && typeof (a.createdAt as { toMillis?: () => number }).toMillis === 'function'
        ? (a.createdAt as { toMillis: () => number }).toMillis()
        : a.createdAt instanceof Date
        ? a.createdAt.getTime()
        : 0;
    const tb =
      b.createdAt && typeof (b.createdAt as { toMillis?: () => number }).toMillis === 'function'
        ? (b.createdAt as { toMillis: () => number }).toMillis()
        : b.createdAt instanceof Date
        ? b.createdAt.getTime()
        : 0;
    if (tb !== ta) return tb - ta;
    return b.id.localeCompare(a.id);
  });
}

export function subscribeUserNotifications(
  uid: string,
  onData: (rows: NotificationRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'notifications'),
    where('userId', '==', uid),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as NotificationRecord), id: d.id }))
        .filter((n) => !n.isDeleted);
      onData(sortNotificationsDesc(items));
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export async function markNotificationRead(actorUid: string, notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      read: true,
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

export async function markAllNotificationsRead(
  actorUid: string,
  notificationIds: string[]
): Promise<void> {
  if (notificationIds.length === 0) return;
  try {
    const unique = Array.from(new Set(notificationIds)).slice(0, 100);
    const batch = writeBatch(db);
    const audit = buildUpdateAuditFields(actorUid);
    for (const id of unique) {
      batch.update(doc(db, 'notifications', id), {
        read: true,
        ...audit,
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'notifications/batchRead');
  }
}

export async function getUserNotificationPreferences(
  uid: string
): Promise<UserNotificationPreferences> {
  const defaults = createDefaultUserNotificationPreferences(uid);
  try {
    const snap = await getDoc(doc(db, 'notificationPreferences', uid));
    if (!snap.exists()) return defaults;
    const raw = snap.data() as Partial<UserNotificationPreferences>;
    return {
      ...defaults,
      ...raw,
      events: {
        ...defaults.events,
        ...(raw.events ?? {}),
      },
    };
  } catch {
    return defaults;
  }
}

export async function saveUserNotificationPreferences(
  uid: string,
  prefs: Pick<UserNotificationPreferences, 'digestMode' | 'soundEnabled' | 'pushEnabled' | 'events'>
): Promise<UserNotificationPreferences> {
  const ref = doc(db, 'notificationPreferences', uid);
  const existing = await getDoc(ref).catch(() => null);
  const sanitizedEvents = {} as UserNotificationPreferences['events'];
  for (const key of ALL_EVENTS) {
    const row = prefs.events?.[key];
    sanitizedEvents[key] = {
      inApp: row ? Boolean(row.inApp) : true,
      email: row ? Boolean(row.email) : true,
    };
  }

  const payload = {
    id: uid,
    uid,
    digestMode: prefs.digestMode === 'DAILY_DIGEST' ? ('DAILY_DIGEST' as const) : ('IMMEDIATE' as const),
    soundEnabled: Boolean(prefs.soundEnabled),
    pushEnabled: Boolean(prefs.pushEnabled),
    events: sanitizedEvents,
  };

  try {
    if (existing?.exists()) {
      await updateDoc(ref, {
        ...payload,
        ...buildUpdateAuditFields(uid),
      });
    } else {
      await setDoc(ref, {
        ...payload,
        ...buildCreateAuditFields(uid),
      });
    }
    return {
      ...payload,
      isActive: true,
      isDeleted: false,
      createdBy: uid,
      updatedBy: uid,
      createdAt: null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `notificationPreferences/${uid}`);
  }
}

export async function getNotificationTemplatesConfig(): Promise<NotificationTemplatesConfig> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'notificationTemplates'));
    if (snap.exists()) {
      const data = snap.data() as Partial<NotificationTemplatesConfig>;
      return {
        id: 'notificationTemplates',
        templates: {
          ...DEFAULT_NOTIFICATION_TEMPLATES,
          ...(data.templates ?? {}),
        },
        isActive: true,
        isDeleted: false,
        createdBy: data.createdBy ?? 'system',
        updatedBy: data.updatedBy ?? 'system',
        createdAt: data.createdAt ?? null,
        updatedAt: data.updatedAt ?? null,
      };
    }
  } catch {
    // Fallback to defaults
  }
  return {
    id: 'notificationTemplates',
    templates: { ...DEFAULT_NOTIFICATION_TEMPLATES },
    isActive: true,
    isDeleted: false,
    createdBy: 'system',
    updatedBy: 'system',
    createdAt: null,
    updatedAt: null,
  };
}

export async function saveNotificationTemplatesConfig(
  actorUid: string,
  templates: Record<NotificationEventType, NotificationEmailTemplate>
): Promise<NotificationTemplatesConfig> {
  const ref = doc(db, 'settings', 'notificationTemplates');
  const existing = await getDoc(ref).catch(() => null);
  const cleanTemplates = {} as Record<NotificationEventType, NotificationEmailTemplate>;
  for (const key of ALL_EVENTS) {
    const item = templates[key] ?? DEFAULT_NOTIFICATION_TEMPLATES[key];
    cleanTemplates[key] = {
      eventType: key,
      enabled: Boolean(item.enabled),
      subjectTemplate: item.subjectTemplate.trim().slice(0, 200),
      bodyTemplate: item.bodyTemplate.trim().slice(0, 2000),
    };
  }

  try {
    if (existing?.exists()) {
      await updateDoc(ref, {
        id: 'notificationTemplates',
        templates: cleanTemplates,
        ...buildUpdateAuditFields(actorUid),
      });
    } else {
      await setDoc(ref, {
        id: 'notificationTemplates',
        templates: cleanTemplates,
        ...buildCreateAuditFields(actorUid),
      });
    }

    await writeAuditLog({
      userId: actorUid,
      action: 'NOTIFICATION_TEMPLATES_UPDATED',
      entity: 'settings',
      entityId: 'notificationTemplates',
      after: { updatedEvents: ALL_EVENTS.length },
    });

    return {
      id: 'notificationTemplates',
      templates: cleanTemplates,
      isActive: true,
      isDeleted: false,
      createdBy: actorUid,
      updatedBy: actorUid,
      createdAt: null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/notificationTemplates');
  }
}

export async function listActivePortalUsersForOrgs(params: {
  includePlatformAdmins?: boolean;
  clientId?: string | null;
  vendorIds?: string[];
}): Promise<UserRecord[]> {
  const recipients = new Map<string, UserRecord>();
  const tryCollect = async (q: ReturnType<typeof query>) => {
    try {
      const snap = await getDocs(q);
      snap.forEach((d) => {
        const u = d.data() as UserRecord;
        if (!u.isDeleted && u.status === 'active' && u.uid) {
          recipients.set(u.uid, u);
        }
      });
    } catch {
      // Non-admin roles may not have cross-org users query permissions; best effort.
    }
  };

  const tasks: Array<Promise<void>> = [];
  if (params.includePlatformAdmins) {
    tasks.push(
      tryCollect(
        query(collection(db, 'users'), where('orgType', '==', 'platform'), limit(40))
      )
    );
  }
  if (params.clientId) {
    tasks.push(
      tryCollect(
        query(
          collection(db, 'users'),
          where('orgType', '==', 'client'),
          where('orgId', '==', params.clientId),
          limit(40)
        )
      )
    );
  }
  const uniqueVendors = Array.from(new Set((params.vendorIds ?? []).filter(Boolean))).slice(0, 8);
  for (const vid of uniqueVendors) {
    tasks.push(
      tryCollect(
        query(collection(db, 'users'), where('orgId', '==', vid), limit(40))
      )
    );
  }

  await Promise.all(tasks);
  return Array.from(recipients.values());
}

export async function emitDomainNotification(params: {
  eventType: NotificationEventType;
  actorUid: string;
  recipients: Array<{ uid: string | null | undefined; name?: string }>;
  vars?: Record<string, string | number | undefined | null>;
  link?: string;
  fallbackTitle: string;
  fallbackMessage: string;
  metadata?: Record<string, unknown>;
  excludeActor?: boolean;
}): Promise<number> {
  const uniqueRecipients = new Map<string, string>();
  for (const r of params.recipients) {
    if (!r.uid) continue;
    if (params.excludeActor && r.uid === params.actorUid) continue;
    if (!uniqueRecipients.has(r.uid)) {
      uniqueRecipients.set(r.uid, r.name || 'Team Member');
    }
  }
  if (uniqueRecipients.size === 0) return 0;

  try {
    const config = await getNotificationTemplatesConfig();
    const tpl = config.templates[params.eventType] ?? DEFAULT_NOTIFICATION_TEMPLATES[params.eventType];
    if (tpl && tpl.enabled === false) {
      return 0;
    }

    const baseVars: Record<string, string | number | undefined | null> = {
      ...(params.vars ?? {}),
      actionUrl: params.link || '/',
    };

    const batch = writeBatch(db);
    let queued = 0;

    for (const [uid, recipientName] of Array.from(uniqueRecipients.entries()).slice(0, 80)) {
      // Check user's preference if readable (owner/admin); otherwise default to enabled
      let allowInApp = true;
      try {
        const prefSnap = await getDoc(doc(db, 'notificationPreferences', uid));
        if (prefSnap.exists()) {
          const pref = prefSnap.data() as Partial<UserNotificationPreferences>;
          if (pref.events?.[params.eventType]?.inApp === false) {
            allowInApp = false;
          }
        }
      } catch {
        allowInApp = true;
      }
      if (!allowInApp) continue;

      const vars = { ...baseVars, recipientName };
      const title = tpl?.subjectTemplate
        ? renderNotificationTemplate(tpl.subjectTemplate, vars).slice(0, 140)
        : params.fallbackTitle.slice(0, 140);
      const renderedBody = tpl?.bodyTemplate
        ? renderNotificationTemplate(tpl.bodyTemplate, vars).trim()
        : params.fallbackMessage;
      const compactMessage = (renderedBody.split('\n\n')[1] || renderedBody || params.fallbackMessage)
        .replace(/\n+/g, ' ')
        .trim()
        .slice(0, 480);

      const notifId = `ntf_${params.eventType.toLowerCase()}_${Date.now().toString(36)}_${Math.random()
        .toString(36)
        .slice(2, 6)}`;

      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: uid,
        type: params.eventType,
        eventType: params.eventType,
        title,
        message: compactMessage || params.fallbackMessage.slice(0, 480),
        read: false,
        link: params.link ?? '/',
        ...(params.metadata ? { metadata: params.metadata } : {}),
        ...buildCreateAuditFields(params.actorUid),
      });
      queued += 1;
    }

    if (queued > 0) {
      await batch.commit();
    }
    return queued;
  } catch {
    // Non-blocking domain notification helper
    return 0;
  }
}
