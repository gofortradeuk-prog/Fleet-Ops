import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { db, storage } from '../config/firebase';
import { buildCreateAuditFields, buildUpdateAuditFields, writeAuditLog } from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { seedDefaultMessageTemplatesForClient } from './messaging.service';
import type { ClientContactPerson, ClientRecord, UserRecord } from '../types/auth';
import type {
  FuelType,
  ShiftRecord,
  ShiftTripType,
  SiteRecord,
  SiteSecurityRules,
  VehicleTypeRecord,
  ZonePricingModel,
  ZoneRecord,
} from '../types/masters';

function makeDocId(prefix: string, seed: string): string {
  const clean = seed
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 40);
  return `${prefix}_${clean || 'item'}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 5)}`;
}

// ---------------------------------------------------------------------------
// CLIENTS
// ---------------------------------------------------------------------------
export async function listClients(currentUser: UserRecord): Promise<ClientRecord[]> {
  try {
    if (currentUser.orgType === 'client') {
      const snap = await getDoc(doc(db, 'clients', currentUser.orgId));
      if (!snap.exists()) return [];
      const data = snap.data() as ClientRecord;
      return data.isDeleted ? [] : [data];
    }
    const q = query(collection(db, 'clients'), where('isDeleted', '==', false), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ClientRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'clients');
  }
}

export interface ClientInput {
  name: string;
  code: string;
  gst?: string;
  pan?: string;
  address?: string;
  contactPersons?: ClientContactPerson[];
  billingCycle?: string;
  paymentTerms?: string;
  paymentTermsDays?: number;
  invoicePrefix?: string;
  logoUrl?: string;
  status: 'active' | 'inactive';
}

export async function createClient(actorUid: string, input: ClientInput): Promise<ClientRecord> {
  const cleanCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const id = makeDocId('cli', cleanCode);
  const payload = {
    id,
    name: input.name.trim(),
    code: cleanCode,
    gst: (input.gst ?? '').trim().toUpperCase(),
    pan: (input.pan ?? '').trim().toUpperCase(),
    address: (input.address ?? '').trim(),
    contactPersons: (input.contactPersons ?? []).slice(0, 10),
    billingCycle: (input.billingCycle ?? 'Monthly').trim(),
    paymentTerms: (input.paymentTerms ?? `${input.paymentTermsDays ?? 30} Days`).trim(),
    paymentTermsDays: Number(input.paymentTermsDays ?? 30),
    invoicePrefix: (input.invoicePrefix ?? cleanCode.slice(0, 6)).trim().toUpperCase(),
    logoUrl: input.logoUrl?.trim() || null,
    status: input.status,
    ...buildCreateAuditFields(actorUid),
    isActive: input.status === 'active',
  };

  try {
    await setDoc(doc(db, 'clients', id), payload);
    await writeAuditLog({
      userId: actorUid,
      action: 'CLIENT_CREATED',
      entity: 'clients',
      entityId: id,
      after: { name: payload.name, code: payload.code },
    });
    // Best-effort seed default EN & HI message templates for this client on setup
    await seedDefaultMessageTemplatesForClient(actorUid, id).catch(() => 0);
    return { ...payload, logoUrl: payload.logoUrl ?? undefined, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `clients/${id}`);
  }
}

export async function updateClient(
  actorUid: string,
  id: string,
  input: ClientInput
): Promise<void> {
  const cleanCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  try {
    await updateDoc(doc(db, 'clients', id), {
      name: input.name.trim(),
      code: cleanCode,
      gst: (input.gst ?? '').trim().toUpperCase(),
      pan: (input.pan ?? '').trim().toUpperCase(),
      address: (input.address ?? '').trim(),
      contactPersons: (input.contactPersons ?? []).slice(0, 10),
      billingCycle: (input.billingCycle ?? 'Monthly').trim(),
      paymentTerms: (input.paymentTerms ?? `${input.paymentTermsDays ?? 30} Days`).trim(),
      paymentTermsDays: Number(input.paymentTermsDays ?? 30),
      invoicePrefix: (input.invoicePrefix ?? cleanCode.slice(0, 6)).trim().toUpperCase(),
      logoUrl: input.logoUrl?.trim() || null,
      status: input.status,
      isActive: input.status === 'active',
      ...buildUpdateAuditFields(actorUid),
    });
    await writeAuditLog({
      userId: actorUid,
      action: 'CLIENT_UPDATED',
      entity: 'clients',
      entityId: id,
      after: { name: input.name, code: cleanCode, status: input.status },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `clients/${id}`);
  }
}

export async function toggleClientStatus(
  actorUid: string,
  client: ClientRecord,
  nextStatus: 'active' | 'inactive'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'clients', client.id), {
      status: nextStatus,
      isActive: nextStatus === 'active',
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `clients/${client.id}`);
  }
}

export async function uploadClientLogo(clientId: string, file: File): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() || 'png';
  const sRef = storageRef(storage, `clients/${clientId}/logo_${Date.now()}.${ext}`);
  await uploadBytes(sRef, file);
  return getDownloadURL(sRef);
}

export async function bulkImportClients(
  actorUid: string,
  rows: Record<string, unknown>[]
): Promise<{ imported: number; skipped: number }> {
  const batch = writeBatch(db);
  let imported = 0;
  let skipped = 0;

  for (const row of rows) {
    const name = String(row['Client Name'] ?? row['name'] ?? '').trim();
    const code = String(row['Code'] ?? row['code'] ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
    if (name.length < 2 || code.length < 2) {
      skipped++;
      continue;
    }
    const id = makeDocId('cli', code);
    const termsDays = Number(row['Payment Terms Days'] ?? row['paymentTermsDays'] ?? 30) || 30;
    const contactName = String(row['Contact Name'] ?? '').trim();
    const contactEmail = String(row['Contact Email'] ?? '').trim();
    const contactPhone = String(row['Contact Phone'] ?? '').trim();
    const contactPersons: ClientContactPerson[] = contactName
      ? [{ name: contactName, email: contactEmail, phone: contactPhone }]
      : [];

    batch.set(doc(db, 'clients', id), {
      id,
      name,
      code,
      gst: String(row['GST'] ?? row['gst'] ?? '').trim().toUpperCase(),
      pan: String(row['PAN'] ?? row['pan'] ?? '').trim().toUpperCase(),
      address: String(row['Billing Address'] ?? row['address'] ?? '').trim(),
      contactPersons,
      billingCycle: String(row['Billing Cycle'] ?? 'Monthly').trim(),
      paymentTerms: `${termsDays} Days`,
      paymentTermsDays: termsDays,
      invoicePrefix: String(row['Invoice Prefix'] ?? code.slice(0, 6)).trim().toUpperCase(),
      logoUrl: null,
      status: 'active',
      ...buildCreateAuditFields(actorUid),
    });
    imported++;
  }

  if (imported > 0) {
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'clients');
    }
  }
  return { imported, skipped };
}

// ---------------------------------------------------------------------------
// SITES
// ---------------------------------------------------------------------------
export async function listSites(currentUser: UserRecord): Promise<SiteRecord[]> {
  try {
    const q =
      currentUser.orgType === 'client'
        ? query(collection(db, 'sites'), where('clientId', '==', currentUser.orgId), limit(200))
        : query(collection(db, 'sites'), where('isDeleted', '==', false), limit(300));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as SiteRecord).filter((s) => !s.isDeleted);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'sites');
  }
}

export interface SiteInput {
  clientId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  zoneId: string;
  shiftIds: string[];
  rules: SiteSecurityRules;
  status: 'active' | 'inactive';
}

export async function createSite(actorUid: string, input: SiteInput): Promise<SiteRecord> {
  const id = makeDocId('site', input.name);
  const payload = {
    id,
    clientId: input.clientId,
    name: input.name.trim(),
    address: input.address.trim(),
    lat: Number(input.lat),
    lng: Number(input.lng),
    zoneId: input.zoneId,
    shiftIds: input.shiftIds.slice(0, 50),
    rules: input.rules,
    status: input.status,
    ...buildCreateAuditFields(actorUid),
    isActive: input.status === 'active',
  };
  try {
    await setDoc(doc(db, 'sites', id), payload);
    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `sites/${id}`);
  }
}

export async function updateSite(actorUid: string, id: string, input: SiteInput): Promise<void> {
  try {
    await updateDoc(doc(db, 'sites', id), {
      name: input.name.trim(),
      address: input.address.trim(),
      lat: Number(input.lat),
      lng: Number(input.lng),
      zoneId: input.zoneId,
      shiftIds: input.shiftIds.slice(0, 50),
      rules: input.rules,
      status: input.status,
      isActive: input.status === 'active',
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `sites/${id}`);
  }
}

export async function toggleSiteStatus(
  actorUid: string,
  site: SiteRecord,
  nextStatus: 'active' | 'inactive'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'sites', site.id), {
      status: nextStatus,
      isActive: nextStatus === 'active',
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `sites/${site.id}`);
  }
}

export async function bulkImportSites(
  actorUid: string,
  rows: Record<string, unknown>[],
  clients: ClientRecord[],
  zones: ZoneRecord[]
): Promise<{ imported: number; skipped: number }> {
  const batch = writeBatch(db);
  let imported = 0;
  let skipped = 0;

  for (const row of rows) {
    const clientCode = String(row['Client Code'] ?? row['clientCode'] ?? '').trim().toUpperCase();
    const client = clients.find((c) => c.code.toUpperCase() === clientCode);
    const name = String(row['Site Name'] ?? row['name'] ?? '').trim();
    const address = String(row['Address'] ?? row['address'] ?? '').trim();
    const lat = Number(row['Latitude'] ?? row['lat'] ?? 0);
    const lng = Number(row['Longitude'] ?? row['lng'] ?? 0);
    const zoneCode = String(row['Zone Code'] ?? row['zoneCode'] ?? '').trim().toUpperCase();
    if (!client || name.length < 2 || address.length < 2 || Number.isNaN(lat) || Number.isNaN(lng)) {
      skipped++;
      continue;
    }
    const zone = zones.find(
      (z) => z.clientId === client.id && z.code.toUpperCase() === zoneCode
    );
    const id = makeDocId('site', `${client.code}_${name}`);
    batch.set(doc(db, 'sites', id), {
      id,
      clientId: client.id,
      name,
      address,
      lat,
      lng,
      zoneId: zone?.id ?? '',
      shiftIds: [],
      rules: {
        escortMandatoryNight:
          String(row['Guard Night'] ?? row['Escort Night'] ?? 'true').toLowerCase() !== 'false',
        femaleLastDropGuard: true,
        otpBoardingRequired: true,
        geofenceRadiusMeters: Number(row['Geofence Meters'] ?? 250) || 250,
        notes: String(row['Rules Notes'] ?? '').trim(),
      },
      status: 'active',
      ...buildCreateAuditFields(actorUid),
    });
    imported++;
  }

  if (imported > 0) {
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'sites');
    }
  }
  return { imported, skipped };
}

// ---------------------------------------------------------------------------
// ZONES & ZONE MAPPING
// ---------------------------------------------------------------------------
export async function listZones(currentUser: UserRecord): Promise<ZoneRecord[]> {
  try {
    const q =
      currentUser.orgType === 'client'
        ? query(collection(db, 'zones'), where('clientId', '==', currentUser.orgId), limit(300))
        : query(collection(db, 'zones'), where('isDeleted', '==', false), limit(400));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ZoneRecord).filter((z) => !z.isDeleted);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'zones');
  }
}

export interface ZoneInput {
  clientId: string;
  city?: string;
  name: string;
  code: string;
  description?: string;
  pincodes: string[];
  areas: string[];
  distanceBand: { minKm: number; maxKm: number };
  pricingModel: ZonePricingModel;
  guardMandatory?: boolean;
  status: 'active' | 'inactive';
}

export async function createZone(actorUid: string, input: ZoneInput): Promise<ZoneRecord> {
  const cleanCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const id = makeDocId('zone', cleanCode);
  const payload = {
    id,
    clientId: input.clientId,
    city: (input.city ?? '').trim(),
    name: input.name.trim(),
    code: cleanCode,
    description: (input.description ?? '').trim(),
    pincodes: Array.from(new Set(input.pincodes.map((p) => p.trim()).filter(Boolean))).slice(0, 500),
    areas: Array.from(new Set(input.areas.map((a) => a.trim()).filter(Boolean))).slice(0, 300),
    distanceBand: {
      minKm: Number(input.distanceBand.minKm) || 0,
      maxKm: Number(input.distanceBand.maxKm) || 0,
    },
    pricingModel: input.pricingModel,
    guardMandatory: Boolean(input.guardMandatory),
    status: input.status,
    ...buildCreateAuditFields(actorUid),
    isActive: input.status === 'active',
  };
  try {
    await setDoc(doc(db, 'zones', id), payload);
    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `zones/${id}`);
  }
}

export async function updateZone(actorUid: string, id: string, input: ZoneInput): Promise<void> {
  const cleanCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  try {
    await updateDoc(doc(db, 'zones', id), {
      city: (input.city ?? '').trim(),
      name: input.name.trim(),
      code: cleanCode,
      description: (input.description ?? '').trim(),
      pincodes: Array.from(new Set(input.pincodes.map((p) => p.trim()).filter(Boolean))).slice(0, 500),
      areas: Array.from(new Set(input.areas.map((a) => a.trim()).filter(Boolean))).slice(0, 300),
      distanceBand: {
        minKm: Number(input.distanceBand.minKm) || 0,
        maxKm: Number(input.distanceBand.maxKm) || 0,
      },
      pricingModel: input.pricingModel,
      guardMandatory: Boolean(input.guardMandatory),
      status: input.status,
      isActive: input.status === 'active',
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `zones/${id}`);
  }
}

export async function toggleZoneStatus(
  actorUid: string,
  zone: ZoneRecord,
  nextStatus: 'active' | 'inactive'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'zones', zone.id), {
      status: nextStatus,
      isActive: nextStatus === 'active',
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `zones/${zone.id}`);
  }
}

export async function bulkImportZones(
  actorUid: string,
  rows: Record<string, unknown>[],
  clients: ClientRecord[]
): Promise<{ imported: number; skipped: number }> {
  const batch = writeBatch(db);
  let imported = 0;
  let skipped = 0;

  for (const row of rows) {
    const clientCode = String(row['Client Code'] ?? row['clientCode'] ?? '').trim().toUpperCase();
    const client = clients.find((c) => c.code.toUpperCase() === clientCode);
    const name = String(row['Zone Name'] ?? row['name'] ?? '').trim();
    const code = String(row['Zone Code'] ?? row['code'] ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
    if (!client || name.length < 2 || code.length < 2) {
      skipped++;
      continue;
    }
    const pincodes = String(row['Pincodes'] ?? '')
      .split(/[,;|]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 500);
    const areas = String(row['Areas'] ?? '')
      .split(/[,;|]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 300);

    const guardMandRaw = String(row['Guard Mandatory'] ?? row['guardMandatory'] ?? 'false')
      .trim()
      .toLowerCase();
    const guardMandatory =
      guardMandRaw === 'true' || guardMandRaw === 'yes' || guardMandRaw === '1';

    const id = makeDocId('zone', `${client.code}_${code}`);
    batch.set(doc(db, 'zones', id), {
      id,
      clientId: client.id,
      city: String(row['City'] ?? '').trim(),
      name,
      code,
      description: String(row['Description'] ?? '').trim(),
      pincodes,
      areas,
      distanceBand: {
        minKm: Number(row['Min Km'] ?? 0) || 0,
        maxKm: Number(row['Max Km'] ?? 15) || 15,
      },
      pricingModel:
        String(row['Pricing Model'] ?? 'SITE_TO_ZONE').toUpperCase() === 'ZONE_TO_ZONE'
          ? 'ZONE_TO_ZONE'
          : 'SITE_TO_ZONE',
      guardMandatory,
      status: 'active',
      ...buildCreateAuditFields(actorUid),
    });
    imported++;
  }

  if (imported > 0) {
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'zones');
    }
  }
  return { imported, skipped };
}

export async function bulkImportPincodeZoneMapping(
  actorUid: string,
  rows: Record<string, unknown>[],
  clients: ClientRecord[],
  existingZones: ZoneRecord[]
): Promise<{ mapped: number; zonesUpdated: number; skipped: number }> {
  const zoneUpdates = new Map<string, { pincodes: Set<string>; areas: Set<string> }>();
  let mapped = 0;
  let skipped = 0;

  for (const row of rows) {
    const clientCode = String(row['Client Code'] ?? row['clientCode'] ?? '').trim().toUpperCase();
    const zoneCode = String(row['Zone Code'] ?? row['zoneCode'] ?? '').trim().toUpperCase();
    const pincode = String(row['Pincode'] ?? row['pincode'] ?? '').trim();
    const area = String(row['Area'] ?? row['area'] ?? '').trim();

    if (!zoneCode || (!pincode && !area)) {
      skipped++;
      continue;
    }

    const matchedClient = clientCode
      ? clients.find((c) => c.code.toUpperCase() === clientCode)
      : undefined;

    const targetZone = existingZones.find(
      (z) =>
        z.code.toUpperCase() === zoneCode &&
        (!matchedClient || z.clientId === matchedClient.id)
    );

    if (!targetZone) {
      skipped++;
      continue;
    }

    if (!zoneUpdates.has(targetZone.id)) {
      zoneUpdates.set(targetZone.id, {
        pincodes: new Set(targetZone.pincodes || []),
        areas: new Set(targetZone.areas || []),
      });
    }
    const bucket = zoneUpdates.get(targetZone.id)!;
    if (pincode) bucket.pincodes.add(pincode);
    if (area) bucket.areas.add(area);
    mapped++;
  }

  if (zoneUpdates.size > 0) {
    const batch = writeBatch(db);
    for (const [zoneId, sets] of zoneUpdates.entries()) {
      batch.update(doc(db, 'zones', zoneId), {
        pincodes: Array.from(sets.pincodes).slice(0, 500),
        areas: Array.from(sets.areas).slice(0, 300),
        ...buildUpdateAuditFields(actorUid),
      });
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'zones');
    }
  }

  return { mapped, zonesUpdated: zoneUpdates.size, skipped };
}

export function resolveAddressToZone(
  zones: ZoneRecord[],
  clientId: string,
  input: { pincode?: string; area?: string }
): ZoneRecord | null {
  const clientZones = zones.filter((z) => z.clientId === clientId && z.status === 'active');
  const pin = input.pincode?.trim();
  const areaLower = input.area?.trim().toLowerCase();

  if (pin) {
    const byPin = clientZones.find((z) => z.pincodes?.includes(pin));
    if (byPin) return byPin;
  }
  if (areaLower) {
    const byArea = clientZones.find((z) =>
      z.areas?.some((a) => a.toLowerCase().includes(areaLower) || areaLower.includes(a.toLowerCase()))
    );
    if (byArea) return byArea;
  }
  return null;
}

// ---------------------------------------------------------------------------
// SHIFTS
// ---------------------------------------------------------------------------
export async function listShifts(currentUser: UserRecord): Promise<ShiftRecord[]> {
  try {
    const q =
      currentUser.orgType === 'client'
        ? query(collection(db, 'shifts'), where('clientId', '==', currentUser.orgId), limit(200))
        : query(collection(db, 'shifts'), where('isDeleted', '==', false), limit(300));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ShiftRecord).filter((s) => !s.isDeleted);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'shifts');
  }
}

export interface ShiftInput {
  clientId: string;
  name: string;
  loginTime: string;
  logoutTime: string;
  tripType: ShiftTripType;
  nightFlag: boolean;
  days: string[];
  bufferMinutes: number;
  status: 'active' | 'inactive';
}

export async function createShift(actorUid: string, input: ShiftInput): Promise<ShiftRecord> {
  const id = makeDocId('shf', input.name);
  const payload = {
    id,
    clientId: input.clientId,
    name: input.name.trim(),
    loginTime: input.loginTime,
    logoutTime: input.logoutTime,
    tripType: input.tripType,
    nightFlag: Boolean(input.nightFlag),
    days: input.days.slice(0, 7),
    bufferMinutes: Number(input.bufferMinutes) || 0,
    status: input.status,
    ...buildCreateAuditFields(actorUid),
    isActive: input.status === 'active',
  };
  try {
    await setDoc(doc(db, 'shifts', id), payload);
    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `shifts/${id}`);
  }
}

export async function updateShift(actorUid: string, id: string, input: ShiftInput): Promise<void> {
  try {
    await updateDoc(doc(db, 'shifts', id), {
      name: input.name.trim(),
      loginTime: input.loginTime,
      logoutTime: input.logoutTime,
      tripType: input.tripType,
      nightFlag: Boolean(input.nightFlag),
      days: input.days.slice(0, 7),
      bufferMinutes: Number(input.bufferMinutes) || 0,
      status: input.status,
      isActive: input.status === 'active',
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shifts/${id}`);
  }
}

export async function toggleShiftStatus(
  actorUid: string,
  shift: ShiftRecord,
  nextStatus: 'active' | 'inactive'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'shifts', shift.id), {
      status: nextStatus,
      isActive: nextStatus === 'active',
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shifts/${shift.id}`);
  }
}

export async function bulkImportShifts(
  actorUid: string,
  rows: Record<string, unknown>[],
  clients: ClientRecord[]
): Promise<{ imported: number; skipped: number }> {
  const batch = writeBatch(db);
  let imported = 0;
  let skipped = 0;

  for (const row of rows) {
    const clientCode = String(row['Client Code'] ?? row['clientCode'] ?? '').trim().toUpperCase();
    const client = clients.find((c) => c.code.toUpperCase() === clientCode);
    const name = String(row['Shift Name'] ?? row['name'] ?? '').trim();
    const loginTime = String(row['Login Time'] ?? row['loginTime'] ?? '09:00').trim();
    const logoutTime = String(row['Logout Time'] ?? row['logoutTime'] ?? '18:00').trim();
    const rawType = String(row['Trip Type'] ?? 'BOTH').trim().toUpperCase();
    const tripType: ShiftTripType =
      rawType === 'PICKUP' || rawType === 'DROP' ? rawType : 'BOTH';

    if (!client || name.length < 2) {
      skipped++;
      continue;
    }

    const days = String(row['Days'] ?? 'Mon,Tue,Wed,Thu,Fri')
      .split(/[,;|]/)
      .map((d) => d.trim())
      .filter(Boolean)
      .slice(0, 7);

    const id = makeDocId('shf', `${client.code}_${name}`);
    batch.set(doc(db, 'shifts', id), {
      id,
      clientId: client.id,
      name,
      loginTime,
      logoutTime,
      tripType,
      nightFlag: String(row['Night Shift'] ?? 'false').toLowerCase() === 'true',
      days: days.length > 0 ? days : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      bufferMinutes: Number(row['Buffer Minutes'] ?? 30) || 30,
      status: 'active',
      ...buildCreateAuditFields(actorUid),
    });
    imported++;
  }

  if (imported > 0) {
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'shifts');
    }
  }
  return { imported, skipped };
}

// ---------------------------------------------------------------------------
// VEHICLE TYPES
// ---------------------------------------------------------------------------
export async function listVehicleTypes(): Promise<VehicleTypeRecord[]> {
  try {
    const q = query(collection(db, 'vehicleTypes'), where('isDeleted', '==', false), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as VehicleTypeRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'vehicleTypes');
  }
}

export interface VehicleTypeInput {
  code: string;
  name: string;
  totalSeats: number;
  usableSeats: number;
  fuelType: FuelType;
  ac: boolean;
  status: 'active' | 'inactive';
}

export async function createVehicleType(
  actorUid: string,
  input: VehicleTypeInput
): Promise<VehicleTypeRecord> {
  const cleanCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const id = makeDocId('vt', cleanCode);
  const payload = {
    id,
    code: cleanCode,
    name: input.name.trim(),
    totalSeats: Number(input.totalSeats),
    usableSeats: Number(input.usableSeats),
    fuelType: input.fuelType,
    ac: Boolean(input.ac),
    status: input.status,
    ...buildCreateAuditFields(actorUid),
    isActive: input.status === 'active',
  };
  try {
    await setDoc(doc(db, 'vehicleTypes', id), payload);
    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `vehicleTypes/${id}`);
  }
}

export async function updateVehicleType(
  actorUid: string,
  id: string,
  input: VehicleTypeInput
): Promise<void> {
  const cleanCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  try {
    await updateDoc(doc(db, 'vehicleTypes', id), {
      code: cleanCode,
      name: input.name.trim(),
      totalSeats: Number(input.totalSeats),
      usableSeats: Number(input.usableSeats),
      fuelType: input.fuelType,
      ac: Boolean(input.ac),
      status: input.status,
      isActive: input.status === 'active',
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `vehicleTypes/${id}`);
  }
}

export async function toggleVehicleTypeStatus(
  actorUid: string,
  vt: VehicleTypeRecord,
  nextStatus: 'active' | 'inactive'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'vehicleTypes', vt.id), {
      status: nextStatus,
      isActive: nextStatus === 'active',
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `vehicleTypes/${vt.id}`);
  }
}

export async function bulkImportVehicleTypes(
  actorUid: string,
  rows: Record<string, unknown>[]
): Promise<{ imported: number; skipped: number }> {
  const batch = writeBatch(db);
  let imported = 0;
  let skipped = 0;

  for (const row of rows) {
    const name = String(row['Name'] ?? row['name'] ?? '').trim();
    const code = String(row['Code'] ?? row['code'] ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
    const totalSeats = Number(row['Total Seats'] ?? row['totalSeats'] ?? 4);
    const usableSeats = Number(row['Usable Seats'] ?? row['usableSeats'] ?? totalSeats - 1);
    const rawFuel = String(row['Fuel Type'] ?? 'PETROL').trim().toUpperCase();
    const fuelType: FuelType = (['PETROL', 'DIESEL', 'CNG', 'EV', 'HYBRID'].includes(rawFuel)
      ? rawFuel
      : 'PETROL') as FuelType;

    if (name.length < 2 || code.length < 2 || usableSeats > totalSeats || totalSeats < 1) {
      skipped++;
      continue;
    }

    const id = makeDocId('vt', code);
    batch.set(doc(db, 'vehicleTypes', id), {
      id,
      code,
      name,
      totalSeats,
      usableSeats,
      fuelType,
      ac: String(row['AC'] ?? 'true').toLowerCase() !== 'false',
      status: 'active',
      ...buildCreateAuditFields(actorUid),
    });
    imported++;
  }

  if (imported > 0) {
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'vehicleTypes');
    }
  }
  return { imported, skipped };
}

// ---------------------------------------------------------------------------
// SAMPLE SEED DATA (ADMIN ONLY)
// ---------------------------------------------------------------------------
export async function seedSampleMasters(actorUid: string, existingClients: ClientRecord[]): Promise<{
  createdCounts: string;
}> {
  const batch = writeBatch(db);
  const audit = buildCreateAuditFields(actorUid);
  let writesCount = 0;

  // Use first active client or create a deterministic demo client
  let targetClientId = existingClients.find((c) => !c.isDeleted)?.id;
  if (!targetClientId) {
    targetClientId = 'cli_demo_techcorp';
    const cliRef = doc(db, 'clients', targetClientId);
    const cliSnap = await getDoc(cliRef);
    if (!cliSnap.exists()) {
      batch.set(cliRef, {
        id: targetClientId,
        name: 'TechCorp India Pvt Ltd',
        code: 'TECH01',
        gst: '29AABCT1234D1Z5',
        pan: 'AABCT1234D',
        address: 'Outer Ring Road, Bellandur, Bengaluru 560103',
        contactPersons: [
          {
            name: 'Ananya Rao',
            email: 'transport@techcorp.example.com',
            phone: '+91 98450 11223',
            designation: 'Admin Lead',
          },
        ],
        billingCycle: 'Monthly',
        paymentTerms: '30 Days',
        paymentTermsDays: 30,
        invoicePrefix: 'TECH',
        logoUrl: null,
        status: 'active',
        ...audit,
      });
      writesCount++;
    }
  }

  const demoVehicleTypes: Array<{
    id: string;
    code: string;
    name: string;
    totalSeats: number;
    usableSeats: number;
    fuelType: FuelType;
    ac: boolean;
  }> = [
    { id: 'vt_demo_sedan', code: 'SEDAN', name: 'Sedan (Dzire / Etios)', totalSeats: 4, usableSeats: 3, fuelType: 'CNG', ac: true },
    { id: 'vt_demo_suv', code: 'SUV_ERTIGA', name: 'SUV / Ertiga (6-Seater)', totalSeats: 6, usableSeats: 5, fuelType: 'CNG', ac: true },
    { id: 'vt_demo_tempo', code: 'TEMPO_12', name: 'Tempo Traveller (12-Seater)', totalSeats: 12, usableSeats: 11, fuelType: 'DIESEL', ac: true },
    { id: 'vt_demo_bus', code: 'BUS_26', name: 'Shuttle Bus (28-Seater)', totalSeats: 28, usableSeats: 26, fuelType: 'DIESEL', ac: true },
    { id: 'vt_demo_ev', code: 'EV_SEDAN', name: 'EV Sedan (Tigor EV)', totalSeats: 4, usableSeats: 3, fuelType: 'EV', ac: true },
  ];

  const demoZones = [
    {
      id: `zone_demo_core_${targetClientId.slice(-6)}`,
      clientId: targetClientId,
      city: 'Bengaluru',
      name: 'Zone A - Core ORR',
      code: 'ZONE_A',
      description: '0–8 km radius around campus',
      pincodes: ['560103', '560102', '560034'],
      areas: ['Bellandur', 'HSR Layout', 'Koramangala'],
      distanceBand: { minKm: 0, maxKm: 8 },
      pricingModel: 'SITE_TO_ZONE',
    },
    {
      id: `zone_demo_east_${targetClientId.slice(-6)}`,
      clientId: targetClientId,
      city: 'Bengaluru',
      name: 'Zone B - East IT Corridor',
      code: 'ZONE_B',
      description: '8–18 km Whitefield & Marathahalli belt',
      pincodes: ['560037', '560066', '560048'],
      areas: ['Marathahalli', 'Whitefield', 'Brookefield'],
      distanceBand: { minKm: 8, maxKm: 18 },
      pricingModel: 'SITE_TO_ZONE',
    },
    {
      id: `zone_demo_north_${targetClientId.slice(-6)}`,
      clientId: targetClientId,
      city: 'Bengaluru',
      name: 'Zone C - Outer Ring',
      code: 'ZONE_C',
      description: '18–30 km extended pickup corridor',
      pincodes: ['560043', '560064', '560092'],
      areas: ['Hebbal', 'Yelahanka', 'Kalyan Nagar'],
      distanceBand: { minKm: 18, maxKm: 30 },
      pricingModel: 'ZONE_TO_ZONE',
    },
  ];

  const demoShifts = [
    {
      id: `shf_demo_morning_${targetClientId.slice(-6)}`,
      clientId: targetClientId,
      name: 'Morning General (09:00–18:00)',
      loginTime: '09:00',
      logoutTime: '18:00',
      tripType: 'BOTH',
      nightFlag: false,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      bufferMinutes: 30,
    },
    {
      id: `shf_demo_uk_${targetClientId.slice(-6)}`,
      clientId: targetClientId,
      name: 'UK Shift (14:00–23:00)',
      loginTime: '14:00',
      logoutTime: '23:00',
      tripType: 'DROP',
      nightFlag: true,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      bufferMinutes: 30,
    },
    {
      id: `shf_demo_night_${targetClientId.slice(-6)}`,
      clientId: targetClientId,
      name: 'US Night Shift (22:00–06:00)',
      loginTime: '22:00',
      logoutTime: '06:00',
      tripType: 'BOTH',
      nightFlag: true,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      bufferMinutes: 45,
    },
  ];

  const siteId = `site_demo_main_${targetClientId.slice(-6)}`;

  const existingChecks = await Promise.all([
    ...demoVehicleTypes.map((vt) => getDoc(doc(db, 'vehicleTypes', vt.id))),
    ...demoZones.map((z) => getDoc(doc(db, 'zones', z.id))),
    ...demoShifts.map((s) => getDoc(doc(db, 'shifts', s.id))),
    getDoc(doc(db, 'sites', siteId)),
  ]);

  let cursor = 0;
  for (const vt of demoVehicleTypes) {
    if (!existingChecks[cursor++].exists()) {
      batch.set(doc(db, 'vehicleTypes', vt.id), { ...vt, status: 'active', ...audit });
      writesCount++;
    }
  }
  for (const z of demoZones) {
    if (!existingChecks[cursor++].exists()) {
      batch.set(doc(db, 'zones', z.id), { ...z, status: 'active', ...audit });
      writesCount++;
    }
  }
  for (const s of demoShifts) {
    if (!existingChecks[cursor++].exists()) {
      batch.set(doc(db, 'shifts', s.id), { ...s, status: 'active', ...audit });
      writesCount++;
    }
  }
  if (!existingChecks[cursor].exists()) {
    batch.set(doc(db, 'sites', siteId), {
      id: siteId,
      clientId: targetClientId,
      name: 'Bellandur TechCampus',
      address: 'Ecospace Business Park, Bellandur, Bengaluru 560103',
      lat: 12.9279,
      lng: 77.6812,
      zoneId: demoZones[0].id,
      shiftIds: demoShifts.map((s) => s.id),
      rules: {
        escortMandatoryNight: true,
        femaleLastDropGuard: true,
        otpBoardingRequired: true,
        geofenceRadiusMeters: 250,
        notes: 'Guard mandatory between 20:00 and 06:00.',
      },
      status: 'active',
      ...audit,
    });
    writesCount++;
  }

  if (writesCount === 0) {
    return { createdCounts: '0 new items (sample masters already exist)' };
  }

  try {
    await batch.commit();
    return {
      createdCounts: `${writesCount} sample master records (vehicle types, zones, shifts & site)`,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'masters_seed');
  }
}
