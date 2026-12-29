import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  EMPTY_RESET_MODE,
  PROTECTED_COLLECTIONS,
  RESET_CATEGORIES,
  RESET_CONFIRM_PHRASE,
  RESET_UNLOCK_PHRASE,
  computeResetImpactPreview,
  createEmptyResetDataset,
  expandSelectionWithDependants,
  getCategoryLiveCounts,
  isResetModeActive,
  type ResetDataset,
} from '../../lib/resetCentre';
import {
  clearSavedResumeState,
  disableResetMode,
  downloadResetBackupWorkbook,
  enableResetMode,
  executeDataReset,
  getResetModeSettings,
  loadResetDataset,
  loadSavedResumeState,
  lockGoLive,
  unlockGoLive,
} from '../../services/resetCentre.service';
import type {
  ResetCategoryKey,
  ResetModeSettings,
  ResetProgress,
  ResetResumeState,
  ResetRunReport,
  ResetSelection,
} from '../../types/resetCentre';

function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return '00:00';
  const totalSec = Math.floor(msRemaining / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const DataResetCentrePanel: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const isSuperAdmin =
    userProfile?.orgType === 'platform' && userProfile?.role === 'SUPER_ADMIN';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [modeBusy, setModeBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [running, setRunning] = useState(false);

  const [resetMode, setResetMode] = useState<ResetModeSettings>(EMPTY_RESET_MODE);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [dataset, setDataset] = useState<ResetDataset>(() => createEmptyResetDataset());
  const [selection, setSelection] = useState<ResetSelection>({});
  const [unlinkEmployeesFromZones, setUnlinkEmployeesFromZones] = useState(false);

  const [confirmText, setConfirmText] = useState('');
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);
  const [unlockText, setUnlockText] = useState('');

  const [progress, setProgress] = useState<ResetProgress | null>(null);
  const [resumeState, setResumeState] = useState<ResetResumeState | null>(() => loadSavedResumeState());
  const [report, setReport] = useState<ResetRunReport | null>(null);

  const loadAll = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const [modeCfg, ds] = await Promise.all([getResetModeSettings(), loadResetDataset()]);
      setResetMode(modeCfg);
      setDataset(ds);
      setResumeState(loadSavedResumeState());
    } catch (err) {
      showToast({
        title: 'Failed to load Reset Centre data',
        description: err instanceof Error ? err.message : 'Please retry.',
        variant: 'error',
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    void loadAll(false);
  }, [isSuperAdmin, loadAll]);

  // Countdown tick while Reset mode is enabled
  useEffect(() => {
    if (!resetMode.enabledUntilMs) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [resetMode.enabledUntilMs]);

  const modeActive = isResetModeActive(resetMode, nowMs);
  const remainingMs = resetMode.enabledUntilMs ? Math.max(0, resetMode.enabledUntilMs - nowMs) : 0;

  const liveCounts = useMemo(() => getCategoryLiveCounts(dataset), [dataset]);
  const impact = useMemo(
    () => computeResetImpactPreview(selection, dataset, { unlinkEmployeesFromZones }),
    [selection, dataset, unlinkEmployeesFromZones]
  );

  const selectedKeys = useMemo(
    () => (Object.keys(selection) as ResetCategoryKey[]).filter((k) => Boolean(selection[k])),
    [selection]
  );

  const toggleCategory = (key: ResetCategoryKey) => {
    setSelection((prev) => ({ ...prev, [key]: !prev[key] }));
    setReport(null);
  };

  const handleSelectDependants = () => {
    const expanded = expandSelectionWithDependants(selection, dataset);
    setSelection(expanded);
    showToast({
      title: 'Dependant categories selected',
      description: 'Impact preview updated to include required dependants.',
      variant: 'info',
    });
  };

  const handleToggleResetMode = async () => {
    if (!userProfile?.uid) return;
    setModeBusy(true);
    try {
      if (modeActive) {
        const next = await disableResetMode(userProfile.uid);
        setResetMode(next);
        showToast({ title: 'Reset mode turned OFF', description: 'Deletes are now blocked by Firestore rules.', variant: 'info' });
      } else {
        const next = await enableResetMode(userProfile.uid, userProfile.email);
        setResetMode(next);
        setNowMs(Date.now());
        showToast({ title: 'Reset mode ON for 30 minutes', description: 'Only Super Admin can delete resettable records until timer expires.', variant: 'success' });
      }
    } catch (err) {
      showToast({
        title: 'Could not change Reset mode',
        description: err instanceof Error ? err.message : 'Please try again.',
        variant: 'error',
      });
    } finally {
      setModeBusy(false);
    }
  };

  const handleLockGoLive = async () => {
    if (!userProfile?.uid) return;
    setModeBusy(true);
    try {
      const next = await lockGoLive(userProfile.uid);
      setResetMode(next);
      showToast({
        title: 'Go-live lock enabled',
        description: 'Reset mode is permanently disabled until unlocked with typed confirmation.',
        variant: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Could not lock Go-live',
        description: err instanceof Error ? err.message : 'Please try again.',
        variant: 'error',
      });
    } finally {
      setModeBusy(false);
    }
  };

  const handleUnlockGoLive = async () => {
    if (!userProfile?.uid) return;
    setModeBusy(true);
    try {
      const next = await unlockGoLive(userProfile.uid, unlockText);
      setResetMode(next);
      setUnlockModalOpen(false);
      setUnlockText('');
      showToast({
        title: 'Go-live lock removed',
        description: 'Reset mode can now be enabled for a 30-minute window.',
        variant: 'info',
      });
    } catch (err) {
      showToast({
        title: 'Unlock rejected',
        description: err instanceof Error ? err.message : `Type ${RESET_UNLOCK_PHRASE} exactly.`,
        variant: 'error',
      });
    } finally {
      setModeBusy(false);
    }
  };

  const handleDownloadBackup = async () => {
    setBackupBusy(true);
    try {
      const res = await downloadResetBackupWorkbook(dataset, impact);
      showToast({
        title: 'Backup downloaded',
        description: `${res.fileName} (${res.sheetCount} sheets, ${res.rowCount} rows).`,
        variant: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Backup export failed',
        description: err instanceof Error ? err.message : 'Please try again.',
        variant: 'error',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleExecuteReset = async (resume = false) => {
    if (!userProfile?.uid) return;
    setRunning(true);
    setProgress({ phase: 'Preparing reset chunks…', done: 0, total: 1, pct: 0 });
    setReport(null);
    try {
      const runReport = await executeDataReset({
        actorUid: userProfile.uid,
        selection: resume && resumeState ? resumeState.selection : selection,
        impact,
        confirmationText: resume ? RESET_CONFIRM_PHRASE : confirmText,
        resumeFrom: resume ? resumeState : null,
        onProgress: setProgress,
      });
      setReport(runReport);
      setConfirmText('');
      setResumeState(loadSavedResumeState());
      await loadAll(true);
      const firstError = runReport.failedChunks[0]
        ? `${runReport.failedChunks[0].collection}: ${runReport.failedChunks[0].error}`
        : '';
      showToast({
        title: runReport.interrupted
          ? 'Reset paused with errors'
          : runReport.totalDeleted === 0 && runReport.totalKept > 0
          ? 'Nothing deleted — records kept'
          : runReport.totalKept > 0
          ? 'Partial reset complete'
          : 'Data reset complete',
        description: runReport.interrupted
          ? `${firstError} (Deleted ${runReport.totalDeleted}, kept ${runReport.totalKept}).`
          : `Deleted ${runReport.totalDeleted}, archived ${runReport.totalArchived}, kept ${runReport.totalKept}${
              runReport.unlinkedCounts?.employees ? `, unlinked ${runReport.unlinkedCounts.employees} employee(s)` : ''
            }.`,
        variant: runReport.interrupted
          ? 'error'
          : runReport.totalKept > 0
          ? 'info'
          : 'success',
      });
    } catch (err) {
      showToast({
        title: 'Data reset blocked',
        description: err instanceof Error ? err.message : 'Please check Reset mode and confirmation.',
        variant: 'error',
      });
    } finally {
      setRunning(false);
    }
  };

  const handleDiscardResume = () => {
    clearSavedResumeState();
    setResumeState(null);
  };

  if (!isSuperAdmin) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800">
        Only Platform <strong>Super Admin</strong> users can access the Data Reset Centre.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Permanent delete warning banner */}
      <div className="flex items-start gap-3 rounded-xl border border-red-300 bg-red-50 p-4 text-red-900">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
        <div className="space-y-1 text-xs">
          <p className="text-sm font-bold text-red-900">
            Danger Zone — Deletes Are Permanent
          </p>
          <p>
            Records deleted from the Data Reset Centre cannot be recovered inside FleetOps. Always review the impact preview, check blocked items, and click <strong>Download backup first</strong> before executing. Users, audit logs, billing settings, invoices, credit/debit notes, and billing locks are permanently protected and can never be deleted here.
          </p>
        </div>
      </div>

      {/* Safety Locks Card */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {modeActive ? (
                <Unlock className="h-4 w-4 text-amber-600" />
              ) : (
                <Lock className="h-4 w-4 text-slate-500" />
              )}
              <h3 className="text-sm font-semibold text-slate-900">Reset Mode (30-min Safety Window)</h3>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                resetMode.goLiveLocked
                  ? 'bg-slate-200 text-slate-700'
                  : modeActive
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {resetMode.goLiveLocked ? 'LOCKED' : modeActive ? `ON · ${formatCountdown(remainingMs)}` : 'OFF (Protected)'}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Firestore rules deny deletes across all resettable collections unless Reset mode is ON and unexpired for a Super Admin.
          </p>
          <button
            type="button"
            disabled={modeBusy || resetMode.goLiveLocked}
            onClick={() => void handleToggleResetMode()}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
              modeActive
                ? 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                : 'bg-amber-600 text-white hover:bg-amber-700'
            }`}
          >
            {modeActive ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
            {modeActive ? 'Turn Reset Mode OFF Now' : 'Enable Reset Mode (30 min)'}
          </button>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className={`h-4 w-4 ${resetMode.goLiveLocked ? 'text-emerald-600' : 'text-slate-500'}`} />
              <h3 className="text-sm font-semibold text-slate-900">Go-Live Lock</h3>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                resetMode.goLiveLocked ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
              }`}
            >
              {resetMode.goLiveLocked ? 'Go-Live Locked' : 'Unlocked'}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Turn this ON when FleetOps goes live. While locked, Reset mode cannot be enabled without typing <strong>{RESET_UNLOCK_PHRASE}</strong>.
          </p>
          {resetMode.goLiveLocked ? (
            <button
              type="button"
              disabled={modeBusy}
              onClick={() => setUnlockModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <Unlock className="h-3.5 w-3.5" />
              Unlock Go-Live Lock…
            </button>
          ) : (
            <button
              type="button"
              disabled={modeBusy}
              onClick={() => void handleLockGoLive()}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Lock className="h-3.5 w-3.5" />
              Lock for Go-Live
            </button>
          )}
        </div>
      </div>

      {unlockModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-xl">
            <h4 className="text-sm font-bold text-slate-900">Unlock Go-Live Lock</h4>
            <p className="text-xs text-slate-600">
              This allows Reset mode to be turned on again. Type <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-semibold">{RESET_UNLOCK_PHRASE}</code> to confirm.
            </p>
            <input
              type="text"
              value={unlockText}
              onChange={(e) => setUnlockText(e.target.value)}
              placeholder={`Type ${RESET_UNLOCK_PHRASE}`}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setUnlockModalOpen(false);
                  setUnlockText('');
                }}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={modeBusy || unlockText.trim() !== RESET_UNLOCK_PHRASE}
                onClick={() => void handleUnlockGoLive()}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                Confirm Unlock
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Resume banner if an interrupted run exists */}
      {resumeState && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <p className="font-semibold">Previous reset run can be resumed</p>
              <p className="text-amber-800">
                Started {new Date(resumeState.startedAt).toLocaleString()} · Completed {resumeState.doneOps} / {resumeState.totalOps} operations.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={running || !modeActive}
              onClick={() => void handleExecuteReset(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              Resume Reset
            </button>
            <button
              type="button"
              disabled={running}
              onClick={handleDiscardResume}
              className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-medium text-amber-900 hover:bg-amber-100"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {/* Category Selection Grid */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">1. Choose What to Delete</h3>
            <p className="text-xs text-slate-500">
              Select only the categories you want reset. Unselected data is left untouched.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelection({ demoData: true })}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Select demo data only
            </button>
            <button
              type="button"
              onClick={() => setSelection({})}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Clear selection
            </button>
            <button
              type="button"
              disabled={refreshing || loading}
              onClick={() => void loadAll(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh counts
            </button>
          </div>
        </div>

        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading live record counts…</div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {RESET_CATEGORIES.map((cat) => {
              const checked = Boolean(selection[cat.key]);
              const count = liveCounts[cat.key] ?? 0;
              return (
                <label
                  key={cat.key}
                  className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${
                    checked
                      ? 'border-red-300 bg-red-50/60'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleCategory(cat.key)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-red-600 focus:ring-red-500"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">{cat.label}</span>
                      <span className="shrink-0 rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 tabular-nums">
                        {count.toLocaleString()}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">{cat.description}</p>
                  </div>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {/* Impact Preview & Actions */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">2. Impact Preview</h3>
            <p className="text-xs text-slate-500">
              {selectedKeys.length === 0
                ? 'Tick one or more categories above to preview exact delete, archive, and kept counts.'
                : `${impact.totalToDelete.toLocaleString()} to delete · ${impact.totalToArchive.toLocaleString()} to archive (Inactive) · ${impact.totalKept.toLocaleString()} kept`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {impact.suggestedDependants.length > 0 && (
              <button
                type="button"
                onClick={handleSelectDependants}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                Select dependants automatically ({impact.suggestedDependants.length})
              </button>
            )}
            <button
              type="button"
              disabled={backupBusy || (impact.totalToDelete === 0 && impact.totalToArchive === 0)}
              onClick={() => void handleDownloadBackup()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {backupBusy ? 'Preparing Excel…' : 'Download backup first'}
            </button>
          </div>
        </div>

        {selection.zones &&
          (unlinkEmployeesFromZones ||
            impact.rows.some((r) => r.collection === 'zones' && r.keptIds.length > 0)) && (
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <div className="space-y-1">
                <p className="font-semibold">
                  Some zones are still referenced by active records (employees, rosters, rate cards, or trips).
                </p>
                <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-amber-900">
                  <input
                    type="checkbox"
                    checked={unlinkEmployeesFromZones}
                    onChange={(e) => setUnlinkEmployeesFromZones(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-amber-400 text-amber-600"
                  />
                  <span>
                    Clear <code className="font-mono">zoneId</code> on active employees (keeps all employees intact) so zones only referenced by employees can be deleted.
                  </span>
                </label>
              </div>
            </div>
          )}

        {impact.rows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <th className="py-2 pr-3">Collection</th>
                  <th className="py-2 pr-3 text-right">To Delete</th>
                  <th className="py-2 pr-3 text-right">Archive (Inactive)</th>
                  <th className="py-2 pr-3 text-right">Kept</th>
                  <th className="py-2">Blockers / Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {impact.rows.map((row) => (
                  <tr key={`${row.category}_${row.collection}`}>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-slate-900">{row.label}</div>
                      <div className="font-mono text-[10px] text-slate-400">{row.collection}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold text-red-700 tabular-nums">
                      {row.toDeleteIds.length.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold text-amber-700 tabular-nums">
                      {row.toArchiveIds.length.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold text-slate-700 tabular-nums">
                      {row.keptIds.length.toLocaleString()}
                    </td>
                    <td className="py-2.5 text-[11px] text-slate-600">
                      {row.blockers.length > 0 ? (
                        <ul className="list-disc space-y-0.5 pl-4">
                          {row.blockers.map((b, i) => (
                            <li key={i}>{b}</li>
                          ))}
                        </ul>
                      ) : (
                        <span className="text-emerald-700">No blockers</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="py-4 text-center text-xs text-slate-400">No categories selected yet.</p>
        )}
      </div>

      {/* Execute Confirmation & Progress */}
      <div className="rounded-xl border border-red-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="w-full max-w-sm space-y-1.5">
            <label className="block text-xs font-semibold text-slate-900">
              3. Type <code className="rounded bg-red-50 px-1.5 py-0.5 font-mono text-red-700">{RESET_CONFIRM_PHRASE}</code> to execute permanent delete
            </label>
            <input
              type="text"
              disabled={running || !modeActive}
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={`Type ${RESET_CONFIRM_PHRASE}`}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs disabled:bg-slate-100"
            />
            {!modeActive && (
              <p className="text-[11px] text-amber-700">
                {resetMode.goLiveLocked
                  ? 'Blocked: Go-live lock is ON.'
                  : 'Enable Reset mode (30 min) above before running a reset.'}
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={
              running ||
              !modeActive ||
              confirmText.trim() !== RESET_CONFIRM_PHRASE ||
              (impact.totalToDelete === 0 && impact.totalToArchive === 0)
            }
            onClick={() => void handleExecuteReset(false)}
            className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            {running ? 'Resetting…' : 'Execute Permanent Reset'}
          </button>
        </div>

        {progress && (
          <div className="space-y-1.5 pt-2">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-700">
              <span>{progress.phase}</span>
              <span className="tabular-nums">{progress.pct}%</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-red-600 transition-all duration-200"
                style={{ width: `${progress.pct}%` }}
              />
            </div>
          </div>
        )}

        {report && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              {report.interrupted ? (
                <AlertTriangle className="h-4 w-4 text-amber-600" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              )}
              <span>
                Final Report — Deleted: {report.totalDeleted} · Archived (Inactive): {report.totalArchived} · Kept: {report.totalKept}
              </span>
            </div>
            {Object.keys(report.deletedCounts).length > 0 && (
              <p className="text-[11px] text-slate-600">
                <strong>Deleted:</strong>{' '}
                {Object.entries(report.deletedCounts)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(', ')}
              </p>
            )}
            {Object.keys(report.archivedCounts).length > 0 && (
              <p className="text-[11px] text-amber-800">
                <strong>Archived Inactive:</strong>{' '}
                {Object.entries(report.archivedCounts)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(', ')}
              </p>
            )}
            {report.unlinkedCounts && Object.keys(report.unlinkedCounts).length > 0 && (
              <p className="text-[11px] text-sky-800">
                <strong>Unlinked (kept intact):</strong>{' '}
                {Object.entries(report.unlinkedCounts)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(', ')}
              </p>
            )}
            {Object.keys(report.keptCounts).length > 0 && (
              <p className="text-[11px] text-slate-600">
                <strong>Kept:</strong>{' '}
                {Object.entries(report.keptCounts)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(', ')}
              </p>
            )}
            {report.failedChunks.length > 0 && (
              <ul className="list-disc pl-4 text-[11px] text-red-700">
                {report.failedChunks.map((f, idx) => (
                  <li key={idx}>
                    {f.collection}: {f.error}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Permanently Protected Collections (Read-Only) */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Lock className="h-4 w-4 text-slate-600" />
          <h3 className="text-sm font-semibold text-slate-900">Permanently Protected (Never Resettable)</h3>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {PROTECTED_COLLECTIONS.map((p) => (
            <div key={p.collection} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px]">
              <div className="font-semibold text-slate-800">{p.label}</div>
              <div className="font-mono text-[10px] text-slate-400">{p.collection}</div>
              <p className="mt-0.5 text-slate-500">{p.reason}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
