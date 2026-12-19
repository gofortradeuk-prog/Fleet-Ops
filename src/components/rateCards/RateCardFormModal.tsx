import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Download,
  GitBranch,
  Lock,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Can } from '../auth/Can';
import { useToast } from '../../context/ToastContext';
import { downloadExcelTemplate, exportToExcel, parseExcelFile } from '../../lib/excel';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  createNewVersionDraft,
  parseAndValidateRateSlabExcel,
  saveRateCard,
} from '../../services/rateCards.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import type { SiteRecord, VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type {
  ClubbingRuleMode,
  DistanceSlabLine,
  MonthlyFixedPackageConfig,
  PenaltyCalcMode,
  PenaltyRuleType,
  RateBillingModel,
  RateCardRecord,
  RateCardType,
  RatePenaltyRule,
  RatePricingMode,
  RateShiftType,
  RateSlabLine,
  RateTripType,
  TollMode,
} from '../../types/rateCard';
import { CopyRateCardModal } from './CopyRateCardModal';

interface RateCardFormModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  currentUser: UserRecord;
  editingCard: RateCardRecord | null;
  allCards: RateCardRecord[];
  clients: ClientRecord[];
  vendors: VendorRecord[];
  zones: ZoneRecord[];
  sites: SiteRecord[];
  vehicleTypes: VehicleTypeRecord[];
  onSaved: () => Promise<void>;
  onSwitchToCard: (card: RateCardRecord) => void;
  onClose: () => void;
}

export const RateCardFormModal: React.FC<RateCardFormModalProps> = ({
  isOpen,
  mode,
  currentUser,
  editingCard,
  allCards,
  clients,
  vendors,
  zones,
  sites,
  vehicleTypes,
  onSaved,
  onSwitchToCard,
  onClose,
}) => {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [submitting, setSubmitting] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [excelErrors, setExcelErrors] = useState<string[]>([]);

  const [name, setName] = useState('');
  const [type, setType] = useState<RateCardType>('CLIENT');
  const [partyId, setPartyId] = useState('');
  const [clientIds, setClientIds] = useState<string[]>([]);
  const [version, setVersion] = useState(1);
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [effectiveTo, setEffectiveTo] = useState('');
  const [remarks, setRemarks] = useState('');

  const [billingModel, setBillingModel] = useState<RateBillingModel>('PER_TRIP_ZONE');
  const [monthlyPackage, setMonthlyPackage] = useState<MonthlyFixedPackageConfig>({
    fee: 45000,
    minGuaranteedKm: 2500,
    minGuaranteedTrips: 80,
    extraPerKm: 18,
    extraPerTrip: 350,
  });
  const [pricingMode, setPricingMode] = useState<RatePricingMode>('ZONE_FIXED');
  const [distanceSlabs, setDistanceSlabs] = useState<DistanceSlabLine[]>([]);
  const [extraPerKm, setExtraPerKm] = useState(18);
  const [clubbingMode, setClubbingMode] = useState<ClubbingRuleMode>('HIGHEST_ZONE_ONCE');
  const [flatClubbedRate, setFlatClubbedRate] = useState(0);
  const [guardBillingBasis, setGuardBillingBasis] = useState<'PER_ROUTE' | 'PER_GUARD'>('PER_ROUTE');
  const [slabs, setSlabs] = useState<RateSlabLine[]>([]);
  const [penalties, setPenalties] = useState<RatePenaltyRule[]>([]);

  const primaryVendors = useMemo(
    () => vendors.filter((v) => v.level === 'vendor' && !v.isDeleted),
    [vendors]
  );
  const subVendors = useMemo(
    () => vendors.filter((v) => v.level === 'subvendor' && !v.isDeleted),
    [vendors]
  );

  const allowedTypes: RateCardType[] = useMemo(() => {
    if (currentUser.orgType === 'platform') return ['CLIENT', 'VENDOR', 'SUB_VENDOR'];
    if (currentUser.orgType === 'vendor') return ['SUB_VENDOR'];
    return [];
  }, [currentUser.orgType]);

  const isReadOnly = Boolean(
    mode === 'edit' && editingCard && editingCard.status !== 'Draft'
  );

  useEffect(() => {
    if (!isOpen) return;
    setExcelErrors([]);
    const todayIso = new Date().toISOString().slice(0, 10);

    if (mode === 'edit' && editingCard) {
      setName(editingCard.name || '');
      setType(editingCard.type);
      setPartyId(editingCard.partyId);
      setClientIds(editingCard.clientIds || []);
      setVersion(editingCard.version || 1);
      setEffectiveFrom(editingCard.effectiveFrom || todayIso);
      setEffectiveTo(editingCard.effectiveTo || '');
      setRemarks(editingCard.remarks || '');
      setBillingModel(editingCard.billingModel || 'PER_TRIP_ZONE');
      setMonthlyPackage(
        editingCard.monthlyPackage ?? {
          fee: 45000,
          minGuaranteedKm: 2500,
          minGuaranteedTrips: 80,
          extraPerKm: 18,
          extraPerTrip: 350,
        }
      );
      setPricingMode(editingCard.pricingMode || 'ZONE_FIXED');
      setDistanceSlabs(
        editingCard.distanceSlabs && editingCard.distanceSlabs.length > 0
          ? editingCard.distanceSlabs
          : [
              { id: 'd1', label: 'Slab 1 (0–10 km)', minKm: 0, maxKm: 10, rate: 550 },
              { id: 'd2', label: 'Slab 2 (10–20 km)', minKm: 10, maxKm: 20, rate: 800 },
              { id: 'd3', label: 'Slab 3 (20–30 km)', minKm: 20, maxKm: 30, rate: 1050 },
            ]
      );
      setExtraPerKm(editingCard.extraPerKm ?? 18);
      setClubbingMode(editingCard.clubbingRule?.mode || 'HIGHEST_ZONE_ONCE');
      setFlatClubbedRate(editingCard.clubbingRule?.flatClubbedRate ?? 0);
      setGuardBillingBasis(editingCard.guardBillingBasis || 'PER_ROUTE');
      setSlabs(editingCard.slabs || []);
      setPenalties(editingCard.penalties || []);
    } else {
      const initType: RateCardType = allowedTypes[0] ?? 'SUB_VENDOR';
      const initPartyId =
        initType === 'CLIENT'
          ? clients[0]?.id ?? ''
          : initType === 'VENDOR'
          ? primaryVendors[0]?.id ?? ''
          : subVendors[0]?.id ?? '';
      const initClients =
        initType === 'CLIENT' && initPartyId
          ? [initPartyId]
          : clients[0]?.id
          ? [clients[0].id]
          : [];

      setName('');
      setType(initType);
      setPartyId(initPartyId);
      setClientIds(initClients);
      setVersion(1);
      setEffectiveFrom(todayIso);
      setEffectiveTo('');
      setRemarks('');
      setBillingModel('PER_TRIP_ZONE');
      setMonthlyPackage({
        fee: 45000,
        minGuaranteedKm: 2500,
        minGuaranteedTrips: 80,
        extraPerKm: 18,
        extraPerTrip: 350,
      });
      setPricingMode('ZONE_FIXED');
      setDistanceSlabs([
        { id: 'd1', label: 'Slab 1 (0–10 km)', minKm: 0, maxKm: 10, rate: 550 },
        { id: 'd2', label: 'Slab 2 (10–20 km)', minKm: 10, maxKm: 20, rate: 800 },
        { id: 'd3', label: 'Slab 3 (20–30 km)', minKm: 20, maxKm: 30, rate: 1050 },
      ]);
      setExtraPerKm(18);
      setClubbingMode('HIGHEST_ZONE_ONCE');
      setFlatClubbedRate(0);
      setGuardBillingBasis('PER_ROUTE');
      setSlabs(
        zones[0] && vehicleTypes[0]
          ? [
              {
                id: `slb_${Date.now()}`,
                zoneId: zones[0].id,
                siteId: '',
                vehicleTypeId: vehicleTypes[0].id,
                tripType: 'BOTH',
                shiftType: 'ALL',
                rate: 800,
                escort: 250,
                night: 150,
                waitingFreeMin: 15,
                waiting: 50,
                tollMode: 'ACTUAL',
                toll: 0,
                minTripsGuarantee: 0,
              },
            ]
          : []
      );
      setPenalties([
        {
          id: 'p1',
          type: 'NO_SHOW_DRIVER',
          label: 'Driver No-Show',
          mode: 'PERCENTAGE',
          value: 100,
        },
        {
          id: 'p2',
          type: 'LATE_ARRIVAL',
          label: 'Late Arrival',
          lateThresholdMin: 15,
          mode: 'AMOUNT',
          value: 200,
        },
        {
          id: 'p3',
          type: 'VEHICLE_MISMATCH',
          label: 'Vehicle Type Mismatch',
          mode: 'PERCENTAGE',
          value: 20,
        },
      ]);
    }
  }, [isOpen, mode, editingCard, allowedTypes, clients, primaryVendors, subVendors, zones, vehicleTypes]);

  const handleTypeChange = (nextType: RateCardType) => {
    setType(nextType);
    if (nextType === 'CLIENT') {
      const cid = clients[0]?.id ?? '';
      setPartyId(cid);
      setClientIds(cid ? [cid] : []);
    } else if (nextType === 'VENDOR') {
      const vid = primaryVendors[0]?.id ?? '';
      setPartyId(vid);
      const assigned = primaryVendors.find((v) => v.id === vid)?.clientIds ?? [];
      setClientIds(assigned.length > 0 ? assigned : clients[0]?.id ? [clients[0].id] : []);
    } else {
      const sid = subVendors[0]?.id ?? '';
      setPartyId(sid);
      const assigned = subVendors.find((v) => v.id === sid)?.clientIds ?? [];
      setClientIds(assigned.length > 0 ? assigned : clients[0]?.id ? [clients[0].id] : []);
    }
  };

  const handlePartyChange = (nextPartyId: string) => {
    setPartyId(nextPartyId);
    if (type === 'CLIENT') {
      setClientIds(nextPartyId ? [nextPartyId] : []);
    } else {
      const v = vendors.find((item) => item.id === nextPartyId);
      if (v?.clientIds && v.clientIds.length > 0) {
        setClientIds(v.clientIds);
      }
    }
  };

  const scopedZones = useMemo(() => {
    if (clientIds.length === 0) return zones;
    return zones.filter((z) => clientIds.includes(z.clientId));
  }, [zones, clientIds]);

  const scopedSites = useMemo(() => {
    if (clientIds.length === 0) return sites;
    return sites.filter((s) => clientIds.includes(s.clientId));
  }, [sites, clientIds]);

  const partyLabelMap = useMemo(() => {
    const map: Record<string, string> = {};
    clients.forEach((c) => {
      map[c.id] = `${c.name} (${c.code})`;
    });
    vendors.forEach((v) => {
      map[v.id] = `${v.legalName} (${v.code})`;
    });
    return map;
  }, [clients, vendors]);

  const addSlabRow = () => {
    setSlabs((prev) => [
      ...prev,
      {
        id: `slb_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        zoneId: scopedZones[0]?.id ?? zones[0]?.id ?? '',
        siteId: '',
        vehicleTypeId: vehicleTypes[0]?.id ?? '',
        tripType: 'BOTH',
        shiftType: 'ALL',
        rate: 0,
        escort: 0,
        night: 0,
        waitingFreeMin: 15,
        waiting: 0,
        tollMode: 'ACTUAL',
        toll: 0,
        minTripsGuarantee: 0,
      },
    ]);
  };

  const updateSlab = <K extends keyof RateSlabLine>(
    idx: number,
    key: K,
    value: RateSlabLine[K]
  ) => {
    setSlabs((prev) => prev.map((row, i) => (i === idx ? { ...row, [key]: value } : row)));
  };

  const removeSlab = (idx: number) => {
    setSlabs((prev) => prev.filter((_, i) => i !== idx));
  };

  const addDistanceSlab = () => {
    const lastMax = distanceSlabs[distanceSlabs.length - 1]?.maxKm ?? 0;
    setDistanceSlabs((prev) => [
      ...prev,
      {
        id: `d_${Date.now()}`,
        label: `Slab ${prev.length + 1} (${lastMax}–${lastMax + 10} km)`,
        minKm: lastMax,
        maxKm: lastMax + 10,
        vehicleTypeId: '',
        rate: 0,
      },
    ]);
  };

  const addPenaltyRule = () => {
    setPenalties((prev) => [
      ...prev,
      {
        id: `pen_${Date.now()}`,
        type: 'CUSTOM',
        label: 'Custom Deduction',
        lateThresholdMin: 0,
        mode: 'AMOUNT',
        value: 100,
      },
    ]);
  };

  const handleDownloadSlabTemplate = () => {
    const sampleZone = scopedZones[0] ?? zones[0];
    const sampleVt = vehicleTypes[0];
    downloadExcelTemplate(
      [
        'Zone Code',
        'Site Name',
        'Vehicle Type Code',
        'Trip Type',
        'Shift Type',
        'Fixed Rate',
        'Guard Route Charge',
        'Night Charge',
        'Free Waiting Min',
        'Waiting / 15m',
        'Toll Mode',
        'Toll Cap',
        'Min Trips Guarantee',
      ],
      [
        {
          'Zone Code': sampleZone?.code ?? 'ZONE_A',
          'Site Name': '',
          'Vehicle Type Code': sampleVt?.code ?? 'SEDAN',
          'Trip Type': 'BOTH',
          'Shift Type': 'ALL',
          'Fixed Rate': 950,
          'Guard Route Charge': 250,
          'Night Charge': 150,
          'Free Waiting Min': 15,
          'Waiting / 15m': 50,
          'Toll Mode': 'ACTUAL',
          'Toll Cap': 0,
          'Min Trips Guarantee': 0,
        },
      ],
      'RateSlabs',
      'fleetops_rate_slabs_template'
    );
  };

  const handleExportCurrentSlabs = () => {
    exportToExcel(
      slabs.map((s) => ({
        'Zone Code': zones.find((z) => z.id === s.zoneId)?.code ?? s.zoneId,
        'Site Name': s.siteId ? sites.find((st) => st.id === s.siteId)?.name ?? '' : '',
        'Vehicle Type Code':
          vehicleTypes.find((vt) => vt.id === s.vehicleTypeId)?.code ?? s.vehicleTypeId,
        'Trip Type': s.tripType,
        'Shift Type': s.shiftType,
        'Fixed Rate': s.rate,
        'Guard Route Charge': s.escort,
        'Night Charge': s.night,
        'Free Waiting Min': s.waitingFreeMin,
        'Waiting / 15m': s.waiting,
        'Toll Mode': s.tollMode,
        'Toll Cap': s.toll,
        'Min Trips Guarantee': s.minTripsGuarantee ?? 0,
      })),
      'RateSlabs',
      `${name || 'rate_card'}_slabs`
    );
  };

  const handleExcelFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const rows = await parseExcelFile(file);
      const { validSlabs, errors } = parseAndValidateRateSlabExcel(
        rows,
        scopedZones.length > 0 ? scopedZones : zones,
        vehicleTypes,
        sites
      );
      setExcelErrors(errors);
      if (validSlabs.length > 0) {
        setSlabs(validSlabs);
        showToast({
          variant: errors.length > 0 ? 'warning' : 'success',
          title: `Loaded ${validSlabs.length} valid slab(s)`,
          description:
            errors.length > 0
              ? `${errors.length} row(s) had missing zones or duplicates.`
              : undefined,
        });
      } else if (errors.length > 0) {
        showToast({
          variant: 'error',
          title: 'Excel validation failed',
          description: errors[0],
        });
      }
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not read Excel file',
        description: extractFriendlyErrorMessage(err),
      });
    }
  };

  const handleSave = async (targetStatus: 'Draft' | 'Active') => {
    if (!currentUser.uid || isReadOnly) return;
    if (name.trim().length < 2) {
      showToast({ variant: 'warning', title: 'Rate card name is required (min 2 chars)' });
      return;
    }
    if (!partyId) {
      showToast({ variant: 'warning', title: 'Select a party for this rate card' });
      return;
    }
    if (clientIds.length === 0) {
      showToast({ variant: 'warning', title: 'Select at least one applicable client' });
      return;
    }
    if (!effectiveFrom) {
      showToast({ variant: 'warning', title: 'Effective-from date is required' });
      return;
    }

    // Validate duplicate slab lines inside editor
    const dupKeys = new Set<string>();
    for (const s of slabs) {
      if (!s.zoneId || !s.vehicleTypeId) {
        showToast({
          variant: 'warning',
          title: 'Incomplete slab line',
          description: 'Every slab line must have a Zone and Vehicle Type.',
        });
        return;
      }
      const key = `${s.zoneId}|${s.siteId || ''}|${s.vehicleTypeId}|${s.tripType}|${s.shiftType}`;
      if (dupKeys.has(key)) {
        const zCode = zones.find((z) => z.id === s.zoneId)?.code ?? s.zoneId;
        const vtCode = vehicleTypes.find((v) => v.id === s.vehicleTypeId)?.code ?? s.vehicleTypeId;
        showToast({
          variant: 'warning',
          title: 'Duplicate slab combination',
          description: `Duplicate entry for ${zCode} · ${vtCode} · ${s.tripType} · ${s.shiftType}.`,
        });
        return;
      }
      dupKeys.add(key);
    }

    const parentVendorId =
      type === 'SUB_VENDOR'
        ? vendors.find((v) => v.id === partyId)?.parentVendorId ??
          (currentUser.orgType === 'vendor' ? currentUser.orgId : null)
        : null;

    setSubmitting(true);
    try {
      await saveRateCard(
        currentUser.uid,
        {
          seriesId: editingCard?.seriesId,
          name,
          type,
          partyId,
          parentVendorId,
          clientIds,
          version,
          effectiveFrom,
          effectiveTo,
          status: targetStatus,
          remarks,
          billingModel,
          monthlyPackage: billingModel === 'MONTHLY_FIXED_PACKAGE' ? monthlyPackage : null,
          pricingMode,
          distanceSlabs,
          extraPerKm,
          clubbingRule: {
            mode: clubbingMode,
            flatClubbedRate,
          },
          guardBillingBasis,
          slabs,
          penalties,
        },
        allCards,
        mode === 'edit' ? editingCard : null
      );

      showToast({
        variant: 'success',
        title:
          targetStatus === 'Active'
            ? 'Rate card activated'
            : 'Rate card draft saved',
        description:
          targetStatus === 'Active'
            ? 'Previous active version (if any) was auto-expired the day before.'
            : undefined,
      });
      await onSaved();
      onClose();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to save rate card',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloneNewVersion = async () => {
    if (!currentUser.uid || !editingCard) return;
    setSubmitting(true);
    try {
      const cloned = await createNewVersionDraft(currentUser.uid, editingCard, allCards);
      showToast({
        variant: 'success',
        title: `Draft v${cloned.version} created`,
        description: 'You can now edit slabs and activate when ready.',
      });
      await onSaved();
      onSwitchToCard(cloned);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not create new version',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/55 p-3 sm:p-4 overflow-y-auto backdrop-blur-[1px]">
      <div className="my-4 w-full max-w-6xl rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {mode === 'create'
                  ? 'New Rate Card'
                  : `${editingCard?.name} · v${version}`}
              </h2>
              {editingCard && (
                <span
                  className={`rounded px-2 py-0.5 text-xs font-semibold ${
                    editingCard.status === 'Active'
                      ? 'bg-emerald-50 text-emerald-700'
                      : editingCard.status === 'Draft'
                      ? 'bg-amber-50 text-amber-700'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {editingCard.status}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Independent zone-wise fixed rate slabs, distance brackets, clubbing rule &amp;
              penalties.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {isReadOnly && (
              <Can module="rateCards" action="create">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleCloneNewVersion}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  <GitBranch className="h-3.5 w-3.5" />
                  Create New Version (Draft)
                </button>
              </Can>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              aria-label="Close modal"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6 max-h-[82vh] overflow-y-auto">
          {isReadOnly && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-xs text-teal-900">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 shrink-0" />
                <span>
                  <span className="font-semibold">Immutable Rate Card History:</span> Active and
                  Expired rate cards cannot be edited in place. Create a new version to revise
                  pricing.
                </span>
              </div>
            </div>
          )}

          {/* Section 1: Rate Card Header */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-slate-700">
                Rate Card Name *
              </label>
              <input
                type="text"
                disabled={isReadOnly}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. TechCorp Bengaluru FY26 Client Slab"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Card Type *</label>
              <select
                value={type}
                disabled={isReadOnly || mode === 'edit' || allowedTypes.length <= 1}
                onChange={(e) => handleTypeChange(e.target.value as RateCardType)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100"
              >
                {allowedTypes.includes('CLIENT') && <option value="CLIENT">CLIENT</option>}
                {allowedTypes.includes('VENDOR') && <option value="VENDOR">VENDOR</option>}
                {allowedTypes.includes('SUB_VENDOR') && (
                  <option value="SUB_VENDOR">SUB_VENDOR</option>
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                {type === 'CLIENT'
                  ? 'Client Party *'
                  : type === 'VENDOR'
                  ? 'Vendor Party *'
                  : 'Sub-vendor Party *'}
              </label>
              <select
                value={partyId}
                disabled={isReadOnly || mode === 'edit'}
                onChange={(e) => handlePartyChange(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100"
              >
                <option value="">Select party…</option>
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
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Effective From *
              </label>
              <input
                type="date"
                disabled={isReadOnly}
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Effective To (optional)
              </label>
              <input
                type="date"
                disabled={isReadOnly}
                value={effectiveTo}
                onChange={(e) => setEffectiveTo(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Version</label>
              <input
                type="text"
                disabled
                value={`v${version}`}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm font-mono text-slate-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Remarks</label>
              <input
                type="text"
                disabled={isReadOnly}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Notes or revision summary"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
              />
            </div>

            <div className="lg:col-span-4">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Applicable Client(s) *
              </label>
              <div className="flex flex-wrap gap-2">
                {clients.map((c) => {
                  const selected = clientIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      disabled={isReadOnly || (type === 'CLIENT' && c.id === partyId)}
                      onClick={() =>
                        setClientIds((prev) =>
                          prev.includes(c.id)
                            ? prev.filter((id) => id !== c.id)
                            : [...prev, c.id]
                        )
                      }
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                        selected
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      } disabled:opacity-70`}
                    >
                      {c.name} ({c.code})
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Section 2: Cab Billing Model, Pricing Mode & Clubbing Rule */}
          <div className="border-t border-slate-200 pt-5 space-y-4">
            <div className="rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-xs font-semibold text-slate-700">
                    Monthly Cab Billing Model
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Choose whether month-end cab statements use per-trip zone/slab rates or a monthly fixed cab package.
                  </p>
                </div>
                <div className="flex rounded-lg bg-slate-100 p-1">
                  {(
                    [
                      { id: 'PER_TRIP_ZONE', label: 'Per-Trip Zone / Slab' },
                      { id: 'MONTHLY_FIXED_PACKAGE', label: 'Monthly Fixed Cab Package' },
                    ] as const
                  ).map((bm) => (
                    <button
                      key={bm.id}
                      type="button"
                      disabled={isReadOnly}
                      onClick={() => setBillingModel(bm.id)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                        billingModel === bm.id
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {bm.label}
                    </button>
                  ))}
                </div>
              </div>

              {billingModel === 'MONTHLY_FIXED_PACKAGE' && (
                <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-5">
                  <label className="block text-xs font-medium text-slate-700">
                    Monthly Package Fee (₹/Cab)
                    <input
                      type="number"
                      min={0}
                      disabled={isReadOnly}
                      value={monthlyPackage.fee}
                      onChange={(e) =>
                        setMonthlyPackage((p) => ({ ...p, fee: Math.max(0, Number(e.target.value) || 0) }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums disabled:bg-slate-100"
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-700">
                    Min Guaranteed Km / Month
                    <input
                      type="number"
                      min={0}
                      disabled={isReadOnly}
                      value={monthlyPackage.minGuaranteedKm}
                      onChange={(e) =>
                        setMonthlyPackage((p) => ({
                          ...p,
                          minGuaranteedKm: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums disabled:bg-slate-100"
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-700">
                    Min Guaranteed Trips / Month
                    <input
                      type="number"
                      min={0}
                      disabled={isReadOnly}
                      value={monthlyPackage.minGuaranteedTrips}
                      onChange={(e) =>
                        setMonthlyPackage((p) => ({
                          ...p,
                          minGuaranteedTrips: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums disabled:bg-slate-100"
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-700">
                    Extra Km Rate (₹/km)
                    <input
                      type="number"
                      min={0}
                      disabled={isReadOnly}
                      value={monthlyPackage.extraPerKm}
                      onChange={(e) =>
                        setMonthlyPackage((p) => ({
                          ...p,
                          extraPerKm: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums disabled:bg-slate-100"
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-700">
                    Extra Trip Rate (₹/trip)
                    <input
                      type="number"
                      min={0}
                      disabled={isReadOnly}
                      value={monthlyPackage.extraPerTrip}
                      onChange={(e) =>
                        setMonthlyPackage((p) => ({
                          ...p,
                          extraPerTrip: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums disabled:bg-slate-100"
                    />
                  </label>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                    Pricing Mode
                  </h3>
                </div>
                <div className="flex gap-2">
                  {(
                    [
                      { id: 'ZONE_FIXED', label: 'Zone Fixed Per-Trip' },
                      { id: 'DISTANCE_SLAB', label: 'Distance-Slab Mode' },
                    ] as const
                  ).map((pm) => (
                    <button
                      key={pm.id}
                      type="button"
                      disabled={isReadOnly}
                      onClick={() => setPricingMode(pm.id)}
                      className={`flex-1 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                        pricingMode === pm.id
                          ? 'border-teal-600 bg-teal-50 text-teal-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {pm.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500">
                  {pricingMode === 'ZONE_FIXED'
                    ? 'Trips are priced directly from Zone / Site-Zone + Vehicle Type + Trip Type.'
                    : 'Base trip rate is resolved from distance brackets below (+ extra/km), while Zone slabs supply guard/night/waiting surcharges.'}
                </p>
              </div>

            <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                Clubbed-Trip &amp; Guard Billing Rule
              </h3>
              <select
                disabled={isReadOnly}
                value={clubbingMode}
                onChange={(e) => setClubbingMode(e.target.value as ClubbingRuleMode)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium disabled:bg-slate-100"
              >
                <option value="EACH_EMPLOYEE_ZONE">
                  (a) Each employee billed individually at zone rate
                </option>
                <option value="HIGHEST_ZONE_ONCE">
                  (b) Entire clubbed route billed once at highest zone rate
                </option>
                <option value="FLAT_CLUBBED_ROUTE">
                  (c) Entire clubbed route billed at flat clubbed route rate
                </option>
              </select>

              {clubbingMode === 'FLAT_CLUBBED_ROUTE' && (
                <div className="flex items-center gap-2 pt-1">
                  <label className="text-xs text-slate-600 whitespace-nowrap">
                    Flat Clubbed Route Rate (₹):
                  </label>
                  <input
                    type="number"
                    min={0}
                    disabled={isReadOnly}
                    value={flatClubbedRate}
                    onChange={(e) => setFlatClubbedRate(Number(e.target.value) || 0)}
                    className="w-36 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums disabled:bg-slate-100"
                  />
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <label className="text-xs text-slate-600 whitespace-nowrap">
                  Guard Charge Basis:
                </label>
                <select
                  disabled={isReadOnly}
                  value={guardBillingBasis}
                  onChange={(e) =>
                    setGuardBillingBasis(e.target.value as 'PER_ROUTE' | 'PER_GUARD')
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium disabled:bg-slate-100"
                >
                  <option value="PER_ROUTE">Per Guard Route (once per route)</option>
                  <option value="PER_GUARD">Per Guard Assigned (max 1 per clubbed route)</option>
                </select>
              </div>
            </div>
            </div>
          </div>

          {/* Optional Distance Slabs */}
          {pricingMode === 'DISTANCE_SLAB' && (
            <div className="rounded-xl border border-teal-200 bg-teal-50/30 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Distance-Slab Brackets
                  </h3>
                  <p className="text-xs text-slate-500">
                    Configure fixed trip rates by km bracket plus extra rate per km beyond last
                    slab.
                  </p>
                </div>
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={addDistanceSlab}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Distance Slab
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {distanceSlabs.map((ds, idx) => (
                  <div
                    key={ds.id}
                    className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-white p-2.5 sm:grid-cols-6 items-center"
                  >
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={ds.label}
                      onChange={(e) =>
                        setDistanceSlabs((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, label: e.target.value } : row))
                        )
                      }
                      placeholder="Slab label"
                      className="rounded border border-slate-300 px-2 py-1 text-xs sm:col-span-2"
                    />
                    <div className="flex items-center gap-1 text-xs">
                      <span className="text-slate-400">Min</span>
                      <input
                        type="number"
                        min={0}
                        disabled={isReadOnly}
                        value={ds.minKm}
                        onChange={(e) =>
                          setDistanceSlabs((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, minKm: Number(e.target.value) || 0 } : row
                            )
                          )
                        }
                        className="w-full rounded border border-slate-300 px-2 py-1 text-xs tabular-nums"
                      />
                    </div>
                    <div className="flex items-center gap-1 text-xs">
                      <span className="text-slate-400">Max</span>
                      <input
                        type="number"
                        min={0}
                        disabled={isReadOnly}
                        value={ds.maxKm}
                        onChange={(e) =>
                          setDistanceSlabs((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, maxKm: Number(e.target.value) || 0 } : row
                            )
                          )
                        }
                        className="w-full rounded border border-slate-300 px-2 py-1 text-xs tabular-nums"
                      />
                    </div>
                    <div className="flex items-center gap-1 text-xs">
                      <span className="text-slate-400">₹</span>
                      <input
                        type="number"
                        min={0}
                        disabled={isReadOnly}
                        value={ds.rate}
                        onChange={(e) =>
                          setDistanceSlabs((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, rate: Number(e.target.value) || 0 } : row
                            )
                          )
                        }
                        className="w-full rounded border border-slate-300 px-2 py-1 text-xs tabular-nums"
                      />
                    </div>
                    <div className="flex items-center justify-end gap-1">
                      <select
                        disabled={isReadOnly}
                        value={ds.vehicleTypeId || ''}
                        onChange={(e) =>
                          setDistanceSlabs((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, vehicleTypeId: e.target.value } : row
                            )
                          )
                        }
                        className="w-full rounded border border-slate-300 px-1.5 py-1 text-[11px]"
                      >
                        <option value="">All Vehicles</option>
                        {vehicleTypes.map((vt) => (
                          <option key={vt.id} value={vt.id}>
                            {vt.code}
                          </option>
                        ))}
                      </select>
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() =>
                            setDistanceSlabs((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center gap-3 pt-1">
                <label className="text-xs font-medium text-slate-700">
                  Extra per km beyond last slab (₹/km):
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={isReadOnly}
                  value={extraPerKm}
                  onChange={(e) => setExtraPerKm(Number(e.target.value) || 0)}
                  className="w-28 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
            </div>
          )}

          {/* Section 3: Rate Slab Lines Grid */}
          <div className="border-t border-slate-200 pt-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Zone-Wise Rate Slabs ({slabs.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Fixed per-trip rates, guard route charge, night surcharge, waiting after free minutes, toll,
                  and minimum trips guarantee.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadSlabTemplate}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Template
                </button>
                {slabs.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportCurrentSlabs}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Slabs
                  </button>
                )}
                {!isReadOnly && (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={handleExcelFileSelected}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Upload Excel
                    </button>
                    <button
                      type="button"
                      onClick={() => setCopyOpen(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy Card (+/- %)
                    </button>
                    <button
                      type="button"
                      onClick={addSlabRow}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Slab Row
                    </button>
                  </>
                )}
              </div>
            </div>

            {excelErrors.length > 0 && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4" />
                  Excel Validation Issues ({excelErrors.length})
                </div>
                <ul className="list-disc pl-5 space-y-0.5 max-h-28 overflow-y-auto">
                  {excelErrors.slice(0, 15).map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
                    <th className="py-2.5 pl-3 pr-2 min-w-[140px]">Zone</th>
                    <th className="px-2 py-2.5 min-w-[120px]">Site (opt)</th>
                    <th className="px-2 py-2.5 min-w-[120px]">Vehicle</th>
                    <th className="px-2 py-2.5 min-w-[92px]">Trip</th>
                    <th className="px-2 py-2.5 min-w-[84px]">Shift</th>
                    <th className="px-2 py-2.5 min-w-[84px]">Rate (₹)</th>
                    <th className="px-2 py-2.5 min-w-[82px]">Guard (₹/rte)</th>
                    <th className="px-2 py-2.5 min-w-[74px]">Night</th>
                    <th className="px-2 py-2.5 min-w-[70px]">Free Min</th>
                    <th className="px-2 py-2.5 min-w-[78px]">Wait/15m</th>
                    <th className="px-2 py-2.5 min-w-[96px]">Toll</th>
                    <th className="px-2 py-2.5 min-w-[70px]">Min Trips</th>
                    {!isReadOnly && <th className="py-2.5 pl-2 pr-3 text-right">Del</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {slabs.length === 0 ? (
                    <tr>
                      <td colSpan={13} className="py-6 text-center text-slate-400">
                        No slab rows added yet. Add rows manually, upload Excel, or copy from another
                        card.
                      </td>
                    </tr>
                  ) : (
                    slabs.map((slab, idx) => (
                      <tr key={slab.id} className="hover:bg-slate-50/60">
                        <td className="py-2 pl-3 pr-2">
                          <select
                            disabled={isReadOnly}
                            value={slab.zoneId}
                            onChange={(e) => updateSlab(idx, 'zoneId', e.target.value)}
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs disabled:bg-slate-100"
                          >
                            <option value="">Zone…</option>
                            {(scopedZones.length > 0 ? scopedZones : zones).map((z) => (
                              <option key={z.id} value={z.id}>
                                {z.code} · {z.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          <select
                            disabled={isReadOnly}
                            value={slab.siteId || ''}
                            onChange={(e) => updateSlab(idx, 'siteId', e.target.value)}
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs disabled:bg-slate-100"
                          >
                            <option value="">All Sites</option>
                            {scopedSites.map((st) => (
                              <option key={st.id} value={st.id}>
                                {st.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          <select
                            disabled={isReadOnly}
                            value={slab.vehicleTypeId}
                            onChange={(e) => updateSlab(idx, 'vehicleTypeId', e.target.value)}
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs disabled:bg-slate-100"
                          >
                            <option value="">Vehicle…</option>
                            {vehicleTypes.map((vt) => (
                              <option key={vt.id} value={vt.id}>
                                {vt.code} · {vt.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          <select
                            disabled={isReadOnly}
                            value={slab.tripType}
                            onChange={(e) =>
                              updateSlab(idx, 'tripType', e.target.value as RateTripType)
                            }
                            className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-xs disabled:bg-slate-100"
                          >
                            <option value="BOTH">BOTH</option>
                            <option value="PICKUP">PICKUP</option>
                            <option value="DROP">DROP</option>
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          <select
                            disabled={isReadOnly}
                            value={slab.shiftType}
                            onChange={(e) =>
                              updateSlab(idx, 'shiftType', e.target.value as RateShiftType)
                            }
                            className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-xs disabled:bg-slate-100"
                          >
                            <option value="ALL">ALL</option>
                            <option value="DAY">DAY</option>
                            <option value="NIGHT">NIGHT</option>
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            disabled={isReadOnly}
                            value={slab.rate}
                            onChange={(e) => updateSlab(idx, 'rate', Number(e.target.value) || 0)}
                            className="w-full rounded border border-slate-300 px-2 py-1 text-xs tabular-nums disabled:bg-slate-100"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            disabled={isReadOnly}
                            value={slab.escort}
                            onChange={(e) =>
                              updateSlab(idx, 'escort', Number(e.target.value) || 0)
                            }
                            className="w-full rounded border border-slate-300 px-2 py-1 text-xs tabular-nums disabled:bg-slate-100"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            disabled={isReadOnly}
                            value={slab.night}
                            onChange={(e) => updateSlab(idx, 'night', Number(e.target.value) || 0)}
                            className="w-full rounded border border-slate-300 px-2 py-1 text-xs tabular-nums disabled:bg-slate-100"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            disabled={isReadOnly}
                            value={slab.waitingFreeMin}
                            onChange={(e) =>
                              updateSlab(idx, 'waitingFreeMin', Number(e.target.value) || 0)
                            }
                            className="w-full rounded border border-slate-300 px-2 py-1 text-xs tabular-nums disabled:bg-slate-100"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            disabled={isReadOnly}
                            value={slab.waiting}
                            onChange={(e) =>
                              updateSlab(idx, 'waiting', Number(e.target.value) || 0)
                            }
                            className="w-full rounded border border-slate-300 px-2 py-1 text-xs tabular-nums disabled:bg-slate-100"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <select
                            disabled={isReadOnly}
                            value={slab.tollMode}
                            onChange={(e) =>
                              updateSlab(idx, 'tollMode', e.target.value as TollMode)
                            }
                            className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-xs disabled:bg-slate-100"
                          >
                            <option value="ACTUAL">Actual</option>
                            <option value="INCLUDED">Included</option>
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            disabled={isReadOnly}
                            value={slab.minTripsGuarantee ?? 0}
                            onChange={(e) =>
                              updateSlab(idx, 'minTripsGuarantee', Number(e.target.value) || 0)
                            }
                            className="w-full rounded border border-slate-300 px-2 py-1 text-xs tabular-nums disabled:bg-slate-100"
                          />
                        </td>
                        {!isReadOnly && (
                          <td className="py-2 pl-2 pr-3 text-right">
                            <button
                              type="button"
                              onClick={() => removeSlab(idx)}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                              aria-label="Remove slab row"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 4: Penalties / Deductions */}
          <div className="border-t border-slate-200 pt-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  SLA Penalties &amp; Deductions
                </h3>
                <p className="text-xs text-slate-500">
                  Configure deductions for driver no-shows, late arrivals, and vehicle mismatches.
                </p>
              </div>
              {!isReadOnly && (
                <button
                  type="button"
                  onClick={addPenaltyRule}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Penalty
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {penalties.map((pen, idx) => (
                <div
                  key={pen.id}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <select
                      disabled={isReadOnly}
                      value={pen.type}
                      onChange={(e) =>
                        setPenalties((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? { ...row, type: e.target.value as PenaltyRuleType }
                              : row
                          )
                        )
                      }
                      className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium"
                    >
                      <option value="NO_SHOW_DRIVER">Driver No-Show</option>
                      <option value="LATE_ARRIVAL">Late Arrival</option>
                      <option value="VEHICLE_MISMATCH">Vehicle Mismatch</option>
                      <option value="CUSTOM">Custom Deduction</option>
                    </select>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={() =>
                          setPenalties((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="rounded p-1 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={pen.label}
                    onChange={(e) =>
                      setPenalties((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, label: e.target.value } : row))
                      )
                    }
                    placeholder="Description"
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  />

                  <div className="flex items-center gap-2">
                    {pen.type === 'LATE_ARRIVAL' && (
                      <div className="flex items-center gap-1 text-[11px]">
                        <span className="text-slate-500">&gt;</span>
                        <input
                          type="number"
                          min={1}
                          disabled={isReadOnly}
                          value={pen.lateThresholdMin ?? 15}
                          onChange={(e) =>
                            setPenalties((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, lateThresholdMin: Number(e.target.value) || 0 }
                                  : row
                              )
                            )
                          }
                          className="w-12 rounded border border-slate-300 bg-white px-1.5 py-1 text-xs tabular-nums"
                        />
                        <span className="text-slate-500">m</span>
                      </div>
                    )}

                    <select
                      disabled={isReadOnly}
                      value={pen.mode}
                      onChange={(e) =>
                        setPenalties((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? { ...row, mode: e.target.value as PenaltyCalcMode }
                              : row
                          )
                        )
                      }
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      <option value="AMOUNT">₹ Fixed</option>
                      <option value="PERCENTAGE">% Trip</option>
                    </select>

                    <input
                      type="number"
                      min={0}
                      disabled={isReadOnly}
                      value={pen.value}
                      onChange={(e) =>
                        setPenalties((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, value: Number(e.target.value) || 0 } : row
                          )
                        )
                      }
                      className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-xs tabular-nums"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Footer Buttons */}
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {isReadOnly ? 'Close' : 'Cancel'}
            </button>
            {!isReadOnly && (
              <>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSave('Draft')}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSave('Active')}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {submitting ? 'Activating…' : 'Save & Activate'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <CopyRateCardModal
        isOpen={copyOpen}
        sourceCards={allCards}
        partyLabelMap={partyLabelMap}
        onApplyCopy={({ sourceCard, upliftPct, slabs: copiedSlabs, distanceSlabs: copiedDist, extraPerKm: copiedExtra }) => {
          setSlabs(copiedSlabs);
          if (copiedDist.length > 0) setDistanceSlabs(copiedDist);
          setExtraPerKm(copiedExtra);
          setClubbingMode(sourceCard.clubbingRule?.mode ?? 'HIGHEST_ZONE_ONCE');
          setFlatClubbedRate(sourceCard.clubbingRule?.flatClubbedRate ?? 0);
          setBillingModel(sourceCard.billingModel ?? 'PER_TRIP_ZONE');
          if (sourceCard.monthlyPackage) {
            setMonthlyPackage({ ...sourceCard.monthlyPackage });
          }
          setPenalties((sourceCard.penalties ?? []).map((p) => ({ ...p })));
          showToast({
            variant: 'success',
            title: `Copied ${copiedSlabs.length} slabs (${upliftPct >= 0 ? `+${upliftPct}%` : `${upliftPct}%`})`,
          });
        }}
        onClose={() => setCopyOpen(false)}
      />
    </div>
  );
};
