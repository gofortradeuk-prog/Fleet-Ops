import React, { useMemo, useState } from 'react';
import { getDefaultLocation } from '../../lib/locationDefaults';
import {
  AlertTriangle,
  CalendarOff,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FileCheck2,
  History,
  MapPin,
  Smartphone,
  Upload,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { Can } from '../auth/Can';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  createFleetDocumentAndSyncCompliance,
  evaluateVehicleCompliance,
  getTodayIso,
  isAssetAvailableOnDate,
  recordDailyDutyCheckIn,
  reviewFleetDocumentAndSync,
  uploadFleetDocumentFile,
} from '../../services/fleet.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import {
  isAttachedCab,
  VEHICLE_ALL_DOC_TYPES,
  VEHICLE_MANDATORY_DOC_TYPES,
  type DriverRecord,
  type DriverVehicleMappingRecord,
  type FleetAvailabilityRecord,
  type VehicleRecord,
} from '../../types/fleet';
import type { VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type { VendorDocumentRecord } from '../../types/vendor';

interface VehicleDetailDrawerProps {
  vehicle: VehicleRecord | null;
  currentUser: UserRecord;
  vendors: VendorRecord[];
  vehicleTypes: VehicleTypeRecord[];
  clients: ClientRecord[];
  zones: ZoneRecord[];
  drivers: DriverRecord[];
  documents: VendorDocumentRecord[];
  mappings: DriverVehicleMappingRecord[];
  availability: FleetAvailabilityRecord[];
  onClose: () => void;
  onEdit: (vehicle: VehicleRecord) => void;
  onBlockDates: (vehicle: VehicleRecord) => void;
  onRefresh: () => Promise<void>;
}

export const VehicleDetailDrawer: React.FC<VehicleDetailDrawerProps> = ({
  vehicle,
  currentUser,
  vendors,
  vehicleTypes,
  clients,
  zones,
  drivers,
  documents,
  mappings,
  availability,
  onClose,
  onEdit,
  onBlockDates,
  onRefresh,
}) => {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<'overview' | 'documents' | 'history'>('overview');

  // Document upload state
  const [docType, setDocType] = useState<string>(VEHICLE_MANDATORY_DOC_TYPES[0]);
  const [docNumber, setDocNumber] = useState('');
  const [issueDate, setIssueDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [manualUrl, setManualUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Duty Check-in form
  const [dutyDriverId, setDutyDriverId] = useState('');
  const [dutyDate, setDutyDate] = useState(getTodayIso());
  const [dutyLat, setDutyLat] = useState(() => String(getDefaultLocation().center.lat));
  const [dutyLng, setDutyLng] = useState(() => String(getDefaultLocation().center.lng));
  const [dutyNotes, setDutyNotes] = useState('');
  const [checkingIn, setCheckingIn] = useState(false);

  const todayIso = getTodayIso();

  const vehicleDocs = useMemo(
    () =>
      vehicle
        ? documents
            .filter(
              (d) => d.entityType === 'vehicle' && d.entityId === vehicle.id && !d.isDeleted
            )
            .sort((a, b) => (b.version || 0) - (a.version || 0))
        : [],
    [documents, vehicle]
  );

  const compliance = useMemo(
    () => (vehicle ? evaluateVehicleCompliance(vehicle, documents, todayIso) : null),
    [vehicle, documents, todayIso]
  );

  const vehicleMappings = useMemo(
    () =>
      vehicle
        ? mappings
            .filter((m) => m.vehicleId === vehicle.id && !m.isDeleted)
            .sort((a, b) => (b.assignedFrom || '').localeCompare(a.assignedFrom || ''))
        : [],
    [mappings, vehicle]
  );

  const vehicleBlocks = useMemo(
    () =>
      vehicle
        ? availability
            .filter(
              (a) =>
                a.assetType === 'vehicle' &&
                a.assetId === vehicle.id &&
                !a.isDeleted &&
                a.status === 'Active'
            )
            .sort((a, b) => a.startDate.localeCompare(b.startDate))
        : [],
    [availability, vehicle]
  );

  if (!vehicle || !compliance) return null;

  const ownerVendor = vendors.find((v) => v.id === vehicle.ownerVendorId);
  const vt = vehicleTypes.find((t) => t.id === vehicle.vehicleTypeId);
  const defaultDriver = vehicle.defaultDriverId
    ? drivers.find((d) => d.id === vehicle.defaultDriverId) ?? null
    : null;
  const dutyDriver = vehicle.currentDutyDriverId
    ? drivers.find((d) => d.id === vehicle.currentDutyDriverId) ?? null
    : null;
  const unavailableToday = isAssetAvailableOnDate(availability, 'vehicle', vehicle.id, todayIso);

  const scopedDrivers = drivers.filter(
    (d) => !d.isDeleted && d.ownerVendorId === vehicle.ownerVendorId
  );

  const handleUploadDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser.uid) return;
    if (!file && !manualUrl.trim()) {
      showToast({ variant: 'warning', title: 'Choose a file or enter a file URL' });
      return;
    }

    setUploading(true);
    try {
      let fileUrl = manualUrl.trim();
      let fileName = 'External Document Link';
      if (file) {
        try {
          const uploaded = await uploadFleetDocumentFile('vehicle', vehicle.id, docType, file);
          fileUrl = uploaded.fileUrl;
          fileName = uploaded.fileName;
        } catch (storageErr) {
          if (!fileUrl) {
            throw new Error(
              `Storage upload failed (${extractFriendlyErrorMessage(
                storageErr
              )}). Paste a document URL if Storage rules are pending.`
            );
          }
        }
      }

      await createFleetDocumentAndSyncCompliance(currentUser.uid, {
        entityType: 'vehicle',
        entityId: vehicle.id,
        ownerVendorId: vehicle.ownerVendorId,
        parentVendorId: vehicle.parentVendorId ?? null,
        docType,
        docNumber,
        issueDate,
        expiryDate,
        fileUrl,
        fileName,
        existingDocs: documents,
        vehicle,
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
        { vehicle }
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

  const handleDutyCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser.uid) return;
    const chosenId = dutyDriverId || vehicle.defaultDriverId || '';
    const chosenDriver = drivers.find((d) => d.id === chosenId);
    if (!chosenDriver) {
      showToast({ variant: 'warning', title: 'Select a driver for duty check-in' });
      return;
    }
    setCheckingIn(true);
    try {
      await recordDailyDutyCheckIn(currentUser.uid, {
        vehicle,
        driver: chosenDriver,
        dutyDate,
        lat: dutyLat ? Number(dutyLat) : undefined,
        lng: dutyLng ? Number(dutyLng) : undefined,
        existingMappings: mappings,
        notes: dutyNotes || 'Driver duty check-in recorded',
      });
      showToast({
        variant: 'success',
        title: `${chosenDriver.name} checked in on ${vehicle.regNo}`,
      });
      setDutyNotes('');
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Duty check-in failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setCheckingIn(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40">
      <div className="w-full max-w-2xl bg-white h-full shadow-2xl flex flex-col border-l border-slate-200">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="font-display text-lg font-bold text-slate-900 font-mono">
                {vehicle.regNo}
              </h2>
              <span
                className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ${
                  compliance.allocatable
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border border-rose-200'
                }`}
              >
                {compliance.allocatable ? 'Allocatable' : 'Not Allocatable'}
              </span>
              {isAttachedCab(vehicle) && (
                <span className="inline-flex items-center rounded-md bg-teal-50 border border-teal-200 px-2 py-0.5 text-xs font-semibold text-teal-800">
                  Attach Cab
                </span>
              )}
              {unavailableToday && (
                <span className="inline-flex items-center rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-xs font-medium text-amber-800">
                  Unavailable Today ({unavailableToday.reason})
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {vt?.name ?? vehicle.vehicleTypeId} • {vehicle.make} {vehicle.model}{' '}
              {vehicle.year ?? ''} •{' '}
              {isAttachedCab(vehicle) && vehicle.attachedOwnerName
                ? `Attach Owner: ${vehicle.attachedOwnerName}${vehicle.attachedOwnerPhone ? ` (${vehicle.attachedOwnerPhone})` : ''} • Vendor: ${ownerVendor?.legalName ?? vehicle.ownerVendorId}`
                : `Owner: ${ownerVendor?.legalName ?? vehicle.ownerVendorId}`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Can module="vehicles" action="edit">
              <button
                type="button"
                onClick={() => onBlockDates(vehicle)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <CalendarOff className="h-3.5 w-3.5" />
                Block Dates
              </button>
              <button
                type="button"
                onClick={() => onEdit(vehicle)}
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
            { id: 'overview', label: 'Overview & Duty' },
            {
              id: 'documents',
              label: `Compliance Docs (${compliance.verifiedMandatoryCount}/${compliance.requiredMandatoryCount})`,
            },
            { id: 'history', label: `Driver History (${vehicleMappings.length})` },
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

        {/* Content */}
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
              {/* Specs Grid */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 rounded-xl border border-slate-200 p-4 bg-slate-50/50">
                <div>
                  <span className="text-[11px] text-slate-500">Cab Status</span>
                  <p className="text-sm font-semibold text-slate-900">{vehicle.status}</p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Compliance Status</span>
                  <p className="text-sm font-semibold text-slate-900">
                    {compliance.complianceStatus}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Fuel & Seats</span>
                  <p className="text-sm font-semibold text-slate-900 tabular-nums">
                    {vehicle.fuelType} • {vehicle.seatingCapacity} seats
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Colour</span>
                  <p className="text-sm font-medium text-slate-800">{vehicle.colour || '—'}</p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Default Driver</span>
                  <p className="text-sm font-medium text-slate-800">
                    {defaultDriver ? `${defaultDriver.name} (${defaultDriver.phone})` : 'Unassigned'}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Tracking Source</span>
                  <p className="text-sm font-medium text-slate-800 flex items-center gap-1">
                    <Smartphone className="h-3.5 w-3.5 text-teal-600" />
                    {vehicle.gpsDeviceId ? `GPS: ${vehicle.gpsDeviceId}` : 'Driver Phone GPS'}
                  </p>
                </div>
              </div>

              {/* Active Duty Check-in & Phone Location */}
              <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <UserCheck className="h-3.5 w-3.5 text-teal-600" />
                    Daily Driver Duty Check-In (Phase 9A Compatible)
                  </h3>
                  {vehicle.currentDutyDate && (
                    <span className="text-xs font-medium text-slate-600 tabular-nums">
                      Duty Date: {vehicle.currentDutyDate}
                    </span>
                  )}
                </div>

                <div className="rounded-lg bg-slate-50 p-3 text-xs flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">
                      Current Duty Driver:{' '}
                      {dutyDriver ? `${dutyDriver.name} (${dutyDriver.phone})` : 'None checked in'}
                    </p>
                    {vehicle.lastPhoneLocation && (
                      <p className="mt-1 text-slate-600 flex items-center gap-1 tabular-nums">
                        <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                        Last Phone Ping: {vehicle.lastPhoneLocation.lat.toFixed(4)},{' '}
                        {vehicle.lastPhoneLocation.lng.toFixed(4)}
                      </p>
                    )}
                  </div>
                </div>

                <Can module="vehicles" action="edit">
                  <form onSubmit={handleDutyCheckIn} className="grid grid-cols-1 gap-2.5 sm:grid-cols-4 pt-1">
                    <select
                      value={dutyDriverId || vehicle.defaultDriverId || ''}
                      onChange={(e) => setDutyDriverId(e.target.value)}
                      className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Select driver on duty…</option>
                      {scopedDrivers.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.phone})
                        </option>
                      ))}
                    </select>
                    <input
                      type="date"
                      value={dutyDate}
                      onChange={(e) => setDutyDate(e.target.value)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={checkingIn}
                      className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-50"
                    >
                      {checkingIn ? 'Logging…' : 'Log Duty Check-In'}
                    </button>
                    <input
                      type="text"
                      value={dutyLat}
                      onChange={(e) => setDutyLat(e.target.value)}
                      placeholder="Phone Lat"
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
                    />
                    <input
                      type="text"
                      value={dutyLng}
                      onChange={(e) => setDutyLng(e.target.value)}
                      placeholder="Phone Lng"
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
                    />
                    <input
                      type="text"
                      value={dutyNotes}
                      onChange={(e) => setDutyNotes(e.target.value)}
                      placeholder="Duty check-in notes (optional)"
                      className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </form>
                </Can>
              </div>

              {/* Client & Zone Scope */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-200 p-4">
                  <h4 className="text-xs font-semibold text-slate-700 mb-2">Assigned Clients</h4>
                  {(vehicle.assignedClientIds ?? []).length === 0 ? (
                    <p className="text-xs text-slate-400">Open to all vendor-assigned clients</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {vehicle.assignedClientIds.map((cid) => {
                        const c = clients.find((item) => item.id === cid);
                        return (
                          <span
                            key={cid}
                            className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700"
                          >
                            {c ? `${c.name} (${c.code})` : cid}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 p-4">
                  <h4 className="text-xs font-semibold text-slate-700 mb-2">Assigned Zones</h4>
                  {(vehicle.assignedZoneIds ?? []).length === 0 ? (
                    <p className="text-xs text-slate-400">Open to all assigned zones</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {vehicle.assignedZoneIds.map((zid) => {
                        const z = zones.find((item) => item.id === zid);
                        return (
                          <span
                            key={zid}
                            className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700"
                          >
                            {z ? `${z.name} (${z.code})` : zid}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Scheduled Unavailability Blocks */}
              <div className="rounded-xl border border-slate-200 p-4">
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-semibold text-slate-700">
                    Scheduled Maintenance / Unavailability ({vehicleBlocks.length})
                  </h4>
                  <Can module="vehicles" action="edit">
                    <button
                      type="button"
                      onClick={() => onBlockDates(vehicle)}
                      className="text-xs font-medium text-teal-600 hover:underline"
                    >
                      + Block Dates
                    </button>
                  </Can>
                </div>
                {vehicleBlocks.length === 0 ? (
                  <p className="text-xs text-slate-400">No active unavailability blocks.</p>
                ) : (
                  <div className="space-y-2">
                    {vehicleBlocks.map((blk) => (
                      <div
                        key={blk.id}
                        className="flex items-center justify-between rounded-lg bg-amber-50/60 border border-amber-200 px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-amber-900">{blk.reason}</span>
                          <span className="ml-2 text-amber-800 tabular-nums">
                            {blk.startDate} → {blk.endDate}
                          </span>
                          {blk.notes && <p className="text-amber-700 mt-0.5">{blk.notes}</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'documents' && (
            <div className="space-y-5">
              {/* Mandatory Checklist */}
              <div className="rounded-xl border border-slate-200 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
                  Mandatory Vehicle Compliance Checklist
                </h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {VEHICLE_MANDATORY_DOC_TYPES.map((mType) => {
                    const latest = vehicleDocs.find((d) => d.docType === mType);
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
              </div>

              {/* Upload Document Form */}
              <Can module="vehicles" action="edit">
                <form
                  onSubmit={handleUploadDoc}
                  className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/60"
                >
                  <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <Upload className="h-3.5 w-3.5" />
                    Upload Vehicle Document
                  </h4>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <select
                      value={docType}
                      onChange={(e) => setDocType(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      {VEHICLE_ALL_DOC_TYPES.map((dt) => (
                        <option key={dt} value={dt}>
                          {dt}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={docNumber}
                      onChange={(e) => setDocNumber(e.target.value)}
                      placeholder="Policy / Certificate / PUC No."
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

              {/* Existing Docs List */}
              <div className="space-y-2.5">
                {vehicleDocs.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    No documents uploaded for this vehicle yet.
                  </p>
                ) : (
                  vehicleDocs.map((d) => {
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
                            {d.rejectReason ? ` • Reason: ${d.rejectReason}` : ''}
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
                Driver-Vehicle Mapping & Daily Duty History
              </div>
              {vehicleMappings.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">
                  No driver assignments or duty check-ins recorded yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                  {vehicleMappings.map((m) => (
                    <div key={m.id} className="p-3.5 flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-900">
                            {m.driverName}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              m.mappingType === 'DAILY_DUTY_CHECKIN'
                                ? 'bg-teal-50 text-teal-700'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {m.mappingType === 'DAILY_DUTY_CHECKIN'
                              ? 'Daily Duty Check-In'
                              : 'Default Assignment'}
                          </span>
                          {m.isCurrent && (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                              Current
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
