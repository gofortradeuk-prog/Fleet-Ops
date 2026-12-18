import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  RefreshCw,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { ReportFilterBar } from '../../components/reports/ReportFilterBar';
import { ReportScheduleModal } from '../../components/reports/ReportScheduleModal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  buildPhase11Report,
  REPORT_CATALOG,
  REPORT_CATEGORIES,
  type ReportsSourceBundle,
} from '../../lib/phase11AnalyticsEngine';
import {
  exportReportToCsv,
  exportReportToExcel,
  exportReportToPdf,
  formatCellValue,
} from '../../lib/reportExports';
import { getPlusDaysIso, getTodayIso } from '../../services/fleet.service';
import {
  createReportSchedule,
  deleteReportSchedule,
  listScopedReportSchedules,
  loadPhase11Workspace,
  toggleReportScheduleStatus,
} from '../../services/reports.service';
import type {
  ReportColumnDef,
  ReportFilterState,
  ReportKey,
  ReportScheduleRecord,
} from '../../types/reports';

function createInitialFilters(): ReportFilterState {
  const today = getTodayIso();
  return {
    fromDate: getPlusDaysIso(-30),
    toDate: today,
    clientId: 'ALL',
    siteId: 'ALL',
    vendorId: 'ALL',
    subVendorId: 'ALL',
    zoneId: 'ALL',
    shiftId: 'ALL',
    vehicleTypeId: 'ALL',
    searchQuery: '',
  };
}

export const ReportsPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const canExport = usePermission('reports', 'export');
  const [pendingDeleteScheduleId, setPendingDeleteScheduleId] = useState<string | null>(null);
  const [deletingSchedule, setDeletingSchedule] = useState(false);
  const canBilling = usePermission('billing', 'view');

  const todayIso = getTodayIso();
  const [filters, setFilters] = useState<ReportFilterState>(() => createInitialFilters());
  const [bundle, setBundle] = useState<ReportsSourceBundle | null>(null);
  const [schedules, setSchedules] = useState<ReportScheduleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);

  // Pagination & Sorting state
  const [pageSize, setPageSize] = useState(25);
  const [currentPage, setCurrentPage] = useState(1);
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const visibleCatalog = useMemo(() => {
    if (!userProfile) return [];
    return REPORT_CATALOG.filter((item) => {
      if (!item.allowedOrgTypes.includes(userProfile.orgType)) return false;
      if (item.requiresBillingPerm && !canBilling) return false;
      return true;
    });
  }, [userProfile, canBilling]);

  const requestedKey = searchParams.get('report') as ReportKey | null;
  const activeReportItem = useMemo(() => {
    const matched = visibleCatalog.find((r) => r.key === requestedKey);
    return matched ?? visibleCatalog[0] ?? REPORT_CATALOG[0];
  }, [visibleCatalog, requestedKey]);

  const selectReport = (key: ReportKey) => {
    setSearchParams({ report: key });
    setCurrentPage(1);
    setSortKey(null);
  };

  const billingMonthRef = useMemo(() => {
    return (filters.toDate || filters.fromDate || todayIso).slice(0, 7);
  }, [filters.toDate, filters.fromDate, todayIso]);

  const loadWorkspace = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    try {
      const [workspaceData, scheduleRows] = await Promise.all([
        loadPhase11Workspace(userProfile, billingMonthRef),
        listScopedReportSchedules(userProfile),
      ]);
      setBundle(workspaceData);
      setSchedules(scheduleRows);
    } catch (err) {
      showToast({
        title: 'Failed to load Reports data',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [userProfile, billingMonthRef, showToast]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const dataset = useMemo(() => {
    if (!bundle) return null;
    return buildPhase11Report(activeReportItem.key, filters, bundle);
  }, [bundle, activeReportItem.key, filters]);

  const sortedRows = useMemo(() => {
    if (!dataset) return [];
    if (!sortKey) return dataset.rows;
    const rowsCopy = [...dataset.rows];
    rowsCopy.sort((a, b) => {
      const va = a[sortKey];
      const vb = b[sortKey];
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (typeof va === 'number' && typeof vb === 'number') {
        return sortDir === 'asc' ? va - vb : vb - va;
      }
      return sortDir === 'asc'
        ? String(va).localeCompare(String(vb))
        : String(vb).localeCompare(String(va));
    });
    return rowsCopy;
  }, [dataset, sortKey, sortDir]);

  const totalRows = sortedRows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const safePage = Math.min(currentPage, totalPages);

  const pagedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  }, [sortedRows, safePage, pageSize]);

  const handleSort = (colKey: string) => {
    if (sortKey === colKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(colKey);
      setSortDir('asc');
    }
    setCurrentPage(1);
  };

  const handleFilterChange = (next: ReportFilterState) => {
    setFilters(next);
    setCurrentPage(1);
  };

  const handleResetFilters = () => {
    setFilters(createInitialFilters());
    setCurrentPage(1);
  };

  const handleExport = (kind: 'EXCEL' | 'CSV' | 'PDF') => {
    if (!dataset) return;
    if (sortedRows.length === 0) {
      showToast({
        title: 'Nothing to export',
        description: 'No rows match the selected filters.',
        variant: 'warning',
      });
      return;
    }

    if (kind === 'EXCEL') {
      exportReportToExcel({
        title: dataset.title,
        columns: dataset.columns,
        rows: sortedRows,
        secondaryPanel: dataset.secondaryPanel,
        todayIso,
      });
      showToast({ title: 'Excel report downloaded', variant: 'success' });
    } else if (kind === 'CSV') {
      exportReportToCsv({
        title: dataset.title,
        columns: dataset.columns,
        rows: sortedRows,
        todayIso,
      });
      showToast({ title: 'CSV report downloaded', variant: 'success' });
    } else {
      exportReportToPdf({
        title: dataset.title,
        subtitle: dataset.subtitle,
        columns: dataset.columns,
        rows: sortedRows,
        filters,
        todayIso,
      });
      showToast({ title: 'PDF report downloaded', variant: 'success' });
    }
  };

  const handleCreateSchedule = async (input: {
    reportKey: ReportKey;
    reportTitle: string;
    frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY';
    runTime: string;
    dayOfWeek: string | null;
    dayOfMonth: number | null;
    format: 'EXCEL' | 'CSV' | 'PDF';
    recipients: string[];
    filters: ReportFilterState;
  }) => {
    if (!userProfile) return;
    try {
      const created = await createReportSchedule({
        user: userProfile,
        input: { ...input, status: 'active' },
      });
      setSchedules((prev) => [...prev, created]);
      showToast({
        title: 'Report schedule saved',
        description: `${created.frequency} delivery configured for ${created.recipients.length} recipient(s).`,
        variant: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Failed to save schedule',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    }
  };

  const handleToggleSchedule = async (scheduleId: string, nextStatus: 'active' | 'paused') => {
    if (!userProfile) return;
    try {
      await toggleReportScheduleStatus({ user: userProfile, scheduleId, nextStatus });
      setSchedules((prev) =>
        prev.map((s) => (s.id === scheduleId ? { ...s, status: nextStatus } : s))
      );
      showToast({
        title: `Schedule ${nextStatus === 'active' ? 'resumed' : 'paused'}`,
        variant: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Failed to update schedule',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    }
  };

  const handleDeleteSchedule = async (scheduleId: string) => {
    if (!userProfile) return;
    try {
      await deleteReportSchedule({ user: userProfile, scheduleId });
      setSchedules((prev) => prev.filter((s) => s.id !== scheduleId));
      showToast({ title: 'Schedule removed', variant: 'success' });
    } catch (err) {
      showToast({
        title: 'Failed to delete schedule',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    }
  };

  const handleRunScheduleNow = (sch: ReportScheduleRecord) => {
    if (!bundle) return;
    const built = buildPhase11Report(sch.reportKey, sch.filters, bundle);
    if (sch.format === 'EXCEL') {
      exportReportToExcel({
        title: built.title,
        columns: built.columns,
        rows: built.rows,
        secondaryPanel: built.secondaryPanel,
        todayIso,
      });
    } else if (sch.format === 'CSV') {
      exportReportToCsv({
        title: built.title,
        columns: built.columns,
        rows: built.rows,
        todayIso,
      });
    } else {
      exportReportToPdf({
        title: built.title,
        subtitle: built.subtitle,
        columns: built.columns,
        rows: built.rows,
        filters: sch.filters,
        todayIso,
      });
    }
    showToast({
      title: `Generated ${sch.format} for ${built.title}`,
      variant: 'success',
    });
  };

  if (!userProfile) return null;

  const groupedCategories = REPORT_CATEGORIES.map((cat) => ({
    ...cat,
    items: visibleCatalog.filter((r) => r.category === cat.id),
  })).filter((g) => g.items.length > 0);

  return (
    <div className="space-y-6">
      {/* Page Header & Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Analytics &amp; Reports Centre
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {visibleCatalog.length} operational, fleet, SLA, and financial reports with multi-dimension filters &amp; exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadWorkspace()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={() => setScheduleModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <CalendarClock className="h-3.5 w-3.5 text-indigo-600" />
            Schedules ({schedules.length})
          </button>

          {canExport && (
            <>
              <button
                type="button"
                onClick={() => handleExport('EXCEL')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Excel
              </button>
              <button
                type="button"
                onClick={() => handleExport('CSV')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                CSV
              </button>
              <button
                type="button"
                onClick={() => handleExport('PDF')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <FileText className="h-3.5 w-3.5" />
                PDF
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Split Workspace: Report Navigator + Active Report View */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Mobile Report Selector */}
        <div className="lg:hidden">
          <label className="block text-xs font-medium text-slate-600 mb-1">Select Report</label>
          <select
            value={activeReportItem.key}
            onChange={(e) => selectReport(e.target.value as ReportKey)}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-900"
          >
            {groupedCategories.map((cat) => (
              <optgroup key={cat.id} label={cat.label}>
                {cat.items.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        {/* Desktop Categorised Report Navigator */}
        <aside className="hidden lg:block lg:col-span-3">
          <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-4 sticky top-4 max-h-[calc(100vh-8rem)] overflow-y-auto">
            {groupedCategories.map((cat) => (
              <div key={cat.id}>
                <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {cat.label}
                </div>
                <div className="mt-1 space-y-0.5">
                  {cat.items.map((item) => {
                    const isActive = item.key === activeReportItem.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => selectReport(item.key)}
                        className={`w-full text-left rounded-lg px-2.5 py-2 transition-colors ${
                          isActive
                            ? 'bg-indigo-50 text-indigo-700 font-semibold border border-indigo-200'
                            : 'text-slate-700 hover:bg-slate-50 border border-transparent'
                        }`}
                      >
                        <div className="text-xs leading-snug">{item.title}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* Active Report Workspace */}
        <div className="lg:col-span-9 space-y-5 min-w-0">
          {/* Shared Multi-Dimension Filters */}
          {bundle && (
            <ReportFilterBar
              orgType={userProfile.orgType}
              filters={filters}
              onChange={handleFilterChange}
              onReset={handleResetFilters}
              clients={bundle.clients}
              sites={bundle.sites}
              vendors={bundle.vendors}
              zones={bundle.zones}
              shifts={bundle.shifts}
              vehicleTypes={bundle.vehicleTypes}
            />
          )}

          {loading && !dataset ? (
            <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
              Compiling analytics dataset...
            </div>
          ) : dataset ? (
            <>
              {/* Report Title Banner & Quick Action Notice */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    {dataset.title}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">{dataset.subtitle}</p>
                </div>

                {dataset.actionNotice && (
                  <Link
                    to={dataset.actionNotice.linkTo}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    {dataset.actionNotice.label}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>

              {/* KPI Strip */}
              {dataset.kpis.length > 0 && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {dataset.kpis.map((kpi) => {
                    const toneCls =
                      kpi.tone === 'emerald'
                        ? 'text-emerald-700'
                        : kpi.tone === 'amber'
                        ? 'text-amber-700'
                        : kpi.tone === 'rose'
                        ? 'text-rose-700'
                        : kpi.tone === 'indigo'
                        ? 'text-indigo-700'
                        : 'text-slate-900';

                    return (
                      <div
                        key={kpi.label}
                        className="rounded-xl border border-slate-200 bg-white p-4"
                      >
                        <div className="text-xs font-medium text-slate-500">{kpi.label}</div>
                        <div
                          className={`mt-1.5 font-mono text-xl font-bold tabular-nums ${toneCls}`}
                        >
                          {kpi.value}
                        </div>
                        {kpi.sublabel && (
                          <div className="mt-0.5 text-[11px] text-slate-500">{kpi.sublabel}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Recharts Visualization (when dataset includes a chart) */}
              {dataset.chart && dataset.chart.data.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="mb-3">
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      {dataset.chart.title}
                    </h3>
                    {dataset.chart.subtitle && (
                      <p className="text-xs text-slate-500">{dataset.chart.subtitle}</p>
                    )}
                  </div>
                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      {dataset.chart.kind === 'area' ? (
                        <AreaChart
                          data={dataset.chart.data}
                          margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                          <XAxis
                            dataKey={dataset.chart.xKey}
                            tick={{ fontSize: 11, fill: '#64748b' }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            tick={{ fontSize: 11, fill: '#64748b' }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            contentStyle={{
                              borderRadius: '8px',
                              border: '1px solid #e2e8f0',
                              fontSize: '12px',
                            }}
                          />
                          {dataset.chart.series.map((s) => (
                            <Area
                              key={s.key}
                              type="monotone"
                              dataKey={s.key}
                              name={s.label}
                              stroke={s.color}
                              fill={s.color}
                              fillOpacity={0.14}
                            />
                          ))}
                        </AreaChart>
                      ) : (
                        <BarChart
                          data={dataset.chart.data}
                          margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                          <XAxis
                            dataKey={dataset.chart.xKey}
                            tick={{ fontSize: 11, fill: '#64748b' }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            tick={{ fontSize: 11, fill: '#64748b' }}
                            axisLine={false}
                            tickLine={false}
                            tickFormatter={(val) =>
                              dataset.chart?.valueFormat === 'currency' && Number(val) >= 1000
                                ? `${Math.round(Number(val) / 1000)}k`
                                : String(val)
                            }
                          />
                          <Tooltip
                            contentStyle={{
                              borderRadius: '8px',
                              border: '1px solid #e2e8f0',
                              fontSize: '12px',
                            }}
                            formatter={(value, name) => {
                              const label = String(name ?? '');
                              if (dataset.chart?.valueFormat === 'currency') {
                                return [`₹${Number(value ?? 0).toLocaleString('en-IN')}`, label];
                              }
                              return [String(value ?? ''), label];
                            }}
                          />
                          {dataset.chart.series.map((s) => (
                            <Bar
                              key={s.key}
                              dataKey={s.key}
                              name={s.label}
                              stackId={dataset.chart?.kind === 'stackedBar' ? 'stack' : undefined}
                              fill={s.color}
                              radius={dataset.chart?.kind === 'stackedBar' ? [0, 0, 0, 0] : [4, 4, 0, 0]}
                            />
                          ))}
                        </BarChart>
                      )}
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {/* Secondary Summary Table (e.g., Repeat Offenders / Supervisor SLA) */}
              {dataset.secondaryPanel && dataset.secondaryPanel.rows.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      {dataset.secondaryPanel.title}
                    </h3>
                    {dataset.secondaryPanel.subtitle && (
                      <p className="text-xs text-slate-500">{dataset.secondaryPanel.subtitle}</p>
                    )}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50/60 text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <tr>
                          {dataset.secondaryPanel.columns.map((col) => (
                            <th
                              key={col.key}
                              className={`px-4 py-2.5 whitespace-nowrap ${
                                col.align === 'right' ? 'text-right' : 'text-left'
                              }`}
                            >
                              {col.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {dataset.secondaryPanel.rows.map((row, idx) => (
                          <tr key={idx} className="hover:bg-slate-50/60">
                            {dataset.secondaryPanel?.columns.map((col) => (
                              <td
                                key={col.key}
                                className={`px-4 py-2.5 whitespace-nowrap ${
                                  col.align === 'right'
                                    ? 'text-right font-mono tabular-nums font-medium text-slate-900'
                                    : 'text-slate-800'
                                }`}
                              >
                                {formatCellValue(row[col.key], col)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Primary Paginated & Sortable Report Table */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
                  <div className="text-xs font-medium text-slate-600 tabular-nums">
                    Showing{' '}
                    <span className="font-semibold text-slate-900">
                      {totalRows === 0 ? 0 : (safePage - 1) * pageSize + 1}
                    </span>
                    –
                    <span className="font-semibold text-slate-900">
                      {Math.min(safePage * pageSize, totalRows)}
                    </span>{' '}
                    of <span className="font-semibold text-slate-900">{totalRows}</span> records
                  </div>

                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <span>Rows per page</span>
                    <select
                      value={pageSize}
                      onChange={(e) => {
                        setPageSize(Number(e.target.value));
                        setCurrentPage(1);
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                    >
                      {[15, 25, 50, 100].map((sz) => (
                        <option key={sz} value={sz}>
                          {sz}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {pagedRows.length === 0 ? (
                  <div className="p-12 text-center text-sm text-slate-500">
                    No records match the current date range and filter criteria.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <tr>
                          {dataset.columns.map((col: ReportColumnDef) => {
                            const isSorted = sortKey === col.key;
                            return (
                              <th
                                key={col.key}
                                className={`px-4 py-3 whitespace-nowrap select-none ${
                                  col.align === 'right' ? 'text-right' : 'text-left'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => handleSort(col.key)}
                                  className={`inline-flex items-center gap-1 hover:text-slate-900 ${
                                    col.align === 'right' ? 'flex-row-reverse' : ''
                                  }`}
                                >
                                  <span>{col.label}</span>
                                  {isSorted ? (
                                    sortDir === 'asc' ? (
                                      <ArrowUp className="h-3.5 w-3.5 text-indigo-600" />
                                    ) : (
                                      <ArrowDown className="h-3.5 w-3.5 text-indigo-600" />
                                    )
                                  ) : (
                                    <ArrowUpDown className="h-3 w-3 text-slate-400" />
                                  )}
                                </button>
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pagedRows.map((row, idx) => (
                          <tr key={idx} className="hover:bg-slate-50/70">
                            {dataset.columns.map((col) => {
                              const formatted = formatCellValue(row[col.key], col);
                              const isNumericCol =
                                col.align === 'right' ||
                                col.format === 'currency' ||
                                col.format === 'km' ||
                                col.format === 'percent' ||
                                col.format === 'number' ||
                                col.format === 'minutes';
                              return (
                                <td
                                  key={col.key}
                                  className={`px-4 py-2.5 whitespace-nowrap ${
                                    isNumericCol
                                      ? 'font-mono tabular-nums text-slate-800'
                                      : 'text-slate-800'
                                  } ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                                >
                                  {formatted}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Pagination Footer */}
                {totalPages > 1 && (
                  <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3 bg-slate-50/50">
                    <span className="text-xs text-slate-600 tabular-nums">
                      Page {safePage} of {totalPages}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={safePage >= totalPages}
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                      >
                        Next
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* Schedule Manager Modal */}
      <ReportScheduleModal
        open={scheduleModalOpen}
        onClose={() => setScheduleModalOpen(false)}
        activeReportKey={activeReportItem.key}
        activeReportTitle={activeReportItem.title}
        filters={filters}
        schedules={schedules}
        canCreate={canExport}
        onCreateSchedule={handleCreateSchedule}
        onToggleStatus={handleToggleSchedule}
        onDeleteSchedule={async (scheduleId) => {
          setPendingDeleteScheduleId(scheduleId);
        }}
        onRunNow={handleRunScheduleNow}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteScheduleId)}
        title="Delete report schedule?"
        description="This recurring schedule configuration will be permanently removed."
        confirmLabel="Delete Schedule"
        variant="danger"
        loading={deletingSchedule}
        onCancel={() => setPendingDeleteScheduleId(null)}
        onConfirm={async () => {
          if (!pendingDeleteScheduleId) return;
          setDeletingSchedule(true);
          try {
            await handleDeleteSchedule(pendingDeleteScheduleId);
            setPendingDeleteScheduleId(null);
          } finally {
            setDeletingSchedule(false);
          }
        }}
      />
    </div>
  );
};
