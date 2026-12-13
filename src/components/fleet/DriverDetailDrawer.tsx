import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CalendarOff,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FileCheck2,
  History,
  Phone,
  ShieldAlert,
  Star,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { Can } from '../auth/Can';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  createFleetDocumentAndSyncCompliance,
  evaluateDriverCompliance,
  getTodayIso,
  isAssetAvailableOnDate,
  reviewFleetDocumentAndSync,
  uploadFleetDocumentFile,
} from '../../services/fleet.service';
import type { UserRecord, VendorRecord } from '../../types/auth';
import {
  DRIVER_ALL_DOC_TYPES,
  DRIVER_MANDATORY_DOC_TYPES,
  type DriverPerformance,
  type DriverRecord,
  type DriverVehicleMappingRecord,
  type FleetAvailabilityRecord,
  type VehicleRecord,
} from '../../types/fleet';
import type { VendorDocumentRecord } from '../../types/vendor';

interface DriverDetailDrawerProps {
  driver: DriverRecord | null;
  currentUser: UserRecord;
  vendors: VendorRecord[];
  vehicles: VehicleRecord[];
  documents: VendorDocumentRecord[];
  mappings: DriverVehicleMappingRecord[];
  availability: FleetAvailabilityRecord[];
  performance?: DriverPerformance;
  onClose: () => void;
  onEdit: (driver: DriverRecord) => void;
  onBlockDates: (driver: DriverRecord) => void;
  onRefresh: () => Promise<void>;
}

export const DriverDetailDrawer: React.FC<DriverDetailDrawerProps> = ({
  driver,
  currentUser,
  vendors,
  vehicles,
  documents,
  mappings,
  availability,
  performance,
  onClose,
  onEdit,
  onBlockDates,
  onRefresh,
}) => {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<'overview' | 'documents' | 'history'>('overview');

  const [docType, setDocType] = useState<string>(DRIVER_MANDATORY_DOC_TYPES[0]);
  const [docNumber, setDocNumber] = useState('');
  const [issueDate, setIssueDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [manualUrl, setManualUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const todayIso = getTodayIso();

  const driverDocs = useMemo(
    () =>
      driver
        ? documents
            .filter(
              (d) => d.entityType === 'driver' && d.entityId === driver.id && !d.isDeleted
            )
            .sort((a, b) => (b.version || 0) - (a.version || 0))
        : [],
    [documents, driver]
  );

  const compliance = useMemo(
    () => (driver ? evaluateDriverCompliance(driver, documents, todayIso) : null),
    [driver, documents, todayIso]
  );

  const driverMappings = useMemo(
    () =>
      driver
        ? mappings
            .filter((m) => m.driverId === driver.id && !m.isDeleted)
            .sort((a, b) => (b.assignedFrom || '').localeCompare(a.assignedFrom || ''))
        : [],
    [mappings, driver]
  );

  const driverBlocks = useMemo(
    () =>
      driver
        ? availability
            .filter(
              (a) =>
                a.assetType === 'driver' &&
                a.assetId === driver.id &&
                !a.isDeleted &&
                a.status === 'Active'
            )
            .sort((a, b) => a.startDate.localeCompare(b.startDate))
        : [],
    [availability, driver]
  );

  if (!driver || !compliance) return null;

  const ownerVendor = vendors.find((v) => v.id === driver.ownerVendorId);
  const defaultVehicle = driver.defaultVehicleId
    ? vehicles.find((v) => v.id === driver.defaultVehicleId) ?? null
    : null;
  const dutyVehicle = driver.currentDutyVehicleId
    ? vehicles.find((v) => v.id === driver.currentDutyVehicleId) ?? null
    : null;
  const unavailableToday = isAssetAvailableOnDate(availability, 'driver', driver.id, todayIso);

  const perf: DriverPerformance = performance ??
    driver.performance ?? {
      tripsDone: 0,
      onTimePct: null,
      complaints: 0,
      sosIncidents: 0,
      rating: 4.5,
    };

  const handleUploadDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser.uid) return;
    if (!file && !manualUrl.trim()) {
      showToast({ variant: 'warning', title: 'Select a file or paste a URL' });
      return;
    }

    setUploading(true);
    try {
      let fileUrl = manualUrl.trim();
      let fileName = 'External Document Link';
      if (file) {
        try {
          const uploaded = await uploadFleetDocumentFile('driver', driver.id, docType, file);
          fileUrl = uploaded.fileUrl;
          fileName = uploaded.fileName;
        } catch (storageErr) {
          if (!fileUrl) {
            throw new Error(
              `Storage upload failed (${extractFriendlyErrorMessage(
                storageErr
              )}). Paste a URL below if Storage rules are not yet enabled.`
            );
          }
        }
      }

      await createFleetDocumentAndSyncCompliance(currentUser.uid, {
        entityType: 'driver',
        entityId: driver.id,
        ownerVendorId: driver.ownerVendorId,
        parentVendorId: driver.parentVendorId ?? null,
        docType,
        docNumber,
        issueDate,
        expiryDate,
        fileUrl,
        fileName,
        existingDocs: documents,
        driver,
      });

      showToast({
        variant: 'success',
        title: `${docType} uploaded & compliance synced`,
      });
      setDocNumber('');
      setIssueDate('');
      setExpiryDate('');
      setFile(null);
      setManualUrl('');
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Document upload failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setUploading(false);
    }
  };

  const handleReviewDoc = async (
    docRecord: VendorDocumentRecord,
    decision: 'Verified' | 'Rejected'
  ) => {
    if (!currentUser.uid) return;
    if (decision === 'Rejected' && !rejectReason.trim()) {
      showToast({ variant: 'warning', title: 'Enter rejection reason' });
      return;
    }
    try {
      await reviewFleetDocumentAndSync(
        currentUser.uid,
        docRecord,
        decision,
        rejectReason,
        documents,
        { driver }
      );
      showToast({
        variant: 'success',
        title: `${docRecord.docType} marked ${decision}`,
      });
      setRejectingId(null);
      setRejectReason('');
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Review failed',
        description: extractFriendlyErrorMessage(err),
      });
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40">
      <div className="w-full max-w-2xl bg-white h-full shadow-2xl flex flex-col border-l border-slate-200">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-3.5">
            {driver.photoUrl ? (
              <img
                src={driver.photoUrl}
                alt={driver.name}
                className="h-12 w-12 rounded-full object-cover border border-slate-200"
              />
            ) : (
              <div className="h-12 w-12 rounded-full bg-slate-900 text-white flex items-center justify-center font-display font-bold text-sm">
                {driver.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display text-lg font-bold text-slate-900">{driver.name}</h2>
                <span
                  className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ${
                    compliance.allocatable
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border border-rose-200'
                  }`}
                >
                  {compliance.allocatable ? 'Allocatable' : 'Not Allocatable'}
                </span>
                {unavailableToday && (
                  <span className="inline-flex items-center rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-xs font-medium text-amber-800">
                    On {unavailableToday.reason} Today
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-500 flex items-center gap-2">
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Phone className="h-3 w-3" /> {driver.phone}
                </span>
                <span>•</span>
                <span>{ownerVendor?.legalName ?? driver.ownerVendorId}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Can module="drivers" action="edit">
              <button
                type="button"
                onClick={() => onBlockDates(driver)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <CalendarOff className="h-3.5 w-3.5" />
                Leave
              </button>
              <button
                type="button"
                onClick={() => onEdit(driver)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Edit
              </button>
            </Can>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-200 px-6 gap-6">
          {[
            { id: 'overview', label: 'Profile & Performance' },
            {
              id: 'documents',
              label: `Compliance Docs (${compliance.verifiedMandatoryCount}/${compliance.requiredMandatoryCount})`,
            },
            { id: 'history', label: `Cab History (${driverMappings.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={`py-3 text-xs font-semibold border-b-2 transition-colors ${
                activeTab === tab.id
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {!compliance.allocatable && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="h-4 w-4 text-rose-600" />
                Blocked from Roster & Trip Allocation
              </div>
              <p className="mt-1">{compliance.blockingReasons.join(' • ')}</p>
            </div>
          )}

          {activeTab === 'overview' && (
            <div className="space-y-5">
              {/* Driver Performance Card */}
              <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Award className="h-3.5 w-3.5 text-amber-500" />
                  Driver Performance Scorecard
                </h3>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <div className="rounded-lg bg-slate-50 p-2.5 text-center">
                    <span className="text-[11px] text-slate-500">Trips Done</span>
                    <p className="mt-0.5 font-display text-base font-bold text-slate-900 tabular-nums">
                      {perf.tripsDone}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5 text-center">
                    <span className="text-[11px] text-slate-500">On-Time %</span>
                    <p className="mt-0.5 font-display text-base font-bold text-emerald-700 tabular-nums">
                      {perf.onTimePct !== null ? `${perf.onTimePct}%` : '—'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5 text-center">
                    <span className="text-[11px] text-slate-500">Complaints</span>
                    <p className="mt-0.5 font-display text-base font-bold text-slate-900 tabular-nums">
                      {perf.complaints}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5 text-center">
                    <span className="text-[11px] text-slate-500">SOS Incidents</span>
                    <p
                      className={`mt-0.5 font-display text-base font-bold tabular-nums ${
                        perf.sosIncidents > 0 ? 'text-rose-600' : 'text-slate-900'
                      }`}
                    >
                      {perf.sosIncidents}
                    </p>
                  </div>
                  <div className="rounded-lg bg-amber-50/70 p-2.5 text-center">
                    <span className="text-[11px] text-amber-700">Rating</span>
                    <p className="mt-0.5 font-display text-base font-bold text-amber-700 tabular-nums flex items-center justify-center gap-1">
                      <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
                      {perf.rating.toFixed(1)}
                    </p>
                  </div>
                </div>
              </div>

              {/* KYC & Licence Grid */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 rounded-xl border border-slate-200 p-4 bg-slate-50/50">
                <div>
                  <span className="text-[11px] text-slate-500">Licence Number</span>
                  <p className="text-xs font-semibold text-slate-900 font-mono">
                    {driver.licenceNo} ({driver.licenceType || 'LMV-TR'})
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Licence Expiry</span>
                  <p
                    className={`text-xs font-semibold tabular-nums ${
                      driver.licenceExpiry < todayIso ? 'text-rose-600' : 'text-slate-900'
                    }`}
                  >
                    {driver.licenceExpiry}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Aadhaar (Masked)</span>
                  <p className="text-xs font-semibold text-slate-900 font-mono">
                    {driver.aadhaarLast4 ? `XXXX-XXXX-${driver.aadhaarLast4}` : 'Not provided'}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Police Verification</span>
                  <p className="text-xs font-semibold text-slate-900">
                    {driver.policeVerificationStatus}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Background Check</span>
                  <p className="text-xs font-semibold text-slate-900">
                    {driver.backgroundCheckStatus}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Badge / Blood Group</span>
                  <p className="text-xs font-medium text-slate-800">
                    {driver.badgeNumber || '—'} {driver.bloodGroup ? `• ${driver.bloodGroup}` : ''}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Default Cab</span>
                  <p className="text-xs font-semibold text-slate-900 font-mono">
                    {defaultVehicle ? defaultVehicle.regNo : 'Unassigned'}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Current Duty Cab</span>
                  <p className="text-xs font-semibold text-blue-700 font-mono">
                    {dutyVehicle
                      ? `${dutyVehicle.regNo} (${driver.currentDutyDate || todayIso})`
                      : 'Not checked in'}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Joining Date</span>
                  <p className="text-xs font-medium text-slate-800 tabular-nums">
                    {driver.joiningDate || '—'}
                  </p>
                </div>
              </div>

              {driver.address && (
                <div className="rounded-xl border border-slate-200 p-4 text-xs">
                  <span className="font-semibold text-slate-700">Address:</span>{' '}
                  <span className="text-slate-600">{driver.address}</span>
                </div>
              )}

              {/* Leave / Unavailability */}
              <div className="rounded-xl border border-slate-200 p-4">
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
                    Scheduled Leave & Unavailability ({driverBlocks.length})
                  </h4>
                  <Can module="drivers" action="edit">
                    <button
                      type="button"
                      onClick={() => onBlockDates(driver)}
                      className="text-xs font-medium text-blue-600 hover:underline"
                    >
                      + Mark Unavailable
                    </button>
                  </Can>
                </div>
                {driverBlocks.length === 0 ? (
                  <p className="text-xs text-slate-400">No active leave or block periods.</p>
                ) : (
                  <div className="space-y-2">
                    {driverBlocks.map((blk) => (
                      <div
                        key={blk.id}
                        className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs"
                      >
                        <span className="font-semibold text-amber-900">{blk.reason}</span>
                        <span className="ml-2 text-amber-800 tabular-nums">
                          {blk.startDate} → {blk.endDate}
                        </span>
                        {blk.notes && <p className="mt-0.5 text-amber-700">{blk.notes}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'documents' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {DRIVER_MANDATORY_DOC_TYPES.map((mType) => {
                  const latest = driverDocs.find((d) => d.docType === mType);
                  const isExpired = Boolean(latest?.expiryDate && latest.expiryDate < todayIso);
                  return (
                    <div
                      key={mType}
                      className={`rounded-lg border p-2.5 text-xs ${
                        isExpired || latest?.status === 'Rejected'
                          ? 'border-rose-200 bg-rose-50'
                          : latest?.status === 'Verified'
                          ? 'border-emerald-200 bg-emerald-50'
                          : latest?.status === 'Pending'
                          ? 'border-amber-200 bg-amber-50'
                          : 'border-slate-200 bg-slate-50'
                      }`}
                    >
                      <p className="font-semibold text-slate-900">{mType}</p>
                      <p className="mt-0.5 text-[11px] text-slate-600">
                        {isExpired
                          ? `Expired (${latest?.expiryDate})`
                          : latest
                          ? `${latest.status}${latest.expiryDate ? ` • Exp ${latest.expiryDate}` : ''}`
                          : 'Not uploaded'}
                      </p>
                    </div>
                  );
                })}
              </div>

              <Can module="drivers" action="edit">
                <form
                  onSubmit={handleUploadDoc}
                  className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/60"
                >
                  <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <Upload className="h-3.5 w-3.5" />
                    Upload Driver Document
                  </h4>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <select
                      value={docType}
                      onChange={(e) => setDocType(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      {DRIVER_ALL_DOC_TYPES.map((dt) => (
                        <option key={dt} value={dt}>
                          {dt}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={docNumber}
                      onChange={(e) => setDocNumber(e.target.value)}
                      placeholder="Document / Certificate No."
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-0.5">Issue Date</label>
                      <input
                        type="date"
                        value={issueDate}
                        onChange={(e) => setIssueDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-0.5">
                        Expiry Date (marks Not Allocatable if past)
                      </label>
                      <input
                        type="date"
                        value={expiryDate}
                        onChange={(e) => setExpiryDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp"
                      onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                      className="text-xs text-slate-600"
                    />
                    <input
                      type="url"
                      value={manualUrl}
                      onChange={(e) => setManualUrl(e.target.value)}
                      placeholder="Or paste document URL"
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={uploading}
                    className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {uploading ? 'Uploading…' : 'Upload & Sync Compliance'}
                  </button>
                </form>
              </Can>

              <div className="space-y-2.5">
                {driverDocs.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    No compliance documents uploaded for this driver yet.
                  </p>
                ) : (
                  driverDocs.map((d) => {
                    const isExpired = Boolean(d.expiryDate && d.expiryDate < todayIso);
                    return (
                      <div
                        key={d.id}
                        className="rounded-lg border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <FileCheck2 className="h-4 w-4 text-slate-400" />
                            <span className="text-xs font-semibold text-slate-900">
                              {d.docType} (v{d.version})
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                isExpired
                                  ? 'bg-rose-100 text-rose-700'
                                  : d.status === 'Verified'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : d.status === 'Rejected'
                                  ? 'bg-rose-100 text-rose-700'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {isExpired ? 'Expired' : d.status}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-500">
                            {d.docNumber ? `#${d.docNumber} • ` : ''}
                            {d.expiryDate ? `Expires ${d.expiryDate}` : 'No expiry'}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <a
                            href={d.fileUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <ExternalLink className="h-3 w-3" />
                            View
                          </a>
                          {currentUser.orgType === 'platform' && (
                            <Can module="compliance" action="approve">
                              {d.status !== 'Verified' && (
                                <button
                                  type="button"
                                  onClick={() => void handleReviewDoc(d, 'Verified')}
                                  className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  Verify
                                </button>
                              )}
                              {d.status !== 'Rejected' && (
                                <button
                                  type="button"
                                  onClick={() => setRejectingId(d.id)}
                                  className="inline-flex items-center gap-1 rounded bg-rose-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-rose-700"
                                >
                                  <XCircle className="h-3 w-3" />
                                  Reject
                                </button>
                              )}
                            </Can>
                          )}
                        </div>

                        {rejectingId === d.id && (
                          <div className="w-full flex items-center gap-2 pt-2 border-t border-slate-100">
                            <input
                              type="text"
                              value={rejectReason}
                              onChange={(e) => setRejectReason(e.target.value)}
                              placeholder="Reason for rejection..."
                              className="flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => void handleReviewDoc(d, 'Rejected')}
                              className="rounded bg-rose-600 px-2.5 py-1 text-xs text-white"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setRejectingId(null)}
                              className="text-xs text-slate-500"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {activeTab === 'history' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <History className="h-4 w-4 text-slate-400" />
                Cab Assignment & Duty History
              </div>
              {driverMappings.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">
                  No cab assignments or daily duty check-ins logged for this driver yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                  {driverMappings.map((m) => (
                    <div key={m.id} className="p-3.5 flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-900 font-mono">
                            {m.regNo}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              m.mappingType === 'DAILY_DUTY_CHECKIN'
                                ? 'bg-blue-50 text-blue-700'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {m.mappingType === 'DAILY_DUTY_CHECKIN'
                              ? 'Daily Duty Check-In'
                              : 'Default Vehicle'}
                          </span>
                          {m.isCurrent && (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                              Active
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                          {m.dutyDate ? `Duty Date: ${m.dutyDate} • ` : ''}
                          From: {m.assignedFrom.slice(0, 16).replace('T', ' ')}
                          {m.assignedTo ? ` → ${m.assignedTo.slice(0, 16).replace('T', ' ')}` : ''}
                        </p>
                        {m.notes && <p className="mt-0.5 text-[11px] text-slate-600">{m.notes}</p>}
                      </div>
                      <span className="text-[11px] text-slate-400 shrink-0">
                        {m.locationSource ?? 'DRIVER_PHONE'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
