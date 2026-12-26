import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  computeSafeDeleteImpact,
  executeSafeDeleteMasterData,
} from '../../services/masterDataManager.service';
import type {
  SafeDeleteImpactPreview,
  SafeDeleteProgress,
  SafeDeleteResult,
  SafeDeleteScope,
} from '../../types/masterData';

interface SafeDeleteModalProps {
  open: boolean;
  actorUid: string;
  scope: SafeDeleteScope | null;
  title: string;
  subtitle?: string;
  onClose: () => void;
  onCompleted: (result: SafeDeleteResult, scope: SafeDeleteScope) => void;
}

export const SafeDeleteModal: React.FC<SafeDeleteModalProps> = ({
  open,
  actorUid,
  scope,
  title,
  subtitle,
  onClose,
  onCompleted,
}) => {
  const [loading, setLoading] = useState(false);
  const [impact, setImpact] = useState<SafeDeleteImpactPreview | null>(null);
  const [loadError, setLoadError] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [deleteTestArchives, setDeleteTestArchives] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<SafeDeleteProgress | null>(null);
  const [result, setResult] = useState<SafeDeleteResult | null>(null);

  const loadImpact = async (activeScope: SafeDeleteScope) => {
    setLoading(true);
    setLoadError('');
    setImpact(null);
    setResult(null);
    setConfirmText('');
    setProgress(null);
    try {
      const preview = await computeSafeDeleteImpact(activeScope);
      setImpact(preview);
      setDeleteTestArchives(preview.hasDummyBatch);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to compute impact preview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && scope) {
      void loadImpact(scope);
    }
  }, [open, scope]);

  if (!open || !scope) return null;

  const handleConfirmDelete = async () => {
    if (!impact || confirmText !== 'DELETE' || running) return;
    setRunning(true);
    setProgress({ phase: 'Starting safe delete…', done: 0, total: 1, pct: 2 });
    try {
      const res = await executeSafeDeleteMasterData({
        actorUid,
        impact,
        deleteTestArchives,
        onProgress: setProgress,
      });
      setResult(res);
      if (res.failedChunks === 0) {
        onCompleted(res, scope);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Safe delete failed unexpectedly.');
    } finally {
      setRunning(false);
    }
  };

  const handleRetry = () => {
    if (!scope) return;
    void loadImpact(scope);
  };

  const canDelete = Boolean(impact && confirmText === 'DELETE' && !running && !loading);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
              <Trash2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">{title}</h2>
              {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-xs">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 gap-2 text-slate-600">
              <Loader2 className="h-6 w-6 animate-spin text-teal-600" />
              <p className="font-medium">Scanning employees, duties, rosters, trips, zones, and shifts…</p>
            </div>
          ) : loadError ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-rose-800 space-y-2">
              <p className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4" />
                {loadError}
              </p>
              <button
                type="button"
                onClick={handleRetry}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry scan
              </button>
            </div>
          ) : result ? (
            <div className="space-y-4">
              {result.failedChunks === 0 ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-1">
                  <div className="flex items-center gap-2 font-bold text-emerald-900 text-sm">
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                    Safe delete completed
                  </div>
                  <p className="text-emerald-800">
                    Audit log written. Operational history, published rosters, trips, invoices, and master setups remain intact.
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-amber-900 text-sm">
                    <AlertTriangle className="h-5 w-5 text-amber-600" />
                    Completed with {result.failedChunks} interrupted chunk(s)
                  </div>
                  <p className="text-amber-800">
                    {result.errors[0] ?? 'Some batches could not commit. Safe retry will only process remaining records.'}
                  </p>
                  <button
                    type="button"
                    onClick={handleRetry}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Safe Retry Remaining
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-slate-500">Employees deleted</p>
                  <p className="text-base font-bold text-slate-900 tabular-nums">{result.deletedEmployees}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-slate-500">Employees archived</p>
                  <p className="text-base font-bold text-amber-700 tabular-nums">{result.archivedEmployees}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-slate-500">Duty rows deleted</p>
                  <p className="text-base font-bold text-slate-900 tabular-nums">{result.deletedDuties}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-slate-500">Draft rosters deleted</p>
                  <p className="text-base font-bold text-slate-900 tabular-nums">{result.deletedDraftRosters}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-slate-500">Zones removed / kept</p>
                  <p className="text-base font-bold text-slate-900 tabular-nums">
                    {result.removedZones} / {result.keptZones}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-slate-500">Shifts removed / kept</p>
                  <p className="text-base font-bold text-slate-900 tabular-nums">
                    {result.removedShifts} / {result.keptShifts}
                  </p>
                </div>
              </div>
              {result.deletedTestArchives > 0 && (
                <p className="text-slate-600">
                  Test archives removed: <strong>{result.deletedTestArchives}</strong>
                </p>
              )}
            </div>
          ) : impact ? (
            <>
              {/* Impact summary counts */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-lg border border-rose-200 bg-rose-50/60 p-3">
                  <p className="text-rose-700 font-medium">Employees to delete</p>
                  <p className="text-lg font-bold text-rose-900 tabular-nums">
                    {impact.employeesToDeleteIds.length}
                  </p>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                  <p className="text-amber-700 font-medium">To archive (in history)</p>
                  <p className="text-lg font-bold text-amber-900 tabular-nums">
                    {impact.employeesToArchive.length}
                  </p>
                </div>
                <div className="rounded-lg border border-rose-200 bg-rose-50/60 p-3">
                  <p className="text-rose-700 font-medium">Duty rows</p>
                  <p className="text-lg font-bold text-rose-900 tabular-nums">
                    {impact.dutyIdsToDelete.length}
                  </p>
                </div>
                <div className="rounded-lg border border-rose-200 bg-rose-50/60 p-3">
                  <p className="text-rose-700 font-medium">Draft rosters</p>
                  <p className="text-lg font-bold text-rose-900 tabular-nums">
                    {impact.draftRosterIdsToDelete.length}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <p className="font-semibold text-slate-800">Auto-created Zones</p>
                  <p className="text-slate-600">
                    <strong className="text-rose-700">{impact.zonesToRemove.length}</strong> unused will be removed ·{' '}
                    <strong className="text-emerald-700">{impact.zonesKept.length}</strong> kept
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <p className="font-semibold text-slate-800">Auto-created Shifts</p>
                  <p className="text-slate-600">
                    <strong className="text-rose-700">{impact.shiftsToRemove.length}</strong> unused will be removed ·{' '}
                    <strong className="text-emerald-700">{impact.shiftsKept.length}</strong> kept
                  </p>
                </div>
              </div>

              {/* Protected & kept notice */}
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 space-y-1.5">
                <p className="font-semibold text-emerald-900 flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" />
                  Protected records (never deleted)
                </p>
                <p className="text-emerald-800">
                  Clients, sites, vendors, sub-vendors, vehicles, drivers, guards, rate cards, billing runs,
                  invoices ({impact.invoicesKeptCount} linked), cab deductions, taxi deployments, audit logs,
                  published/completed rosters ({impact.publishedRostersKeptCount} kept), and trips ({impact.tripsKeptCount} kept).
                </p>
              </div>

              {/* Detailed KEPT / ARCHIVED lists */}
              {(impact.employeesToArchive.length > 0 ||
                impact.zonesKept.length > 0 ||
                impact.shiftsKept.length > 0) && (
                <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                  {impact.employeesToArchive.map((item) => (
                    <div key={`emp_${item.id}`} className="px-3 py-2 bg-amber-50/40">
                      <span className="font-semibold text-amber-900">Archive: {item.label}</span>
                      <span className="block text-[11px] text-amber-800">{item.reason}</span>
                    </div>
                  ))}
                  {impact.zonesKept.map((item) => (
                    <div key={`zone_${item.id}`} className="px-3 py-2">
                      <span className="font-semibold text-slate-800">Keep Zone: {item.label}</span>
                      <span className="block text-[11px] text-slate-500">{item.reason}</span>
                    </div>
                  ))}
                  {impact.shiftsKept.map((item) => (
                    <div key={`shift_${item.id}`} className="px-3 py-2">
                      <span className="font-semibold text-slate-800">Keep Shift: {item.label}</span>
                      <span className="block text-[11px] text-slate-500">{item.reason}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Optional test archives toggle */}
              <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deleteTestArchives}
                  onChange={(e) => setDeleteTestArchives(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <strong className="text-slate-900">Also delete test archives</strong>
                  <span className="block text-[11px] text-slate-500">
                    Deletes only snapshot archives flagged with isDummy = true. Real archives are never deleted.
                    {impact.testArchivesCheckSkipped
                      ? ' (No rosterArchives collection available yet.)'
                      : ` (${impact.testArchiveIdsAvailable.length} dummy snapshot(s) found.)`}
                  </span>
                </span>
              </label>

              {/* Progress bar */}
              {running && progress && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 space-y-1.5">
                  <div className="flex items-center justify-between font-semibold text-rose-900">
                    <span className="flex items-center gap-1.5">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {progress.phase}
                    </span>
                    <span className="tabular-nums">{progress.pct}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-rose-100">
                    <div
                      className="h-full rounded-full bg-rose-600 transition-all duration-200"
                      style={{ width: `${progress.pct}%` }}
                    />
                  </div>
                </div>
              )}

              {/* DELETE confirmation input */}
              {!running && (
                <div className="space-y-1.5 pt-1">
                  <label className="block font-semibold text-slate-800">
                    Type <span className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-rose-800">DELETE</span> to confirm:
                  </label>
                  <input
                    type="text"
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    placeholder="DELETE"
                    className="w-full max-w-xs rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-rose-500 focus:outline-none focus:ring-1 focus:ring-rose-500"
                  />
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {result && result.failedChunks === 0 ? 'Done' : 'Cancel'}
          </button>
          {!result && (
            <button
              type="button"
              disabled={!canDelete}
              onClick={() => void handleConfirmDelete()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {running ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Deleting…
                </>
              ) : (
                <>
                  <Trash2 className="h-3.5 w-3.5" />
                  Confirm Safe Delete
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
