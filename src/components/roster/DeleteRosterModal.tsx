import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Lock, Loader2, RefreshCw, Trash2, X } from 'lucide-react';
import {
  ROSTER_DELETE_COLLECTIONS_TOUCHED,
  evaluateRosterDeleteEligibility,
  type RosterDeleteEligibility,
} from '../../lib/rosterDelete';
import {
  checkRosterDeleteEligibility,
  deleteRostersBatch,
  type RosterDeleteResult,
} from '../../services/roster.service';
import type { ClientRecord } from '../../types/auth';
import type { SiteRecord } from '../../types/masters';
import type { RosterRecord } from '../../types/roster';

export type DeleteRosterModalMode = 'single' | 'recreate' | 'selected' | 'date';

interface DeleteRosterModalProps {
  open: boolean;
  mode: DeleteRosterModalMode;
  actorUid: string;
  allRosters: RosterRecord[];
  initialRosters: RosterRecord[];
  clients: ClientRecord[];
  sites: SiteRecord[];
  defaultDate?: string;
  defaultClientId?: string;
  onClose: () => void;
  onEditWithReason?: (roster: RosterRecord) => void;
  onDeleted: (payload: {
    mode: DeleteRosterModalMode;
    deleted: RosterDeleteResult[];
    blocked: Array<{ rosterId: string; label: string; reason: string }>;
    recreateSourceRoster?: RosterRecord | null;
  }) => void;
}

export const DeleteRosterModal: React.FC<DeleteRosterModalProps> = ({
  open,
  mode,
  actorUid,
  allRosters,
  initialRosters,
  clients,
  sites,
  defaultDate = '',
  defaultClientId = '',
  onClose,
  onEditWithReason,
  onDeleted,
}) => {
  const [dateFilter, setDateFilter] = useState(defaultDate || new Date().toISOString().slice(0, 10));
  const [clientFilter, setClientFilter] = useState(defaultClientId);
  const [siteFilter, setSiteFilter] = useState('');
  const [directionFilter, setDirectionFilter] = useState<'ALL' | 'PICKUP' | 'DROP'>('ALL');
  const [reason, setReason] = useState('');
  const [checking, setChecking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [eligibilityById, setEligibilityById] = useState<Record<string, RosterDeleteEligibility>>({});

  const siteNamesById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const s of sites) map[s.id] = s.name;
    return map;
  }, [sites]);

  const clientNamesById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of clients) map[c.id] = c.name || c.code;
    return map;
  }, [clients]);

  useEffect(() => {
    if (!open) return;
    setReason('');
    setErrorMsg('');
    setDateFilter(defaultDate || initialRosters[0]?.date || new Date().toISOString().slice(0, 10));
    setClientFilter(defaultClientId);
    setSiteFilter('');
    setDirectionFilter('ALL');
  }, [open, mode, defaultDate, defaultClientId, initialRosters]);

  const targetRosters = useMemo(() => {
    if (mode !== 'date') return initialRosters;
    return allRosters.filter((r) => {
      if (dateFilter && r.date !== dateFilter) return false;
      if (clientFilter && r.clientId !== clientFilter) return false;
      if (siteFilter && r.siteId !== siteFilter) return false;
      if (directionFilter !== 'ALL' && r.direction !== directionFilter) return false;
      return true;
    });
  }, [mode, initialRosters, allRosters, dateFilter, clientFilter, siteFilter, directionFilter]);

  const availableSites = useMemo(() => {
    return sites.filter((s) => !clientFilter || s.clientId === clientFilter);
  }, [sites, clientFilter]);

  // Run fresh eligibility check whenever targetRosters changes
  useEffect(() => {
    if (!open) return;
    if (targetRosters.length === 0) {
      setEligibilityById({});
      return;
    }
    let active = true;
    setChecking(true);
    setErrorMsg('');
    Promise.all(
      targetRosters.map(async (r) => {
        try {
          const el = await checkRosterDeleteEligibility(r);
          return [r.id, el] as const;
        } catch {
          return [r.id, evaluateRosterDeleteEligibility(r, [])] as const;
        }
      })
    )
      .then((entries) => {
        if (!active) return;
        const map: Record<string, RosterDeleteEligibility> = {};
        for (const [id, el] of entries) map[id] = el;
        setEligibilityById(map);
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [open, targetRosters]);

  const summary = useMemo(() => {
    let employees = 0;
    let routes = 0;
    let allocatedCabs = 0;
    let trips = 0;
    let deletableCount = 0;
    let blockedCount = 0;
    let requiresReason = false;
    for (const r of targetRosters) {
      const el = eligibilityById[r.id] ?? evaluateRosterDeleteEligibility(r, []);
      employees += el.counts.employeeCount;
      routes += el.counts.routeCount;
      allocatedCabs += el.counts.allocatedCabCount;
      trips += el.counts.tripCount;
      if (el.deletable) {
        deletableCount++;
        if (el.requiresReason) requiresReason = true;
      } else {
        blockedCount++;
      }
    }
    return {
      employees,
      routes,
      allocatedCabs,
      trips,
      deletableCount,
      blockedCount,
      requiresReason,
    };
  }, [targetRosters, eligibilityById]);

  if (!open) return null;

  const isSingle = mode === 'single' || mode === 'recreate';
  const singleRoster = isSingle ? targetRosters[0] ?? null : null;
  const singleEligibility = singleRoster ? eligibilityById[singleRoster.id] : null;
  const singleBlocked = Boolean(singleRoster && singleEligibility && !singleEligibility.deletable);

  const canConfirm =
    !checking &&
    !deleting &&
    summary.deletableCount > 0 &&
    (!isSingle || !singleBlocked) &&
    (!summary.requiresReason || reason.trim().length >= 5);

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setDeleting(true);
    setErrorMsg('');
    try {
      const deletableList = targetRosters.filter(
        (r) => (eligibilityById[r.id] ?? evaluateRosterDeleteEligibility(r, [])).deletable
      );
      const res = await deleteRostersBatch({
        actorUid,
        rosters: deletableList,
        reason: reason.trim(),
        siteNamesById,
      });
      if (isSingle && res.deleted.length === 0 && res.blocked.length > 0) {
        setErrorMsg(res.blocked[0].reason);
        setDeleting(false);
        return;
      }
      onDeleted({
        mode,
        deleted: res.deleted,
        blocked: res.blocked,
        recreateSourceRoster: mode === 'recreate' ? singleRoster : null,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete roster.');
    } finally {
      setDeleting(false);
    }
  };

  const titleText =
    mode === 'recreate'
      ? 'Delete and Re-create Roster'
      : mode === 'date'
      ? 'Delete All Rosters of This Date'
      : mode === 'selected'
      ? `Delete Selected Rosters (${targetRosters.length})`
      : 'Delete Roster';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-red-50/70 px-6 py-4">
          <div className="flex items-start gap-3">
            <div className="rounded-lg bg-red-100 p-2 text-red-700">
              {mode === 'recreate' ? (
                <RefreshCw className="h-5 w-5" />
              ) : (
                <Trash2 className="h-5 w-5" />
              )}
            </div>
            <div>
              <h3 className="font-display text-lg font-bold text-slate-900">{titleText}</h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {mode === 'recreate'
                  ? 'Deletes the old roster and opens a pre-filled form so you can re-create it cleanly.'
                  : 'Permanently removes the roster, its routes, uploaded rows, club history, and unstarted trips.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={deleting}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-white/80 hover:text-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto">
          {mode === 'date' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <label className="block text-xs font-medium text-slate-700">
                Date
                <input
                  type="date"
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                Client
                <select
                  value={clientFilter}
                  onChange={(e) => {
                    setClientFilter(e.target.value);
                    setSiteFilter('');
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">All Clients</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name || c.code}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-medium text-slate-700">
                Site
                <select
                  value={siteFilter}
                  onChange={(e) => setSiteFilter(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">All Sites</option>
                  {availableSites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-medium text-slate-700">
                Direction
                <select
                  value={directionFilter}
                  onChange={(e) =>
                    setDirectionFilter(e.target.value as 'ALL' | 'PICKUP' | 'DROP')
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="ALL">All (Login &amp; Logout)</option>
                  <option value="PICKUP">Login only</option>
                  <option value="DROP">Logout only</option>
                </select>
              </label>
            </div>
          )}

          {/* Counts Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-500">Employees</p>
              <p className="text-lg font-bold text-slate-900">{summary.employees}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-500">Routes</p>
              <p className="text-lg font-bold text-slate-900">{summary.routes}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-500">Allocated Cabs</p>
              <p className="text-lg font-bold text-slate-900">{summary.allocatedCabs}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-500">Linked Trips</p>
              <p className="text-lg font-bold text-slate-900">
                {checking ? '...' : summary.trips}
              </p>
            </div>
          </div>

          <p className="text-[11px] text-slate-500">
            Collections updated: <span className="font-mono text-slate-700">{ROSTER_DELETE_COLLECTIONS_TOUCHED.join(', ')}</span>. Vehicles, drivers, and guards allocated to these routes will be freed immediately. Sent message logs are preserved.
          </p>

          {checking ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 py-6 text-xs text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin" />
              Checking trip statuses, billing links, taxi deployments &amp; guards...
            </div>
          ) : targetRosters.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
              No rosters match the selected filters.
            </div>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {targetRosters.map((r) => {
                const el = eligibilityById[r.id] ?? evaluateRosterDeleteEligibility(r, []);
                const dirLabel = r.direction === 'PICKUP' ? 'LOGIN' : 'LOGOUT';
                return (
                  <div
                    key={r.id}
                    className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                      el.deletable
                        ? 'border-slate-200 bg-white'
                        : 'border-red-200 bg-red-50/70'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {el.deletable ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <Lock className="h-3.5 w-3.5 text-red-600 shrink-0" />
                        )}
                        <span className="font-semibold text-slate-900">
                          {r.title || `${r.date} ${dirLabel}`}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                          {r.status}
                        </span>
                        <span className="text-slate-500">
                          · {clientNamesById[r.clientId] || r.clientId} · {siteNamesById[r.siteId] || r.siteId}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500">
                        {el.counts.employeeCount} emp · {el.counts.routeCount} routes · {el.counts.tripCount} trips
                      </span>
                    </div>
                    {!el.deletable && (
                      <div className="space-y-1 pt-1 text-red-800">
                        {el.blockers.slice(0, 6).map((b, i) => (
                          <div key={i} className="flex items-start gap-1.5">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                            <span>
                              {b.routeCode ? <strong>{b.routeCode}: </strong> : null}
                              {b.reason}
                            </span>
                          </div>
                        ))}
                        {el.blockers.length > 6 && (
                          <p className="text-[11px] text-red-700">
                            +{el.blockers.length - 6} more blocking condition(s)
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {summary.requiresReason && summary.deletableCount > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 space-y-2">
              <p className="text-xs font-semibold text-amber-900">
                Mandatory reason (Published roster)
              </p>
              <p className="text-[11px] text-amber-800">
                Assigned vendors, sub-vendors, and drivers will be notified: &quot;Trip cancelled, roster was deleted&quot;. An audit log entry will record who deleted it, why, and the counts.
              </p>
              <textarea
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Client sent revised login sheet with shifted timings"
                className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>
          )}

          {!checking && summary.blockedCount > 0 && summary.deletableCount > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {summary.blockedCount} blocked roster(s) will be skipped. Only the {summary.deletableCount} eligible roster(s) will be deleted.
            </div>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-6 py-3.5">
          <div>
            {isSingle &&
              singleBlocked &&
              singleRoster?.status === 'Published' &&
              onEditWithReason && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEditWithReason(singleRoster);
                  }}
                  className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                >
                  Edit with reason
                </button>
              )}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={deleting}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canConfirm}
              onClick={() => void handleConfirm()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-40"
            >
              {deleting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Deleting...
                </>
              ) : mode === 'recreate' ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5" />
                  Delete &amp; Re-create
                </>
              ) : (
                <>
                  <Trash2 className="h-3.5 w-3.5" />
                  Confirm Delete ({summary.deletableCount})
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
