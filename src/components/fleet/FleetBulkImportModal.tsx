import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import { downloadExcelTemplate, exportToExcel, parseExcelFile } from '../../lib/excel';
import { checkOutsideDelhiNcr, getDefaultLocation } from '../../lib/locationDefaults';
import {
  bulkImportDrivers,
  bulkImportVehicles,
  validateDriverExcelRows,
  validateVehicleExcelRows,
  type BulkImportValidationErrorRow,
  type DriverInput,
  type VehicleInput,
} from '../../services/fleet.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import type { DriverRecord, VehicleRecord } from '../../types/fleet';
import type { VehicleTypeRecord, ZoneRecord } from '../../types/masters';

interface FleetBulkImportModalProps {
  isOpen: boolean;
  mode: 'vehicle' | 'driver';
  currentUser: UserRecord;
  vendors: VendorRecord[];
  vehicleTypes: VehicleTypeRecord[];
  clients: ClientRecord[];
  zones: ZoneRecord[];
  existingVehicles: VehicleRecord[];
  existingDrivers: DriverRecord[];
  onClose: () => void;
  onImported: (count: number) => Promise<void>;
}

export const FleetBulkImportModal: React.FC<FleetBulkImportModalProps> = ({
  isOpen,
  mode,
  currentUser,
  vendors,
  vehicleTypes,
  clients,
  zones,
  existingVehicles,
  existingDrivers,
  onClose,
  onImported,
}) => {
  const [fileName, setFileName] = useState('');
  const [rawRows, setRawRows] = useState<Record<string, unknown>[]>([]);
  const [validVehicles, setValidVehicles] = useState<VehicleInput[]>([]);
  const [validDrivers, setValidDrivers] = useState<DriverInput[]>([]);
  const [errorRows, setErrorRows] = useState<BulkImportValidationErrorRow[]>([]);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const firstVendorCode = vendors[0]?.code ?? 'VND-DEMO-1001';
  const firstVtCode = vehicleTypes[0]?.code ?? 'SEDAN';

  const templateConfig = useMemo(() => {
    if (mode === 'vehicle') {
      return {
        title: 'Bulk Upload Vehicles (.xlsx)',
        description:
          'Validate registration uniqueness, vehicle types, vendor ownership, and export a detailed Excel error report for failed rows.',
        filename: 'FleetOps_Vehicles_Template.xlsx',
        headers: [
          'regNo',
          'vehicleType',
          'make',
          'model',
          'year',
          'fuelType',
          'seatingCapacity',
          'colour',
          'vendorCode',
          'gpsDeviceId',
          'status',
          'clientCodes',
          'zoneCodes',
          'notes',
        ],
        sampleRows: [
          {
            regNo: `${getDefaultLocation().rtoPrefix}AB4512`,
            vehicleType: firstVtCode,
            make: 'Maruti Suzuki',
            model: 'Dzire',
            year: 2024,
            fuelType: 'CNG',
            seatingCapacity: 4,
            colour: 'White',
            vendorCode: firstVendorCode,
            gpsDeviceId: '',
            status: 'Active',
            clientCodes: clients[0]?.code ?? '',
            zoneCodes: zones[0]?.code ?? '',
            notes: 'Driver phone GPS enabled',
          },
        ],
      };
    }

    const loc = getDefaultLocation();
    return {
      title: 'Bulk Upload Drivers (.xlsx)',
      description:
        'Validate driving licence uniqueness, expiry dates, last-4 Aadhaar digits, and vendor scope with downloadable error reports.',
      filename: 'FleetOps_Drivers_Template.xlsx',
      headers: [
        'name',
        'phone',
        'alternatePhone',
        'email',
        'dob',
        'bloodGroup',
        'address',
        'licenceNo',
        'licenceType',
        'licenceExpiry',
        'aadhaarLast4',
        'policeVerificationStatus',
        'backgroundCheckStatus',
        'badgeNumber',
        'vendorCode',
        'status',
        'joiningDate',
      ],
      sampleRows: [
        {
          name: 'Ramesh Kumar',
          phone: '9876543210',
          alternatePhone: '9876500001',
          email: 'ramesh.driver@gmail.com',
          dob: '1991-05-14',
          bloodGroup: 'B+',
          address: `${loc.sampleLocalities[0]}, ${loc.label} ${loc.samplePincodes[0]} (SAMPLE ONLY)`,
          licenceNo: `${loc.rtoPrefix}20180012345`,
          licenceType: 'LMV-TR',
          licenceExpiry: '2028-12-31',
          aadhaarLast4: '4821',
          policeVerificationStatus: 'Verified',
          backgroundCheckStatus: 'Verified',
          badgeNumber: 'BDG-1042',
          vendorCode: firstVendorCode,
          status: 'Active',
          joiningDate: '2026-01-15',
        },
      ],
    };
  }, [mode, firstVendorCode, firstVtCode, clients, zones]);

  const outsideNcrCount = useMemo(() => {
    if (mode !== 'driver' || rawRows.length === 0) return { count: 0, sample: '' };
    let count = 0;
    let sample = '';
    for (const row of rawRows) {
      const addr = String(row.address ?? row.Address ?? '').trim();
      const warning = checkOutsideDelhiNcr({ address: addr });
      if (warning) {
        count += 1;
        if (!sample) sample = warning;
      }
    }
    return { count, sample };
  }, [mode, rawRows]);

  if (!isOpen) return null;

  const resetState = () => {
    setFileName('');
    setRawRows([]);
    setValidVehicles([]);
    setValidDrivers([]);
    setErrorRows([]);
    setParseError(null);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError(null);
    setParsing(true);
    try {
      const parsed = await parseExcelFile(file);
      if (parsed.length === 0) {
        setParseError('No data rows found in the uploaded Excel sheet.');
        setRawRows([]);
        setValidVehicles([]);
        setValidDrivers([]);
        setErrorRows([]);
        return;
      }

      setFileName(file.name);
      setRawRows(parsed);

      if (mode === 'vehicle') {
        const res = validateVehicleExcelRows(parsed, {
          existingVehicles,
          vendors,
          vehicleTypes,
          clients,
          zones,
        });
        setValidVehicles(res.validPayloads);
        setValidDrivers([]);
        setErrorRows(res.errorRows);
      } else {
        const res = validateDriverExcelRows(parsed, {
          existingDrivers,
          vendors,
        });
        setValidDrivers(res.validPayloads);
        setValidVehicles([]);
        setErrorRows(res.errorRows);
      }
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to parse file.');
    } finally {
      setParsing(false);
    }
  };

  const handleDownloadErrorReport = () => {
    if (errorRows.length === 0) return;
    const reportRows = errorRows.map((errRow) => ({
      RowNumber: errRow.rowNumber,
      ValidationErrors: errRow.errors.join(' | '),
      ...errRow.raw,
    }));
    exportToExcel(
      reportRows,
      'Validation_Errors',
      mode === 'vehicle'
        ? 'FleetOps_Vehicle_Import_Errors.xlsx'
        : 'FleetOps_Driver_Import_Errors.xlsx'
    );
  };

  const validCount = mode === 'vehicle' ? validVehicles.length : validDrivers.length;

  const handleImportValidRows = async () => {
    if (!currentUser.uid || validCount === 0) return;
    setImporting(true);
    setParseError(null);
    try {
      const count =
        mode === 'vehicle'
          ? await bulkImportVehicles(currentUser.uid, validVehicles, vendors)
          : await bulkImportDrivers(currentUser.uid, validDrivers, vendors);
      await onImported(count);
      resetState();
      onClose();
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="w-full max-w-3xl rounded-xl border border-slate-200 bg-white shadow-xl flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {templateConfig.title}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">{templateConfig.description}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              resetState();
              onClose();
            }}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Template download */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center gap-3">
              <FileSpreadsheet className="h-5 w-5 text-emerald-600 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  Step 1: Download the formatted Excel template
                </p>
                <p className="text-xs text-slate-500">
                  Required: {mode === 'vehicle' ? 'regNo, vehicleType, vendorCode' : 'name, phone, licenceNo, licenceExpiry (YYYY-MM-DD), vendorCode'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                downloadExcelTemplate(
                  templateConfig.headers,
                  templateConfig.sampleRows,
                  mode === 'vehicle' ? 'Vehicles' : 'Drivers',
                  templateConfig.filename
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Download Template
            </button>
          </div>

          {/* File upload */}
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white px-6 py-6 text-center hover:border-teal-400 hover:bg-teal-50/30 transition-colors">
            <Upload className="h-6 w-6 text-slate-400" />
            <span className="mt-2 text-sm font-medium text-slate-700">
              {parsing
                ? 'Validating rows…'
                : fileName
                ? `${fileName} (${rawRows.length} rows parsed)`
                : 'Choose an Excel (.xlsx, .xls) or .csv file'}
            </span>
            <span className="mt-1 text-xs text-slate-400">
              {mode === 'driver'
                ? 'Aadhaar inputs are truncated automatically to the last 4 digits only.'
                : 'Duplicate registration numbers and invalid vendors are flagged automatically.'}
            </span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>

          {parseError && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
              {parseError}
            </div>
          )}

          {/* Validation Result Banner */}
          {rawRows.length > 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 flex items-center gap-3">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-emerald-900 tabular-nums">
                    {validCount} Valid Rows Ready
                  </p>
                  <p className="text-[11px] text-emerald-700">
                    Passed all schema, uniqueness, and vendor scope checks
                  </p>
                </div>
              </div>

              <div
                className={`rounded-lg border p-3 flex items-center justify-between gap-3 ${
                  errorRows.length > 0
                    ? 'border-rose-200 bg-rose-50'
                    : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-3">
                  <AlertTriangle
                    className={`h-5 w-5 shrink-0 ${
                      errorRows.length > 0 ? 'text-rose-600' : 'text-slate-400'
                    }`}
                  />
                  <div>
                    <p
                      className={`text-xs font-semibold tabular-nums ${
                        errorRows.length > 0 ? 'text-rose-900' : 'text-slate-700'
                      }`}
                    >
                      {errorRows.length} Failed Rows
                    </p>
                    <p
                      className={`text-[11px] ${
                        errorRows.length > 0 ? 'text-rose-700' : 'text-slate-500'
                      }`}
                    >
                      {errorRows.length > 0
                        ? 'Download report to inspect & fix failed rows'
                        : 'Zero validation errors'}
                    </p>
                  </div>
                </div>
                {errorRows.length > 0 && (
                  <button
                    type="button"
                    onClick={handleDownloadErrorReport}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Error Report
                  </button>
                )}
              </div>
            </div>
          )}

          {outsideNcrCount.count > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                <strong>Outside Delhi NCR notice (warning only):</strong>{' '}
                {outsideNcrCount.count} row(s) mention a location or pincode outside Delhi NCR (e.g.{' '}
                {outsideNcrCount.sample}). Import is not blocked.
              </span>
            </div>
          )}

          {/* Error Details Preview */}
          {errorRows.length > 0 && (
            <div className="rounded-lg border border-rose-200 overflow-hidden">
              <div className="bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 border-b border-rose-200">
                Validation Error Preview ({Math.min(errorRows.length, 8)} of {errorRows.length} failed rows)
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-white text-slate-500">
                      <th className="px-3 py-2 font-medium w-16">Row</th>
                      <th className="px-3 py-2 font-medium">Identifier</th>
                      <th className="px-3 py-2 font-medium">Errors</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {errorRows.slice(0, 8).map((er) => (
                      <tr key={er.rowNumber}>
                        <td className="px-3 py-2 font-mono text-slate-700 tabular-nums">
                          #{er.rowNumber}
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {String(
                            er.raw.regNo ??
                              er.raw.name ??
                              er.raw.licenceNo ??
                              '(blank)'
                          )}
                        </td>
                        <td className="px-3 py-2 text-rose-700">{er.errors.join('; ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 px-6 py-4">
          <span className="text-xs text-slate-500">
            {errorRows.length > 0 && validCount > 0
              ? 'You can import valid rows now and fix the rest via Error Report.'
              : ''}
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                resetState();
                onClose();
              }}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={validCount === 0 || importing}
              onClick={handleImportValidRows}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {importing ? 'Importing…' : `Import ${validCount} Valid Rows`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
