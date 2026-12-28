import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Plus,
  Search,
  Shield,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import {
  checkZoneMissingRate,
  findExistingMasterRoster,
  findMatchingShiftId,
  loadDutiesForClientDate,
  parseMasterRosterInputFile,
  parsePastedEmployeeIds,
  recomputePreviewLineStatus,
  resolveMasterRosterLines,
  saveMultiTimeMasterRoster,
  type ExistingDraftAction,
  type MasterRosterLineStatus,
  type MasterRosterPreviewLine,
  type MasterRosterSeedEntry,
  type MasterRosterTypeChoice,
} from '../../services/masterRosterGenerator.service';
import { getRosterConfig } from '../../services/roster.service';
import type { ClientRecord } from '../../types/auth';
import type { EmployeeRecord } from '../../types/employee';
import type { EmployeeDutyRecord } from '../../types/masterData';
import type { ShiftRecord, SiteRecord, ZoneRecord } from '../../types/masters';
import type { RateCardRecord } from '../../types/rateCard';
import type { RosterRecreatePrefill } from '../../lib/rosterDelete';
import type { RosterConfigRecord, RosterDirection, RosterRecord } from '../../types/roster';

interface CreateFromMasterModalProps {
  open: boolean;
  actorUid: string;
  clients: ClientRecord[];
  sites: SiteRecord[];
  zones: ZoneRecord[];
  shifts: ShiftRecord[];
  employees: EmployeeRecord[];
  rateCards: RateCardRecord[];
  defaultClientId?: string;
  defaultDate?: string;
  prefill?: RosterRecreatePrefill | null;
  onClose: () => void;
  onCreated: (summary: { date: string; rosterIds: string[]; message: string }) => void;
}

const STATUS_BADGE: Record<MasterRosterLineStatus, string> = {
  'OK': 'bg-emerald-50 text-emerald-800 border-emerald-200',
  'Address missing': 'bg-amber-50 text-amber-800 border-amber-200',
  'Zone missing': 'bg-rose-50 text-rose-800 border-rose-200',
  'Not in master': 'bg-rose-100 text-rose-900 border-rose-300',
  'Needs direction': 'bg-rose-50 text-rose-800 border-rose-200',
  'Needs time': 'bg-rose-50 text-rose-800 border-rose-200',
  'Assumed from last duty': 'bg-amber-100 text-amber-900 border-amber-300',
  'Duplicate in list': 'bg-slate-100 text-slate-700 border-slate-300',
};

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const CreateFromMasterModal: React.FC<CreateFromMasterModalProps> = ({
  open,
  actorUid,
  clients,
  sites,
  zones,
  shifts,
  employees,
  rateCards,
  defaultClientId = '',
  defaultDate = '',
  prefill = null,
  onClose,
  onCreated,
}) => {
  const { showToast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  const [clientId, setClientId] = useState(defaultClientId);
  const [siteId, setSiteId] = useState('');
  const [date, setDate] = useState(defaultDate || todayIso());
  const [rosterType, setRosterType] = useState<MasterRosterTypeChoice>('BOTH');
  const [rosterConfig, setRosterConfig] = useState<RosterConfigRecord | null>(null);
  const [dutiesForDate, setDutiesForDate] = useState<EmployeeDutyRecord[]>([]);
  const [loadingDuties, setLoadingDuties] = useState(false);

  // Input controls
  const [pasteBox, setPasteBox] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [seeds, setSeeds] = useState<MasterRosterSeedEntry[]>([]);
  const [previewLines, setPreviewLines] = useState<MasterRosterPreviewLine[]>([]);
  const [previewTab, setPreviewTab] = useState<'LOGIN' | 'LOGOUT'>('LOGIN');
  const [readingFile, setReadingFile] = useState(false);

  // Conflict prompt when Draft roster(s) already exist
  const [existingConflicts, setExistingConflicts] = useState<{
    login: RosterRecord | null;
    logout: RosterRecord | null;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const clientSites = useMemo(
    () => sites.filter((s) => s.clientId === clientId && s.status === 'active'),
    [sites, clientId]
  );
  const clientZones = useMemo(
    () => zones.filter((z) => z.clientId === clientId && !z.isDeleted),
    [zones, clientId]
  );
  const clientShifts = useMemo(
    () => shifts.filter((s) => s.clientId === clientId && !s.isDeleted),
    [shifts, clientId]
  );
  const clientEmployees = useMemo(
    () => employees.filter((e) => e.clientId === clientId && !e.isDeleted),
    [employees, clientId]
  );
  const selectedClient = useMemo(
    () => clients.find((c) => c.id === clientId),
    [clients, clientId]
  );
  const selectedSite = useMemo(
    () => sites.find((s) => s.id === siteId),
    [sites, siteId]
  );

  // Reset on open (or apply prefill from Delete & Re-create)
  useEffect(() => {
    if (!open) return;
    setErrorMsg('');
    setExistingConflicts(null);
    if (prefill) {
      setClientId(prefill.clientId);
      setSiteId(prefill.siteId);
      setDate(prefill.date || todayIso());
      setRosterType(prefill.rosterType);
      const joined = prefill.employeeIds.join(', ');
      setPasteBox(joined);
      setSeeds(parsePastedEmployeeIds(joined));
      return;
    }
    if (!clientId && defaultClientId) {
      setClientId(defaultClientId);
    }
    if (!date) setDate(defaultDate || todayIso());
  }, [open, prefill, defaultClientId, defaultDate]);

  // Load client's roster config + duties whenever client/site/date changes
  useEffect(() => {
    if (!open || !clientId || !date) return;
    let active = true;
    setLoadingDuties(true);
    void Promise.all([
      loadDutiesForClientDate(clientId, date, siteId || undefined).catch(() => []),
      getRosterConfig(clientId).catch(() => null),
    ])
      .then(([dutyList, cfg]) => {
        if (!active) return;
        setDutiesForDate(dutyList);
        setRosterConfig(cfg);
      })
      .finally(() => {
        if (active) setLoadingDuties(false);
      });
    return () => {
      active = false;
    };
  }, [open, clientId, siteId, date]);

  // Auto-pick site when client has only one site
  useEffect(() => {
    if (clientId && clientSites.length === 1 && !siteId) {
      setSiteId(clientSites[0].id);
    }
  }, [clientId, clientSites, siteId]);

  // Rebuild preview lines whenever seeds, rosterType, or master duties change
  useEffect(() => {
    if (!clientId || seeds.length === 0) {
      setPreviewLines([]);
      return;
    }
    const resolved = resolveMasterRosterLines({
      seeds,
      rosterType,
      clientId,
      date,
      employees: clientEmployees,
      dutiesForDate,
      zones: clientZones,
      shifts: clientShifts,
      rateCards,
      rosterConfig,
    });
    setPreviewLines(resolved);
    if (rosterType === 'LOGOUT') setPreviewTab('LOGOUT');
    else if (rosterType === 'LOGIN') setPreviewTab('LOGIN');
  }, [seeds, rosterType, clientId, date, clientEmployees, dutiesForDate, clientZones, clientShifts, rateCards, rosterConfig]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !clientId) return [];
    return clientEmployees
      .filter(
        (e) =>
          e.employeeId.toLowerCase().includes(q) ||
          e.name.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [searchQuery, clientId, clientEmployees]);

  // Partition preview lines into LOGIN / LOGOUT / Needs direction
  const loginLines = useMemo(
    () => previewLines.filter((l) => l.direction === 'PICKUP'),
    [previewLines]
  );
  const logoutLines = useMemo(
    () => previewLines.filter((l) => l.direction === 'DROP'),
    [previewLines]
  );
  const needsDirLines = useMemo(
    () => previewLines.filter((l) => !l.direction),
    [previewLines]
  );
  const notInMasterIds = useMemo(
    () => Array.from(new Set(previewLines.filter((l) => l.status === 'Not in master').map((l) => l.employeeId))),
    [previewLines]
  );

  const statusCounts = useMemo(() => {
    const map: Partial<Record<MasterRosterLineStatus, number>> = {};
    for (const l of previewLines) {
      map[l.status] = (map[l.status] ?? 0) + 1;
    }
    return map;
  }, [previewLines]);

  const blockingCount = useMemo(
    () =>
      previewLines.filter(
        (l) =>
          l.status === 'Not in master' ||
          l.status === 'Needs direction' ||
          l.status === 'Zone missing' ||
          l.status === 'Needs time' ||
          !l.zoneId ||
          !l.shiftTime
      ).length,
    [previewLines]
  );

  const assumedCount = useMemo(
    () => previewLines.filter((l) => l.status === 'Assumed from last duty').length,
    [previewLines]
  );

  if (!open) return null;

  const handleAddPasted = () => {
    const parsed = parsePastedEmployeeIds(pasteBox);
    if (parsed.length === 0) {
      showToast({ variant: 'warning', title: 'No employee IDs found in paste box' });
      return;
    }
    setSeeds((prev) => [...prev, ...parsed]);
    setPasteBox('');
    showToast({ variant: 'success', title: `Added ${parsed.length} pasted ID(s)` });
  };

  const handleSelectScheduledToday = () => {
    if (dutiesForDate.length === 0) {
      showToast({
        variant: 'warning',
        title: 'No master duties for this date',
        description: `No employeeDuties rows found for ${date}.`,
      });
      return;
    }
    const targetDuties =
      rosterType === 'LOGIN'
        ? dutiesForDate.filter((d) => d.direction === 'PICKUP')
        : rosterType === 'LOGOUT'
        ? dutiesForDate.filter((d) => d.direction === 'DROP')
        : dutiesForDate;

    if (targetDuties.length === 0) {
      showToast({
        variant: 'warning',
        title: `No ${rosterType === 'LOGIN' ? 'Login' : 'Logout'} duties scheduled for ${date}`,
      });
      return;
    }

    const mapped: MasterRosterSeedEntry[] = targetDuties.map((d) => ({
      employeeId: d.employeeId,
      directionHint: d.direction,
      shiftTimeHint: d.shiftTime,
      source: 'MASTER_DATE',
    }));
    setSeeds(mapped);
    showToast({
      variant: 'success',
      title: `Loaded ${mapped.length} scheduled duty row(s)`,
    });
  };

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setReadingFile(true);
    setErrorMsg('');
    try {
      const parsed = await parseMasterRosterInputFile(file);
      if (parsed.length === 0) {
        setErrorMsg('No employee IDs found in the uploaded file.');
        return;
      }
      setSeeds((prev) => [...prev, ...parsed]);
      showToast({
        variant: 'success',
        title: `Loaded ${parsed.length} row(s) from ${file.name}`,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to parse file.');
    } finally {
      setReadingFile(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleAddSingleEmployee = (emp: EmployeeRecord) => {
    setSeeds((prev) => [
      ...prev,
      {
        employeeId: emp.employeeId,
        directionHint: null,
        shiftTimeHint: '',
        source: 'SEARCH',
      },
    ]);
    setSearchQuery('');
  };

  // Inline edits on preview rows
  const updatePreviewLine = (
    rowKey: string,
    patch: Partial<Pick<MasterRosterPreviewLine, 'direction' | 'shiftTime' | 'zoneId' | 'address' | 'timeConfirmed'>>
  ) => {
    setPreviewLines((prev) => {
      const next = prev.map((line) => {
        if (line.rowKey !== rowKey) return line;
        const updated = { ...line, ...patch };
        if (patch.zoneId !== undefined) {
          const zObj = clientZones.find((z) => z.id === patch.zoneId);
          updated.zoneName = zObj?.name ?? '';
          const rateCheck = checkZoneMissingRate({
            zoneId: updated.zoneId,
            clientId,
            date,
            rateCards,
          });
          updated.missingRateWarning = rateCheck.warning;
        }
        if (patch.direction !== undefined || patch.shiftTime !== undefined) {
          if (patch.shiftTime !== undefined) {
            updated.timeAssumed = false;
            updated.timeConfirmed = true;
          }
          updated.shiftId =
            updated.direction && updated.shiftTime
              ? findMatchingShiftId(updated.direction, updated.shiftTime, clientShifts)
              : '';
        }
        return updated;
      });
      return next.map((line) => ({
        ...line,
        status: recomputePreviewLineStatus(line, next),
      }));
    });
  };

  const removePreviewLine = (rowKey: string) => {
    setPreviewLines((prev) => {
      const next = prev.filter((l) => l.rowKey !== rowKey);
      return next.map((l) => ({
        ...l,
        status: recomputePreviewLineStatus(l, next),
      }));
    });
  };

  const confirmAllAssumedTimes = () => {
    setPreviewLines((prev) => {
      const next = prev.map((l) =>
        l.status === 'Assumed from last duty' ? { ...l, timeConfirmed: true } : l
      );
      return next.map((l) => ({
        ...l,
        status: recomputePreviewLineStatus(l, next),
      }));
    });
  };

  const executeSave = async (actionOverride?: ExistingDraftAction) => {
    if (!selectedClient || !selectedSite || !date) {
      setErrorMsg('Please select Client, Site, and Date.');
      return;
    }
    if (blockingCount > 0) {
      setErrorMsg(
        `Fix or remove ${blockingCount} blocking row(s) (Not in master, Needs direction, Zone missing, or Needs time) before creating.`
      );
      return;
    }
    if (assumedCount > 0) {
      setErrorMsg(
        `Please confirm or edit the ${assumedCount} time(s) marked "Assumed from last duty" first.`
      );
      return;
    }

    const wantLogin = rosterType === 'LOGIN' || (rosterType === 'BOTH' && loginLines.length > 0);
    const wantLogout = rosterType === 'LOGOUT' || (rosterType === 'BOTH' && logoutLines.length > 0);
    if (!wantLogin && !wantLogout) {
      setErrorMsg('No valid employee lines to create.');
      return;
    }

    setErrorMsg('');
    setSaving(true);
    try {
      // Check existing rosters first if user has not picked an action yet
      if (!actionOverride) {
        const [exLogin, exLogout] = await Promise.all([
          wantLogin ? findExistingMasterRoster(clientId, siteId, date, 'PICKUP') : Promise.resolve(null),
          wantLogout ? findExistingMasterRoster(clientId, siteId, date, 'DROP') : Promise.resolve(null),
        ]);
        const draftConflict =
          (exLogin && exLogin.status !== 'Published' && exLogin.status !== 'Completed') ||
          (exLogout && exLogout.status !== 'Published' && exLogout.status !== 'Completed');

        if (draftConflict) {
          setExistingConflicts({ login: exLogin, logout: exLogout });
          setSaving(false);
          return;
        }
      }

      if (actionOverride === 'CANCEL') {
        setExistingConflicts(null);
        setSaving(false);
        return;
      }

      const createdIds: string[] = [];
      const summaryParts: string[] = [];

      if (wantLogin) {
        const res = await saveMultiTimeMasterRoster({
          actorUid,
          client: selectedClient,
          site: selectedSite,
          date,
          direction: 'PICKUP',
          lines: loginLines,
          existingAction: actionOverride ?? 'REPLACE',
        });
        if (res.action === 'SKIPPED_PUBLISHED') {
          summaryParts.push('Login roster already Published (unchanged)');
        } else {
          createdIds.push(res.roster.id);
          summaryParts.push(`Login roster: ${res.roster.uploadedRosterRows.length} employees`);
        }
      }

      if (wantLogout) {
        const res = await saveMultiTimeMasterRoster({
          actorUid,
          client: selectedClient,
          site: selectedSite,
          date,
          direction: 'DROP',
          lines: logoutLines,
          existingAction: actionOverride ?? 'REPLACE',
        });
        if (res.action === 'SKIPPED_PUBLISHED') {
          summaryParts.push('Logout roster already Published (unchanged)');
        } else {
          createdIds.push(res.roster.id);
          summaryParts.push(`Logout roster: ${res.roster.uploadedRosterRows.length} employees`);
        }
      }

      const message = summaryParts.join(', ');
      setExistingConflicts(null);
      onCreated({ date, rosterIds: createdIds, message });
      setSeeds([]);
      setPreviewLines([]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create roster(s).');
    } finally {
      setSaving(false);
    }
  };

  const activeRows = previewTab === 'LOGIN' ? loginLines : logoutLines;
  const displayRows = needsDirLines.length > 0 ? [...needsDirLines, ...activeRows] : activeRows;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-5 backdrop-blur-xs">
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4 bg-slate-50/70">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-teal-600" />
              Create Daily Roster from Master
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Generates exactly one multi-time LOGIN roster and/or one LOGOUT roster per client, site, and date.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Top selectors */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-xs font-semibold text-slate-700">
              Client
              <select
                value={clientId}
                onChange={(e) => {
                  setClientId(e.target.value);
                  setSiteId('');
                  setSeeds([]);
                  setPreviewLines([]);
                }}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-normal"
              >
                <option value="">Select client…</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-semibold text-slate-700">
              Site
              <select
                value={siteId}
                disabled={!clientId}
                onChange={(e) => setSiteId(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-normal disabled:opacity-50"
              >
                <option value="">Select site…</option>
                {clientSites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-semibold text-slate-700">
              Roster Date
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-normal"
              />
            </label>
          </div>

          {/* BIG ROSTER TYPE TOGGLE */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
              Roster Type (required)
            </p>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'LOGIN', label: 'Login', sub: 'Pickup → Office' },
                  { id: 'LOGOUT', label: 'Logout', sub: 'Drop → Home' },
                  { id: 'BOTH', label: 'Both', sub: 'Split Login & Logout' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRosterType(opt.id)}
                  className={`rounded-xl border px-3 py-2.5 text-center transition-all ${
                    rosterType === opt.id
                      ? 'border-teal-600 bg-teal-700 text-white shadow-sm'
                      : 'border-slate-300 bg-white text-slate-800 hover:border-teal-400'
                  }`}
                >
                  <span className="block text-sm font-bold">{opt.label}</span>
                  <span
                    className={`block text-[10px] ${
                      rosterType === opt.id ? 'text-teal-100' : 'text-slate-500'
                    }`}
                  >
                    {opt.sub}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Employee ID Input Methods */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            {/* (a) Paste box */}
            <div className="rounded-xl border border-slate-200 p-3 space-y-2">
              <p className="text-xs font-bold text-slate-800">Paste Employee IDs</p>
              <textarea
                rows={3}
                value={pasteBox}
                onChange={(e) => setPasteBox(e.target.value)}
                placeholder="EMP101, EMP102 EMP103&#10;EMP104"
                className="w-full rounded-lg border border-slate-300 p-2 text-xs font-mono"
              />
              <button
                type="button"
                disabled={!clientId || !pasteBox.trim()}
                onClick={handleAddPasted}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Add pasted IDs
              </button>
            </div>

            {/* (b) Upload Excel/CSV & (c) Select everyone scheduled */}
            <div className="rounded-xl border border-slate-200 p-3 flex flex-col justify-between gap-2.5">
              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-800">Upload or Auto-Fill</p>
                <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                  {readingFile ? (
                    <Loader2 className="h-4 w-4 animate-spin text-teal-600" />
                  ) : (
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                  )}
                  Upload Excel / CSV (EmpId, Direction, Time)
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    disabled={!clientId || readingFile}
                    onChange={(e) => void handleFileUpload(e.target.files?.[0])}
                    className="hidden"
                  />
                </label>
              </div>
              <button
                type="button"
                disabled={!clientId || loadingDuties}
                onClick={handleSelectScheduledToday}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-50"
              >
                {loadingDuties ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Users className="h-3.5 w-3.5" />
                )}
                Select everyone scheduled in master ({dutiesForDate.length})
              </button>
            </div>

            {/* (d) Type-ahead search */}
            <div className="rounded-xl border border-slate-200 p-3 space-y-2">
              <p className="text-xs font-bold text-slate-800">Search &amp; Add One by One</p>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  disabled={!clientId}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Type name or Emp ID…"
                  className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-2 text-xs disabled:opacity-50"
                />
              </div>
              <div className="max-h-24 overflow-y-auto divide-y divide-slate-100">
                {searchMatches.map((emp) => (
                  <button
                    key={emp.id}
                    type="button"
                    onClick={() => handleAddSingleEmployee(emp)}
                    className="flex w-full items-center justify-between py-1 text-left text-[11px] hover:bg-teal-50 px-1 rounded"
                  >
                    <span className="truncate font-medium text-slate-800">
                      {emp.name} <span className="font-mono text-slate-400">({emp.employeeId})</span>
                    </span>
                    <Plus className="h-3.5 w-3.5 shrink-0 text-teal-700" />
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* PREVIEW SECTION */}
          {previewLines.length > 0 && (
            <div className="rounded-xl border border-slate-200 overflow-hidden">
              {/* Status summary strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  {Object.entries(statusCounts).map(([st, count]) => (
                    <span
                      key={st}
                      className={`rounded border px-2 py-0.5 font-semibold ${STATUS_BADGE[st as MasterRosterLineStatus]}`}
                    >
                      {st}: {count}
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  {assumedCount > 0 && (
                    <button
                      type="button"
                      onClick={confirmAllAssumedTimes}
                      className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                    >
                      Confirm all assumed times ({assumedCount})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSeeds([]);
                      setPreviewLines([]);
                    }}
                    className="text-[11px] font-semibold text-rose-700 hover:underline"
                  >
                    Clear list
                  </button>
                </div>
              </div>

              {/* IDs not found in master */}
              {notInMasterIds.length > 0 && (
                <div className="border-b border-rose-200 bg-rose-50 px-4 py-2 text-[11px] text-rose-800">
                  <strong>Not found in master ({notInMasterIds.length}):</strong>{' '}
                  <span className="font-mono">{notInMasterIds.join(', ')}</span>
                </div>
              )}

              {/* LOGIN / LOGOUT Tabs */}
              <div className="flex items-center gap-1 border-b border-slate-200 bg-white px-4 pt-2">
                <button
                  type="button"
                  onClick={() => setPreviewTab('LOGIN')}
                  className={`border-b-2 px-3 py-2 text-xs font-bold transition-colors ${
                    previewTab === 'LOGIN'
                      ? 'border-teal-600 text-teal-800'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  LOGIN ({loginLines.length} lines)
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTab('LOGOUT')}
                  className={`border-b-2 px-3 py-2 text-xs font-bold transition-colors ${
                    previewTab === 'LOGOUT'
                      ? 'border-indigo-600 text-indigo-800'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  LOGOUT ({logoutLines.length} lines)
                </button>
                {needsDirLines.length > 0 && (
                  <span className="ml-2 rounded bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                    {needsDirLines.length} need direction (shown below)
                  </span>
                )}
              </div>

              {/* Preview Table */}
              <div className="max-h-72 overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-2.5 py-2">Emp ID</th>
                      <th className="px-2.5 py-2">Name</th>
                      <th className="px-2.5 py-2">Gender</th>
                      <th className="px-2.5 py-2">Login/Logout</th>
                      <th className="px-2.5 py-2">Time</th>
                      <th className="px-2.5 py-2">Address</th>
                      <th className="px-2.5 py-2">Zone</th>
                      <th className="px-2.5 py-2">Guard</th>
                      <th className="px-2.5 py-2">Status</th>
                      <th className="px-2.5 py-2 text-right">×</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {displayRows.map((l) => (
                      <tr key={l.rowKey} className="hover:bg-slate-50/70">
                        <td className="px-2.5 py-1.5 font-mono font-semibold text-slate-800">
                          {l.employeeId}
                        </td>
                        <td className="px-2.5 py-1.5 font-medium text-slate-900 whitespace-nowrap">
                          {l.name}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-600">{l.gender}</td>
                        <td className="px-2.5 py-1.5">
                          <select
                            value={l.direction ?? ''}
                            onChange={(e) => {
                              const v = e.target.value as '' | RosterDirection;
                              updatePreviewLine(l.rowKey, { direction: v || null });
                            }}
                            className={`rounded border px-1.5 py-1 text-[11px] font-semibold ${
                              !l.direction ? 'border-rose-400 bg-rose-50' : 'border-slate-300 bg-white'
                            }`}
                          >
                            <option value="">Select…</option>
                            <option value="PICKUP">Login</option>
                            <option value="DROP">Logout</option>
                          </select>
                        </td>
                        <td className="px-2.5 py-1.5">
                          <input
                            type="time"
                            value={l.shiftTime}
                            onChange={(e) => updatePreviewLine(l.rowKey, { shiftTime: e.target.value })}
                            className={`rounded border px-1.5 py-0.5 font-mono text-[11px] ${
                              !l.shiftTime
                                ? 'border-rose-400 bg-rose-50'
                                : l.status === 'Assumed from last duty'
                                ? 'border-amber-400 bg-amber-50'
                                : 'border-slate-300'
                            }`}
                          />
                        </td>
                        <td className="px-2.5 py-1.5">
                          <input
                            type="text"
                            value={l.address}
                            placeholder="Address missing"
                            onChange={(e) => updatePreviewLine(l.rowKey, { address: e.target.value })}
                            className="w-40 rounded border border-slate-200 px-1.5 py-0.5 text-[11px]"
                          />
                        </td>
                        <td className="px-2.5 py-1.5">
                          <select
                            value={l.zoneId}
                            onChange={(e) => updatePreviewLine(l.rowKey, { zoneId: e.target.value })}
                            className={`max-w-[140px] rounded border px-1.5 py-1 text-[11px] ${
                              !l.zoneId ? 'border-rose-400 bg-rose-50' : 'border-slate-300 bg-white'
                            }`}
                          >
                            <option value="">Zone missing…</option>
                            {clientZones.map((z) => (
                              <option key={z.id} value={z.id}>
                                {z.name}
                              </option>
                            ))}
                          </select>
                          {l.missingRateWarning && (
                            <span
                              title={l.missingRateWarning}
                              className="mt-0.5 block text-[10px] font-semibold text-amber-700"
                            >
                              ⚠ No rate
                            </span>
                          )}
                        </td>
                        <td className="px-2.5 py-1.5">
                          {l.guardRequired ? (
                            <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              <Shield className="h-2.5 w-2.5" />
                              Yes
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-2.5 py-1.5">
                          <span
                            title={l.warnings.join(' · ')}
                            className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${STATUS_BADGE[l.status]}`}
                          >
                            {l.status}
                          </span>
                          {l.warnings.some((w) => w.startsWith('Master says')) && (
                            <span className="block text-[10px] font-semibold text-amber-700 mt-0.5">
                              {l.warnings.find((w) => w.startsWith('Master says'))}
                            </span>
                          )}
                        </td>
                        <td className="px-2.5 py-1.5 text-right">
                          <button
                            type="button"
                            onClick={() => removePreviewLine(l.rowKey)}
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            title="Remove row"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    {displayRows.length === 0 && (
                      <tr>
                        <td colSpan={10} className="px-4 py-6 text-center text-slate-400">
                          No rows in the {previewTab} tab.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Existing Draft Roster Conflict Panel */}
          {existingConflicts && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2.5 text-xs">
              <p className="font-bold text-amber-950 flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 text-amber-700" />
                A Draft roster already exists for {date}
              </p>
              <p className="text-amber-900">
                {existingConflicts.login ? `LOGIN (${existingConflicts.login.status}: ${existingConflicts.login.uploadedRosterRows?.length ?? 0} employees)` : ''}
                {existingConflicts.login && existingConflicts.logout ? ' · ' : ''}
                {existingConflicts.logout ? `LOGOUT (${existingConflicts.logout.status}: ${existingConflicts.logout.uploadedRosterRows?.length ?? 0} employees)` : ''}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void executeSave('REPLACE')}
                  className="rounded-lg bg-rose-700 px-3.5 py-1.5 font-semibold text-white hover:bg-rose-800"
                >
                  Replace Draft
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void executeSave('ADD_MISSING')}
                  className="rounded-lg bg-teal-700 px-3.5 py-1.5 font-semibold text-white hover:bg-teal-800"
                >
                  Add missing employees
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setExistingConflicts(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 font-semibold text-slate-700"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <p className="text-[11px] text-slate-500">
            {blockingCount > 0 ? (
              <span className="font-semibold text-rose-700">
                {blockingCount} blocking row(s) must be fixed or removed.
              </span>
            ) : assumedCount > 0 ? (
              <span className="font-semibold text-amber-700">
                {assumedCount} assumed time(s) awaiting confirmation.
              </span>
            ) : (
              <span>
                Ready: {loginLines.length} Login · {logoutLines.length} Logout
              </span>
            )}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={
                saving ||
                !clientId ||
                !siteId ||
                !date ||
                previewLines.length === 0 ||
                blockingCount > 0 ||
                assumedCount > 0
              }
              onClick={() => void executeSave()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {saving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Creating…
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Create {rosterType === 'BOTH' ? 'Login & Logout Rosters' : `${rosterType === 'LOGIN' ? 'Login' : 'Logout'} Roster`}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
