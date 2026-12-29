import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { FleetAnalyticsResult } from '../../lib/fleetAnalyticsEngine';

interface TripsAnalyticsTabProps {
  data: FleetAnalyticsResult;
  onExportTripSummary: () => void;
}

export const TripsAnalyticsTab: React.FC<TripsAnalyticsTabProps> = ({
  data,
  onExportTripSummary,
}) => {
  const [subView, setSubView] = useState<'TRIPS' | 'DRIVERS'>('TRIPS');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const filteredDetails = useMemo(() => {
    if (statusFilter === 'ALL') return data.tripDetails;
    if (statusFilter === 'UNASSIGNED') return data.tripDetails.filter((t) => t.isUnassigned);
    return data.tripDetails.filter((t) => t.status === statusFilter);
  }, [data.tripDetails, statusFilter]);

  const hasDailyTrips = data.dailyTrips.some((d) => d.total > 0);

  return (
    <div className="space-y-6">
      {/* Row 1: Daily Trip Volume Breakdown + Status Distribution */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Daily Trip Count &amp; Status Trend
              </h3>
              <p className="text-xs text-slate-500">
                Completed, active/scheduled, cancelled, no-show, and unassigned trips per day
              </p>
            </div>
            <button
              type="button"
              onClick={onExportTripSummary}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-800 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Export Trip Count
            </button>
          </div>
          {!hasDailyTrips ? (
            <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
              No trips recorded in the selected period.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.dailyTrips} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} />
                  <Bar dataKey="completed" name="Completed" stackId="t" fill="#059669" />
                  <Bar dataKey="active" name="Active / Scheduled" stackId="t" fill="#0d9488" />
                  <Bar dataKey="unassigned" name="Cab Not Assigned" stackId="t" fill="#d97706" />
                  <Bar dataKey="noShow" name="No-show" stackId="t" fill="#e11d48" />
                  <Bar dataKey="cancelled" name="Cancelled" stackId="t" fill="#94a3b8" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4">
          <div className="mb-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Trip Outcome Distribution
            </h3>
            <p className="text-xs text-slate-500">
              {data.kpis.totalTrips} total trips · {data.kpis.noShowTrips} no-show · {data.kpis.unassignedTrips} unassigned
            </p>
          </div>
          {data.statusDistribution.length === 0 ? (
            <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
              No outcomes to display.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.statusDistribution}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="status" width={108} tick={{ fontSize: 11, fill: '#334155' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Bar dataKey="count" name="Trips" radius={[0, 4, 4, 0]} barSize={20}>
                    {data.statusDistribution.map((s) => (
                      <Cell key={s.status} fill={s.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Shift Time Peak Load + Daily Active Cabs & KM */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6">
          <div className="mb-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Shift-Time Peak Trip Load (Pickup vs Drop)
            </h3>
            <p className="text-xs text-slate-500">
              Identify peak login &amp; logout windows to balance cab deployment
            </p>
          </div>
          {data.shiftDistribution.length === 0 ? (
            <div className="flex h-60 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
              No shift-time data yet.
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.shiftDistribution} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="shiftTime" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="pickup" name="Pickup (Login)" fill="#0d9488" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="drop" name="Drop (Logout)" fill="#1e293b" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6">
          <div className="mb-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Daily Distance (KM) &amp; Active Cabs Used
            </h3>
            <p className="text-xs text-slate-500">
              Total trip KM alongside distinct cabs operated each day
            </p>
          </div>
          {!hasDailyTrips ? (
            <div className="flex h-60 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
              No daily KM records yet.
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.dailyTrips} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="km" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="cabs" orientation="right" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area
                    yAxisId="km"
                    type="monotone"
                    dataKey="totalKm"
                    name="Total KM"
                    stroke="#0d9488"
                    fill="#0d9488"
                    fillOpacity={0.14}
                    strokeWidth={2}
                  />
                  <Area
                    yAxisId="cabs"
                    type="monotone"
                    dataKey="activeCabs"
                    name="Active Cabs"
                    stroke="#0f172a"
                    fill="transparent"
                    strokeWidth={1.75}
                    strokeDasharray="4 3"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Row 3: Detailed Trips & Driver Trip Count Tables */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setSubView('TRIPS')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                subView === 'TRIPS' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Detailed Trip Log ({filteredDetails.length})
            </button>
            <button
              type="button"
              onClick={() => setSubView('DRIVERS')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                subView === 'DRIVERS' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Driver Trip Count ({data.driverLeaderboard.length})
            </button>
          </div>

          {subView === 'TRIPS' && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter trip status"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="ALL">All statuses</option>
              <option value="Completed">Completed</option>
              <option value="In Progress">In Progress</option>
              <option value="Scheduled">Scheduled</option>
              <option value="UNASSIGNED">Cab Not Assigned</option>
              <option value="No-show">No-show</option>
              <option value="Cancelled">Cancelled</option>
            </select>
          )}
        </div>

        {subView === 'TRIPS' ? (
          filteredDetails.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No trips match this filter.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Route</th>
                    <th className="px-3 py-2.5">Direction / Shift</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Cab Reg No</th>
                    <th className="px-3 py-2.5">Driver</th>
                    <th className="px-3 py-2.5">Vendor</th>
                    <th className="px-3 py-2.5 text-right">Seats</th>
                    <th className="px-3 py-2.5 text-right">Trip KM</th>
                    <th className="px-4 py-2.5 text-right">Academy KM</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredDetails.slice(0, 200).map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2 font-mono text-slate-700 whitespace-nowrap">{t.date}</td>
                      <td className="px-3 py-2 font-mono font-semibold text-slate-900 whitespace-nowrap">{t.routeCode}</td>
                      <td className="px-3 py-2 whitespace-nowrap text-slate-700">
                        {t.direction} · <span className="font-mono">{t.shiftTime}</span>
                      </td>
                      <td
                        className={`px-3 py-2 font-medium whitespace-nowrap ${
                          t.status === 'Completed'
                            ? 'text-emerald-700'
                            : t.status === 'No-show'
                            ? 'text-rose-700'
                            : t.status === 'Cab Not Assigned'
                            ? 'text-amber-700'
                            : 'text-slate-700'
                        }`}
                      >
                        {t.status}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-800 whitespace-nowrap">{t.vehicleRegNo}</td>
                      <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{t.driverName}</td>
                      <td className="px-3 py-2 text-slate-600 truncate max-w-[160px]">{t.vendorName}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">{t.seatsUsed}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">{t.km.toFixed(1)}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-teal-700">
                        {t.academyDetourKm > 0 ? t.academyDetourKm.toFixed(1) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {filteredDetails.length > 200 && (
                <div className="border-t border-slate-100 bg-slate-50 px-5 py-2 text-xs text-slate-500">
                  Showing first 200 of {filteredDetails.length} trips. Use Export Trip Count for the complete Excel log.
                </div>
              )}
            </div>
          )
        ) : data.driverLeaderboard.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No driver trip records in this period.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[420px]">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Driver</th>
                  <th className="px-3 py-2.5">Phone</th>
                  <th className="px-3 py-2.5">Vendor</th>
                  <th className="px-3 py-2.5 text-right">Trips</th>
                  <th className="px-3 py-2.5 text-right">Completed</th>
                  <th className="px-3 py-2.5 text-right">No-show</th>
                  <th className="px-3 py-2.5 text-right">Active Days</th>
                  <th className="px-3 py-2.5 text-right">Total KM</th>
                  <th className="px-4 py-2.5 text-right">On-Time %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.driverLeaderboard.map((d) => (
                  <tr key={d.driverKey} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">{d.driverName}</td>
                    <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">{d.driverPhone}</td>
                    <td className="px-3 py-2.5 text-slate-700 truncate max-w-[180px]">{d.vendorName}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">{d.trips}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">{d.completed}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-rose-700">{d.noShow}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">{d.activeDays}d</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800">{d.totalKm.toLocaleString('en-IN')}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                      {d.onTimePct !== null ? `${d.onTimePct.toFixed(0)}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
