import React, { useMemo, useState } from 'react';
import { History, Search, Smartphone } from 'lucide-react';
import type { VendorRecord } from '../../types/auth';
import type { DriverVehicleMappingRecord } from '../../types/fleet';

interface DutyMappingLogPanelProps {
  mappings: DriverVehicleMappingRecord[];
  vendors: VendorRecord[];
}

export const DutyMappingLogPanel: React.FC<DutyMappingLogPanelProps> = ({
  mappings,
  vendors,
}) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<
    'ALL' | 'DEFAULT_ASSIGNMENT' | 'DAILY_DUTY_CHECKIN'
  >('ALL');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mappings
      .filter((m) => !m.isDeleted)
      .filter((m) => (typeFilter === 'ALL' ? true : m.mappingType === typeFilter))
      .filter((m) => {
        if (!q) return true;
        return `${m.regNo} ${m.driverName} ${m.dutyDate || ''} ${m.notes || ''}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => (b.assignedFrom || '').localeCompare(a.assignedFrom || ''));
  }, [mappings, search, typeFilter]);

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-900 flex items-center gap-2">
            <History className="h-4 w-4 text-slate-500" />
            Driver–Vehicle Mapping & Daily Duty Check-In Log
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Tracks default cab attachments and daily driver check-ins with phone GPS readiness.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search cab reg or driver…"
              className="rounded-lg border border-slate-300 pl-8 pr-3 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Mapping Events</option>
            <option value="DAILY_DUTY_CHECKIN">Daily Duty Check-Ins</option>
            <option value="DEFAULT_ASSIGNMENT">Default Assignments</option>
          </select>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <th className="px-4 py-2.5 font-semibold">Vehicle</th>
              <th className="px-4 py-2.5 font-semibold">Driver</th>
              <th className="px-4 py-2.5 font-semibold">Owner Operator</th>
              <th className="px-4 py-2.5 font-semibold">Event Type</th>
              <th className="px-4 py-2.5 font-semibold">Duty Date / Window</th>
              <th className="px-4 py-2.5 font-semibold">Location Source</th>
              <th className="px-4 py-2.5 font-semibold">State</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                  No driver-vehicle mapping history found.
                </td>
              </tr>
            ) : (
              filtered.slice(0, 100).map((m) => {
                const owner = vendors.find((v) => v.id === m.ownerVendorId);
                return (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                      {m.regNo}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-800">{m.driverName}</td>
                    <td className="px-4 py-2.5 text-slate-600">
                      {owner?.legalName ?? m.ownerVendorId}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                          m.mappingType === 'DAILY_DUTY_CHECKIN'
                            ? 'bg-teal-50 text-teal-700'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {m.mappingType === 'DAILY_DUTY_CHECKIN'
                          ? 'Daily Duty Check-In'
                          : 'Default Assignment'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 tabular-nums">
                      {m.dutyDate ? `${m.dutyDate} • ` : ''}
                      {m.assignedFrom.slice(0, 16).replace('T', ' ')}
                      {m.assignedTo ? ` → ${m.assignedTo.slice(0, 16).replace('T', ' ')}` : ''}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <Smartphone className="h-3 w-3 text-teal-500" />
                        {m.locationSource ?? 'DRIVER_PHONE'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                          m.isCurrent
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {m.isCurrent ? 'Current' : 'Historical'}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
