import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Info,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import {
  autoMapHeaders,
  cleanCellText,
  detectHeaderRow,
  downloadExcelTemplate,
  downloadImportErrorReport,
  extractRowsFromMatrix,
  PINCODE_ZONE_HEADER_FIELDS,
  readExcelWorkbook,
  type LoadedWorkbook,
  type ParsedExcelRow,
} from '../../lib/excel';
import {
  DELHI_NCR_PINCODE_ZONE_TEMPLATE_HEADERS,
  DELHI_NCR_PINCODE_ZONE_TEMPLATE_ROWS,
  executePincodeZoneMapping,
  MAX_ZONE_AREAS,
  MAX_ZONE_PINCODES,
  planPincodeZoneMapping,
  type BulkImportProgress,
  type BulkImportReasonCounts,
  type BulkImportResult,
  type PincodeConflictStrategy,
  type PincodeGroupBy,
  type PincodeMappingMode,
  type PincodeZoneColumnMapping,
  type PincodeZonePreview,
} from '../../services/masters.service';
import type { ClientRecord } from '../../types/auth';
import type { ZoneRecord } from '../../types/masters';

type WizardStep = 'upload' | 'mapping' | 'preview' | 'result';

interface PincodeZoneUploadModalProps {
  isOpen: boolean;
  actorUid: string;
  clients: ClientRecord[];
  existingZones: ZoneRecord[];
  onImported: () => Promise<void> | void;
  onClose: () => void;
}

const MODE_OPTIONS: Array<{
  value: PincodeMappingMode;
  title: string;
  description: string;
}> = [
  {
    value: 'MAP_EXISTING',
    title: 'A · Map to existing zones',
    description:
      'Match rows by Zone Code. Client Code is optional when a fallback client is selected.',
  },
  {
    value: 'CREATE_AUTO',
    title: 'B · Create zones automatically',
    description:
      'Group rows by Zone Name, City / District, or Area under the selected client. Updates existing zones with the same code.',
  },
  {
    value: 'MIXED',
    title: 'C · Mixed mode',
    description:
      'Map rows that include a Zone Code; automatically create zones for rows without one.',
  },
];

const REASON_LABELS: Array<{ key: keyof BulkImportReasonCounts; label: string }> = [
  { key: 'missingClient', label: 'Missing / unknown client' },
  { key: 'zoneNotFound', label: 'Zone not found' },
  { key: 'invalidPincode', label: 'Invalid pincode' },
  { key: 'missingRequired', label: 'Missing required fields' },
  { key: 'duplicate', label: 'Duplicate rows skipped' },
  { key: 'limitReached', label: 'Zone limit reached (3,000 max)' },
  { key: 'invalidCoords', label: 'Invalid coordinates' },
  { key: 'other', label: 'Other' },
];

export const PincodeZoneUploadModal: React.FC<PincodeZoneUploadModalProps> = ({
  isOpen,
  actorUid,
  clients,
  existingZones,
  onImported,
  onClose,
}) => {
  const [step, setStep] = useState<WizardStep>('upload');
  const [mode, setMode] = useState<PincodeMappingMode>('MIXED');
  const [groupBy, setGroupBy] = useState<PincodeGroupBy>('zoneName');
  const [conflictStrategy, setConflictStrategy] = useState<PincodeConflictStrategy>('KEEP_FIRST');
  const [fallbackClientId, setFallbackClientId] = useState('');

  const [workbook, setWorkbook] = useState<LoadedWorkbook | null>(null);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [headerRowNumber, setHeaderRowNumber] = useState(1);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<ParsedExcelRow[]>([]);
  const [columnMap, setColumnMap] = useState<PincodeZoneColumnMapping>({
    clientCode: '',
    zoneCode: '',
    zoneName: '',
    pincode: '',
    area: '',
    city: '',
    state: '',
  });

  const [parsing, setParsing] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<BulkImportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [preview, setPreview] = useState<PincodeZonePreview | null>(null);
  const [result, setResult] = useState<BulkImportResult | null>(null);

  useEffect(() => {
    if (isOpen && !fallbackClientId && clients[0]) {
      setFallbackClientId(clients[0].id);
    }
  }, [isOpen, fallbackClientId, clients]);

  if (!isOpen) return null;

  const resetAll = () => {
    setStep('upload');
    setMode('MIXED');
    setGroupBy('zoneName');
    setConflictStrategy('KEEP_FIRST');
    setFallbackClientId(clients[0]?.id ?? '');
    setWorkbook(null);
    setSelectedSheet('');
    setHeaderRowNumber(1);
    setHeaders([]);
    setRows([]);
    setColumnMap({
      clientCode: '',
      zoneCode: '',
      zoneName: '',
      pincode: '',
      area: '',
      city: '',
      state: '',
    });
    setParsing(false);
    setPlanning(false);
    setSaving(false);
    setProgress(null);
    setError(null);
    setPreview(null);
    setResult(null);
  };

  const handleClose = () => {
    if (saving) return;
    resetAll();
    onClose();
  };

  const applySheetMatrix = (wb: LoadedWorkbook, sheetName: string, overrideHeaderRow?: number) => {
    const matrix = wb.getSheetMatrix(sheetName);
    const detectedIdx =
      overrideHeaderRow !== undefined
        ? Math.max(0, Math.min(matrix.length - 1, overrideHeaderRow - 1))
        : detectHeaderRow(matrix, PINCODE_ZONE_HEADER_FIELDS);
    const extracted = extractRowsFromMatrix(matrix, detectedIdx);
    const mapped = autoMapHeaders(extracted.headers, PINCODE_ZONE_HEADER_FIELDS);

    setSelectedSheet(sheetName);
    setHeaderRowNumber(detectedIdx + 1);
    setHeaders(extracted.headers);
    setRows(extracted.rows);
    setColumnMap({
      clientCode: mapped.clientCode ?? '',
      zoneCode: mapped.zoneCode ?? '',
      zoneName: mapped.zoneName ?? '',
      pincode: mapped.pincode ?? '',
      area: mapped.area ?? '',
      city: mapped.city ?? '',
      state: mapped.state ?? '',
    });
    // Auto-select sensible groupBy column when Zone Name isn't present in the file
    if (!mapped.zoneName && mapped.city) {
      setGroupBy('city');
    } else if (!mapped.zoneName && !mapped.city && mapped.area) {
      setGroupBy('area');
    }
    setPreview(null);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setParsing(true);
    try {
      const wb = await readExcelWorkbook(file);
      // Prefer the first worksheet that contains rows (avoids blank cover sheets)
      const firstNonEmpty =
        wb.sheetNames.find((name) => wb.getSheetMatrix(name).some((r) => (r ?? []).some((c) => cleanCellText(c) !== ''))) ??
        wb.sheetNames[0];
      const matrix = wb.getSheetMatrix(firstNonEmpty);
      if (matrix.length === 0) {
        setError('The selected file contains no data.');
        return;
      }
      setWorkbook(wb);
      applySheetMatrix(wb, firstNonEmpty);
      setStep('mapping');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the uploaded file.');
    } finally {
      setParsing(false);
    }
  };

  const handleSheetChange = (nextSheet: string) => {
    if (!workbook) return;
    setError(null);
    applySheetMatrix(workbook, nextSheet);
  };

  const handleHeaderRowApply = () => {
    if (!workbook) return;
    setError(null);
    applySheetMatrix(workbook, selectedSheet, headerRowNumber);
  };

  const runPreview = async (nextConflictStrategy: PincodeConflictStrategy = conflictStrategy) => {
    if (rows.length === 0) {
      setError('No data rows found below the selected header row.');
      return;
    }
    if (!columnMap.pincode && !columnMap.area) {
      setError('Please map at least Pincode or Area / Locality before previewing.');
      return;
    }
    if (mode === 'MAP_EXISTING' && !columnMap.zoneCode && !columnMap.zoneName && !columnMap.city) {
      setError(
        'Mode A (Map to existing zones) requires mapping Zone Code (or City / Zone Name for DEL, GGN, FBD, NOD, GNOD).'
      );
      return;
    }
    if (
      mode === 'CREATE_AUTO' &&
      !columnMap[groupBy] &&
      !columnMap.zoneName &&
      !columnMap.city &&
      !columnMap.area
    ) {
      const groupLabel =
        groupBy === 'zoneName' ? 'Zone Name' : groupBy === 'city' ? 'City / District' : 'Area';
      setError(`Please map the "${groupLabel}" column to group auto-created zones.`);
      return;
    }
    if (!columnMap.clientCode && !fallbackClientId) {
      setError('Please either map a Client Code column or choose a fallback client.');
      return;
    }

    setError(null);
    setPlanning(true);
    try {
      const planned = await planPincodeZoneMapping({
        rows,
        columnMap,
        mode,
        groupBy,
        conflictStrategy: nextConflictStrategy,
        fallbackClientId: fallbackClientId || undefined,
        clients,
        existingZones,
      });
      setConflictStrategy(nextConflictStrategy);
      setPreview(planned);
      setStep('preview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to build mapping preview.');
    } finally {
      setPlanning(false);
    }
  };

  const handleConfirmSave = async () => {
    if (!preview) return;
    setError(null);
    setSaving(true);
    setProgress({
      phase: 'Saving zones',
      done: 0,
      total: preview.zonesToCreate + preview.zonesToUpdate,
      label: `Saving 0 of ${(preview.zonesToCreate + preview.zonesToUpdate).toLocaleString()}`,
    });
    try {
      const importResult = await executePincodeZoneMapping(actorUid, preview, (p) =>
        setProgress(p)
      );
      setResult(importResult);
      setStep('result');
      await onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Saving zones failed.');
    } finally {
      setSaving(false);
    }
  };

  const progressPct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : 0;

  const nonZeroReasons = (counts: BulkImportReasonCounts) =>
    REASON_LABELS.filter((item) => counts[item.key] > 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Pincode → Zone Upload Wizard
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Supports Delhi (DEL), Gurugram/Gurgaon (GGN), Faridabad (FBD), Noida (NOD), and
              Greater Noida (GNOD) pincode sheets up to 20,000+ rows (max{' '}
              {MAX_ZONE_PINCODES.toLocaleString()} pincodes and {MAX_ZONE_AREAS.toLocaleString()}{' '}
              areas per zone).
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={handleClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Stepper */}
        <div className="flex items-center gap-4 border-b border-slate-100 bg-slate-50/70 px-6 py-2.5 text-xs">
          {(
            [
              { id: 'upload', label: '1. Mode & File' },
              { id: 'mapping', label: '2. Column Mapping' },
              { id: 'preview', label: '3. Preview & Conflicts' },
              { id: 'result', label: '4. Result' },
            ] as const
          ).map((s, idx) => {
            const order: WizardStep[] = ['upload', 'mapping', 'preview', 'result'];
            const currentIdx = order.indexOf(step);
            const active = s.id === step;
            const done = idx < currentIdx;
            return (
              <span
                key={s.id}
                className={`font-medium whitespace-nowrap ${
                  active
                    ? 'text-teal-700'
                    : done
                    ? 'text-slate-700'
                    : 'text-slate-400'
                }`}
              >
                {s.label}
              </span>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* STEP 1: Mode & File */}
          {step === 'upload' && (
            <div className="space-y-5">
              {/* Info banner: master-sheet rosters & NCR codes */}
              <div className="flex items-start gap-2.5 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-900">
                <Info className="h-4 w-4 shrink-0 mt-0.5 text-sky-600" />
                <span>
                  Standard NCR codes are recognized automatically by name or code:{' '}
                  <strong>DEL</strong> (Delhi), <strong>GGN</strong> (Gurugram / Gurgaon),{' '}
                  <strong>FBD</strong> (Faridabad), <strong>NOD</strong> (Noida), and{' '}
                  <strong>GNOD</strong> (Greater Noida).
                </span>
              </div>

              {/* Mode selection */}
              <div>
                <p className="mb-2 text-xs font-semibold text-slate-900">Choose import mode</p>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  {MODE_OPTIONS.map((opt) => {
                    const selected = mode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setMode(opt.value)}
                        className={`rounded-lg border p-3.5 text-left transition-colors ${
                          selected
                            ? 'border-teal-600 bg-teal-50/60 ring-1 ring-teal-600'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="text-xs font-semibold text-slate-900">{opt.title}</div>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                          {opt.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Fallback Client & Group By */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-900">
                    {mode === 'CREATE_AUTO'
                      ? 'Target client (fallback if Client Code is blank)'
                      : 'Fallback client (optional if Client Code column is mapped)'}
                  </label>
                  <select
                    value={fallbackClientId}
                    onChange={(e) => setFallbackClientId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                  >
                    <option value="">No fallback client</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>

                {(mode === 'CREATE_AUTO' || mode === 'MIXED') && (
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-900">
                      Group auto-created zones by
                    </label>
                    <select
                      value={groupBy}
                      onChange={(e) => setGroupBy(e.target.value as PincodeGroupBy)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                    >
                      <option value="zoneName">Zone Name</option>
                      <option value="city">City / District</option>
                      <option value="area">Area / Locality</option>
                    </select>
                  </div>
                )}
              </div>

              {/* Template download */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center gap-3">
                  <FileSpreadsheet className="h-5 w-5 shrink-0 text-emerald-600" />
                  <div>
                    <p className="text-xs font-semibold text-slate-900">
                      Delhi NCR Pincode-Zone template
                    </p>
                    <p className="text-xs text-slate-500">
                      Includes 5 SAMPLE rows (DEL, GGN, FBD, NOD, GNOD) with columns:{' '}
                      {DELHI_NCR_PINCODE_ZONE_TEMPLATE_HEADERS.join(', ')}.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    downloadExcelTemplate(
                      DELHI_NCR_PINCODE_ZONE_TEMPLATE_HEADERS,
                      DELHI_NCR_PINCODE_ZONE_TEMPLATE_ROWS,
                      'NCR_Pincode_Zone',
                      'delhi_ncr_pincode_zone_template'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download template
                </button>
              </div>

              {/* File picker */}
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white px-6 py-8 text-center hover:border-teal-400 hover:bg-teal-50/30 transition-colors">
                {parsing ? (
                  <Loader2 className="h-6 w-6 animate-spin text-teal-600" />
                ) : (
                  <Upload className="h-6 w-6 text-slate-400" />
                )}
                <span className="mt-2 text-sm font-medium text-slate-700">
                  {parsing
                    ? 'Reading workbook…'
                    : 'Choose an .xlsx, .xls, .csv, or .tsv file'}
                </span>
                <span className="mt-1 text-xs text-slate-400">
                  Supports Excel (.xlsx, .xls, .xlsm, .ods) and UTF-8 / UTF-16 CSV or TSV files.
                  Title rows are skipped automatically.
                </span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.xlsm,.ods,.csv,.tsv,.txt"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>
          )}

          {/* STEP 2: Sheet & Column Mapping */}
          {step === 'mapping' && workbook && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-end gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="min-w-[180px] flex-1">
                  <div className="text-[11px] font-medium text-slate-500">File</div>
                  <div className="truncate text-xs font-semibold text-slate-900">
                    {workbook.fileName}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                    {rows.length.toLocaleString()} data row(s) detected
                  </div>
                </div>

                {workbook.sheetNames.length > 1 && (
                  <div className="min-w-[180px]">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Worksheet
                    </label>
                    <select
                      value={selectedSheet}
                      onChange={(e) => handleSheetChange(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      {workbook.sheetNames.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Import mode
                  </label>
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value as PincodeMappingMode)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="MIXED">Mixed (map + auto-create)</option>
                    <option value="MAP_EXISTING">Map existing only</option>
                    <option value="CREATE_AUTO">Create zones automatically</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Header row #
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={headerRowNumber}
                      onChange={(e) => setHeaderRowNumber(Math.max(1, Number(e.target.value) || 1))}
                      className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={handleHeaderRowApply}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Apply
                    </button>
                  </div>
                </div>
              </div>

              {/* Column mapping dropdowns */}
              <div>
                <p className="mb-2 text-xs font-semibold text-slate-900">
                  Verify detected column mapping
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {PINCODE_ZONE_HEADER_FIELDS.map((field) => {
                    const key = field.key as keyof PincodeZoneColumnMapping;
                    const isKeyRequired =
                      (mode === 'MAP_EXISTING' && key === 'zoneCode') ||
                      ((mode === 'CREATE_AUTO' || mode === 'MIXED') && key === groupBy);
                    return (
                      <div key={field.key}>
                        <label className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-700">
                          <span>
                            {field.label}
                            {isKeyRequired && <span className="ml-1 text-red-600">*</span>}
                          </span>
                          {columnMap[key] && (
                            <span className="text-[10px] text-emerald-700">Mapped</span>
                          )}
                        </label>
                        <select
                          value={columnMap[key]}
                          onChange={(e) =>
                            setColumnMap((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="">(Not mapped)</option>
                          {headers.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Sample rows */}
              {rows.length > 0 && (
                <div className="overflow-hidden rounded-lg border border-slate-200">
                  <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">
                    Sample rows (first {Math.min(5, rows.length)} of{' '}
                    {rows.length.toLocaleString()})
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-white text-slate-500">
                          <th className="px-3 py-2 font-medium">Row</th>
                          {PINCODE_ZONE_HEADER_FIELDS.filter(
                            (f) => columnMap[f.key as keyof PincodeZoneColumnMapping]
                          ).map((f) => (
                            <th key={f.key} className="px-3 py-2 font-medium whitespace-nowrap">
                              {f.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {rows.slice(0, 5).map((r) => (
                          <tr key={r.rowNumber}>
                            <td className="px-3 py-1.5 font-mono text-slate-400">
                              {r.rowNumber}
                            </td>
                            {PINCODE_ZONE_HEADER_FIELDS.filter(
                              (f) => columnMap[f.key as keyof PincodeZoneColumnMapping]
                            ).map((f) => {
                              const col = columnMap[f.key as keyof PincodeZoneColumnMapping];
                              return (
                                <td
                                  key={f.key}
                                  className="max-w-[160px] truncate px-3 py-1.5 text-slate-700"
                                >
                                  {cleanCellText(r.values[col])}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 3: Preview & Conflicts */}
          {step === 'preview' && preview && (
            <div className="space-y-4">
              {/* KPI cards */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: 'Zones to create', value: preview.zonesToCreate, tone: 'text-teal-700' },
                  { label: 'Zones to update', value: preview.zonesToUpdate, tone: 'text-slate-900' },
                  { label: 'Pincodes to add', value: preview.pincodesToAdd, tone: 'text-emerald-700' },
                  { label: 'Areas to add', value: preview.areasToAdd, tone: 'text-emerald-700' },
                  {
                    label: 'Rows to skip',
                    value: preview.skippedCount,
                    tone: preview.skippedCount > 0 ? 'text-amber-700' : 'text-slate-500',
                  },
                  {
                    label: 'Conflicts',
                    value: preview.conflicts.length,
                    tone: preview.conflicts.length > 0 ? 'text-amber-700' : 'text-slate-500',
                  },
                ].map((k) => (
                  <div
                    key={k.label}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5"
                  >
                    <div className="text-[11px] text-slate-500">{k.label}</div>
                    <div className={`mt-0.5 text-lg font-bold tabular-nums ${k.tone}`}>
                      {k.value.toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>

              {preview.duplicatePinRowCount > 0 && (
                <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900">
                  <Info className="h-4 w-4 shrink-0 mt-0.5 text-sky-600" />
                  <span>
                    <strong>Why unique pincodes are fewer than rows:</strong> Your file has{' '}
                    <strong>{preview.totalRows.toLocaleString()}</strong> rows, of which{' '}
                    <strong>{preview.duplicatePinRowCount.toLocaleString()}</strong> row(s) share a
                    6-digit pincode with another row (e.g. multiple post offices / localities under
                    the same pincode). Every unique pincode <strong>and</strong> every unique area
                    is saved — nothing is dropped.
                  </span>
                </div>
              )}

              {preview.zoneSummaries.length > 0 && (
                <div className="overflow-hidden rounded-lg border border-slate-200">
                  <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800">
                    Per-zone breakdown ({preview.zoneSummaries.length} zone(s))
                  </div>
                  <div className="max-h-48 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-white text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="px-3 py-1.5 font-medium">Zone</th>
                          <th className="px-3 py-1.5 font-medium text-right">Rows read</th>
                          <th className="px-3 py-1.5 font-medium text-right">Unique pincodes</th>
                          <th className="px-3 py-1.5 font-medium text-right">Unique areas</th>
                          <th className="px-3 py-1.5 font-medium text-right">Same-pin rows</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {preview.zoneSummaries.map((zs) => (
                          <tr key={zs.code}>
                            <td className="px-3 py-1.5 font-medium text-slate-900">
                              <span className="font-mono text-teal-700">{zs.code}</span> · {zs.name}
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums text-slate-700">
                              {zs.rowsRead.toLocaleString()}
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums text-slate-900">
                              {zs.uniquePincodesTotal.toLocaleString()}{' '}
                              <span className="text-[10px] text-emerald-700">
                                (+{zs.uniquePincodesNew.toLocaleString()})
                              </span>
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums text-slate-900">
                              {zs.uniqueAreasTotal.toLocaleString()}{' '}
                              <span className="text-[10px] text-emerald-700">
                                (+{zs.uniqueAreasNew.toLocaleString()})
                              </span>
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums text-slate-500">
                              {zs.duplicatePinRows.toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {preview.unchangedZones > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  {preview.unchangedZones} existing zone(s) already contain these pincodes/areas and
                  will be skipped (safe re-run).
                </div>
              )}

              {/* Non-blocking Delhi NCR warning */}
              {preview.outsideNcrCount > 0 && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                  <span>
                    {preview.outsideNcrCount.toLocaleString()} row(s) appear outside Delhi NCR
                    {preview.outsideNcrSample ? ` (${preview.outsideNcrSample})` : ''}. Warning
                    only — these rows will still be imported.
                  </span>
                </div>
              )}

              {/* Limit-reached warning */}
              {preview.limitWarnings.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900 space-y-1">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
                    Per-zone limit reached (nothing is dropped silently)
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {preview.limitWarnings.slice(0, 8).map((lw, idx) => (
                      <li key={`${lw.zoneId}_${lw.field}_${idx}`}>
                        Zone <strong>{lw.zoneName}</strong> ({lw.zoneCode}):{' '}
                        <strong>{lw.droppedCount.toLocaleString()}</strong> {lw.field} exceed max{' '}
                        {lw.limit.toLocaleString()} and will not be added.
                      </li>
                    ))}
                  </ul>
                  {preview.limitWarnings.length > 8 && (
                    <div className="pl-5 text-[11px]">
                      + {preview.limitWarnings.length - 8} more zone(s) in the error report.
                    </div>
                  )}
                </div>
              )}

              {/* Duplicate pincode conflicts */}
              {preview.conflicts.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-white p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-slate-900">
                        {preview.conflicts.length.toLocaleString()} pincode conflict(s) across
                        multiple zones
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Choose how to resolve pincodes appearing in more than one zone for the same
                        client.
                      </p>
                    </div>
                    <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                      {(
                        [
                          { value: 'KEEP_FIRST', label: 'Keep first' },
                          { value: 'KEEP_LAST', label: 'Keep last' },
                          { value: 'ALLOW_BOTH', label: 'Allow both' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          disabled={planning}
                          onClick={() => void runPreview(opt.value)}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                            conflictStrategy === opt.value
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="max-h-40 overflow-y-auto rounded border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-3 py-1.5 font-medium">Pincode</th>
                          <th className="px-3 py-1.5 font-medium">Client</th>
                          <th className="px-3 py-1.5 font-medium">Zones in file</th>
                          <th className="px-3 py-1.5 font-medium">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {preview.conflicts.slice(0, 25).map((c) => (
                          <tr key={`${c.clientCode}_${c.pincode}`}>
                            <td className="px-3 py-1.5 font-mono text-slate-900">{c.pincode}</td>
                            <td className="px-3 py-1.5 text-slate-600">{c.clientCode}</td>
                            <td className="px-3 py-1.5 text-slate-600">
                              {c.zoneCodes.join(', ')}
                            </td>
                            <td className="px-3 py-1.5 font-medium text-teal-700">
                              {c.resolvedTo}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Skip reasons + inline sample + error report */}
              {preview.errorRows.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-slate-900">
                        Skipped rows & issue breakdown
                      </p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
                        {nonZeroReasons(preview.reasonCounts).map((item) => (
                          <span key={item.key}>
                            {item.label}:{' '}
                            <strong className="tabular-nums text-slate-900">
                              {preview.reasonCounts[item.key].toLocaleString()}
                            </strong>
                          </span>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        downloadImportErrorReport(
                          preview.errorRows,
                          'pincode_zone_preview_issues'
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download error report
                    </button>
                  </div>
                  <div className="max-h-36 overflow-y-auto rounded border border-slate-200 bg-white">
                    <ul className="divide-y divide-slate-100 text-[11px]">
                      {preview.errorRows.slice(0, 8).map((er, i) => (
                        <li key={`${er.rowNumber}_${i}`} className="px-3 py-1.5 text-slate-700">
                          <span className="font-mono text-slate-400">Row {er.rowNumber}:</span>{' '}
                          {er.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {/* Progress bar during save */}
              {saving && progress && (
                <div className="space-y-1.5 rounded-lg border border-teal-200 bg-teal-50 p-4">
                  <div className="flex items-center justify-between text-xs font-medium text-teal-900">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {progress.label}
                    </span>
                    <span className="tabular-nums">{progressPct}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-teal-100">
                    <div
                      className="h-full bg-teal-600 transition-all duration-150"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 4: Result */}
          {step === 'result' && result && (
            <div className="space-y-4">
              <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
                <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-600" />
                <div>
                  <p className="text-sm font-semibold text-emerald-900">
                    Pincode → Zone mapping saved
                  </p>
                  <p className="text-xs text-emerald-800">
                    {result.created.toLocaleString()} zone(s) created,{' '}
                    {result.updated.toLocaleString()} updated,{' '}
                    {(result.mapped ?? 0).toLocaleString()} pincode/area entries added,{' '}
                    {result.skipped.toLocaleString()} skipped.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  { label: 'Created zones', value: result.created },
                  { label: 'Updated zones', value: result.updated },
                  { label: 'Entries added', value: result.mapped ?? 0 },
                  { label: 'Skipped / issues', value: result.skipped },
                ].map((c) => (
                  <div key={c.label} className="rounded-lg border border-slate-200 p-3">
                    <div className="text-[11px] text-slate-500">{c.label}</div>
                    <div className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">
                      {c.value.toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>

              {nonZeroReasons(result.reasonCounts).length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
                  <div className="mb-1.5 font-semibold text-slate-900">Counts by reason</div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {nonZeroReasons(result.reasonCounts).map((item) => (
                      <span key={item.key}>
                        {item.label}:{' '}
                        <strong className="tabular-nums text-slate-900">
                          {result.reasonCounts[item.key].toLocaleString()}
                        </strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {result.warnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-1">
                  <div className="font-semibold">Warnings</div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {result.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {result.errorRows.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    downloadImportErrorReport(result.errorRows, 'pincode_zone_error_report')
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download error report ({result.errorRows.length.toLocaleString()} row(s))
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 px-6 py-4">
          <div>
            {step === 'mapping' && (
              <button
                type="button"
                onClick={() => setStep('upload')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
            )}
            {step === 'preview' && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setStep('mapping')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <ArrowLeft className="h-4 w-4" />
                Adjust mapping
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {step !== 'result' && (
              <button
                type="button"
                disabled={saving}
                onClick={handleClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
            )}

            {step === 'mapping' && (
              <button
                type="button"
                disabled={planning || rows.length === 0}
                onClick={() => void runPreview()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {planning ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Checking rows…
                  </>
                ) : (
                  <>
                    Preview mapping
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            )}

            {step === 'preview' && preview && (
              <button
                type="button"
                disabled={
                  saving || (preview.zonesToCreate === 0 && preview.zonesToUpdate === 0)
                }
                onClick={() => void handleConfirmSave()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving…
                  </>
                ) : (
                  `Confirm & Save (${(
                    preview.zonesToCreate + preview.zonesToUpdate
                  ).toLocaleString()} zone(s))`
                )}
              </button>
            )}

            {step === 'result' && (
              <button
                type="button"
                onClick={handleClose}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
              >
                Done
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
