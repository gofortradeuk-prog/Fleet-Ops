import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Lock,
  Navigation,
  Route,
  Search,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { formatInr } from '../../lib/billingMath';
import {
  approveOrRejectTripReconciliation,
  lockBillingMonth,
  type CabReconciliationAction,
} from '../../services/cabBilling.service';
import type { UserRecord } from '../../types/auth';
import type {
  BillingMonthLockRecord,
  CabBillingPortfolioResult,
  CabReconciliationRow,
  CabStatementDeductionLine,
  TripRecordForRecon,
} from '../../types/billing';
import type { SiteRecord } from '../../types/masters';
import type { RosterConfigRecord, TripRecord } from '../../types/roster';
import type { CabDeductionRecord } from '../../types/taxi';
import { TripPlaybackModal } from '../trips/TripPlaybackModal';

interface CabReconciliationTabProps {
  currentUser: UserRecord;
  billingMonth: string;
  portfolio: CabBillingPortfolioResult;
  trips: TripRecord[];
  deductions: CabDeductionRecord[];
  sitesMap: Map<string, SiteRecord>;
  configsMap: Map<string, RosterConfigRecord>;
  monthLock: BillingMonthLockRecord | null;
  canApproveBilling: boolean;
  onRefresh: () => Promise<void>;
}

type AnomalyTabId =
  | 'GPS_EXCEPTIONS'
  | 'OPERATED_NOT_ALLOCATED'
  | 'TAXI_DEPLOYED'
  | 'GUARD_NOT_BOARDED'
  | 'ALLOCATED_NOT_OPERATED'
  | 'PENDING_DEDUCTIONS';

interface ActionModalState {
  trip: TripRecord;
  action: CabReconciliationAction;
  title: string;
  subtitle: string;
  defaultCharge?: number;
}

export const CabReconciliationTab: React.FC<CabReconciliationTabProps> = ({
  currentUser,
  billingMonth,
  portfolio,
  trips,
  deductions,
  sitesMap,
  configsMap,
  monthLock,
  canApproveBilling,
  onRefresh,
}) => {
  const { showToast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [anomalyTab, setAnomalyTab] = useState<AnomalyTabId>('GPS_EXCEPTIONS');
  const [drillCab, setDrillCab] = useState<CabReconciliationRow | null>(null);
  const [playbackTrip, setPlaybackTrip] = useState<TripRecord | null>(null);

  const [actionModal, setActionModal] = useState<ActionModalState | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [actionCharge, setActionCharge] = useState<string>('');
  const [submittingAction, setSubmittingAction] = useState(false);

  const [lockModalOpen, setLockModalOpen] = useState(false);
  const [lockRemarks, setLockRemarks] = useState('');
  const [lockingMonth, setLockingMonth] = useState(false);

  const isPlatform = currentUser.orgType === 'platform';
  const isLocked = Boolean(monthLock?.locked);
  const tripById = useMemo(() => new Map(trips.map((t) => [t.id, t])), [trips]);
  const approvedDeductionTripIds = useMemo(() => {
    const s = new Set<string>();
    deductions.forEach((d) => {
      if (!d.isDeleted && (d.status === 'Approved' || d.status === 'Applied')) {
        (d.tripIds ?? []).forEach((tid) => {
          if (tid) s.add(tid);
        });
      }
    });
    return s;
  }, [deductions]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return portfolio.reconciliationRows.filter((r) => {
      if (!q) return true;
      return (
        r.vehicleRegNo.toLowerCase().includes(q) ||
        r.vehicleTypeName.toLowerCase().includes(q) ||
        r.ownerPartyName.toLowerCase().includes(q)
      );
    });
  }, [portfolio.reconciliationRows, searchQuery]);

  // Aggregate anomaly queues
  const queues = useMemo(() => {
    const gps: Array<{ cab: CabReconciliationRow; item: TripRecordForRecon }> = [];
    const opNotAlloc: Array<{ cab: CabReconciliationRow; item: TripRecordForRecon }> = [];
    const taxi: Array<{ cab: CabReconciliationRow; item: TripRecordForRecon }> = [];
    const guard: Array<{ cab: CabReconciliationRow; item: TripRecordForRecon }> = [];
    const allocNotOp: Array<{ cab: CabReconciliationRow; item: TripRecordForRecon }> = [];
    const pendingDed: Array<{ cab: CabReconciliationRow; item: CabStatementDeductionLine }> = [];

    for (const cab of portfolio.reconciliationRows) {
      cab.gpsExceptionTrips.forEach((item) => gps.push({ cab, item }));
      cab.operatedNotAllocatedTrips.forEach((item) => opNotAlloc.push({ cab, item }));
      cab.taxiDeployedTrips.forEach((item) => taxi.push({ cab, item }));
      cab.guardNotBoardedTrips.forEach((item) => guard.push({ cab, item }));
      cab.allocatedNotOperatedTrips.forEach((item) => allocNotOp.push({ cab, item }));
      cab.pendingDisputedDeductions.forEach((item) => pendingDed.push({ cab, item }));
    }
    return { gps, opNotAlloc, taxi, guard, allocNotOp, pendingDed };
  }, [portfolio.reconciliationRows]);

  const lockBlockers = useMemo(() => {
    const items: string[] = [];
    const blockingGps = queues.gps.filter(
      (g) => g.item.evaluation.eligibilityStatus === 'GPS_BLOCKED'
    );
    if (blockingGps.length > 0) {
      items.push(`${blockingGps.length} GPS-blocked trip(s) need manual review or remain excluded.`);
    }
    if (queues.opNotAlloc.length > 0) {
      items.push(`${queues.opNotAlloc.length} operated-not-allocated trip(s) awaiting decision.`);
    }
    if (queues.pendingDed.length > 0) {
      items.push(`${queues.pendingDed.length} pending or disputed Taxi deduction(s).`);
    }
    return items;
  }, [queues]);

  const handleConfirmAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal) return;
    setSubmittingAction(true);
    try {
      await approveOrRejectTripReconciliation({
        currentUser,
        trip: actionModal.trip,
        action: actionModal.action,
        reason: actionReason,
        cancellationCharge:
          actionModal.action === 'MARK_CANCELLED_AFTER_DISPATCH'
            ? Number(actionCharge) || 0
            : undefined,
      });
      showToast({
        variant: 'success',
        title: 'Reconciliation decision saved',
        description: `${actionModal.trip.routeCode || actionModal.trip.id} updated & audited.`,
      });
      setActionModal(null);
      setActionReason('');
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Action failed',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleLockMonth = async (e: React.FormEvent) => {
    e.preventDefault();
    setLockingMonth(true);
    try {
      await lockBillingMonth({
        currentUser,
        billingMonth,
        scopeKey: 'ALL',
        scopeName: 'All Fleet Owners',
        statements: portfolio.cabStatements,
        deductionsToApply: deductions,
        remarks: lockRemarks,
      });
      showToast({
        variant: 'success',
        title: `Billing month ${billingMonth} locked`,
        description: 'Cab statements & approved taxi deductions finalized.',
      });
      setLockModalOpen(false);
      setLockRemarks('');
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to lock month',
        description: err instanceof Error ? err.message : 'Please check permissions.',
      });
    } finally {
      setLockingMonth(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Month Lock Status & Action Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Pre-Approval Reconciliation &amp; Month Lock ({billingMonth})
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Review cab allocation vs driver execution, resolve GPS &amp; ad-hoc exceptions with
            mandatory audit reasons, replay GPS tracks, and lock month.
          </p>
          {lockBlockers.length > 0 && !isLocked && (
            <p className="mt-1.5 text-xs text-amber-700">
              Open items: {lockBlockers.join(' · ')}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isLocked ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
              <Lock className="h-3.5 w-3.5" />
              Locked ({monthLock?.lockedAt.slice(0, 10)})
            </div>
          ) : (
            isPlatform &&
            canApproveBilling && (
              <button
                type="button"
                onClick={() => setLockModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                <Lock className="h-3.5 w-3.5" />
                Approve &amp; Lock Month
              </button>
            )
          )}
        </div>
      </div>

      {/* Per-Cab Reconciliation Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            Cab Reconciliation Matrix ({filteredRows.length} cabs)
          </h3>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter cab or owner…"
              className="w-56 rounded-lg border border-slate-300 pl-8 pr-3 py-1 text-xs"
            />
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No cab activity found for {billingMonth}.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead>
                <tr className="bg-slate-50 text-left font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 pl-4 pr-3">Cab &amp; Owner</th>
                  <th className="py-2.5 pr-3 text-right">Allocated</th>
                  <th className="py-2.5 pr-3 text-right">Operated</th>
                  <th className="py-2.5 pr-3 text-right">GPS-Verified</th>
                  <th className="py-2.5 pr-3 text-right">Billable</th>
                  <th className="py-2.5 pr-3 text-right">Excluded</th>
                  <th className="py-2.5 pr-3">Exclusion Reasons</th>
                  <th className="py-2.5 pr-3 text-right">Anomalies</th>
                  <th className="py-2.5 pr-4 text-right">Drill-Down</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((row) => (
                  <tr key={row.cabKey} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pl-4 pr-3">
                      <div className="font-mono font-semibold text-slate-900">
                        {row.vehicleRegNo}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {row.vehicleTypeName} · {row.ownerPartyName}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {row.allocatedCount}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {row.operatedCount}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-emerald-700">
                      {row.gpsVerifiedCount}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {row.billableCount}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-amber-700">
                      {row.excludedCount}
                    </td>
                    <td className="py-2.5 pr-3 max-w-[260px] text-[11px] text-slate-600">
                      {row.excludedSummary.length > 0
                        ? row.excludedSummary.join('; ')
                        : '—'}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      <span
                        className={
                          row.anomalyCount > 0
                            ? 'font-semibold text-rose-700'
                            : 'text-slate-400'
                        }
                      >
                        {row.anomalyCount}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 text-right">
                      <button
                        type="button"
                        onClick={() => setDrillCab(row)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Eye className="h-3 w-3" />
                        Inspect ({row.evaluations.length})
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Anomaly Queues Panel */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-4 pt-3 flex flex-wrap gap-1.5">
          {(
            [
              ['GPS_EXCEPTIONS', `GPS Exceptions (${queues.gps.length})`],
              ['OPERATED_NOT_ALLOCATED', `Operated Not Allocated (${queues.opNotAlloc.length})`],
              ['TAXI_DEPLOYED', `Taxi-Deployed (${queues.taxi.length})`],
              ['GUARD_NOT_BOARDED', `Guard Not Boarded (${queues.guard.length})`],
              ['ALLOCATED_NOT_OPERATED', `Allocated Not Operated (${queues.allocNotOp.length})`],
              ['PENDING_DEDUCTIONS', `Pending/Disputed Deductions (${queues.pendingDed.length})`],
            ] as Array<[AnomalyTabId, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setAnomalyTab(id)}
              className={`border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
                anomalyTab === id
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="p-4">
          {anomalyTab === 'GPS_EXCEPTIONS' && (
            <AnomalyTripTable
              emptyText="No GPS exceptions in this month."
              rows={queues.gps}
              isPlatform={isPlatform}
              canApprove={canApproveBilling && !isLocked}
              onReplay={(trip) => setPlaybackTrip(trip)}
              renderActions={(trip, evalRes) =>
                isPlatform &&
                canApproveBilling &&
                !isLocked &&
                !trip.billingOverride?.gpsManualApproved ? (
                  <button
                    type="button"
                    onClick={() => {
                      setActionReason('');
                      setActionModal({
                        trip,
                        action: 'APPROVE_GPS',
                        title: 'Approve GPS Exception for Billing',
                        subtitle:
                          evalRes.gpsExceptionReason ||
                          'Manually override GPS verification failure.',
                      });
                    }}
                    className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    Approve GPS
                  </button>
                ) : null
              }
            />
          )}

          {anomalyTab === 'OPERATED_NOT_ALLOCATED' && (
            <AnomalyTripTable
              emptyText="No operated-not-allocated trips."
              rows={queues.opNotAlloc}
              isPlatform={isPlatform}
              canApprove={canApproveBilling && !isLocked}
              onReplay={(trip) => setPlaybackTrip(trip)}
              renderActions={(trip) =>
                isPlatform && canApproveBilling && !isLocked ? (
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setActionReason('');
                        setActionModal({
                          trip,
                          action: 'APPROVE_UNAUTHORIZED',
                          title: 'Approve Ad-Hoc / Unallocated Trip',
                          subtitle:
                            'Include this trip in cab billing with audited supervisor confirmation.',
                        });
                      }}
                      className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActionReason('');
                        setActionModal({
                          trip,
                          action: 'REJECT_UNAUTHORIZED',
                          title: 'Reject Unallocated Trip',
                          subtitle:
                            'Exclude this trip permanently from cab payout.',
                        });
                      }}
                      className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-800 hover:bg-rose-100"
                    >
                      <XCircle className="h-3 w-3" />
                      Reject
                    </button>
                  </div>
                ) : null
              }
            />
          )}

          {anomalyTab === 'TAXI_DEPLOYED' && (
            <AnomalyTripTable
              emptyText="No replacement taxi deployments for this month."
              rows={queues.taxi}
              isPlatform={isPlatform}
              canApprove={canApproveBilling && !isLocked}
              onReplay={(trip) => setPlaybackTrip(trip)}
              renderActions={(trip) => {
                const hasApprovedDed = approvedDeductionTripIds.has(trip.id);
                const hasNoShow = Boolean(trip.noShow);
                const choice = trip.billingOverride?.penaltyResolution;
                return (
                  <div className="flex flex-col items-end gap-1.5">
                    <span className="text-[11px] text-slate-600 font-mono">
                      {trip.taxiDetails?.cabRegNo || 'External Taxi'} ·{' '}
                      {trip.originalTripPayableMode || 'NOT_PAYABLE'}
                    </span>
                    {hasApprovedDed && hasNoShow && isPlatform && canApproveBilling && !isLocked && (
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setActionReason('');
                            setActionModal({
                              trip,
                              action: 'CHOOSE_TAXI_DEDUCTION',
                              title: 'Keep Approved Taxi Deduction',
                              subtitle:
                                'Skip driver no-show penalty for this trip so the vendor is not double-penalized.',
                            });
                          }}
                          className={`rounded border px-2 py-0.5 text-[10px] font-medium ${
                            choice === 'TAXI_DEDUCTION'
                              ? 'border-emerald-400 bg-emerald-100 text-emerald-900'
                              : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                          }`}
                        >
                          Keep Taxi Deduction
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActionReason('');
                            setActionModal({
                              trip,
                              action: 'CHOOSE_NO_SHOW_PENALTY',
                              title: 'Apply Driver No-Show Penalty',
                              subtitle:
                                'Apply the driver no-show penalty instead of deducting the approved taxi cost.',
                            });
                          }}
                          className={`rounded border px-2 py-0.5 text-[10px] font-medium ${
                            choice === 'NO_SHOW_PENALTY'
                              ? 'border-rose-400 bg-rose-100 text-rose-900'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          Use No-Show Penalty
                        </button>
                      </div>
                    )}
                  </div>
                );
              }}
            />
          )}

          {anomalyTab === 'GUARD_NOT_BOARDED' && (
            <AnomalyTripTable
              emptyText="No guard-not-boarded exceptions."
              rows={queues.guard}
              isPlatform={isPlatform}
              canApprove={false}
              onReplay={(trip) => setPlaybackTrip(trip)}
              renderActions={() => (
                <span className="text-[11px] text-amber-700">
                  Guard charge excluded (not boarded)
                </span>
              )}
            />
          )}

          {anomalyTab === 'ALLOCATED_NOT_OPERATED' && (
            <AnomalyTripTable
              emptyText="No allocated-but-not-operated trips."
              rows={queues.allocNotOp}
              isPlatform={isPlatform}
              canApprove={canApproveBilling && !isLocked}
              onReplay={(trip) => setPlaybackTrip(trip)}
              renderActions={(trip) =>
                isPlatform && canApproveBilling && !isLocked ? (
                  <button
                    type="button"
                    onClick={() => {
                      const cfg = configsMap.get(trip.clientId);
                      const defFee =
                        cfg?.cabBillingRules?.cancelledAfterDispatchCharge ?? 250;
                      setActionReason('');
                      setActionCharge(String(defFee));
                      setActionModal({
                        trip,
                        action: 'MARK_CANCELLED_AFTER_DISPATCH',
                        title: 'Mark Cancelled After Dispatch',
                        subtitle:
                          'Apply post-dispatch cancellation payout for cab owner.',
                        defaultCharge: defFee,
                      });
                    }}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cancellation Fee
                  </button>
                ) : null
              }
            />
          )}

          {anomalyTab === 'PENDING_DEDUCTIONS' && (
            <div>
              {queues.pendingDed.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  No pending or disputed Taxi deductions in {billingMonth}.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead>
                      <tr className="text-left font-semibold uppercase tracking-wider text-slate-500">
                        <th className="py-2 pr-3">Cab Reg</th>
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 pr-3">Taxi Reg</th>
                        <th className="py-2 pr-3">Reason &amp; Remarks</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {queues.pendingDed.map(({ cab, item }) => (
                        <tr key={item.deductionId}>
                          <td className="py-2 pr-3 font-mono font-semibold text-slate-900">
                            {cab.vehicleRegNo}
                          </td>
                          <td className="py-2 pr-3 font-mono tabular-nums">
                            {item.date}
                          </td>
                          <td className="py-2 pr-3 font-mono">{item.taxiRegNo}</td>
                          <td className="py-2 pr-3 text-slate-700">
                            {item.reason} {item.remarks ? `· ${item.remarks}` : ''}
                          </td>
                          <td className="py-2 pr-3 font-medium text-amber-700">
                            {item.status}
                          </td>
                          <td className="py-2 text-right font-mono tabular-nums font-semibold text-rose-700">
                            {formatInr(item.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Cab Drill-Down Drawer / Modal */}
      {drillCab && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-slate-900/45 backdrop-blur-[1px]">
          <div className="h-full w-full max-w-3xl overflow-y-auto bg-white p-6 space-y-5 border-l border-slate-200">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900 font-mono">
                  {drillCab.vehicleRegNo} · {drillCab.vehicleTypeName}
                </h3>
                <p className="text-xs text-slate-500">
                  {drillCab.ownerPartyName} · {drillCab.billableCount} billable /{' '}
                  {drillCab.excludedCount} excluded trips
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrillCab(null)}
                className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close drill-down"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              {drillCab.evaluations.map((ev) => {
                const trip = tripById.get(ev.tripId);
                if (!trip) return null;
                return (
                  <div
                    key={ev.tripId}
                    className="rounded-lg border border-slate-200 p-4 space-y-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold text-slate-900">
                          {trip.routeCode || trip.routeId}
                        </span>{' '}
                        <span className="text-slate-500">
                          · {trip.date} ({trip.shiftTime || '-'}) · {trip.direction}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-medium ${
                            ev.billable ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {ev.billable ? 'Billable' : `Excluded (${ev.eligibilityStatus})`}
                        </span>
                        <button
                          type="button"
                          onClick={() => setPlaybackTrip(trip)}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Navigation className="h-3 w-3" />
                          Replay GPS
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-[11px] text-slate-600 font-mono tabular-nums">
                      <div>Plan: {Number(trip.totalKm ?? 0).toFixed(1)} km</div>
                      <div>
                        GPS: {trip.gpsKm != null ? `${Number(trip.gpsKm).toFixed(1)} km` : '—'}
                      </div>
                      <div>GPS Check: {ev.gpsVerification}</div>
                      <div>Special: {ev.specialCase}</div>
                    </div>

                    {(ev.exclusionReasons.length > 0 || ev.flagNotes.length > 0) && (
                      <div className="rounded bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                        {[...ev.exclusionReasons, ...ev.flagNotes].join(' · ')}
                      </div>
                    )}

                    {ev.specialCase === 'DRIVER_NO_SHOW' &&
                      approvedDeductionTripIds.has(trip.id) && (
                        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-[11px] text-amber-900">
                          <div className="flex items-start gap-1.5 font-semibold">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                            <span>
                              Double-Penalty Guard: Approved taxi deduction exists for this no-show
                              trip. Only one penalty can apply — choose which to keep.
                            </span>
                          </div>
                          {isPlatform && canApproveBilling && !isLocked && (
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setActionReason('');
                                  setActionModal({
                                    trip,
                                    action: 'CHOOSE_TAXI_DEDUCTION',
                                    title: 'Keep Approved Taxi Deduction',
                                    subtitle:
                                      'Driver no-show penalty will remain skipped for this trip.',
                                  });
                                }}
                                className={`rounded border px-2.5 py-1 font-medium ${
                                  trip.billingOverride?.penaltyResolution === 'TAXI_DEDUCTION'
                                    ? 'border-emerald-400 bg-emerald-100 text-emerald-900'
                                    : 'border-amber-400 bg-white text-amber-900 hover:bg-amber-100'
                                }`}
                              >
                                Keep Taxi Deduction
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setActionReason('');
                                  setActionModal({
                                    trip,
                                    action: 'CHOOSE_NO_SHOW_PENALTY',
                                    title: 'Apply Driver No-Show Penalty',
                                    subtitle:
                                      'Approved taxi deduction will be skipped in favour of the no-show penalty.',
                                  });
                                }}
                                className={`rounded border px-2.5 py-1 font-medium ${
                                  trip.billingOverride?.penaltyResolution === 'NO_SHOW_PENALTY'
                                    ? 'border-rose-400 bg-rose-100 text-rose-900'
                                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                                }`}
                              >
                                Apply No-Show Penalty
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                    {/* Driver Events Timeline */}
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Driver App Events ({trip.driverEvents?.length ?? 0})
                      </div>
                      {!trip.driverEvents || trip.driverEvents.length === 0 ? (
                        <p className="mt-1 text-[11px] text-slate-500">
                          No driver app events recorded on this trip.
                        </p>
                      ) : (
                        <div className="mt-1 flex flex-wrap gap-2">
                          {trip.driverEvents.map((evt) => (
                            <span
                              key={evt.id}
                              className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700"
                            >
                              {evt.label} ({evt.timestamp.slice(11, 16)})
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* GPS Playback Modal */}
      {playbackTrip && (
        <TripPlaybackModal
          trip={playbackTrip}
          site={sitesMap.get(playbackTrip.siteId) ?? null}
          config={configsMap.get(playbackTrip.clientId) ?? null}
          actorUid={currentUser.uid ?? currentUser.email}
          onClose={() => setPlaybackTrip(null)}
          onSimulated={onRefresh}
        />
      )}

      {/* Audit Reason Action Modal */}
      {actionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleConfirmAction}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {actionModal.title}
              </h3>
              <p className="mt-1 text-xs text-slate-500">{actionModal.subtitle}</p>
            </div>

            {actionModal.action === 'MARK_CANCELLED_AFTER_DISPATCH' && (
              <label className="block text-xs font-medium text-slate-700">
                Cancellation Payout Amount (₹)
                <input
                  type="number"
                  min={0}
                  value={actionCharge}
                  onChange={(e) => setActionCharge(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>
            )}

            <label className="block text-xs font-medium text-slate-700">
              Audit Log Reason (Required)
              <textarea
                required
                minLength={3}
                rows={3}
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder="Enter reason for manual billing reconciliation approval/rejection…"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingAction || actionReason.trim().length < 3}
                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {submittingAction ? 'Saving…' : 'Confirm & Write Audit Log'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Lock Month Modal */}
      {lockModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleLockMonth}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Lock Cab Billing Month ({billingMonth})
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Once locked, {portfolio.cabStatements.length} cab statements and approved
                  taxi deductions are frozen. Further edits require Credit or Debit Notes.
                </p>
              </div>
            </div>

            {lockBlockers.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Outstanding Reconciliation Items
                </div>
                {lockBlockers.map((b) => (
                  <div key={b}>• {b}</div>
                ))}
              </div>
            )}

            <label className="block text-xs font-medium text-slate-700">
              Closure Remarks (Optional)
              <textarea
                rows={2}
                value={lockRemarks}
                onChange={(e) => setLockRemarks(e.target.value)}
                placeholder="e.g., Month-end cab settlements verified against GPS logs."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setLockModalOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={lockingMonth}
                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {lockingMonth ? 'Locking…' : 'Confirm Lock Month'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

interface AnomalyTripTableProps {
  rows: Array<{ cab: CabReconciliationRow; item: TripRecordForRecon }>;
  emptyText: string;
  isPlatform: boolean;
  canApprove: boolean;
  onReplay: (trip: TripRecord) => void;
  renderActions: (
    trip: TripRecord,
    evaluation: TripRecordForRecon['evaluation']
  ) => React.ReactNode;
}

const AnomalyTripTable: React.FC<AnomalyTripTableProps> = ({
  rows,
  emptyText,
  onReplay,
  renderActions,
}) => {
  if (rows.length === 0) {
    return (
      <div className="py-6 text-center text-xs text-slate-500">{emptyText}</div>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200 text-xs">
        <thead>
          <tr className="text-left font-semibold uppercase tracking-wider text-slate-500">
            <th className="py-2 pr-3">Cab Reg</th>
            <th className="py-2 pr-3">Trip &amp; Date</th>
            <th className="py-2 pr-3">Km (Plan / GPS)</th>
            <th className="py-2 pr-3">Issue / Detail</th>
            <th className="py-2 pr-3 text-right">Playback</th>
            <th className="py-2 text-right">Resolution</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map(({ cab, item }) => {
            const { trip, evaluation } = item;
            return (
              <tr key={trip.id}>
                <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900">
                  {cab.vehicleRegNo}
                  <div className="text-[11px] font-sans font-normal text-slate-500">
                    {cab.ownerPartyName}
                  </div>
                </td>
                <td className="py-2.5 pr-3">
                  <span className="font-mono font-medium text-slate-900">
                    {trip.routeCode || trip.routeId}
                  </span>{' '}
                  <span className="text-slate-500">· {trip.date}</span>
                  <div className="text-[11px] text-slate-500">
                    {trip.shiftTime || '-'} · {trip.direction}
                  </div>
                </td>
                <td className="py-2.5 pr-3 font-mono tabular-nums">
                  {Number(trip.totalKm ?? 0).toFixed(1)} /{' '}
                  {trip.gpsKm != null ? Number(trip.gpsKm).toFixed(1) : '—'}
                </td>
                <td className="py-2.5 pr-3 text-slate-700 max-w-[260px]">
                  {evaluation.gpsExceptionReason ||
                    evaluation.exclusionReasons[0] ||
                    evaluation.flagNotes[0] ||
                    evaluation.reconciliationKind}
                </td>
                <td className="py-2.5 pr-3 text-right">
                  <button
                    type="button"
                    onClick={() => onReplay(trip)}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Route className="h-3 w-3" />
                    Replay
                  </button>
                </td>
                <td className="py-2.5 text-right">{renderActions(trip, evaluation)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
