import React from 'react';
import { RotateCcw, Search } from 'lucide-react';
import { getPlusDaysIso, getTodayIso } from '../../services/fleet.service';
import type { ClientRecord, OrgType, VendorRecord } from '../../types/auth';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type { ReportFilterState } from '../../types/reports';

interface ReportFilterBarProps {
  orgType: OrgType;
  filters: ReportFilterState;
  onChange: (next: ReportFilterState) => void;
  onReset: () => void;
  clients: ClientRecord[];
  sites: SiteRecord[];
  vendors: VendorRecord[];
  zones: ZoneRecord[];
  shifts: ShiftRecord[];
  vehicleTypes: VehicleTypeRecord[];
}

export const ReportFilterBar: React.FC<ReportFilterBarProps> = ({
  orgType,
  filters,
  onChange,
  onReset,
  clients,
  sites,
  vendors,
  zones,
  shifts,
  vehicleTypes,
}) => {
  const todayIso = getTodayIso();
  const monthStart = `${todayIso.slice(0, 7)}-01`;

  const setField = <K extends keyof ReportFilterState>(
    key: K,
    value: ReportFilterState[K]
  ) => {
    if (key === 'clientId') {
      onChange({ ...filters, clientId: String(value), siteId: 'ALL' });
      return;
    }
    if (key === 'vendorId') {
      onChange({ ...filters, vendorId: String(value), subVendorId: 'ALL' });
      return;
    }
    onChange({ ...filters, [key]: value });
  };

  const filteredSites =
    filters.clientId === 'ALL'
      ? sites
      : sites.filter((s) => s.clientId === filters.clientId);

  const primaryVendors = vendors.filter((v) => v.level === 'vendor');
  const subVendors = vendors.filter(
    (v) =>
      v.level === 'subvendor' &&
      (filters.vendorId === 'ALL' || v.parentVendorId === filters.vendorId)
  );

  const applyPreset = (preset: 'TODAY' | '7D' | 'MTD' | '30D' | 'ALL') => {
    if (preset === 'TODAY') {
      onChange({ ...filters, fromDate: todayIso, toDate: todayIso });
    } else if (preset === '7D') {
      onChange({ ...filters, fromDate: getPlusDaysIso(-6), toDate: todayIso });
    } else if (preset === 'MTD') {
      onChange({ ...filters, fromDate: monthStart, toDate: todayIso });
    } else if (preset === '30D') {
      onChange({ ...filters, fromDate: getPlusDaysIso(-30), toDate: todayIso });
    } else {
      onChange({ ...filters, fromDate: '', toDate: '' });
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
      {/* Row 1: Date Range + Presets + Search + Reset */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
            <span>From</span>
            <input
              type="date"
              value={filters.fromDate}
              onChange={(e) => setField('fromDate', e.target.value)}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none"
            />
            <span>To</span>
            <input
              type="date"
              value={filters.toDate}
              onChange={(e) => setField('toDate', e.target.value)}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 border border-slate-200 rounded-lg p-0.5 bg-slate-50">
            {(
              [
                ['TODAY', 'Today'],
                ['7D', '7D'],
                ['MTD', 'MTD'],
                ['30D', '30D'],
                ['ALL', 'All'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => applyPreset(id)}
                className="px-2 py-1 text-xs font-medium text-slate-600 hover:bg-white hover:text-slate-900 rounded transition-colors"
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-1 min-w-[220px] max-w-sm">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={filters.searchQuery}
              onChange={(e) => setField('searchQuery', e.target.value)}
              placeholder="Search route, cab, driver, invoice..."
              className="w-full rounded-lg border border-slate-200 pl-8 pr-3 py-1.5 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>
      </div>

      {/* Row 2: Dimensional Selectors */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {orgType !== 'client' && (
          <select
            value={filters.clientId}
            onChange={(e) => setField('clientId', e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="ALL">All Clients</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}

        <select
          value={filters.siteId}
          onChange={(e) => setField('siteId', e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
        >
          <option value="ALL">All Sites</option>
          {filteredSites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        {orgType === 'platform' && (
          <select
            value={filters.vendorId}
            onChange={(e) => setField('vendorId', e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="ALL">All Vendors</option>
            {primaryVendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.legalName}
              </option>
            ))}
          </select>
        )}

        {(orgType === 'platform' || orgType === 'vendor') && (
          <select
            value={filters.subVendorId}
            onChange={(e) => setField('subVendorId', e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="ALL">All Sub-Vendors</option>
            {subVendors.map((sv) => (
              <option key={sv.id} value={sv.id}>
                {sv.legalName}
              </option>
            ))}
          </select>
        )}

        <select
          value={filters.zoneId}
          onChange={(e) => setField('zoneId', e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
        >
          <option value="ALL">All Zones</option>
          {zones.map((z) => (
            <option key={z.id} value={z.id}>
              {z.name}
            </option>
          ))}
        </select>

        <select
          value={filters.shiftId}
          onChange={(e) => setField('shiftId', e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
        >
          <option value="ALL">All Shifts</option>
          {shifts.map((sh) => (
            <option key={sh.id} value={sh.id}>
              {sh.name} ({sh.loginTime})
            </option>
          ))}
        </select>

        <select
          value={filters.vehicleTypeId}
          onChange={(e) => setField('vehicleTypeId', e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
        >
          <option value="ALL">All Vehicle Types</option>
          {vehicleTypes.map((vt) => (
            <option key={vt.id} value={vt.id}>
              {vt.name}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};
