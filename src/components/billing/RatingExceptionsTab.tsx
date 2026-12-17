import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ExternalLink, RefreshCw, Shield } from 'lucide-react';
import { evaluateTripThreeWay, formatInr } from '../../lib/billingMath';
import { reRateTripsBatch } from '../../services/billing.service';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import type { ShiftRecord, ZoneRecord } from '../../types/masters';
import type { RateCardRecord } from '../../types/rateCard';
import type { RosterConfigRecord, TripRecord } from '../../types/roster';

interface RatingExceptionsTabProps {
  currentUser: UserRecord;
  canEditBilling: boolean;
  billingMonth: string;
  trips: TripRecord[];
  rateCards: RateCardRecord[];
  shifts: ShiftRecord[];
  zones: ZoneRecord[];
  clients: ClientRecord[];
  vendors: VendorRecord[];
  configsMap: Map<string, RosterConfigRecord>;
  onReload: () => Promise<void>;
}

export const RatingExceptionsTab: React.FC<RatingExceptionsTabProps> = ({
  currentUser,
  canEditBilling,
  billingMonth,
  trips,
  rateCards,
  shifts,
  zones,
  clients,
  vendors,
  configsMap,
  onReload,
}) => {
  const { showToast } = useToast();
  const [filterMode, setFilterMode] = useState<'ALL' | 'MISSING' | 'UNLOCKED'>('ALL');
  const [reRating, setReRating] = useState(false);
  const [expandedTripId, setExpandedTripId] = useState<string | null>(null);

  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);
  const zoneMap = useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones]);
  const shiftMap = useMemo(() => new Map(shifts.map((s) => [s.id, s])), [shifts]);

  const evaluatedRows = useMemo(() => {
    const candidateTrips = trips.filter(
      (t) =>
        !t.isDeleted &&
        (billingMonth === 'ALL' || t.date.startsWith(billingMonth)) &&
        (t.status === 'Completed' || t.status === 'Taxi Deployed')
    );

    return candidateTrips.map((trip) => {
      const cfg = configsMap.get(trip.clientId) ?? null;
      const evaluation = evaluateTripThreeWay({
        trip,
        rateCards,
        shift: shiftMap.get(trip.shiftId) ?? null,
        config: cfg,
        guardRules: cfg?.guardRules,
        lockedBy: currentUser.name || currentUser.email,
      });
      const storedSnap = trip.rateSnapshot;
      const clientAmt = trip.rateLocked && storedSnap ? storedSnap.clientTotalBillable : evaluation.client.totalAmount;
      const vendorAmt = trip.rateLocked && storedSnap ? storedSnap.vendorTotalPayable : evaluation.vendor.totalAmount;
      const subVendorAmt =
        trip.rateLocked && storedSnap ? storedSnap.subVendorTotalPayable : evaluation.subVendor.totalAmount;
      const clientMargin = Number((clientAmt - vendorAmt).toFixed(2));
      const vendorMargin = trip.subVendorId ? Number((vendorAmt - subVendorAmt).toFixed(2)) : 0;

      const isMissing = trip.billingStatus === 'Rate Missing' || !evaluation.ratingOk;
      return {
        trip,
        evaluation,
        clientAmt,
        vendorAmt,
        subVendorAmt,
        clientMargin,
        vendorMargin,
        isMissing,
      };
    });
  }, [trips, billingMonth, configsMap, rateCards, shiftMap, currentUser]);

  const filteredRows = useMemo(() => {
    return evaluatedRows.filter((r) => {
      if (filterMode === 'MISSING') return r.isMissing;
      if (filterMode === 'UNLOCKED') return !r.trip.rateLocked;
      return true;
    });
  }, [evaluatedRows, filterMode]);

  const summary = useMemo(() => {
    const missingCount = evaluatedRows.filter((r) => r.isMissing).length;
    const unlockedCount = evaluatedRows.filter((r) => !r.trip.rateLocked).length;
    const totalClient = evaluatedRows.reduce((s, r) => s + r.clientAmt, 0);
    const totalVendor = evaluatedRows.reduce((s, r) => s + r.vendorAmt, 0);
    const totalMargin = totalClient - totalVendor;
    return { missingCount, unlockedCount, totalClient, totalVendor, totalMargin };
  }, [evaluatedRows]);

  const handleReRateAll = async (onlyMissingOrUnlocked: boolean) => {
    const targets = evaluatedRows
      .filter((r) =>
        onlyMissingOrUnlocked ? r.isMissing || !r.trip.rateLocked : r.trip.billingStatus !== 'Billed'
      )
      .map((r) => r.trip);

    if (targets.length === 0) {
      showToast({
        title: 'Nothing to re-rate',
        description: 'All eligible unbilled trips are already rated.',
        variant: 'info',
      });
      return;
    }

    setReRating(true);
    try {
      const res = await reRateTripsBatch({
        currentUser,
        trips: targets,
        rateCards,
        shifts,
        configsMap,
      });
      await onReload();
      showToast({
        title: 'Trips re-rated',
        description: `${res.newlyBillableCount} trips valid · ${res.stillMissingCount} still missing rates.`,
        variant: res.stillMissingCount > 0 ? 'warning' : 'success',
      });
    } catch (err) {
      showToast({
        title: 'Re-rate failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setReRating(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setFilterMode('ALL')}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              filterMode === 'ALL'
                ? 'bg-slate-900 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            All Trips ({evaluatedRows.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('MISSING')}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              filterMode === 'MISSING'
                ? 'bg-rose-700 text-white'
                : 'border border-slate-200 bg-white text-rose-700 hover:bg-rose-50'
            }`}
          >
            Rate Missing ({summary.missingCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('UNLOCKED')}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              filterMode === 'UNLOCKED'
                ? 'bg-amber-700 text-white'
                : 'border border-slate-200 bg-white text-amber-700 hover:bg-amber-50'
            }`}
          >
            Unlocked Closures ({summary.unlockedCount})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="text-slate-600">
            Margin:{' '}
            <span
              className={`font-mono font-semibold ${
                summary.totalMargin >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {formatInr(summary.totalMargin, false)}
            </span>
          </div>
          {canEditBilling && (
            <button
              type="button"
              disabled={reRating}
              onClick={() => void handleReRateAll(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${reRating ? 'animate-spin' : ''}`} />
              {reRating ? 'Re-rating...' : 'Re-rate Exceptions & Unlocked'}
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">Date / Route</th>
                <th className="px-4 py-2.5 text-left font-semibold">Client / Operator</th>
                <th className="px-4 py-2.5 text-left font-semibold">Zone / Vehicle</th>
                <th className="px-4 py-2.5 text-right font-semibold">Client</th>
                <th className="px-4 py-2.5 text-right font-semibold">Vendor</th>
                <th className="px-4 py-2.5 text-right font-semibold">Sub-Vendor</th>
                <th className="px-4 py-2.5 text-right font-semibold">Gross Margin</th>
                <th className="px-4 py-2.5 text-left font-semibold">Rating Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                    No trips matching the selected filter for this period.
                  </td>
                </tr>
              ) : (
                filteredRows.map(
                  ({
                    trip,
                    evaluation,
                    clientAmt,
                    vendorAmt,
                    subVendorAmt,
                    clientMargin,
                    vendorMargin,
                    isMissing,
                  }) => {
                    const cli = clientMap.get(trip.clientId);
                    const vnd = trip.vendorId ? vendorMap.get(trip.vendorId) : undefined;
                    const sub = trip.subVendorId ? vendorMap.get(trip.subVendorId) : undefined;
                    const zObj = zoneMap.get(evaluation.client.zoneUsed || trip.stops[0]?.zoneId || '');
                    const isExpanded = expandedTripId === trip.id;

                    return (
                      <React.Fragment key={trip.id}>
                        <tr
                          onClick={() => setExpandedTripId(isExpanded ? null : trip.id)}
                          className="cursor-pointer hover:bg-slate-50"
                        >
                          <td className="px-4 py-2.5">
                            <p className="font-mono font-semibold text-slate-900">
                              {trip.date} · {trip.routeCode || trip.routeId}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {trip.direction} · {trip.vehicleRegNo || 'No Cab'}
                              {trip.isClubbed ? ' · Clubbed' : ''}
                            </p>
                          </td>
                          <td className="px-4 py-2.5">
                            <p className="font-medium text-slate-800">{cli?.name || trip.clientId}</p>
                            <p className="text-[11px] text-slate-500">
                              {vnd ? vnd.tradeName || vnd.legalName : 'No Vendor'}
                              {sub ? ` -> ${sub.tradeName || sub.legalName}` : ''}
                            </p>
                          </td>
                          <td className="px-4 py-2.5">
                            <p className="text-slate-800">
                              {zObj ? `${zObj.name} (${zObj.code})` : evaluation.client.zoneUsed || '-'}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {trip.vehicleTypeName || trip.vehicleTypeId} ·{' '}
                              {(trip.closure?.actualKm ?? trip.actualKm ?? trip.totalKm ?? 0).toFixed(1)}{' '}
                              km
                            </p>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {formatInr(clientAmt)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                            {formatInr(vendorAmt)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                            {trip.subVendorId ? formatInr(subVendorAmt) : '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            <p
                              className={`font-semibold ${
                                clientMargin >= 0 ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              {formatInr(clientMargin)}
                            </p>
                            {trip.subVendorId && (
                              <p className="text-[11px] text-slate-500">
                                V–S: {formatInr(vendorMargin)}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                            {isMissing ? (
                              <div className="space-y-1">
                                <p className="inline-flex items-center gap-1 font-semibold text-rose-700">
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  Rate Missing
                                </p>
                                <p className="text-[11px] text-rose-600 max-w-[220px] truncate">
                                  {evaluation.missingReasons[0] || trip.ratingMissingReason}
                                </p>
                                <Link
                                  to="/rate-cards"
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700 hover:underline"
                                >
                                  Fix Rate Card
                                  <ExternalLink className="h-3 w-3" />
                                </Link>
                              </div>
                            ) : (
                              <div className="space-y-0.5">
                                <p className="inline-flex items-center gap-1 font-medium text-emerald-700">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  {trip.billingStatus || 'Billable'}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  {trip.rateLocked ? 'Rate Locked' : 'Closure Pending Approval'}
                                </p>
                              </div>
                            )}
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="bg-slate-50/80">
                            <td colSpan={8} className="px-6 py-4">
                              <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs">
                                {[
                                  { label: 'Client Rate Card', data: evaluation.client },
                                  { label: 'Vendor Rate Card', data: evaluation.vendor },
                                  { label: 'Sub-Vendor Rate Card', data: evaluation.subVendor },
                                ].map((panel) => (
                                  <div
                                    key={panel.label}
                                    className="rounded-lg border border-slate-200 bg-white p-3 space-y-1.5"
                                  >
                                    <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                                      <span className="font-semibold text-slate-900">{panel.label}</span>
                                      <span className="text-[11px] text-slate-500">
                                        {panel.data.partyId
                                          ? panel.data.found
                                            ? panel.data.rateCardName || 'Matched'
                                            : 'Missing / Expired'
                                          : 'Not Applicable'}
                                      </span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-y-1 text-[11px]">
                                      <span className="text-slate-500">Clubbing Rule</span>
                                      <span className="text-right font-mono">{panel.data.clubbingMode}</span>
                                      <span className="text-slate-500">Base Zone Rate</span>
                                      <span className="text-right font-mono">{formatInr(panel.data.baseRate)}</span>
                                      <span className="text-slate-500 flex items-center gap-1">
                                        <Shield className="h-3 w-3 text-indigo-500" /> Guard Route Charge
                                      </span>
                                      <span className="text-right font-mono">{formatInr(panel.data.guardAmount)}</span>
                                      <span className="text-slate-500">Night + Wait + Toll/Park</span>
                                      <span className="text-right font-mono">
                                        {formatInr(
                                          panel.data.nightAmount +
                                            panel.data.waitingAmount +
                                            panel.data.tollAmount +
                                            panel.data.parkingAmount +
                                            panel.data.deadKmAmount
                                        )}
                                      </span>
                                      <span className="text-slate-500">Penalties</span>
                                      <span className="text-right font-mono text-rose-700">
                                        -{formatInr(panel.data.penaltyAmount)}
                                      </span>
                                      <span className="font-semibold text-slate-900 pt-1 border-t border-slate-100">
                                        Party Total
                                      </span>
                                      <span className="text-right font-mono font-bold text-slate-900 pt-1 border-t border-slate-100">
                                        {formatInr(panel.data.totalAmount)}
                                      </span>
                                    </div>
                                    {!panel.data.found && panel.data.reason && (
                                      <p className="text-[11px] text-rose-600 pt-1">{panel.data.reason}</p>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  }
                )
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
