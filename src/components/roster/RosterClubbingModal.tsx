import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  GitMerge,
  History,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { computeTripGuardAmounts } from '../../lib/rateResolver';
import {
  autoClubRoutesToFitFleet,
  computeRouteStatsSummary,
  evaluateClubMerge,
  findClubCandidates,
  replaceMergedRoutesInPlace,
  resequenceRouteCodes,
} from '../../lib/rosterEngine';
import type { OrgType } from '../../types/auth';
import type { EmployeeRecord } from '../../types/employee';
import type { VehicleRecord } from '../../types/fleet';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type { RateCardRecord } from '../../types/rateCard';
import type {
  ClubCandidate,
  DistanceMatrixLookup,
  FleetGapSummary,
  RosterClubHistoryEntry,
  RosterConfigRecord,
  RosterDirection,
  RosterRoute,
} from '../../types/roster';

interface RosterClubbingModalProps {
  open: boolean;
  onClose: () => void;
  routes: RosterRoute[];
  clubHistory: RosterClubHistoryEntry[];
  fleetGap: FleetGapSummary;
  employeesByDocId: Map<string, EmployeeRecord>;
  site: SiteRecord;
  shift: ShiftRecord;
  direction: RosterDirection;
  vehicleTypes: VehicleTypeRecord[];
  zones: ZoneRecord[];
  config: RosterConfigRecord;
  eligibleVehicles: VehicleRecord[];
  matrix?: DistanceMatrixLookup;
  clientId?: string;
  tripDate?: string;
  rateCards?: RateCardRecord[];
  userOrgType?: OrgType;
  actorUid: string;
  onApplyClubbing: (
    nextRoutes: RosterRoute[],
    historyEntry: RosterClubHistoryEntry
  ) => Promise<void>;
  onUndoClubbing: (entry: RosterClubHistoryEntry) => Promise<void>;
}

export const RosterClubbingModal: React.FC<RosterClubbingModalProps> = ({
  open,
  onClose,
  routes,
  clubHistory,
  fleetGap,
  employeesByDocId,
  site,
  shift,
  direction,
  vehicleTypes,
  zones,
  config,
  eligibleVehicles,
  matrix,
  clientId,
  tripDate,
  rateCards = [],
  userOrgType = 'platform',
  actorUid,
  onApplyClubbing,
  onUndoClubbing,
}) => {
  const [tab, setTab] = useState<'candidates' | 'manual' | 'history'>('candidates');
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<string[]>([]);
  const [rejectedCandidateIds, setRejectedCandidateIds] = useState<string[]>([]);
  const [expandedCandId, setExpandedCandId] = useState<string | null>(null);
  const [manualRouteIds, setManualRouteIds] = useState<string[]>([]);
  const [applying, setApplying] = useState(false);

  const zonesById = useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones]);

  const candidates = useMemo(() => {
    if (!open) return [];
    return findClubCandidates({
      routes,
      employeesByDocId,
      site,
      shift,
      direction,
      vehicleTypes,
      zones,
      config,
      eligibleVehicles,
      matrix,
    }).filter((c) => !rejectedCandidateIds.includes(c.id));
  }, [
    open,
    routes,
    employeesByDocId,
    site,
    shift,
    direction,
    vehicleTypes,
    zones,
    config,
    eligibleVehicles,
    matrix,
    rejectedCandidateIds,
  ]);

  const manualPreview = useMemo(() => {
    if (manualRouteIds.length < 2 || manualRouteIds.length > 3) return null;
    const selected = routes.filter((r) => manualRouteIds.includes(r.id));
    if (selected.length < 2) return null;
    return evaluateClubMerge({
      selectedRoutes: selected,
      employeesByDocId,
      site,
      shift,
      direction,
      vehicleTypes,
      zonesById,
      config,
      eligibleVehicles,
      matrix,
    });
  }, [
    manualRouteIds,
    routes,
    employeesByDocId,
    site,
    shift,
    direction,
    vehicleTypes,
    zonesById,
    config,
    eligibleVehicles,
    matrix,
  ]);

  const beforeStats = useMemo(() => computeRouteStatsSummary(routes), [routes]);

  // Compute simulated AFTER stats for currently checked candidates (disjoint route merges)
  const { simulatedRoutes, appliedPreviewCount } = useMemo(() => {
    const chosen = candidates.filter((c) => selectedCandidateIds.includes(c.id));
    const usedIds = new Set<string>();
    const accepted: ClubCandidate[] = [];
    for (const c of chosen) {
      if (c.routeIds.some((id) => usedIds.has(id))) continue;
      c.routeIds.forEach((id) => usedIds.add(id));
      accepted.push(c);
    }
    let next = [...routes];
    for (const a of accepted) {
      next = replaceMergedRoutesInPlace(next, a.routeIds, a.mergedRoutePreview);
    }
    return { simulatedRoutes: resequenceRouteCodes(next), appliedPreviewCount: accepted.length };
  }, [candidates, selectedCandidateIds, routes]);

  const afterStats = useMemo(
    () => computeRouteStatsSummary(simulatedRoutes),
    [simulatedRoutes]
  );

  const estimateRouteGuardCost = (routeList: RosterRoute[]) => {
    if (!clientId || !tripDate || rateCards.length === 0) {
      return { client: 0, vendor: 0, subVendor: 0 };
    }
    return routeList.reduce(
      (acc, r) => {
        const res = computeTripGuardAmounts({
          tripDate,
          clientId,
          siteId: site.id,
          zoneId: r.primaryZoneId,
          vehicleTypeId: r.vehicleTypeId,
          tripType: direction,
          shift,
          nightShift: r.nightShift,
          vendorId: r.vendorId,
          subVendorId: r.subVendorId,
          guard: r.guard,
          escortNeeded: r.escortNeeded,
          rateCards,
          guardRules: config.guardRules,
          assumeBoardedForEstimate: true,
        });
        return {
          client: acc.client + res.clientGuardAmount,
          vendor: acc.vendor + res.vendorGuardAmount,
          subVendor: acc.subVendor + res.subVendorGuardAmount,
        };
      },
      { client: 0, vendor: 0, subVendor: 0 }
    );
  };

  if (!open) return null;

  const commitMergeSet = async (
    nextRoutes: RosterRoute[],
    action: RosterClubHistoryEntry['action'],
    summary: string,
    clubbedRouteIds: string[]
  ) => {
    setApplying(true);
    try {
      const bStats = computeRouteStatsSummary(routes);
      const aStats = computeRouteStatsSummary(nextRoutes);
      const entry: RosterClubHistoryEntry = {
        id: `ch_${Date.now().toString(36)}`,
        timestamp: new Date().toISOString(),
        actorUid,
        action,
        summary,
        routeCountBefore: bStats.cabCount,
        routeCountAfter: aStats.cabCount,
        seatUtilBeforePct: bStats.seatUtilPct,
        seatUtilAfterPct: aStats.seatUtilPct,
        totalKmBefore: bStats.totalKm,
        totalKmAfter: aStats.totalKm,
        guardsBefore: bStats.guardsCount,
        guardsAfter: aStats.guardsCount,
        clubbedRouteIds,
        snapshotRoutes: routes,
      };
      await onApplyClubbing(nextRoutes, entry);
      setSelectedCandidateIds([]);
      setManualRouteIds([]);
    } finally {
      setApplying(false);
    }
  };

  const handleAutoClub = async () => {
    const res = autoClubRoutesToFitFleet({
      routes,
      employeesByDocId,
      site,
      shift,
      direction,
      vehicleTypes,
      zones,
      config,
      eligibleVehicles,
      matrix,
    });
    if (res.appliedCandidates.length === 0) return;
    await commitMergeSet(
      res.resultingRoutes,
      'AUTO_CLUB',
      `Auto-clubbed ${res.appliedCandidates.length} route pair(s) to fit available fleet`,
      res.appliedCandidates.map((c) => c.mergedRoutePreview.id)
    );
  };

  const handleAcceptAllValid = async () => {
    const valid = candidates.filter((c) => c.violations.length === 0);
    const usedIds = new Set<string>();
    const accepted: ClubCandidate[] = [];
    for (const c of valid) {
      if (c.routeIds.some((id) => usedIds.has(id))) continue;
      c.routeIds.forEach((id) => usedIds.add(id));
      accepted.push(c);
    }
    if (accepted.length === 0) return;
    let next = [...routes];
    for (const a of accepted) {
      next = replaceMergedRoutesInPlace(next, a.routeIds, a.mergedRoutePreview);
    }
    await commitMergeSet(
      resequenceRouteCodes(next),
      'ACCEPT_SELECTED',
      `Accepted ${accepted.length} valid route clubbing merge(s)`,
      accepted.map((a) => a.mergedRoutePreview.id)
    );
  };

  const handleAcceptSelected = async () => {
    if (appliedPreviewCount === 0) return;
    await commitMergeSet(
      simulatedRoutes,
      'ACCEPT_SELECTED',
      `Applied ${appliedPreviewCount} selected clubbing merge(s)`,
      selectedCandidateIds
    );
  };

  const handleManualClub = async () => {
    if (!manualPreview) return;
    const next = resequenceRouteCodes(
      replaceMergedRoutesInPlace(
        routes,
        manualPreview.routeIds,
        manualPreview.mergedRoutePreview
      )
    );
    await commitMergeSet(
      next,
      'MANUAL_CLUB',
      `Manually clubbed ${manualPreview.routeCodes.join(' + ')}`,
      [manualPreview.mergedRoutePreview.id]
    );
  };

  const unlockedRoutes = routes.filter((r) => !r.locked);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-5xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <GitMerge className="h-5 w-5 text-teal-600" />
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Route Clubbing & Fleet Consolidation
              </h2>
              <p className="text-xs text-slate-500">
                Shortfall: {fleetGap.totalShortfall} cab(s) · Consolidate compatible unlocked routes safely
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Before vs After Summary Strip */}
        <div className="grid grid-cols-2 gap-3 border-b border-slate-100 bg-slate-50 px-6 py-3.5 sm:grid-cols-5">
          <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
            <p className="text-[11px] font-medium text-slate-500">Cabs Required</p>
            <p className="mt-0.5 text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <span>{beforeStats.cabCount}</span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-teal-700">{afterStats.cabCount}</span>
            </p>
          </div>
          <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
            <p className="text-[11px] font-medium text-slate-500">Guards Required</p>
            <p className="mt-0.5 text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <span>{beforeStats.guardsCount}</span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-emerald-700">{afterStats.guardsCount}</span>
              {beforeStats.guardsCount > afterStats.guardsCount && (
                <span className="text-[10px] font-semibold text-emerald-700">
                  (-{beforeStats.guardsCount - afterStats.guardsCount})
                </span>
              )}
            </p>
          </div>
          <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
            <p className="text-[11px] font-medium text-slate-500">Seat Utilisation</p>
            <p className="mt-0.5 text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <span>{beforeStats.seatUtilPct}%</span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-emerald-700">{afterStats.seatUtilPct}%</span>
            </p>
          </div>
          <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
            <p className="text-[11px] font-medium text-slate-500">Total Fleet Km</p>
            <p className="mt-0.5 text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <span>{beforeStats.totalKm} km</span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-teal-700">{afterStats.totalKm} km</span>
            </p>
          </div>
          <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
            <p className="text-[11px] font-medium text-slate-500">Available Cabs</p>
            <p className="mt-0.5 text-sm font-bold text-slate-900">
              {fleetGap.totalAvailable}{' '}
              <span className="text-xs font-normal text-slate-500">
                (Gap: {Math.max(0, afterStats.cabCount - fleetGap.totalAvailable)})
              </span>
            </p>
          </div>
        </div>

        {/* Sub-navigation tabs */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6">
          <div className="flex gap-5 text-sm">
            <button
              type="button"
              onClick={() => setTab('candidates')}
              className={`border-b-2 py-3 font-medium ${
                tab === 'candidates'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              Merge Suggestions ({candidates.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('manual')}
              className={`border-b-2 py-3 font-medium ${
                tab === 'manual'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              Manual Club (2–3 Routes)
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`border-b-2 py-3 font-medium flex items-center gap-1.5 ${
                tab === 'history'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              <History className="h-4 w-4" />
              Clubbing History & Undo ({clubHistory.length})
            </button>
          </div>

          <div className="flex items-center gap-2 py-2">
            <button
              type="button"
              disabled={applying || candidates.filter((c) => c.violations.length === 0).length === 0}
              onClick={handleAutoClub}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Auto-Club to Fit Fleet
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {tab === 'candidates' && (
            <>
              {candidates.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">
                  No automatic adjacent-zone merge candidates remain within seat/detour limits. Try Manual Club or adjust constraints in Settings.
                </div>
              ) : (
                candidates.map((cand) => {
                  const isChecked = selectedCandidateIds.includes(cand.id);
                  const isExpanded = expandedCandId === cand.id;
                  const hasViolations = cand.violations.length > 0;

                  const sourceRoutesForCand = routes.filter((r) => cand.routeIds.includes(r.id));
                  const costBefore = estimateRouteGuardCost(sourceRoutesForCand);
                  const costAfter = estimateRouteGuardCost([cand.mergedRoutePreview]);
                  const showClientCost =
                    (userOrgType === 'platform' || userOrgType === 'client') &&
                    (costBefore.client > 0 || costAfter.client > 0);
                  const showVendorCost =
                    (userOrgType === 'platform' || userOrgType === 'vendor') &&
                    (costBefore.vendor > 0 || costAfter.vendor > 0);

                  return (
                    <div
                      key={cand.id}
                      className={`rounded-xl border p-4 transition-colors ${
                        hasViolations
                          ? 'border-red-200 bg-red-50/40'
                          : isChecked
                          ? 'border-teal-500 bg-teal-50/30'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-start gap-3">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() =>
                              setSelectedCandidateIds((prev) =>
                                prev.includes(cand.id)
                                  ? prev.filter((id) => id !== cand.id)
                                  : [...prev, cand.id]
                              )
                            }
                            className="mt-1 h-4 w-4 rounded border-slate-300 text-teal-600"
                          />
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-slate-900">
                                {cand.routeCodes.join(' + ')}
                              </span>
                              <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                                {cand.targetVehicleTypeName} ({cand.mergedRoutePreview.seatsUsed}/
                                {cand.targetUsableSeats})
                              </span>
                              {(cand.guardsReleased ?? 0) > 0 && (
                                <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                                  <ShieldCheck className="h-3 w-3" />
                                  {cand.guardsReleased} Guard Released (1 Kept)
                                </span>
                              )}
                              {cand.upsized && (
                                <span className="rounded bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-700">
                                  Vehicle Upsized
                                </span>
                              )}
                              {hasViolations && (
                                <span className="inline-flex items-center gap-1 rounded bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
                                  <AlertTriangle className="h-3 w-3" />
                                  {cand.violations.length} Rule Violation
                                </span>
                              )}
                            </div>

                            <p className="mt-1 text-xs text-slate-600">
                              Zones: {cand.zoneNames.join(' + ')} · Seat Util:{' '}
                              <strong>
                                {cand.seatUtilBeforePct}% → {cand.seatUtilAfterPct}%
                              </strong>{' '}
                              · Distance:{' '}
                              <strong>
                                {cand.kmBefore} → {cand.kmAfter} km (
                                {cand.extraKm >= 0 ? `+${cand.extraKm}` : cand.extraKm} km)
                              </strong>{' '}
                              · Guards:{' '}
                              <strong>
                                {cand.guardsRequiredBefore ?? 0} → {cand.guardsRequiredAfter ?? 0}
                              </strong>
                              {showClientCost && (
                                <>
                                  {' · '}Client Guard ₹:{' '}
                                  <strong className="text-emerald-700">
                                    ₹{costBefore.client} → ₹{costAfter.client}
                                  </strong>
                                </>
                              )}
                              {showVendorCost && (
                                <>
                                  {' · '}Vendor Guard ₹:{' '}
                                  <strong className="text-emerald-700">
                                    ₹{costBefore.vendor} → ₹{costAfter.vendor}
                                  </strong>
                                </>
                              )}
                            </p>

                            {hasViolations && (
                              <ul className="mt-2 space-y-0.5 text-xs font-medium text-red-700">
                                {cand.violations.map((v, i) => (
                                  <li key={i}>• {v}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCandId((prev) =>
                                prev === cand.id ? null : cand.id
                              )
                            }
                            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            {isExpanded ? 'Hide Employee Deltas' : 'Employee Impact'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setRejectedCandidateIds((prev) => [...prev, cand.id])
                            }
                            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-red-50 hover:text-red-700"
                          >
                            Reject
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="mt-3 overflow-x-auto border-t border-slate-200 pt-3">
                          <table className="min-w-full text-xs">
                            <thead>
                              <tr className="text-left text-slate-500">
                                <th className="py-1 pr-3">Employee</th>
                                <th className="py-1 pr-3">Before (min)</th>
                                <th className="py-1 pr-3">After (min)</th>
                                <th className="py-1">Delta</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {cand.employeeDeltas.map((d) => (
                                <tr key={d.employeeDocId}>
                                  <td className="py-1 pr-3 font-medium text-slate-800">
                                    {d.employeeName} ({d.employeeId})
                                  </td>
                                  <td className="py-1 pr-3">{d.beforeMin}m</td>
                                  <td className="py-1 pr-3">{d.afterMin}m</td>
                                  <td
                                    className={`py-1 font-semibold ${
                                      d.deltaMin > 10
                                        ? 'text-red-600'
                                        : d.deltaMin > 0
                                        ? 'text-amber-600'
                                        : 'text-emerald-600'
                                    }`}
                                  >
                                    {d.deltaMin >= 0 ? `+${d.deltaMin}m` : `${d.deltaMin}m`}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </>
          )}

          {tab === 'manual' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600">
                Select 2 or 3 unlocked routes to manually club them and preview travel time impact and rule compliance:
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {unlockedRoutes.map((r) => {
                  const selected = manualRouteIds.includes(r.id);
                  return (
                    <label
                      key={r.id}
                      className={`flex cursor-pointer items-center justify-between rounded-lg border p-3 text-xs ${
                        selected
                          ? 'border-teal-600 bg-teal-50/50'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() =>
                            setManualRouteIds((prev) =>
                              prev.includes(r.id)
                                ? prev.filter((id) => id !== r.id)
                                : prev.length >= 3
                                ? prev
                                : [...prev, r.id]
                            )
                          }
                        />
                        <div>
                          <strong className="block text-slate-900">{r.code}</strong>
                          <span className="text-slate-500">
                            {r.seatsUsed}/{r.usableSeats} seats · {r.totalKm} km
                          </span>
                        </div>
                      </div>
                      <span className="text-[11px] font-medium text-slate-500">
                        {r.stops.map((s) => s.zoneName).slice(0, 1).join('')}
                      </span>
                    </label>
                  );
                })}
              </div>

              {manualPreview ? (
                <div
                  className={`rounded-xl border p-4 space-y-3 ${
                    manualPreview.violations.length > 0
                      ? 'border-red-200 bg-red-50/40'
                      : 'border-emerald-200 bg-emerald-50/30'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-slate-900">
                        Preview: {manualPreview.routeCodes.join(' + ')} →{' '}
                        {manualPreview.targetVehicleTypeName} ({manualPreview.totalEmployees}/
                        {manualPreview.targetUsableSeats} seats)
                      </p>
                      <p className="text-xs text-slate-600">
                        Distance: {manualPreview.kmBefore} → {manualPreview.kmAfter} km · Duration:{' '}
                        {manualPreview.minAfter} min · Seat Util:{' '}
                        {manualPreview.seatUtilBeforePct}% → {manualPreview.seatUtilAfterPct}%
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={applying}
                      onClick={handleManualClub}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      <GitMerge className="h-3.5 w-3.5" />
                      Confirm Manual Club
                    </button>
                  </div>

                  {manualPreview.violations.length > 0 && (
                    <ul className="space-y-0.5 text-xs font-medium text-red-700">
                      {manualPreview.violations.map((v, i) => (
                        <li key={i}>• {v}</li>
                      ))}
                    </ul>
                  )}

                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 text-xs">
                    {manualPreview.employeeDeltas.map((d) => (
                      <div
                        key={d.employeeDocId}
                        className="flex items-center justify-between rounded bg-white/80 px-2.5 py-1.5 border border-slate-200"
                      >
                        <span>
                          {d.employeeName} ({d.employeeId})
                        </span>
                        <span
                          className={`font-semibold ${
                            d.deltaMin > 10 ? 'text-red-600' : 'text-slate-700'
                          }`}
                        >
                          {d.beforeMin}m → {d.afterMin}m (
                          {d.deltaMin >= 0 ? `+${d.deltaMin}m` : `${d.deltaMin}m`})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                manualRouteIds.length >= 2 && (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                    Selected routes exceed the maximum usable seat capacity of available vehicle types.
                  </div>
                )
              )}
            </div>
          )}

          {tab === 'history' && (
            <div className="space-y-3">
              {clubHistory.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  No clubbing actions performed on this roster yet.
                </p>
              ) : (
                [...clubHistory].reverse().map((entry) => (
                  <div
                    key={entry.id}
                    className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {entry.action}
                        </span>
                        <span className="text-xs text-slate-400">
                          {new Date(entry.timestamp).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-medium text-slate-900">
                        {entry.summary}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Cabs: {entry.routeCountBefore} → {entry.routeCountAfter} ·{' '}
                        {typeof entry.guardsBefore === 'number' &&
                          typeof entry.guardsAfter === 'number' && (
                            <>
                              Guards: {entry.guardsBefore} → {entry.guardsAfter} ·{' '}
                            </>
                          )}
                        Util: {entry.seatUtilBeforePct}% → {entry.seatUtilAfterPct}% · Km:{' '}
                        {entry.totalKmBefore} → {entry.totalKmAfter} km
                      </p>
                    </div>

                    {entry.action !== 'UNDO' &&
                      entry.snapshotRoutes &&
                      entry.snapshotRoutes.length > 0 && (
                        <button
                          type="button"
                          disabled={applying}
                          onClick={() => onUndoClubbing(entry)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Undo & Restore Routes
                        </button>
                      )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        {tab === 'candidates' && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50 px-6 py-3.5">
            <span className="text-xs text-slate-600">
              {appliedPreviewCount} candidate(s) selected for merge
            </span>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
              <button
                type="button"
                disabled={
                  applying || candidates.filter((c) => c.violations.length === 0).length === 0
                }
                onClick={handleAcceptAllValid}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40"
              >
                <Check className="h-3.5 w-3.5" />
                Accept All Valid
              </button>
              <button
                type="button"
                disabled={applying || appliedPreviewCount === 0}
                onClick={handleAcceptSelected}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
              >
                <GitMerge className="h-3.5 w-3.5" />
                Accept Selected ({appliedPreviewCount})
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
