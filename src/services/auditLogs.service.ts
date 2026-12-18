import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { db } from '../config/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import type { AuditLogRecord, UserRecord } from '../types/auth';

export interface AuditLogFilter {
  dateFrom?: string;
  dateTo?: string;
  action?: string;
  entity?: string;
  entityId?: string;
  actorSearch?: string;
  limitCount?: number;
}

export interface AuditLogViewRow extends AuditLogRecord {
  actorName: string;
  actorEmail: string;
  actorRole: string;
  timestampIso: string;
  timestampMs: number;
}

function toTimestampMs(val: AuditLogRecord['timestamp']): number {
  if (!val) return 0;
  if (val instanceof Date) return val.getTime();
  if (typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  const parsed = new Date(String(val)).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

export async function listAuditLogsForAdmin(
  filters: AuditLogFilter = {}
): Promise<AuditLogViewRow[]> {
  try {
    const cap = Math.min(800, Math.max(50, filters.limitCount ?? 500));
    const q = filters.entity
      ? query(
          collection(db, 'auditLogs'),
          where('entity', '==', filters.entity),
          orderBy('timestamp', 'desc'),
          limit(cap)
        )
      : query(collection(db, 'auditLogs'), orderBy('timestamp', 'desc'), limit(cap));

    const [logsSnap, usersSnap] = await Promise.all([
      getDocs(q),
      getDocs(query(collection(db, 'users'), limit(300))).catch(() => null),
    ]);

    const userByUid = new Map<string, UserRecord>();
    const userByEmail = new Map<string, UserRecord>();
    if (usersSnap) {
      usersSnap.forEach((d) => {
        const u = d.data() as UserRecord;
        if (u.uid) userByUid.set(u.uid, u);
        if (u.email) userByEmail.set(u.email.toLowerCase(), u);
      });
    }

    const fromMs = filters.dateFrom
      ? new Date(`${filters.dateFrom}T00:00:00.000Z`).getTime()
      : null;
    const toMs = filters.dateTo
      ? new Date(`${filters.dateTo}T23:59:59.999Z`).getTime()
      : null;
    const actionQ = filters.action?.trim().toLowerCase() || '';
    const entityIdQ = filters.entityId?.trim().toLowerCase() || '';
    const actorQ = filters.actorSearch?.trim().toLowerCase() || '';

    const rows: AuditLogViewRow[] = [];
    logsSnap.forEach((d) => {
      const raw = { ...(d.data() as AuditLogRecord), id: d.id };
      const tsMs = toTimestampMs(raw.timestamp);
      if (fromMs !== null && tsMs > 0 && tsMs < fromMs) return;
      if (toMs !== null && tsMs > 0 && tsMs > toMs) return;

      if (actionQ && actionQ !== 'all' && raw.action.toLowerCase() !== actionQ) {
        if (!raw.action.toLowerCase().includes(actionQ)) return;
      }
      if (entityIdQ && !(raw.entityId || '').toLowerCase().includes(entityIdQ)) {
        return;
      }

      const actorUser =
        userByUid.get(raw.userId) ?? userByEmail.get((raw.userId || '').toLowerCase());
      const actorName = actorUser?.name || raw.userId || 'System';
      const actorEmail = actorUser?.email || '';
      const actorRole = actorUser?.role || '';

      if (actorQ) {
        const hay = `${raw.userId} ${actorName} ${actorEmail} ${actorRole}`.toLowerCase();
        if (!hay.includes(actorQ)) return;
      }

      rows.push({
        ...raw,
        actorName,
        actorEmail,
        actorRole,
        timestampMs: tsMs,
        timestampIso: tsMs > 0 ? new Date(tsMs).toISOString() : '',
      });
    });

    return rows.sort((a, b) => b.timestampMs - a.timestampMs);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'auditLogs');
  }
}
