import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Camera, ShieldCheck, X } from 'lucide-react';
import {
  evaluateDriverCompliance,
  getTodayIso,
  saveDriver,
  uploadDriverPhotoFile,
} from '../../services/fleet.service';
import type { UserRecord, VendorRecord } from '../../types/auth';
import type {
  BackgroundCheckStatus,
  DriverRecord,
  DriverStatus,
  DriverVehicleMappingRecord,
  PoliceVerificationStatus,
  VehicleRecord,
} from '../../types/fleet';
import type { VendorDocumentRecord } from '../../types/vendor';

interface DriverFormModalProps {
  isOpen: boolean;
  editingDriver: DriverRecord | null;
  currentUser: UserRecord;
  vendors: VendorRecord[];
  vehicles: VehicleRecord[];
  documents: VendorDocumentRecord[];
  existingDrivers: DriverRecord[];
  existingMappings: DriverVehicleMappingRecord[];
  onClose: () => void;
  onSaved: (driver: DriverRecord) => Promise<void>;
}

const BLOOD_GROUPS = ['', 'A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'];
const LICENCE_TYPES = ['LMV-TR', 'LMV', 'Transport / HMV', 'PSV Badge', 'MCWG + LMV-TR'];
const DRIVER_STATUSES: DriverStatus[] = ['Active', 'Pending Compliance', 'Inactive', 'Blocked'];
const PV_STATUSES: PoliceVerificationStatus[] = ['Pending', 'Verified', 'Expired', 'Rejected'];
const BGV_STATUSES: BackgroundCheckStatus[] = ['Not Initiated', 'Pending', 'Verified', 'Failed'];

export const DriverFormModal: React.FC<DriverFormModalProps> = ({
  isOpen,
  editingDriver,
  currentUser,
  vendors,
  vehicles,
  documents,
  existingDrivers,
  existingMappings,
  onClose,
  onSaved,
}) => {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [alternatePhone, setAlternatePhone] = useState('');
  const [email, setEmail] = useState('');
  const [dob, setDob] = useState('');
  const [bloodGroup, setBloodGroup] = useState('');
  const [address, setAddress] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [licenceNo, setLicenceNo] = useState('');
  const [licenceType, setLicenceType] = useState('LMV-TR');
  const [licenceExpiry, setLicenceExpiry] = useState('');
  const [aadhaarLast4, setAadhaarLast4] = useState('');
  const [policeVerificationStatus, setPoliceVerificationStatus] =
    useState<PoliceVerificationStatus>('Pending');
  const [backgroundCheckStatus, setBackgroundCheckStatus] =
    useState<BackgroundCheckStatus>('Pending');
  const [badgeNumber, setBadgeNumber] = useState('');
  const [ownerVendorId, setOwnerVendorId] = useState('');
  const [status, setStatus] = useState<DriverStatus>('Active');
  const [joiningDate, setJoiningDate] = useState(getTodayIso());
  const [defaultVehicleId, setDefaultVehicleId] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeVendors = useMemo(
    () => vendors.filter((v) => !v.isDeleted),
    [vendors]
  );

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setPhotoFile(null);
    if (editingDriver) {
      setName(editingDriver.name);
      setPhone(editingDriver.phone);
      setAlternatePhone(editingDriver.alternatePhone ?? '');
      setEmail(editingDriver.email ?? '');
      setDob(editingDriver.dob ?? '');
      setBloodGroup(editingDriver.bloodGroup ?? '');
      setAddress(editingDriver.address ?? '');
      setPhotoUrl(editingDriver.photoUrl ?? '');
      setLicenceNo(editingDriver.licenceNo);
      setLicenceType(editingDriver.licenceType ?? 'LMV-TR');
      setLicenceExpiry(editingDriver.licenceExpiry);
      setAadhaarLast4(editingDriver.aadhaarLast4 ?? '');
      setPoliceVerificationStatus(editingDriver.policeVerificationStatus);
      setBackgroundCheckStatus(editingDriver.backgroundCheckStatus);
      setBadgeNumber(editingDriver.badgeNumber ?? '');
      setOwnerVendorId(editingDriver.ownerVendorId);
      setStatus(editingDriver.status);
      setJoiningDate(editingDriver.joiningDate ?? getTodayIso());
      setDefaultVehicleId(editingDriver.defaultVehicleId ?? '');
      setNotes(editingDriver.notes ?? '');
    } else {
      const defaultOwner =
        currentUser.orgType === 'subvendor' || currentUser.orgType === 'vendor'
          ? currentUser.orgId
          : activeVendors[0]?.id ?? '';
      setName('');
      setPhone('');
      setAlternatePhone('');
      setEmail('');
      setDob('');
      setBloodGroup('');
      setAddress('');
      setPhotoUrl('');
      setLicenceNo('');
      setLicenceType('LMV-TR');
      setLicenceExpiry('');
      setAadhaarLast4('');
      setPoliceVerificationStatus('Pending');
      setBackgroundCheckStatus('Pending');
      setBadgeNumber('');
      setOwnerVendorId(defaultOwner);
      setStatus('Active');
      setJoiningDate(getTodayIso());
      setDefaultVehicleId('');
      setNotes('');
    }
  }, [isOpen, editingDriver, activeVendors, currentUser]);

  const ownerScopedVehicles = useMemo(() => {
    if (!ownerVendorId) return vehicles.filter((v) => !v.isDeleted);
    return vehicles.filter((v) => !v.isDeleted && v.ownerVendorId === ownerVendorId);
  }, [vehicles, ownerVendorId]);

  const previewEval = useMemo(() => {
    return evaluateDriverCompliance(
      {
        id: editingDriver?.id ?? 'preview',
        status,
        complianceStatus: status === 'Pending Compliance' ? 'Pending Compliance' : 'Compliant',
        licenceExpiry,
        policeVerificationStatus,
        backgroundCheckStatus,
      },
      documents
    );
  }, [
    editingDriver,
    status,
    licenceExpiry,
    policeVerificationStatus,
    backgroundCheckStatus,
    documents,
  ]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser.uid) return;
    if (aadhaarLast4 && !/^\d{4}$/.test(aadhaarLast4)) {
      setError('Aadhaar last 4 digits must be exactly 4 numeric digits.');
      return;
    }

    setError(null);
    setSaving(true);
    try {
      let resolvedPhotoUrl = photoUrl.trim() || null;
      if (photoFile) {
        const tempId = editingDriver?.id ?? `drv_${Date.now().toString(36)}`;
        try {
          resolvedPhotoUrl = await uploadDriverPhotoFile(tempId, photoFile);
        } catch (storageErr) {
          if (!resolvedPhotoUrl) {
            throw new Error(
              `Photo upload failed (${
                storageErr instanceof Error ? storageErr.message : 'Storage error'
              }). You can paste a photo URL or clear the file.`
            );
          }
        }
      }

      const saved = await saveDriver(
        currentUser.uid,
        {
          name,
          phone,
          alternatePhone,
          email,
          dob,
          bloodGroup,
          address,
          photoUrl: resolvedPhotoUrl,
          licenceNo,
          licenceType,
          licenceExpiry,
          aadhaarLast4,
          policeVerificationStatus,
          backgroundCheckStatus,
          badgeNumber,
          ownerVendorId,
          status,
          joiningDate,
          defaultVehicleId: defaultVehicleId || null,
          notes,
        },
        {
          editingDriver,
          vendors: activeVendors,
          vehicles,
          documents,
          existingDrivers,
          existingMappings,
        }
      );
      await onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save driver.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="w-full max-w-3xl rounded-xl border border-slate-200 bg-white shadow-xl flex flex-col max-h-[92vh]">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {editingDriver ? `Edit Driver — ${editingDriver.name}` : 'Onboard New Driver'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Capture driver KYC, licence validity, masked Aadhaar (last 4 digits only), and cab link.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {!previewEval.allocatable && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 flex items-start gap-2.5 text-xs text-amber-900">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  Roster Allocation Guard: Driver will be marked &ldquo;Not Allocatable&rdquo;
                </p>
                <p className="mt-0.5 text-amber-800">{previewEval.blockingReasons.join(' • ')}</p>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {/* Personal & Contact */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Full Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ramesh Kumar"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Mobile Phone <span className="text-rose-500">*</span>
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="9876543210"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Alternate Phone
              </label>
              <input
                type="tel"
                value={alternatePhone}
                onChange={(e) => setAlternatePhone(e.target.value)}
                placeholder="Optional emergency contact"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Gmail (Optional — for Driver App Sign-In)
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="driver@gmail.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date of Birth</label>
              <input
                type="date"
                value={dob}
                onChange={(e) => setDob(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Blood Group</label>
              <select
                value={bloodGroup}
                onChange={(e) => setBloodGroup(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              >
                {BLOOD_GROUPS.map((bg) => (
                  <option key={bg || 'none'} value={bg}>
                    {bg || 'Select'}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street, Area, City"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Driver Photo
              </label>
              <div className="flex items-center gap-2">
                <label className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer hover:bg-slate-100">
                  <Camera className="h-3.5 w-3.5" />
                  <span className="truncate">{photoFile ? photoFile.name : 'Upload Photo'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          </div>

          {/* Licence & KYC */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Driving Licence & Background Compliance
            </h3>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Driving Licence No <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={licenceNo}
                  onChange={(e) => setLicenceNo(e.target.value.toUpperCase())}
                  placeholder="KA0120180012345"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono uppercase focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Licence Type</label>
                <select
                  value={licenceType}
                  onChange={(e) => setLicenceType(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                >
                  {LICENCE_TYPES.map((lt) => (
                    <option key={lt} value={lt}>
                      {lt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Licence Expiry <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={licenceExpiry}
                  onChange={(e) => setLicenceExpiry(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Aadhaar (Last 4 Digits Only)
                </label>
                <input
                  type="text"
                  maxLength={4}
                  inputMode="numeric"
                  value={aadhaarLast4}
                  onChange={(e) => setAadhaarLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="4821"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums focus:border-slate-900 focus:outline-none"
                />
                {aadhaarLast4.length === 4 && (
                  <p className="mt-1 text-[10px] text-slate-500 font-mono">
                    Stored as XXXX-XXXX-{aadhaarLast4}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Police Verification
                </label>
                <select
                  value={policeVerificationStatus}
                  onChange={(e) =>
                    setPoliceVerificationStatus(e.target.value as PoliceVerificationStatus)
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                >
                  {PV_STATUSES.map((pv) => (
                    <option key={pv} value={pv}>
                      {pv}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Background Check
                </label>
                <select
                  value={backgroundCheckStatus}
                  onChange={(e) =>
                    setBackgroundCheckStatus(e.target.value as BackgroundCheckStatus)
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                >
                  {BGV_STATUSES.map((bgv) => (
                    <option key={bgv} value={bgv}>
                      {bgv}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Badge Number</label>
                <input
                  type="text"
                  value={badgeNumber}
                  onChange={(e) => setBadgeNumber(e.target.value)}
                  placeholder="BDG-1042"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Ownership, Status & Default Vehicle */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Owner Vendor / Sub-vendor <span className="text-rose-500">*</span>
              </label>
              <select
                required
                value={ownerVendorId}
                onChange={(e) => setOwnerVendorId(e.target.value)}
                disabled={currentUser.orgType === 'subvendor'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
              >
                <option value="">Select operator</option>
                {activeVendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.legalName} ({v.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Driver Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as DriverStatus)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              >
                {DRIVER_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Joining Date</label>
              <input
                type="date"
                value={joiningDate}
                onChange={(e) => setJoiningDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Default Cab / Vehicle
              </label>
              <select
                value={defaultVehicleId}
                onChange={(e) => setDefaultVehicleId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              >
                <option value="">Unassigned</option>
                {ownerScopedVehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.regNo} ({v.status})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks / Notes</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional training notes or shift preferences"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>
        </form>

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
            disabled={saving}
            onClick={(e) => void handleSubmit(e)}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? 'Saving…' : editingDriver ? 'Save Changes' : 'Onboard Driver'}
          </button>
        </div>
      </div>
    </div>
  );
};
