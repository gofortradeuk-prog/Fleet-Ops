import React, { useMemo, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { getRate } from '../../lib/rateResolver';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import type { VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type { RateCardRecord, RateShiftType, RateTripType } from '../../types/rateCard';

interface MarginPreviewPanelProps {
  currentUser: UserRecord;
  rateCards: RateCardRecord[];
  clients: ClientRecord[];
  vendors: VendorRecord[];
  zones: ZoneRecord[];
  vehicleTypes: VehicleTypeRecord[];
}

export const MarginPreviewPanel: React.FC<MarginPreviewPanelProps> = ({
  currentUser,
  rateCards,
  clients,
  vendors,
  zones,
  vehicleTypes,
}) => {
  const primaryVendors = useMemo(
    () => vendors.filter((v) => v.level === 'vendor' && !v.isDeleted),
    [vendors]
  );
  const subVendors = useMemo(
    () => vendors.filter((v) => v.level === 'subvendor' && !v.isDeleted),
    [vendors]
  );

  const [selectedClientId, setSelectedClientId] = useState(clients[0]?.id ?? '');
  const [selectedVendorId, setSelectedVendorId] = useState(
    currentUser.orgType === 'vendor' ? currentUser.orgId : primaryVendors[0]?.id ?? ''
  );
  const [selectedSubVendorId, setSelectedSubVendorId] = useState(
    currentUser.orgType === 'subvendor' ? currentUser.orgId : subVendors[0]?.id ?? ''
  );
  const [selectedZoneId, setSelectedZoneId] = useState('ALL');
  const [selectedVehicleTypeId, setSelectedVehicleTypeId] = useState('ALL');
  const [tripType, setTripType] = useState<RateTripType>('PICKUP');
  const [shiftType, setShiftType] = useState<RateShiftType>('DAY');
  const [tripDate, setTripDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [escortRequired, setEscortRequired] = useState(false);

  const canSeeClientCard = currentUser.orgType === 'platform' || currentUser.orgType === 'client';
  const canSeeVendorCard =
    currentUser.orgType === 'platform' || currentUser.orgType === 'vendor';

  const effectiveClientId = selectedClientId || clients[0]?.id || '';
  const effectiveVendorId =
    currentUser.orgType === 'vendor'
      ? currentUser.orgId
      : selectedVendorId || primaryVendors[0]?.id || '';

  const filteredSubVendors = useMemo(
    () =>
      subVendors.filter(
        (sv) => !effectiveVendorId || sv.parentVendorId === effectiveVendorId
      ),
    [subVendors, effectiveVendorId]
  );

  const effectiveSubVendorId =
    currentUser.orgType === 'subvendor'
      ? currentUser.orgId
      : filteredSubVendors.some((s) => s.id === selectedSubVendorId)
      ? selectedSubVendorId
      : filteredSubVendors[0]?.id ?? '';

  const targetZones = useMemo(() => {
    const clientZones = zones.filter((z) => !effectiveClientId || z.clientId === effectiveClientId);
    if (selectedZoneId === 'ALL') return clientZones;
    return clientZones.filter((z) => z.id === selectedZoneId);
  }, [zones, effectiveClientId, selectedZoneId]);

  const targetVehicleTypes = useMemo(() => {
    if (selectedVehicleTypeId === 'ALL') return vehicleTypes;
    return vehicleTypes.filter((vt) => vt.id === selectedVehicleTypeId);
  }, [vehicleTypes, selectedVehicleTypeId]);

  const rows = useMemo(() => {
    const list: Array<{
      key: string;
      zoneLabel: string;
      vehicleLabel: string;
      clientRate: number | null;
      vendorRate: number | null;
      subVendorRate: number | null;
      platformMargin: number | null;
      platformMarginPct: number | null;
      vendorMargin: number | null;
      vendorMarginPct: number | null;
    }> = [];

    for (const z of targetZones) {
      for (const vt of targetVehicleTypes) {
        const cRes =
          canSeeClientCard && effectiveClientId
            ? getRate(
                { type: 'CLIENT', partyId: effectiveClientId, clientId: effectiveClientId },
                z.id,
                vt.id,
                tripType,
                shiftType,
                tripDate,
                { rateCards, escortRequired }
              )
            : null;

        const vRes =
          canSeeVendorCard && effectiveVendorId
            ? getRate(
                { type: 'VENDOR', partyId: effectiveVendorId, clientId: effectiveClientId },
                z.id,
                vt.id,
                tripType,
                shiftType,
                tripDate,
                { rateCards, escortRequired }
              )
            : null;

        const svRes = effectiveSubVendorId
          ? getRate(
              { type: 'SUB_VENDOR', partyId: effectiveSubVendorId, clientId: effectiveClientId },
              z.id,
              vt.id,
              tripType,
              shiftType,
              tripDate,
              { rateCards, escortRequired }
            )
          : null;

        const clientRate = cRes?.found ? cRes.totalTripRate : null;
        const vendorRate = vRes?.found ? vRes.totalTripRate : null;
        const subVendorRate = svRes?.found ? svRes.totalTripRate : null;

        const platformMargin =
          clientRate !== null && vendorRate !== null ? clientRate - vendorRate : null;
        const platformMarginPct =
          platformMargin !== null && clientRate && clientRate > 0
            ? Number(((platformMargin / clientRate) * 100).toFixed(1))
            : null;

        const vendorMargin =
          vendorRate !== null && subVendorRate !== null ? vendorRate - subVendorRate : null;
        const vendorMarginPct =
          vendorMargin !== null && vendorRate && vendorRate > 0
            ? Number(((vendorMargin / vendorRate) * 100).toFixed(1))
            : null;

        list.push({
          key: `${z.id}_${vt.id}`,
          zoneLabel: `${z.code} · ${z.name}`,
          vehicleLabel: `${vt.code} · ${vt.name}`,
          clientRate,
          vendorRate,
          subVendorRate,
          platformMargin,
          platformMarginPct,
          vendorMargin,
          vendorMarginPct,
        });
      }
    }

    return list;
  }, [
    targetZones,
    targetVehicleTypes,
    canSeeClientCard,
    canSeeVendorCard,
    effectiveClientId,
    effectiveVendorId,
    effectiveSubVendorId,
    tripType,
    shiftType,
    tripDate,
    rateCards,
    escortRequired,
  ]);

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-blue-600" />
              Zone × Vehicle Margin Preview
            </h2>
            <p className="text-xs text-slate-500">
              Compare billing vs payout rates and margins across levels while honoring party rate
              isolation.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={escortRequired}
              onChange={(e) => setEscortRequired(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            Include Guard Route Charge
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs font-medium text-slate-600">Client</label>
            <select
              value={effectiveClientId}
              onChange={(e) => setSelectedClientId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>

          {canSeeVendorCard && (
            <div>
              <label className="block text-xs font-medium text-slate-600">Vendor</label>
              <select
                value={effectiveVendorId}
                disabled={currentUser.orgType === 'vendor'}
                onChange={(e) => setSelectedVendorId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs disabled:bg-slate-100"
              >
                <option value="">No vendor selected</option>
                {primaryVendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.legalName} ({v.code})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-600">Sub-vendor</label>
            <select
              value={effectiveSubVendorId}
              disabled={currentUser.orgType === 'subvendor'}
              onChange={(e) => setSelectedSubVendorId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs disabled:bg-slate-100"
            >
              <option value="">No sub-vendor selected</option>
              {filteredSubVendors.map((sv) => (
                <option key={sv.id} value={sv.id}>
                  {sv.legalName} ({sv.code})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600">Trip Date</label>
            <input
              type="date"
              value={tripDate}
              onChange={(e) => setTripDate(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600">Zone Filter</label>
            <select
              value={selectedZoneId}
              onChange={(e) => setSelectedZoneId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="ALL">All Client Zones</option>
              {zones
                .filter((z) => !effectiveClientId || z.clientId === effectiveClientId)
                .map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.code} · {z.name}
                  </option>
                ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600">Vehicle Type</label>
            <select
              value={selectedVehicleTypeId}
              onChange={(e) => setSelectedVehicleTypeId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="ALL">All Vehicle Types</option>
              {vehicleTypes.map((vt) => (
                <option key={vt.id} value={vt.id}>
                  {vt.code} · {vt.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600">Trip Type</label>
            <select
              value={tripType}
              onChange={(e) => setTripType(e.target.value as RateTripType)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="PICKUP">PICKUP</option>
              <option value="DROP">DROP</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600">Shift Type</label>
            <select
              value={shiftType}
              onChange={(e) => setShiftType(e.target.value as RateShiftType)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="DAY">Day Shift</option>
              <option value="NIGHT">Night Shift</option>
            </select>
          </div>
        </div>
      </div>

      {/* Margin Comparison Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-3 pl-5 pr-3">Zone</th>
                <th className="px-3 py-3">Vehicle Type</th>
                {canSeeClientCard && <th className="px-3 py-3 text-right">Client Rate</th>}
                {canSeeVendorCard && <th className="px-3 py-3 text-right">Vendor Rate</th>}
                <th className="px-3 py-3 text-right">Sub-vendor Rate</th>
                {canSeeClientCard && canSeeVendorCard && (
                  <th className="px-3 py-3 text-right">Platform Margin</th>
                )}
                {canSeeVendorCard && (
                  <th className="py-3 pl-3 pr-5 text-right">Vendor → Sub-vendor Margin</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    Select a client with zones and vehicle types to preview margins.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.key} className="hover:bg-slate-50/70">
                    <td className="py-3 pl-5 pr-3 font-medium text-slate-900">{r.zoneLabel}</td>
                    <td className="px-3 py-3 text-slate-700">{r.vehicleLabel}</td>
                    {canSeeClientCard && (
                      <td className="px-3 py-3 text-right tabular-nums font-medium text-slate-900">
                        {r.clientRate !== null ? `₹${r.clientRate.toLocaleString()}` : '—'}
                      </td>
                    )}
                    {canSeeVendorCard && (
                      <td className="px-3 py-3 text-right tabular-nums font-medium text-slate-900">
                        {r.vendorRate !== null ? `₹${r.vendorRate.toLocaleString()}` : '—'}
                      </td>
                    )}
                    <td className="px-3 py-3 text-right tabular-nums font-medium text-slate-900">
                      {r.subVendorRate !== null ? `₹${r.subVendorRate.toLocaleString()}` : '—'}
                    </td>
                    {canSeeClientCard && canSeeVendorCard && (
                      <td className="px-3 py-3 text-right tabular-nums font-semibold">
                        {r.platformMargin !== null ? (
                          <span
                            className={
                              r.platformMargin >= 0 ? 'text-emerald-700' : 'text-red-700'
                            }
                          >
                            ₹{r.platformMargin.toLocaleString()} ({r.platformMarginPct}%)
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    )}
                    {canSeeVendorCard && (
                      <td className="py-3 pl-3 pr-5 text-right tabular-nums font-semibold">
                        {r.vendorMargin !== null ? (
                          <span
                            className={
                              r.vendorMargin >= 0 ? 'text-emerald-700' : 'text-red-700'
                            }
                          >
                            ₹{r.vendorMargin.toLocaleString()} ({r.vendorMarginPct}%)
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
