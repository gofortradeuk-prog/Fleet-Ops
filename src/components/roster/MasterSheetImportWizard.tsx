import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Shield,
  Upload,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { checkOutsideDelhiNcr } from '../../lib/locationDefaults';
import {
  autoDetectMasterColumnMapping,
  buildMasterImportPreview,
  downloadMasterCleanTemplate,
  downloadMasterErrorReport,
  executeMasterImport,
  MASTER_FIELD_META,
  readMasterSheetFile,
  type ImportProgress,
  type ParsedMasterSheetFile,
} from '../../services/masterData.service';
import { computeSafeDeleteImpact } from '../../services/masterDataManager.service';
import { getRosterConfig } from '../../services/roster.service';
import type { ClientRecord } from '../../types/auth';
import type { EmployeeRecord } from '../../types/employee';
import type {
  MasterCanonicalField,
  MasterColumnMapping,
  MasterImportMode,
  MasterImportResult,
  SafeDeleteImpactPreview,
} from '../../types/masterData';
import type { ShiftRecord, SiteRecord, ZoneRecord } from '../../types/masters';
import type { RosterConfigRecord } from '../../types/roster';

interface MasterSheetImportWizardProps {
  clients: ClientRecord[];
  sites: SiteRecord[];
  zones: ZoneRecord[];
  shifts: ShiftRecord[];
  employees: EmployeeRecord[];
  initialClientId?: string;
  initialSiteId?: string;
  onImportComplete: (result: MasterImportResult) => void;
  onOpenManager: () => void;
  onBackToRoster: () => void;
}

const STEPS = [
  { id: 1, title: 'Client & Site' },
  { id: 2, title: 'Upload File' },
  { id: 3, title: 'Map & Preview' },
  { id: 4, title: 'Mode & Import' },
] as const;

export const MasterSheetImportWizard: React.FC<MasterSheetImportWizardProps> = ({
  clients,
  sites,
  zones,
  shifts,
  employees,
  initialClientId = '',
  initialSiteId = '',
  onImportComplete,
  onOpenManager,
  onBackToRoster,
}) => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  // Step 1 — never guess client or site
  const [clientId, setClientId] = useState(initialClientId);
  const [siteId, setSiteId] = useState(initialSiteId);
  const [isDummy, setIsDummy] = useState(false);
  const [rosterConfig, setRosterConfig] = useState<RosterConfigRecord | null>(null);

  // Step 2 — file
  const [parsedFile, setParsedFile] = useState<ParsedMasterSheetFile | null>(null);
  const [readingFile, setReadingFile] = useState(false);
  const [fileError, setFileError] = useState('');

  // Step 3 — mapping & preview
  const [mapping, setMapping] = useState<MasterColumnMapping>({
    employeeId: '',
    name: '',
    gender: '',
    phone: '',
    homeAddress: '',
    selectedDestination: '',
    nodalPoint: '',
    zone: '',
    date: '',
    direction: '',
    shiftTime: '',
  });
  const [fallbackDate, setFallbackDate] = useState('');
  const [showSkippedPanel, setShowSkippedPanel] = useState(false);

  // Step 4 — mode & run
  const [mode, setMode] = useState<MasterImportMode>('MERGE');
  const [replaceImpact, setReplaceImpact] = useState<SafeDeleteImpactPreview | null>(null);
  const [loadingReplaceImpact, setLoadingReplaceImpact] = useState(false);
  const [replaceConfirmText, setReplaceConfirmText] = useState('');
  const [replaceDeleteTestArchives, setReplaceDeleteTestArchives] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [importError, setImportError] = useState('');
  const [result, setResult] = useState<MasterImportResult | null>(null);

  const clientSites = useMemo(
    () => sites.filter((s) => s.clientId === clientId && s.status === 'active'),
    [sites, clientId]
  );
  const selectedClient = useMemo(
    () => clients.find((c) => c.id === clientId),
    [clients, clientId]
  );
  const selectedSite = useMemo(
    () => sites.find((s) => s.id === siteId),
    [sites, siteId]
  );
  const clientEmployees = useMemo(
    () => employees.filter((e) => e.clientId === clientId),
    [employees, clientId]
  );
  const clientZones = useMemo(
    () => zones.filter((z) => z.clientId === clientId),
    [zones, clientId]
  );
  const clientShifts = useMemo(
    () => shifts.filter((s) => s.clientId === clientId),
    [shifts, clientId]
  );

  const handleClientChange = (nextClientId: string) => {
    setClientId(nextClientId);
    setSiteId('');
    setRosterConfig(null);
    if (nextClientId) {
      void getRosterConfig(nextClientId)
        .then((cfg) => setRosterConfig(cfg))
        .catch(() => setRosterConfig(null));
    }
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setFileError('');
    const ext = file.name.toLowerCase().split('.').pop() || '';
    if (!['xlsx', 'xls', 'csv'].includes(ext)) {
      setFileError('Please upload an .xlsx, .xls, or .csv file.');
      return;
    }
    setReadingFile(true);
    try {
      const parsed = await readMasterSheetFile(file);
      setParsedFile(parsed);
      const detected = autoDetectMasterColumnMapping(parsed.headers);
      setMapping(detected);
      setShowSkippedPanel(false);
      setStep(3);
      showToast({
        variant: 'success',
        title: `Loaded ${parsed.rows.length.toLocaleString()} rows`,
        description: `Sheet: ${parsed.sheetName} (${parsed.headers.length} columns detected)`,
      });
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Failed to read spreadsheet.');
    } finally {
      setReadingFile(false);
    }
  };

  const preview = useMemo(() => {
    if (!parsedFile || !clientId) return null;
    return buildMasterImportPreview({
      rows: parsedFile.rows,
      mapping,
      fallbackDate,
      clientId,
      site: selectedSite,
      existingEmployees: clientEmployees,
      existingZones: clientZones,
      existingShifts: clientShifts,
      rosterConfig,
    });
  }, [
    parsedFile,
    clientId,
    mapping,
    fallbackDate,
    selectedSite,
    clientEmployees,
    clientZones,
    clientShifts,
    rosterConfig,
  ]);

  const canProceedFromStep3 = Boolean(
    preview &&
      mapping.employeeId &&
      mapping.direction &&
      (mapping.date || fallbackDate.trim()) &&
      preview.validRows.length > 0
  );

  const outsideNcrSummary = useMemo(() => {
    if (!preview || preview.validRows.length === 0) return { count: 0, sample: '' };
    let count = 0;
    let sample = '';
    for (const row of preview.validRows) {
      const warning = checkOutsideDelhiNcr({
        address: row.address,
        zone: row.zoneName,
      });
      if (warning) {
        count += 1;
        if (!sample) sample = warning;
      }
    }
    return { count, sample };
  }, [preview]);

  const handleMappingChange = (field: MasterCanonicalField, value: string) => {
    setMapping((prev) => ({ ...prev, [field]: value }));
  };

  const handleSelectMode = async (nextMode: MasterImportMode) => {
    setMode(nextMode);
    setReplaceConfirmText('');
    if (nextMode === 'REPLACE' && clientId) {
      setLoadingReplaceImpact(true);
      setImportError('');
      try {
        const impact = await computeSafeDeleteImpact({ kind: 'CLIENT_REPLACE', clientId });
        setReplaceImpact(impact);
        setReplaceDeleteTestArchives(impact.hasDummyBatch);
      } catch (err) {
        setImportError(
          err instanceof Error ? err.message : 'Failed to compute safe replace impact preview.'
        );
      } finally {
        setLoadingReplaceImpact(false);
      }
    } else {
      setReplaceImpact(null);
    }
  };

  const replaceHasExistingData = Boolean(
    replaceImpact &&
      (replaceImpact.targetBatches.length > 0 ||
        replaceImpact.dutyIdsToDelete.length > 0 ||
        replaceImpact.employeesToDeleteIds.length > 0 ||
        replaceImpact.employeesToArchive.length > 0 ||
        replaceImpact.draftRosterIdsToDelete.length > 0 ||
        replaceImpact.zonesToRemove.length > 0 ||
        replaceImpact.shiftsToRemove.length > 0)
  );

  const canConfirmImport =
    !importing &&
    preview !== null &&
    preview.validRows.length > 0 &&
    (mode === 'MERGE' ||
      (!loadingReplaceImpact && (!replaceHasExistingData || replaceConfirmText === 'DELETE')));

  const handleRunImport = async () => {
    if (!userProfile?.uid || !preview || !parsedFile || !clientId || !siteId) return;
    if (mode === 'REPLACE' && replaceHasExistingData && replaceConfirmText !== 'DELETE') {
      setImportError('Please type DELETE to confirm safe replace.');
      return;
    }
    setImportError('');
    setImporting(true);
    setProgress({ phase: 'Preparing import…', done: 0, total: 100, pct: 2 });
    try {
      const res = await executeMasterImport({
        actorUid: userProfile.uid,
        clientId,
        siteId,
        fileName: parsedFile.fileName,
        mode,
        isDummy,
        preview,
        existingEmployees: clientEmployees,
        existingZones: clientZones,
        existingShifts: clientShifts,
        replaceImpact: mode === 'REPLACE' ? replaceImpact : null,
        deleteTestArchives: mode === 'REPLACE' ? replaceDeleteTestArchives : false,
        onProgress: setProgress,
      });
      setResult(res);
      onImportComplete(res);
      showToast({
        variant: 'success',
        title: 'Master Sheet imported',
        description: `${res.counts.employees} employees · ${res.counts.dutyRows} duty rows`,
      });
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Master sheet import failed.');
    } finally {
      setImporting(false);
    }
  };

  const resetWizard = () => {
    setStep(1);
    setParsedFile(null);
    setResult(null);
    setProgress(null);
    setImportError('');
    setFileError('');
    setFallbackDate('');
    setMode('MERGE');
    setReplaceImpact(null);
    setReplaceConfirmText('');
    setReplaceDeleteTestArchives(false);
    setShowSkippedPanel(false);
  };

  // Success Screen
  if (result) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-white p-6 shadow-xs space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                Master Sheet Import Complete
              </h2>
              <p className="text-sm text-slate-600 mt-0.5">
                Batch <span className="font-mono font-semibold text-slate-800">{result.batchId}</span>{' '}
                saved for <strong>{selectedClient?.name}</strong> · {selectedSite?.name}
                {result.record.isDummy && (
                  <span className="ml-2 inline-flex rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                    Dummy / Test Data
                  </span>
                )}
              </p>
            </div>
          </div>
          <span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700">
            Mode: {result.record.mode}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: 'Rows Read', value: result.counts.rows },
            { label: 'Employees', value: result.counts.employees },
            { label: 'Duty Rows', value: result.counts.dutyRows },
            { label: 'New Zones', value: result.counts.zonesCreated },
            { label: 'New Shifts', value: result.counts.shiftsCreated },
            { label: 'Warnings', value: result.counts.warnings },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-3"
            >
              <p className="text-[11px] font-medium text-slate-500">{stat.label}</p>
              <p className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
                {stat.value.toLocaleString()}
              </p>
            </div>
          ))}
        </div>

        <div className="text-xs text-slate-600 flex flex-wrap gap-4 border-t border-slate-100 pt-4">
          <span>
            Created: <strong className="text-slate-900">{result.employeesCreated}</strong> new
            employees
          </span>
          <span>
            Updated: <strong className="text-slate-900">{result.employeesUpdated}</strong> existing
            employees
          </span>
          <span>
            Skipped: <strong className="text-slate-900">{result.skippedCount}</strong> rows
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={onOpenManager}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors"
          >
            <Database className="h-4 w-4" />
            Open Master Data manager
          </button>
          {preview && preview.skippedRows.length > 0 && parsedFile && (
            <button
              type="button"
              onClick={() => void downloadMasterErrorReport(preview.skippedRows, parsedFile.fileName)}
              className="inline-flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-900 hover:bg-amber-100 transition-colors"
            >
              <Download className="h-4 w-4" />
              Download Error Report ({preview.skippedRows.length})
            </button>
          )}
          <button
            type="button"
            onClick={resetWizard}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-4 w-4" />
            Import Another Sheet
          </button>
          <button
            type="button"
            onClick={onBackToRoster}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            Back to Roster
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Stepper */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {STEPS.map((s) => {
            const active = step === s.id;
            const done = step > s.id;
            return (
              <div
                key={s.id}
                className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-teal-500 bg-teal-50 text-teal-900'
                    : done
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                    : 'border-slate-200 bg-slate-50 text-slate-500'
                }`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    active
                      ? 'bg-teal-600 text-white'
                      : done
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {done ? '✓' : s.id}
                </span>
                <span className="truncate">{s.title}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* STEP 1: Client & Site */}
      {step === 1 && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-5">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Step 1 — Choose Client &amp; Site
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Select the exact Client and Site for this master sheet. FleetOps never guesses them.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="master-client-select"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Client *
              </label>
              <select
                id="master-client-select"
                value={clientId}
                onChange={(e) => handleClientChange(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900"
              >
                <option value="">— Select Client —</option>
                {clients
                  .filter((c) => c.status === 'active')
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="master-site-select"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Site / Office *
              </label>
              <select
                id="master-site-select"
                value={siteId}
                disabled={!clientId}
                onChange={(e) => setSiteId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 disabled:bg-slate-100"
              >
                <option value="">
                  {!clientId ? 'Select a client first' : '— Select Site —'}
                </option>
                {clientSites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className="flex items-center gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 cursor-pointer">
            <input
              type="checkbox"
              checked={isDummy}
              onChange={(e) => setIsDummy(e.target.checked)}
              className="h-4 w-4 rounded border-amber-400 text-amber-600"
            />
            <div>
              <p className="text-xs font-semibold text-amber-950">This is dummy / test data</p>
              <p className="text-[11px] text-amber-800">
                Tags this batch so you can easily filter or delete test imports later.
              </p>
            </div>
          </label>

          {clientId && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600 flex flex-wrap gap-4">
              <span>
                Existing employees: <strong className="text-slate-900">{clientEmployees.length}</strong>
              </span>
              <span>
                Existing zones: <strong className="text-slate-900">{clientZones.length}</strong>
              </span>
              <span>
                Existing shifts: <strong className="text-slate-900">{clientShifts.length}</strong>
              </span>
              <span>
                Night window:{' '}
                <strong className="text-slate-900">
                  {rosterConfig?.guardRules?.nightStartTime || '22:00'} –{' '}
                  {rosterConfig?.guardRules?.nightEndTime || '06:00'}
                </strong>
              </span>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={!clientId || !siteId}
              onClick={() => setStep(2)}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Next: Upload File
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: Upload File */}
      {step === 2 && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Step 2 — Upload Master Sheet
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Accepts <strong>.xlsx</strong>, <strong>.xls</strong>, or <strong>.csv</strong>{' '}
                (first sheet only, supports 5,000+ rows). Trip dumps with 60+ columns are supported.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void downloadMasterCleanTemplate()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100"
            >
              <Download className="h-4 w-4" />
              Download clean template
            </button>
          </div>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void handleFileSelected(e.dataTransfer.files?.[0]);
            }}
            onClick={() => fileInputRef.current?.click()}
            className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/70 px-6 py-12 text-center hover:border-teal-400 hover:bg-teal-50/40 transition-colors"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                void handleFileSelected(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            {readingFile ? (
              <>
                <Loader2 className="h-10 w-10 text-teal-600 animate-spin" />
                <p className="mt-3 text-sm font-semibold text-slate-800">
                  Reading spreadsheet…
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Large files (5,000+ rows) may take a few seconds.
                </p>
              </>
            ) : (
              <>
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white border border-slate-200 text-teal-600 shadow-xs">
                  <Upload className="h-6 w-6" />
                </div>
                <p className="mt-3 text-sm font-semibold text-slate-900">
                  Click to choose file or drag &amp; drop here
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Template columns: EmpId, Name, Gender, Phone, Home Address, Zone, Date, Direction,
                  Shift Time
                </p>
              </>
            )}
          </div>

          {fileError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800">
              {fileError}
            </div>
          )}

          {parsedFile && (
            <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
              <span className="flex items-center gap-2 font-medium">
                <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
                {parsedFile.fileName} — {parsedFile.rows.length.toLocaleString()} rows,{' '}
                {parsedFile.headers.length} columns (Sheet: {parsedFile.sheetName})
              </span>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="font-semibold underline hover:text-emerald-950"
              >
                Review Mapping
              </button>
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" />
              Back
            </button>
            {parsedFile && (
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
              >
                Next: Map &amp; Preview
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* STEP 3: Auto Column Mapping & Preview */}
      {step === 3 && parsedFile && preview && (
        <div className="space-y-5">
          {/* Column mapping panel */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Step 3 — Column Mapping &amp; Preview
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  File: <strong>{parsedFile.fileName}</strong> ({parsedFile.rows.length.toLocaleString()}{' '}
                  rows, {parsedFile.headers.length} columns — unmapped vehicle/driver/billing columns
                  are ignored).
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600" htmlFor="master-fallback-date">
                  Fallback Duty Date:
                </label>
                <input
                  id="master-fallback-date"
                  type="date"
                  value={fallbackDate}
                  onChange={(e) => setFallbackDate(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {MASTER_FIELD_META.map((meta) => (
                <div key={meta.key} className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                  <label className="block text-[11px] font-semibold text-slate-800">
                    {meta.label}
                    {meta.required && <span className="text-rose-600"> *</span>}
                  </label>
                  <select
                    value={mapping[meta.key]}
                    onChange={(e) => handleMappingChange(meta.key, e.target.value)}
                    className={`mt-1 w-full rounded-md border px-2 py-1.5 text-xs ${
                      mapping[meta.key]
                        ? 'border-teal-300 bg-white text-slate-900'
                        : meta.required
                        ? 'border-rose-300 bg-rose-50/50 text-slate-700'
                        : 'border-slate-300 bg-white text-slate-500'
                    }`}
                  >
                    <option value="">— Not mapped / Ignore —</option>
                    {parsedFile.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[10px] text-slate-500">{meta.hint}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Global blocking warnings */}
          {preview.globalWarnings.length > 0 && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 space-y-1 text-xs text-rose-900">
              {preview.globalWarnings.map((w) => (
                <p key={w} className="font-semibold">
                  • {w}
                </p>
              ))}
            </div>
          )}

          {/* Summary KPI strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {[
              { label: 'Valid Duty Rows', value: preview.dutyRowsCount, tone: 'text-emerald-700' },
              {
                label: 'Employees (New / Upd)',
                value: `${preview.employeesToCreate} / ${preview.employeesToUpdate}`,
                tone: 'text-slate-900',
              },
              {
                label: 'Zones (New / Total)',
                value: `${preview.newZonesCount} / ${preview.distinctZones.length}`,
                tone: preview.newZonesCount > 0 ? 'text-teal-700' : 'text-slate-900',
              },
              {
                label: 'Shift Groups (New)',
                value: `${preview.shiftGroups.length} (${preview.newShiftsCount})`,
                tone: 'text-slate-900',
              },
              {
                label: 'Missing Addr / Phone',
                value: `${preview.missingAddressRows} / ${preview.missingPhoneRows}`,
                tone:
                  preview.missingAddressRows + preview.missingPhoneRows > 0
                    ? 'text-amber-700'
                    : 'text-slate-900',
              },
              {
                label: 'Skipped (Blocking)',
                value: preview.skippedRows.length,
                tone: preview.skippedRows.length > 0 ? 'text-rose-700' : 'text-slate-900',
              },
            ].map((card) => (
              <div
                key={card.label}
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-3 shadow-xs"
              >
                <p className="text-[11px] font-medium text-slate-500">{card.label}</p>
                <p className={`mt-1 text-lg font-bold tabular-nums ${card.tone}`}>{card.value}</p>
              </div>
            ))}
          </div>

          {/* Secondary warning stats */}
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-4">
              <span>Missing zone: <strong className="text-slate-900">{preview.missingZoneRows}</strong></span>
              <span>Missing time: <strong className="text-slate-900">{preview.missingTimeRows}</strong></span>
              <span>Duplicates in sheet: <strong className="text-slate-900">{preview.duplicateRows}</strong></span>
              <span>Conflicts (kept first): <strong className="text-slate-900">{preview.employeeConflicts.length}</strong></span>
              <span>Total warnings: <strong className="text-amber-700">{preview.warningCount}</strong></span>
            </div>
            {preview.skippedRows.length > 0 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowSkippedPanel((v) => !v)}
                  className="font-semibold text-rose-700 underline"
                >
                  {showSkippedPanel ? 'Hide' : 'View'} skipped ({preview.skippedRows.length})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void downloadMasterErrorReport(preview.skippedRows, parsedFile.fileName)
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100"
                >
                  <Download className="h-3 w-3" />
                  Error Report (.xlsx)
                </button>
              </div>
            )}
          </div>

          {/* Non-blocking Delhi NCR location warning */}
          {outsideNcrSummary.count > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-2.5 text-xs text-amber-950">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  {outsideNcrSummary.count.toLocaleString()} row(s) appear outside Delhi NCR (warning only — import is not blocked)
                </p>
                <p className="mt-0.5 text-amber-900">
                  Sample: {outsideNcrSummary.sample} Review zones or addresses in Master Data after import if needed.
                </p>
              </div>
            </div>
          )}

          {/* Possible duplicate zones (90%+ token similarity — NOT auto-merged) */}
          {preview.nearDuplicateZones.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-950">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                Possible duplicate zone names detected (≥ 90% similarity — kept separate, NOT auto-merged)
              </div>
              <div className="flex flex-wrap gap-2">
                {preview.nearDuplicateZones.slice(0, 20).map((pair, idx) => (
                  <span
                    key={`${pair.zoneA}_${pair.zoneB}_${idx}`}
                    className="rounded-md border border-amber-200 bg-white px-2.5 py-1 text-[11px] text-amber-900"
                  >
                    <strong>{pair.zoneA}</strong> ({pair.sourceA}) ↔{' '}
                    <strong>{pair.zoneB}</strong> ({pair.sourceB}) · {pair.similarityPct}%
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Skipped rows expandable list */}
          {showSkippedPanel && preview.skippedRows.length > 0 && (
            <div className="rounded-xl border border-rose-200 bg-white overflow-hidden">
              <div className="bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-900">
                Skipped Rows (first 50 shown — download Error Report for full list)
              </div>
              <div className="overflow-x-auto max-h-64">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Row #</th>
                      <th className="px-3 py-2">EmpId</th>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Direction</th>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.skippedRows.slice(0, 50).map((sr) => (
                      <tr key={`${sr.rowIndex}_${sr.reason}`}>
                        <td className="px-3 py-1.5 font-mono">{sr.rowIndex}</td>
                        <td className="px-3 py-1.5 font-mono">{sr.employeeId || '—'}</td>
                        <td className="px-3 py-1.5">{sr.name || '—'}</td>
                        <td className="px-3 py-1.5">{sr.directionRaw || '—'}</td>
                        <td className="px-3 py-1.5">{sr.dateRaw || '—'}</td>
                        <td className="px-3 py-1.5 text-rose-700 font-medium">{sr.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Shift Groups Preview */}
          {preview.shiftGroups.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <p className="text-xs font-semibold text-slate-800">
                Shift groups ({preview.shiftGroups.length})
              </p>
              <div className="flex flex-wrap gap-2">
                {preview.shiftGroups.slice(0, 24).map((sg) => (
                  <span
                    key={sg.key}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                      sg.isNew
                        ? 'border-teal-200 bg-teal-50 text-teal-900'
                        : 'border-slate-200 bg-slate-50 text-slate-700'
                    }`}
                  >
                    {sg.name} · {sg.rowCount} rows
                    {sg.nightFlag ? ' · Night' : ''}
                    {sg.isNew ? ' · New' : ' · Existing'}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Preview table (first 50 valid rows) */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 bg-slate-50">
              <span className="text-xs font-semibold text-slate-800">
                Preview (first {Math.min(50, preview.validRows.length)} of{' '}
                {preview.validRows.length.toLocaleString()} valid rows)
              </span>
              <span className="text-[11px] text-slate-500">
                Warnings do not block import
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Row</th>
                    <th className="px-3 py-2">EmpId</th>
                    <th className="px-3 py-2">Name / Gender</th>
                    <th className="px-3 py-2">Phone</th>
                    <th className="px-3 py-2">Billing Zone</th>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Login / Logout</th>
                    <th className="px-3 py-2">Shift</th>
                    <th className="px-3 py-2">Address</th>
                    <th className="px-3 py-2">Flags</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.validRows.slice(0, 50).map((r) => (
                    <tr key={`${r.rowIndex}_${r.employeeId}_${r.direction}`} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2 font-mono text-slate-500">{r.rowIndex}</td>
                      <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                        {r.employeeId}
                      </td>
                      <td className="px-3 py-2">
                        <p className="font-medium text-slate-900">{r.name}</p>
                        <p className="text-[11px] text-slate-500">{r.gender}</p>
                      </td>
                      <td className="px-3 py-2 font-mono">
                        {r.phone || (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-amber-800">
                            No phone
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {r.zoneName ? (
                          <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                            {r.zoneName}
                            {r.isNewZone && (
                              <span className="rounded bg-teal-100 px-1 py-0.5 text-[10px] font-semibold text-teal-800">
                                New
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            Missing
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono">{r.date}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            r.loginLogout === 'LOGIN'
                              ? 'bg-sky-50 text-sky-800 border border-sky-200'
                              : 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                          }`}
                        >
                          {r.loginLogout === 'LOGIN' ? 'Login' : 'Logout'}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        {r.shiftName ? (
                          <span className="text-slate-800">
                            {r.shiftName}
                            {r.isNightShift && (
                              <span className="ml-1 text-[10px] text-indigo-700 font-semibold">
                                Night
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 max-w-[200px]">
                        {r.address ? (
                          <p className="truncate text-slate-700" title={r.address}>
                            {r.address}
                            {r.addressSource === 'REUSED' && (
                              <span className="ml-1 text-[10px] text-teal-700 font-medium">
                                (reused)
                              </span>
                            )}
                          </p>
                        ) : (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            Address missing
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {r.guardRequired && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              <Shield className="h-2.5 w-2.5" />
                              Guard
                            </span>
                          )}
                          {r.isDuplicateInSheet && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                              Dup
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" />
              Back
            </button>
            <button
              type="button"
              disabled={!canProceedFromStep3}
              onClick={() => setStep(4)}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Next: Mode &amp; Confirm
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 4: Mode & Confirm */}
      {step === 4 && preview && parsedFile && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-5">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Step 4 — Import Mode &amp; Confirm
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Client: <strong>{selectedClient?.name}</strong> · Site:{' '}
              <strong>{selectedSite?.name}</strong> · File: <strong>{parsedFile.fileName}</strong>
              {isDummy && ' · Tagged as Dummy / Test Data'}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label
              className={`cursor-pointer rounded-xl border p-4 transition-colors ${
                mode === 'MERGE'
                  ? 'border-teal-500 bg-teal-50/70'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="importMode"
                  checked={mode === 'MERGE'}
                  onChange={() => void handleSelectMode('MERGE')}
                  className="mt-0.5"
                />
                <div>
                  <p className="text-sm font-bold text-slate-900">MERGE (Recommended)</p>
                  <p className="mt-1 text-xs text-slate-600">
                    Updates employees by Employee ID while preserving existing phone numbers,
                    addresses, coordinates, and language preferences. Duty rows are written
                    deterministically (no duplicates).
                  </p>
                </div>
              </div>
            </label>

            <label
              className={`cursor-pointer rounded-xl border p-4 transition-colors ${
                mode === 'REPLACE'
                  ? 'border-rose-400 bg-rose-50/70'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="importMode"
                  checked={mode === 'REPLACE'}
                  onChange={() => void handleSelectMode('REPLACE')}
                  className="mt-0.5"
                />
                <div>
                  <p className="text-sm font-bold text-slate-900">REPLACE (Safe Delete + Import)</p>
                  <p className="mt-1 text-xs text-slate-600">
                    Runs the safe-delete engine for this client first (preserving published
                    rosters, trips, invoices, and referenced employees/zones), then imports the new
                    master sheet in one flow.
                  </p>
                </div>
              </div>
            </label>
          </div>

          {mode === 'REPLACE' && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4 space-y-3 text-xs">
              {loadingReplaceImpact ? (
                <div className="flex items-center gap-2 text-rose-800 font-medium">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Calculating safe replace impact preview…
                </div>
              ) : replaceImpact ? (
                replaceHasExistingData ? (
                  <>
                    <div className="flex items-center gap-2 font-bold text-rose-900">
                      <AlertTriangle className="h-4 w-4 text-rose-600" />
                      Safe Replace Impact Preview ({selectedClient?.name})
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="rounded-lg border border-rose-200 bg-white p-2.5">
                        <p className="text-slate-500">Employees to delete</p>
                        <p className="text-sm font-bold text-rose-700 tabular-nums">
                          {replaceImpact.employeesToDeleteIds.length}
                        </p>
                      </div>
                      <div className="rounded-lg border border-amber-200 bg-white p-2.5">
                        <p className="text-slate-500">Employees archived</p>
                        <p className="text-sm font-bold text-amber-700 tabular-nums">
                          {replaceImpact.employeesToArchive.length}
                        </p>
                      </div>
                      <div className="rounded-lg border border-rose-200 bg-white p-2.5">
                        <p className="text-slate-500">Duty rows / Draft rosters</p>
                        <p className="text-sm font-bold text-rose-700 tabular-nums">
                          {replaceImpact.dutyIdsToDelete.length} / {replaceImpact.draftRosterIdsToDelete.length}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                        <p className="text-slate-500">Unused zones / shifts</p>
                        <p className="text-sm font-bold text-slate-900 tabular-nums">
                          {replaceImpact.zonesToRemove.length} / {replaceImpact.shiftsToRemove.length}
                        </p>
                      </div>
                    </div>
                    {(replaceImpact.zonesKept.length > 0 ||
                      replaceImpact.shiftsKept.length > 0 ||
                      replaceImpact.publishedRostersKeptCount > 0 ||
                      replaceImpact.tripsKeptCount > 0) && (
                      <p className="text-[11px] text-slate-700">
                        <strong>Protected &amp; kept:</strong> {replaceImpact.publishedRostersKeptCount} published/completed roster(s),{' '}
                        {replaceImpact.tripsKeptCount} trip(s), {replaceImpact.invoicesKeptCount} invoice(s),{' '}
                        {replaceImpact.zonesKept.length} zone(s), and {replaceImpact.shiftsKept.length} shift(s).
                      </p>
                    )}
                    {replaceImpact.hasDummyBatch && (
                      <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={replaceDeleteTestArchives}
                          onChange={(e) => setReplaceDeleteTestArchives(e.target.checked)}
                        />
                        Also delete test archives
                        {replaceImpact.testArchiveIdsAvailable.length > 0
                          ? ` (${replaceImpact.testArchiveIdsAvailable.length} found)`
                          : ' (none found)'}
                      </label>
                    )}
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-rose-900">
                        Type <span className="font-mono bg-rose-100 px-1 rounded">DELETE</span> to confirm safe replace:
                      </label>
                      <input
                        type="text"
                        value={replaceConfirmText}
                        onChange={(e) => setReplaceConfirmText(e.target.value)}
                        placeholder="Type DELETE"
                        className="w-full max-w-xs rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-mono text-slate-900 focus:border-rose-500 focus:outline-none focus:ring-1 focus:ring-rose-500"
                      />
                    </div>
                  </>
                ) : (
                  <p className="text-emerald-800 font-medium">
                    No prior master data found for {selectedClient?.name}. Import will proceed cleanly.
                  </p>
                )
              ) : null}
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
            <div>
              <p className="text-slate-500">Employees</p>
              <p className="font-bold text-slate-900 text-base tabular-nums">
                {preview.uniqueEmployeesCount}
              </p>
              <p className="text-[11px] text-slate-500">
                {preview.employeesToCreate} new · {preview.employeesToUpdate} update
              </p>
            </div>
            <div>
              <p className="text-slate-500">Duty Rows</p>
              <p className="font-bold text-slate-900 text-base tabular-nums">
                {preview.dutyRowsCount}
              </p>
            </div>
            <div>
              <p className="text-slate-500">New Zones</p>
              <p className="font-bold text-teal-800 text-base tabular-nums">
                {preview.newZonesCount}
              </p>
            </div>
            <div>
              <p className="text-slate-500">New Shifts</p>
              <p className="font-bold text-teal-800 text-base tabular-nums">
                {preview.newShiftsCount}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Skipped Rows</p>
              <p className="font-bold text-rose-700 text-base tabular-nums">
                {preview.skippedRows.length}
              </p>
            </div>
          </div>

          {progress && importing && (
            <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-teal-900">
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-teal-700" />
                  {progress.phase}
                </span>
                <span className="tabular-nums">{progress.pct}%</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-teal-100">
                <div
                  className="h-full rounded-full bg-teal-600 transition-all duration-200"
                  style={{ width: `${progress.pct}%` }}
                />
              </div>
            </div>
          )}

          {importError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800">
              {importError}
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              disabled={importing}
              onClick={() => setStep(3)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <ArrowLeft className="h-4 w-4" />
              Back
            </button>
            <button
              type="button"
              disabled={!canConfirmImport}
              onClick={() => void handleRunImport()}
              className={`inline-flex items-center gap-2 rounded-lg px-6 py-2.5 text-sm font-semibold text-white disabled:opacity-50 ${
                mode === 'REPLACE' && replaceHasExistingData
                  ? 'bg-rose-700 hover:bg-rose-800'
                  : 'bg-teal-700 hover:bg-teal-800'
              }`}
            >
              {importing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {mode === 'REPLACE' ? 'Replacing…' : 'Importing…'}
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  {mode === 'REPLACE' && replaceHasExistingData
                    ? 'Safe Replace & Import Master Sheet'
                    : 'Confirm & Import Master Sheet'}
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
