import type { GuardRulesConfig, RouteGuardInfo } from '../types/guard';
import type { ShiftRecord, ShiftTripType } from '../types/masters';
import type {
  ClubbingRuleMode,
  DistanceSlabLine,
  RateCardRecord,
  RateCardType,
  RatePenaltyRule,
  RateShiftType,
  RateSlabLine,
  RateTripType,
} from '../types/rateCard';

export interface RatePartyQuery {
  type: RateCardType;
  partyId: string;
  clientId?: string;
}

export interface RateResolveOptions {
  rateCards: RateCardRecord[];
  siteId?: string;
  distanceKm?: number;
  escortRequired?: boolean;
  waitingMinutes?: number;
  actualToll?: number;
}

export interface ResolvedRateResult {
  found: boolean;
  reason?: string;
  rateCardId?: string;
  rateCardName?: string;
  version?: number;
  pricingMode: 'ZONE_FIXED' | 'DISTANCE_SLAB';
  clubbingRule: {
    mode: ClubbingRuleMode;
    flatClubbedRate: number;
  };
  baseRate: number;
  guardCharge: number;
  escortCharge: number;
  nightCharge: number;
  waitingCharge: number;
  tollCharge: number;
  totalTripRate: number;
  minTripsGuarantee?: number;
  matchedSlab?: RateSlabLine;
  guardBillingBasis?: 'PER_ROUTE' | 'PER_GUARD';
  penalties: RatePenaltyRule[];
}

function normalizeDateIso(tripDate: string | Date): string {
  if (tripDate instanceof Date) {
    return tripDate.toISOString().slice(0, 10);
  }
  return String(tripDate).slice(0, 10);
}

function resolveShiftType(shift?: ShiftRecord | RateShiftType | 'day' | 'night' | null): 'DAY' | 'NIGHT' {
  if (!shift) return 'DAY';
  if (typeof shift === 'string') {
    const up = shift.toUpperCase();
    return up === 'NIGHT' ? 'NIGHT' : 'DAY';
  }
  return shift.nightFlag ? 'NIGHT' : 'DAY';
}

function isCardEligibleOnDate(card: RateCardRecord, tripDateIso: string): boolean {
  if (card.isDeleted) return false;
  if (card.status === 'Draft') return false;
  if (!card.effectiveFrom || card.effectiveFrom > tripDateIso) return false;
  if (card.effectiveTo && card.effectiveTo.trim() !== '' && tripDateIso > card.effectiveTo) {
    return false;
  }
  return true;
}

function scoreSlabMatch(
  slab: RateSlabLine,
  zoneId: string,
  siteId: string | undefined,
  vehicleTypeId: string,
  tripType: RateTripType | ShiftTripType,
  shiftType: 'DAY' | 'NIGHT'
): number {
  if (slab.vehicleTypeId !== vehicleTypeId) return -1;

  // Zone / Site-Zone matching
  let specificity = 0;
  if (siteId && slab.siteId && slab.siteId === siteId && slab.zoneId === zoneId) {
    specificity += 100;
  } else if (!slab.siteId && slab.zoneId === zoneId) {
    specificity += 50;
  } else {
    return -1;
  }

  // Trip Type matching
  if (slab.tripType === tripType) {
    specificity += 20;
  } else if (slab.tripType === 'BOTH') {
    specificity += 10;
  } else {
    return -1;
  }

  // Shift Type matching
  if (slab.shiftType === shiftType) {
    specificity += 8;
  } else if (slab.shiftType === 'ALL') {
    specificity += 4;
  } else {
    return -1;
  }

  return specificity;
}

/**
 * Resolves the exact per-trip rate from the active/historical rate card valid on `tripDate`.
 */
export function getRate(
  party: RatePartyQuery,
  zone: string,
  vehicleType: string,
  tripType: RateTripType | ShiftTripType,
  shift: ShiftRecord | RateShiftType | 'day' | 'night' | null | undefined,
  tripDate: string | Date,
  options: RateResolveOptions
): ResolvedRateResult {
  const tripDateIso = normalizeDateIso(tripDate);
  const shiftKind = resolveShiftType(shift);

  const candidates = (options.rateCards || [])
    .filter((rc) => {
      if (rc.type !== party.type || rc.partyId !== party.partyId) return false;
      if (party.clientId && rc.clientIds?.length > 0 && !rc.clientIds.includes(party.clientId)) {
        return false;
      }
      return isCardEligibleOnDate(rc, tripDateIso);
    })
    .sort((a, b) => {
      const aActive = a.status === 'Active' || a.status === 'active' ? 1 : 0;
      const bActive = b.status === 'Active' || b.status === 'active' ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      return (b.version || 0) - (a.version || 0);
    });

  const activeCard = candidates[0];
  if (!activeCard) {
    return {
      found: false,
      reason: `No active ${party.type} rate card found for party on ${tripDateIso}.`,
      pricingMode: 'ZONE_FIXED',
      clubbingRule: { mode: 'HIGHEST_ZONE_ONCE', flatClubbedRate: 0 },
      baseRate: 0,
      guardCharge: 0,
      escortCharge: 0,
      nightCharge: 0,
      waitingCharge: 0,
      tollCharge: 0,
      totalTripRate: 0,
      penalties: [],
    };
  }

  const clubbingRule = {
    mode: activeCard.clubbingRule?.mode ?? ('HIGHEST_ZONE_ONCE' as ClubbingRuleMode),
    flatClubbedRate: Number(activeCard.clubbingRule?.flatClubbedRate ?? 0),
  };

  // Match best zone/site-zone slab first (also supplies escort/night/waiting/toll surcharges)
  let bestSlab: RateSlabLine | undefined;
  let bestScore = -1;
  for (const slab of activeCard.slabs || []) {
    const score = scoreSlabMatch(slab, zone, options.siteId, vehicleType, tripType, shiftKind);
    if (score > bestScore) {
      bestScore = score;
      bestSlab = slab;
    }
  }

  let baseRate = bestSlab ? Number(bestSlab.rate) || 0 : 0;
  let matchedDistSlab: DistanceSlabLine | undefined;
  const pricingMode = activeCard.pricingMode ?? 'ZONE_FIXED';

  if (pricingMode === 'DISTANCE_SLAB' && typeof options.distanceKm === 'number') {
    const allDistSlabs = activeCard.distanceSlabs || [];
    const zoneVehiclePool = allDistSlabs.filter(
      (ds) =>
        Boolean(zone) &&
        ds.zoneId === zone &&
        (!ds.vehicleTypeId || ds.vehicleTypeId === vehicleType)
    );
    const genericPool = allDistSlabs.filter(
      (ds) => !ds.zoneId && (!ds.vehicleTypeId || ds.vehicleTypeId === vehicleType)
    );
    const selectedPool = zoneVehiclePool.length > 0 ? zoneVehiclePool : genericPool;
    const exactVehPool = selectedPool.filter((ds) => ds.vehicleTypeId === vehicleType);
    const matchingDistSlabs = (exactVehPool.length > 0 ? exactVehPool : selectedPool).sort(
      (a, b) => a.minKm - b.minKm
    );

    if (matchingDistSlabs.length > 0) {
      const km = Math.max(0, options.distanceKm);
      const exactDistSlab = matchingDistSlabs.find((ds) => km >= ds.minKm && km <= ds.maxKm);
      if (exactDistSlab) {
        matchedDistSlab = exactDistSlab;
        baseRate = Number(exactDistSlab.rate) || 0;
      } else {
        const lastSlab = matchingDistSlabs[matchingDistSlabs.length - 1];
        if (km > lastSlab.maxKm) {
          matchedDistSlab = lastSlab;
          const extraKm = km - lastSlab.maxKm;
          const extraRate = Number(activeCard.extraPerKm ?? 0);
          baseRate = (Number(lastSlab.rate) || 0) + extraKm * extraRate;
        }
      }
    } else if (!bestSlab) {
      return {
        found: false,
        reason: 'No matching distance slab or fallback zone slab found.',
        rateCardId: activeCard.id,
        rateCardName: activeCard.name,
        version: activeCard.version,
        pricingMode,
        clubbingRule,
        baseRate: 0,
        guardCharge: 0,
        escortCharge: 0,
        nightCharge: 0,
        waitingCharge: 0,
        tollCharge: 0,
        totalTripRate: 0,
        penalties: activeCard.penalties ?? [],
      };
    }
  } else if (!bestSlab) {
    return {
      found: false,
      reason: `No slab matches zone=${zone}, vehicleType=${vehicleType}, tripType=${tripType}, shift=${shiftKind}.`,
      rateCardId: activeCard.id,
      rateCardName: activeCard.name,
      version: activeCard.version,
      pricingMode,
      clubbingRule,
      baseRate: 0,
      guardCharge: 0,
      escortCharge: 0,
      nightCharge: 0,
      waitingCharge: 0,
      tollCharge: 0,
      totalTripRate: 0,
      penalties: activeCard.penalties ?? [],
    };
  }

  const hasDistGuard =
    matchedDistSlab !== undefined &&
    typeof matchedDistSlab.guardCharge === 'number' &&
    Number.isFinite(matchedDistSlab.guardCharge) &&
    matchedDistSlab.guardCharge >= 0;
  const escortCharge = options.escortRequired
    ? hasDistGuard
      ? Number(matchedDistSlab!.guardCharge)
      : bestSlab
      ? Number(bestSlab.escort) || 0
      : 0
    : 0;
  const nightCharge = shiftKind === 'NIGHT' && bestSlab ? Number(bestSlab.night) || 0 : 0;

  let waitingCharge = 0;
  if (bestSlab && (options.waitingMinutes ?? 0) > (bestSlab.waitingFreeMin ?? 0)) {
    const billableMinutes = (options.waitingMinutes ?? 0) - (bestSlab.waitingFreeMin ?? 0);
    const blocksOf15 = Math.ceil(billableMinutes / 15);
    waitingCharge = blocksOf15 * (Number(bestSlab.waiting) || 0);
  }

  let tollCharge = 0;
  if (bestSlab && bestSlab.tollMode === 'ACTUAL') {
    tollCharge = Number(options.actualToll ?? bestSlab.toll ?? 0) || 0;
  }

  const totalTripRate = Number(
    (baseRate + escortCharge + nightCharge + waitingCharge + tollCharge).toFixed(2)
  );

  return {
    found: true,
    rateCardId: activeCard.id,
    rateCardName: activeCard.name,
    version: activeCard.version,
    pricingMode,
    clubbingRule,
    baseRate,
    guardCharge: escortCharge,
    escortCharge,
    nightCharge,
    waitingCharge,
    tollCharge,
    totalTripRate,
    minTripsGuarantee: bestSlab?.minTripsGuarantee,
    matchedSlab: bestSlab,
    guardBillingBasis: activeCard.guardBillingBasis ?? 'PER_ROUTE',
    penalties: activeCard.penalties ?? [],
  };
}

export interface ClubbedRateResolveParams {
  party: RatePartyQuery;
  isClubbed: boolean;
  primaryZoneId: string;
  zoneIds: string[];
  employeeStopZones?: string[]; // one zoneId per non-cancelled employee stop
  vehicleTypeId: string;
  tripType: RateTripType | ShiftTripType;
  shift?: ShiftRecord | RateShiftType | 'day' | 'night' | null;
  tripDate: string | Date;
  options: RateResolveOptions;
}

export interface ClubbedRateResolvedResult extends ResolvedRateResult {
  expiredCardOnly: boolean;
  zoneUsed: string;
  clubbingAppliedMode: ClubbingRuleMode;
}

export function hasOnlyExpiredRateCard(
  party: RatePartyQuery,
  tripDate: string | Date,
  rateCards: RateCardRecord[]
): boolean {
  const tripDateIso = normalizeDateIso(tripDate);
  const partyCards = (rateCards || []).filter((rc) => {
    if (rc.isDeleted || rc.status === 'Draft') return false;
    if (rc.type !== party.type || rc.partyId !== party.partyId) return false;
    if (party.clientId && rc.clientIds?.length > 0 && !rc.clientIds.includes(party.clientId)) {
      return false;
    }
    return true;
  });
  if (partyCards.length === 0) return false;
  const anyValidOnDate = partyCards.some((rc) => isCardEligibleOnDate(rc, tripDateIso));
  if (anyValidOnDate) return false;
  return partyCards.some(
    (rc) =>
      rc.status === 'Expired' ||
      (rc.effectiveTo && rc.effectiveTo.trim() !== '' && tripDateIso > rc.effectiveTo)
  );
}

/**
 * Evaluates a trip's base & surcharges using the active rate card's clubbed-trip pricing rule:
 * - EACH_EMPLOYEE_ZONE: sums the slab base rate across each active employee stop's zone
 * - HIGHEST_ZONE_ONCE: evaluates all route zones and picks the highest base rate slab
 * - FLAT_CLUBBED_ROUTE: applies clubbingRule.flatClubbedRate when clubbed
 */
export function resolvePartyTripRateWithClubbing(
  params: ClubbedRateResolveParams
): ClubbedRateResolvedResult {
  const {
    party,
    isClubbed,
    primaryZoneId,
    zoneIds,
    employeeStopZones,
    vehicleTypeId,
    tripType,
    shift,
    tripDate,
    options,
  } = params;

  const uniqueZones = Array.from(
    new Set([primaryZoneId, ...zoneIds].filter((z) => typeof z === 'string' && z.trim() !== ''))
  );
  const fallbackZone = uniqueZones[0] || '';

  const primaryRes = fallbackZone
    ? getRate(party, fallbackZone, vehicleTypeId, tripType, shift, tripDate, options)
    : getRate(party, '', vehicleTypeId, tripType, shift, tripDate, options);

  const expiredOnly = !primaryRes.found
    ? hasOnlyExpiredRateCard(party, tripDate, options.rateCards)
    : false;

  if (!isClubbed || uniqueZones.length === 0) {
    return {
      ...primaryRes,
      expiredCardOnly: expiredOnly,
      zoneUsed: fallbackZone,
      clubbingAppliedMode: primaryRes.clubbingRule.mode,
    };
  }

  // Inspect active card's clubbing mode
  const tripDateIso = normalizeDateIso(tripDate);
  const activeCard = (options.rateCards || [])
    .filter((rc) => {
      if (rc.type !== party.type || rc.partyId !== party.partyId) return false;
      if (party.clientId && rc.clientIds?.length > 0 && !rc.clientIds.includes(party.clientId)) {
        return false;
      }
      return isCardEligibleOnDate(rc, tripDateIso);
    })
    .sort((a, b) => (b.version || 0) - (a.version || 0))[0];

  const mode: ClubbingRuleMode =
    activeCard?.clubbingRule?.mode ?? primaryRes.clubbingRule.mode ?? 'HIGHEST_ZONE_ONCE';

  if (mode === 'FLAT_CLUBBED_ROUTE' && activeCard) {
    const flatAmt = Number(activeCard.clubbingRule?.flatClubbedRate ?? 0);
    if (flatAmt > 0) {
      const nightCharge = primaryRes.found ? primaryRes.nightCharge : 0;
      const waitingCharge = primaryRes.found ? primaryRes.waitingCharge : 0;
      const tollCharge = primaryRes.found
        ? primaryRes.tollCharge
        : Number(options.actualToll ?? 0) || 0;
      const escortCharge = primaryRes.found ? primaryRes.escortCharge : 0;
      return {
        found: true,
        rateCardId: activeCard.id,
        rateCardName: activeCard.name,
        version: activeCard.version,
        pricingMode: activeCard.pricingMode ?? 'ZONE_FIXED',
        clubbingRule: { mode, flatClubbedRate: flatAmt },
        baseRate: flatAmt,
        guardCharge: escortCharge,
        escortCharge,
        nightCharge,
        waitingCharge,
        tollCharge,
        totalTripRate: Number(
          (flatAmt + escortCharge + nightCharge + waitingCharge + tollCharge).toFixed(2)
        ),
        minTripsGuarantee: primaryRes.minTripsGuarantee,
        matchedSlab: primaryRes.matchedSlab,
        guardBillingBasis: activeCard.guardBillingBasis ?? 'PER_ROUTE',
        penalties: activeCard.penalties ?? [],
        expiredCardOnly: false,
        zoneUsed: uniqueZones.join('+'),
        clubbingAppliedMode: mode,
      };
    }
  }

  if (mode === 'EACH_EMPLOYEE_ZONE') {
    const zonesToPrice =
      employeeStopZones && employeeStopZones.length > 0 ? employeeStopZones : uniqueZones;
    const perStopResults = zonesToPrice.map((z) => ({
      zoneId: z,
      res: getRate(party, z, vehicleTypeId, tripType, shift, tripDate, {
        ...options,
        waitingMinutes: 0,
        actualToll: 0,
      }),
    }));
    const validStops = perStopResults.filter((p) => p.res.found);
    if (validStops.length === perStopResults.length && validStops.length > 0) {
      const baseRate = Number(
        validStops.reduce((sum, p) => sum + Number(p.res.baseRate || 0), 0).toFixed(2)
      );
      const anchor = getRate(
        party,
        validStops[0].zoneId,
        vehicleTypeId,
        tripType,
        shift,
        tripDate,
        options
      );
      return {
        ...anchor,
        baseRate,
        totalTripRate: Number(
          (
            baseRate +
            anchor.escortCharge +
            anchor.nightCharge +
            anchor.waitingCharge +
            anchor.tollCharge
          ).toFixed(2)
        ),
        expiredCardOnly: false,
        zoneUsed: validStops.map((v) => v.zoneId).join('+'),
        clubbingAppliedMode: mode,
      };
    }
  }

  // HIGHEST_ZONE_ONCE (default or fallback)
  let bestZone = fallbackZone;
  let bestRes = primaryRes;
  for (const z of uniqueZones) {
    const candidate = getRate(party, z, vehicleTypeId, tripType, shift, tripDate, options);
    if (candidate.found && (!bestRes.found || candidate.baseRate > bestRes.baseRate)) {
      bestRes = candidate;
      bestZone = z;
    }
  }

  return {
    ...bestRes,
    expiredCardOnly: !bestRes.found && expiredOnly,
    zoneUsed: bestZone,
    clubbingAppliedMode: mode,
  };
}

export interface ComputeTripGuardAmountsParams {
  tripDate: string;
  clientId: string;
  siteId?: string;
  zoneId: string;
  vehicleTypeId: string;
  tripType: RateTripType | ShiftTripType;
  shift?: ShiftRecord | RateShiftType | 'day' | 'night' | null;
  nightShift?: boolean;
  vendorId?: string | null;
  subVendorId?: string | null;
  vehicleId?: string | null;
  attachCabPartyIds?: Array<string | null | undefined>;
  distanceKm?: number;
  guard?: RouteGuardInfo | null;
  escortNeeded?: boolean;
  escortVerified?: boolean;
  rateCards: RateCardRecord[];
  guardRules?: Partial<GuardRulesConfig>;
  assumeBoardedForEstimate?: boolean;
}

export interface TripGuardBillingAmounts {
  eligibleForBilling: boolean;
  reason: string;
  clientGuardAmount: number;
  vendorGuardAmount: number;
  subVendorGuardAmount: number;
  attachCabGuardAmount: number;
  clientGuardChargeOnlyIfBoarded?: boolean;
  vendorGuardChargeOnlyIfBoarded?: boolean;
  subVendorGuardChargeOnlyIfBoarded?: boolean;
  attachCabGuardChargeOnlyIfBoarded?: boolean;
}

/**
 * Resolves Client / Vendor / Sub-vendor Guard Route Charges without double billing.
 * Reads each party's independent active rate card on `tripDate` using `slab.escort`.
 */
export function computeTripGuardAmounts(
  params: ComputeTripGuardAmountsParams
): TripGuardBillingAmounts {
  const {
    tripDate,
    clientId,
    siteId,
    zoneId,
    vehicleTypeId,
    tripType,
    shift,
    nightShift,
    vendorId,
    subVendorId,
    vehicleId,
    attachCabPartyIds,
    distanceKm,
    guard,
    escortNeeded,
    escortVerified,
    rateCards,
    guardRules,
    assumeBoardedForEstimate = false,
  } = params;

  const required = Boolean(guard ? guard.required : escortNeeded);
  if (!required) {
    return {
      eligibleForBilling: false,
      reason: 'Guard not required on route',
      clientGuardAmount: 0,
      vendorGuardAmount: 0,
      subVendorGuardAmount: 0,
      attachCabGuardAmount: 0,
    };
  }

  const chargeable = guard ? guard.chargeable !== false : true;
  if (!chargeable) {
    return {
      eligibleForBilling: false,
      reason: 'Guard marked non-chargeable',
      clientGuardAmount: 0,
      vendorGuardAmount: 0,
      subVendorGuardAmount: 0,
      attachCabGuardAmount: 0,
    };
  }

  const guardMode = guardRules?.guardMode ?? 'MANUAL';
  const defaultChargeOnlyIfBoarded = Boolean(guardRules?.chargeOnlyIfBoarded);
  const isManualTick =
    guard?.source === 'MANUAL_TICK' ||
    guard?.assignmentMode === 'TICKED' ||
    guard?.autoRequiredReason === 'Manual';
  const boarded = guard ? Boolean(guard.boarded) : Boolean(escortVerified);
  const shiftArg: ShiftRecord | RateShiftType | 'day' | 'night' =
    shift ?? (nightShift ? 'NIGHT' : 'DAY');

  const resolveForParty = (
    type: RateCardType,
    partyId?: string | null
  ): { amount: number; chargeOnlyIfBoarded: boolean } => {
    if (!partyId || !zoneId || !vehicleTypeId) {
      return { amount: 0, chargeOnlyIfBoarded: defaultChargeOnlyIfBoarded };
    }
    const res = getRate(
      { type, partyId, clientId },
      zoneId,
      vehicleTypeId,
      tripType,
      shiftArg,
      tripDate,
      { rateCards, siteId, distanceKm, escortRequired: true }
    );
    if (!res.found) {
      return { amount: 0, chargeOnlyIfBoarded: defaultChargeOnlyIfBoarded };
    }
    const matchedCard = res.rateCardId
      ? rateCards.find((c) => c.id === res.rateCardId)
      : undefined;
    const cardOnlyIfBoarded =
      guardMode === 'MANUAL' && isManualTick
        ? defaultChargeOnlyIfBoarded
        : matchedCard?.clubbingRule?.guardChargeOnlyIfBoarded ?? defaultChargeOnlyIfBoarded;
    if (!assumeBoardedForEstimate && cardOnlyIfBoarded && !boarded) {
      return { amount: 0, chargeOnlyIfBoarded: cardOnlyIfBoarded };
    }
    return {
      amount: Number(res.guardCharge) || 0,
      chargeOnlyIfBoarded: cardOnlyIfBoarded,
    };
  };

  const clientGuardRes = resolveForParty('CLIENT', clientId);
  const vendorGuardRes = resolveForParty('VENDOR', vendorId);
  const subVendorGuardRes = resolveForParty('SUB_VENDOR', subVendorId);

  const attachCandidates = Array.from(
    new Set(
      (attachCabPartyIds && attachCabPartyIds.length > 0
        ? attachCabPartyIds
        : [subVendorId, vendorId, vehicleId]
      ).filter((id): id is string => typeof id === 'string' && id.trim() !== '')
    )
  );
  let attachCabGuardRes = { amount: 0, chargeOnlyIfBoarded: defaultChargeOnlyIfBoarded };
  for (const candidateId of attachCandidates) {
    const attempt = resolveForParty('ATTACH_CAB', candidateId);
    const hasCard = getRate(
      { type: 'ATTACH_CAB', partyId: candidateId, clientId },
      zoneId,
      vehicleTypeId,
      tripType,
      shiftArg,
      tripDate,
      { rateCards, siteId, distanceKm, escortRequired: true }
    ).found;
    if (hasCard) {
      attachCabGuardRes = attempt;
      break;
    }
  }

  const clientGuardAmount = clientGuardRes.amount;
  const vendorGuardAmount = vendorGuardRes.amount;
  const subVendorGuardAmount = subVendorGuardRes.amount;
  const attachCabGuardAmount = attachCabGuardRes.amount;

  if (
    !assumeBoardedForEstimate &&
    !boarded &&
    clientGuardAmount === 0 &&
    vendorGuardAmount === 0 &&
    subVendorGuardAmount === 0 &&
    attachCabGuardAmount === 0
  ) {
    return {
      eligibleForBilling: false,
      reason: 'Chargeable only if guard boarded',
      clientGuardAmount: 0,
      vendorGuardAmount: 0,
      subVendorGuardAmount: 0,
      attachCabGuardAmount: 0,
      clientGuardChargeOnlyIfBoarded: clientGuardRes.chargeOnlyIfBoarded,
      vendorGuardChargeOnlyIfBoarded: vendorGuardRes.chargeOnlyIfBoarded,
      subVendorGuardChargeOnlyIfBoarded: subVendorGuardRes.chargeOnlyIfBoarded,
      attachCabGuardChargeOnlyIfBoarded: attachCabGuardRes.chargeOnlyIfBoarded,
    };
  }

  return {
    eligibleForBilling: true,
    reason: assumeBoardedForEstimate
      ? 'Estimated guard route charge'
      : boarded
      ? 'Eligible (Guard boarded)'
      : 'Eligible (Rate card allows unboarded guard charge)',
    clientGuardAmount,
    vendorGuardAmount,
    subVendorGuardAmount,
    attachCabGuardAmount,
    clientGuardChargeOnlyIfBoarded: clientGuardRes.chargeOnlyIfBoarded,
    vendorGuardChargeOnlyIfBoarded: vendorGuardRes.chargeOnlyIfBoarded,
    subVendorGuardChargeOnlyIfBoarded: subVendorGuardRes.chargeOnlyIfBoarded,
    attachCabGuardChargeOnlyIfBoarded: attachCabGuardRes.chargeOnlyIfBoarded,
  };
}

export interface RateResolverTestCaseResult {
  name: string;
  passed: boolean;
  expected: string;
  actual: string;
}

/**
 * Deterministic unit-test-style suite validating Rate Resolver behavior across
 * versioning/date windows, night/escort/waiting surcharges, distance slabs, and party isolation.
 */
export function runRateResolverTests(): RateResolverTestCaseResult[] {
  const sampleCards: RateCardRecord[] = [
    {
      id: 'rc_client_v1',
      seriesId: 'series_techcorp',
      name: 'TechCorp FY26 v1',
      type: 'CLIENT',
      partyId: 'cli_techcorp',
      parentVendorId: null,
      clientIds: ['cli_techcorp'],
      version: 1,
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-05-31',
      status: 'Expired',
      pricingMode: 'ZONE_FIXED',
      clubbingRule: { mode: 'HIGHEST_ZONE_ONCE' },
      slabs: [
        {
          id: 's1',
          zoneId: 'zone_a',
          vehicleTypeId: 'vt_sedan',
          tripType: 'BOTH',
          shiftType: 'ALL',
          rate: 850,
          escort: 250,
          night: 150,
          waitingFreeMin: 15,
          waiting: 50,
          tollMode: 'ACTUAL',
          toll: 0,
        },
      ],
      penalties: [],
      isActive: false,
      isDeleted: false,
      createdBy: 'test',
      updatedBy: 'test',
      createdAt: null,
      updatedAt: null,
    },
    {
      id: 'rc_client_v2',
      seriesId: 'series_techcorp',
      name: 'TechCorp FY26 v2',
      type: 'CLIENT',
      partyId: 'cli_techcorp',
      parentVendorId: null,
      clientIds: ['cli_techcorp'],
      version: 2,
      effectiveFrom: '2026-06-01',
      effectiveTo: '',
      status: 'Active',
      pricingMode: 'ZONE_FIXED',
      clubbingRule: { mode: 'HIGHEST_ZONE_ONCE' },
      slabs: [
        {
          id: 's2',
          zoneId: 'zone_a',
          vehicleTypeId: 'vt_sedan',
          tripType: 'PICKUP',
          shiftType: 'NIGHT',
          rate: 950,
          escort: 300,
          night: 200,
          waitingFreeMin: 15,
          waiting: 60,
          tollMode: 'ACTUAL',
          toll: 0,
        },
        {
          id: 's3',
          zoneId: 'zone_a',
          vehicleTypeId: 'vt_sedan',
          tripType: 'BOTH',
          shiftType: 'ALL',
          rate: 900,
          escort: 300,
          night: 200,
          waitingFreeMin: 15,
          waiting: 60,
          tollMode: 'INCLUDED',
          toll: 0,
        },
      ],
      penalties: [],
      isActive: true,
      isDeleted: false,
      createdBy: 'test',
      updatedBy: 'test',
      createdAt: null,
      updatedAt: null,
    },
    {
      id: 'rc_vendor_dist',
      seriesId: 'series_vnd_dist',
      name: 'Sai Fleet Distance Card',
      type: 'VENDOR',
      partyId: 'vnd_sai',
      parentVendorId: null,
      clientIds: ['cli_techcorp'],
      version: 1,
      effectiveFrom: '2026-01-01',
      effectiveTo: '',
      status: 'Active',
      pricingMode: 'DISTANCE_SLAB',
      distanceSlabs: [
        { id: 'd1', label: '0–10 km', minKm: 0, maxKm: 10, rate: 550 },
        { id: 'd2', label: '10–20 km', minKm: 10, maxKm: 20, rate: 780 },
      ],
      extraPerKm: 18,
      clubbingRule: { mode: 'FLAT_CLUBBED_ROUTE', flatClubbedRate: 800 },
      slabs: [
        {
          id: 'sv1',
          zoneId: 'zone_a',
          vehicleTypeId: 'vt_sedan',
          tripType: 'BOTH',
          shiftType: 'ALL',
          rate: 650,
          escort: 200,
          night: 120,
          waitingFreeMin: 15,
          waiting: 40,
          tollMode: 'INCLUDED',
          toll: 0,
        },
      ],
      penalties: [],
      isActive: true,
      isDeleted: false,
      createdBy: 'test',
      updatedBy: 'test',
      createdAt: null,
      updatedAt: null,
    },
  ];

  // Test 1: Historical date picks v1 (850) while June date picks v2 (900)
  const t1 = getRate(
    { type: 'CLIENT', partyId: 'cli_techcorp' },
    'zone_a',
    'vt_sedan',
    'DROP',
    'DAY',
    '2026-04-15',
    { rateCards: sampleCards }
  );

  // Test 2: Specific NIGHT + PICKUP slab + escort + 25 min waiting (10 min over 15 free = 1 block of 60) + actual toll 80
  const t2 = getRate(
    { type: 'CLIENT', partyId: 'cli_techcorp' },
    'zone_a',
    'vt_sedan',
    'PICKUP',
    'NIGHT',
    '2026-06-10',
    { rateCards: sampleCards, escortRequired: true, waitingMinutes: 25, actualToll: 80 }
  );

  // Test 3: Distance slab beyond maxKm (25 km -> 780 + 5 * 18 = 870)
  const t3 = getRate(
    { type: 'VENDOR', partyId: 'vnd_sai' },
    'zone_a',
    'vt_sedan',
    'PICKUP',
    'DAY',
    '2026-06-10',
    { rateCards: sampleCards, distanceKm: 25 }
  );

  // Test 4: Missing party isolation returns found=false
  const t4 = getRate(
    { type: 'SUB_VENDOR', partyId: 'sub_unknown' },
    'zone_a',
    'vt_sedan',
    'PICKUP',
    'DAY',
    '2026-06-10',
    { rateCards: sampleCards }
  );

  return [
    {
      name: 'Historical date resolves expired v1 slab',
      passed: t1.found && t1.version === 1 && t1.totalTripRate === 850,
      expected: 'v1 · INR 850',
      actual: t1.found ? `v${t1.version} · INR ${t1.totalTripRate}` : 'Not found',
    },
    {
      name: 'Night + Pickup + Guard + 25m Wait + Toll breakdown',
      passed:
        t2.found &&
        t2.version === 2 &&
        t2.baseRate === 950 &&
        t2.guardCharge === 300 &&
        t2.nightCharge === 200 &&
        t2.waitingCharge === 60 &&
        t2.tollCharge === 80 &&
        t2.totalTripRate === 1590,
      expected: 'v2 · Base 950 + Guard 300 + Night 200 + Wait 60 + Toll 80 = 1590',
      actual: t2.found
        ? `v${t2.version} · Base ${t2.baseRate} + Guard ${t2.guardCharge} + Night ${t2.nightCharge} + Wait ${t2.waitingCharge} + Toll ${t2.tollCharge} = ${t2.totalTripRate}`
        : 'Not found',
    },
    {
      name: 'Distance slab 25 km (20 km slab 780 + 5 km × 18)',
      passed: t3.found && t3.baseRate === 870 && t3.totalTripRate === 870,
      expected: 'INR 870',
      actual: `INR ${t3.totalTripRate}`,
    },
    {
      name: 'Unconfigured sub-vendor returns not found',
      passed: !t4.found && t4.totalTripRate === 0,
      expected: 'found=false, total=0',
      actual: `found=${t4.found}, total=${t4.totalTripRate}`,
    },
  ];
}
