import React, { useEffect, useMemo, useState } from 'react';
import { ShieldAlert, Sparkles, X } from 'lucide-react';
import { getDefaultLocation } from '../../lib/locationDefaults';
import {
  autoMapZoneForEmployee,
  computeEscortRequired,
  extractPincodeFromAddress,
  normalizeIndianPhone,
} from '../../services/employees.service';
import type { ClientRecord } from '../../types/auth';
import type {
  EmployeeGender,
  EmployeeInput,
  EmployeeRecord,
  EmployeeStatus,
} from '../../types/employee';
import type { ShiftRecord, SiteRecord, ZoneRecord } from '../../types/masters';
import { EmployeeMapPinPicker } from './EmployeeMapPinPicker';

interface EmployeeFormModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  initialEmployee: EmployeeRecord | null;
  clients: ClientRecord[];
  sites: SiteRecord[];
  zones: ZoneRecord[];
  shifts: ShiftRecord[];
  lockedClientId?: string;
  onSubmit: (input: EmployeeInput, existingDocId?: string) => Promise<void>;
  onClose: () => void;
}

export const EmployeeFormModal: React.FC<EmployeeFormModalProps> = ({
  isOpen,
  mode,
  initialEmployee,
  clients,
  sites,
  zones,
  shifts,
  lockedClientId,
  onSubmit,
  onClose,
}) => {
  const defaultClientId = useMemo(
    () => lockedClientId || initialEmployee?.clientId || clients[0]?.id || '',
    [lockedClientId, initialEmployee, clients]
  );

  const [clientId, setClientId] = useState(defaultClientId);
  const [employeeId, setEmployeeId] = useState('');
  const [name, setName] = useState('');
  const [gender, setGender] = useState<EmployeeGender>('Female');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [department, setDepartment] = useState('');
  const [siteId, setSiteId] = useState('');
  const [homeAddress, setHomeAddress] = useState('');
  const [pincode, setPincode] = useState('');
  const [lat, setLat] = useState<number | null>(null);
  const [lng, setLng] = useState<number | null>(null);
  const [zoneId, setZoneId] = useState('');
  const [defaultShiftId, setDefaultShiftId] = useState('');
  const [pickupPoint, setPickupPoint] = useState('');
  const [preferredDropPoint, setPreferredDropPoint] = useState('');
  const [specialNeeds, setSpecialNeeds] = useState(false);
  const [escortRequired, setEscortRequired] = useState(false);
  const [preferredLanguage, setPreferredLanguage] = useState<'en' | 'hi'>('en');
  const [doNotMessage, setDoNotMessage] = useState(false);
  const [status, setStatus] = useState<EmployeeStatus>('Active');
  const [zoneAutoMatchedLabel, setZoneAutoMatchedLabel] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clientSites = useMemo(
    () => sites.filter((s) => s.clientId === clientId && s.status === 'active'),
    [sites, clientId]
  );
  const clientZones = useMemo(
    () => zones.filter((z) => z.clientId === clientId && z.status === 'active'),
    [zones, clientId]
  );
  const clientShifts = useMemo(
    () => shifts.filter((sh) => sh.clientId === clientId && sh.status === 'active'),
    [shifts, clientId]
  );

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setZoneAutoMatchedLabel(null);
    if (mode === 'edit' && initialEmployee) {
      setClientId(initialEmployee.clientId);
      setEmployeeId(initialEmployee.employeeId);
      setName(initialEmployee.name);
      setGender(initialEmployee.gender);
      setPhone(initialEmployee.phone);
      setEmail(initialEmployee.email ?? '');
      setDepartment(initialEmployee.department ?? '');
      setSiteId(initialEmployee.siteId);
      setHomeAddress(initialEmployee.homeAddress);
      setPincode(initialEmployee.pincode ?? '');
      setLat(initialEmployee.lat ?? null);
      setLng(initialEmployee.lng ?? null);
      setZoneId(initialEmployee.zoneId ?? '');
      setDefaultShiftId(initialEmployee.defaultShiftId);
      setPickupPoint(initialEmployee.pickupPoint ?? '');
      setPreferredDropPoint(initialEmployee.preferredDropPoint ?? '');
      setSpecialNeeds(Boolean(initialEmployee.specialNeeds));
      setEscortRequired(Boolean(initialEmployee.escortRequired));
      setPreferredLanguage(initialEmployee.preferredLanguage === 'hi' ? 'hi' : 'en');
      setDoNotMessage(Boolean(initialEmployee.doNotMessage));
      setStatus(initialEmployee.status);
    } else {
      const cid = lockedClientId || clients[0]?.id || '';
      const firstSite = sites.find((s) => s.clientId === cid && s.status === 'active')?.id || '';
      const firstShift = shifts.find((sh) => sh.clientId === cid && sh.status === 'active')?.id || '';
      setClientId(cid);
      setEmployeeId('');
      setName('');
      setGender('Female');
      setPhone('');
      setEmail('');
      setDepartment('');
      setSiteId(firstSite);
      setHomeAddress('');
      setPincode('');
      setLat(null);
      setLng(null);
      setZoneId('');
      setDefaultShiftId(firstShift);
      setPickupPoint('');
      setPreferredDropPoint('');
      setSpecialNeeds(false);
      setEscortRequired(false);
      setPreferredLanguage('en');
      setDoNotMessage(false);
      setStatus('Active');
    }
  }, [isOpen, mode, initialEmployee, lockedClientId, clients, sites, shifts]);

  const selectedSite = useMemo(
    () => sites.find((s) => s.id === siteId),
    [sites, siteId]
  );
  const selectedShift = useMemo(
    () => shifts.find((sh) => sh.id === defaultShiftId),
    [shifts, defaultShiftId]
  );

  const isAutoEscortMandatory =
    gender === 'Female' &&
    Boolean(selectedShift?.nightFlag) &&
    (selectedSite?.rules?.escortMandatoryNight ?? true);

  useEffect(() => {
    if (isAutoEscortMandatory) {
      setEscortRequired(true);
    }
  }, [isAutoEscortMandatory]);

  const handleClientChange = (nextClientId: string) => {
    setClientId(nextClientId);
    const nextSite = sites.find((s) => s.clientId === nextClientId && s.status === 'active');
    const nextShift = shifts.find((sh) => sh.clientId === nextClientId && sh.status === 'active');
    setSiteId(nextSite?.id || '');
    setDefaultShiftId(nextShift?.id || '');
    setZoneId('');
    setZoneAutoMatchedLabel(null);
  };

  const handleAutoDetectZone = (addrVal?: string, pinVal?: string, landmarkVal?: string) => {
    const matched = autoMapZoneForEmployee(
      zones,
      clientId,
      addrVal ?? homeAddress,
      pinVal ?? pincode,
      landmarkVal ?? pickupPoint
    );
    if (matched) {
      setZoneId(matched.id);
      setZoneAutoMatchedLabel(`Auto-mapped to ${matched.name} (${matched.code})`);
    } else {
      setZoneAutoMatchedLabel('No pincode/area match found — select Zone manually');
    }
  };

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!clientId) {
      setError('Select a client.');
      return;
    }
    if (!employeeId.trim()) {
      setError('Employee ID is required.');
      return;
    }
    if (name.trim().length < 2) {
      setError('Employee name must be at least 2 characters.');
      return;
    }
    let formattedPhone = '';
    if (phone.trim()) {
      const phoneCheck = normalizeIndianPhone(phone);
      if (!phoneCheck.valid) {
        setError('Enter a valid 10-digit mobile number or phone number.');
        return;
      }
      formattedPhone = phoneCheck.formatted;
    }
    if (!siteId) {
      setError('Select a site / office.');
      return;
    }

    const derivedPin = extractPincodeFromAddress(homeAddress, pincode);
    const computedEscort = computeEscortRequired(
      gender,
      selectedShift,
      selectedSite,
      escortRequired
    );

    setSubmitting(true);
    try {
      await onSubmit(
        {
          employeeId: employeeId.trim(),
          name: name.trim(),
          gender,
          phone: formattedPhone,
          email: email.trim(),
          clientId,
          department: department.trim(),
          siteId,
          homeAddress: homeAddress.trim(),
          pincode: derivedPin,
          lat,
          lng,
          zoneId,
          defaultShiftId,
          pickupPoint: pickupPoint.trim(),
          preferredDropPoint: preferredDropPoint.trim(),
          specialNeeds,
          escortRequired: computedEscort,
          preferredLanguage,
          doNotMessage,
          status,
        },
        mode === 'edit' ? initialEmployee?.id : undefined
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save employee.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {mode === 'create' ? 'Add Employee' : `Edit Employee · ${initialEmployee?.employeeId}`}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Capture employee shift, pickup landmark, coordinates, and automated zone / guard compliance.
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

        <form onSubmit={handleSubmit} className="overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {/* Identity & Client */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Client *
              </label>
              <select
                value={clientId}
                disabled={Boolean(lockedClientId) || mode === 'edit'}
                onChange={(e) => handleClientChange(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100"
              >
                <option value="">Select client…</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Employee ID *
              </label>
              <input
                type="text"
                required
                disabled={mode === 'edit'}
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
                placeholder="e.g. EMP1042"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as EmployeeStatus)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Priya Sharma"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Gender *
              </label>
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value as EmployeeGender)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="Female">Female</option>
                <option value="Male">Male</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Phone (optional)
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98450 12345"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Work Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Department
              </label>
              <input
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="e.g. Engineering"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Site / Office *
              </label>
              <select
                value={siteId}
                onChange={(e) => setSiteId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="">Select site…</option>
                {clientSites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Shift & Zone */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Default Shift (optional)
              </label>
              <select
                value={defaultShiftId}
                onChange={(e) => setDefaultShiftId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="">Select shift…</option>
                {clientShifts.map((sh) => (
                  <option key={sh.id} value={sh.id}>
                    {sh.name} ({sh.loginTime}–{sh.logoutTime}){sh.nightFlag ? ' · Night' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-700">
                  Zone {!zoneId && <span className="text-amber-600 font-semibold">(Zone missing)</span>}
                </label>
                <button
                  type="button"
                  onClick={() => handleAutoDetectZone()}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
                >
                  <Sparkles className="h-3 w-3" />
                  Auto-map Zone
                </button>
              </div>
              <select
                value={zoneId}
                onChange={(e) => {
                  setZoneId(e.target.value);
                  setZoneAutoMatchedLabel(null);
                }}
                className={`w-full rounded-lg border px-3 py-2 text-sm text-slate-900 bg-white ${
                  !zoneId ? 'border-amber-400 bg-amber-50/40' : 'border-slate-300'
                }`}
              >
                <option value="">Zone missing (Select manually)…</option>
                {clientZones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name} ({z.code})
                  </option>
                ))}
              </select>
              {zoneAutoMatchedLabel && (
                <p className="mt-1 text-[11px] text-slate-600">{zoneAutoMatchedLabel}</p>
              )}
            </div>
          </div>

          {/* Address & Landmarks */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Home Address (optional)
              </label>
              <input
                type="text"
                value={homeAddress}
                onChange={(e) => setHomeAddress(e.target.value)}
                onBlur={() => {
                  if (!zoneId) handleAutoDetectZone();
                }}
                placeholder="House / Apt, Street, Locality, City"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Pincode
              </label>
              <input
                type="text"
                maxLength={10}
                value={pincode}
                onChange={(e) => {
                  const val = e.target.value;
                  setPincode(val);
                  if (val.trim().length === 6) {
                    handleAutoDetectZone(homeAddress, val, pickupPoint);
                  }
                }}
                placeholder={`e.g. ${getDefaultLocation().samplePincodes[0]}`}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Pickup Point / Landmark
              </label>
              <input
                type="text"
                value={pickupPoint}
                onChange={(e) => setPickupPoint(e.target.value)}
                placeholder={`e.g. ${getDefaultLocation().sampleLocalities[0]} Metro Gate`}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Preferred Drop Point
              </label>
              <input
                type="text"
                value={preferredDropPoint}
                onChange={(e) => setPreferredDropPoint(e.target.value)}
                placeholder="Optional (defaults to pickup point)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
          </div>

          {/* Interactive Map Pin Picker & Geocode Hook */}
          <EmployeeMapPinPicker
            lat={lat}
            lng={lng}
            addressText={`${homeAddress} ${pickupPoint}`.trim()}
            pincodeText={pincode}
            siteLat={selectedSite?.lat}
            siteLng={selectedSite?.lng}
            siteName={selectedSite?.name}
            onChange={(nextLat, nextLng) => {
              setLat(nextLat);
              setLng(nextLng);
            }}
          />

          {/* Safety & Special Needs */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={specialNeeds}
                onChange={(e) => setSpecialNeeds(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
              />
              <div>
                <p className="text-xs font-semibold text-slate-900">Special Needs Assistance</p>
                <p className="text-[11px] text-slate-500">
                  Prioritize accessible seating or doorstep pickup.
                </p>
              </div>
            </label>

            <label
              className={`flex items-start gap-2.5 rounded-lg border p-3 ${
                isAutoEscortMandatory
                  ? 'border-amber-300 bg-amber-50'
                  : 'border-slate-200 bg-slate-50 cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={isAutoEscortMandatory ? true : escortRequired}
                disabled={isAutoEscortMandatory}
                onChange={(e) => setEscortRequired(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
              />
              <div>
                <div className="flex items-center gap-1.5">
                  <p className="text-xs font-semibold text-slate-900">Guard Required</p>
                  {isAutoEscortMandatory && (
                    <ShieldAlert className="h-3.5 w-3.5 text-amber-700" />
                  )}
                </div>
                <p className="text-[11px] text-slate-600">
                  {isAutoEscortMandatory
                    ? 'Auto-enforced: Female employee on a night shift per site security policy.'
                    : 'Require a security guard on routes carrying this employee.'}
                </p>
              </div>
            </label>
          </div>

          {/* Messaging Language & Opt-out */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Preferred Message Language
              </label>
              <select
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value === 'hi' ? 'hi' : 'en')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="en">English</option>
                <option value="hi">Hindi (हिन्दी)</option>
              </select>
            </div>
            <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={doNotMessage}
                onChange={(e) => setDoNotMessage(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
              />
              <div>
                <p className="text-xs font-semibold text-slate-900">Do Not Message (Opt-out)</p>
                <p className="text-[11px] text-slate-500">
                  Skip this employee in automated WhatsApp / SMS / Email queues.
                </p>
              </div>
            </label>
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {submitting
                ? 'Saving…'
                : mode === 'create'
                ? 'Save Employee'
                : 'Update Employee'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
