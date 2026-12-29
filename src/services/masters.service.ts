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
import {
  cleanCellText,
  cleanPincode,
  extractPincodesFromCell,
  yieldToBrowser,
  type ParsedExcelRow,
} from '../lib/excel';
import {
  checkOutsideDelhiNcr,
  getDefaultLocation,
  NCR_STANDARD_ZONES_DISPLAY,
  normalizeCityCode,
  resolveNcrStandardZone,
  type DefaultCityCode,
} from '../lib/locationDefaults';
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

export const MAX_ZONE_PINCODES = 3000;
export const MAX_ZONE_AREAS = 3000;
export const BULK_IMPORT_BATCH_SIZE = 400;
const BULK_IMPORT_MAX_RETRIES = 3;

export interface BulkImportProgress {
  phase: string;
  done: number;
  total: number;
  label: string;
}

export interface BulkImportErrorRow {
  rowNumber: number;
  reason: string;
  raw: Record<string, unknown>;
}

export interface BulkImportReasonCounts {
  missingClient: number;
  missingRequired: number;
  zoneNotFound: number;
  invalidPincode: number;
  invalidCoords: number;
  duplicate: number;
  limitReached: number;
  other: number;
}

export interface ZoneLimitWarning {
  zoneId: string;
  zoneCode: string;
  zoneName: string;
  field: 'pincodes' | 'areas';
  limit: number;
  droppedCount: number;
}

export interface BulkImportResult {
  created: number;
  updated: number;
  skipped: number;
  imported: number; // created + updated (legacy alias)
  mapped?: number;
  zonesUpdated?: number;
  reasonCounts: BulkImportReasonCounts;
  errorRows: BulkImportErrorRow[];
  warnings: string[];
  limitWarnings: ZoneLimitWarning[];
  outsideNcrCount: number;
}

export function emptyReasonCounts(): BulkImportReasonCounts {
  return {
    missingClient: 0,
    missingRequired: 0,
    zoneNotFound: 0,
    invalidPincode: 0,
    invalidCoords: 0,
    duplicate: 0,
    limitReached: 0,
    other: 0,
  };
}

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

function makeDeterministicId(prefix: string, seed: string): string {
  const clean = seed
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 96);
  return `${prefix}_${clean || 'item'}`.slice(0, 120);
}

function shortHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).toUpperCase().slice(0, 4).padStart(4, '0');
}

export function generateZoneCodeFromName(name: string, usedCodes: Set<string>): string {
  const base = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20);
  let candidate = base.length >= 2 ? base : `ZN_${shortHash(name)}`;
  if (!usedCodes.has(candidate)) {
    usedCodes.add(candidate);
    return candidate;
  }
  let suffix = 2;
  while (suffix < 9999) {
    const suffixed = `${base.slice(0, 19)}_${suffix}`.slice(0, 24);
    if (!usedCodes.has(suffixed)) {
      usedCodes.add(suffixed);
      return suffixed;
    }
    suffix++;
  }
  const hashed = `ZN_${shortHash(name + Date.now())}`.slice(0, 24);
  usedCodes.add(hashed);
  return hashed;
}

interface BatchWriteOp {
  type: 'set' | 'update';
  collection: string;
  id: string;
  data: Record<string, unknown>;
}

/**
 * Sequential chunked Firestore batch writer (400 ops/batch) with automatic retry & progress bar callback.
 */
async function commitBatchChunks(
  ops: BatchWriteOp[],
  options?: {
    chunkSize?: number;
    maxRetries?: number;
    onProgress?: (progress: BulkImportProgress) => void;
    phaseLabel?: string;
  }
): Promise<void> {
  if (ops.length === 0) return;
  const chunkSize = options?.chunkSize ?? BULK_IMPORT_BATCH_SIZE;
  const maxRetries = options?.maxRetries ?? BULK_IMPORT_MAX_RETRIES;
  const phase = options?.phaseLabel ?? 'Saving';
  const total = ops.length;

  for (let i = 0; i < total; i += chunkSize) {
    const slice = ops.slice(i, i + chunkSize);
    let attempt = 0;
    let lastErr: unknown = null;

    while (attempt < maxRetries) {
      attempt++;
      try {
        const batch = writeBatch(db);
        for (const op of slice) {
          const ref = doc(db, op.collection, op.id);
          if (op.type === 'set') {
            batch.set(ref, op.data);
          } else {
            batch.update(ref, op.data);
          }
        }
        await batch.commit();
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        // Do not retry deterministic permission/validation errors
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('permission') || msg.includes('invalid-argument') || attempt >= maxRetries) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt - 1)));
      }
    }

    if (lastErr) throw lastErr;
    const done = Math.min(i + slice.length, total);
    options?.onProgress?.({
      phase,
      done,
      total,
      label: `${phase} ${done.toLocaleString()} of ${total.toLocaleString()}`,
    });
    await yieldToBrowser();
  }
}

function normalizeRowsInput(rows: Array<Record<string, unknown> | ParsedExcelRow>): ParsedExcelRow[] {
  if (rows.length === 0) return [];
  const first = rows[0] as ParsedExcelRow;
  if (first && typeof first.rowNumber === 'number' && first.values && typeof first.values === 'object') {
    return rows as ParsedExcelRow[];
  }
  return (rows as Record<string, unknown>[]).map((values, idx) => ({
    rowNumber: idx + 2,
    values,
  }));
}

function getFieldVal(
  raw: Record<string, unknown>,
  mappedHeader: string | undefined,
  fallbackKeys: string[]
): unknown {
  if (mappedHeader && mappedHeader in raw) return raw[mappedHeader];
  for (const k of fallbackKeys) {
    if (k in raw) return raw[k];
  }
  return '';
}

export const DELHI_NCR_PINCODE_ZONE_TEMPLATE_HEADERS = [
  'Client Code',
  'Zone Code',
  'Zone Name',
  'City',
  'State',
  'Pincode',
  'Area',
];

export const DELHI_NCR_PINCODE_ZONE_TEMPLATE_ROWS: Record<string, unknown>[] = [
  {
    'Client Code': 'TECH01',
    'Zone Code': 'DEL',
    'Zone Name': 'Delhi',
    City: 'Delhi',
    State: 'Delhi',
    Pincode: '110075',
    Area: 'Dwarka Sector 10 (SAMPLE)',
  },
  {
    'Client Code': 'TECH01',
    'Zone Code': 'GGN',
    'Zone Name': 'Gurugram',
    City: 'Gurugram',
    State: 'Haryana',
    Pincode: '122002',
    Area: 'DLF Cyber City (SAMPLE)',
  },
  {
    'Client Code': 'TECH01',
    'Zone Code': 'FBD',
    'Zone Name': 'Faridabad',
    City: 'Faridabad',
    State: 'Haryana',
    Pincode: '121001',
    Area: 'Sector 21C Market (SAMPLE)',
  },
  {
    'Client Code': 'TECH01',
    'Zone Code': 'NOD',
    'Zone Name': 'Noida',
    City: 'Noida',
    State: 'Uttar Pradesh',
    Pincode: '201309',
    Area: 'Sector 62 IT Park (SAMPLE)',
  },
  {
    'Client Code': 'TECH01',
    'Zone Code': 'GNOD',
    'Zone Name': 'Greater Noida',
    City: 'Greater Noida',
    State: 'Uttar Pradesh',
    Pincode: '201310',
    Area: 'Pari Chowk (SAMPLE)',
  },
];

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
  city?: DefaultCityCode | null;
  status: 'active' | 'inactive';
}

export async function createClient(actorUid: string, input: ClientInput): Promise<ClientRecord> {
  const cleanCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const id = makeDocId('cli', cleanCode);
  const cleanCity = normalizeCityCode(input.city) ?? null;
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
    city: cleanCity,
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
      after: { name: payload.name, code: payload.code, city: cleanCity },
    });
    // Best-effort seed default EN & HI message templates for this client on setup
    await seedDefaultMessageTemplatesForClient(actorUid, id).catch(() => 0);
    return {
      ...payload,
      logoUrl: payload.logoUrl ?? undefined,
      city: cleanCity,
      createdAt: null,
      updatedAt: null,
    };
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
  const cleanCity = normalizeCityCode(input.city) ?? null;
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
      city: cleanCity,
      status: input.status,
      isActive: input.status === 'active',
      ...buildUpdateAuditFields(actorUid),
    });
    await writeAuditLog({
      userId: actorUid,
      action: 'CLIENT_UPDATED',
      entity: 'clients',
      entityId: id,
      after: { name: input.name, code: cleanCode, status: input.status, city: cleanCity },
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
  rawRows: Array<Record<string, unknown> | ParsedExcelRow>,
  clients: ClientRecord[],
  zones: ZoneRecord[],
  options?: {
    fallbackClientId?: string;
    columnMap?: Record<string, string>;
    existingSites?: SiteRecord[];
    onProgress?: (progress: BulkImportProgress) => void;
  }
): Promise<BulkImportResult> {
  const rows = normalizeRowsInput(rawRows);
  const clientByCode = new Map(clients.map((c) => [c.code.trim().toUpperCase(), c]));
  const fallbackClient = options?.fallbackClientId
    ? clients.find((c) => c.id === options.fallbackClientId)
    : undefined;

  const zoneByClientAndCode = new Map<string, ZoneRecord>();
  for (const z of zones) {
    if (!z.isDeleted) {
      zoneByClientAndCode.set(`${z.clientId}::${z.code.trim().toUpperCase()}`, z);
    }
  }

  let existingSites = options?.existingSites;
  if (!existingSites) {
    const snap = await getDocs(
      query(collection(db, 'sites'), where('isDeleted', '==', false), limit(500))
    );
    existingSites = snap.docs.map((d) => d.data() as SiteRecord);
  }
  const existingByClientAndName = new Map<string, SiteRecord>();
  for (const s of existingSites) {
    existingByClientAndName.set(`${s.clientId}::${s.name.trim().toLowerCase()}`, s);
  }

  const reasonCounts = emptyReasonCounts();
  const errorRows: BulkImportErrorRow[] = [];
  const warningSet = new Set<string>();
  const ops: BatchWriteOp[] = [];
  const seenKeys = new Set<string>();
  let created = 0;
  let updated = 0;
  let approxCount = 0;
  let zoneMissingCount = 0;
  let guardInfoCount = 0;
  let outsideNcrCount = 0;

  const map = options?.columnMap;
  for (let i = 0; i < rows.length; i++) {
    const { rowNumber, values: row } = rows[i];
    if (i > 0 && i % 2500 === 0) await yieldToBrowser();

    const clientCode = cleanCellText(
      getFieldVal(row, map?.clientCode, ['Client Code', 'clientCode'])
    ).toUpperCase();
    const client = clientCode ? clientByCode.get(clientCode) : fallbackClient;

    if (!client) {
      reasonCounts.missingClient++;
      errorRows.push({
        rowNumber,
        reason: clientCode
          ? `Missing/unknown client "${clientCode}"`
          : 'Missing client (no Client Code and no fallback client selected)',
        raw: row,
      });
      continue;
    }

    const name = cleanCellText(
      getFieldVal(row, map?.siteName, ['Site Name', 'name'])
    ).slice(0, 120);
    const address = cleanCellText(
      getFieldVal(row, map?.address, ['Address', 'address'])
    ).slice(0, 300);

    if (name.length < 2 || address.length < 2) {
      reasonCounts.missingRequired++;
      errorRows.push({
        rowNumber,
        reason: 'Missing required Site Name or Address (min 2 characters each)',
        raw: row,
      });
      continue;
    }

    const dedupeKey = `${client.id}::${name.toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) {
      reasonCounts.duplicate++;
      errorRows.push({
        rowNumber,
        reason: `Duplicate site "${name}" for client ${client.code} in file`,
        raw: row,
      });
      continue;
    }
    seenKeys.add(dedupeKey);

    const latRaw = cleanCellText(getFieldVal(row, map?.lat, ['Latitude', 'lat']));
    const lngRaw = cleanCellText(getFieldVal(row, map?.lng, ['Longitude', 'lng']));
    const latParsed = latRaw === '' ? NaN : Number(latRaw);
    const lngParsed = lngRaw === '' ? NaN : Number(lngRaw);

    let lat: number;
    let lng: number;
    let isApprox = false;

    const latMissingOrZero = latRaw === '' || latParsed === 0;
    const lngMissingOrZero = lngRaw === '' || lngParsed === 0;

    if (latMissingOrZero || lngMissingOrZero) {
      const defLoc = getDefaultLocation(client.city);
      lat = defLoc.center.lat;
      lng = defLoc.center.lng;
      isApprox = true;
      approxCount++;
    } else if (
      Number.isNaN(latParsed) ||
      Number.isNaN(lngParsed) ||
      latParsed < 6 ||
      latParsed > 38 ||
      lngParsed < 68 ||
      lngParsed > 98
    ) {
      reasonCounts.invalidCoords++;
      errorRows.push({
        rowNumber,
        reason: `Invalid coordinates (${latRaw}, ${lngRaw}) — expected lat 6..38 and lng 68..98`,
        raw: row,
      });
      continue;
    } else {
      lat = latParsed;
      lng = lngParsed;
    }

    const zoneCode = cleanCellText(
      getFieldVal(row, map?.zoneCode, ['Zone Code', 'zoneCode'])
    ).toUpperCase();
    let zoneId = '';
    if (zoneCode) {
      const matchedZone = zoneByClientAndCode.get(`${client.id}::${zoneCode}`);
      if (matchedZone) {
        zoneId = matchedZone.id;
      } else {
        zoneMissingCount++;
      }
    }

    if (checkOutsideDelhiNcr({ address, zone: zoneCode })) {
      outsideNcrCount++;
    }

    // Guard Night / Guard Mandatory are informational ONLY — do NOT toggle guard/escort rules automatically.
    const guardNightRaw = cleanCellText(
      getFieldVal(row, map?.guardNight, ['Guard Night', 'Escort Night'])
    );
    const guardMandRaw = cleanCellText(
      getFieldVal(row, map?.guardMandatory, ['Guard Mandatory', 'Guard Required'])
    );
    const userNotes = cleanCellText(
      getFieldVal(row, map?.notes, ['Rules Notes', 'Notes', 'notes'])
    );
    const infoParts: string[] = [];
    if (userNotes) infoParts.push(userNotes);
    if (isApprox) infoParts.push('Location approximate, please pin the site on the map.');
    if (guardNightRaw) {
      guardInfoCount++;
      infoParts.push(`Guard Night (info only): ${guardNightRaw}`);
    }
    if (guardMandRaw) {
      guardInfoCount++;
      infoParts.push(`Guard Mandatory (info only): ${guardMandRaw}`);
    }
    const mergedNotes = infoParts.join(' | ').slice(0, 400);

    const geofenceVal =
      Number(cleanCellText(getFieldVal(row, map?.geofenceMeters, ['Geofence Meters']))) || 250;

    const existingSite = existingByClientAndName.get(dedupeKey);
    if (existingSite) {
      ops.push({
        type: 'update',
        collection: 'sites',
        id: existingSite.id,
        data: {
          name,
          address,
          lat,
          lng,
          zoneId: zoneId || existingSite.zoneId || '',
          shiftIds: (existingSite.shiftIds ?? []).slice(0, 50),
          rules: {
            ...existingSite.rules,
            geofenceRadiusMeters: geofenceVal,
            notes: mergedNotes || existingSite.rules?.notes || '',
          },
          status: 'active',
          isActive: true,
          ...buildUpdateAuditFields(actorUid),
        },
      });
      updated++;
    } else {
      const id = makeDeterministicId('site', `${client.code}_${name}`);
      ops.push({
        type: 'set',
        collection: 'sites',
        id,
        data: {
          id,
          clientId: client.id,
          name,
          address,
          lat,
          lng,
          zoneId,
          shiftIds: [],
          rules: {
            escortMandatoryNight: false,
            femaleLastDropGuard: false,
            otpBoardingRequired: false,
            geofenceRadiusMeters: geofenceVal,
            notes: mergedNotes,
          },
          status: 'active',
          ...buildCreateAuditFields(actorUid),
        },
      });
      created++;
    }
  }

  if (approxCount > 0) {
    warningSet.add(
      `${approxCount} site(s): Location approximate, please pin the site on the map.`
    );
  }
  if (zoneMissingCount > 0) {
    warningSet.add(
      `${zoneMissingCount} site(s) referenced an unknown Zone Code and were imported without a zone.`
    );
  }
  if (guardInfoCount > 0) {
    warningSet.add(
      'Guard Night / Guard Mandatory columns were imported as informational notes only; guard rules were not enabled automatically.'
    );
  }
  if (outsideNcrCount > 0) {
    warningSet.add(
      `${outsideNcrCount} site(s) appear outside Delhi NCR (warning only — imported).`
    );
  }

  if (ops.length > 0) {
    try {
      await commitBatchChunks(ops, {
        onProgress: options?.onProgress,
        phaseLabel: 'Saving sites',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'sites');
    }
  }

  return {
    created,
    updated,
    skipped: errorRows.length,
    imported: created + updated,
    reasonCounts,
    errorRows,
    warnings: Array.from(warningSet),
    limitWarnings: [],
    outsideNcrCount,
  };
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
  const cleanCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
  const uniquePincodes = Array.from(
    new Set(input.pincodes.map((p) => cleanCellText(p)).filter(Boolean))
  );
  const uniqueAreas = Array.from(
    new Set(input.areas.map((a) => cleanCellText(a)).filter(Boolean))
  );
  if (uniquePincodes.length > MAX_ZONE_PINCODES) {
    throw new Error(
      `Zone "${input.name}" has ${uniquePincodes.length.toLocaleString()} pincodes, exceeding the limit of ${MAX_ZONE_PINCODES.toLocaleString()}.`
    );
  }
  if (uniqueAreas.length > MAX_ZONE_AREAS) {
    throw new Error(
      `Zone "${input.name}" has ${uniqueAreas.length.toLocaleString()} areas, exceeding the limit of ${MAX_ZONE_AREAS.toLocaleString()}.`
    );
  }

  const id = makeDocId('zone', cleanCode);
  const payload = {
    id,
    clientId: input.clientId,
    city: (input.city ?? '').trim().slice(0, 80),
    name: input.name.trim().slice(0, 100),
    code: cleanCode,
    description: (input.description ?? '').trim().slice(0, 250),
    pincodes: uniquePincodes,
    areas: uniqueAreas,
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
  const cleanCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
  const uniquePincodes = Array.from(
    new Set(input.pincodes.map((p) => cleanCellText(p)).filter(Boolean))
  );
  const uniqueAreas = Array.from(
    new Set(input.areas.map((a) => cleanCellText(a)).filter(Boolean))
  );
  if (uniquePincodes.length > MAX_ZONE_PINCODES) {
    throw new Error(
      `Zone "${input.name}" has ${uniquePincodes.length.toLocaleString()} pincodes, exceeding the limit of ${MAX_ZONE_PINCODES.toLocaleString()}.`
    );
  }
  if (uniqueAreas.length > MAX_ZONE_AREAS) {
    throw new Error(
      `Zone "${input.name}" has ${uniqueAreas.length.toLocaleString()} areas, exceeding the limit of ${MAX_ZONE_AREAS.toLocaleString()}.`
    );
  }
  try {
    await updateDoc(doc(db, 'zones', id), {
      city: (input.city ?? '').trim().slice(0, 80),
      name: input.name.trim().slice(0, 100),
      code: cleanCode,
      description: (input.description ?? '').trim().slice(0, 250),
      pincodes: uniquePincodes,
      areas: uniqueAreas,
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

/**
 * Ensures the 5 standard Delhi NCR zones (DEL, GGN, FBD, NOD, GNOD) exist for a client.
 * Idempotent: skips any code that already exists and never overwrites mapped pincodes or areas.
 */
export async function ensureStandardNcrZones(
  actorUid: string,
  client: ClientRecord,
  existingZones: ZoneRecord[]
): Promise<{ created: string[]; skipped: string[] }> {
  const existingCodes = new Set(
    existingZones
      .filter((z) => !z.isDeleted && z.clientId === client.id)
      .map((z) => z.code.trim().toUpperCase())
  );

  const ops: BatchWriteOp[] = [];
  const created: string[] = [];
  const skipped: string[] = [];

  for (const spec of NCR_STANDARD_ZONES_DISPLAY) {
    if (existingCodes.has(spec.code)) {
      skipped.push(spec.code);
      continue;
    }
    const id = makeDeterministicId('zone', `${client.code}_${spec.code}`);
    ops.push({
      type: 'set',
      collection: 'zones',
      id,
      data: {
        id,
        clientId: client.id,
        city: spec.city,
        name: spec.name,
        code: spec.code,
        description: spec.description,
        pincodes: [],
        areas: [],
        distanceBand: { minKm: 0, maxKm: 35 },
        pricingModel: 'SITE_TO_ZONE',
        guardMandatory: false,
        status: 'active',
        ...buildCreateAuditFields(actorUid),
        isActive: true,
      },
    });
    created.push(spec.code);
  }

  if (ops.length > 0) {
    try {
      await commitBatchChunks(ops, { phaseLabel: 'Creating NCR zones' });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'zones');
    }
  }

  return { created, skipped };
}

export async function bulkImportZones(
  actorUid: string,
  rawRows: Array<Record<string, unknown> | ParsedExcelRow>,
  clients: ClientRecord[],
  options?: {
    fallbackClientId?: string;
    columnMap?: Record<string, string>;
    existingZones?: ZoneRecord[];
    onProgress?: (progress: BulkImportProgress) => void;
  }
): Promise<BulkImportResult> {
  const rows = normalizeRowsInput(rawRows);
  const clientByCode = new Map(clients.map((c) => [c.code.trim().toUpperCase(), c]));
  const fallbackClient = options?.fallbackClientId
    ? clients.find((c) => c.id === options.fallbackClientId)
    : undefined;

  let existingZones = options?.existingZones;
  if (!existingZones) {
    const snap = await getDocs(
      query(collection(db, 'zones'), where('isDeleted', '==', false), limit(1000))
    );
    existingZones = snap.docs.map((d) => d.data() as ZoneRecord);
  }
  const existingByClientAndCode = new Map<string, ZoneRecord>();
  for (const z of existingZones) {
    existingByClientAndCode.set(`${z.clientId}::${z.code.trim().toUpperCase()}`, z);
  }

  const reasonCounts = emptyReasonCounts();
  const errorRows: BulkImportErrorRow[] = [];
  const limitWarnings: ZoneLimitWarning[] = [];
  const warningSet = new Set<string>();
  const queuedByKey = new Map<
    string,
    {
      existing?: ZoneRecord;
      id: string;
      client: ClientRecord;
      city: string;
      name: string;
      code: string;
      description: string;
      pincodes: Set<string>;
      areas: Set<string>;
      distanceBand: { minKm: number; maxKm: number };
      pricingModel: ZonePricingModel;
      guardMandatory: boolean;
    }
  >();
  let outsideNcrCount = 0;

  const map = options?.columnMap;
  for (let i = 0; i < rows.length; i++) {
    const { rowNumber, values: row } = rows[i];
    if (i > 0 && i % 2500 === 0) await yieldToBrowser();

    const clientCode = cleanCellText(
      getFieldVal(row, map?.clientCode, ['Client Code', 'clientCode'])
    ).toUpperCase();
    const client = clientCode ? clientByCode.get(clientCode) : fallbackClient;
    if (!client) {
      reasonCounts.missingClient++;
      errorRows.push({
        rowNumber,
        reason: clientCode
          ? `Missing/unknown client "${clientCode}"`
          : 'Missing client (no Client Code and no fallback client selected)',
        raw: row,
      });
      continue;
    }

    const rawName = cleanCellText(
      getFieldVal(row, map?.zoneName, ['Zone Name', 'name'])
    ).slice(0, 100);
    const rawCodeInput = cleanCellText(
      getFieldVal(row, map?.zoneCode, ['Zone Code', 'code'])
    );
    const rawCity = cleanCellText(getFieldVal(row, map?.city, ['City', 'city'])).slice(0, 80);

    const ncrSpec =
      resolveNcrStandardZone(rawCodeInput) ||
      resolveNcrStandardZone(rawName) ||
      (!rawName && !rawCodeInput ? resolveNcrStandardZone(rawCity) : null);

    let code = rawCodeInput
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 24);
    let name = rawName;
    if (!code && ncrSpec) code = ncrSpec.code;
    if (!code && name.length >= 2) {
      code = name
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 24);
    }
    if (!name && ncrSpec) name = ncrSpec.name;
    if (!name && code.length >= 2) name = code;

    if (name.length < 2 || code.length < 2) {
      reasonCounts.missingRequired++;
      errorRows.push({
        rowNumber,
        reason: 'Missing Zone Name or Zone Code (min 2 characters each)',
        raw: row,
      });
      continue;
    }

    const rawPins = cleanCellText(
      getFieldVal(row, map?.pincodes, ['Pincodes', 'Pincode', 'pincodes'])
    )
      .split(/[,;|]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const validPinSet = new Set<string>();
    const badPins: string[] = [];
    for (const p of rawPins) {
      const check = cleanPincode(p);
      if (check.valid) validPinSet.add(check.value);
      else badPins.push(p);
    }
    if (badPins.length > 0) {
      reasonCounts.invalidPincode += badPins.length;
      warningSet.add(
        `Zone ${code}: skipped invalid pincode(s) (${badPins.slice(0, 3).join(', ')}${badPins.length > 3 ? '…' : ''}).`
      );
    }

    const areaSet = new Set<string>(
      cleanCellText(getFieldVal(row, map?.areas, ['Areas', 'Area', 'areas']))
        .split(/[,;|]/)
        .map((s) => cleanCellText(s))
        .filter(Boolean)
    );

    const city = (rawCity || ncrSpec?.city || '').slice(0, 80);
    const description = cleanCellText(
      getFieldVal(row, map?.description, ['Description', 'description'])
    ).slice(0, 250);
    const guardMandRaw = cleanCellText(
      getFieldVal(row, map?.guardMandatory, ['Guard Mandatory', 'guardMandatory'])
    ).toLowerCase();
    const guardMandatory =
      guardMandRaw === 'true' || guardMandRaw === 'yes' || guardMandRaw === '1';

    const pricingModel: ZonePricingModel =
      cleanCellText(getFieldVal(row, map?.pricingModel, ['Pricing Model'])).toUpperCase() ===
      'ZONE_TO_ZONE'
        ? 'ZONE_TO_ZONE'
        : 'SITE_TO_ZONE';

    const distanceBand = {
      minKm: Number(cleanCellText(getFieldVal(row, map?.minKm, ['Min Km']))) || 0,
      maxKm: Number(cleanCellText(getFieldVal(row, map?.maxKm, ['Max Km']))) || 15,
    };

    const dedupeKey = `${client.id}::${code}`;
    const existing = existingByClientAndCode.get(dedupeKey);
    const queued = queuedByKey.get(dedupeKey);
    if (queued) {
      // Merge pincodes and areas when multiple rows target the same zone (supports 1-pincode-per-row sheets)
      for (const p of validPinSet) queued.pincodes.add(p);
      for (const a of areaSet) queued.areas.add(a);
      if (!queued.city && city) queued.city = city;
      if (!queued.description && description) queued.description = description;
      continue;
    }

    const mergedPins = new Set<string>(existing?.pincodes ?? []);
    for (const p of validPinSet) mergedPins.add(p);
    const mergedAreas = new Set<string>(existing?.areas ?? []);
    for (const a of areaSet) mergedAreas.add(a);

    queuedByKey.set(dedupeKey, {
      existing,
      id: existing?.id ?? makeDeterministicId('zone', `${client.code}_${code}`),
      client,
      city: city || existing?.city || '',
      name: existing?.name || name,
      code,
      description: description || existing?.description || '',
      pincodes: mergedPins,
      areas: mergedAreas,
      distanceBand,
      pricingModel,
      guardMandatory,
    });
  }

  const ops: BatchWriteOp[] = [];
  let created = 0;
  let updated = 0;

  for (const item of queuedByKey.values()) {
    const finalPins = Array.from(item.pincodes);
    const finalAreas = Array.from(item.areas);
    if (finalPins.length > MAX_ZONE_PINCODES) {
      const dropped = finalPins.length - MAX_ZONE_PINCODES;
      reasonCounts.limitReached += dropped;
      limitWarnings.push({
        zoneId: item.id,
        zoneCode: item.code,
        zoneName: item.name,
        field: 'pincodes',
        limit: MAX_ZONE_PINCODES,
        droppedCount: dropped,
      });
    }
    if (finalAreas.length > MAX_ZONE_AREAS) {
      const dropped = finalAreas.length - MAX_ZONE_AREAS;
      reasonCounts.limitReached += dropped;
      limitWarnings.push({
        zoneId: item.id,
        zoneCode: item.code,
        zoneName: item.name,
        field: 'areas',
        limit: MAX_ZONE_AREAS,
        droppedCount: dropped,
      });
    }

    const cappedPins = finalPins.slice(0, MAX_ZONE_PINCODES);
    const cappedAreas = finalAreas.slice(0, MAX_ZONE_AREAS);

    if (
      checkOutsideDelhiNcr({
        city: item.city,
        zone: item.name,
        pincode: cappedPins[0] ?? '',
        address: cappedAreas[0] ?? '',
      })
    ) {
      outsideNcrCount++;
    }

    if (item.existing) {
      ops.push({
        type: 'update',
        collection: 'zones',
        id: item.id,
        data: {
          city: item.city,
          name: item.name,
          code: item.code,
          description: item.description,
          pincodes: cappedPins,
          areas: cappedAreas,
          distanceBand: item.distanceBand,
          pricingModel: item.pricingModel,
          guardMandatory: item.guardMandatory,
          status: 'active',
          isActive: true,
          ...buildUpdateAuditFields(actorUid),
        },
      });
      updated++;
    } else {
      ops.push({
        type: 'set',
        collection: 'zones',
        id: item.id,
        data: {
          id: item.id,
          clientId: item.client.id,
          city: item.city,
          name: item.name,
          code: item.code,
          description: item.description,
          pincodes: cappedPins,
          areas: cappedAreas,
          distanceBand: item.distanceBand,
          pricingModel: item.pricingModel,
          guardMandatory: item.guardMandatory,
          status: 'active',
          ...buildCreateAuditFields(actorUid),
        },
      });
      created++;
    }
  }

  for (const lw of limitWarnings) {
    warningSet.add(
      `Limit reached for zone "${lw.zoneName}" (${lw.zoneCode}): ${lw.droppedCount.toLocaleString()} ${lw.field} could not be added (max ${lw.limit.toLocaleString()}).`
    );
  }
  if (outsideNcrCount > 0) {
    warningSet.add(
      `${outsideNcrCount} zone(s) appear outside Delhi NCR (warning only — imported).`
    );
  }

  if (ops.length > 0) {
    try {
      await commitBatchChunks(ops, {
        onProgress: options?.onProgress,
        phaseLabel: 'Saving zones',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'zones');
    }
  }

  return {
    created,
    updated,
    skipped: errorRows.length,
    imported: created + updated,
    reasonCounts,
    errorRows,
    warnings: Array.from(warningSet),
    limitWarnings,
    outsideNcrCount,
  };
}

// ---------------------------------------------------------------------------
// PINCODE -> ZONE (3 MODES: MAP_EXISTING, CREATE_AUTO, MIXED)
// ---------------------------------------------------------------------------
export type PincodeMappingMode = 'MAP_EXISTING' | 'CREATE_AUTO' | 'MIXED';
export type PincodeGroupBy = 'zoneName' | 'city' | 'area';
export type PincodeConflictStrategy = 'KEEP_FIRST' | 'KEEP_LAST' | 'ALLOW_BOTH';

export interface PincodeZoneColumnMapping {
  clientCode: string;
  zoneCode: string;
  zoneName: string;
  pincode: string;
  area: string;
  city: string;
  state: string;
}

export interface PincodeConflictItem {
  pincode: string;
  clientCode: string;
  zoneCodes: string[];
  zoneNames: string[];
  resolvedTo: string;
}

export interface PlannedZoneMutation {
  isNew: boolean;
  zoneId: string;
  clientId: string;
  clientCode: string;
  code: string;
  name: string;
  city: string;
  existingPincodes: string[];
  existingAreas: string[];
  finalPincodes: string[];
  finalAreas: string[];
  addedPincodesCount: number;
  addedAreasCount: number;
  droppedPincodesCount: number;
  droppedAreasCount: number;
  hasChanges: boolean;
}

export interface ZoneImportSummary {
  code: string;
  name: string;
  rowsRead: number;
  uniquePincodesExisting: number;
  uniquePincodesNew: number;
  uniquePincodesTotal: number;
  uniqueAreasExisting: number;
  uniqueAreasNew: number;
  uniqueAreasTotal: number;
  duplicatePinRows: number;
}

export interface PincodeZonePreview {
  mode: PincodeMappingMode;
  groupBy: PincodeGroupBy;
  conflictStrategy: PincodeConflictStrategy;
  totalRows: number;
  zonesToCreate: number;
  zonesToUpdate: number;
  unchangedZones: number;
  pincodesToAdd: number;
  areasToAdd: number;
  duplicatePinRowCount: number;
  zoneSummaries: ZoneImportSummary[];
  skippedCount: number;
  reasonCounts: BulkImportReasonCounts;
  errorRows: BulkImportErrorRow[];
  conflicts: PincodeConflictItem[];
  limitWarnings: ZoneLimitWarning[];
  outsideNcrCount: number;
  outsideNcrSample: string;
  mutations: PlannedZoneMutation[];
}

export async function planPincodeZoneMapping(params: {
  rows: Array<Record<string, unknown> | ParsedExcelRow>;
  columnMap: Partial<PincodeZoneColumnMapping>;
  mode: PincodeMappingMode;
  groupBy: PincodeGroupBy;
  conflictStrategy: PincodeConflictStrategy;
  fallbackClientId?: string;
  clients: ClientRecord[];
  existingZones: ZoneRecord[];
}): Promise<PincodeZonePreview> {
  const rows = normalizeRowsInput(params.rows);
  const { columnMap, mode, groupBy, conflictStrategy, clients, existingZones } = params;

  const clientByCode = new Map(clients.map((c) => [c.code.trim().toUpperCase(), c]));
  const fallbackClient = params.fallbackClientId
    ? clients.find((c) => c.id === params.fallbackClientId)
    : undefined;

  const existingByClientAndCode = new Map<string, ZoneRecord>();
  const existingByCode = new Map<string, ZoneRecord>();
  const usedCodesByClient = new Map<string, Set<string>>();

  for (const z of existingZones) {
    if (z.isDeleted) continue;
    const codeUpper = z.code.trim().toUpperCase();
    existingByClientAndCode.set(`${z.clientId}::${codeUpper}`, z);
    if (!existingByCode.has(codeUpper)) existingByCode.set(codeUpper, z);
    if (!usedCodesByClient.has(z.clientId)) usedCodesByClient.set(z.clientId, new Set());
    usedCodesByClient.get(z.clientId)!.add(codeUpper);
  }

  interface ParsedEntry {
    rowNumber: number;
    raw: Record<string, unknown>;
    client: ClientRecord;
    targetKey: string;
    isNew: boolean;
    zoneId: string;
    zoneCode: string;
    zoneName: string;
    city: string;
    pincode: string;
    area: string;
  }

  const entries: ParsedEntry[] = [];
  const plannedMeta = new Map<
    string,
    {
      isNew: boolean;
      zoneId: string;
      client: ClientRecord;
      code: string;
      name: string;
      city: string;
      existingPincodes: Set<string>;
      existingAreas: Set<string>;
      newPincodes: Set<string>;
      newAreas: Set<string>;
      rowsRead: number;
      duplicatePinRows: number;
    }
  >();

  const reasonCounts = emptyReasonCounts();
  const errorRows: BulkImportErrorRow[] = [];
  const autoCodeByClientAndGroup = new Map<string, string>();
  let outsideNcrCount = 0;
  let outsideNcrSample = '';

  const ensureBucket = (
    client: ClientRecord,
    existing: ZoneRecord | null,
    code: string,
    name: string,
    city: string
  ) => {
    const key = `${client.id}::${code}`;
    if (!plannedMeta.has(key)) {
      plannedMeta.set(key, {
        isNew: !existing,
        zoneId: existing?.id ?? makeDeterministicId('zone', `${client.code}_${code}`),
        client,
        code,
        name: existing?.name ?? name.slice(0, 100),
        city: existing?.city || city.slice(0, 80),
        existingPincodes: new Set(existing?.pincodes ?? []),
        existingAreas: new Set(existing?.areas ?? []),
        newPincodes: new Set(),
        newAreas: new Set(),
        rowsRead: 0,
        duplicatePinRows: 0,
      });
    } else if (city && !plannedMeta.get(key)!.city) {
      plannedMeta.get(key)!.city = city.slice(0, 80);
    }
    return key;
  };

  // Pass 1: clean, validate, resolve target zone for each row (O(1) lookups)
  for (let i = 0; i < rows.length; i++) {
    const { rowNumber, values: raw } = rows[i];
    if (i > 0 && i % 2500 === 0) await yieldToBrowser();

    const clientCodeRaw = cleanCellText(
      getFieldVal(raw, columnMap.clientCode, ['Client Code', 'clientCode'])
    ).toUpperCase();
    const matchedClient = clientCodeRaw ? clientByCode.get(clientCodeRaw) : fallbackClient;

    const rawZoneCodeInput = cleanCellText(
      getFieldVal(raw, columnMap.zoneCode, ['Zone Code', 'zoneCode'])
    );
    const rawZoneCode = rawZoneCodeInput
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 24);
    const rawZoneName = cleanCellText(
      getFieldVal(raw, columnMap.zoneName, ['Zone Name', 'zoneName'])
    );
    const rawCity = cleanCellText(getFieldVal(raw, columnMap.city, ['City', 'city']));
    const rawState = cleanCellText(getFieldVal(raw, columnMap.state, ['State', 'state']));
    const rawArea = cleanCellText(getFieldVal(raw, columnMap.area, ['Area', 'area']));
    const rawPin = getFieldVal(raw, columnMap.pincode, ['Pincode', 'pincode']);

    const extractedPins = extractPincodesFromCell(rawPin);
    const hasPinInput = cleanCellText(rawPin) !== '';
    if (hasPinInput && extractedPins.validPins.length === 0) {
      reasonCounts.invalidPincode++;
      errorRows.push({
        rowNumber,
        reason: `Invalid pincode "${cleanCellText(rawPin)}" (must be 6 digits)`,
        raw,
      });
      continue;
    }

    const validPins = extractedPins.validPins;
    if (validPins.length === 0 && !rawArea) {
      reasonCounts.missingRequired++;
      errorRows.push({
        rowNumber,
        reason: 'Missing both Pincode and Area',
        raw,
      });
      continue;
    }

    const primaryPin = validPins[0] ?? '';
    // If zone/city columns are blank, safely infer uniquely identifiable NCR prefixes (110=DEL, 122=GGN, 121=FBD).
    // Do NOT guess 201xxx since Noida (NOD) and Greater Noida (GNOD) share it.
    const prefixNcrSpec =
      !rawZoneCodeInput && !rawZoneName && !rawCity
        ? primaryPin.startsWith('110')
          ? resolveNcrStandardZone('DEL')
          : primaryPin.startsWith('122')
          ? resolveNcrStandardZone('GGN')
          : primaryPin.startsWith('121')
          ? resolveNcrStandardZone('FBD')
          : null
        : null;

    // Resolve standard Delhi NCR zone aliases (DEL, GGN/Gurgaon/Gurugram, FBD, NOD/Noida, GNOD/Greater Noida)
    const matchedNcrSpec =
      resolveNcrStandardZone(rawZoneCodeInput) ||
      resolveNcrStandardZone(rawZoneName) ||
      resolveNcrStandardZone(rawCity) ||
      prefixNcrSpec;
    const normalizedZoneCode = rawZoneCode
      ? resolveNcrStandardZone(rawZoneCodeInput)?.code ?? rawZoneCode
      : matchedNcrSpec?.code ?? '';

    const validPin = primaryPin;
    // Track non-blocking Delhi NCR check
    const ncrWarning = checkOutsideDelhiNcr({
      city: rawCity || rawState,
      zone: rawZoneName || normalizedZoneCode,
      pincode: validPin,
      address: rawArea,
    });
    if (ncrWarning) {
      outsideNcrCount++;
      if (!outsideNcrSample) outsideNcrSample = ncrWarning;
    }

    let client = matchedClient;
    let existingZone: ZoneRecord | null = null;
    let targetCode = '';
    let targetName = '';

    const canMapExisting = mode === 'MAP_EXISTING' || mode === 'MIXED';
    const canCreateAuto = mode === 'CREATE_AUTO' || mode === 'MIXED';

    const lookupCodeCandidates = Array.from(
      new Set([rawZoneCode, normalizedZoneCode].filter(Boolean))
    );

    if (canMapExisting && lookupCodeCandidates.length > 0) {
      for (const candidate of lookupCodeCandidates) {
        if (client) {
          existingZone = existingByClientAndCode.get(`${client.id}::${candidate}`) ?? null;
        } else {
          existingZone = existingByCode.get(candidate) ?? null;
          if (existingZone) {
            client = clients.find((c) => c.id === existingZone!.clientId);
          }
        }
        if (existingZone) break;
      }

      if (existingZone && client) {
        targetCode = existingZone.code.trim().toUpperCase();
        targetName = existingZone.name;
      } else if (mode === 'MAP_EXISTING') {
        const displayCode = normalizedZoneCode || rawZoneCode;
        if (!client) {
          reasonCounts.missingClient++;
          errorRows.push({
            rowNumber,
            reason: clientCodeRaw
              ? `Unknown Client Code "${clientCodeRaw}"`
              : 'Missing client (select a fallback client or include Client Code)',
            raw,
          });
        } else {
          reasonCounts.zoneNotFound++;
          errorRows.push({
            rowNumber,
            reason: `Zone Code "${displayCode}" not found for client ${client.code}`,
            raw,
          });
        }
        continue;
      } else if (mode === 'MIXED' && !rawZoneName && !rawCity && !rawArea && !matchedNcrSpec) {
        reasonCounts.zoneNotFound++;
        errorRows.push({
          rowNumber,
          reason: `Zone Code "${normalizedZoneCode || rawZoneCode}" not found and no group name to create zone`,
          raw,
        });
        continue;
      }
    }

    if (!existingZone && canCreateAuto) {
      if (!client) {
        reasonCounts.missingClient++;
        errorRows.push({
          rowNumber,
          reason: clientCodeRaw
            ? `Unknown Client Code "${clientCodeRaw}"`
            : 'Select a Client above (or provide valid Client Code column) to create zones',
          raw,
        });
        continue;
      }

      const rawGroupLabel =
        groupBy === 'city'
          ? rawCity || rawZoneName || rawArea
          : groupBy === 'area'
          ? rawArea || rawZoneName || rawCity
          : rawZoneName || rawCity || rawArea;

      const groupNcrSpec = resolveNcrStandardZone(rawGroupLabel) || matchedNcrSpec;
      const groupLabel =
        groupBy !== 'area' && groupNcrSpec
          ? groupNcrSpec.name
          : rawGroupLabel || groupNcrSpec?.name || '';

      if (!groupLabel || groupLabel.length < 2) {
        reasonCounts.missingRequired++;
        errorRows.push({
          rowNumber,
          reason: `Missing "${groupBy === 'zoneName' ? 'Zone Name' : groupBy === 'city' ? 'City / District' : 'Area'}" value to create zone`,
          raw,
        });
        continue;
      }

      const groupKey = `${client.id}::${groupLabel.toLowerCase()}`;
      if (!autoCodeByClientAndGroup.has(groupKey)) {
        if (!usedCodesByClient.has(client.id)) usedCodesByClient.set(client.id, new Set());
        const usedSet = usedCodesByClient.get(client.id)!;
        // Reuse existing zone code if name or standard NCR code matches (prevents duplicates on re-run!)
        const exactExisting = existingZones.find(
          (z) =>
            !z.isDeleted &&
            z.clientId === client!.id &&
            (z.name.trim().toLowerCase() === groupLabel.toLowerCase() ||
              (groupNcrSpec && z.code.trim().toUpperCase() === groupNcrSpec.code))
        );
        const chosenCode = exactExisting
          ? exactExisting.code.trim().toUpperCase()
          : groupBy !== 'area' && groupNcrSpec
          ? groupNcrSpec.code
          : mode === 'MIXED' && normalizedZoneCode.length >= 2
          ? normalizedZoneCode
          : generateZoneCodeFromName(groupLabel, usedSet);
        usedSet.add(chosenCode);
        autoCodeByClientAndGroup.set(groupKey, chosenCode);
      }

      targetCode = autoCodeByClientAndGroup.get(groupKey)!;
      existingZone = existingByClientAndCode.get(`${client.id}::${targetCode}`) ?? null;
      targetName = existingZone?.name ?? groupLabel.slice(0, 100);
    }

    if (!existingZone && mode === 'MAP_EXISTING' && lookupCodeCandidates.length === 0) {
      reasonCounts.zoneNotFound++;
      errorRows.push({
        rowNumber,
        reason: 'Missing Zone Code (required in Map to Existing Zones mode)',
        raw,
      });
      continue;
    }

    if (!client || !targetCode) {
      reasonCounts.other++;
      errorRows.push({ rowNumber, reason: 'Could not determine target zone', raw });
      continue;
    }

    const fallbackCityLabel = matchedNcrSpec?.city || rawCity || getDefaultLocation(client.city).label;
    const targetKey = ensureBucket(client, existingZone, targetCode, targetName, fallbackCityLabel);
    plannedMeta.get(targetKey)!.rowsRead++;

    // Push one entry per valid pincode extracted from the cell (or one area-only entry if no pincode).
    const pinsToPush = validPins.length > 0 ? validPins : [''];
    for (const pin of pinsToPush) {
      entries.push({
        rowNumber,
        raw,
        client,
        targetKey,
        isNew: !existingZone,
        zoneId: plannedMeta.get(targetKey)!.zoneId,
        zoneCode: targetCode,
        zoneName: targetName,
        city: fallbackCityLabel,
        pincode: pin,
        area: rawArea,
      });
    }
  }

  // Pass 2: detect pincodes mapped to multiple zones within the same client
  const pinZonesMap = new Map<string, Set<string>>();
  const pinFirstEntry = new Map<string, string>();
  const pinLastEntry = new Map<string, string>();

  for (const e of entries) {
    if (!e.pincode) continue;
    const ck = `${e.client.id}::${e.pincode}`;
    if (!pinZonesMap.has(ck)) pinZonesMap.set(ck, new Set());
    pinZonesMap.get(ck)!.add(e.targetKey);
    if (!pinFirstEntry.has(ck)) pinFirstEntry.set(ck, e.targetKey);
    pinLastEntry.set(ck, e.targetKey);
  }

  const conflicts: PincodeConflictItem[] = [];
  for (const [ck, keys] of pinZonesMap.entries()) {
    if (keys.size > 1) {
      const keyArr = Array.from(keys);
      const firstMeta = plannedMeta.get(keyArr[0])!;
      const resolvedKey =
        conflictStrategy === 'KEEP_FIRST'
          ? pinFirstEntry.get(ck)!
          : conflictStrategy === 'KEEP_LAST'
          ? pinLastEntry.get(ck)!
          : '';
      const resolvedTo =
        conflictStrategy === 'ALLOW_BOTH'
          ? 'Allowed in all'
          : plannedMeta.get(resolvedKey)?.code ?? resolvedKey;
      conflicts.push({
        pincode: ck.split('::')[1],
        clientCode: firstMeta.client.code,
        zoneCodes: keyArr.map((k) => plannedMeta.get(k)!.code),
        zoneNames: keyArr.map((k) => plannedMeta.get(k)!.name),
        resolvedTo,
      });
    }
  }

  // Pass 3: apply conflict strategy & deduplicate into zone buckets
  const seenRowDuplicates = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    if (i > 0 && i % 5000 === 0) await yieldToBrowser();
    const e = entries[i];
    const bucket = plannedMeta.get(e.targetKey)!;

    const dupKey = `${e.targetKey}::${e.pincode}::${e.area.toLowerCase()}`;
    if (seenRowDuplicates.has(dupKey)) {
      reasonCounts.duplicate++;
      continue;
    }
    seenRowDuplicates.add(dupKey);

    let addPin = Boolean(e.pincode);
    if (e.pincode) {
      const ck = `${e.client.id}::${e.pincode}`;
      if (pinZonesMap.get(ck)!.size > 1) {
        if (conflictStrategy === 'KEEP_FIRST' && pinFirstEntry.get(ck) !== e.targetKey) {
          addPin = false;
        } else if (conflictStrategy === 'KEEP_LAST' && pinLastEntry.get(ck) !== e.targetKey) {
          addPin = false;
        }
      }
    }

    if (addPin) {
      if (bucket.existingPincodes.has(e.pincode) || bucket.newPincodes.has(e.pincode)) {
        bucket.duplicatePinRows++;
      } else {
        bucket.newPincodes.add(e.pincode);
      }
    }
    if (e.area && !bucket.existingAreas.has(e.area)) {
      bucket.newAreas.add(e.area);
    }
  }

  // Pass 4: build mutations & detect per-zone limits (NEVER silently truncate!)
  const mutations: PlannedZoneMutation[] = [];
  const limitWarnings: ZoneLimitWarning[] = [];
  let zonesToCreate = 0;
  let zonesToUpdate = 0;
  let unchangedZones = 0;
  let pincodesToAdd = 0;
  let areasToAdd = 0;

  for (const bucket of plannedMeta.values()) {
    const mergedPins = [...bucket.existingPincodes, ...bucket.newPincodes];
    const mergedAreas = [...bucket.existingAreas, ...bucket.newAreas];

    const droppedPins = Math.max(0, mergedPins.length - MAX_ZONE_PINCODES);
    const droppedAreas = Math.max(0, mergedAreas.length - MAX_ZONE_AREAS);

    if (droppedPins > 0) {
      reasonCounts.limitReached += droppedPins;
      limitWarnings.push({
        zoneId: bucket.zoneId,
        zoneCode: bucket.code,
        zoneName: bucket.name,
        field: 'pincodes',
        limit: MAX_ZONE_PINCODES,
        droppedCount: droppedPins,
      });
      errorRows.push({
        rowNumber: 0,
        reason: `Limit reached: zone "${bucket.name}" (${bucket.code}) exceeded ${MAX_ZONE_PINCODES.toLocaleString()} pincodes — ${droppedPins.toLocaleString()} not added`,
        raw: {
          'Client Code': bucket.client.code,
          'Zone Code': bucket.code,
          'Zone Name': bucket.name,
          Overflow: mergedPins.slice(MAX_ZONE_PINCODES, MAX_ZONE_PINCODES + 15).join(', '),
        },
      });
    }

    if (droppedAreas > 0) {
      reasonCounts.limitReached += droppedAreas;
      limitWarnings.push({
        zoneId: bucket.zoneId,
        zoneCode: bucket.code,
        zoneName: bucket.name,
        field: 'areas',
        limit: MAX_ZONE_AREAS,
        droppedCount: droppedAreas,
      });
      errorRows.push({
        rowNumber: 0,
        reason: `Limit reached: zone "${bucket.name}" (${bucket.code}) exceeded ${MAX_ZONE_AREAS.toLocaleString()} areas — ${droppedAreas.toLocaleString()} not added`,
        raw: {
          'Client Code': bucket.client.code,
          'Zone Code': bucket.code,
          'Zone Name': bucket.name,
          Overflow: mergedAreas.slice(MAX_ZONE_AREAS, MAX_ZONE_AREAS + 15).join(', '),
        },
      });
    }

    const finalPincodes = mergedPins.slice(0, MAX_ZONE_PINCODES);
    const finalAreas = mergedAreas.slice(0, MAX_ZONE_AREAS);
    const addedPincodesCount = Math.max(0, finalPincodes.length - bucket.existingPincodes.size);
    const addedAreasCount = Math.max(0, finalAreas.length - bucket.existingAreas.size);
    const hasChanges = bucket.isNew || addedPincodesCount > 0 || addedAreasCount > 0;

    if (bucket.isNew) {
      zonesToCreate++;
    } else if (hasChanges) {
      zonesToUpdate++;
    } else {
      unchangedZones++;
    }

    pincodesToAdd += addedPincodesCount;
    areasToAdd += addedAreasCount;

    mutations.push({
      isNew: bucket.isNew,
      zoneId: bucket.zoneId,
      clientId: bucket.client.id,
      clientCode: bucket.client.code,
      code: bucket.code,
      name: bucket.name,
      city: bucket.city,
      existingPincodes: Array.from(bucket.existingPincodes),
      existingAreas: Array.from(bucket.existingAreas),
      finalPincodes,
      finalAreas,
      addedPincodesCount,
      addedAreasCount,
      droppedPincodesCount: droppedPins,
      droppedAreasCount: droppedAreas,
      hasChanges,
    });
  }

  const zoneSummaries: ZoneImportSummary[] = Array.from(plannedMeta.values()).map((bucket) => {
    const uniquePincodesExisting = bucket.existingPincodes.size;
    const uniquePincodesTotal = Math.min(MAX_ZONE_PINCODES, uniquePincodesExisting + bucket.newPincodes.size);
    const uniquePincodesNew = Math.max(0, uniquePincodesTotal - uniquePincodesExisting);
    const uniqueAreasExisting = bucket.existingAreas.size;
    const uniqueAreasTotal = Math.min(MAX_ZONE_AREAS, uniqueAreasExisting + bucket.newAreas.size);
    const uniqueAreasNew = Math.max(0, uniqueAreasTotal - uniqueAreasExisting);
    return {
      code: bucket.code,
      name: bucket.name,
      rowsRead: bucket.rowsRead,
      uniquePincodesExisting,
      uniquePincodesNew,
      uniquePincodesTotal,
      uniqueAreasExisting,
      uniqueAreasNew,
      uniqueAreasTotal,
      duplicatePinRows: bucket.duplicatePinRows,
    };
  });
  const duplicatePinRowCount = zoneSummaries.reduce((sum, z) => sum + z.duplicatePinRows, 0);

  return {
    mode,
    groupBy,
    conflictStrategy,
    totalRows: rows.length,
    zonesToCreate,
    zonesToUpdate,
    unchangedZones,
    pincodesToAdd,
    areasToAdd,
    duplicatePinRowCount,
    zoneSummaries,
    skippedCount: errorRows.length,
    reasonCounts,
    errorRows,
    conflicts,
    limitWarnings,
    outsideNcrCount,
    outsideNcrSample,
    mutations,
  };
}

export async function executePincodeZoneMapping(
  actorUid: string,
  preview: PincodeZonePreview,
  onProgress?: (progress: BulkImportProgress) => void
): Promise<BulkImportResult> {
  const ops: BatchWriteOp[] = [];
  let created = 0;
  let updated = 0;

  for (const m of preview.mutations) {
    if (!m.hasChanges) continue;
    if (m.isNew) {
      ops.push({
        type: 'set',
        collection: 'zones',
        id: m.zoneId,
        data: {
          id: m.zoneId,
          clientId: m.clientId,
          city: m.city.slice(0, 80),
          name: m.name.slice(0, 100),
          code: m.code.slice(0, 24),
          description: 'Created via Pincode-to-Zone upload',
          pincodes: m.finalPincodes,
          areas: m.finalAreas,
          distanceBand: { minKm: 0, maxKm: 15 },
          pricingModel: 'SITE_TO_ZONE',
          guardMandatory: false,
          autoCreated: true,
          status: 'active',
          ...buildCreateAuditFields(actorUid),
        },
      });
      created++;
    } else {
      ops.push({
        type: 'update',
        collection: 'zones',
        id: m.zoneId,
        data: {
          pincodes: m.finalPincodes,
          areas: m.finalAreas,
          ...buildUpdateAuditFields(actorUid),
        },
      });
      updated++;
    }
  }

  if (ops.length > 0) {
    try {
      await commitBatchChunks(ops, {
        onProgress,
        phaseLabel: 'Saving zones',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'zones');
    }
  }

  const warnings: string[] = [];
  if (preview.limitWarnings.length > 0) {
    for (const lw of preview.limitWarnings) {
      warnings.push(
        `Limit reached for "${lw.zoneName}" (${lw.zoneCode}): ${lw.droppedCount.toLocaleString()} ${lw.field} not added (max ${lw.limit.toLocaleString()}).`
      );
    }
  }
  if (preview.outsideNcrCount > 0) {
    warnings.push(
      `${preview.outsideNcrCount.toLocaleString()} row(s) appear outside Delhi NCR (warning only — imported).`
    );
  }
  if (preview.unchangedZones > 0) {
    warnings.push(
      `${preview.unchangedZones} existing zone(s) were already up to date (safe re-run skipped duplicate writes).`
    );
  }

  return {
    created,
    updated,
    skipped: preview.skippedCount,
    imported: created + updated,
    mapped: preview.pincodesToAdd + preview.areasToAdd,
    zonesUpdated: created + updated,
    reasonCounts: preview.reasonCounts,
    errorRows: preview.errorRows,
    warnings,
    limitWarnings: preview.limitWarnings,
    outsideNcrCount: preview.outsideNcrCount,
  };
}

export async function bulkImportPincodeZoneMapping(
  actorUid: string,
  rows: Array<Record<string, unknown> | ParsedExcelRow>,
  clients: ClientRecord[],
  existingZones: ZoneRecord[],
  options?: {
    mode?: PincodeMappingMode;
    groupBy?: PincodeGroupBy;
    conflictStrategy?: PincodeConflictStrategy;
    fallbackClientId?: string;
    columnMap?: Partial<PincodeZoneColumnMapping>;
    onProgress?: (progress: BulkImportProgress) => void;
  }
): Promise<BulkImportResult> {
  const preview = await planPincodeZoneMapping({
    rows,
    columnMap: options?.columnMap ?? {},
    mode: options?.mode ?? 'MAP_EXISTING',
    groupBy: options?.groupBy ?? 'zoneName',
    conflictStrategy: options?.conflictStrategy ?? 'KEEP_FIRST',
    fallbackClientId: options?.fallbackClientId,
    clients,
    existingZones,
  });
  return executePincodeZoneMapping(actorUid, preview, options?.onProgress);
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
  rawRows: Array<Record<string, unknown> | ParsedExcelRow>,
  clients: ClientRecord[],
  options?: {
    fallbackClientId?: string;
    columnMap?: Record<string, string>;
    existingShifts?: ShiftRecord[];
    onProgress?: (progress: BulkImportProgress) => void;
  }
): Promise<BulkImportResult> {
  const rows = normalizeRowsInput(rawRows);
  const clientByCode = new Map(clients.map((c) => [c.code.trim().toUpperCase(), c]));
  const fallbackClient = options?.fallbackClientId
    ? clients.find((c) => c.id === options.fallbackClientId)
    : undefined;

  let existingShifts = options?.existingShifts;
  if (!existingShifts) {
    const snap = await getDocs(
      query(collection(db, 'shifts'), where('isDeleted', '==', false), limit(500))
    );
    existingShifts = snap.docs.map((d) => d.data() as ShiftRecord);
  }
  const existingByKey = new Map<string, ShiftRecord>();
  for (const s of existingShifts) {
    existingByKey.set(`${s.clientId}::${s.name.trim().toLowerCase()}`, s);
  }

  const reasonCounts = emptyReasonCounts();
  const errorRows: BulkImportErrorRow[] = [];
  const ops: BatchWriteOp[] = [];
  const seenKeys = new Set<string>();
  let created = 0;
  let updated = 0;

  const map = options?.columnMap;
  for (let i = 0; i < rows.length; i++) {
    const { rowNumber, values: row } = rows[i];
    if (i > 0 && i % 2500 === 0) await yieldToBrowser();

    const clientCode = cleanCellText(
      getFieldVal(row, map?.clientCode, ['Client Code', 'clientCode'])
    ).toUpperCase();
    const client = clientCode ? clientByCode.get(clientCode) : fallbackClient;
    if (!client) {
      reasonCounts.missingClient++;
      errorRows.push({
        rowNumber,
        reason: clientCode
          ? `Missing/unknown client "${clientCode}"`
          : 'Missing client (no Client Code and no fallback client selected)',
        raw: row,
      });
      continue;
    }

    const name = cleanCellText(
      getFieldVal(row, map?.shiftName, ['Shift Name', 'name'])
    ).slice(0, 100);
    if (name.length < 2) {
      reasonCounts.missingRequired++;
      errorRows.push({
        rowNumber,
        reason: 'Missing Shift Name (min 2 characters)',
        raw: row,
      });
      continue;
    }

    const dedupeKey = `${client.id}::${name.toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) {
      reasonCounts.duplicate++;
      errorRows.push({
        rowNumber,
        reason: `Duplicate shift "${name}" for client ${client.code} in file`,
        raw: row,
      });
      continue;
    }
    seenKeys.add(dedupeKey);

    const loginTime =
      cleanCellText(getFieldVal(row, map?.loginTime, ['Login Time', 'loginTime'])) || '09:00';
    const logoutTime =
      cleanCellText(getFieldVal(row, map?.logoutTime, ['Logout Time', 'logoutTime'])) || '18:00';
    const rawType = cleanCellText(
      getFieldVal(row, map?.tripType, ['Trip Type', 'tripType'])
    ).toUpperCase();
    const tripType: ShiftTripType =
      rawType === 'PICKUP' || rawType === 'DROP' ? rawType : 'BOTH';
    const days = cleanCellText(
      getFieldVal(row, map?.days, ['Days', 'days']) || 'Mon,Tue,Wed,Thu,Fri'
    )
      .split(/[,;|]/)
      .map((d) => d.trim())
      .filter(Boolean)
      .slice(0, 7);
    const nightFlagRaw = cleanCellText(
      getFieldVal(row, map?.nightFlag, ['Night Shift', 'nightFlag'])
    ).toLowerCase();
    const nightFlag = nightFlagRaw === 'true' || nightFlagRaw === 'yes' || nightFlagRaw === '1';
    const bufferMinutes =
      Number(cleanCellText(getFieldVal(row, map?.bufferMinutes, ['Buffer Minutes']))) || 30;

    const existing = existingByKey.get(dedupeKey);
    if (existing) {
      ops.push({
        type: 'update',
        collection: 'shifts',
        id: existing.id,
        data: {
          name,
          loginTime,
          logoutTime,
          tripType,
          nightFlag,
          days: days.length > 0 ? days : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          bufferMinutes,
          status: 'active',
          isActive: true,
          ...buildUpdateAuditFields(actorUid),
        },
      });
      updated++;
    } else {
      const id = makeDeterministicId('shf', `${client.code}_${name}`);
      ops.push({
        type: 'set',
        collection: 'shifts',
        id,
        data: {
          id,
          clientId: client.id,
          name,
          loginTime,
          logoutTime,
          tripType,
          nightFlag,
          days: days.length > 0 ? days : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          bufferMinutes,
          status: 'active',
          ...buildCreateAuditFields(actorUid),
        },
      });
      created++;
    }
  }

  if (ops.length > 0) {
    try {
      await commitBatchChunks(ops, {
        onProgress: options?.onProgress,
        phaseLabel: 'Saving shifts',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'shifts');
    }
  }

  return {
    created,
    updated,
    skipped: errorRows.length,
    imported: created + updated,
    reasonCounts,
    errorRows,
    warnings: [],
    limitWarnings: [],
    outsideNcrCount: 0,
  };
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
  rawRows: Array<Record<string, unknown> | ParsedExcelRow>,
  options?: {
    columnMap?: Record<string, string>;
    existingVehicleTypes?: VehicleTypeRecord[];
    onProgress?: (progress: BulkImportProgress) => void;
  }
): Promise<BulkImportResult> {
  const rows = normalizeRowsInput(rawRows);
  let existingTypes = options?.existingVehicleTypes;
  if (!existingTypes) {
    const snap = await getDocs(
      query(collection(db, 'vehicleTypes'), where('isDeleted', '==', false), limit(200))
    );
    existingTypes = snap.docs.map((d) => d.data() as VehicleTypeRecord);
  }
  const existingByCode = new Map<string, VehicleTypeRecord>();
  for (const vt of existingTypes) {
    existingByCode.set(vt.code.trim().toUpperCase(), vt);
  }

  const reasonCounts = emptyReasonCounts();
  const errorRows: BulkImportErrorRow[] = [];
  const ops: BatchWriteOp[] = [];
  const seenCodes = new Set<string>();
  let created = 0;
  let updated = 0;

  const map = options?.columnMap;
  for (let i = 0; i < rows.length; i++) {
    const { rowNumber, values: row } = rows[i];
    if (i > 0 && i % 2500 === 0) await yieldToBrowser();

    const name = cleanCellText(getFieldVal(row, map?.name, ['Name', 'name']));
    const code = cleanCellText(getFieldVal(row, map?.code, ['Code', 'code']))
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
    const totalSeats = Number(
      cleanCellText(getFieldVal(row, map?.totalSeats, ['Total Seats', 'totalSeats'])) || 4
    );
    const usableSeats = Number(
      cleanCellText(getFieldVal(row, map?.usableSeats, ['Usable Seats', 'usableSeats'])) ||
        Math.max(1, totalSeats - 1)
    );
    const rawFuel = cleanCellText(
      getFieldVal(row, map?.fuelType, ['Fuel Type', 'fuelType']) || 'PETROL'
    ).toUpperCase();
    const fuelType: FuelType = (['PETROL', 'DIESEL', 'CNG', 'EV', 'HYBRID'].includes(rawFuel)
      ? rawFuel
      : 'PETROL') as FuelType;
    const acRaw = cleanCellText(getFieldVal(row, map?.ac, ['AC', 'ac']) || 'true').toLowerCase();
    const ac = acRaw !== 'false' && acRaw !== 'no' && acRaw !== '0';

    if (name.length < 2 || code.length < 2 || usableSeats > totalSeats || totalSeats < 1) {
      reasonCounts.missingRequired++;
      errorRows.push({
        rowNumber,
        reason: 'Invalid Name, Code, or seat capacity (usable seats must be ≤ total seats)',
        raw: row,
      });
      continue;
    }

    if (seenCodes.has(code)) {
      reasonCounts.duplicate++;
      errorRows.push({
        rowNumber,
        reason: `Duplicate vehicle type code "${code}" in file`,
        raw: row,
      });
      continue;
    }
    seenCodes.add(code);

    const existing = existingByCode.get(code);
    if (existing) {
      ops.push({
        type: 'update',
        collection: 'vehicleTypes',
        id: existing.id,
        data: {
          code,
          name,
          totalSeats,
          usableSeats,
          fuelType,
          ac,
          status: 'active',
          isActive: true,
          ...buildUpdateAuditFields(actorUid),
        },
      });
      updated++;
    } else {
      const id = makeDeterministicId('vt', code);
      ops.push({
        type: 'set',
        collection: 'vehicleTypes',
        id,
        data: {
          id,
          code,
          name,
          totalSeats,
          usableSeats,
          fuelType,
          ac,
          status: 'active',
          ...buildCreateAuditFields(actorUid),
        },
      });
      created++;
    }
  }

  if (ops.length > 0) {
    try {
      await commitBatchChunks(ops, {
        onProgress: options?.onProgress,
        phaseLabel: 'Saving vehicle types',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'vehicleTypes');
    }
  }

  return {
    created,
    updated,
    skipped: errorRows.length,
    imported: created + updated,
    reasonCounts,
    errorRows,
    warnings: [],
    limitWarnings: [],
    outsideNcrCount: 0,
  };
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

  const loc = getDefaultLocation();
  const sampleZonesByCity = {
    DELHI: [
      {
        name: 'Zone A - West Delhi',
        code: 'ZONE_A',
        description: '0–10 km Dwarka & Janakpuri belt (SAMPLE ONLY)',
        pincodes: ['110075', '110058', '110018'],
        areas: ['Dwarka', 'Janakpuri', 'Tilak Nagar'],
      },
      {
        name: 'Zone B - South & Central',
        code: 'ZONE_B',
        description: '10–20 km Saket & South Delhi belt (SAMPLE ONLY)',
        pincodes: ['110017', '110024', '110049'],
        areas: ['Saket', 'Lajpat Nagar', 'Malviya Nagar'],
      },
      {
        name: 'Zone C - North & East',
        code: 'ZONE_C',
        description: '20–32 km Rohini & Laxmi Nagar belt (SAMPLE ONLY)',
        pincodes: ['110085', '110092', '110037'],
        areas: ['Rohini', 'Laxmi Nagar', 'IGI Airport'],
      },
    ],
    GURUGRAM: [
      {
        name: 'Zone A - DLF & Cyber Hub',
        code: 'ZONE_A',
        description: '0–8 km DLF Phase 1–5 & Sector 29 (SAMPLE ONLY)',
        pincodes: ['122002', '122001', '122009'],
        areas: ['DLF Phase 1', 'DLF Phase 3', 'Sector 29'],
      },
      {
        name: 'Zone B - Udyog Vihar & Golf Course Rd',
        code: 'ZONE_B',
        description: '8–16 km Udyog Vihar & Golf Course Rd (SAMPLE ONLY)',
        pincodes: ['122016', '122011', '122003'],
        areas: ['Udyog Vihar', 'Golf Course Road', 'DLF Phase 4'],
      },
      {
        name: 'Zone C - Sohna Road & New Gurugram',
        code: 'ZONE_C',
        description: '16–28 km Sohna Road corridor (SAMPLE ONLY)',
        pincodes: ['122018', '122004', '122051'],
        areas: ['Sohna Road', 'Sector 49', 'Sector 56'],
      },
    ],
    NOIDA: [
      {
        name: 'Zone A - Central Noida',
        code: 'ZONE_A',
        description: '0–8 km Sector 18 & Sector 62 (SAMPLE ONLY)',
        pincodes: ['201301', '201309', '201303'],
        areas: ['Sector 18', 'Sector 62', 'Sector 50'],
      },
      {
        name: 'Zone B - Expressway Belt',
        code: 'ZONE_B',
        description: '8–18 km Sector 125 & Sector 137 (SAMPLE ONLY)',
        pincodes: ['201313', '201305', '201304'],
        areas: ['Sector 125', 'Sector 137', 'Noida Expressway'],
      },
      {
        name: 'Zone C - Greater Noida Link',
        code: 'ZONE_C',
        description: '18–30 km extended corridor (SAMPLE ONLY)',
        pincodes: ['201306', '201310', '201318'],
        areas: ['Pari Chowk', 'Knowledge Park', 'Sector 150'],
      },
    ],
    FARIDABAD: [
      {
        name: 'Zone A - Central Faridabad',
        code: 'ZONE_A',
        description: '0–8 km Sector 15 & 21C (SAMPLE ONLY)',
        pincodes: ['121007', '121001', '121002'],
        areas: ['Sector 15', 'Sector 21C', 'Sector 16'],
      },
      {
        name: 'Zone B - NIT & Surajkund',
        code: 'ZONE_B',
        description: '8–16 km NIT & Sector 37 belt (SAMPLE ONLY)',
        pincodes: ['121004', '121003', '121009'],
        areas: ['NIT Faridabad', 'Sector 37', 'Surajkund'],
      },
      {
        name: 'Zone C - Ballabhgarh & Neharpar',
        code: 'ZONE_C',
        description: '16–28 km extended corridor (SAMPLE ONLY)',
        pincodes: ['121004', '121005', '121010'],
        areas: ['Ballabhgarh', 'Greater Faridabad', 'Sector 79'],
      },
    ],
  }[loc.code];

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
        gst: `${loc.gstStateCode}AABCT1234D1Z5`,
        pan: 'AABCT1234D',
        address: `${loc.sampleLocalities[0]}, ${loc.label}, ${loc.state} ${loc.samplePincodes[0]} (SAMPLE ONLY)`,
        city: loc.code,
        contactPersons: [
          {
            name: 'Ananya Rao',
            email: 'transport@techcorp.example.com',
            phone: '+91 98110 11223',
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
      city: loc.label,
      ...sampleZonesByCity[0],
      distanceBand: { minKm: 0, maxKm: 10 },
      pricingModel: 'SITE_TO_ZONE',
    },
    {
      id: `zone_demo_east_${targetClientId.slice(-6)}`,
      clientId: targetClientId,
      city: loc.label,
      ...sampleZonesByCity[1],
      distanceBand: { minKm: 10, maxKm: 20 },
      pricingModel: 'SITE_TO_ZONE',
    },
    {
      id: `zone_demo_north_${targetClientId.slice(-6)}`,
      clientId: targetClientId,
      city: loc.label,
      ...sampleZonesByCity[2],
      distanceBand: { minKm: 20, maxKm: 32 },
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
      name: `${loc.label} TechCampus`,
      address: `${loc.sampleLocalities[0]}, ${loc.label}, ${loc.state} ${loc.samplePincodes[0]} (SAMPLE ONLY)`,
      lat: loc.center.lat,
      lng: loc.center.lng,
      zoneId: demoZones[0].id,
      shiftIds: demoShifts.map((s) => s.id),
      rules: {
        escortMandatoryNight: false,
        femaleLastDropGuard: false,
        otpBoardingRequired: true,
        geofenceRadiusMeters: 250,
        notes: 'Guard allocation is manual (informational note only).',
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
