import React, { useState } from 'react';
import { Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import { downloadExcelTemplate, parseExcelFile } from '../../lib/excel';

interface ExcelUploadModalProps {
  isOpen: boolean;
  title: string;
  description: string;
  templateHeaders: string[];
  templateSampleRows: Record<string, unknown>[];
  templateFilename: string;
  onImport: (rows: Record<string, unknown>[]) => Promise<{ summary: string }>;
  onClose: () => void;
}

export const ExcelUploadModal: React.FC<ExcelUploadModalProps> = ({
  isOpen,
  title,
  description,
  templateHeaders,
  templateSampleRows,
  templateFilename,
  onImport,
  onClose,
}) => {
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setParsing(true);
    try {
      const parsed = await parseExcelFile(file);
      if (parsed.length === 0) {
        setError('No data rows found in the first worksheet.');
        setRows([]);
      } else {
        setRows(parsed);
        setFileName(file.name);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read Excel file.');
      setRows([]);
    } finally {
      setParsing(false);
    }
  };

  const handleConfirmImport = async () => {
    if (rows.length === 0) return;
    setImporting(true);
    setError(null);
    try {
      await onImport(rows);
      setRows([]);
      setFileName('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  const previewColumns = rows.length > 0 ? Object.keys(rows[0]).slice(0, 6) : templateHeaders.slice(0, 6);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">{title}</h2>
            <p className="mt-0.5 text-xs text-slate-500">{description}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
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
                  'Template',
                  templateFilename
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Download Template
            </button>
          </div>

          {/* File input */}
          <div>
            <label className="block text-xs font-semibold text-slate-900 mb-2">
              Step 2: Upload completed .xlsx or .csv file
            </label>
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white px-6 py-6 text-center hover:border-blue-400 hover:bg-blue-50/30 transition-colors">
              <Upload className="h-6 w-6 text-slate-400" />
              <span className="mt-2 text-sm font-medium text-slate-700">
                {parsing
                  ? 'Parsing workbook…'
                  : fileName
                  ? `${fileName} (${rows.length} rows ready)`
                  : 'Choose an Excel or CSV file'}
              </span>
              <span className="mt-1 text-xs text-slate-400">
                Supports .xlsx, .xls, and .csv
              </span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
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

          {/* Preview table */}
          {rows.length > 0 && (
            <div className="rounded-lg border border-slate-200 overflow-hidden">
              <div className="bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600 border-b border-slate-200">
                Preview (first {Math.min(rows.length, 5)} of {rows.length} rows)
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-white text-slate-500">
                      {previewColumns.map((col) => (
                        <th key={col} className="px-3 py-2 font-medium whitespace-nowrap">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.slice(0, 5).map((r, idx) => (
                      <tr key={idx}>
                        {previewColumns.map((col) => (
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
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={rows.length === 0 || importing}
            onClick={handleConfirmImport}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {importing ? 'Importing…' : `Import ${rows.length} Rows`}
          </button>
        </div>
      </div>
    </div>
  );
};
