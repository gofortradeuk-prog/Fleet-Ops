import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { CabUtilizationRow, DateWiseCabRow } from '../../lib/fleetAnalyticsEngine';

interface UtilizationHeatmapProps {
  dateList: string[];
  matrix: DateWiseCabRow[];
  utilizationRows: CabUtilizationRow[];
  idleCabs: CabUtilizationRow[];
  onExportSummary: () => void;
  onExportDateWise: () => void;
  onExportIdle: () => void;
}

type MatrixFilter = 'ALL' | 'IDLE_ONLY' | 'LOW_ONLY' | 'UTILIZED_ONLY';

function cellColorClass(trips: number): string {
  if (trips <= 0) return 'bg-slate-100 text-slate-400';
  if (trips === 1) return 'bg-teal-100 text-teal-900';
  if (trips === 2) return 'bg-teal-300 text-teal-950';
  if (trips === 3) return 'bg-teal-500 text-white';
  return 'bg-teal-700 text-white';
}

function bandTextColor(band: CabUtilizationRow['band']): string {
  if (band === 'High') return 'text-emerald-700';
  if (band === 'Normal') return 'text-teal-700';
  if (band === 'Low') return 'text-amber-700';
  return 'text-rose-700';
}

export const UtilizationHeatmap: React.FC<UtilizationHeatmapProps> = ({
  dateList,
  matrix,
  utilizationRows,
  idleCabs,
  onExportSummary,
  onExportDateWise,
  onExportIdle,
}) => {
  const [view, setView] = useState<'SUMMARY' | 'HEATMAP' | 'IDLE'>('SUMMARY');
  const [matrixFilter, setMatrixFilter] = useState<MatrixFilter>('ALL');
  const [sortBy, setSortBy] = useState<'TRIPS_DESC' | 'UTIL_ASC' | 'UTIL_DESC' | 'KM_DESC'>('TRIPS_DESC');
  const [selectedCell, setSelectedCell] = useState<{ regNo: string; date: string; trips: number; km: number } | null>(null);

  const visibleSummaryRows = useMemo(() => {
    const base =
      matrixFilter === 'IDLE_ONLY'
        ? utilizationRows.filter((r) => r.band === 'Idle')
        : matrixFilter === 'LOW_ONLY'
        ? utilizationRows.filter((r) => r.band === 'Low' || r.band === 'Idle')
        : matrixFilter === 'UTILIZED_ONLY'
        ? utilizationRows.filter((r) => r.utilizedDays > 0)
        : utilizationRows;
    const copy = [...base];
    copy.sort((a, b) => {
      if (sortBy === 'UTIL_ASC') return a.utilizationPct - b.utilizationPct || a.regNo.localeCompare(b.regNo);
      if (sortBy === 'UTIL_DESC') return b.utilizationPct - a.utilizationPct || b.totalTrips - a.totalTrips;
      if (sortBy === 'KM_DESC') return b.totalKm - a.totalKm || b.totalTrips - a.totalTrips;
      return b.totalTrips - a.totalTrips || b.utilizationPct - a.utilizationPct;
    });
    return copy;
  }, [utilizationRows, matrixFilter, sortBy]);

  const visibleMatrixRows = useMemo(() => {
    const base =
      matrixFilter === 'IDLE_ONLY'
        ? matrix.filter((r) => r.utilizedDays === 0)
        : matrixFilter === 'LOW_ONLY'
        ? matrix.filter((r) => r.utilizationPct < 40)
        : matrixFilter === 'UTILIZED_ONLY'
        ? matrix.filter((r) => r.utilizedDays > 0)
        : matrix;
    return sortBy === 'UTIL_ASC'
      ? [...base].sort((a, b) => a.utilizationPct - b.utilizationPct || a.regNo.localeCompare(b.regNo))
      : base;
  }, [matrix, matrixFilter, sortBy]);

  // Cap visible date columns smoothly if user selects a very long range (>31 days)
  const visibleDates = dateList.length > 31 ? dateList.slice(-31) : dateList;

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                ['SUMMARY', `Utilization Summary (${utilizationRows.length})`],
                ['HEATMAP', 'Date-Wise Matrix'],
                ['IDLE', `Not Utilized Cabs (${idleCabs.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  view === id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {view !== 'IDLE' && (
            <select
              value={matrixFilter}
              onChange={(e) => setMatrixFilter(e.target.value as MatrixFilter)}
              aria-label="Filter utilization status"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="ALL">All active cabs</option>
              <option value="UTILIZED_ONLY">Utilized only</option>
              <option value="LOW_ONLY">Low &amp; idle (&lt;40%)</option>
              <option value="IDLE_ONLY">Idle only (0 trips)</option>
            </select>
          )}

          {view !== 'IDLE' && (
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              aria-label="Sort cabs"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="TRIPS_DESC">Sort: Highest trips</option>
              <option value="UTIL_DESC">Sort: Highest utilization</option>
              <option value="UTIL_ASC">Sort: Idle cabs first</option>
              <option value="KM_DESC">Sort: Highest KM</option>
            </select>
          )}
        </div>

        <button
          type="button"
          onClick={
            view === 'HEATMAP'
              ? onExportDateWise
              : view === 'IDLE'
              ? onExportIdle
              : onExportSummary
          }
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-800 transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5" />
          {view === 'HEATMAP'
            ? 'Export Matrix Excel'
            : view === 'IDLE'
            ? 'Export Idle Cabs Excel'
            : 'Export Summary Excel'}
        </button>
      </div>

      {/* View 1: Summary Table */}
      {view === 'SUMMARY' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Active Cab Utilization Summary
              </h3>
              <p className="text-xs text-slate-500">
                Per-vehicle trip count, utilized vs idle days, KM run, and last trip activity
              </p>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">
              Showing {visibleSummaryRows.length} active cab{visibleSummaryRows.length === 1 ? '' : 's'}
            </span>
          </div>

          {visibleSummaryRows.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No active cabs match the selected filter criteria.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 whitespace-nowrap">Cab Reg No</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">Type / Vendor</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">Default Driver</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Trips</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Pickup / Drop</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Total KM</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Avg KM</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Active / Idle Days</th>
                    <th className="px-4 py-2.5 whitespace-nowrap min-w-[140px]">Utilization</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">Last Trip</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleSummaryRows.map((c) => (
                    <tr key={c.vehicleId} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {c.regNo}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-medium text-slate-800">{c.vehicleTypeName}</div>
                        <div className="text-[11px] text-slate-500 truncate max-w-[160px]">{c.vendorName}</div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="text-slate-800">{c.driverName}</div>
                        <div className="font-mono text-[11px] text-slate-500">{c.driverPhone}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                        {c.totalTrips}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {c.pickupTrips} / {c.dropTrips}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800">
                        {c.totalKm.toLocaleString('en-IN')}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                        {c.avgKmPerTrip.toFixed(1)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="text-teal-700 font-semibold">{c.utilizedDays}d</span>
                        <span className="mx-1 text-slate-300">/</span>
                        <span className={c.idleDays > 0 ? 'text-amber-700' : 'text-slate-400'}>{c.idleDays}d</span>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full ${
                                c.band === 'High'
                                  ? 'bg-emerald-600'
                                  : c.band === 'Normal'
                                  ? 'bg-teal-600'
                                  : c.band === 'Low'
                                  ? 'bg-amber-500'
                                  : 'bg-rose-400'
                              }`}
                              style={{ width: `${Math.min(100, c.utilizationPct)}%` }}
                            />
                          </div>
                          <span className={`w-12 text-right font-mono font-semibold tabular-nums ${bandTextColor(c.band)}`}>
                            {c.utilizationPct.toFixed(0)}%
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {c.band}
                          {c.complianceStatus !== 'Compliant' ? ` · ${c.complianceStatus}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-mono text-slate-800">{c.lastTripDate ?? 'Never'}</div>
                        {c.daysSinceLastTrip !== null && (
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            {c.daysSinceLastTrip === 0 ? 'Today' : `${c.daysSinceLastTrip}d ago`}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* View 2: Date-Wise Utilization Matrix (Heatmap) */}
      {view === 'HEATMAP' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Date-Wise Cab Utilization Matrix
              </h3>
              <p className="text-xs text-slate-500">
                Trips operated per active cab by date
                {dateList.length > 31 ? ` (showing latest 31 of ${dateList.length} days; export Excel for full range)` : ''}
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-600">
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded bg-slate-100 border border-slate-200" /> 0 (Idle)
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded bg-teal-100" /> 1
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded bg-teal-300" /> 2
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded bg-teal-500" /> 3
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded bg-teal-700" /> 4+
              </span>
            </div>
          </div>

          {selectedCell && (
            <div className="flex items-center justify-between border-b border-slate-100 bg-teal-50/60 px-5 py-2 text-xs text-teal-950">
              <span>
                <span className="font-mono font-semibold">{selectedCell.regNo}</span>
                <span className="mx-1.5 text-teal-600">·</span>
                <span className="font-mono">{selectedCell.date}</span>
                <span className="mx-1.5 text-teal-600">·</span>
                <span className="font-mono font-semibold tabular-nums">
                  {selectedCell.trips} trip{selectedCell.trips === 1 ? '' : 's'}
                </span>
                <span className="mx-1.5 text-teal-600">·</span>
                <span className="font-mono tabular-nums">{selectedCell.km.toFixed(1)} km</span>
              </span>
              <button
                type="button"
                onClick={() => setSelectedCell(null)}
                className="text-xs font-medium text-teal-700 hover:text-teal-900"
              >
                Dismiss
              </button>
            </div>
          )}

          {visibleMatrixRows.length === 0 || visibleDates.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No active cab records to plot for this date range.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[11px]">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="sticky left-0 z-10 border-b border-r border-slate-200 bg-slate-50 px-3 py-2 text-left font-semibold whitespace-nowrap">
                      Cab Reg No
                    </th>
                    <th className="border-b border-slate-200 px-2.5 py-2 text-right font-semibold whitespace-nowrap">
                      Trips
                    </th>
                    <th className="border-b border-slate-200 px-2.5 py-2 text-right font-semibold whitespace-nowrap">
                      Util %
                    </th>
                    {visibleDates.map((d) => (
                      <th
                        key={d}
                        title={d}
                        className="border-b border-slate-200 px-1 py-2 text-center font-mono font-normal whitespace-nowrap min-w-[30px]"
                      >
                        {d.slice(8, 10)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleMatrixRows.map((row) => (
                    <tr key={row.vehicleId} className="hover:bg-slate-50/50">
                      <td className="sticky left-0 z-10 border-r border-slate-200 bg-white px-3 py-1.5 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900">{row.regNo}</div>
                        <div className="text-[10px] text-slate-500 truncate max-w-[130px]">{row.vendorName}</div>
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                        {row.totalTrips}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono tabular-nums text-slate-700">
                        {row.utilizationPct.toFixed(0)}%
                      </td>
                      {visibleDates.map((d) => {
                        const cell = row.cells[d] ?? { trips: 0, km: 0 };
                        return (
                          <td key={d} className="p-0.5 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedCell({
                                  regNo: row.regNo,
                                  date: d,
                                  trips: cell.trips,
                                  km: cell.km,
                                })
                              }
                              title={`${row.regNo} · ${d}: ${cell.trips} trip(s), ${cell.km.toFixed(1)} km`}
                              className={`mx-auto flex h-6 w-6 items-center justify-center rounded font-mono text-[10px] font-semibold tabular-nums transition-opacity hover:opacity-80 ${cellColorClass(
                                cell.trips
                              )}`}
                            >
                              {cell.trips > 0 ? cell.trips : '·'}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* View 3: Idle / Not Utilized Cabs */}
      {view === 'IDLE' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Not Utilized (Idle) Active Cabs
              </h3>
              <p className="text-xs text-slate-500">
                Active cabs with zero non-cancelled trips in the selected date window — longest idle listed first
              </p>
            </div>
            <span className="font-mono text-xs font-semibold tabular-nums text-amber-700">
              {idleCabs.length} idle cab{idleCabs.length === 1 ? '' : 's'}
            </span>
          </div>

          {idleCabs.length === 0 ? (
            <div className="p-10 text-center text-sm text-emerald-700">
              Every active cab in this filter was utilized at least once during the selected period.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Cab Reg No</th>
                    <th className="px-3 py-2.5">Vehicle Type</th>
                    <th className="px-3 py-2.5">Owner Vendor</th>
                    <th className="px-3 py-2.5">Default Driver</th>
                    <th className="px-3 py-2.5">Compliance</th>
                    <th className="px-3 py-2.5">Last Trip Date</th>
                    <th className="px-4 py-2.5 text-right">Days Idle (Since Last)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {idleCabs.map((c) => (
                    <tr key={c.vehicleId} className="hover:bg-amber-50/40">
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {c.regNo}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">{c.vehicleTypeName}</td>
                      <td className="px-3 py-2.5 text-slate-700">{c.vendorName}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="text-slate-800">{c.driverName}</span>
                        {c.driverPhone !== '—' && (
                          <span className="ml-1.5 font-mono text-[11px] text-slate-500">{c.driverPhone}</span>
                        )}
                      </td>
                      <td
                        className={`px-3 py-2.5 font-medium ${
                          c.complianceStatus === 'Compliant' ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {c.complianceStatus}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700">
                        {c.lastTripDate ?? 'No trip recorded'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-rose-700">
                        {c.daysSinceLastTrip !== null ? `${c.daysSinceLastTrip}d` : `${c.idleDays}d+`}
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
  );
};
