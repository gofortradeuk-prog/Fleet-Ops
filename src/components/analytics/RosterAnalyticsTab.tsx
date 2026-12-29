import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { FleetAnalyticsResult } from '../../lib/fleetAnalyticsEngine';

interface RosterAnalyticsTabProps {
  data: FleetAnalyticsResult;
}

export const RosterAnalyticsTab: React.FC<RosterAnalyticsTabProps> = ({ data }) => {
  const { kpis, dailyRosters, shiftBandRoster, vehicleTypeRoster, zoneMetrics } = data;
  const hasRosters = dailyRosters.length > 0;
  const topZones = zoneMetrics.filter((z) => z.routes > 0 || z.trips > 0).slice(0, 12);

  return (
    <div className="space-y-6">
      {/* Concise Roster Metrics Strip */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Rosters Generated</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {kpis.totalRosters}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">{kpis.totalRoutes} total routes</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Allocated Routes</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-emerald-700">
            {kpis.allocatedRoutes}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
            {kpis.totalRoutes > 0 ? `${Math.round((kpis.allocatedRoutes / kpis.totalRoutes) * 100)}% assigned` : 'No routes'}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Unallocated Routes</div>
          <div className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${kpis.unallocatedRoutes > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
            {kpis.unallocatedRoutes}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Pending cab assignment</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Seat Occupancy</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-teal-700">
            {kpis.rosterOccupancyPct.toFixed(1)}%
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Average load factor</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Clubbed / Guard</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {kpis.clubbedRoutes}{' '}
            <span className="text-sm font-normal text-slate-400">/</span> {kpis.guardRoutes}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Merged · escort routes</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Academy Detour KM</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {kpis.academyDetourKmTotal.toLocaleString('en-IN')}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
            Avg {kpis.avgAcademyDetourKmPerStop.toFixed(1)} km/stop
          </div>
        </div>
      </div>

      {/* Row 1: Daily Roster Routes (Allocated vs Unallocated) + Daily Seat Occupancy % */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
          <div className="mb-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Cab Roster Volume by Date (Allocated vs Unallocated)
            </h3>
            <p className="text-xs text-slate-500">
              Daily planned routes showing cab allocation coverage and clubbed route share
            </p>
          </div>
          {!hasRosters ? (
            <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
              No cab rosters generated in the selected period.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyRosters} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="allocated" name="Allocated Routes" stackId="r" fill="#0d9488" />
                  <Bar dataKey="unallocated" name="Unallocated Routes" stackId="r" fill="#d97706" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
          <div className="mb-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Seat Demand vs Usable Capacity
            </h3>
            <p className="text-xs text-slate-500">
              Seats occupied across generated roster routes over time
            </p>
          </div>
          {!hasRosters ? (
            <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
              No seat occupancy data yet.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dailyRosters} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area
                    type="monotone"
                    dataKey="usableSeats"
                    name="Usable Seats"
                    stroke="#64748b"
                    fill="#94a3b8"
                    fillOpacity={0.14}
                  />
                  <Area
                    type="monotone"
                    dataKey="seatsUsed"
                    name="Seats Used"
                    stroke="#0d9488"
                    fill="#0d9488"
                    fillOpacity={0.22}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Shift-Band Demand + Vehicle Type Occupancy */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6">
          <div className="mb-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Shift-Band Route Allocation
            </h3>
            <p className="text-xs text-slate-500">
              Compare routes needed vs assigned across login and logout shift bands
            </p>
          </div>
          {shiftBandRoster.length === 0 ? (
            <div className="flex h-60 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
              No shift-band data available.
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={shiftBandRoster} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="band" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="pickupRoutes" name="Pickup Routes" fill="#0d9488" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="dropRoutes" name="Drop Routes" fill="#334155" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6">
          <div className="mb-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Vehicle Type Load Factor &amp; Avg Route KM
            </h3>
            <p className="text-xs text-slate-500">
              Seat utilization % and route distance efficiency by cab category
            </p>
          </div>
          {vehicleTypeRoster.length === 0 ? (
            <div className="flex h-60 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
              No vehicle-type breakdown yet.
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={vehicleTypeRoster} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="vehicleTypeName" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="occupancyPct" name="Occupancy %" fill="#0d9488" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="avgKmPerRoute" name="Avg KM / Route" fill="#475569" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Row 3: Zone Demand & Academy Billing KM Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3">
          <h3 className="font-display text-sm font-semibold text-slate-900">
            Zone-Wise Roster Routes, Occupancy &amp; Academy Detour KM
          </h3>
          <p className="text-xs text-slate-500">
            Top active zones ranked by combined roster routes and operated trips
          </p>
        </div>
        {topZones.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No zone-level roster or trip data found for this range.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Zone Code</th>
                  <th className="px-3 py-2.5">Zone Name</th>
                  <th className="px-3 py-2.5 text-right">Routes</th>
                  <th className="px-3 py-2.5 text-right">Trips</th>
                  <th className="px-3 py-2.5 text-right">Seats Used / Cap</th>
                  <th className="px-3 py-2.5 text-right">Occupancy %</th>
                  <th className="px-3 py-2.5 text-right">Total KM</th>
                  <th className="px-4 py-2.5 text-right">Avg Academy KM</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {topZones.map((z) => (
                  <tr key={z.zoneId} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {z.zoneCode}
                    </td>
                    <td className="px-3 py-2.5 text-slate-800">{z.zoneName}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800">{z.routes}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800">{z.trips}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                      {z.seatsUsed} / {z.usableSeats}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-teal-700">
                      {z.usableSeats > 0 ? `${z.occupancyPct.toFixed(0)}%` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800">
                      {z.totalKm.toLocaleString('en-IN')}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                      {z.avgAcademyKm > 0 ? `${z.avgAcademyKm.toFixed(1)} km` : '—'}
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
