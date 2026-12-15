import React, { useMemo, useState } from 'react';
import { Calendar, CheckCircle2, FileUp, ShieldCheck, Star, Truck, X } from 'lucide-react';
import { uploadDriverRenewalDocument } from '../../services/driverApp.service';
import {
  DRIVER_MANDATORY_DOC_TYPES,
  type DriverDutyLogRecord,
  type DriverRecord,
  type VehicleRecord,
} from '../../types/fleet';
import type { TripRecord } from '../../types/roster';
import type { VendorDocumentRecord } from '../../types/vendor';

interface DriverProfileTabProps {
  driver: DriverRecord;
  vehicles: VehicleRecord[];
  documents: VendorDocumentRecord[];
  trips: TripRecord[];
  dutyLogs: DriverDutyLogRecord[];
  actorUid: string;
  isSimulationMode: boolean;
  onRenewalUploaded: (doc: VendorDocumentRecord) => void;
}

export const DriverProfileTab: React.FC<DriverProfileTabProps> = ({
  driver,
  vehicles,
  documents,
  trips,
  dutyLogs,
  actorUid,
  isSimulationMode,
  onRenewalUploaded,
}) => {
  const [uploadOpen, setUploadOpen] = useState(false);
  const [docType, setDocType] = useState<string>(DRIVER_MANDATORY_DOC_TYPES[0]);
  const [docNumber, setDocNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const monthPrefix = new Date().toISOString().slice(0, 7);
  const defaultVehicle = useMemo(
    () => vehicles.find((v) => v.id === driver.defaultVehicleId) ?? null,
    [driver.defaultVehicleId, vehicles]
  );

  const monthlyStats = useMemo(() => {
    const completedTripsMonth = trips.filter(
      (t) => t.date.startsWith(monthPrefix) && t.status === 'Completed'
    ).length;
    const dutyDaysSet = new Set(
      dutyLogs.filter((l) => l.dutyDate.startsWith(monthPrefix)).map((l) => l.dutyDate)
    );
    return {
      tripsThisMonth: completedTripsMonth,
      dutyDaysThisMonth: dutyDaysSet.size,
      rating: driver.performance?.rating ?? 4.8,
    };
  }, [driver.performance?.rating, dutyLogs, monthPrefix, trips]);

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docFile) return;
    setUploading(true);
    setMessage(null);
    try {
      const saved = await uploadDriverRenewalDocument({
        actorUid,
        driver,
        docType,
        docNumber,
        expiryDate,
        file: docFile,
        existingDocs: documents,
      });
      onRenewalUploaded(saved);
      setMessage(`${docType} uploaded and queued for Compliance verification.`);
      setDocFile(null);
      setDocNumber('');
      setExpiryDate('');
      setUploadOpen(false);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Driver Identity Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
        <div className="flex items-center gap-3.5">
          {driver.photoUrl ? (
            <img
              src={driver.photoUrl}
              alt={driver.name}
              className="w-14 h-14 rounded-2xl object-cover border border-slate-200 shrink-0"
            />
          ) : (
            <div className="w-14 h-14 rounded-2xl bg-slate-900 text-white flex items-center justify-center text-lg font-bold shrink-0">
              {driver.name.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 truncate">{driver.name}</h2>
            <p className="text-xs font-mono text-slate-600">{driver.phone}</p>
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 mt-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                {driver.status} · {driver.complianceStatus}
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 text-center">
          <div className="bg-slate-50 rounded-xl p-2.5">
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {monthlyStats.tripsThisMonth}
            </div>
            <div className="text-[11px] text-slate-500">Trips (Month)</div>
          </div>
          <div className="bg-slate-50 rounded-xl p-2.5">
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {monthlyStats.dutyDaysThisMonth}
            </div>
            <div className="text-[11px] text-slate-500">Duty Days</div>
          </div>
          <div className="bg-slate-50 rounded-xl p-2.5">
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 inline-flex items-center justify-center gap-1">
              <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
              {monthlyStats.rating.toFixed(1)}
            </div>
            <div className="text-[11px] text-slate-500">Rating</div>
          </div>
        </div>
      </div>

      {/* Licence & Assigned Cab */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5 text-xs">
        <div className="flex items-center justify-between">
          <span className="text-slate-500">Driving Licence</span>
          <span className="font-mono font-bold text-slate-900">
            {driver.licenceNo} (Exp {driver.licenceExpiry})
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-500">Default Assigned Cab</span>
          <span className="font-mono font-bold text-slate-900 inline-flex items-center gap-1">
            <Truck className="w-3.5 h-3.5 text-slate-400" />
            {defaultVehicle?.regNo || 'Any vendor vehicle'}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-500">Police Verification</span>
          <span className="font-semibold text-slate-800">{driver.policeVerificationStatus}</span>
        </div>
      </div>

      {/* Compliance Documents & Renewal */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Compliance Documents</h3>
            <p className="text-[11px] text-slate-500">
              Upload renewals ahead of expiry to stay trip-eligible.
            </p>
          </div>
          {!isSimulationMode && (
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="min-h-[40px] px-3 rounded-xl bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <FileUp className="w-3.5 h-3.5" />
              Upload
            </button>
          )}
        </div>

        {message && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs font-medium text-emerald-800">
            {message}
          </div>
        )}

        <div className="divide-y divide-slate-100">
          {documents.length === 0 ? (
            <p className="text-xs text-slate-500 py-3">
              No uploaded driver compliance documents found.
            </p>
          ) : (
            documents.map((docItem) => (
              <div key={docItem.id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-slate-900">{docItem.docType}</div>
                  <div className="text-[11px] text-slate-500 font-mono flex items-center gap-1.5 mt-0.5">
                    <Calendar className="w-3 h-3" />
                    {docItem.expiryDate ? `Exp ${docItem.expiryDate}` : 'No expiry'}
                    {docItem.docNumber ? ` · ${docItem.docNumber}` : ''}
                  </div>
                </div>
                <span
                  className={`text-xs font-bold inline-flex items-center gap-1 ${
                    docItem.status === 'Approved' || docItem.status === 'Verified'
                      ? 'text-emerald-700'
                      : docItem.status === 'Rejected' || docItem.status === 'Expired'
                      ? 'text-rose-700'
                      : 'text-amber-700'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {docItem.status}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      {uploadOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleUploadSubmit(e)}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Upload Renewal Document</h3>
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Document Type
                </label>
                <select
                  value={docType}
                  onChange={(e) => setDocType(e.target.value)}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-sm"
                >
                  {[...DRIVER_MANDATORY_DOC_TYPES, 'Medical Fitness', 'Aadhaar Card'].map((dt) => (
                    <option key={dt} value={dt}>
                      {dt}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Document No.
                  </label>
                  <input
                    type="text"
                    value={docNumber}
                    onChange={(e) => setDocNumber(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Expiry Date
                  </label>
                  <input
                    type="date"
                    required
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>
              <input
                type="file"
                accept="image/*,application/pdf"
                required
                onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
                className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-100 file:font-semibold"
              />
            </div>

            <button
              type="submit"
              disabled={uploading || !docFile}
              className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-bold disabled:opacity-50"
            >
              {uploading ? 'Uploading...' : 'Submit Document'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
