import React, { useMemo, useState } from 'react';
import { Calculator, CheckCircle2, Play, XCircle } from 'lucide-react';
import { getRate, runRateResolverTests } from '../../lib/rateResolver';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import { isAttachedCab, type VehicleRecord } from '../../types/fleet';
import type { SiteRecord, VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type {
  RateCardRecord,
  RateCardType,
  RateShiftType,
  RateTripType,
} from '../../types/rateCard';

interface RateResolverTesterPanelProps {
  currentUser: UserRecord;
  rateCards: RateCardRecord[];
  clients: ClientRecord[];
  vendors: VendorRecord[];
  vehicles?: VehicleRecord[];
  zones: ZoneRecord[];
  sites: SiteRecord[];
  vehicleTypes: VehicleTypeRecord[];
}

export const RateResolverTesterPanel: React.FC<RateResolverTesterPanelProps> = ({
  currentUser,
  rateCards,
  clients,
  vendors,
  vehicles = [],
  zones,
  sites,
  vehicleTypes,
}) => {
  const allowedTypes: RateCardType[] = useMemo(() => {
    if (currentUser.orgType === 'platform') return ['CLIENT', 'VENDOR', 'SUB_VENDOR', 'ATTACH_CAB'];
    if (currentUser.orgType === 'client') return ['CLIENT'];
    if (currentUser.orgType === 'vendor') return ['VENDOR', 'SUB_VENDOR', 'ATTACH_CAB'];
    return ['SUB_VENDOR'];
  }, [currentUser.orgType]);

  const [type, setType] = useState<RateCardType>(allowedTypes[0]);
  const [partyId, setPartyId] = useState('');
  const [zoneId, setZoneId] = useState(zones[0]?.id ?? '');
  const [siteId, setSiteId] = useState('');
  const [vehicleTypeId, setVehicleTypeId] = useState(vehicleTypes[0]?.id ?? '');
  const [tripType, setTripType] = useState<RateTripType>('PICKUP');
  const [shiftType, setShiftType] = useState<RateShiftType>('DAY');
  const [tripDate, setTripDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [distanceKm, setDistanceKm] = useState('12');
  const [waitingMinutes, setWaitingMinutes] = useState('15');
  const [actualToll, setActualToll] = useState('0');
  const [escortRequired, setEscortRequired] = useState(false);

  const [unitTestResults, setUnitTestResults] = useState(() => runRateResolverTests());

  const primaryVendors = useMemo(
    () => vendors.filter((v) => v.level === 'vendor' && !v.isDeleted),
    [vendors]
  );
  const subVendors = useMemo(
    () => vendors.filter((v) => v.level === 'subvendor' && !v.isDeleted),
    [vendors]
  );
  const attachedCabs = useMemo(
    () => vehicles.filter((v) => !v.isDeleted && isAttachedCab(v)),
    [vehicles]
  );

  const effectivePartyId = useMemo(() => {
    if (partyId) return partyId;
    if (type === 'CLIENT') return clients[0]?.id ?? '';
    if (type === 'ATTACH_CAB') {
      return currentUser.orgType === 'vendor'
        ? currentUser.orgId
        : primaryVendors[0]?.id ?? subVendors[0]?.id ?? '';
    }
    if (type === 'VENDOR') {
      return currentUser.orgType === 'vendor'
        ? currentUser.orgId
        : primaryVendors[0]?.id ?? '';
    }
    return currentUser.orgType === 'subvendor'
      ? currentUser.orgId
      : subVendors[0]?.id ?? '';
  }, [partyId, type, clients, primaryVendors, subVendors, currentUser]);

  const resolved = useMemo(() => {
    if (!effectivePartyId || !zoneId || !vehicleTypeId) return null;
    return getRate(
      { type, partyId: effectivePartyId },
      zoneId,
      vehicleTypeId,
      tripType,
      shiftType,
      tripDate,
      {
        rateCards,
        siteId: siteId || undefined,
        distanceKm: Number(distanceKm) || 0,
        escortRequired,
        waitingMinutes: Number(waitingMinutes) || 0,
        actualToll: Number(actualToll) || 0,
      }
    );
  }, [
    type,
    effectivePartyId,
    zoneId,
    vehicleTypeId,
    tripType,
    shiftType,
    tripDate,
    rateCards,
    siteId,
    distanceKm,
    escortRequired,
    waitingMinutes,
    actualToll,
  ]);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      {/* Live Rate Resolver Playground */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Calculator className="h-4 w-4 text-teal-600" />
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Live Rate Resolver (`getRate`)
            </h3>
            <p className="text-xs text-slate-500">
              Test exact active/historical rate resolution against your saved rate cards.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-600">Rate Card Type</label>
            <select
              value={type}
              onChange={(e) => {
                setType(e.target.value as RateCardType);
                setPartyId('');
              }}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              {allowedTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600">Party</label>
            <select
              value={effectivePartyId}
              onChange={(e) => setPartyId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              {type === 'CLIENT' &&
                clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              {type === 'VENDOR' &&
                primaryVendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.legalName} ({v.code})
                  </option>
                ))}
              {type === 'SUB_VENDOR' &&
                subVendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.legalName} ({v.code})
                  </option>
                ))}
              {type === 'ATTACH_CAB' && (
                <>
                  {primaryVendors.length > 0 && (
                    <optgroup label="Vendors">
                      {primaryVendors.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.legalName} ({v.code})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {subVendors.length > 0 && (
                    <optgroup label="Sub-vendors">
                      {subVendors.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.legalName} ({v.code})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {attachedCabs.length > 0 && (
                    <optgroup label="Legacy Cab-Level">
                      {attachedCabs.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.regNo} — {c.attachedOwnerName || 'Owner'}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </>
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600">Zone</label>
            <select
              value={zoneId}
              onChange={(e) => setZoneId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.code} · {z.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600">Site (optional)</label>
            <select
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">Any site</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600">Vehicle Type</label>
            <select
              value={vehicleTypeId}
              onChange={(e) => setVehicleTypeId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              {vehicleTypes.map((vt) => (
                <option key={vt.id} value={vt.id}>
                  {vt.code} · {vt.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600">Trip Date</label>
            <input
              type="date"
              value={tripDate}
              onChange={(e) => setTripDate(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600">Trip &amp; Shift</label>
            <div className="mt-1 flex gap-1.5">
              <select
                value={tripType}
                onChange={(e) => setTripType(e.target.value as RateTripType)}
                className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
              >
                <option value="PICKUP">PICKUP</option>
                <option value="DROP">DROP</option>
              </select>
              <select
                value={shiftType}
                onChange={(e) => setShiftType(e.target.value as RateShiftType)}
                className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
              >
                <option value="DAY">DAY</option>
                <option value="NIGHT">NIGHT</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-600">Dist (km)</label>
              <input
                type="number"
                min={0}
                value={distanceKm}
                onChange={(e) => setDistanceKm(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600">Wait (m)</label>
              <input
                type="number"
                min={0}
                value={waitingMinutes}
                onChange={(e) => setWaitingMinutes(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600">Toll (₹)</label>
              <input
                type="number"
                min={0}
                value={actualToll}
                onChange={(e) => setActualToll(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-xs tabular-nums"
              />
            </div>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={escortRequired}
            onChange={(e) => setEscortRequired(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-teal-600"
          />
          Guard Required
        </label>

        {/* Result Card */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
          {!resolved || !resolved.found ? (
            <div className="text-slate-600">
              <span className="font-semibold text-amber-700">No Active Match:</span>{' '}
              {resolved?.reason || 'Select valid parameters to resolve a rate.'}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">
                  {resolved.rateCardName} (v{resolved.version})
                </span>
                <span className="font-display text-lg font-bold text-emerald-700 tabular-nums">
                  ₹{resolved.totalTripRate.toLocaleString()}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-y-1 text-slate-600 tabular-nums pt-1 border-t border-slate-200">
                <span>Base Rate ({resolved.pricingMode}):</span>
                <span className="text-right font-medium text-slate-900">₹{resolved.baseRate}</span>
                <span>Guard Route Charge:</span>
                <span className="text-right font-medium text-slate-900">
                  ₹{resolved.guardCharge}
                </span>
                <span>Night Charge:</span>
                <span className="text-right font-medium text-slate-900">
                  ₹{resolved.nightCharge}
                </span>
                <span>Waiting Charge:</span>
                <span className="text-right font-medium text-slate-900">
                  ₹{resolved.waitingCharge}
                </span>
                <span>Toll Charge:</span>
                <span className="text-right font-medium text-slate-900">₹{resolved.tollCharge}</span>
                <span>Clubbing Rule:</span>
                <span className="text-right font-mono text-[11px] text-slate-700">
                  {resolved.clubbingRule.mode}
                </span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Deterministic Unit Test Suite */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Rate Resolver Unit-Test Examples
            </h3>
            <p className="text-xs text-slate-500">
              Deterministic assertions verifying historical versioning, surcharges, distance slabs,
              and isolation.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setUnitTestResults(runRateResolverTests())}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Play className="h-3.5 w-3.5" />
            Re-run Suite
          </button>
        </div>

        <div className="space-y-2.5">
          {unitTestResults.map((res) => (
            <div
              key={res.name}
              className={`rounded-lg border p-3 text-xs ${
                res.passed
                  ? 'border-emerald-200 bg-emerald-50/50'
                  : 'border-red-200 bg-red-50/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">{res.name}</span>
                <span
                  className={`inline-flex items-center gap-1 font-semibold ${
                    res.passed ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {res.passed ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      PASS
                    </>
                  ) : (
                    <>
                      <XCircle className="h-3.5 w-3.5" />
                      FAIL
                    </>
                  )}
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-1 gap-0.5 font-mono text-[11px] text-slate-600">
                <div>Expected: {res.expected}</div>
                <div>Actual: {res.actual}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
