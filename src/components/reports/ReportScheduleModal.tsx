import React, { useState } from 'react';
import { CalendarClock, Download, Pause, Play, Plus, Trash2, X } from 'lucide-react';
import type {
  ReportFilterState,
  ReportKey,
  ReportScheduleRecord,
  ScheduleFormat,
  ScheduleFrequency,
} from '../../types/reports';

interface ReportScheduleModalProps {
  open: boolean;
  onClose: () => void;
  activeReportKey: ReportKey;
  activeReportTitle: string;
  filters: ReportFilterState;
  schedules: ReportScheduleRecord[];
  canCreate: boolean;
  onCreateSchedule: (input: {
    reportKey: ReportKey;
    reportTitle: string;
    frequency: ScheduleFrequency;
    runTime: string;
    dayOfWeek: string | null;
    dayOfMonth: number | null;
    format: ScheduleFormat;
    recipients: string[];
    filters: ReportFilterState;
  }) => Promise<void>;
  onToggleStatus: (scheduleId: string, nextStatus: 'active' | 'paused') => Promise<void>;
  onDeleteSchedule: (scheduleId: string) => Promise<void>;
  onRunNow: (schedule: ReportScheduleRecord) => void;
}

const WEEKDAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

export const ReportScheduleModal: React.FC<ReportScheduleModalProps> = ({
  open,
  onClose,
  activeReportKey,
  activeReportTitle,
  filters,
  schedules,
  canCreate,
  onCreateSchedule,
  onToggleStatus,
  onDeleteSchedule,
  onRunNow,
}) => {
  const [frequency, setFrequency] = useState<ScheduleFrequency>('DAILY');
  const [runTime, setRunTime] = useState('08:30');
  const [dayOfWeek, setDayOfWeek] = useState('MON');
  const [dayOfMonth, setDayOfMonth] = useState(1);
  const [format, setFormat] = useState<ScheduleFormat>('EXCEL');
  const [recipientsRaw, setRecipientsRaw] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate) return;
    const recipients = recipientsRaw
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter((s) => s.includes('@'));

    if (recipients.length === 0) return;

    setSubmitting(true);
    try {
      await onCreateSchedule({
        reportKey: activeReportKey,
        reportTitle: activeReportTitle,
        frequency,
        runTime,
        dayOfWeek: frequency === 'WEEKLY' ? dayOfWeek : null,
        dayOfMonth: frequency === 'MONTHLY' ? dayOfMonth : null,
        format,
        recipients,
        filters,
      });
      setRecipientsRaw('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <CalendarClock className="h-5 w-5 text-indigo-600" />
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Report Schedules &amp; Automated Delivery
              </h2>
              <p className="text-xs text-slate-500">
                Save recurring report configurations with current filter snapshots
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Create Schedule Form */}
          {canCreate && (
            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-medium text-slate-500">Target Report</span>
                  <div className="text-sm font-semibold text-slate-900">{activeReportTitle}</div>
                </div>
                <span className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-mono text-slate-600">
                  Snapshot: {filters.fromDate || 'All'} → {filters.toDate || 'All'}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Frequency
                  </label>
                  <select
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value as ScheduleFrequency)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm"
                  >
                    <option value="DAILY">Daily</option>
                    <option value="WEEKLY">Weekly</option>
                    <option value="MONTHLY">Monthly</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Run Time
                  </label>
                  <input
                    type="time"
                    value={runTime}
                    onChange={(e) => setRunTime(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm"
                  />
                </div>

                {frequency === 'WEEKLY' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Weekday
                    </label>
                    <select
                      value={dayOfWeek}
                      onChange={(e) => setDayOfWeek(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm"
                    >
                      {WEEKDAYS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {frequency === 'MONTHLY' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Day of Month
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={28}
                      value={dayOfMonth}
                      onChange={(e) => setDayOfMonth(Number(e.target.value) || 1)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Export Format
                  </label>
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value as ScheduleFormat)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm"
                  >
                    <option value="EXCEL">Excel (.xlsx)</option>
                    <option value="CSV">CSV (.csv)</option>
                    <option value="PDF">PDF (.pdf)</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[240px]">
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Recipient Emails (comma-separated)
                  </label>
                  <input
                    type="text"
                    required
                    value={recipientsRaw}
                    onChange={(e) => setRecipientsRaw(e.target.value)}
                    placeholder="ops.lead@company.com, finance@company.com"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  {submitting ? 'Saving...' : 'Save Schedule'}
                </button>
              </div>
            </form>
          )}

          {/* Existing Schedules Table */}
          <div>
            <h3 className="text-sm font-semibold text-slate-900 mb-2">
              Configured Report Schedules ({schedules.length})
            </h3>
            {schedules.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-sm text-slate-500">
                No scheduled reports saved for your organisation yet.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Report</th>
                      <th className="px-4 py-2.5">Cadence</th>
                      <th className="px-4 py-2.5">Format</th>
                      <th className="px-4 py-2.5">Recipients</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {schedules.map((sch) => (
                      <tr key={sch.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{sch.reportTitle}</div>
                          <div className="text-xs text-slate-500 font-mono">
                            Next: {sch.nextRunAt.slice(0, 16).replace('T', ' ')}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">
                          {sch.frequency} @ {sch.runTime}
                          {sch.frequency === 'WEEKLY' && sch.dayOfWeek ? ` (${sch.dayOfWeek})` : ''}
                          {sch.frequency === 'MONTHLY' && sch.dayOfMonth
                            ? ` (Day ${sch.dayOfMonth})`
                            : ''}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-700">{sch.format}</td>
                        <td className="px-4 py-3 text-xs text-slate-600 max-w-[200px] truncate">
                          {sch.recipients.join(', ')}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block rounded border px-2 py-0.5 text-xs font-medium ${
                              sch.status === 'active'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-slate-200 bg-slate-100 text-slate-600'
                            }`}
                          >
                            {sch.status === 'active' ? 'Active' : 'Paused'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                          <button
                            type="button"
                            onClick={() => onRunNow(sch)}
                            title="Run & export now"
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Run
                          </button>
                          {canCreate && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  void onToggleStatus(
                                    sch.id,
                                    sch.status === 'active' ? 'paused' : 'active'
                                  )
                                }
                                title={sch.status === 'active' ? 'Pause' : 'Resume'}
                                className="inline-flex items-center rounded border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50"
                              >
                                {sch.status === 'active' ? (
                                  <Pause className="h-3.5 w-3.5" />
                                ) : (
                                  <Play className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => void onDeleteSchedule(sch.id)}
                                title="Delete schedule"
                                className="inline-flex items-center rounded border border-rose-200 bg-white p-1.5 text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
