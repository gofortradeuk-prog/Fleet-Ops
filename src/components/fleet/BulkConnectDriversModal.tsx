import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Link2,
  Loader2,
  RefreshCw,
  Upload,
  UserCog,
  X,
} from 'lucide-react';
import {
  autoMapBulkHeaders,
  BULK_CONNECT_HEADER_FIELDS,
  BULK_CONNECT_HEADERS,
  BULK_UPDATE_DRIVER_HEADER_FIELDS,
  BULK_UPDATE_DRIVER_HEADERS,
  planBulkConnectDrivers,
  planBulkUpdateDriverDetails,
  type BulkConnectConflictStrategy,
} from '../../lib/bulkConnectDrivers';
import {
  detectHeaderRow,
  extractRowsFromMatrix,
  readExcelWorkbook,
  type LoadedWorkbook,
  type ParsedExcelRow,
} from '../../lib/excel';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  downloadBulkConnectErrorReport,
  downloadBulkConnectTemplate,
  downloadBulkUpdateErrorReport,
  downloadBulkUpdateTemplate,
  downloadDriversNeedingLicenceExcel,
  executeBulkConnectDrivers,
  executeBulkUpdateDriverDetails,
  type BulkConnectExecutionResult,
  type BulkProgressInfo,
  type BulkUpdateExecutionResult,
} from '../../services/bulkConnectDrivers.service';
import type { UserRecord, VendorRecord } from '../../types/auth';
import type {
  DriverRecord,
  DriverVehicleMappingRecord,
  VehicleRecord,
} from '../../types/fleet';
import type { VendorDocumentRecord } from '../../types/vendor';

interface BulkConnectDriversModalProps {
  isOpen: boolean;
  currentUser: UserRecord;
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  vendors: VendorRecord[];
  mappings: DriverVehicleMappingRecord[];
  documents: VendorDocumentRecord[];
  onClose: () => void;
  onCompleted: () => Promise<void>;
}

type ModalTab = 'connect' | 'update';

export const BulkConnectDriversModal: React.FC<BulkConnectDriversModalProps> = ({
  isOpen,
  currentUser,
  vehicles,
  drivers,
  vendors,
  mappings,
  documents,
  onClose,
  onCompleted,
}) => {
  const [tab, setTab] = useState<ModalTab>('connect');

  // Shared upload state per tab reset when switching
  const [workbook, setWorkbook] = useState<LoadedWorkbook | null>(null);
  const [sheetName, setSheetName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<ParsedExcelRow[]>([]);
  const [headerRowNumber, setHeaderRowNumber] = useState(1);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  // Column maps
  const [connectMap, setConnectMap] = useState<
    Partial<Record<keyof typeof BULK_CONNECT_HEADERS, string>>
  >({});
  const [updateMap, setUpdateMap] = useState<
    Partial<Record<keyof typeof BULK_UPDATE_DRIVER_HEADERS, string>>
  >({});

  // Connect strategy
  const [conflictStrategy, setConflictStrategy] =
    useState<BulkConnectConflictStrategy>('SKIP');

  // Execution state
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<BulkProgressInfo | null>(null);
  const [connectResult, setConnectResult] =
    useState<BulkConnectExecutionResult | null>(null);
  const [updateResult, setUpdateResult] =
    useState<BulkUpdateExecutionResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const resetFileState = () => {
    setWorkbook(null);
    setSheetName('');
    setHeaders([]);
    setRows([]);
    setHeaderRowNumber(1);
    setParseError(null);
    setConnectMap({});
    setUpdateMap({});
    setProgress(null);
    setConnectResult(null);
    setUpdateResult(null);
    setNotice(null);
  };

  const handleSwitchTab = (next: ModalTab) => {
    if (saving) return;
    setTab(next);
    resetFileState();
  };

  const handleClose = () => {
    if (saving) return;
    resetFileState();
    onClose();
  };

  const loadSheet = (wb: LoadedWorkbook, selectedSheet: string, activeTab: ModalTab) => {
    const matrix = wb.getSheetMatrix(selectedSheet);
    const fields =
      activeTab === 'connect' ? BULK_CONNECT_HEADER_FIELDS : BULK_UPDATE_DRIVER_HEADER_FIELDS;
    const headerIdx = detectHeaderRow(matrix, fields);
    const extracted = extractRowsFromMatrix(matrix, headerIdx);
    setSheetName(selectedSheet);
    setHeaderRowNumber(headerIdx + 1);
    setHeaders(extracted.headers);
    setRows(extracted.rows);
    setConnectResult(null);
    setUpdateResult(null);
    setProgress(null);
    setNotice(null);

    if (activeTab === 'connect') {
      setConnectMap(autoMapBulkHeaders(extracted.headers, BULK_CONNECT_HEADERS));
    } else {
      setUpdateMap(autoMapBulkHeaders(extracted.headers, BULK_UPDATE_DRIVER_HEADERS));
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setParsing(true);
    setParseError(null);
    try {
      const wb = await readExcelWorkbook(file);
      if (wb.sheetNames.length === 0) {
        throw new Error('The uploaded file does not contain any sheets.');
      }
      setWorkbook(wb);
      loadSheet(wb, wb.sheetNames[0], tab);
    } catch (err) {
      setParseError(extractFriendlyErrorMessage(err));
      setWorkbook(null);
      setRows([]);
      setHeaders([]);
    } finally {
      setParsing(false);
    }
  };

  const connectPlan = useMemo(() => {
    if (tab !== 'connect' || rows.length === 0) return null;
    if (!connectMap.regNo || !connectMap.driverPhone) return null;
    return planBulkConnectDrivers({
      rows,
      columnMap: connectMap,
      conflictStrategy,
      currentUser,
      vehicles,
      drivers,
      vendors,
      mappings,
    });
  }, [tab, rows, connectMap, conflictStrategy, currentUser, vehicles, drivers, vendors, mappings]);

  const updatePlan = useMemo(() => {
    if (tab !== 'update' || rows.length === 0) return null;
    if (!updateMap.driverPhone) return null;
    return planBulkUpdateDriverDetails({
      rows,
      columnMap: updateMap,
      currentUser,
      drivers,
    });
  }, [tab, rows, updateMap, currentUser, drivers]);

  const driversNeedingLicenceCount = useMemo(
    () =>
      drivers.filter(
        (d) =>
          !d.isDeleted &&
          (d.status === 'Pending Compliance' ||
            !d.licenceNo?.trim() ||
            !d.licenceExpiry?.trim())
      ).length,
    [drivers]
  );

  const handleRunConnect = async () => {
    if (!connectPlan || saving || !currentUser.uid) return;
    const actionable = connectPlan.driversToCreate + connectPlan.driversToReuse;
    if (actionable === 0) {
      setNotice('Nothing to save — all rows are either already linked, skipped, or have errors.');
      return;
    }
    setSaving(true);
    setProgress({ processed: 0, total: actionable, batchNumber: 0, committedOps: 0 });
    setNotice(null);
    try {
      const res = await executeBulkConnectDrivers({
        actorUid: currentUser.uid,
        plan: connectPlan,
        vehicles,
        drivers,
        existingMappings: mappings,
        onProgress: setProgress,
      });
      setConnectResult(res);
      await onCompleted();
    } catch (err) {
      setParseError(extractFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRunUpdate = async () => {
    if (!updatePlan || saving || !currentUser.uid) return;
    if (updatePlan.toUpdateCount === 0) {
      setNotice('No driver records have changes to save.');
      return;
    }
    setSaving(true);
    setProgress({
      processed: 0,
      total: updatePlan.toUpdateCount,
      batchNumber: 0,
      committedOps: 0,
    });
    setNotice(null);
    try {
      const res = await executeBulkUpdateDriverDetails({
        actorUid: currentUser.uid,
        plan: updatePlan,
        drivers,
        documents,
        onProgress: setProgress,
      });
      setUpdateResult(res);
      await onCompleted();
    } catch (err) {
      setParseError(extractFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadPendingLicence = async () => {
    const count = await downloadDriversNeedingLicenceExcel(drivers, vehicles);
    if (count === 0) {
      setNotice('All active drivers currently have licence numbers and expiry dates.');
    }
  };

  if (!isOpen) return null;

  const progressPct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.processed / progress.total) * 100))
      : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
              <Link2 className="h-5 w-5 text-slate-700" />
              Bulk Connect Drivers to Cabs
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Link cabs and drivers by mobile number, create missing drivers as Pending Compliance,
              or update licence & KYC details later.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={saving}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-6">
          <div className="flex gap-6">
            <button
              type="button"
              onClick={() => handleSwitchTab('connect')}
              className={`border-b-2 py-3 text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                tab === 'connect'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              Bulk Connect Drivers
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTab('update')}
              className={`border-b-2 py-3 text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                tab === 'update'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              <UserCog className="h-3.5 w-3.5" />
              Bulk Update Driver Details
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleDownloadPendingLicence()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
          >
            <Download className="h-3.5 w-3.5" />
            Download drivers needing licence ({driversNeedingLicenceCount})
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {parseError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{parseError}</span>
            </div>
          )}

          {notice && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {/* Upload bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white border border-slate-200 text-slate-700">
                <FileSpreadsheet className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {workbook
                    ? `${workbook.fileName} (${rows.length} rows, header row ${headerRowNumber})`
                    : tab === 'connect'
                    ? 'Upload Registration, Driver Name & Mobile (.xlsx / .csv)'
                    : 'Upload Driver Phone & Licence/KYC Details (.xlsx / .csv)'}
                </p>
                <p className="text-xs text-slate-500">
                  {tab === 'connect'
                    ? 'Flexible headings accepted: Registration Number, Driver Name, Driver Mobile Number, vendorCode, licenceNo, licenceExpiry.'
                    : 'Matches by driverPhone. Updates only provided fields: licenceNo, licenceExpiry, alternatePhone, email, dob, aadhaarLast4.'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void (tab === 'connect'
                    ? downloadBulkConnectTemplate()
                    : downloadBulkUpdateTemplate())
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Template
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800">
                {parsing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                {workbook ? 'Change File' : 'Choose File'}
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={(e) => void handleFileChange(e)}
                  disabled={parsing || saving}
                />
              </label>
            </div>
          </div>

          {/* Sheet selector & Column mapping */}
          {workbook && headers.length > 0 && !connectResult && !updateResult && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Column Mapping
                </h3>
                {workbook.sheetNames.length > 1 && (
                  <label className="flex items-center gap-2 text-xs text-slate-600">
                    Sheet:
                    <select
                      value={sheetName}
                      onChange={(e) => loadSheet(workbook, e.target.value, tab)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                    >
                      {workbook.sheetNames.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                {(tab === 'connect'
                  ? BULK_CONNECT_HEADER_FIELDS
                  : BULK_UPDATE_DRIVER_HEADER_FIELDS
                ).map((field) => {
                  const val =
                    tab === 'connect'
                      ? connectMap[field.key as keyof typeof BULK_CONNECT_HEADERS] ?? ''
                      : updateMap[field.key as keyof typeof BULK_UPDATE_DRIVER_HEADERS] ?? '';
                  return (
                    <label key={field.key} className="space-y-1 text-xs">
                      <span className="font-medium text-slate-700">
                        {field.label}
                        {field.required && <span className="text-red-500"> *</span>}
                      </span>
                      <select
                        value={val}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          if (tab === 'connect') {
                            setConnectMap((prev) => ({
                              ...prev,
                              [field.key]: nextVal || undefined,
                            }));
                          } else {
                            setUpdateMap((prev) => ({
                              ...prev,
                              [field.key]: nextVal || undefined,
                            }));
                          }
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                      >
                        <option value="">— Not mapped —</option>
                        {headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* CONNECT TAB PREVIEW */}
          {tab === 'connect' && connectPlan && !connectResult && (
            <div className="space-y-4">
              {/* Conflict strategy radio */}
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <div>
                  <p className="text-xs font-semibold text-slate-800">
                    When a cab already has a driver or a driver is already linked to another cab:
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Nothing is saved until you click Confirm & Save. Previous links are cleanly closed in mapping history.
                  </p>
                </div>
                <div className="flex items-center gap-4 text-xs">
                  <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-800">
                    <input
                      type="radio"
                      name="conflictStrategy"
                      checked={conflictStrategy === 'SKIP'}
                      onChange={() => setConflictStrategy('SKIP')}
                      disabled={saving}
                    />
                    Skip conflicting rows
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-800">
                    <input
                      type="radio"
                      name="conflictStrategy"
                      checked={conflictStrategy === 'REPLACE'}
                      onChange={() => setConflictStrategy('REPLACE')}
                      disabled={saving}
                    />
                    Replace existing links
                  </label>
                </div>
              </div>

              {/* Metric summary */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                <SummaryTile label="Drivers to create" value={connectPlan.driversToCreate} tone="blue" />
                <SummaryTile label="Drivers to reuse" value={connectPlan.driversToReuse} tone="slate" />
                <SummaryTile label="Links to save" value={connectPlan.linksToCreate} tone="emerald" />
                <SummaryTile label="Already linked" value={connectPlan.unchangedCount} tone="slate" />
                <SummaryTile
                  label="Pending Compliance"
                  value={connectPlan.pendingComplianceCount}
                  sub={`${connectPlan.missingLicenceCount} licence missing`}
                  tone="amber"
                />
                <SummaryTile
                  label="Errors / Skipped"
                  value={connectPlan.errorRows.length + connectPlan.skippedCount}
                  sub={`${connectPlan.errorRows.length} err · ${connectPlan.skippedCount} skip`}
                  tone={connectPlan.errorRows.length > 0 ? 'red' : 'slate'}
                />
              </div>

              {/* Duplicates inside file */}
              {(connectPlan.duplicateRegNos.length > 0 ||
                connectPlan.duplicatePhones.length > 0) && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 space-y-1">
                  <p className="font-semibold">Duplicates found inside the uploaded file:</p>
                  {connectPlan.duplicateRegNos.length > 0 && (
                    <p>Registration numbers: {connectPlan.duplicateRegNos.slice(0, 12).join(', ')}</p>
                  )}
                  {connectPlan.duplicatePhones.length > 0 && (
                    <p>Mobile numbers: {connectPlan.duplicatePhones.slice(0, 12).join(', ')}</p>
                  )}
                </div>
              )}

              {/* Conflicts list */}
              {connectPlan.conflictRows.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-white overflow-hidden">
                  <div className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900">
                    Link conflicts ({connectPlan.conflictRows.length}) —{' '}
                    {conflictStrategy === 'REPLACE'
                      ? 'will REPLACE existing links'
                      : 'will be SKIPPED'}
                  </div>
                  <div className="max-h-52 overflow-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 sticky top-0">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Row</th>
                          <th className="px-3 py-2 font-semibold">Cab</th>
                          <th className="px-3 py-2 font-semibold">Driver</th>
                          <th className="px-3 py-2 font-semibold">Replacing Driver on Cab</th>
                          <th className="px-3 py-2 font-semibold">Moving Driver from Cab</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {connectPlan.conflictRows.slice(0, 100).map((r) => (
                          <tr key={r.rowNumber}>
                            <td className="px-3 py-2 text-slate-500">{r.rowNumber}</td>
                            <td className="px-3 py-2 font-mono font-medium text-slate-900">{r.vehicleRegNo || r.regNo}</td>
                            <td className="px-3 py-2 text-slate-800">{r.driverName} ({r.driverPhone})</td>
                            <td className="px-3 py-2 text-slate-700">
                              {r.replaceVehicleDriver ? (
                                <span className="inline-flex items-center gap-1">
                                  <span className="text-red-700">{r.replaceVehicleDriver.oldDriverName}</span>
                                  <ArrowRight className="h-3 w-3 text-slate-400" />
                                  <span className="text-emerald-700">{r.replaceVehicleDriver.newDriverName}</span>
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="px-3 py-2 text-slate-700">
                              {r.moveDriverFromVehicle ? (
                                <span className="inline-flex items-center gap-1 font-mono">
                                  <span className="text-red-700">{r.moveDriverFromVehicle.oldRegNo}</span>
                                  <ArrowRight className="h-3 w-3 text-slate-400" />
                                  <span className="text-emerald-700">{r.moveDriverFromVehicle.newRegNo}</span>
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Error rows preview */}
              {connectPlan.errorRows.length > 0 && (
                <div className="rounded-xl border border-red-200 bg-white overflow-hidden">
                  <div className="flex items-center justify-between border-b border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-900">
                    <span>Error rows ({connectPlan.errorRows.length}) — will not be imported</span>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadBulkConnectErrorReport(
                          connectPlan.errorRows.map((r) => ({
                            rowNumber: r.rowNumber,
                            regNo: r.regNo || r.rawRegNo,
                            driverName: r.driverName,
                            driverPhone: r.driverPhone,
                            licenceNo: r.licenceNo,
                            licenceExpiry: r.licenceExpiry,
                            reason: r.error || 'Validation error',
                          }))
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                    >
                      <Download className="h-3 w-3" />
                      Download errors
                    </button>
                  </div>
                  <div className="max-h-48 overflow-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 sticky top-0">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Row</th>
                          <th className="px-3 py-2 font-semibold">Reg No</th>
                          <th className="px-3 py-2 font-semibold">Driver</th>
                          <th className="px-3 py-2 font-semibold">Mobile</th>
                          <th className="px-3 py-2 font-semibold">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {connectPlan.errorRows.slice(0, 100).map((r) => (
                          <tr key={r.rowNumber}>
                            <td className="px-3 py-2 text-slate-500">{r.rowNumber}</td>
                            <td className="px-3 py-2 font-mono">{r.regNo || r.rawRegNo}</td>
                            <td className="px-3 py-2">{r.driverName || '—'}</td>
                            <td className="px-3 py-2 font-mono">{r.driverPhone || '—'}</td>
                            <td className="px-3 py-2 text-red-700">{r.error}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* UPDATE TAB PREVIEW */}
          {tab === 'update' && updatePlan && !updateResult && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <SummaryTile label="Drivers to update" value={updatePlan.toUpdateCount} tone="emerald" />
                <SummaryTile label="Unchanged" value={updatePlan.unchangedCount} tone="slate" />
                <SummaryTile
                  label="Unmatched phones"
                  value={updatePlan.unmatchedCount}
                  tone={updatePlan.unmatchedCount > 0 ? 'amber' : 'slate'}
                />
                <SummaryTile
                  label="Errors"
                  value={updatePlan.errorCount}
                  tone={updatePlan.errorCount > 0 ? 'red' : 'slate'}
                />
              </div>

              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700">
                  Preview ({updatePlan.rows.length} rows)
                </div>
                <div className="max-h-60 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 sticky top-0">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Row</th>
                        <th className="px-3 py-2 font-semibold">Mobile</th>
                        <th className="px-3 py-2 font-semibold">Driver</th>
                        <th className="px-3 py-2 font-semibold">Status</th>
                        <th className="px-3 py-2 font-semibold">Changes / Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {updatePlan.rows.slice(0, 120).map((r) => (
                        <tr key={r.rowNumber}>
                          <td className="px-3 py-2 text-slate-500">{r.rowNumber}</td>
                          <td className="px-3 py-2 font-mono">{r.driverPhone || '—'}</td>
                          <td className="px-3 py-2">{r.driverName || '—'}</td>
                          <td className="px-3 py-2 font-semibold">
                            <span
                              className={
                                r.status === 'UPDATE'
                                  ? 'text-emerald-700'
                                  : r.status === 'ERROR'
                                  ? 'text-red-700'
                                  : r.status === 'UNMATCHED'
                                  ? 'text-amber-700'
                                  : 'text-slate-500'
                              }
                            >
                              {r.status}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-slate-700">
                            {r.status === 'UPDATE'
                              ? Object.keys(r.patch).join(', ')
                              : r.reason || 'No changes'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Progress bar */}
          {saving && progress && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-slate-900" />
                  Saving in chunks (max 400 ops per batch)...
                </span>
                <span>
                  {progress.processed} / {progress.total} ({progressPct}%)
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full rounded-full bg-slate-900 transition-all duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {/* CONNECT RESULT */}
          {tab === 'connect' && connectResult && (
            <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50/60 p-5">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-700 shrink-0" />
                <div>
                  <h3 className="text-sm font-bold text-emerald-950">
                    Bulk Driver-to-Cab Connect Complete
                  </h3>
                  <p className="mt-0.5 text-xs text-emerald-800">
                    Created drivers remain Pending Compliance (not allocatable) until licence and
                    mandatory verification documents are completed.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <SummaryTile label="Created" value={connectResult.created} tone="blue" />
                <SummaryTile label="Linked" value={connectResult.linked} tone="emerald" />
                <SummaryTile label="Unchanged" value={connectResult.unchanged} tone="slate" />
                <SummaryTile label="Skipped" value={connectResult.skipped} tone="amber" />
                <SummaryTile
                  label="Errors"
                  value={connectResult.errors}
                  tone={connectResult.errors > 0 ? 'red' : 'slate'}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {connectResult.failedRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void downloadBulkConnectErrorReport(connectResult.failedRows)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download error report ({connectResult.failedRows.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDownloadPendingLicence()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3.5 py-2 text-xs font-medium text-amber-800 hover:bg-amber-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download drivers needing licence details
                </button>
                <button
                  type="button"
                  onClick={resetFileState}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Upload another file
                </button>
              </div>
            </div>
          )}

          {/* UPDATE RESULT */}
          {tab === 'update' && updateResult && (
            <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50/60 p-5">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-700 shrink-0" />
                <div>
                  <h3 className="text-sm font-bold text-emerald-950">
                    Bulk Driver Details Update Complete
                  </h3>
                  <p className="mt-0.5 text-xs text-emerald-800">
                    Compliance status was recalculated for every updated driver using verified documents.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <SummaryTile label="Updated" value={updateResult.updated} tone="emerald" />
                <SummaryTile label="Newly Compliant" value={updateResult.newlyCompliant} tone="blue" />
                <SummaryTile label="Unchanged" value={updateResult.unchanged} tone="slate" />
                <SummaryTile label="Unmatched" value={updateResult.unmatched} tone="amber" />
                <SummaryTile
                  label="Errors"
                  value={updateResult.errors}
                  tone={updateResult.errors > 0 ? 'red' : 'slate'}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {updateResult.failedRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void downloadBulkUpdateErrorReport(updateResult.failedRows)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download error / unmatched report ({updateResult.failedRows.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={resetFileState}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Upload another file
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-3.5">
          <p className="text-[11px] text-slate-500">
            Super Admin, Admin & Vendor Admin (own fleet only). Every import writes an audit log.
          </p>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleClose}
              disabled={saving}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {connectResult || updateResult ? 'Close' : 'Cancel'}
            </button>
            {tab === 'connect' && connectPlan && !connectResult && (
              <button
                type="button"
                onClick={() => void handleRunConnect()}
                disabled={saving || connectPlan.linksToCreate === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm & Save ({connectPlan.linksToCreate} link{connectPlan.linksToCreate === 1 ? '' : 's'})
              </button>
            )}
            {tab === 'update' && updatePlan && !updateResult && (
              <button
                type="button"
                onClick={() => void handleRunUpdate()}
                disabled={saving || updatePlan.toUpdateCount === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm & Update ({updatePlan.toUpdateCount})
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

interface SummaryTileProps {
  label: string;
  value: number;
  sub?: string;
  tone: 'slate' | 'blue' | 'emerald' | 'amber' | 'red';
}

const TONE_CLASSES: Record<SummaryTileProps['tone'], string> = {
  slate: 'border-slate-200 bg-slate-50 text-slate-900',
  blue: 'border-blue-200 bg-blue-50 text-blue-900',
  emerald: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  amber: 'border-amber-200 bg-amber-50 text-amber-900',
  red: 'border-red-200 bg-red-50 text-red-900',
};

const SummaryTile: React.FC<SummaryTileProps> = ({ label, value, sub, tone }) => (
  <div className={`rounded-xl border px-3 py-2.5 ${TONE_CLASSES[tone]}`}>
    <p className="text-[11px] font-medium opacity-75">{label}</p>
    <p className="mt-0.5 text-lg font-bold leading-tight">{value}</p>
    {sub && <p className="text-[10px] opacity-70">{sub}</p>}
  </div>
);
