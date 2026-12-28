import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import {
  downloadDailyRosterTemplate,
  parseDailyRosterExcel,
  type ParsedDailyRosterResult,
} from '../../services/roster.service';
import type { RosterRecreatePrefill } from '../../lib/rosterDelete';
import type { ClientRecord } from '../../types/auth';
import type { EmployeeRecord } from '../../types/employee';
import type { ShiftRecord, SiteRecord } from '../../types/masters';
import type {
  RecurrenceFrequency,
  RecurrenceRule,
  RosterDirection,
  RosterEmployeeSource,
} from '../../types/roster';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface RosterCreateModalProps {
  open: boolean;
  onClose: () => void;
  clients: ClientRecord[];
  sites: SiteRecord[];
  shifts: ShiftRecord[];
  employees: EmployeeRecord[];
  defaultClientId: string;
  prefill?: RosterRecreatePrefill | null;
  onCreate: (payload: {
    clientId: string;
    siteId: string;
    shiftId: string;
    startDate: string;
    endDate: string;
    direction: RosterDirection;
    title: string;
    recurrenceRule: RecurrenceRule | null;
    employeeSource: RosterEmployeeSource;
    uploadedRows: ParsedDailyRosterResult['matchedRows'];
  }) => Promise<void>;
}

export const RosterCreateModal: React.FC<RosterCreateModalProps> = ({
  open,
  onClose,
  clients,
  sites,
  shifts,
  employees,
  defaultClientId,
  prefill = null,
  onCreate,
}) => {
  const today = new Date().toISOString().slice(0, 10);

  const [clientId, setClientId] = useState(defaultClientId || clients[0]?.id || '');
  const [siteId, setSiteId] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [direction, setDirection] = useState<RosterDirection>('PICKUP');
  const [title, setTitle] = useState('');
  const [recurrenceFreq, setRecurrenceFreq] = useState<RecurrenceFrequency>('NONE');
  const [weekdays, setWeekdays] = useState<string[]>(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
  const [dayOfMonth, setDayOfMonth] = useState<number>(new Date().getDate());
  const [employeeSource, setEmployeeSource] = useState<RosterEmployeeSource>('MASTER');
  const [parsedExcel, setParsedExcel] = useState<ParsedDailyRosterResult | null>(null);
  const [uploadingExcel, setUploadingExcel] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open || !prefill) return;
    setClientId(prefill.clientId);
    setSiteId(prefill.siteId);
    if (prefill.shiftId) setShiftId(prefill.shiftId);
    setStartDate(prefill.date);
    setEndDate(prefill.date);
    setDirection(prefill.direction);
    setTitle(prefill.title);
    setErrorMsg('');
  }, [open, prefill]);

  const clientSites = useMemo(
    () => sites.filter((s) => s.clientId === clientId && s.status === 'active'),
    [sites, clientId]
  );

  const clientShifts = useMemo(
    () => shifts.filter((s) => s.clientId === clientId && s.status === 'active'),
    [shifts, clientId]
  );

  const clientEmployees = useMemo(
    () => employees.filter((e) => e.clientId === clientId && e.status === 'Active'),
    [employees, clientId]
  );

  const effectiveSiteId =
    siteId && clientSites.some((s) => s.id === siteId)
      ? siteId
      : clientSites[0]?.id ?? '';

  const effectiveShiftId =
    shiftId && clientShifts.some((s) => s.id === shiftId)
      ? shiftId
      : clientShifts[0]?.id ?? '';

  const masterMatchCount = useMemo(
    () =>
      clientEmployees.filter(
        (e) =>
          e.defaultShiftId === effectiveShiftId &&
          (!effectiveSiteId || e.siteId === effectiveSiteId)
      ).length,
    [clientEmployees, effectiveShiftId, effectiveSiteId]
  );

  if (!open) return null;

  const handleExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingExcel(true);
    setErrorMsg('');
    try {
      const res = await parseDailyRosterExcel(
        file,
        clientEmployees,
        clientShifts,
        direction
      );
      setParsedExcel(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to parse Excel file.');
    } finally {
      setUploadingExcel(false);
    }
  };

  const toggleWeekday = (day: string) => {
    setWeekdays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!clientId || !effectiveSiteId || !effectiveShiftId || !startDate) {
      setErrorMsg('Please select Client, Site, Shift, and Date.');
      return;
    }
    if (employeeSource === 'EXCEL' && (!parsedExcel || parsedExcel.matchedRows.length === 0)) {
      setErrorMsg('Upload a daily roster Excel with at least one valid Employee ID.');
      return;
    }

    const recRule: RecurrenceRule | null =
      recurrenceFreq === 'NONE'
        ? null
        : {
            frequency: recurrenceFreq,
            weekdays: recurrenceFreq === 'WEEKLY' ? weekdays : undefined,
            dayOfMonth: recurrenceFreq === 'MONTHLY' ? dayOfMonth : undefined,
            endDate: endDate >= startDate ? endDate : startDate,
          };

    setSubmitting(true);
    try {
      await onCreate({
        clientId,
        siteId: effectiveSiteId,
        shiftId: effectiveShiftId,
        startDate,
        endDate: endDate >= startDate ? endDate : startDate,
        direction,
        title: title.trim(),
        recurrenceRule: recRule,
        employeeSource,
        uploadedRows: parsedExcel?.matchedRows ?? [],
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create roster.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Calendar className="h-5 w-5 text-teal-600" />
            <h2 className="font-display text-lg font-bold text-slate-900">
              Create Shift Roster
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 flex-1 min-h-0 overflow-y-auto">
          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-xs font-medium text-slate-700">
              Client *
              <select
                value={clientId}
                onChange={(e) => {
                  setClientId(e.target.value);
                  setSiteId('');
                  setShiftId('');
                  setParsedExcel(null);
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Site / Office *
              <select
                value={effectiveSiteId}
                onChange={(e) => setSiteId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {clientSites.length === 0 && <option value="">No active sites</option>}
                {clientSites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Shift *
              <select
                value={effectiveShiftId}
                onChange={(e) => setShiftId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {clientShifts.length === 0 && <option value="">No active shifts</option>}
                {clientShifts.map((sh) => (
                  <option key={sh.id} value={sh.id}>
                    {sh.name} ({sh.loginTime}–{sh.logoutTime}
                    {sh.nightFlag ? ' · Night' : ''})
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Direction *
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as RosterDirection)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="PICKUP">Pickup (Home → Office)</option>
                <option value="DROP">Drop (Office → Home)</option>
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Start Date *
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  if (endDate < e.target.value) setEndDate(e.target.value);
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </label>

            <label className="block text-xs font-medium text-slate-700">
              End Date (for Range / Recurring)
              <input
                type="date"
                min={startDate}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-xs font-medium text-slate-700">
              Recurrence Pattern
              <select
                value={recurrenceFreq}
                onChange={(e) => setRecurrenceFreq(e.target.value as RecurrenceFrequency)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="NONE">Single / Date Range (Every day in range)</option>
                <option value="WEEKLY">Weekly Recurring (Selected weekdays)</option>
                <option value="MONTHLY">Monthly Recurring (Fixed day of month)</option>
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Roster Label (optional)
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Morning Login Batch A"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </label>
          </div>

          {recurrenceFreq === 'WEEKLY' && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs font-medium text-slate-700 mb-2">Repeat on weekdays:</p>
              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((day) => {
                  const active = weekdays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => toggleWeekday(day)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium border ${
                        active
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-300 bg-white text-slate-600'
                      }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {recurrenceFreq === 'MONTHLY' && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <label className="text-xs font-medium text-slate-700">
                Day of Month (1–31):
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={dayOfMonth}
                  onChange={(e) => setDayOfMonth(Number(e.target.value) || 1)}
                  className="ml-2 w-20 rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </label>
            </div>
          )}

          {/* Employee Input Source */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Employee Source
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 ${
                  employeeSource === 'MASTER'
                    ? 'border-teal-600 bg-teal-50/50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="empSource"
                  checked={employeeSource === 'MASTER'}
                  onChange={() => setEmployeeSource('MASTER')}
                  className="mt-0.5"
                />
                <div className="text-xs">
                  <strong className="block text-slate-900">Employee Master</strong>
                  <span className="text-slate-500">
                    Auto-load {masterMatchCount} active employee(s) matching this site & shift.
                  </span>
                </div>
              </label>

              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 ${
                  employeeSource === 'EXCEL'
                    ? 'border-teal-600 bg-teal-50/50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="empSource"
                  checked={employeeSource === 'EXCEL'}
                  onChange={() => setEmployeeSource('EXCEL')}
                  className="mt-0.5"
                />
                <div className="text-xs">
                  <strong className="block text-slate-900">Fresh Daily Roster Excel</strong>
                  <span className="text-slate-500">
                    Upload today&apos;s shift list (Employee ID, Date, Shift, Direction).
                  </span>
                </div>
              </label>
            </div>

            {employeeSource === 'EXCEL' && (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={downloadDailyRosterTemplate}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Template (.xlsx)
                  </button>

                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800">
                    <Upload className="h-3.5 w-3.5" />
                    {uploadingExcel ? 'Parsing...' : 'Choose Excel File'}
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={handleExcelFile}
                      className="hidden"
                    />
                  </label>
                </div>

                {parsedExcel && (
                  <div className="flex items-center gap-2 text-xs text-slate-700">
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                    <span>
                      Matched <strong>{parsedExcel.matchedRows.length}</strong> employee(s) out of{' '}
                      {parsedExcel.totalRows} row(s).
                      {parsedExcel.unknownEmployeeIds.length > 0 && (
                        <span className="ml-1 text-amber-700">
                          Unknown IDs skipped: {parsedExcel.unknownEmployeeIds.slice(0, 5).join(', ')}
                        </span>
                      )}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {submitting ? 'Creating...' : 'Create Roster'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
