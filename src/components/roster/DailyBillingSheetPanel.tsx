import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Download } from 'lucide-react';
import {
  computeDailyRosterBilling,
  type DailyRosterBillingLine,
  type PartyBillingSummary,
} from '../../lib/dailyRosterBilling';
import {
  exportDailyBillingSheetExcel,
  type DailyBillingSheetScope,
} from '../../lib/dailyRosterBillingExport';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import type { VehicleRecord } from '../../types/fleet';
import type { GuardRulesConfig } from '../../types/guard';
import type { ShiftRecord, VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type { RateCardRecord } from '../../types/rateCard';
import type { RosterRecord } from '../../types/roster';

interface DailyBillingSheetPanelProps {
  activeRoster: RosterRecord;
  dateRosters: RosterRecord[];
  rateCards: RateCardRecord[];
  clients: ClientRecord[];
  vendors: VendorRecord[];
  vehicles?: VehicleRecord[];
  zones: ZoneRecord[];
  shifts: ShiftRecord[];
  vehicleTypes: VehicleTypeRecord[];
  guardRules?: Partial<GuardRulesConfig>;
  userProfile: UserRecord;
  onExported?: (msg: string) => void;
}

type SubTab = 'SUMMARY' | 'CLIENT' | 'VENDOR' | 'SUB_VENDOR' | 'ATTACH_CAB';

function formatInr(amount: number): string {
  return `₹${Number(amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export const DailyBillingSheetPanel: React.FC<DailyBillingSheetPanelProps> = ({
  activeRoster,
  dateRosters,
  rateCards,
  clients,
  vendors,
  vehicles,
  zones,
  shifts,
  vehicleTypes,
  guardRules,
  userProfile,
  onExported,
}) => {
  const allowClient = userProfile.orgType === 'platform' || userProfile.orgType === 'client';
  const allowVendor = userProfile.orgType === 'platform' || userProfile.orgType === 'vendor';
  const allowSubVendor =
    userProfile.orgType === 'platform' ||
    userProfile.orgType === 'vendor' ||
    userProfile.orgType === 'subvendor';
  const allowAttachCab = userProfile.orgType === 'platform' || userProfile.orgType === 'vendor';

  const defaultTab: SubTab =
    userProfile.orgType === 'client'
      ? 'CLIENT'
      : userProfile.orgType === 'subvendor'
      ? 'SUB_VENDOR'
      : 'SUMMARY';

  const [scopeMode, setScopeMode] = useState<'ACTIVE' | 'DATE_ALL'>('DATE_ALL');
  const [subTab, setSubTab] = useState<SubTab>(defaultTab);
  const [partyFilter, setPartyFilter] = useState<string>('ALL');

  const scopedRosters = useMemo(() => {
    if (scopeMode === 'ACTIVE') return [activeRoster];
    const sameDate = dateRosters.filter((r) => !r.isDeleted && r.date === activeRoster.date);
    return sameDate.length > 0 ? sameDate : [activeRoster];
  }, [scopeMode, activeRoster, dateRosters]);

  const billing = useMemo(
    () =>
      computeDailyRosterBilling({
        rosters: scopedRosters,
        rateCards,
        clients,
        vendors,
        vehicles,
        zones,
        shifts,
        vehicleTypes,
        guardRules,
      }),
    [scopedRosters, rateCards, clients, vendors, vehicles, zones, shifts, vehicleTypes, guardRules]
  );

  const missingRateCount =
    (allowClient ? billing.totals.clientMissingRates : 0) +
    (allowVendor ? billing.totals.vendorMissingRates : 0) +
    (allowSubVendor ? billing.totals.subVendorMissingRates : 0) +
    (allowAttachCab ? billing.totals.attachCabMissingRates : 0);

  const handleDownload = (scope: DailyBillingSheetScope) => {
    exportDailyBillingSheetExcel({
      data: billing,
      scope,
      orgType: userProfile.orgType,
    });
    onExported?.(
      scope === 'ALL'
        ? 'Combined Daily Billing Sheet downloaded'
        : `Daily ${scope.replace('_', '-').toLowerCase()} billing sheet downloaded`
    );
  };

  const renderSummaryTable = (rows: PartyBillingSummary[], emptyText: string) => {
    if (rows.length === 0) {
      return <div className="p-8 text-center text-xs text-slate-500">{emptyText}</div>;
    }
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-2.5">Party</th>
              <th className="px-3 py-2.5 text-right">Routes</th>
              <th className="px-3 py-2.5 text-right">Priced / Missing</th>
              <th className="px-3 py-2.5 text-right">Billing KM</th>
              <th className="px-3 py-2.5 text-right">Base</th>
              <th className="px-3 py-2.5 text-right">Guard</th>
              <th className="px-3 py-2.5 text-right">Night</th>
              <th className="px-4 py-2.5 text-right">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((s) => (
              <tr key={`${s.partyType}_${s.partyId}`} className="hover:bg-slate-50/70">
                <td className="px-4 py-2.5 font-medium text-slate-900">
                  {s.partyName}
                  <span className="ml-2 text-[11px] font-normal text-slate-400">
                    {s.partyType.replace('_', '-')}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800">{s.routeCount}</td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                  <span className="text-emerald-700">{s.pricedRoutes}</span>
                  <span className="mx-1 text-slate-300">/</span>
                  <span className={s.missingRateRoutes > 0 ? 'font-semibold text-amber-700' : 'text-slate-400'}>
                    {s.missingRateRoutes}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                  {s.totalKm.toFixed(1)}
                </td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                  {formatInr(s.baseTotal)}
                </td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                  {formatInr(s.guardTotal)}
                </td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                  {formatInr(s.nightTotal)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                  {formatInr(s.grandTotal)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  const renderLinesTable = (kind: 'CLIENT' | 'VENDOR' | 'SUB_VENDOR' | 'ATTACH_CAB') => {
    const baseLines: DailyRosterBillingLine[] = billing.lines.filter((l) => {
      if (kind === 'VENDOR' && !l.vendorId) return false;
      if (kind === 'SUB_VENDOR' && !l.subVendorId) return false;
      if (kind === 'ATTACH_CAB' && !l.isAttachedCab) return false;
      if (partyFilter !== 'ALL') {
        if (kind === 'CLIENT' && l.clientId !== partyFilter) return false;
        if (kind === 'VENDOR' && l.vendorId !== partyFilter) return false;
        if (kind === 'SUB_VENDOR' && l.subVendorId !== partyFilter) return false;
        if (kind === 'ATTACH_CAB' && l.vehicleId !== partyFilter) return false;
      }
      return true;
    });

    if (baseLines.length === 0) {
      return (
        <div className="p-10 text-center text-sm text-slate-500">
          {kind === 'VENDOR'
            ? 'No routes have a vendor assigned yet.'
            : kind === 'SUB_VENDOR'
            ? 'No routes have a sub-vendor assigned yet.'
            : kind === 'ATTACH_CAB'
            ? 'No routes have an attached cab assigned yet.'
            : 'No routes found in this roster scope.'}
        </div>
      );
    }

    return (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-2.5 whitespace-nowrap">Route / Shift</th>
              <th className="px-3 py-2.5 whitespace-nowrap">
                {kind === 'CLIENT'
                  ? 'Client'
                  : kind === 'VENDOR'
                  ? 'Vendor'
                  : kind === 'SUB_VENDOR'
                  ? 'Sub-Vendor'
                  : 'Attach Cab / Owner'}
              </th>
              <th className="px-3 py-2.5 whitespace-nowrap">Zone</th>
              <th className="px-3 py-2.5 whitespace-nowrap">Cab / Type</th>
              <th className="px-3 py-2.5 text-right whitespace-nowrap">Billing KM</th>
              <th className="px-3 py-2.5 whitespace-nowrap">Rate Card / Mode</th>
              <th className="px-3 py-2.5 text-right whitespace-nowrap">Base</th>
              <th className="px-3 py-2.5 text-right whitespace-nowrap">Guard</th>
              <th className="px-3 py-2.5 text-right whitespace-nowrap">Night</th>
              <th className="px-4 py-2.5 text-right whitespace-nowrap">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {baseLines.map((l) => {
              const br =
                kind === 'CLIENT'
                  ? l.client
                  : kind === 'VENDOR'
                  ? l.vendor
                  : kind === 'SUB_VENDOR'
                  ? l.subVendor
                  : l.attachCab;
              const partyName =
                kind === 'CLIENT'
                  ? l.clientName
                  : kind === 'VENDOR'
                  ? l.vendorName
                  : kind === 'SUB_VENDOR'
                  ? l.subVendorName
                  : l.attachCabOwnerName
                  ? `${l.vehicleRegNo} — ${l.attachCabOwnerName}`
                  : l.vehicleRegNo;
              return (
                <tr key={l.key} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <div className="font-mono font-semibold text-slate-900">{l.routeCode}</div>
                    <div className="text-[11px] text-slate-500">
                      {l.direction} · {l.shiftTime}
                      {l.isClubbed ? ' · Clubbed' : ''}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-slate-800 whitespace-nowrap">
                    <div className="font-medium">{partyName}</div>
                    {(kind === 'SUB_VENDOR' || kind === 'ATTACH_CAB') && (
                      <div className="text-[11px] text-slate-500">Parent: {l.vendorName}</div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <span className="font-mono font-semibold text-slate-800">{l.zoneCode}</span>
                    <div className="text-[11px] text-slate-500 truncate max-w-[140px]">{l.zoneName}</div>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <div className="font-mono text-slate-800">{l.vehicleRegNo}</div>
                    <div className="text-[11px] text-slate-500">{l.vehicleTypeName} · {l.seatsUsed} seat(s)</div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                    <div className="text-slate-900">{l.billingKm.toFixed(1)} km</div>
                    <div className="text-[10px] text-slate-400">
                      {l.kmSource === 'ACADEMY_DETOUR' ? 'Academy detour' : 'Route KM'}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    {br.found ? (
                      <>
                        <div className="text-slate-800 truncate max-w-[160px]">{br.rateCardName || 'Matched'}</div>
                        <div className="text-[10px] text-slate-500">
                          {br.pricingMode === 'DISTANCE_SLAB' ? 'Distance Slab' : 'Zone Fixed'}
                        </div>
                      </>
                    ) : (
                      <div className="text-amber-700 font-medium text-[11px]">
                        {br.expiredCardOnly ? 'Expired rate card' : 'Rate missing'}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatInr(br.baseRate)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatInr(br.guardCharge)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatInr(br.nightCharge)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                    {formatInr(br.total)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  const partyOptions =
    subTab === 'CLIENT'
      ? billing.clientSummaries
      : subTab === 'VENDOR'
      ? billing.vendorSummaries
      : subTab === 'SUB_VENDOR'
      ? billing.subVendorSummaries
      : billing.attachCabSummaries;

  return (
    <div className="space-y-5">
      {/* Scope & Export Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setScopeMode('DATE_ALL')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                scopeMode === 'DATE_ALL'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Rosters on {activeRoster.date} ({dateRosters.filter((r) => !r.isDeleted && r.date === activeRoster.date).length || 1})
            </button>
            <button
              type="button"
              onClick={() => setScopeMode('ACTIVE')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                scopeMode === 'ACTIVE'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Active Roster ({activeRoster.direction === 'PICKUP' ? 'LOGIN' : 'LOGOUT'})
            </button>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            {billing.routeCount} routes · {billing.totals.totalBillingKm.toFixed(1)} billing km
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleDownload('ALL')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            All Billing Sheets
          </button>
          {allowClient && (
            <button
              type="button"
              onClick={() => handleDownload('CLIENT')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Client Excel
            </button>
          )}
          {allowVendor && (
            <button
              type="button"
              onClick={() => handleDownload('VENDOR')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Vendor Excel
            </button>
          )}
          {allowSubVendor && (
            <button
              type="button"
              onClick={() => handleDownload('SUB_VENDOR')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Sub-Vendor Excel
            </button>
          )}
          {allowAttachCab && (
            <button
              type="button"
              onClick={() => handleDownload('ATTACH_CAB')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Attach Cab Excel
            </button>
          )}
        </div>
      </div>

      {/* Missing Rates Notice */}
      {missingRateCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
            <span>
              {missingRateCount} route-party rate lookup(s) do not have a matching active rate card or slab. Assign rates to calculate complete daily totals.
            </span>
          </div>
          <Link to="/rate-cards" className="font-semibold text-amber-950 underline hover:text-amber-700 whitespace-nowrap">
            Manage Rate Cards
          </Link>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {allowClient && (
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">Client Billable</div>
            <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
              {formatInr(billing.totals.clientTotal)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              Base {formatInr(billing.totals.clientBase)} · Guard {formatInr(billing.totals.clientGuard)}
            </div>
          </div>
        )}
        {allowVendor && (
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">Vendor Payable</div>
            <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
              {formatInr(billing.totals.vendorTotal)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              Base {formatInr(billing.totals.vendorBase)} · Guard {formatInr(billing.totals.vendorGuard)}
            </div>
          </div>
        )}
        {allowSubVendor && (
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">Sub-Vendor Payable</div>
            <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
              {formatInr(billing.totals.subVendorTotal)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {billing.subVendorSummaries.length} active sub-vendor(s)
            </div>
          </div>
        )}
        {allowAttachCab && (
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">Attach Cab Payable</div>
            <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
              {formatInr(billing.totals.attachCabTotal)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {billing.attachCabSummaries.length} attached cab(s)
            </div>
          </div>
        )}
        {allowClient && allowVendor && (
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">Estimated Daily Margin</div>
            <div
              className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
                billing.totals.grossMargin >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {formatInr(billing.totals.grossMargin)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {billing.totals.marginPct.toFixed(1)}% of client billing
            </div>
          </div>
        )}
      </div>

      {/* Sheet Tabs & Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {allowClient && allowVendor && (
              <button
                type="button"
                onClick={() => {
                  setSubTab('SUMMARY');
                  setPartyFilter('ALL');
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  subTab === 'SUMMARY' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Summary
              </button>
            )}
            {allowClient && (
              <button
                type="button"
                onClick={() => {
                  setSubTab('CLIENT');
                  setPartyFilter('ALL');
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  subTab === 'CLIENT' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Client Sheet ({billing.lines.length})
              </button>
            )}
            {allowVendor && (
              <button
                type="button"
                onClick={() => {
                  setSubTab('VENDOR');
                  setPartyFilter('ALL');
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  subTab === 'VENDOR' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Vendor Sheet ({billing.lines.filter((l) => Boolean(l.vendorId)).length})
              </button>
            )}
            {allowSubVendor && (
              <button
                type="button"
                onClick={() => {
                  setSubTab('SUB_VENDOR');
                  setPartyFilter('ALL');
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  subTab === 'SUB_VENDOR' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sub-Vendor Sheet ({billing.lines.filter((l) => Boolean(l.subVendorId)).length})
              </button>
            )}
            {allowAttachCab && (
              <button
                type="button"
                onClick={() => {
                  setSubTab('ATTACH_CAB');
                  setPartyFilter('ALL');
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  subTab === 'ATTACH_CAB' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Attach Cab Sheet ({billing.lines.filter((l) => l.isAttachedCab).length})
              </button>
            )}
          </div>

          {subTab !== 'SUMMARY' && partyOptions.length > 1 && (
            <select
              value={partyFilter}
              onChange={(e) => setPartyFilter(e.target.value)}
              aria-label="Filter by party"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              <option value="ALL">All Parties</option>
              {partyOptions.map((p) => (
                <option key={p.partyId} value={p.partyId}>
                  {p.partyName}
                </option>
              ))}
            </select>
          )}
        </div>

        {subTab === 'SUMMARY' ? (
          <div className="divide-y divide-slate-200">
            {allowClient && (
              <div>
                <div className="bg-slate-50/70 px-5 py-2 text-xs font-semibold text-slate-700">
                  Client Summary
                </div>
                {renderSummaryTable(billing.clientSummaries, 'No client routes found.')}
              </div>
            )}
            {allowVendor && (
              <div>
                <div className="bg-slate-50/70 px-5 py-2 text-xs font-semibold text-slate-700">
                  Vendor Summary
                </div>
                {renderSummaryTable(billing.vendorSummaries, 'No vendor-assigned routes found yet.')}
              </div>
            )}
            {allowSubVendor && (
              <div>
                <div className="bg-slate-50/70 px-5 py-2 text-xs font-semibold text-slate-700">
                  Sub-Vendor Summary
                </div>
                {renderSummaryTable(billing.subVendorSummaries, 'No sub-vendor-assigned routes found yet.')}
              </div>
            )}
            {allowAttachCab && (
              <div>
                <div className="bg-slate-50/70 px-5 py-2 text-xs font-semibold text-slate-700">
                  Attach Cab Summary
                </div>
                {renderSummaryTable(billing.attachCabSummaries, 'No attach cab routes found yet.')}
              </div>
            )}
          </div>
        ) : (
          renderLinesTable(subTab)
        )}
      </div>
    </div>
  );
};
