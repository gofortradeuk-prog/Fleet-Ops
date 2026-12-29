export type ResetCategoryKey =
  | 'rosters'
  | 'employees'
  | 'sites'
  | 'zones'
  | 'shifts'
  | 'vehicleTypes'
  | 'vehicles'
  | 'drivers'
  | 'guards'
  | 'vendors'
  | 'rateCards'
  | 'unbilledTrips'
  | 'unbilledTaxi'
  | 'operationalLogs'
  | 'demoData'
  | 'clients';

export type ResetSelection = Partial<Record<ResetCategoryKey, boolean>>;

export interface ResetModeSettings {
  /** ISO string serialized from Firestore Timestamp for safe UI countdown & tests. */
  enabledUntil: string | null;
  enabledUntilMs: number | null;
  enabledBy: string | null;
  enabledByEmail: string | null;
  goLiveLocked: boolean;
  goLiveLockedAt: string | null;
  goLiveLockedBy: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface ResetCategoryMeta {
  key: ResetCategoryKey;
  label: string;
  description: string;
  collections: string[];
  /** Categories that logically depend on this one (shown in UI hints). */
  dependantCategories: ResetCategoryKey[];
}

export interface ProtectedCollectionMeta {
  collection: string;
  label: string;
  reason: string;
}

export interface ResetImpactRow {
  category: ResetCategoryKey;
  collection: string;
  label: string;
  totalCount: number;
  toDeleteIds: string[];
  toArchiveIds: string[];
  keptIds: string[];
  blockers: string[];
  dependantCategories: ResetCategoryKey[];
}

export interface ResetImpactOptions {
  /** When true, clears zoneId on employees instead of blocking zone deletion (employees are kept). */
  unlinkEmployeesFromZones?: boolean;
}

export interface ResetImpactPreview {
  rows: ResetImpactRow[];
  totalToDelete: number;
  totalToArchive: number;
  totalKept: number;
  totalBlocked: number;
  hasBlockers: boolean;
  suggestedDependants: ResetCategoryKey[];
  /** Grouped document IDs keyed by actual Firestore collection name for chunked execution & backup. */
  deleteByCollection: Record<string, string[]>;
  archiveByCollection: Record<string, string[]>;
  /** Employees whose zoneId should be cleared (not deleted) before deleting selected zones. */
  unlinkEmployeeIdsForZones: string[];
  /** Extra subcollection parent IDs to sweep before deleting parent docs. */
  subcollectionsToSweep: {
    tripIdsForEvents: string[];
    archiveIdsForChunks: string[];
  };
}

export interface ResetResumeState {
  id: string;
  startedAt: string;
  actorUid: string;
  selection: ResetSelection;
  /** Completed chunk keys (e.g. "vehicles:0") so resume skips already-deleted chunks. */
  completedChunks: string[];
  /** Remaining docs by collection (only persisted IDs, lightweight). */
  deleteByCollection: Record<string, string[]>;
  archiveByCollection: Record<string, string[]>;
  subcollectionsToSweep: {
    tripIdsForEvents: string[];
    archiveIdsForChunks: string[];
  };
  deletedCounts: Record<string, number>;
  archivedCounts: Record<string, number>;
  totalOps: number;
  doneOps: number;
}

export interface ResetProgress {
  phase: string;
  done: number;
  total: number;
  pct: number;
}

export interface ResetRunReport {
  startedAt: string;
  completedAt: string;
  actorUid: string;
  selectedCategories: ResetCategoryKey[];
  deletedCounts: Record<string, number>;
  archivedCounts: Record<string, number>;
  unlinkedCounts?: Record<string, number>;
  keptCounts: Record<string, number>;
  blockedItems: Array<{ collection: string; reason: string }>;
  failedChunks: Array<{ collection: string; error: string }>;
  totalDeleted: number;
  totalArchived: number;
  totalKept: number;
  interrupted: boolean;
}
