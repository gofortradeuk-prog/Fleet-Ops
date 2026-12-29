export type ExcelSheetMatrix = unknown[][];

export interface ParsedExcelRow {
  /** 1-based row number matching Excel/CSV line numbering. */
  rowNumber: number;
  values: Record<string, unknown>;
}

export interface HeaderFieldSpec {
  key: string;
  label: string;
  required?: boolean;
  aliases: string[];
}

export interface LoadedWorkbook {
  fileName: string;
  sheetNames: string[];
  /** Lazily reads a sheet matrix as raw rows (keeps numeric types intact for pincode cleaning). */
  getSheetMatrix: (sheetName: string) => ExcelSheetMatrix;
}

export const PINCODE_ZONE_HEADER_FIELDS: HeaderFieldSpec[] = [
  {
    key: 'clientCode',
    label: 'Client Code',
    required: false,
    aliases: ['client code', 'client', 'clientcode', 'account code', 'company code'],
  },
  {
    key: 'zoneCode',
    label: 'Zone Code',
    required: false,
    aliases: [
      'zone code',
      'zone id',
      'zonecode',
      'short code',
      'shortcode',
      'city code',
      'citycode',
      'hub code',
      'ncr code',
      'code',
    ],
  },
  {
    key: 'zoneName',
    label: 'Zone Name',
    required: false,
    aliases: [
      'zone name',
      'zone',
      'billing zone',
      'cluster',
      'zone label',
      'sub zone',
      'subzone',
      'region',
      'region name',
      'circle',
      'circle name',
      'division',
      'division name',
    ],
  },
  {
    key: 'pincode',
    label: 'Pincode',
    required: false,
    aliases: [
      'pincode',
      'pincodes',
      'pin code',
      'pin no',
      'pinno',
      'pincode no',
      'pincodeno',
      'pin',
      'postal code',
      'postalcode',
      'postal',
      'post code',
      'postcode',
      'zip',
      'zipcode',
      'zip code',
    ],
  },
  {
    key: 'area',
    label: 'Area / Locality',
    required: false,
    aliases: [
      'area',
      'areas',
      'area name',
      'areaname',
      'locality',
      'office name',
      'officename',
      'post office',
      'postoffice',
      'sub office',
      'suboffice',
      'branch office',
      'branchoffice',
      'sub locality',
      'sublocality',
      'suburb',
      'sector',
      'colony',
      'block',
      'village',
      'place',
      'location',
      'neighborhood',
      'neighbourhood',
    ],
  },
  {
    key: 'city',
    label: 'City / District',
    required: false,
    aliases: [
      'city',
      'city name',
      'cityname',
      'town',
      'town name',
      'district',
      'district name',
      'districtname',
      'dist',
      'distt',
      'taluk',
      'tehsil',
      'sub district',
      'subdistrict',
    ],
  },
  {
    key: 'state',
    label: 'State',
    required: false,
    aliases: ['state', 'state name', 'statename', 'ut', 'state ut'],
  },
];

export const SITE_HEADER_FIELDS: HeaderFieldSpec[] = [
  { key: 'clientCode', label: 'Client Code', required: false, aliases: ['client code', 'client', 'clientcode'] },
  { key: 'siteName', label: 'Site Name', required: true, aliases: ['site name', 'site', 'office name', 'campus', 'office', 'name'] },
  { key: 'address', label: 'Address', required: true, aliases: ['address', 'site address', 'office address', 'full address', 'location'] },
  { key: 'lat', label: 'Latitude', required: false, aliases: ['latitude', 'lat'] },
  { key: 'lng', label: 'Longitude', required: false, aliases: ['longitude', 'lng', 'lon', 'long'] },
  { key: 'zoneCode', label: 'Zone Code', required: false, aliases: ['zone code', 'zone id', 'zonecode', 'zone'] },
  { key: 'guardNight', label: 'Guard Night (info)', required: false, aliases: ['guard night', 'escort night', 'night guard'] },
  { key: 'guardMandatory', label: 'Guard Mandatory (info)', required: false, aliases: ['guard mandatory', 'guard required', 'escort mandatory'] },
  { key: 'geofenceMeters', label: 'Geofence Meters', required: false, aliases: ['geofence meters', 'geofence', 'geofence radius'] },
  { key: 'notes', label: 'Notes', required: false, aliases: ['rules notes', 'notes', 'remarks'] },
];

export const ZONE_HEADER_FIELDS: HeaderFieldSpec[] = [
  { key: 'clientCode', label: 'Client Code', required: false, aliases: ['client code', 'client', 'clientcode'] },
  { key: 'city', label: 'City / District', required: false, aliases: ['city', 'town', 'district', 'taluk'] },
  { key: 'zoneName', label: 'Zone Name', required: true, aliases: ['zone name', 'zone', 'billing zone', 'cluster', 'name'] },
  { key: 'zoneCode', label: 'Zone Code', required: true, aliases: ['zone code', 'zone id', 'zonecode', 'code'] },
  { key: 'minKm', label: 'Min Km', required: false, aliases: ['min km', 'min distance', 'from km'] },
  { key: 'maxKm', label: 'Max Km', required: false, aliases: ['max km', 'max distance', 'to km'] },
  { key: 'pricingModel', label: 'Pricing Model', required: false, aliases: ['pricing model', 'model'] },
  { key: 'guardMandatory', label: 'Guard Mandatory', required: false, aliases: ['guard mandatory', 'guard required'] },
  { key: 'pincodes', label: 'Pincodes', required: false, aliases: ['pincodes', 'pincode', 'pin code', 'pin', 'postal code', 'zip', 'zipcode'] },
  { key: 'areas', label: 'Areas', required: false, aliases: ['areas', 'area', 'locality', 'office name', 'post office', 'sub locality', 'suburb', 'location'] },
  { key: 'description', label: 'Description', required: false, aliases: ['description', 'desc', 'remarks', 'notes'] },
];

export const SHIFT_HEADER_FIELDS: HeaderFieldSpec[] = [
  { key: 'clientCode', label: 'Client Code', required: false, aliases: ['client code', 'client', 'clientcode'] },
  { key: 'shiftName', label: 'Shift Name', required: true, aliases: ['shift name', 'shift', 'name'] },
  { key: 'loginTime', label: 'Login Time', required: false, aliases: ['login time', 'login', 'start time'] },
  { key: 'logoutTime', label: 'Logout Time', required: false, aliases: ['logout time', 'logout', 'end time'] },
  { key: 'tripType', label: 'Trip Type', required: false, aliases: ['trip type', 'direction', 'type'] },
  { key: 'nightFlag', label: 'Night Shift', required: false, aliases: ['night shift', 'night flag', 'night'] },
  { key: 'days', label: 'Days', required: false, aliases: ['days', 'working days'] },
  { key: 'bufferMinutes', label: 'Buffer Minutes', required: false, aliases: ['buffer minutes', 'buffer'] },
];

export const VEHICLE_TYPE_HEADER_FIELDS: HeaderFieldSpec[] = [
  { key: 'name', label: 'Name', required: true, aliases: ['name', 'vehicle type', 'type name'] },
  { key: 'code', label: 'Code', required: true, aliases: ['code', 'type code', 'vehicle code'] },
  { key: 'totalSeats', label: 'Total Seats', required: false, aliases: ['total seats', 'seats', 'capacity'] },
  { key: 'usableSeats', label: 'Usable Seats', required: false, aliases: ['usable seats', 'usable', 'effective seats'] },
  { key: 'fuelType', label: 'Fuel Type', required: false, aliases: ['fuel type', 'fuel'] },
  { key: 'ac', label: 'AC', required: false, aliases: ['ac', 'air conditioned'] },
];

/**
 * Case-insensitive header normalizer that ignores spaces, dots, underscores, hyphens, and slashes.
 */
export function normalizeHeaderKey(header: unknown): string {
  return String(header ?? '')
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/[\s._\-/]+/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Trims, collapses repeated spaces, removes BOM, and turns numeric values like 110075 or 110075.0
 * into plain text ("110075").
 */
export function cleanCellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    if (Number.isInteger(value)) return String(value);
    // Avoid trailing .0 / floating precision artifacts for integer-like Excel cells
    if (Math.abs(value - Math.round(value)) < 1e-9) {
      return String(Math.round(value));
    }
    return String(value).replace(/\.0+$/, '').trim();
  }
  const str = String(value)
    .replace(/^\uFEFF/, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^\d+\.0+$/.test(str)) {
    return str.replace(/\.0+$/, '');
  }
  return str;
}

/**
 * Cleans and validates an Indian 6-digit pincode.
 */
export function cleanPincode(value: unknown): {
  value: string;
  valid: boolean;
  reason?: string;
} {
  const cleaned = cleanCellText(value).replace(/^['`]+/, '').trim();
  if (!cleaned) {
    return { value: '', valid: false, reason: 'Empty pincode' };
  }
  const compact = cleaned.replace(/[\s\-_,]+/g, '');
  // Handle Excel numeric representations such as "110075.0" or "1.10075e+5"
  let normalized = compact;
  if (/^\d+\.0+$/.test(compact)) {
    normalized = compact.replace(/\.0+$/, '');
  } else if (/^\d+(\.\d+)?[eE]\+?\d+$/.test(compact)) {
    const num = Number(compact);
    if (Number.isFinite(num) && Number.isInteger(num)) {
      normalized = String(Math.round(num));
    }
  }
  if (!/^\d{6}$/.test(normalized) || normalized === '000000' || normalized.startsWith('0')) {
    return {
      value: normalized,
      valid: false,
      reason: `Invalid pincode "${cleaned}" (must be 6 digits)`,
    };
  }
  return { value: normalized, valid: true };
}

/**
 * Extracts one or more pincodes from a single Excel/CSV cell.
 * Handles comma/semicolon/slash/pipe/newline-separated lists while keeping single comma-formatted numbers like "110,075" intact.
 */
export function extractPincodesFromCell(value: unknown): {
  validPins: string[];
  invalidValues: string[];
} {
  if (value === null || value === undefined) return { validPins: [], invalidValues: [] };
  const raw = typeof value === 'number' ? String(value) : String(value);
  const trimmedRaw = raw.replace(/^['`]+/, '').trim();
  if (!trimmedRaw) return { validPins: [], invalidValues: [] };

  // Treat "110,075" (Indian/US thousands separator) as a single pincode, not two tokens.
  if (/^\d{3},\d{3}$/.test(trimmedRaw)) {
    const single = cleanPincode(trimmedRaw);
    return single.valid
      ? { validPins: [single.value], invalidValues: [] }
      : { validPins: [], invalidValues: [trimmedRaw] };
  }

  // Split multi-pincode cells on newlines/delimiters BEFORE cleanCellText collapses whitespace.
  const parts = trimmedRaw
    .split(/[,;|/\n\r]+/)
    .map((s) => cleanCellText(s).replace(/^['`]+/, '').trim())
    .filter(Boolean);

  const validPins: string[] = [];
  const invalidValues: string[] = [];
  const seen = new Set<string>();

  for (const part of parts.length > 0 ? parts : [trimmedRaw]) {
    const check = cleanPincode(part);
    if (check.valid) {
      if (!seen.has(check.value)) {
        seen.add(check.value);
        validPins.push(check.value);
      }
    } else {
      invalidValues.push(part);
    }
  }
  return { validPins, invalidValues };
}

/**
 * Yields back to the browser event loop so large (20,000+ row) imports never freeze the UI.
 */
export function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Detects the first row index (within the first 30 rows) that matches at least 2 distinct
 * known header fields. Falls back to the first non-empty row if fewer than 2 match.
 */
export function detectHeaderRow(
  matrix: ExcelSheetMatrix,
  fields: HeaderFieldSpec[],
  maxScanRows = 30
): number {
  const normalizedAliasSets = fields.map((f) => {
    const set = new Set<string>();
    set.add(normalizeHeaderKey(f.label));
    for (const a of f.aliases) set.add(normalizeHeaderKey(a));
    return set;
  });

  const scanLimit = Math.min(matrix.length, maxScanRows);
  let firstNonEmpty = 0;
  let foundNonEmpty = false;

  for (let r = 0; r < scanLimit; r++) {
    const row = matrix[r] ?? [];
    const nonEmptyCells = row.filter((cell) => cleanCellText(cell) !== '');
    if (nonEmptyCells.length === 0) continue;
    if (!foundNonEmpty) {
      firstNonEmpty = r;
      foundNonEmpty = true;
    }

    const matchedFields = new Set<number>();
    for (const cell of row) {
      const norm = normalizeHeaderKey(cell);
      if (!norm) continue;
      for (let fi = 0; fi < normalizedAliasSets.length; fi++) {
        if (!matchedFields.has(fi) && normalizedAliasSets[fi].has(norm)) {
          matchedFields.add(fi);
          break;
        }
      }
      if (matchedFields.size >= 2) {
        return r;
      }
    }
  }

  return firstNonEmpty;
}

/**
 * Auto-detects column mapping from detected headers to canonical field keys.
 */
export function autoMapHeaders(
  headers: string[],
  fields: HeaderFieldSpec[]
): Record<string, string> {
  const normHeaders = headers.map((h) => ({ raw: h, norm: normalizeHeaderKey(h) }));
  const mapping: Record<string, string> = {};
  const used = new Set<string>();

  for (const field of fields) {
    const aliasNorms = [normalizeHeaderKey(field.label), ...field.aliases.map(normalizeHeaderKey)];
    let found = '';
    for (const alias of aliasNorms) {
      const hit = normHeaders.find((h) => !used.has(h.raw) && h.norm === alias);
      if (hit) {
        found = hit.raw;
        break;
      }
    }
    if (found) used.add(found);
    mapping[field.key] = found;
  }

  return mapping;
}

/**
 * Builds unique headers and 1-based Excel row objects from a sheet matrix starting at headerRowIndex.
 */
export function extractRowsFromMatrix(
  matrix: ExcelSheetMatrix,
  headerRowIndex: number
): { headers: string[]; rows: ParsedExcelRow[] } {
  const rawHeaderRow = matrix[headerRowIndex] ?? [];
  const seen = new Map<string, number>();
  const headers: string[] = [];

  for (let c = 0; c < rawHeaderRow.length; c++) {
    const base = cleanCellText(rawHeaderRow[c]) || `Column ${c + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    headers.push(count === 0 ? base : `${base} (${count + 1})`);
  }

  const rows: ParsedExcelRow[] = [];
  for (let r = headerRowIndex + 1; r < matrix.length; r++) {
    const rawRow = matrix[r] ?? [];
    let hasData = false;
    const values: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      const val = c < rawRow.length ? rawRow[c] : '';
      if (val !== null && val !== undefined && cleanCellText(val) !== '') {
        hasData = true;
      }
      values[headers[c]] = val ?? '';
    }
    if (hasData) {
      rows.push({
        rowNumber: r + 1, // 1-based Excel line number
        values,
      });
    }
  }

  return { headers, rows };
}

function decodeTextBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buffer).replace(/^\uFEFF/, '');
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buffer).replace(/^\uFEFF/, '');
  }
  let text = new TextDecoder('utf-8').decode(buffer);
  if (text.includes('\uFFFD')) {
    try {
      text = new TextDecoder('windows-1252').decode(buffer);
    } catch {
      // Keep UTF-8 decoded text if windows-1252 is unavailable in runtime.
    }
  }
  return text.replace(/^\uFEFF/, '');
}

function detectCsvDelimiter(text: string, ext: string): string {
  if (ext === 'tsv') return '\t';
  const firstLine =
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? '';
  const commas = (firstLine.match(/,/g) ?? []).length;
  const tabs = (firstLine.match(/\t/g) ?? []).length;
  const semis = (firstLine.match(/;/g) ?? []).length;
  if (tabs > commas && tabs >= semis && tabs > 0) return '\t';
  if (semis > commas && semis > tabs && semis > 0) return ';';
  return ',';
}

/**
 * Reads .xlsx, .xls, .xlsm, .ods, .csv, .tsv, or .txt (UTF-8 / UTF-16 / Windows-1252)
 * with automatic delimiter detection and multi-sheet selection.
 */
export async function readExcelWorkbook(file: File): Promise<LoadedWorkbook> {
  const XLSX = await import('xlsx');
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  const buffer = await file.arrayBuffer();
  let workbook;

  if (ext === 'csv' || ext === 'tsv' || ext === 'txt') {
    const text = decodeTextBuffer(buffer);
    const fsDelim = detectCsvDelimiter(text, ext);
    workbook = XLSX.read(text, { type: 'string', raw: true, FS: fsDelim });
  } else {
    workbook = XLSX.read(buffer, { type: 'array' });
  }

  const sheetNames = workbook.SheetNames ?? [];
  if (sheetNames.length === 0) {
    throw new Error('The uploaded workbook has no sheets.');
  }

  const cache = new Map<string, ExcelSheetMatrix>();
  const getSheetMatrix = (sheetName: string): ExcelSheetMatrix => {
    const target = sheetName && workbook.Sheets[sheetName] ? sheetName : sheetNames[0];
    if (cache.has(target)) return cache.get(target)!;
    const ws = workbook.Sheets[target];
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: '',
      raw: true,
    });
    // Expand Excel merged cells so grouped Zone/City cells apply to every row in the merge range.
    const merges = (ws['!merges'] as Array<{ s: { r: number; c: number }; e: { r: number; c: number } }>) ?? [];
    if (merges.length > 0 && matrix.length > 0) {
      const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : { s: { r: 0, c: 0 } };
      for (const m of merges) {
        const sr = m.s.r - range.s.r;
        const sc = m.s.c - range.s.c;
        const er = Math.min(m.e.r - range.s.r, matrix.length - 1);
        const ec = m.e.c - range.s.c;
        if (sr < 0 || sc < 0 || sr >= matrix.length) continue;
        const fillVal = matrix[sr]?.[sc] ?? '';
        if (cleanCellText(fillVal) === '') continue;
        for (let r = sr; r <= er; r++) {
          const row = matrix[r];
          if (!row) continue;
          for (let c = sc; c <= ec; c++) {
            if (r === sr && c === sc) continue;
            if (cleanCellText(row[c]) === '') {
              row[c] = fillVal;
            }
          }
        }
      }
    }
    cache.set(target, matrix);
    return matrix;
  };

  return {
    fileName: file.name,
    sheetNames,
    getSheetMatrix,
  };
}

export async function exportToExcel(
  rows: Record<string, unknown>[],
  sheetName: string,
  filename: string
): Promise<void> {
  const XLSX = await import('xlsx');
  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  const safeName = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  XLSX.writeFile(workbook, safeName);
}

export async function downloadExcelTemplate(
  headers: string[],
  sampleRows: Record<string, unknown>[],
  sheetName: string,
  filename: string
): Promise<void> {
  const XLSX = await import('xlsx');
  const worksheet = XLSX.utils.json_to_sheet(sampleRows, { header: headers });
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  const safeName = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  XLSX.writeFile(workbook, safeName);
}

/**
 * Exports skipped/invalid rows with original Excel row number, reason, and original column values.
 */
export async function downloadImportErrorReport(
  errors: Array<{ rowNumber: number; reason: string; raw: Record<string, unknown> }>,
  filename: string
): Promise<void> {
  const formatted = errors.map((e) => ({
    'Original Row #': e.rowNumber,
    Reason: e.reason,
    ...e.raw,
  }));
  await exportToExcel(formatted, 'Import_Errors', filename);
}

export async function parseExcelFile(file: File): Promise<Record<string, unknown>[]> {
  const XLSX = await import('xlsx');
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  let workbook;

  if (ext === 'csv') {
    const buffer = await file.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(buffer);
    if (text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1);
    }
    workbook = XLSX.read(text, { type: 'string', raw: false });
  } else {
    const buffer = await file.arrayBuffer();
    workbook = XLSX.read(buffer, { type: 'array' });
  }

  const firstSheet = workbook.SheetNames[0];
  if (!firstSheet) {
    throw new Error('The uploaded workbook has no sheets.');
  }
  const worksheet = workbook.Sheets[firstSheet];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, {
    defval: '',
    raw: false,
  });
  return rows;
}
