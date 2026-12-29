import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import {
  buildCreateAuditFields,
  buildUpdateAuditFields,
  writeAuditLog,
} from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import {
  EMPTY_RESET_MODE,
  RESET_CHUNK_SIZE,
  RESET_CONFIRM_PHRASE,
  RESET_MODE_DURATION_MS,
  RESET_UNLOCK_PHRASE,
  createEmptyResetDataset,
  isResetModeActive,
  type ResetDataset,
  type ResetRawDoc,
} from '../lib/resetCentre';
import type {
  ResetCategoryKey,
  ResetImpactPreview,
  ResetModeSettings,
  ResetProgress,
  ResetResumeState,
  ResetRunReport,
  ResetSelection,
} from '../types/resetCentre';

const RESET_MODE_DOC_REF = () => doc(db, 'settings', 'resetMode');
const RESUME_STORAGE_KEY = 'fleetops_data_reset_resume_v1';

/** Max docs read per collection in a single preview load so large operational logs remain responsive. */
const COLLECTION_PREVIEW_LIMIT = 5000;

function parseTimestampMs(val: unknown): number | null {
  if (!val) return null;
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'object' && val !== null && 'toMillis' in val && typeof (val as { toMillis: unknown }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function parseTimestampIso(val: unknown): string | null {
  const ms = parseTimestampMs(val);
  return ms !== null ? new Date(ms).toISOString() : null;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  if (size <= 0) return [items];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function safeSheetName(name: string): string {
  return name.replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Sheet';
}

function serializeForExcel(value: unknown): string | number | boolean {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: unknown }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  try {
    const json = JSON.stringify(value);
    return json.length > 32000 ? json.slice(0, 32000) : json;
  } catch {
    return String(value);
  }
}

export async function getResetModeSettings(): Promise<ResetModeSettings> {
  try {
    const snap = await getDoc(RESET_MODE_DOC_REF());
    if (!snap.exists()) return { ...EMPTY_RESET_MODE };
    const data = snap.data() as Record<string, unknown>;
    const enabledUntilMs = parseTimestampMs(data.enabledUntil);
    return {
      enabledUntil: enabledUntilMs ? new Date(enabledUntilMs).toISOString() : null,
      enabledUntilMs,
      enabledBy: typeof data.enabledBy === 'string' ? data.enabledBy : null,
      enabledByEmail: typeof data.enabledByEmail === 'string' ? data.enabledByEmail : null,
      goLiveLocked: data.goLiveLocked === true,
      goLiveLockedAt: parseTimestampIso(data.goLiveLockedAt),
      goLiveLockedBy: typeof data.goLiveLockedBy === 'string' ? data.goLiveLockedBy : null,
      updatedAt: parseTimestampIso(data.updatedAt),
      updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : null,
    };
  } catch {
    return { ...EMPTY_RESET_MODE };
  }
}

async function writeResetModeDoc(
  actorUid: string,
  patch: Record<string, unknown>
): Promise<'create' | 'update'> {
  const ref = RESET_MODE_DOC_REF();
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, {
      id: 'resetMode',
      goLiveLocked: false,
      enabledUntil: null,
      enabledBy: null,
      enabledByEmail: null,
      goLiveLockedAt: null,
      goLiveLockedBy: null,
      ...patch,
      ...buildCreateAuditFields(actorUid),
    });
    return 'create';
  }
  await setDoc(
    ref,
    {
      ...patch,
      ...buildUpdateAuditFields(actorUid),
    },
    { merge: true }
  );
  return 'update';
}

export async function enableResetMode(actorUid: string, actorEmail?: string): Promise<ResetModeSettings> {
  const current = await getResetModeSettings();
  if (current.goLiveLocked) {
    throw new Error('Go-live lock is ON. Unlock Go-live lock with typed confirmation before enabling Reset mode.');
  }
  const now = Date.now();
  const untilMs = now + RESET_MODE_DURATION_MS;
  const untilTs = Timestamp.fromMillis(untilMs);
  const nowIso = new Date(now).toISOString();
  let op: OperationType = OperationType.CREATE;
  try {
    const mode = await writeResetModeDoc(actorUid, {
      enabledUntil: untilTs,
      enabledBy: actorUid,
      enabledByEmail: actorEmail || '',
      goLiveLocked: false,
    });
    op = mode === 'create' ? OperationType.CREATE : OperationType.UPDATE;
    await writeAuditLog({
      userId: actorUid,
      action: 'RESET_MODE_ENABLED',
      entity: 'settings',
      entityId: 'resetMode',
      after: { enabledUntil: new Date(untilMs).toISOString(), durationMin: 30 },
    });
    return {
      ...current,
      enabledUntil: new Date(untilMs).toISOString(),
      enabledUntilMs: untilMs,
      enabledBy: actorUid,
      enabledByEmail: actorEmail || null,
      goLiveLocked: false,
      updatedAt: nowIso,
      updatedBy: actorUid,
    };
  } catch (err) {
    handleFirestoreError(err, op, 'settings/resetMode');
  }
}

export async function disableResetMode(actorUid: string): Promise<ResetModeSettings> {
  const current = await getResetModeSettings();
  const nowIso = new Date().toISOString();
  let op: OperationType = OperationType.UPDATE;
  try {
    const mode = await writeResetModeDoc(actorUid, {
      enabledUntil: null,
      enabledBy: null,
      enabledByEmail: null,
    });
    op = mode === 'create' ? OperationType.CREATE : OperationType.UPDATE;
    await writeAuditLog({
      userId: actorUid,
      action: 'RESET_MODE_DISABLED',
      entity: 'settings',
      entityId: 'resetMode',
    });
    return {
      ...current,
      enabledUntil: null,
      enabledUntilMs: null,
      enabledBy: null,
      enabledByEmail: null,
      updatedAt: nowIso,
      updatedBy: actorUid,
    };
  } catch (err) {
    handleFirestoreError(err, op, 'settings/resetMode');
  }
}

export async function lockGoLive(actorUid: string): Promise<ResetModeSettings> {
  const current = await getResetModeSettings();
  const nowIso = new Date().toISOString();
  let op: OperationType = OperationType.UPDATE;
  try {
    const mode = await writeResetModeDoc(actorUid, {
      goLiveLocked: true,
      goLiveLockedAt: nowIso,
      goLiveLockedBy: actorUid,
      enabledUntil: null,
      enabledBy: null,
      enabledByEmail: null,
    });
    op = mode === 'create' ? OperationType.CREATE : OperationType.UPDATE;
    await writeAuditLog({
      userId: actorUid,
      action: 'RESET_GO_LIVE_LOCKED',
      entity: 'settings',
      entityId: 'resetMode',
    });
    return {
      ...current,
      goLiveLocked: true,
      goLiveLockedAt: nowIso,
      goLiveLockedBy: actorUid,
      enabledUntil: null,
      enabledUntilMs: null,
      enabledBy: null,
      enabledByEmail: null,
      updatedAt: nowIso,
      updatedBy: actorUid,
    };
  } catch (err) {
    handleFirestoreError(err, op, 'settings/resetMode');
  }
}

export async function unlockGoLive(actorUid: string, confirmationText: string): Promise<ResetModeSettings> {
  if (confirmationText.trim() !== RESET_UNLOCK_PHRASE) {
    throw new Error(`Type ${RESET_UNLOCK_PHRASE} exactly to unlock Go-live lock.`);
  }
  const current = await getResetModeSettings();
  const nowIso = new Date().toISOString();
  let op: OperationType = OperationType.UPDATE;
  try {
    const mode = await writeResetModeDoc(actorUid, {
      goLiveLocked: false,
      goLiveLockedAt: null,
      goLiveLockedBy: null,
      enabledUntil: null,
    });
    op = mode === 'create' ? OperationType.CREATE : OperationType.UPDATE;
    await writeAuditLog({
      userId: actorUid,
      action: 'RESET_GO_LIVE_UNLOCKED',
      entity: 'settings',
      entityId: 'resetMode',
    });
    return {
      ...current,
      goLiveLocked: false,
      goLiveLockedAt: null,
      goLiveLockedBy: null,
      enabledUntil: null,
      enabledUntilMs: null,
      updatedAt: nowIso,
      updatedBy: actorUid,
    };
  } catch (err) {
    handleFirestoreError(err, op, 'settings/resetMode');
  }
}

async function readCollectionDocs(name: string): Promise<ResetRawDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, name), limit(COLLECTION_PREVIEW_LIMIT)));
    return snap.docs.map((d) => ({
      id: d.id,
      data: d.data() as Record<string, unknown>,
    }));
  } catch {
    return [];
  }
}

export async function loadResetDataset(): Promise<ResetDataset> {
  const keys: Array<keyof ResetDataset> = [
    'clients',
    'sites',
    'zones',
    'shifts',
    'vehicleTypes',
    'vendors',
    'rateCards',
    'vehicles',
    'drivers',
    'guards',
    'employees',
    'employeeDuties',
    'masterImports',
    'documents',
    'fleetAvailability',
    'driverVehicleMappings',
    'driverSessions',
    'driverDutyLogs',
    'rosters',
    'rosterArchives',
    'trips',
    'taxiDeployments',
    'cabDeductions',
    'messages',
    'notifications',
    'alerts',
    'trackPoints',
    'freeCabEvents',
    'invoices',
    'creditDebitNotes',
  ];

  const dataset = createEmptyResetDataset();
  const results = await Promise.all(keys.map((k) => readCollectionDocs(k)));
  keys.forEach((k, idx) => {
    dataset[k] = results[idx];
  });
  return dataset;
}

export async function downloadResetBackupWorkbook(
  dataset: ResetDataset,
  impact: ResetImpactPreview
): Promise<{ fileName: string; sheetCount: number; rowCount: number }> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const affectedCols = new Set<string>([
    ...Object.keys(impact.deleteByCollection),
    ...Object.keys(impact.archiveByCollection),
  ]);

  let sheetCount = 0;
  let rowCount = 0;

  for (const colName of Array.from(affectedCols).sort()) {
    const sourceDocs = dataset[colName as keyof ResetDataset] ?? [];
    const targetIds = new Set<string>([
      ...(impact.deleteByCollection[colName] ?? []),
      ...(impact.archiveByCollection[colName] ?? []),
    ]);
    const filtered = sourceDocs.filter((d) => targetIds.has(d.id));
    if (filtered.length === 0) continue;

    const flatRows = filtered.map((d) => {
      const action = (impact.archiveByCollection[colName] ?? []).includes(d.id)
        ? 'ARCHIVE_INACTIVE'
        : 'DELETE';
      const out: Record<string, string | number | boolean> = {
        _docId: d.id,
        _resetAction: action,
      };
      for (const [k, v] of Object.entries(d.data)) {
        out[k] = serializeForExcel(v);
      }
      return out;
    });

    const ws = XLSX.utils.json_to_sheet(flatRows);
    XLSX.utils.book_append_sheet(wb, ws, safeSheetName(colName));
    sheetCount++;
    rowCount += flatRows.length;
  }

  if (sheetCount === 0) {
    const ws = XLSX.utils.json_to_sheet([{ info: 'No records selected for deletion or archiving.' }]);
    XLSX.utils.book_append_sheet(wb, ws, 'Summary');
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `fleetops-reset-backup-${stamp}.xlsx`;
  XLSX.writeFile(wb, fileName);
  return { fileName, sheetCount, rowCount };
}

export function loadSavedResumeState(): ResetResumeState | null {
  try {
    const raw = localStorage.getItem(RESUME_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ResetResumeState;
    if (!parsed || typeof parsed !== 'object' || !parsed.deleteByCollection) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearSavedResumeState(): void {
  try {
    localStorage.removeItem(RESUME_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function saveResumeState(state: ResetResumeState): void {
  try {
    localStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

async function sweepSubcollection(
  parentCollection: string,
  parentId: string,
  subName: string
): Promise<number> {
  let deleted = 0;
  try {
    const snap = await getDocs(collection(db, parentCollection, parentId, subName));
    if (snap.empty) return 0;
    for (const chunk of chunkArray(snap.docs, RESET_CHUNK_SIZE)) {
      const batch = writeBatch(db);
      for (const d of chunk) batch.delete(d.ref);
      await batch.commit();
      deleted += chunk.length;
    }
  } catch {
    // Subcollection may not exist or rules may forbid reading an empty path
  }
  return deleted;
}

export async function executeDataReset(params: {
  actorUid: string;
  selection: ResetSelection;
  impact: ResetImpactPreview;
  confirmationText: string;
  resumeFrom?: ResetResumeState | null;
  onProgress?: (progress: ResetProgress) => void;
}): Promise<ResetRunReport> {
  const { actorUid, selection, impact, confirmationText, resumeFrom, onProgress } = params;

  if (!resumeFrom && confirmationText.trim() !== RESET_CONFIRM_PHRASE) {
    throw new Error(`Type ${RESET_CONFIRM_PHRASE} exactly to execute data reset.`);
  }

  const resetMode = await getResetModeSettings();
  if (!isResetModeActive(resetMode)) {
    throw new Error(
      resetMode.goLiveLocked
        ? 'Blocked: Go-live lock is ON. Data reset cannot run while locked.'
        : 'Blocked: Reset mode is OFF or expired. Enable Reset mode (30 min) before deleting.'
    );
  }

  const startedAt = resumeFrom?.startedAt || new Date().toISOString();
  const deleteByCollection = resumeFrom ? resumeFrom.deleteByCollection : impact.deleteByCollection;
  const archiveByCollection = resumeFrom ? resumeFrom.archiveByCollection : impact.archiveByCollection;
  const subcollectionsToSweep = resumeFrom ? resumeFrom.subcollectionsToSweep : impact.subcollectionsToSweep;
  const completedChunks = new Set<string>(resumeFrom?.completedChunks ?? []);
  const deletedCounts: Record<string, number> = { ...(resumeFrom?.deletedCounts ?? {}) };
  const archivedCounts: Record<string, number> = { ...(resumeFrom?.archivedCounts ?? {}) };
  const unlinkedCounts: Record<string, number> = {};
  const keptCounts: Record<string, number> = {};
  const blockedItems: Array<{ collection: string; reason: string }> = [];
  const failedChunks: Array<{ collection: string; error: string }> = [];
  const unlinkEmpIds = resumeFrom ? [] : (impact.unlinkEmployeeIdsForZones ?? []);

  for (const row of impact.rows) {
    if (row.keptIds.length > 0) keptCounts[row.collection] = row.keptIds.length;
    for (const b of row.blockers) blockedItems.push({ collection: row.collection, reason: b });
  }

  const totalDeleteDocs = Object.values(deleteByCollection).reduce((s, arr) => s + arr.length, 0);
  const totalArchiveDocs = Object.values(archiveByCollection).reduce((s, arr) => s + arr.length, 0);
  const totalOps = Math.max(
    1,
    totalDeleteDocs +
      totalArchiveDocs +
      unlinkEmpIds.length +
      subcollectionsToSweep.tripIdsForEvents.length +
      subcollectionsToSweep.archiveIdsForChunks.length
  );
  let doneOps = resumeFrom?.doneOps ?? 0;

  const state: ResetResumeState = {
    id: resumeFrom?.id || `reset_${Date.now()}`,
    startedAt,
    actorUid,
    selection,
    completedChunks: Array.from(completedChunks),
    deleteByCollection,
    archiveByCollection,
    subcollectionsToSweep,
    deletedCounts,
    archivedCounts,
    totalOps,
    doneOps,
  };
  saveResumeState(state);

  const reportProgress = (phase: string) => {
    state.doneOps = doneOps;
    state.completedChunks = Array.from(completedChunks);
    saveResumeState(state);
    onProgress?.({
      phase,
      done: doneOps,
      total: totalOps,
      pct: Math.min(100, Math.round((doneOps / totalOps) * 100)),
    });
  };

  // 1. Sweep subcollections before deleting parent docs
  for (const tripId of subcollectionsToSweep.tripIdsForEvents) {
    const key = `sub_trip_events:${tripId}`;
    if (completedChunks.has(key)) continue;
    const n = await sweepSubcollection('trips', tripId, 'events');
    if (n > 0) deletedCounts['trips/events'] = (deletedCounts['trips/events'] ?? 0) + n;
    completedChunks.add(key);
    doneOps++;
    reportProgress(`Clearing trip event logs (${doneOps}/${totalOps})`);
  }

  for (const archiveId of subcollectionsToSweep.archiveIdsForChunks) {
    const key = `sub_archive_chunks:${archiveId}`;
    if (completedChunks.has(key)) continue;
    const n = await sweepSubcollection('rosterArchives', archiveId, 'chunks');
    if (n > 0) deletedCounts['rosterArchives/chunks'] = (deletedCounts['rosterArchives/chunks'] ?? 0) + n;
    completedChunks.add(key);
    doneOps++;
    reportProgress(`Clearing roster archive chunks (${doneOps}/${totalOps})`);
  }

  // 1b. Optionally unlink zoneId on employees (keep employees intact) before deleting zones
  if (unlinkEmpIds.length > 0) {
    const chunks = chunkArray(unlinkEmpIds, RESET_CHUNK_SIZE);
    for (let idx = 0; idx < chunks.length; idx++) {
      const chunk = chunks[idx];
      try {
        const batch = writeBatch(db);
        for (const empId of chunk) {
          batch.set(
            doc(db, 'employees', empId),
            { zoneId: '', ...buildUpdateAuditFields(actorUid) },
            { merge: true }
          );
        }
        await batch.commit();
        unlinkedCounts.employees = (unlinkedCounts.employees ?? 0) + chunk.length;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Batch unlink failed';
        failedChunks.push({ collection: 'employees (unlink zoneId)', error: message });
      }
      doneOps += chunk.length;
      reportProgress(`Unlinking zoneId from employees (${doneOps}/${totalOps})`);
    }
  }

  // 2. Delete in dependency-safe order (children before parents)
  const deleteOrder = [
    'trips',
    'rosters',
    'rosterArchives',
    'employeeDuties',
    'employees',
    'masterImports',
    'taxiDeployments',
    'cabDeductions',
    'documents',
    'fleetAvailability',
    'driverVehicleMappings',
    'driverSessions',
    'driverDutyLogs',
    'vehicles',
    'drivers',
    'guards',
    'rateCards',
    'vendors',
    'shifts',
    'zones',
    'sites',
    'vehicleTypes',
    'messages',
    'notifications',
    'trackPoints',
    'alerts',
    'freeCabEvents',
    'clients',
  ];

  const orderedCols = [
    ...deleteOrder.filter((c) => (deleteByCollection[c] ?? []).length > 0),
    ...Object.keys(deleteByCollection).filter((c) => !deleteOrder.includes(c)),
  ];

  for (const colName of orderedCols) {
    const ids = deleteByCollection[colName] ?? [];
    const chunks = chunkArray(ids, RESET_CHUNK_SIZE);
    for (let idx = 0; idx < chunks.length; idx++) {
      const chunkKey = `del:${colName}:${idx}`;
      if (completedChunks.has(chunkKey)) continue;
      const chunk = chunks[idx];
      try {
        const batch = writeBatch(db);
        for (const id of chunk) {
          batch.delete(doc(db, colName, id));
        }
        await batch.commit();
        deletedCounts[colName] = (deletedCounts[colName] ?? 0) + chunk.length;
        completedChunks.add(chunkKey);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Batch delete failed';
        failedChunks.push({ collection: colName, error: message });
      }
      doneOps += chunk.length;
      reportProgress(`Deleting ${colName} (${doneOps}/${totalOps})`);
    }
  }

  // 3. Archive invoice-referenced docs as Inactive instead of deleting
  const nowIso = new Date().toISOString();
  for (const [colName, ids] of Object.entries(archiveByCollection)) {
    const chunks = chunkArray(ids, RESET_CHUNK_SIZE);
    for (let idx = 0; idx < chunks.length; idx++) {
      const chunkKey = `arch:${colName}:${idx}`;
      if (completedChunks.has(chunkKey)) continue;
      const chunk = chunks[idx];
      try {
        const batch = writeBatch(db);
        for (const id of chunk) {
          batch.set(
            doc(db, colName, id),
            {
              status: 'inactive',
              isActive: false,
              archivedByResetAt: nowIso,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
        await batch.commit();
        archivedCounts[colName] = (archivedCounts[colName] ?? 0) + chunk.length;
        completedChunks.add(chunkKey);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Batch archive failed';
        failedChunks.push({ collection: colName, error: message });
      }
      doneOps += chunk.length;
      reportProgress(`Archiving invoice-linked ${colName} (${doneOps}/${totalOps})`);
    }
  }

  const interrupted = failedChunks.length > 0;
  if (!interrupted) {
    clearSavedResumeState();
  }

  const totalDeleted = Object.values(deletedCounts).reduce((s, n) => s + n, 0);
  const totalArchived = Object.values(archivedCounts).reduce((s, n) => s + n, 0);
  const totalKept = Object.values(keptCounts).reduce((s, n) => s + n, 0);
  const selectedCategories = (Object.keys(selection) as ResetCategoryKey[]).filter((k) => Boolean(selection[k]));

  const report: ResetRunReport = {
    startedAt,
    completedAt: new Date().toISOString(),
    actorUid,
    selectedCategories,
    deletedCounts,
    archivedCounts,
    unlinkedCounts,
    keptCounts,
    blockedItems,
    failedChunks,
    totalDeleted,
    totalArchived,
    totalKept,
    interrupted,
  };

  try {
    await writeAuditLog({
      userId: actorUid,
      action: 'DATA_RESET_EXECUTED',
      entity: 'settings',
      entityId: 'resetMode',
      after: {
        selectedCategories,
        deletedCounts,
        archivedCounts,
        unlinkedCounts,
        keptCounts,
        totalDeleted,
        totalArchived,
        totalKept,
        failedChunkCount: failedChunks.length,
        interrupted,
      },
    });
  } catch {
    // Do not mask completion report if audit write fails offline
  }

  return report;
}
