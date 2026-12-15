import React, { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  bulkImportTripsFromParsedRows,
  bulkUploadTripClosuresFromExcel,
  downloadTripClosureTemplate,
  downloadTripImportTemplate,
  parseTripImportExcel,
  type ParsedTripImportRow,
} from '../../services/trips.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import type { EmployeeRecord } from '../../types/employee';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type { RateCardRecord } from '../../types/rateCard';
import type { RosterConfigRecord, TripRecord } from '../../types/roster';

interface TripExcelImportModalProps {
  currentUser: UserRecord;
  trips: TripRecord[];
  clients: ClientRecord[];
  sites: SiteRecord[];
  shifts: ShiftRecord[];
  zones: ZoneRecord[];
  vehicleTypes: VehicleTypeRecord[];
  vendors: VendorRecord[];
  employees: EmployeeRecord[];
  rateCards: RateCardRecord[];
  configsMap: Map<string, RosterConfigRecord>;
  initialTab?: 'TRIPS' | 'CLOSURES';
  canCreateTrips: boolean;
  onClose: () => void;
  onSaved: (msg: string) => Promise<void> | void;
}

export const TripExcelImportModal: React.FC<TripExcelImportModalProps> = ({
  currentUser,
  trips,
  clients,
  sites,
  shifts,
  zones,
  vehicleTypes,
  vendors,
  employees,
  rateCards,
  configsMap,
  initialTab = 'TRIPS',
  canCreateTrips,
  onClose,
  onSaved,
}) => {
  const [tab, setTab] = useState<'TRIPS' | 'CLOSURES'>(
    canCreateTrips ? initialTab : 'CLOSURES'
  );
  const [parsedRows, setParsedRows] = useState<ParsedTripImportRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const zonesById = useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones]);
  const shiftsById = useMemo(() => new Map(shifts.map((s) => [s.id, s])), [shifts]);

  const handleParseTripsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const rows = await parseTripImportExcel({
        file,
        clients,
        sites,
        shifts,
        vehicleTypes,
        vendors,
        employees,
      });
      setParsedRows(rows);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleConfirmTripImport = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await bulkImportTripsFromParsedRows({
        currentUser,
        rows: parsedRows,
        zonesById,
        configsMap,
      });
      await onSaved(`Imported ${res.createdCount} trip(s) from Excel.`);
      onClose();
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUploadClosures = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const res = await bulkUploadTripClosuresFromExcel({
        currentUser,
        file,
        trips,
        rateCards,
        shiftsById,
        configsMap,
      });
      await onSaved(
        `Closure upload complete: ${res.updated} updated (${res.autoApproved} auto-locked), ${res.skippedLocked} locked skipped, ${res.notFound} unmatched.`
      );
      onClose();
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const validCount = parsedRows.filter((r) => r.errors.length === 0).length;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-3xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-slate-700" />
            <h2 className="text-base font-bold text-slate-900">
              Trip Excel Import &amp; Bulk Closure
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 border-b border-slate-200 flex gap-2">
          {canCreateTrips && (
            <button
              type="button"
              onClick={() => setTab('TRIPS')}
              className={`px-3 py-2 text-xs font-semibold border-b-2 ${
                tab === 'TRIPS'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              Upload New Trips (Excel)
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('CLOSURES')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 ${
              tab === 'CLOSURES'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Upload Trip Closures (Actual Km / Tolls)
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {tab === 'TRIPS' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <div className="text-xs text-slate-700">
                  Download the Trips Excel template, fill Client Code, Site, Shift, Vehicle Type, and
                  Employee IDs, then upload below.
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadTripImportTemplate()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Template
                  </button>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    {busy ? 'Parsing...' : 'Select Excel'}
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={handleParseTripsFile}
                      className="hidden"
                      disabled={busy}
                    />
                  </label>
                </div>
              </div>

              {parsedRows.length > 0 && (
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">
                      Preview: {parsedRows.length} rows · {validCount} ready to import
                    </span>
                  </div>
                  <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 text-xs">
                    {parsedRows.map((row) => (
                      <div
                        key={row.rowIndex}
                        className={`px-3.5 py-2 flex items-start justify-between gap-3 ${
                          row.errors.length > 0 ? 'bg-rose-50/70' : ''
                        }`}
                      >
                        <div>
                          <div className="font-semibold text-slate-900">
                            Row {row.rowIndex}: {row.routeCode} · {row.date} · {row.clientName}
                          </div>
                          <div className="text-slate-600">
                            {row.siteName} · {row.shiftName} · {row.direction} · {row.vehicleTypeName}{' '}
                            · {row.employees.length} employee(s)
                          </div>
                        </div>
                        {row.errors.length > 0 ? (
                          <div className="text-rose-700 font-medium text-right">
                            {row.errors.join('; ')}
                          </div>
                        ) : (
                          <span className="text-emerald-700 font-semibold shrink-0">Valid</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={busy || validCount === 0}
                  onClick={() => void handleConfirmTripImport()}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                >
                  {busy ? 'Importing...' : `Import ${validCount} Valid Trip(s)`}
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
                <p className="text-xs text-slate-700">
                  Download the pre-filled Closure Excel containing your open trips, update{' '}
                  <strong>Actual Km</strong>, <strong>Actual Duration Min</strong>,{' '}
                  <strong>Toll Amount</strong>, <strong>Parking Amount</strong>,{' '}
                  <strong>Waiting Minutes</strong>, and <strong>Penalty Amount</strong>, and upload
                  the sheet to update trips in bulk. Trips whose rates are already locked are safely
                  skipped.
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => downloadTripClosureTemplate(trips)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Open Trips Closure Sheet
                  </button>
                  <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    {busy ? 'Applying Closures...' : 'Upload Closure Excel'}
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={handleUploadClosures}
                      className="hidden"
                      disabled={busy}
                    />
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
