import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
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
  parseExcelFile,
  readExcelWorkbook,
  type HeaderFieldSpec,
  type LoadedWorkbook,
  type ParsedExcelRow,
} from '../../lib/excel';
import type {
  BulkImportProgress,
  BulkImportReasonCounts,
  BulkImportResult,
} from '../../services/masters.service';
import type { ClientRecord } from '../../types/auth';

interface ExcelUploadModalProps {
  isOpen: boolean;
  title: string;
  description: string;
  templateHeaders: string[];
  templateSampleRows: Record<string, unknown>[];
  templateFilename: string;
  templateSheetName?: string;
  /** Legacy callback kept for backwards compatibility (e.g., ClientsPage). */
  onImport?: (rows: Record<string, unknown>[]) => Promise<{ summary: string }>;
  /** Enhanced column-mapping & chunked progress callback. */
  mappingFields?: HeaderFieldSpec[];
  clients?: ClientRecord[];
  showFallbackClient?: boolean;
  extraNotice?: string;
  onImportWithOptions?: (
    rows: ParsedExcelRow[],
    ctx: {
      fallbackClientId: string;
      columnMap: Record<string, string>;
      onProgress: (progress: BulkImportProgress) => void;
    }
  ) => Promise<BulkImportResult>;
  onClose: () => void;
}

const REASON_LABELS: Array<{ key: keyof BulkImportReasonCounts; label: string }> = [
  { key: 'missingClient', label: 'Missing / unknown client' },
  { key: 'missingRequired', label: 'Missing required fields' },
  { key: 'zoneNotFound', label: 'Zone not found' },
  { key: 'invalidPincode', label: 'Invalid pincode' },
  { key: 'invalidCoords', label: 'Invalid coordinates' },
  { key: 'duplicate', label: 'Duplicate rows' },
  { key: 'limitReached', label: 'Limit reached (3,000 max)' },
  { key: 'other', label: 'Other' },
];

export const ExcelUploadModal: React.FC<ExcelUploadModalProps> = ({
  isOpen,
  title,
  description,
  templateHeaders,
  templateSampleRows,
  templateFilename,
  templateSheetName = 'Template',
  onImport,
  mappingFields,
  clients = [],
  showFallbackClient = false,
  extraNotice,
  onImportWithOptions,
  onClose,
}) => {
  const isEnhanced = Boolean(mappingFields && onImportWithOptions);

  const [fileName, setFileName] = useState('');
  const [legacyRows, setLegacyRows] = useState<Record<string, unknown>[]>([]);

  const [workbook, setWorkbook] = useState<LoadedWorkbook | null>(null);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [headerRowNumber, setHeaderRowNumber] = useState(1);
  const [headers, setHeaders] = useState<string[]>([]);
  const [parsedRows, setParsedRows] = useState<ParsedExcelRow[]>([]);
  const [columnMap, setColumnMap] = useState<Record<string, string>>({});
  const [fallbackClientId, setFallbackClientId] = useState('');

  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<BulkImportProgress | null>(null);
  const [result, setResult] = useState<BulkImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && showFallbackClient && !fallbackClientId && clients[0]) {
      setFallbackClientId(clients[0].id);
    }
  }, [isOpen, showFallbackClient, fallbackClientId, clients]);

  if (!isOpen) return null;

  const resetState = () => {
    setFileName('');
    setLegacyRows([]);
    setWorkbook(null);
    setSelectedSheet('');
    setHeaderRowNumber(1);
    setHeaders([]);
    setParsedRows([]);
    setColumnMap({});
    setFallbackClientId(clients[0]?.id ?? '');
    setParsing(false);
    setImporting(false);
    setProgress(null);
    setResult(null);
    setError(null);
  };

  const handleClose = () => {
    if (importing) return;
    resetState();
    onClose();
  };

  const applySheetMatrix = (wb: LoadedWorkbook, sheetName: string, overrideHeaderRow?: number) => {
    if (!mappingFields) return;
    const matrix = wb.getSheetMatrix(sheetName);
    const detectedIdx =
      overrideHeaderRow !== undefined
        ? Math.max(0, Math.min(matrix.length - 1, overrideHeaderRow - 1))
        : detectHeaderRow(matrix, mappingFields);
    const extracted = extractRowsFromMatrix(matrix, detectedIdx);
    const mapped = autoMapHeaders(extracted.headers, mappingFields);

    setSelectedSheet(sheetName);
    setHeaderRowNumber(detectedIdx + 1);
    setHeaders(extracted.headers);
    setParsedRows(extracted.rows);
    setColumnMap(mapped);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setResult(null);
    setParsing(true);
    try {
      if (isEnhanced && mappingFields) {
        const wb = await readExcelWorkbook(file);
        const firstSheet = wb.sheetNames[0];
        const matrix = wb.getSheetMatrix(firstSheet);
        if (matrix.length === 0) {
          setError('No data found in the uploaded file.');
          setWorkbook(null);
          setParsedRows([]);
        } else {
          setWorkbook(wb);
          setFileName(file.name);
          applySheetMatrix(wb, firstSheet);
        }
      } else {
        const parsed = await parseExcelFile(file);
        if (parsed.length === 0) {
          setError('No data rows found in the first worksheet.');
          setLegacyRows([]);
        } else {
          setLegacyRows(parsed);
          setFileName(file.name);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read Excel file.');
      setLegacyRows([]);
      setParsedRows([]);
    } finally {
      setParsing(false);
    }
  };

  const handleConfirmImport = async () => {
    setError(null);
    if (isEnhanced && onImportWithOptions) {
      if (parsedRows.length === 0) return;
      setImporting(true);
      setProgress({
        phase: 'Saving',
        done: 0,
        total: parsedRows.length,
        label: `Saving 0 of ${parsedRows.length.toLocaleString()}`,
      });
      try {
        const res = await onImportWithOptions(parsedRows, {
          fallbackClientId,
          columnMap,
          onProgress: (p) => setProgress(p),
        });
        setResult(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Import failed.');
      } finally {
        setImporting(false);
      }
      return;
    }

    if (!onImport || legacyRows.length === 0) return;
    setImporting(true);
    try {
      await onImport(legacyRows);
      resetState();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  const rowCount = isEnhanced ? parsedRows.length : legacyRows.length;
  const legacyPreviewColumns =
    legacyRows.length > 0 ? Object.keys(legacyRows[0]).slice(0, 6) : templateHeaders.slice(0, 6);
  const progressPct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : 0;
  const nonZeroReasons = result
    ? REASON_LABELS.filter((item) => result.reasonCounts[item.key] > 0)
    : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div
        className={`flex max-h-[92vh] w-full flex-col rounded-xl border border-slate-200 bg-white shadow-xl ${
          isEnhanced ? 'max-w-3xl' : 'max-w-2xl'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">{title}</h2>
            <p className="mt-0.5 text-xs text-slate-500">{description}</p>
          </div>
          <button
            type="button"
            disabled={importing}
            onClick={handleClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {result ? (
            <div className="space-y-4">
              <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
                <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-600" />
                <div>
                  <p className="text-sm font-semibold text-emerald-900">Import complete</p>
                  <p className="text-xs text-emerald-800">
                    {result.created.toLocaleString()} created, {result.updated.toLocaleString()}{' '}
                    updated, {result.skipped.toLocaleString()} skipped.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                {[
                  { label: 'Created', value: result.created },
                  { label: 'Updated', value: result.updated },
                  { label: 'Skipped', value: result.skipped },
                ].map((card) => (
                  <div key={card.label} className="rounded-lg border border-slate-200 p-3">
                    <div className="text-[11px] text-slate-500">{card.label}</div>
                    <div className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">
                      {card.value.toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>

              {nonZeroReasons.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
                  <div className="mb-1.5 font-semibold text-slate-900">Skipped by reason</div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {nonZeroReasons.map((item) => (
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

              {result.limitWarnings.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs text-red-900 space-y-1">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
                    Zone limit reached (no silent truncation)
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {result.limitWarnings.slice(0, 8).map((lw, i) => (
                      <li key={`${lw.zoneId}_${lw.field}_${i}`}>
                        {lw.zoneName} ({lw.zoneCode}): {lw.droppedCount.toLocaleString()} {lw.field}{' '}
                        not added (max {lw.limit.toLocaleString()}).
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {result.warnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-1">
                  <div className="font-semibold">Warnings</div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {result.warnings.slice(0, 12).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                  {result.warnings.length > 12 && (
                    <div className="pl-5 text-[11px]">
                      + {result.warnings.length - 12} more warning(s).
                    </div>
                  )}
                </div>
              )}

              {result.errorRows.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    downloadImportErrorReport(
                      result.errorRows,
                      `${templateFilename}_error_report`
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download error report ({result.errorRows.length.toLocaleString()} row(s))
                </button>
              )}
            </div>
          ) : (
            <>
              {extraNotice && (
                <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900">
                  <Info className="h-4 w-4 shrink-0 mt-0.5 text-sky-600" />
                  <span>{extraNotice}</span>
                </div>
              )}

              {/* Template download */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center gap-3">
                  <FileSpreadsheet className="h-5 w-5 text-emerald-600 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold text-slate-900">
                      Step 1: Download the Excel template
                    </p>
                    <p className="text-xs text-slate-500">
                      Columns: {templateHeaders.join(', ')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    downloadExcelTemplate(
                      templateHeaders,
                      templateSampleRows,
                      templateSheetName,
                      templateFilename
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Template
                </button>
              </div>

              {/* Optional fallback client selector */}
              {isEnhanced && showFallbackClient && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-900">
                    Fallback client (used when Client Code is empty)
                  </label>
                  <select
                    value={fallbackClientId}
                    onChange={(e) => setFallbackClientId(e.target.value)}
                    className="w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800"
                  >
                    <option value="">No fallback client</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* File input */}
              <div>
                <label className="block text-xs font-semibold text-slate-900 mb-2">
                  Step 2: Upload completed .xlsx, .xls, or .csv file
                </label>
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white px-6 py-6 text-center hover:border-teal-400 hover:bg-teal-50/30 transition-colors">
                  {parsing ? (
                    <Loader2 className="h-6 w-6 animate-spin text-teal-600" />
                  ) : (
                    <Upload className="h-6 w-6 text-slate-400" />
                  )}
                  <span className="mt-2 text-sm font-medium text-slate-700">
                    {parsing
                      ? 'Parsing workbook…'
                      : fileName
                      ? `${fileName} (${rowCount.toLocaleString()} rows ready)`
                      : 'Choose an Excel or CSV file'}
                  </span>
                  <span className="mt-1 text-xs text-slate-400">
                    Supports .xlsx, .xls, .csv, and .tsv (UTF-8 / UTF-16)
                  </span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.xlsm,.ods,.csv,.tsv,.txt"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
              </div>

              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
                  {error}
                </div>
              )}

              {/* Enhanced sheet & header detection + column mapping */}
              {isEnhanced && workbook && mappingFields && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-end gap-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                    {workbook.sheetNames.length > 1 && (
                      <div className="min-w-[160px]">
                        <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                          Worksheet
                        </label>
                        <select
                          value={selectedSheet}
                          onChange={(e) => applySheetMatrix(workbook, e.target.value)}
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
                        Header row # (auto-detected)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={headerRowNumber}
                          onChange={(e) =>
                            setHeaderRowNumber(Math.max(1, Number(e.target.value) || 1))
                          }
                          className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            applySheetMatrix(workbook, selectedSheet, headerRowNumber)
                          }
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Apply
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {mappingFields.map((field) => (
                      <div key={field.key}>
                        <label className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-700">
                          <span>
                            {field.label}
                            {field.required && <span className="ml-1 text-red-600">*</span>}
                          </span>
                          {columnMap[field.key] && (
                            <span className="text-[10px] text-emerald-700">Mapped</span>
                          )}
                        </label>
                        <select
                          value={columnMap[field.key] ?? ''}
                          onChange={(e) =>
                            setColumnMap((prev) => ({ ...prev, [field.key]: e.target.value }))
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
                    ))}
                  </div>
                </div>
              )}

              {/* Preview table */}
              {rowCount > 0 && (
                <div className="rounded-lg border border-slate-200 overflow-hidden">
                  <div className="bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600 border-b border-slate-200">
                    Preview (first {Math.min(rowCount, 5)} of {rowCount.toLocaleString()} rows)
                  </div>
                  <div className="overflow-x-auto">
                    {isEnhanced && mappingFields ? (
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-white text-slate-500">
                            <th className="px-3 py-2 font-medium">Row</th>
                            {mappingFields
                              .filter((f) => columnMap[f.key])
                              .slice(0, 6)
                              .map((f) => (
                                <th key={f.key} className="px-3 py-2 font-medium whitespace-nowrap">
                                  {f.label}
                                </th>
                              ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {parsedRows.slice(0, 5).map((r) => (
                            <tr key={r.rowNumber}>
                              <td className="px-3 py-1.5 font-mono text-slate-400">
                                {r.rowNumber}
                              </td>
                              {mappingFields
                                .filter((f) => columnMap[f.key])
                                .slice(0, 6)
                                .map((f) => (
                                  <td
                                    key={f.key}
                                    className="px-3 py-1.5 text-slate-700 max-w-[160px] truncate"
                                  >
                                    {cleanCellText(r.values[columnMap[f.key]])}
                                  </td>
                                ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-white text-slate-500">
                            {legacyPreviewColumns.map((col) => (
                              <th key={col} className="px-3 py-2 font-medium whitespace-nowrap">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {legacyRows.slice(0, 5).map((r, idx) => (
                            <tr key={idx}>
                              {legacyPreviewColumns.map((col) => (
                                <td
                                  key={col}
                                  className="px-3 py-1.5 text-slate-700 max-w-[160px] truncate"
                                >
                                  {String(r[col] ?? '')}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              )}

              {/* Live progress bar */}
              {importing && progress && (
                <div className="space-y-1.5 rounded-lg border border-teal-200 bg-teal-50 p-3.5">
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
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 px-6 py-4">
          {result ? (
            <button
              type="button"
              onClick={handleClose}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              Done
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={importing}
                onClick={handleClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rowCount === 0 || importing}
                onClick={() => void handleConfirmImport()}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {importing ? 'Importing…' : `Import ${rowCount.toLocaleString()} Rows`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
