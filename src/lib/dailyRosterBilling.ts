import {
  computeTripGuardAmounts,
  resolvePartyTripRateWithClubbing,
} from './rateResolver';
import type { ClientRecord, VendorRecord } from '../types/auth';
import { isAttachedCab, type VehicleRecord } from '../types/fleet';
import type { GuardRulesConfig } from '../types/guard';
import type { ShiftRecord, VehicleTypeRecord, ZoneRecord } from '../types/masters';
import type { RateCardRecord } from '../types/rateCard';
import type { RosterDirection, RosterRecord, RosterRoute } from '../types/roster';

export interface PartyRateBreakdown {
  found: boolean;
  expiredCardOnly: boolean;
  reason?: string;
  rateCardId?: string;
  rateCardName?: string;
  pricingMode: 'ZONE_FIXED' | 'DISTANCE_SLAB';
  baseRate: number;
  guardCharge: number;
  nightCharge: number;
  total: number;
}

export interface DailyRosterBillingLine {
  key: string;
  rosterId: string;
  rosterDate: string;
  rosterStatus: string;
  direction: RosterDirection;
  shiftTime: string;
  routeId: string;
  routeCode: string;
  clientId: string;
  clientName: string;
  siteId: string;
  zoneId: string;
  zoneCode: string;
  zoneName: string;
  vehicleTypeId: string;
  vehicleTypeName: string;
  vehicleId: string | null;
  vehicleRegNo: string;
  isAttachedCab: boolean;
  attachCabOwnerName: string;
  driverName: string;
  driverPhone: string;
  vendorId: string | null;
  vendorName: string;
  subVendorId: string | null;
  subVendorName: string;
  seatsUsed: number;
  isClubbed: boolean;
  escortNeeded: boolean;
  nightShift: boolean;
  routeKm: number;
  academyDetourKm: number;
  billingKm: number;
  kmSource: 'ACADEMY_DETOUR' | 'ROUTE_KM';
  client: PartyRateBreakdown;
  vendor: PartyRateBreakdown;
  subVendor: PartyRateBreakdown;
  attachCab: PartyRateBreakdown;
  marginVsVendor: number;
  vendorSpreadVsSubVendor: number;
}

export interface PartyBillingSummary {
  partyId: string;
  partyName: string;
  partyType: 'CLIENT' | 'VENDOR' | 'SUB_VENDOR' | 'ATTACH_CAB';
  routeCount: number;
  pricedRoutes: number;
  missingRateRoutes: number;
  totalKm: number;
  baseTotal: number;
  guardTotal: number;
  nightTotal: number;
  grandTotal: number;
}

export interface DailyRosterBillingResult {
  dateLabel: string;
  rosterCount: number;
  routeCount: number;
  lines: DailyRosterBillingLine[];
  clientSummaries: PartyBillingSummary[];
  vendorSummaries: PartyBillingSummary[];
  subVendorSummaries: PartyBillingSummary[];
  attachCabSummaries: PartyBillingSummary[];
  totals: {
    clientBase: number;
    clientGuard: number;
    clientNight: number;
    clientTotal: number;
    clientMissingRates: number;
    vendorBase: number;
    vendorGuard: number;
    vendorNight: number;
    vendorTotal: number;
    vendorMissingRates: number;
    subVendorBase: number;
    subVendorGuard: number;
    subVendorNight: number;
    subVendorTotal: number;
    subVendorMissingRates: number;
    attachCabBase: number;
    attachCabGuard: number;
    attachCabNight: number;
    attachCabTotal: number;
    attachCabMissingRates: number;
    grossMargin: number;
    marginPct: number;
    totalBillingKm: number;
    totalSeats: number;
  };
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function getRouteBillingKm(route: RosterRoute): {
  routeKm: number;
  academyDetourKm: number;
  billingKm: number;
  kmSource: 'ACADEMY_DETOUR' | 'ROUTE_KM';
} {
  const routeKm = round2(Number(route.totalKm ?? 0) || 0);
  let academySum = 0;
  let hasAcademy = false;
  for (const st of route.stops || []) {
    if (typeof st.detourOriginKm === 'number' && Number.isFinite(st.detourOriginKm) && st.detourOriginKm > 0) {
      academySum += st.detourOriginKm;
      hasAcademy = true;
    }
  }
  const academyDetourKm = round2(academySum);
  if (hasAcademy && academyDetourKm > 0) {
    return { routeKm, academyDetourKm, billingKm: academyDetourKm, kmSource: 'ACADEMY_DETOUR' };
  }
  return { routeKm, academyDetourKm: 0, billingKm: routeKm, kmSource: 'ROUTE_KM' };
}

function buildEmptyPartyBreakdown(reason: string): PartyRateBreakdown {
  return {
    found: false,
    expiredCardOnly: false,
    reason,
    pricingMode: 'ZONE_FIXED',
    baseRate: 0,
    guardCharge: 0,
    nightCharge: 0,
    total: 0,
  };
}

function aggregateSummaries(
  lines: DailyRosterBillingLine[],
  partyType: 'CLIENT' | 'VENDOR' | 'SUB_VENDOR' | 'ATTACH_CAB'
): PartyBillingSummary[] {
  const map = new Map<string, PartyBillingSummary>();

  for (const line of lines) {
    if (partyType === 'ATTACH_CAB' && !line.isAttachedCab) continue;

    const id =
      partyType === 'CLIENT'
        ? line.clientId
        : partyType === 'VENDOR'
        ? line.vendorId
        : partyType === 'SUB_VENDOR'
        ? line.subVendorId
        : line.vehicleId;
    if (!id) continue;

    const name =
      partyType === 'CLIENT'
        ? line.clientName
        : partyType === 'VENDOR'
        ? line.vendorName
        : partyType === 'SUB_VENDOR'
        ? line.subVendorName
        : line.attachCabOwnerName
        ? `${line.vehicleRegNo} — ${line.attachCabOwnerName}`
        : line.vehicleRegNo;

    const br =
      partyType === 'CLIENT'
        ? line.client
        : partyType === 'VENDOR'
        ? line.vendor
        : partyType === 'SUB_VENDOR'
        ? line.subVendor
        : line.attachCab;

    const acc = map.get(id) ?? {
      partyId: id,
      partyName: name,
      partyType,
      routeCount: 0,
      pricedRoutes: 0,
      missingRateRoutes: 0,
      totalKm: 0,
      baseTotal: 0,
      guardTotal: 0,
      nightTotal: 0,
      grandTotal: 0,
    };

    acc.routeCount += 1;
    if (br.found) acc.pricedRoutes += 1;
    else acc.missingRateRoutes += 1;
    acc.totalKm = round2(acc.totalKm + line.billingKm);
    acc.baseTotal = round2(acc.baseTotal + br.baseRate);
    acc.guardTotal = round2(acc.guardTotal + br.guardCharge);
    acc.nightTotal = round2(acc.nightTotal + br.nightCharge);
    acc.grandTotal = round2(acc.grandTotal + br.total);

    map.set(id, acc);
  }

  return Array.from(map.values()).sort((a, b) => b.grandTotal - a.grandTotal || a.partyName.localeCompare(b.partyName));
}

export function computeDailyRosterBilling(params: {
  rosters: RosterRecord[];
  rateCards: RateCardRecord[];
  clients: ClientRecord[];
  vendors: VendorRecord[];
  vehicles?: VehicleRecord[];
  zones: ZoneRecord[];
  shifts: ShiftRecord[];
  vehicleTypes: VehicleTypeRecord[];
  guardRules?: Partial<GuardRulesConfig>;
}): DailyRosterBillingResult {
  const { rosters, rateCards, clients, vendors, vehicles, zones, shifts, vehicleTypes, guardRules } = params;

  const clientById = new Map(clients.map((c) => [c.id, c]));
  const vendorById = new Map(vendors.map((v) => [v.id, v]));
  const vehicleById = new Map((vehicles || []).map((v) => [v.id, v]));
  const zoneById = new Map(zones.map((z) => [z.id, z]));
  const shiftById = new Map(shifts.map((s) => [s.id, s]));
  const vtById = new Map(vehicleTypes.map((vt) => [vt.id, vt]));

  const lines: DailyRosterBillingLine[] = [];
  const dates = new Set<string>();

  for (const roster of rosters) {
    if (roster.isDeleted) continue;
    dates.add(roster.date);
    const clientRec = clientById.get(roster.clientId);
    const clientName = clientRec?.name || roster.clientId;
    const baseShift = shiftById.get(roster.shiftId) ?? null;

    for (const route of roster.routes || []) {
      const effectiveShift = shiftById.get(route.shiftId || '') ?? baseShift;
      const shiftTypeForRate: 'DAY' | 'NIGHT' = route.nightShift || effectiveShift?.nightFlag ? 'NIGHT' : 'DAY';
      const shiftTime =
        route.shiftTime ||
        (roster.direction === 'PICKUP' ? effectiveShift?.loginTime : effectiveShift?.logoutTime) ||
        roster.shiftId ||
        '—';

      const primaryZoneId = route.primaryZoneId || route.zoneIds?.[0] || route.stops?.[0]?.zoneId || '';
      const zoneRec = zoneById.get(primaryZoneId);
      const zoneCode = zoneRec?.code || (primaryZoneId ? primaryZoneId.slice(0, 6).toUpperCase() : '—');
      const zoneName = zoneRec?.name || route.stops?.[0]?.zoneName || 'Unmapped Zone';

      const vtName = route.vehicleTypeName || vtById.get(route.vehicleTypeId)?.name || 'Unknown';
      const vendorName = route.vendorId
        ? vendorById.get(route.vendorId)?.tradeName || vendorById.get(route.vendorId)?.legalName || route.vendorId
        : 'Unassigned';
      const subVendorName = route.subVendorId
        ? vendorById.get(route.subVendorId)?.tradeName ||
          vendorById.get(route.subVendorId)?.legalName ||
          route.subVendorId
        : '—';

      const { routeKm, academyDetourKm, billingKm, kmSource } = getRouteBillingKm(route);
      const employeeStopZones = (route.stops || []).map((st) => st.zoneId).filter(Boolean);
      const escortRequired = Boolean(route.escortNeeded || route.guard?.required);

      const vehicleRec = route.vehicleId ? vehicleById.get(route.vehicleId) ?? null : null;
      const attachedFlag = isAttachedCab(vehicleRec);
      const attachCabOwnerName = attachedFlag ? vehicleRec?.attachedOwnerName?.trim() || '' : '';
      const attachCabPartyCandidates = Array.from(
        new Set(
          [
            route.subVendorId,
            vehicleRec?.parentVendorId ? vehicleRec.ownerVendorId : null,
            route.vendorId,
            vehicleRec?.parentVendorId || vehicleRec?.ownerVendorId || null,
            route.vehicleId,
          ].filter((id): id is string => typeof id === 'string' && id.trim() !== '')
        )
      );

      const guardAmounts = computeTripGuardAmounts({
        tripDate: roster.date,
        clientId: roster.clientId,
        siteId: roster.siteId,
        zoneId: primaryZoneId,
        vehicleTypeId: route.vehicleTypeId,
        tripType: roster.direction,
        shift: shiftTypeForRate,
        nightShift: shiftTypeForRate === 'NIGHT',
        vendorId: route.vendorId,
        subVendorId: route.subVendorId,
        vehicleId: route.vehicleId,
        attachCabPartyIds: attachCabPartyCandidates,
        distanceKm: billingKm,
        guard: route.guard ?? null,
        escortNeeded: escortRequired,
        rateCards,
        guardRules,
        assumeBoardedForEstimate: true,
      });

      const resolveOptions = {
        rateCards,
        siteId: roster.siteId,
        distanceKm: billingKm,
        escortRequired: false, // guard charge computed centrally via computeTripGuardAmounts to avoid double billing
      };

      const clientRes = resolvePartyTripRateWithClubbing({
        party: { type: 'CLIENT', partyId: roster.clientId, clientId: roster.clientId },
        isClubbed: Boolean(route.isClubbed),
        primaryZoneId,
        zoneIds: route.zoneIds || [],
        employeeStopZones,
        vehicleTypeId: route.vehicleTypeId,
        tripType: roster.direction,
        shift: shiftTypeForRate,
        tripDate: roster.date,
        options: resolveOptions,
      });
      const clientBreakdown: PartyRateBreakdown = {
        found: clientRes.found,
        expiredCardOnly: Boolean(clientRes.expiredCardOnly),
        reason: clientRes.reason,
        rateCardId: clientRes.rateCardId,
        rateCardName: clientRes.rateCardName,
        pricingMode: clientRes.pricingMode,
        baseRate: round2(clientRes.baseRate),
        guardCharge: round2(guardAmounts.clientGuardAmount),
        nightCharge: round2(clientRes.nightCharge),
        total: round2(clientRes.baseRate + guardAmounts.clientGuardAmount + clientRes.nightCharge),
      };

      let vendorBreakdown: PartyRateBreakdown;
      if (route.vendorId) {
        const vRes = resolvePartyTripRateWithClubbing({
          party: { type: 'VENDOR', partyId: route.vendorId, clientId: roster.clientId },
          isClubbed: Boolean(route.isClubbed),
          primaryZoneId,
          zoneIds: route.zoneIds || [],
          employeeStopZones,
          vehicleTypeId: route.vehicleTypeId,
          tripType: roster.direction,
          shift: shiftTypeForRate,
          tripDate: roster.date,
          options: resolveOptions,
        });
        vendorBreakdown = {
          found: vRes.found,
          expiredCardOnly: Boolean(vRes.expiredCardOnly),
          reason: vRes.reason,
          rateCardId: vRes.rateCardId,
          rateCardName: vRes.rateCardName,
          pricingMode: vRes.pricingMode,
          baseRate: round2(vRes.baseRate),
          guardCharge: round2(guardAmounts.vendorGuardAmount),
          nightCharge: round2(vRes.nightCharge),
          total: round2(vRes.baseRate + guardAmounts.vendorGuardAmount + vRes.nightCharge),
        };
      } else {
        vendorBreakdown = buildEmptyPartyBreakdown('No vendor assigned');
      }

      let subVendorBreakdown: PartyRateBreakdown;
      if (route.subVendorId) {
        const svRes = resolvePartyTripRateWithClubbing({
          party: { type: 'SUB_VENDOR', partyId: route.subVendorId, clientId: roster.clientId },
          isClubbed: Boolean(route.isClubbed),
          primaryZoneId,
          zoneIds: route.zoneIds || [],
          employeeStopZones,
          vehicleTypeId: route.vehicleTypeId,
          tripType: roster.direction,
          shift: shiftTypeForRate,
          tripDate: roster.date,
          options: resolveOptions,
        });
        subVendorBreakdown = {
          found: svRes.found,
          expiredCardOnly: Boolean(svRes.expiredCardOnly),
          reason: svRes.reason,
          rateCardId: svRes.rateCardId,
          rateCardName: svRes.rateCardName,
          pricingMode: svRes.pricingMode,
          baseRate: round2(svRes.baseRate),
          guardCharge: round2(guardAmounts.subVendorGuardAmount),
          nightCharge: round2(svRes.nightCharge),
          total: round2(svRes.baseRate + guardAmounts.subVendorGuardAmount + svRes.nightCharge),
        };
      } else {
        subVendorBreakdown = buildEmptyPartyBreakdown('No sub-vendor assigned');
      }

      let attachCabBreakdown: PartyRateBreakdown;
      if (attachedFlag && attachCabPartyCandidates.length > 0) {
        let matchedAcRes = null as ReturnType<typeof resolvePartyTripRateWithClubbing> | null;
        let firstFallbackRes = null as ReturnType<typeof resolvePartyTripRateWithClubbing> | null;
        for (const candidateId of attachCabPartyCandidates) {
          const attempt = resolvePartyTripRateWithClubbing({
            party: { type: 'ATTACH_CAB', partyId: candidateId, clientId: roster.clientId },
            isClubbed: Boolean(route.isClubbed),
            primaryZoneId,
            zoneIds: route.zoneIds || [],
            employeeStopZones,
            vehicleTypeId: route.vehicleTypeId,
            tripType: roster.direction,
            shift: shiftTypeForRate,
            tripDate: roster.date,
            options: resolveOptions,
          });
          if (!firstFallbackRes || (!firstFallbackRes.expiredCardOnly && attempt.expiredCardOnly)) {
            firstFallbackRes = attempt;
          }
          if (attempt.found) {
            matchedAcRes = attempt;
            break;
          }
        }
        const acRes = matchedAcRes ?? firstFallbackRes!;
        attachCabBreakdown = {
          found: acRes.found,
          expiredCardOnly: Boolean(acRes.expiredCardOnly),
          reason: acRes.reason,
          rateCardId: acRes.rateCardId,
          rateCardName: acRes.rateCardName,
          pricingMode: acRes.pricingMode,
          baseRate: round2(acRes.baseRate),
          guardCharge: round2(guardAmounts.attachCabGuardAmount),
          nightCharge: round2(acRes.nightCharge),
          total: round2(acRes.baseRate + guardAmounts.attachCabGuardAmount + acRes.nightCharge),
        };
      } else {
        attachCabBreakdown = buildEmptyPartyBreakdown('Not an attached cab');
      }

      lines.push({
        key: `${roster.id}_${route.id}`,
        rosterId: roster.id,
        rosterDate: roster.date,
        rosterStatus: roster.status,
        direction: roster.direction,
        shiftTime,
        routeId: route.id,
        routeCode: route.code,
        clientId: roster.clientId,
        clientName,
        siteId: roster.siteId,
        zoneId: primaryZoneId,
        zoneCode,
        zoneName,
        vehicleTypeId: route.vehicleTypeId,
        vehicleTypeName: vtName,
        vehicleId: route.vehicleId ?? null,
        vehicleRegNo: route.vehicleRegNo || vehicleRec?.regNo || 'Unassigned',
        isAttachedCab: attachedFlag,
        attachCabOwnerName,
        driverName: route.driverName || '—',
        driverPhone: route.driverPhone || '—',
        vendorId: route.vendorId,
        vendorName,
        subVendorId: route.subVendorId,
        subVendorName,
        seatsUsed: Number(route.seatsUsed ?? route.stops?.length ?? 0) || 0,
        isClubbed: Boolean(route.isClubbed),
        escortNeeded: escortRequired,
        nightShift: shiftTypeForRate === 'NIGHT',
        routeKm,
        academyDetourKm,
        billingKm,
        kmSource,
        client: clientBreakdown,
        vendor: vendorBreakdown,
        subVendor: subVendorBreakdown,
        attachCab: attachCabBreakdown,
        marginVsVendor: round2(clientBreakdown.total - vendorBreakdown.total),
        vendorSpreadVsSubVendor: route.subVendorId
          ? round2(vendorBreakdown.total - subVendorBreakdown.total)
          : 0,
      });
    }
  }

  lines.sort(
    (a, b) =>
      a.rosterDate.localeCompare(b.rosterDate) ||
      a.direction.localeCompare(b.direction) ||
      a.routeCode.localeCompare(b.routeCode)
  );

  const clientBase = round2(lines.reduce((s, l) => s + l.client.baseRate, 0));
  const clientGuard = round2(lines.reduce((s, l) => s + l.client.guardCharge, 0));
  const clientNight = round2(lines.reduce((s, l) => s + l.client.nightCharge, 0));
  const clientTotal = round2(lines.reduce((s, l) => s + l.client.total, 0));
  const clientMissingRates = lines.filter((l) => !l.client.found).length;

  const vendorBase = round2(lines.reduce((s, l) => s + l.vendor.baseRate, 0));
  const vendorGuard = round2(lines.reduce((s, l) => s + l.vendor.guardCharge, 0));
  const vendorNight = round2(lines.reduce((s, l) => s + l.vendor.nightCharge, 0));
  const vendorTotal = round2(lines.reduce((s, l) => s + l.vendor.total, 0));
  const vendorMissingRates = lines.filter((l) => Boolean(l.vendorId) && !l.vendor.found).length;

  const subVendorBase = round2(lines.reduce((s, l) => s + l.subVendor.baseRate, 0));
  const subVendorGuard = round2(lines.reduce((s, l) => s + l.subVendor.guardCharge, 0));
  const subVendorNight = round2(lines.reduce((s, l) => s + l.subVendor.nightCharge, 0));
  const subVendorTotal = round2(lines.reduce((s, l) => s + l.subVendor.total, 0));
  const subVendorMissingRates = lines.filter((l) => Boolean(l.subVendorId) && !l.subVendor.found).length;

  const attachCabBase = round2(lines.reduce((s, l) => s + l.attachCab.baseRate, 0));
  const attachCabGuard = round2(lines.reduce((s, l) => s + l.attachCab.guardCharge, 0));
  const attachCabNight = round2(lines.reduce((s, l) => s + l.attachCab.nightCharge, 0));
  const attachCabTotal = round2(lines.reduce((s, l) => s + l.attachCab.total, 0));
  const attachCabMissingRates = lines.filter((l) => l.isAttachedCab && !l.attachCab.found).length;

  const grossMargin = round2(clientTotal - vendorTotal);
  const marginPct = clientTotal > 0 ? round2((grossMargin / clientTotal) * 100) : 0;

  return {
    dateLabel: Array.from(dates).sort().join(', ') || '—',
    rosterCount: rosters.filter((r) => !r.isDeleted).length,
    routeCount: lines.length,
    lines,
    clientSummaries: aggregateSummaries(lines, 'CLIENT'),
    vendorSummaries: aggregateSummaries(lines, 'VENDOR'),
    subVendorSummaries: aggregateSummaries(lines, 'SUB_VENDOR'),
    attachCabSummaries: aggregateSummaries(lines, 'ATTACH_CAB'),
    totals: {
      clientBase,
      clientGuard,
      clientNight,
      clientTotal,
      clientMissingRates,
      vendorBase,
      vendorGuard,
      vendorNight,
      vendorTotal,
      vendorMissingRates,
      subVendorBase,
      subVendorGuard,
      subVendorNight,
      subVendorTotal,
      subVendorMissingRates,
      attachCabBase,
      attachCabGuard,
      attachCabNight,
      attachCabTotal,
      attachCabMissingRates,
      grossMargin,
      marginPct,
      totalBillingKm: round2(lines.reduce((s, l) => s + l.billingKm, 0)),
      totalSeats: lines.reduce((s, l) => s + l.seatsUsed, 0),
    },
  };
}
