import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { buildCreateAuditFields, buildUpdateAuditFields, writeAuditLog } from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { listShifts, listVehicleTypes } from './masters.service';
import { listScopedClientsSitesZones } from './vendors.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../types/auth';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../types/masters';
import type {
  DistanceSlabLine,
  MonthlyFixedPackageConfig,
  RateBillingModel,
  RateCardRecord,
  RateCardStatus,
  RateCardType,
  RateClubbingRule,
  RatePenaltyRule,
  RatePricingMode,
  RateShiftType,
  RateSlabLine,
  RateTripType,
  TollMode,
} from '../types/rateCard';

function makeDocId(prefix: string, seed: string): string {
  const clean = seed
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 32);
  return `${prefix}_${clean || 'rc'}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 5)}`;
}

export function subtractOneDayIso(dateIso: string): string {
  const parsed = new Date(`${dateIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return dateIso;
  parsed.setUTCDate(parsed.getUTCDate() - 1);
  return parsed.toISOString().slice(0, 10);
}

export async function listScopedRateCards(currentUser: UserRecord): Promise<RateCardRecord[]> {
  try {
    if (currentUser.orgType === 'platform') {
      const q = query(collection(db, 'rateCards'), where('isDeleted', '==', false), limit(300));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as RateCardRecord);
    }

    if (currentUser.orgType === 'client') {
      const q = query(
        collection(db, 'rateCards'),
        where('type', '==', 'CLIENT'),
        where('clientIds', 'array-contains', currentUser.orgId),
        limit(150)
      );
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => d.data() as RateCardRecord)
        .filter((rc) => !rc.isDeleted);
    }

    if (currentUser.orgType === 'vendor') {
      const [ownVendorSnap, subVendorSnap, attachCabSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'rateCards'),
            where('type', '==', 'VENDOR'),
            where('partyId', '==', currentUser.orgId),
            limit(150)
          )
        ),
        getDocs(
          query(
            collection(db, 'rateCards'),
            where('type', '==', 'SUB_VENDOR'),
            where('parentVendorId', '==', currentUser.orgId),
            limit(200)
          )
        ),
        getDocs(
          query(
            collection(db, 'rateCards'),
            where('type', '==', 'ATTACH_CAB'),
            where('parentVendorId', '==', currentUser.orgId),
            limit(200)
          )
        ),
      ]);
      const merged = new Map<string, RateCardRecord>();
      for (const snap of [ownVendorSnap, subVendorSnap, attachCabSnap]) {
        snap.forEach((d) => {
          const rc = d.data() as RateCardRecord;
          if (!rc.isDeleted) merged.set(rc.id, rc);
        });
      }
      return Array.from(merged.values());
    }

    if (currentUser.orgType === 'subvendor') {
      const q = query(
        collection(db, 'rateCards'),
        where('type', '==', 'SUB_VENDOR'),
        where('partyId', '==', currentUser.orgId),
        limit(150)
      );
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => d.data() as RateCardRecord)
        .filter((rc) => !rc.isDeleted);
    }

    return [];
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'rateCards');
  }
}

export async function listRateCardMasters(
  currentUser: UserRecord,
  vendors: VendorRecord[]
): Promise<{
  clients: ClientRecord[];
  sites: SiteRecord[];
  zones: ZoneRecord[];
  shifts: ShiftRecord[];
  vehicleTypes: VehicleTypeRecord[];
}> {
  const [{ clients, sites, zones }, vehicleTypes] = await Promise.all([
    listScopedClientsSitesZones(currentUser, vendors),
    listVehicleTypes(),
  ]);

  let shifts: ShiftRecord[] = [];
  if (currentUser.orgType === 'platform' || currentUser.orgType === 'client') {
    shifts = await listShifts(currentUser);
  } else if (clients.length > 0) {
    try {
      const shiftSnaps = await Promise.all(
        clients.slice(0, 30).map((c) =>
          getDocs(query(collection(db, 'shifts'), where('clientId', '==', c.id), limit(100)))
        )
      );
      shifts = shiftSnaps
        .flatMap((snap) => snap.docs.map((d) => d.data() as ShiftRecord))
        .filter((s) => !s.isDeleted);
    } catch {
      shifts = [];
    }
  }

  return { clients, sites, zones, shifts, vehicleTypes };
}

export interface RateCardInput {
  seriesId?: string;
  name: string;
  type: RateCardType;
  partyId: string;
  parentVendorId: string | null;
  clientIds: string[];
  version: number;
  effectiveFrom: string;
  effectiveTo?: string;
  status: RateCardStatus;
  remarks?: string;
  billingModel?: RateBillingModel;
  monthlyPackage?: MonthlyFixedPackageConfig | null;
  pricingMode: RatePricingMode;
  distanceSlabs: DistanceSlabLine[];
  extraPerKm: number;
  clubbingRule: RateClubbingRule;
  guardBillingBasis?: 'PER_ROUTE' | 'PER_GUARD';
  slabs: RateSlabLine[];
  penalties: RatePenaltyRule[];
}

function findActiveCardsToExpire(
  allCards: RateCardRecord[],
  excludeId: string | undefined,
  seriesId: string,
  type: RateCardType,
  partyId: string
): RateCardRecord[] {
  return allCards.filter((rc) => {
    if (rc.isDeleted) return false;
    if (excludeId && rc.id === excludeId) return false;
    if (rc.status !== 'Active' && rc.status !== 'active') return false;
    if (rc.seriesId && rc.seriesId === seriesId) return true;
    return !rc.seriesId && rc.type === type && rc.partyId === partyId;
  });
}

export async function saveRateCard(
  actorUid: string,
  input: RateCardInput,
  allCards: RateCardRecord[],
  editingDraft?: RateCardRecord | null
): Promise<RateCardRecord> {
  if (editingDraft && editingDraft.status !== 'Draft') {
    throw new Error('Active or Expired rate cards are immutable. Create a new version instead.');
  }

  const batch = writeBatch(db);
  const id = editingDraft ? editingDraft.id : makeDocId('rc', `${input.type}_${input.partyId}`);
  const seriesId =
    input.seriesId ||
    editingDraft?.seriesId ||
    makeDocId('rcs', `${input.type}_${input.partyId}`);

  // If activating, auto-expire previous active version(s) in the series the day before effectiveFrom
  if (input.status === 'Active') {
    const toExpire = findActiveCardsToExpire(
      allCards,
      id,
      seriesId,
      input.type,
      input.partyId
    );
    const expireDate = subtractOneDayIso(input.effectiveFrom);
    for (const prev of toExpire) {
      batch.update(doc(db, 'rateCards', prev.id), {
        status: 'Expired',
        effectiveTo: expireDate,
        isActive: false,
        ...buildUpdateAuditFields(actorUid),
      });
    }
  }

  const cleanSlabs = input.slabs.slice(0, 500).map((s) => ({
    id: s.id || makeDocId('slb', s.zoneId),
    zoneId: s.zoneId,
    siteId: s.siteId || '',
    vehicleTypeId: s.vehicleTypeId,
    tripType: s.tripType,
    shiftType: s.shiftType || 'ALL',
    rate: Math.max(0, Number(s.rate) || 0),
    escort: Math.max(0, Number(s.escort) || 0),
    night: Math.max(0, Number(s.night) || 0),
    waitingFreeMin: Math.max(0, Number(s.waitingFreeMin) || 0),
    waiting: Math.max(0, Number(s.waiting) || 0),
    tollMode: s.tollMode || 'ACTUAL',
    toll: Math.max(0, Number(s.toll) || 0),
    minTripsGuarantee: s.minTripsGuarantee ? Math.max(0, Number(s.minTripsGuarantee)) : 0,
  }));

  const cleanDistSlabs = input.distanceSlabs.slice(0, 50).map((d, idx) => {
    const hasGuard =
      d.guardCharge !== undefined &&
      d.guardCharge !== null &&
      String(d.guardCharge).trim() !== '' &&
      Number.isFinite(Number(d.guardCharge));
    return {
      id: d.id || `d_${idx + 1}`,
      zoneId: d.zoneId || '',
      label: (d.label || `Slab ${idx + 1}`).trim().slice(0, 60),
      minKm: Math.max(0, Number(d.minKm) || 0),
      maxKm: Math.max(0, Number(d.maxKm) || 0),
      vehicleTypeId: d.vehicleTypeId || '',
      rate: Math.max(0, Number(d.rate) || 0),
      ...(hasGuard ? { guardCharge: Math.max(0, Number(d.guardCharge)) } : {}),
    };
  });

  const cleanPenalties = input.penalties.slice(0, 50).map((p, idx) => ({
    id: p.id || `pen_${idx + 1}`,
    type: p.type,
    label: (p.label || p.type).trim().slice(0, 100),
    lateThresholdMin: p.lateThresholdMin ? Math.max(0, Number(p.lateThresholdMin)) : 0,
    mode: p.mode,
    value: Math.max(0, Number(p.value) || 0),
  }));

  const billingModel: RateBillingModel =
    input.billingModel === 'MONTHLY_FIXED_PACKAGE' ? 'MONTHLY_FIXED_PACKAGE' : 'PER_TRIP_ZONE';
  const cleanMonthlyPackage: MonthlyFixedPackageConfig | null =
    billingModel === 'MONTHLY_FIXED_PACKAGE' && input.monthlyPackage
      ? {
          fee: Math.max(0, Number(input.monthlyPackage.fee) || 0),
          minGuaranteedKm: Math.max(0, Number(input.monthlyPackage.minGuaranteedKm) || 0),
          minGuaranteedTrips: Math.max(0, Number(input.monthlyPackage.minGuaranteedTrips) || 0),
          extraPerKm: Math.max(0, Number(input.monthlyPackage.extraPerKm) || 0),
          extraPerTrip: Math.max(0, Number(input.monthlyPackage.extraPerTrip) || 0),
        }
      : null;

  const baseBody = {
    seriesId,
    name: input.name.trim().slice(0, 120),
    type: input.type,
    partyId: input.partyId,
    parentVendorId:
      input.type === 'SUB_VENDOR' || input.type === 'ATTACH_CAB'
        ? input.parentVendorId
        : null,
    clientIds: Array.from(new Set(input.clientIds)).slice(0, 100),
    version: Math.max(1, Number(input.version) || 1),
    effectiveFrom: input.effectiveFrom,
    effectiveTo: (input.effectiveTo ?? '').trim(),
    status: input.status,
    remarks: (input.remarks ?? '').trim().slice(0, 500),
    billingModel,
    monthlyPackage: cleanMonthlyPackage,
    pricingMode: input.pricingMode,
    distanceSlabs: cleanDistSlabs,
    extraPerKm: Math.max(0, Number(input.extraPerKm) || 0),
    clubbingRule: {
      mode: input.clubbingRule.mode,
      flatClubbedRate: Math.max(0, Number(input.clubbingRule.flatClubbedRate) || 0),
      guardChargeOnlyIfBoarded: input.clubbingRule.guardChargeOnlyIfBoarded !== false,
    },
    guardBillingBasis: input.guardBillingBasis ?? 'PER_ROUTE',
    slabs: cleanSlabs,
    penalties: cleanPenalties,
  };

  try {
    if (editingDraft) {
      batch.update(doc(db, 'rateCards', id), {
        ...baseBody,
        isActive: input.status === 'Active',
        ...buildUpdateAuditFields(actorUid),
      });
    } else {
      batch.set(doc(db, 'rateCards', id), {
        id,
        ...baseBody,
        ...buildCreateAuditFields(actorUid),
        isActive: input.status === 'Active',
      });
    }

    await batch.commit();
    await writeAuditLog({
      userId: actorUid,
      action:
        input.status === 'Active'
          ? 'RATE_CARD_ACTIVATED'
          : editingDraft
          ? 'RATE_CARD_DRAFT_UPDATED'
          : 'RATE_CARD_DRAFT_CREATED',
      entity: 'rateCards',
      entityId: id,
      after: {
        name: baseBody.name,
        type: baseBody.type,
        partyId: baseBody.partyId,
        version: baseBody.version,
        status: baseBody.status,
      },
    });

    return {
      id,
      ...baseBody,
      isActive: input.status === 'Active',
      isDeleted: false,
      createdBy: editingDraft?.createdBy ?? actorUid,
      updatedBy: actorUid,
      createdAt: editingDraft?.createdAt ?? null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `rateCards/${id}`);
  }
}

export async function createNewVersionDraft(
  actorUid: string,
  sourceCard: RateCardRecord,
  allCards: RateCardRecord[]
): Promise<RateCardRecord> {
  const seriesId =
    sourceCard.seriesId || makeDocId('rcs', `${sourceCard.type}_${sourceCard.partyId}`);
  const seriesCards = allCards.filter(
    (c) =>
      !c.isDeleted &&
      ((c.seriesId && c.seriesId === sourceCard.seriesId) ||
        (c.type === sourceCard.type && c.partyId === sourceCard.partyId))
  );
  const nextVersion =
    seriesCards.reduce((max, c) => Math.max(max, Number(c.version) || 1), 0) + 1;
  const todayIso = new Date().toISOString().slice(0, 10);

  return saveRateCard(
    actorUid,
    {
      seriesId,
      name: sourceCard.name,
      type: sourceCard.type,
      partyId: sourceCard.partyId,
      parentVendorId: sourceCard.parentVendorId ?? null,
      clientIds: sourceCard.clientIds || [],
      version: nextVersion,
      effectiveFrom: todayIso > sourceCard.effectiveFrom ? todayIso : sourceCard.effectiveFrom,
      effectiveTo: '',
      status: 'Draft',
      remarks: `Version ${nextVersion} cloned from v${sourceCard.version}`,
      billingModel: sourceCard.billingModel ?? 'PER_TRIP_ZONE',
      monthlyPackage: sourceCard.monthlyPackage ? { ...sourceCard.monthlyPackage } : null,
      pricingMode: sourceCard.pricingMode ?? 'ZONE_FIXED',
      distanceSlabs: (sourceCard.distanceSlabs ?? []).map((d) => ({ ...d })),
      extraPerKm: sourceCard.extraPerKm ?? 0,
      clubbingRule: sourceCard.clubbingRule ?? {
        mode: 'HIGHEST_ZONE_ONCE',
        flatClubbedRate: 0,
        guardChargeOnlyIfBoarded: true,
      },
      guardBillingBasis: sourceCard.guardBillingBasis ?? 'PER_ROUTE',
      slabs: (sourceCard.slabs ?? []).map((s) => ({
        ...s,
        id: makeDocId('slb', s.zoneId),
      })),
      penalties: (sourceCard.penalties ?? []).map((p) => ({ ...p })),
    },
    allCards
  );
}

export async function activateDraftRateCard(
  actorUid: string,
  draftCard: RateCardRecord,
  allCards: RateCardRecord[]
): Promise<void> {
  if (draftCard.status !== 'Draft') return;
  await saveRateCard(
    actorUid,
    {
      seriesId: draftCard.seriesId,
      name: draftCard.name,
      type: draftCard.type,
      partyId: draftCard.partyId,
      parentVendorId: draftCard.parentVendorId ?? null,
      clientIds: draftCard.clientIds || [],
      version: draftCard.version,
      effectiveFrom: draftCard.effectiveFrom,
      effectiveTo: draftCard.effectiveTo || '',
      status: 'Active',
      remarks: draftCard.remarks || '',
      billingModel: draftCard.billingModel ?? 'PER_TRIP_ZONE',
      monthlyPackage: draftCard.monthlyPackage ? { ...draftCard.monthlyPackage } : null,
      pricingMode: draftCard.pricingMode ?? 'ZONE_FIXED',
      distanceSlabs: draftCard.distanceSlabs ?? [],
      extraPerKm: draftCard.extraPerKm ?? 0,
      clubbingRule: draftCard.clubbingRule ?? {
        mode: 'HIGHEST_ZONE_ONCE',
        flatClubbedRate: 0,
        guardChargeOnlyIfBoarded: true,
      },
      guardBillingBasis: draftCard.guardBillingBasis ?? 'PER_ROUTE',
      slabs: draftCard.slabs ?? [],
      penalties: draftCard.penalties ?? [],
    },
    allCards,
    draftCard
  );
}

export function applyPercentageUplift(
  sourceSlabs: RateSlabLine[],
  sourceDistanceSlabs: DistanceSlabLine[],
  sourceExtraPerKm: number,
  upliftPct: number
): {
  slabs: RateSlabLine[];
  distanceSlabs: DistanceSlabLine[];
  extraPerKm: number;
} {
  const factor = Math.max(0, 1 + upliftPct / 100);
  const scale = (n: number) => Math.max(0, Math.round(n * factor));

  return {
    slabs: sourceSlabs.map((s) => ({
      ...s,
      id: makeDocId('slb', s.zoneId),
      rate: scale(s.rate),
      escort: scale(s.escort),
      night: scale(s.night),
      waiting: scale(s.waiting),
    })),
    distanceSlabs: sourceDistanceSlabs.map((d, idx) => ({
      ...d,
      id: `d_${idx + 1}`,
      rate: scale(d.rate),
      ...(typeof d.guardCharge === 'number' && Number.isFinite(d.guardCharge)
        ? { guardCharge: scale(d.guardCharge) }
        : {}),
    })),
    extraPerKm: scale(sourceExtraPerKm),
  };
}

export interface SlabExcelValidationResult {
  validSlabs: RateSlabLine[];
  errors: string[];
}

export function parseAndValidateRateSlabExcel(
  rows: Record<string, unknown>[],
  zones: ZoneRecord[],
  vehicleTypes: VehicleTypeRecord[],
  sites: SiteRecord[]
): SlabExcelValidationResult {
  const validSlabs: RateSlabLine[] = [];
  const errors: string[] = [];
  const seenKeys = new Set<string>();

  rows.forEach((row, index) => {
    const rowNum = index + 2;
    const zoneCode = String(row['Zone Code'] ?? row['zoneCode'] ?? '').trim().toUpperCase();
    const siteName = String(row['Site Name'] ?? row['siteName'] ?? '').trim();
    const vtCode = String(row['Vehicle Type Code'] ?? row['vehicleTypeCode'] ?? '')
      .trim()
      .toUpperCase();
    const rawTripType = String(row['Trip Type'] ?? 'BOTH').trim().toUpperCase();
    const rawShiftType = String(row['Shift Type'] ?? 'ALL').trim().toUpperCase();
    const rate = Number(row['Fixed Rate'] ?? row['rate'] ?? NaN);

    if (!zoneCode) {
      errors.push(`Row ${rowNum}: Missing Zone Code.`);
      return;
    }

    const matchedZone = zones.find((z) => z.code.toUpperCase() === zoneCode);
    if (!matchedZone) {
      errors.push(`Row ${rowNum}: Unknown Zone Code "${zoneCode}".`);
      return;
    }

    if (!vtCode) {
      errors.push(`Row ${rowNum}: Missing Vehicle Type Code.`);
      return;
    }

    const matchedVt = vehicleTypes.find((vt) => vt.code.toUpperCase() === vtCode);
    if (!matchedVt) {
      errors.push(`Row ${rowNum}: Unknown Vehicle Type Code "${vtCode}".`);
      return;
    }

    let matchedSiteId = '';
    if (siteName) {
      const site = sites.find(
        (s) =>
          s.clientId === matchedZone.clientId &&
          s.name.toLowerCase() === siteName.toLowerCase()
      );
      if (!site) {
        errors.push(`Row ${rowNum}: Unknown Site "${siteName}" for client.`);
        return;
      }
      matchedSiteId = site.id;
    }

    if (rawTripType && !['PICKUP', 'DROP', 'BOTH'].includes(rawTripType)) {
      errors.push(`Row ${rowNum}: Invalid Trip Type "${rawTripType}" (use PICKUP, DROP, or BOTH).`);
      return;
    }
    const tripType: RateTripType =
      rawTripType === 'PICKUP' || rawTripType === 'DROP' || rawTripType === 'BOTH'
        ? rawTripType
        : 'BOTH';

    if (rawShiftType && !['DAY', 'NIGHT', 'ALL'].includes(rawShiftType)) {
      errors.push(`Row ${rowNum}: Invalid Shift Type "${rawShiftType}" (use DAY, NIGHT, or ALL).`);
      return;
    }
    const shiftType: RateShiftType =
      rawShiftType === 'DAY' || rawShiftType === 'NIGHT' || rawShiftType === 'ALL'
        ? rawShiftType
        : 'ALL';

    if (Number.isNaN(rate) || rate < 0) {
      errors.push(`Row ${rowNum}: Invalid or missing Fixed Rate.`);
      return;
    }

    const dedupKey = `${matchedZone.id}|${matchedSiteId}|${matchedVt.id}|${tripType}|${shiftType}`;
    if (seenKeys.has(dedupKey)) {
      errors.push(
        `Row ${rowNum}: Duplicate row (${zoneCode}, ${vtCode}, ${tripType}, ${shiftType}${
          siteName ? `, ${siteName}` : ''
        }).`
      );
      return;
    }
    seenKeys.add(dedupKey);

    const rawToll = String(row['Toll Mode'] ?? 'ACTUAL').trim().toUpperCase();
    const tollMode: TollMode = rawToll === 'INCLUDED' ? 'INCLUDED' : 'ACTUAL';

    validSlabs.push({
      id: makeDocId('slb', matchedZone.code),
      zoneId: matchedZone.id,
      siteId: matchedSiteId,
      vehicleTypeId: matchedVt.id,
      tripType,
      shiftType,
      rate,
      escort: Math.max(
        0,
        Number(
          row['Guard Route Charge'] ?? row['Guard Charge'] ?? row['Escort Charge'] ?? 0
        ) || 0
      ),
      night: Math.max(0, Number(row['Night Charge'] ?? 0) || 0),
      waitingFreeMin: Math.max(0, Number(row['Free Waiting Min'] ?? 15) || 0),
      waiting: Math.max(0, Number(row['Waiting / 15m'] ?? 0) || 0),
      tollMode,
      toll: Math.max(0, Number(row['Toll Cap'] ?? 0) || 0),
      minTripsGuarantee: Math.max(0, Number(row['Min Trips Guarantee'] ?? 0) || 0),
    });
  });

  return { validSlabs, errors };
}
