import React, { useMemo, useState } from 'react';
import { Plus, Search, Shield, Truck, X } from 'lucide-react';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { getEligibleFleetForDate } from '../../lib/rosterEngine';
import { createManualTrip } from '../../services/trips.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import type { EmployeeRecord } from '../../types/employee';
import type { DriverRecord, FleetAvailabilityRecord, VehicleRecord } from '../../types/fleet';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type { RosterConfigRecord, RosterDirection } from '../../types/roster';

interface TripCreateModalProps {
  currentUser: UserRecord;
  defaultDate: string;
  clients: ClientRecord[];
  sites: SiteRecord[];
  shifts: ShiftRecord[];
  zones: ZoneRecord[];
  vehicleTypes: VehicleTypeRecord[];
  vendors: VendorRecord[];
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  availability: FleetAvailabilityRecord[];
  employees: EmployeeRecord[];
  configsMap: Map<string, RosterConfigRecord>;
  onClose: () => void;
  onSaved: (msg: string) => Promise<void> | void;
}

export const TripCreateModal: React.FC<TripCreateModalProps> = ({
  currentUser,
  defaultDate,
  clients,
  sites,
  shifts,
  zones,
  vehicleTypes,
  vendors,
  vehicles,
  drivers,
  availability,
  employees,
  configsMap,
  onClose,
  onSaved,
}) => {
  const initialClientId =
    currentUser.orgType === 'client' ? currentUser.orgId : clients[0]?.id ?? '';

  const [date, setDate] = useState(defaultDate);
  const [clientId, setClientId] = useState(initialClientId);
  const [siteId, setSiteId] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [direction, setDirection] = useState<RosterDirection>('PICKUP');
  const [vehicleTypeId, setVehicleTypeId] = useState(vehicleTypes[0]?.id ?? '');
  const [routeCode, setRouteCode] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [driverId, setDriverId] = useState('');
  const [useTaxi, setUseTaxi] = useState(false);
  const [taxiSupplier, setTaxiSupplier] = useState('');
  const [taxiCabRegNo, setTaxiCabRegNo] = useState('');
  const [taxiDriverName, setTaxiDriverName] = useState('');
  const [taxiDriverPhone, setTaxiDriverPhone] = useState('');
  const [plannedKm, setPlannedKm] = useState('18');
  const [plannedDurationMin, setPlannedDurationMin] = useState('45');
  const [guardRequired, setGuardRequired] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [empSearch, setEmpSearch] = useState('');
  const [selectedEmpIds, setSelectedEmpIds] = useState<string[]>([]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clientSites = useMemo(
    () => sites.filter((s) => s.clientId === clientId),
    [sites, clientId]
  );
  const clientShifts = useMemo(
    () => shifts.filter((sh) => sh.clientId === clientId),
    [shifts, clientId]
  );
  const effectiveSiteId = siteId || clientSites[0]?.id || '';
  const effectiveShiftId = shiftId || clientShifts[0]?.id || '';

  const clientEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    return employees
      .filter((e) => !e.isDeleted && e.status === 'Active' && e.clientId === clientId)
      .filter((e) => {
        if (!q) return true;
        return (
          e.name.toLowerCase().includes(q) ||
          e.employeeId.toLowerCase().includes(q) ||
          e.homeAddress.toLowerCase().includes(q)
        );
      })
      .slice(0, 60);
  }, [employees, clientId, empSearch]);

  const zonesById = useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones]);

  const activePrimaryVendors = useMemo(
    () =>
      vendors.filter(
        (v) =>
          !v.isDeleted &&
          v.level === 'vendor' &&
          (v.status === 'Active' || v.status === 'active')
      ),
    [vendors]
  );

  const { eligibleVehicles, eligibleDrivers } = useMemo(() => {
    const res = getEligibleFleetForDate({
      clientId,
      date,
      vehicles,
      drivers,
      vendors,
      availability,
    });
    return {
      eligibleVehicles: vendorId
        ? res.eligibleVehicles.filter((v) => v.ownerVendorId === vendorId)
        : res.eligibleVehicles,
      eligibleDrivers: vendorId
        ? res.eligibleDrivers.filter((d) => d.ownerVendorId === vendorId)
        : res.eligibleDrivers,
    };
  }, [clientId, date, vehicles, drivers, vendors, availability, vendorId]);

  const toggleEmp = (id: string) => {
    setSelectedEmpIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const chosenEmps = employees.filter((emp) => selectedEmpIds.includes(emp.id));
      const vt = vehicleTypes.find((v) => v.id === vehicleTypeId);
      const cfg = configsMap.get(clientId);
      const selectedV = !useTaxi ? eligibleVehicles.find((v) => v.id === vehicleId) ?? null : null;
      const selectedD = !useTaxi ? eligibleDrivers.find((d) => d.id === driverId) ?? null : null;

      await createManualTrip({
        currentUser,
        input: {
          date,
          clientId,
          siteId: effectiveSiteId,
          shiftId: effectiveShiftId,
          direction,
          vehicleTypeId,
          vehicleTypeName: vt?.name,
          routeCode,
          vendorId: vendorId || null,
          vehicle: selectedV,
          driver: selectedD,
          taxiDetails: useTaxi
            ? {
                isExternalTaxi: true,
                supplierName: taxiSupplier.trim(),
                cabRegNo: taxiCabRegNo.trim().toUpperCase(),
                driverName: taxiDriverName.trim(),
                driverPhone: taxiDriverPhone.trim(),
              }
            : null,
          employees: chosenEmps,
          zonesById,
          plannedKm: Number(plannedKm) || 0,
          plannedDurationMin: Number(plannedDurationMin) || 0,
          guardRequired,
          otpEnabled: Boolean(cfg?.enableTripOtp),
          remarks,
        },
      });
      await onSaved('Ad-hoc manual trip created.');
      onClose();
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-3xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Create Manual Ad-hoc Trip
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Schedule a standalone ad-hoc trip with optional compliant fleet or external taxi.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Date *
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Client *
              <select
                required
                disabled={currentUser.orgType === 'client'}
                value={clientId}
                onChange={(e) => {
                  setClientId(e.target.value);
                  setSiteId('');
                  setShiftId('');
                  setSelectedEmpIds([]);
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-50"
              >
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Site *
              <select
                required
                value={effectiveSiteId}
                onChange={(e) => setSiteId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {clientSites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Shift *
              <select
                required
                value={effectiveShiftId}
                onChange={(e) => setShiftId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {clientShifts.map((sh) => (
                  <option key={sh.id} value={sh.id}>
                    {sh.name} ({sh.loginTime})
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Direction *
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as RosterDirection)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="PICKUP">Pickup (to office)</option>
                <option value="DROP">Drop (from office)</option>
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Vehicle Type *
              <select
                required
                value={vehicleTypeId}
                onChange={(e) => setVehicleTypeId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {vehicleTypes.map((vt) => (
                  <option key={vt.id} value={vt.id}>
                    {vt.name} ({vt.usableSeats} seats)
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Route Code (optional)
              <input
                type="text"
                value={routeCode}
                onChange={(e) => setRouteCode(e.target.value)}
                placeholder="Auto-generated if empty"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Planned Km
              <input
                type="number"
                min={0}
                step="0.5"
                value={plannedKm}
                onChange={(e) => setPlannedKm(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Planned Duration (min)
              <input
                type="number"
                min={0}
                value={plannedDurationMin}
                onChange={(e) => setPlannedDurationMin(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
          </div>

          {/* Vendor & Fleet / Taxi */}
          <div className="rounded-lg border border-slate-200 p-3.5 space-y-3 bg-slate-50/70">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-slate-600" />
                Optional Fleet / External Taxi Assignment
              </span>
              <div className="flex items-center gap-4 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={guardRequired}
                    onChange={(e) => setGuardRequired(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <Shield className="w-3.5 h-3.5 text-amber-600" />
                  Guard Required
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={useTaxi}
                    onChange={(e) => setUseTaxi(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  External Taxi
                </label>
              </div>
            </div>

            {!useTaxi ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={vendorId}
                  onChange={(e) => {
                    setVendorId(e.target.value);
                    setVehicleId('');
                    setDriverId('');
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">Assign Vendor later (Planned)</option>
                  {activePrimaryVendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.tradeName || v.legalName}
                    </option>
                  ))}
                </select>
                <select
                  value={vehicleId}
                  onChange={(e) => setVehicleId(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">Compliant Vehicle (optional)</option>
                  {eligibleVehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.regNo} ({v.seatingCapacity}s)
                    </option>
                  ))}
                </select>
                <select
                  value={driverId}
                  onChange={(e) => setDriverId(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">Compliant Driver (optional)</option>
                  {eligibleDrivers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} · {d.phone}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <input
                  type="text"
                  value={taxiSupplier}
                  onChange={(e) => setTaxiSupplier(e.target.value)}
                  placeholder="Taxi Agency"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={taxiCabRegNo}
                  onChange={(e) => setTaxiCabRegNo(e.target.value)}
                  placeholder="Cab Reg No *"
                  required={useTaxi}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs uppercase font-mono"
                />
                <input
                  type="text"
                  value={taxiDriverName}
                  onChange={(e) => setTaxiDriverName(e.target.value)}
                  placeholder="Driver Name *"
                  required={useTaxi}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="tel"
                  value={taxiDriverPhone}
                  onChange={(e) => setTaxiDriverPhone(e.target.value)}
                  placeholder="Driver Phone"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
            )}
          </div>

          {/* Employee Picker */}
          <div className="border border-slate-200 rounded-lg p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Select Employees ({selectedEmpIds.length} selected)
              </span>
              <div className="relative w-56">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={empSearch}
                  onChange={(e) => setEmpSearch(e.target.value)}
                  placeholder="Filter client employees..."
                  className="w-full pl-8 pr-2.5 py-1 rounded border border-slate-300 text-xs"
                />
              </div>
            </div>
            <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {clientEmployees.map((emp) => {
                const checked = selectedEmpIds.includes(emp.id);
                return (
                  <label
                    key={emp.id}
                    className={`flex items-center gap-2 rounded border px-2.5 py-1.5 text-xs cursor-pointer ${
                      checked
                        ? 'border-slate-900 bg-slate-50 text-slate-900'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleEmp(emp.id)}
                      className="rounded border-slate-300"
                    />
                    <span className="truncate">
                      <strong>{emp.name}</strong> ({emp.employeeId})
                    </span>
                  </label>
                );
              })}
              {clientEmployees.length === 0 && (
                <p className="text-xs text-slate-500 col-span-2 py-2">
                  No active employees match filter for this client.
                </p>
              )}
            </div>
          </div>

          <input
            type="text"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Optional operational remarks..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              {saving ? 'Creating...' : 'Create Manual Trip'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
