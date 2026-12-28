export type DefaultCityCode = 'DELHI' | 'GURUGRAM' | 'NOIDA' | 'FARIDABAD';

export const DEFAULT_CITY_FALLBACK: DefaultCityCode = 'DELHI';

export const DEFAULT_CITY_OPTIONS: DefaultCityCode[] = [
  'DELHI',
  'GURUGRAM',
  'NOIDA',
  'FARIDABAD',
];

export interface CityLocationDefaults {
  code: DefaultCityCode;
  label: string;
  shortCode: string;
  state: string;
  gstStateCode: string;
  center: { lat: number; lng: number };
  defaultZoom: number;
  pincodePrefixes: string[];
  rtoPrefix: string;
  phoneStd: string;
  timezone: 'Asia/Kolkata';
  countryCode: '+91';
  /** SAMPLE ONLY — representative localities for templates, seeds, and placeholders. */
  sampleLocalities: string[];
  /** SAMPLE ONLY — representative pincodes for templates, seeds, and placeholders. */
  samplePincodes: string[];
  /** SAMPLE ONLY — placeholder address for blank defaults/forms (must be updated before billing). */
  sampleAddress: string;
}

export const LOCATION_DEFAULTS: Record<DefaultCityCode, CityLocationDefaults> = {
  DELHI: {
    code: 'DELHI',
    label: 'Delhi',
    shortCode: 'DEL',
    state: 'Delhi',
    gstStateCode: '07',
    center: { lat: 28.6139, lng: 77.209 },
    defaultZoom: 11,
    pincodePrefixes: ['110'],
    rtoPrefix: 'DL01',
    phoneStd: '011',
    timezone: 'Asia/Kolkata',
    countryCode: '+91',
    // SAMPLE ONLY
    sampleLocalities: ['Dwarka', 'Janakpuri', 'Rohini', 'Saket', 'Laxmi Nagar', 'IGI Airport'],
    // SAMPLE ONLY
    samplePincodes: ['110075', '110058', '110085', '110017', '110092', '110037'],
    // SAMPLE ONLY
    sampleAddress: 'Connaught Place, New Delhi, Delhi 110001 (SAMPLE ONLY)',
  },
  GURUGRAM: {
    code: 'GURUGRAM',
    label: 'Gurugram',
    shortCode: 'GGN',
    state: 'Haryana',
    gstStateCode: '06',
    center: { lat: 28.4595, lng: 77.0266 },
    defaultZoom: 12,
    pincodePrefixes: ['122'],
    rtoPrefix: 'HR26',
    phoneStd: '0124',
    timezone: 'Asia/Kolkata',
    countryCode: '+91',
    // SAMPLE ONLY
    sampleLocalities: [
      'DLF Phase 1',
      'DLF Phase 3',
      'Sector 29',
      'Udyog Vihar',
      'Golf Course Road',
      'Sohna Road',
    ],
    // SAMPLE ONLY
    samplePincodes: ['122002', '122001', '122016', '122011', '122018', '122003'],
    // SAMPLE ONLY
    sampleAddress: 'Cyber City, DLF Phase 2, Gurugram, Haryana 122002 (SAMPLE ONLY)',
  },
  NOIDA: {
    code: 'NOIDA',
    label: 'Noida',
    shortCode: 'NOD',
    state: 'Uttar Pradesh',
    gstStateCode: '09',
    center: { lat: 28.5355, lng: 77.391 },
    defaultZoom: 12,
    pincodePrefixes: ['201'],
    rtoPrefix: 'UP16',
    phoneStd: '0120',
    timezone: 'Asia/Kolkata',
    countryCode: '+91',
    // SAMPLE ONLY
    sampleLocalities: [
      'Sector 18',
      'Sector 62',
      'Sector 137',
      'Sector 50',
      'Sector 125',
      'Noida Expressway',
    ],
    // SAMPLE ONLY
    samplePincodes: ['201301', '201309', '201305', '201303', '201313', '201304'],
    // SAMPLE ONLY
    sampleAddress: 'Sector 62, Noida, Uttar Pradesh 201309 (SAMPLE ONLY)',
  },
  FARIDABAD: {
    code: 'FARIDABAD',
    label: 'Faridabad',
    shortCode: 'FBD',
    state: 'Haryana',
    gstStateCode: '06',
    center: { lat: 28.4089, lng: 77.3178 },
    defaultZoom: 12,
    pincodePrefixes: ['121'],
    rtoPrefix: 'HR51',
    phoneStd: '0129',
    timezone: 'Asia/Kolkata',
    countryCode: '+91',
    // SAMPLE ONLY
    sampleLocalities: [
      'Sector 15',
      'Sector 21C',
      'NIT Faridabad',
      'Ballabhgarh',
      'Sector 37',
      'Greater Faridabad',
    ],
    // SAMPLE ONLY
    samplePincodes: ['121007', '121001', '121004', '121003', '121002', '121010'],
    // SAMPLE ONLY
    sampleAddress: 'Sector 21C, Faridabad, Haryana 121001 (SAMPLE ONLY)',
  },
};

export const DELHI_NCR_PINCODE_PREFIXES = ['110', '121', '122', '201', '124', '203'] as const;

let cachedDefaultCity: DefaultCityCode = DEFAULT_CITY_FALLBACK;

export interface NcrStandardZoneSpec {
  code: 'DEL' | 'GGN' | 'FBD' | 'NOD' | 'GNOD';
  name: string;
  city: string;
  state: string;
  pincodePrefixes: string[];
  description: string;
  aliases: string[];
}

export const NCR_STANDARD_ZONES: NcrStandardZoneSpec[] = [
  {
    code: 'DEL',
    name: 'Delhi',
    city: 'Delhi',
    state: 'Delhi',
    pincodePrefixes: ['110'],
    description: 'Delhi NCR standard zone (DEL)',
    aliases: ['del', 'delhi', 'new delhi', 'newdelhi', 'dl', 'nct of delhi'],
  },
  {
    code: 'GGN',
    name: 'Gurugram',
    city: 'Gurugram',
    state: 'Haryana',
    pincodePrefixes: ['122'],
    description: 'Gurugram / Gurgaon standard zone (GGN)',
    aliases: ['ggn', 'gurugram', 'gurgaon', 'gurgaon / gurugram', 'gurugram / gurgaon', 'gurgaongurugram', 'hr26'],
  },
  {
    code: 'FBD',
    name: 'Faridabad',
    city: 'Faridabad',
    state: 'Haryana',
    pincodePrefixes: ['121'],
    description: 'Faridabad standard zone (FBD)',
    aliases: ['fbd', 'faridabad', 'ballabhgarh', 'neharpar', 'greater faridabad', 'hr51'],
  },
  {
    code: 'GNOD',
    name: 'Greater Noida',
    city: 'Greater Noida',
    state: 'Uttar Pradesh',
    pincodePrefixes: ['201'],
    description: 'Greater Noida standard zone (GNOD)',
    aliases: [
      'gnod',
      'gnoida',
      'greater noida',
      'greaternoida',
      'gr noida',
      'grnoida',
      'g noida',
      'greater noida west',
      'noida extension',
      'noida ext',
    ],
  },
  {
    code: 'NOD',
    name: 'Noida',
    city: 'Noida',
    state: 'Uttar Pradesh',
    pincodePrefixes: ['201'],
    description: 'Noida standard zone (NOD)',
    aliases: ['nod', 'noi', 'noida', 'gautam buddha nagar', 'gb nagar', 'up16'],
  },
];

// Keep display order DEL, GGN, FBD, NOD, GNOD while matching Greater Noida before Noida during lookup.
export const NCR_STANDARD_ZONES_DISPLAY: NcrStandardZoneSpec[] = [
  NCR_STANDARD_ZONES[0], // DEL
  NCR_STANDARD_ZONES[1], // GGN
  NCR_STANDARD_ZONES[2], // FBD
  NCR_STANDARD_ZONES[4], // NOD
  NCR_STANDARD_ZONES[3], // GNOD
];

/**
 * Resolves a city, zone code, or zone name (e.g. "Gurgaon", "GGN", "Greater Noida", "GNOD", "Noida", "NOD")
 * to one of the 5 standard Delhi NCR zones. Checks Greater Noida before Noida.
 */
export function resolveNcrStandardZone(value: unknown): NcrStandardZoneSpec | null {
  if (typeof value !== 'string') return null;
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[._\-/]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (!cleaned) return null;
  const compact = cleaned.replace(/\s+/g, '');

  // Check Greater Noida explicitly before Noida so "Greater Noida" never maps to NOD.
  const ordered = [
    NCR_STANDARD_ZONES[3], // GNOD
    NCR_STANDARD_ZONES[0], // DEL
    NCR_STANDARD_ZONES[1], // GGN
    NCR_STANDARD_ZONES[2], // FBD
    NCR_STANDARD_ZONES[4], // NOD
  ];

  // Exact alias match first
  for (const spec of ordered) {
    if (
      spec.code.toLowerCase() === compact ||
      spec.aliases.some((a) => a === cleaned || a.replace(/\s+/g, '') === compact)
    ) {
      return spec;
    }
  }

  // Word-boundary / phrase containment fallback (handles "South Delhi", "Central Gurgaon", "Greater Noida Sector 1", etc.)
  if (/\b(greater\s*noida|gr\.?\s*noida|g\.?\s*noida|gnod|gnoida|noida\s*ext)/.test(cleaned)) {
    return NCR_STANDARD_ZONES[3];
  }
  if (/\b(gurugram|gurgaon|ggn)\b/.test(cleaned)) {
    return NCR_STANDARD_ZONES[1];
  }
  if (/\b(faridabad|fbd)\b/.test(cleaned)) {
    return NCR_STANDARD_ZONES[2];
  }
  if (/\b(new\s*delhi|delhi|del)\b/.test(cleaned)) {
    return NCR_STANDARD_ZONES[0];
  }
  if (/\b(noida|nod|noi)\b/.test(cleaned)) {
    return NCR_STANDARD_ZONES[4];
  }

  return null;
}

export function normalizeCityCode(value: unknown): DefaultCityCode | null {
  if (typeof value !== 'string') return null;
  const upper = value.trim().toUpperCase();
  if (upper === 'DELHI' || upper === 'NEW DELHI' || upper === 'DEL') return 'DELHI';
  if (upper === 'GURUGRAM' || upper === 'GURGAON' || upper === 'GGN') return 'GURUGRAM';
  if (
    upper === 'NOIDA' ||
    upper === 'GREATER NOIDA' ||
    upper === 'NOI' ||
    upper === 'NOD' ||
    upper === 'GNOD'
  ) {
    return 'NOIDA';
  }
  if (upper === 'FARIDABAD' || upper === 'FBD') return 'FARIDABAD';
  return null;
}

export function setCachedDefaultCity(city: DefaultCityCode | null | undefined): void {
  cachedDefaultCity = normalizeCityCode(city) ?? DEFAULT_CITY_FALLBACK;
}

export function getCachedDefaultCity(): DefaultCityCode {
  return cachedDefaultCity;
}

/**
 * Returns the active location defaults for services and utilities.
 * If a client city override is provided, uses that city; otherwise falls back
 * to the cached global default (`settings/location`), defaulting to `'DELHI'`.
 */
export function getDefaultLocation(cityOverride?: string | null): CityLocationDefaults {
  const resolved = normalizeCityCode(cityOverride) ?? cachedDefaultCity ?? DEFAULT_CITY_FALLBACK;
  return LOCATION_DEFAULTS[resolved];
}

export function getEffectiveCityForClient(
  client?: { city?: DefaultCityCode | string | null } | null,
  fallbackCity?: DefaultCityCode | null
): CityLocationDefaults {
  const override = normalizeCityCode(client?.city);
  if (override) return LOCATION_DEFAULTS[override];
  return LOCATION_DEFAULTS[normalizeCityCode(fallbackCity) ?? cachedDefaultCity ?? DEFAULT_CITY_FALLBACK];
}

/**
 * Builds a Places Text Search / geocoding location bias centered on the selected city.
 */
export function buildGeocodingBias(cityOverride?: string | null): {
  region: 'IN';
  language: 'en';
  center: { lat: number; lng: number };
  radiusMeters: number;
  cityLabel: string;
} {
  const loc = getDefaultLocation(cityOverride);
  return {
    region: 'IN',
    language: 'en',
    center: { ...loc.center },
    radiusMeters: 45_000,
    cityLabel: loc.label,
  };
}

/**
 * Non-blocking check used by import wizards to flag rows that appear to be outside Delhi NCR.
 * Returns a warning string if outside Delhi NCR, or null if acceptable / blank.
 */
export function checkOutsideDelhiNcr(input: {
  city?: string | null;
  zone?: string | null;
  pincode?: string | null;
  address?: string | null;
}): string | null {
  const pin = String(input.pincode ?? '')
    .replace(/\D/g, '')
    .slice(0, 6);
  if (pin.length === 6) {
    const isNcrPin = DELHI_NCR_PINCODE_PREFIXES.some((prefix) => pin.startsWith(prefix));
    if (!isNcrPin) {
      return `Pincode ${pin} is outside Delhi NCR (expected prefix ${DELHI_NCR_PINCODE_PREFIXES.slice(0, 4).join('/')}).`;
    }
  } else {
    // Also detect inline 6-digit pincode inside address text
    const inlinePin = String(input.address ?? '').match(/\b([1-9]\d{5})\b/)?.[1];
    if (inlinePin && !DELHI_NCR_PINCODE_PREFIXES.some((prefix) => inlinePin.startsWith(prefix))) {
      return `Address pincode ${inlinePin} appears to be outside Delhi NCR.`;
    }
  }

  const combined = `${input.city ?? ''} ${input.zone ?? ''} ${input.address ?? ''}`.toLowerCase();
  const knownOutsideMatch = combined.match(
    /\b(mumbai|maharashtra|pune|hyderabad|telangana|chennai|tamil nadu|kolkata|west bengal|ahmedabad|gujarat|jaipur|kochi|indore|surat|lucknow|mysore|deccan)\b/
  );
  if (knownOutsideMatch) {
    return `Location mentions "${knownOutsideMatch[1]}", which is outside Delhi NCR.`;
  }

  const cityClean = String(input.city ?? '').trim().toLowerCase();
  if (
    cityClean &&
    !/(delhi|new delhi|ncr|del|gurugram|gurgaon|ggn|noida|greater noida|nod|gnod|faridabad|fbd|ghaziabad|indirapuram|manesar|sonipat|bahadurgarh|ballabhgarh)/.test(
      cityClean
    )
  ) {
    return `City "${input.city}" appears to be outside Delhi NCR.`;
  }

  const zoneClean = String(input.zone ?? '').trim().toLowerCase();
  if (
    zoneClean &&
    /\b(ecity|orr|white\s*field|indira\s*nagar|kora\s*mangala|hebbal|yelahanka|marathahalli|sarjapur|jp\s*nagar|btm)\b/.test(
      zoneClean
    )
  ) {
    return `Zone "${input.zone}" appears to be outside Delhi NCR.`;
  }

  return null;
}

/**
 * Placeholder billing company defaults derived from the selected city.
 * Clearly marked as placeholder — administrators MUST update legal address,
 * GSTIN, PAN, and bank details in Settings -> Company & Billing before issuing invoices.
 */
export function buildPlaceholderBillingDefaults(cityOverride?: string | null) {
  const loc = getDefaultLocation(cityOverride);
  return {
    address: `PLACEHOLDER — Update registered office address (${loc.label}, ${loc.state} ${loc.samplePincodes[0]}) before billing`,
    stateName: loc.state,
    stateCode: loc.gstStateCode,
    gstin: `${loc.gstStateCode}AAACF0000A1Z0`,
    phone: `+91 ${loc.phoneStd} 0000 0000`,
    branchName: `${loc.label} (Placeholder)`,
  };
}
