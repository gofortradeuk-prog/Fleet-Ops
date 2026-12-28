import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db } from '../config/firebase';
import { writeAuditLog } from '../lib/auditFields';
import { getDefaultLocation, type DefaultCityCode } from '../lib/locationDefaults';
import { buildDefaultRosterConfig } from '../lib/rosterEngine';
import type { UserRecord } from '../types/auth';

export interface DemoDataProgress {
  step: string;
  pct: number;
}

export interface DemoDataSummary {
  clients: number;
  sites: number;
  zones: number;
  shifts: number;
  vehicleTypes: number;
  vendors: number;
  subVendors: number;
  vehicles: number;
  drivers: number;
  expiringDocs: number;
  employees: number;
  guards: number;
  rateCards: number;
  messageTemplates: number;
  sendQueueMessages: number;
  rosters: number;
  trips: number;
  taxiDeployments: number;
  deductions: number;
  gpsRoutes: number;
  driverTestLogin: {
    driverId: string;
    name: string;
    email: string;
    phone: string;
    vehicleRegNo: string;
  };
  workedTripId: string;
}

interface DemoZonePreset {
  name: string;
  code: string;
  pincodes: string[];
  areas: string[];
  distanceBand: string;
  lat: number;
  lng: number;
}

interface DemoSitePreset {
  name: string;
  address: string;
  lat: number;
  lng: number;
}

/** SAMPLE ONLY — representative Delhi NCR localities, pincodes & coordinates for demo seeding. */
const DEMO_CITY_PRESETS: Record<
  DefaultCityCode,
  {
    zones: DemoZonePreset[];
    sites: [DemoSitePreset, DemoSitePreset];
  }
> = {
  DELHI: {
    zones: [
      {
        name: 'Dwarka',
        code: 'Z-DWK',
        pincodes: ['110075', '110078'],
        areas: ['Dwarka Sector 10', 'Dwarka Sector 12', 'Dwarka Mor'],
        distanceBand: '0-12 km',
        lat: 28.5921,
        lng: 77.046,
      },
      {
        name: 'Janakpuri',
        code: 'Z-JNK',
        pincodes: ['110058'],
        areas: ['Janakpuri District Centre', 'Vikaspuri', 'Tilak Nagar'],
        distanceBand: '0-10 km',
        lat: 28.6219,
        lng: 77.0878,
      },
      {
        name: 'Saket',
        code: 'Z-SKT',
        pincodes: ['110017'],
        areas: ['Saket Select City', 'Malviya Nagar', 'Pushp Vihar'],
        distanceBand: '0-8 km',
        lat: 28.5245,
        lng: 77.2066,
      },
      {
        name: 'Rohini',
        code: 'Z-RHN',
        pincodes: ['110085'],
        areas: ['Rohini Sector 7', 'Rohini Sector 13', 'Pitampura'],
        distanceBand: '18-28 km',
        lat: 28.7041,
        lng: 77.1025,
      },
      {
        name: 'Laxmi Nagar',
        code: 'Z-LXN',
        pincodes: ['110092'],
        areas: ['Laxmi Nagar Metro', 'Nirman Vihar', 'Preet Vihar'],
        distanceBand: '20-32 km',
        lat: 28.6304,
        lng: 77.2773,
      },
    ],
    sites: [
      {
        name: 'Delhi Tech Campus A',
        address: 'Connaught Place, New Delhi, Delhi 110001 (SAMPLE ONLY)',
        lat: 28.6315,
        lng: 77.2167,
      },
      {
        name: 'Aerocity Business Park',
        address: 'IGI Airport Hospitality District, New Delhi, Delhi 110037 (SAMPLE ONLY)',
        lat: 28.5504,
        lng: 77.1211,
      },
    ],
  },
  GURUGRAM: {
    zones: [
      {
        name: 'DLF Phase 1',
        code: 'Z-DP1',
        pincodes: ['122002'],
        areas: ['DLF Phase 1', 'Sikanderpur', 'MG Road'],
        distanceBand: '0-12 km',
        lat: 28.473,
        lng: 77.092,
      },
      {
        name: 'Sector 29',
        code: 'Z-S29',
        pincodes: ['122001'],
        areas: ['Sector 29', 'IFFCO Chowk', 'Sector 14'],
        distanceBand: '0-10 km',
        lat: 28.4682,
        lng: 77.063,
      },
      {
        name: 'Udyog Vihar',
        code: 'Z-UYV',
        pincodes: ['122016'],
        areas: ['Udyog Vihar Phase 1', 'Udyog Vihar Phase 4', 'Dundahera'],
        distanceBand: '0-8 km',
        lat: 28.497,
        lng: 77.081,
      },
      {
        name: 'Golf Course Road',
        code: 'Z-GCR',
        pincodes: ['122011'],
        areas: ['Sector 54', 'DLF Phase 5', 'Sector 43'],
        distanceBand: '18-28 km',
        lat: 28.442,
        lng: 77.105,
      },
      {
        name: 'Sohna Road',
        code: 'Z-SHN',
        pincodes: ['122018'],
        areas: ['Sector 48', 'Sector 49', 'Subhash Chowk'],
        distanceBand: '20-32 km',
        lat: 28.419,
        lng: 77.043,
      },
    ],
    sites: [
      {
        name: 'Cyber City Campus A',
        address: 'DLF Cyber City, Phase 2, Gurugram, Haryana 122002 (SAMPLE ONLY)',
        lat: 28.4946,
        lng: 77.0895,
      },
      {
        name: 'Golf Course Extension Tower',
        address: 'Sector 62, Gurugram, Haryana 122102 (SAMPLE ONLY)',
        lat: 28.4095,
        lng: 77.0725,
      },
    ],
  },
  NOIDA: {
    zones: [
      {
        name: 'Sector 18',
        code: 'Z-S18',
        pincodes: ['201301'],
        areas: ['Sector 18 Market', 'Botanical Garden', 'Sector 15'],
        distanceBand: '0-12 km',
        lat: 28.5708,
        lng: 77.326,
      },
      {
        name: 'Sector 50',
        code: 'Z-S50',
        pincodes: ['201303'],
        areas: ['Sector 50', 'Sector 51', 'Sector 41'],
        distanceBand: '0-10 km',
        lat: 28.5724,
        lng: 77.3616,
      },
      {
        name: 'Sector 62',
        code: 'Z-S62',
        pincodes: ['201309'],
        areas: ['Sector 62 IT Park', 'Sector 63', 'Indirapuram Link'],
        distanceBand: '0-8 km',
        lat: 28.6279,
        lng: 77.3649,
      },
      {
        name: 'Sector 125',
        code: 'Z-125',
        pincodes: ['201313'],
        areas: ['Sector 125', 'Sector 126', 'Sector 128'],
        distanceBand: '18-28 km',
        lat: 28.5446,
        lng: 77.333,
      },
      {
        name: 'Sector 137',
        code: 'Z-137',
        pincodes: ['201305'],
        areas: ['Sector 137', 'Sector 142', 'Advant Park'],
        distanceBand: '20-32 km',
        lat: 28.5082,
        lng: 77.4099,
      },
    ],
    sites: [
      {
        name: 'Noida Tech Campus A',
        address: 'Sector 62, Noida, Uttar Pradesh 201309 (SAMPLE ONLY)',
        lat: 28.625,
        lng: 77.368,
      },
      {
        name: 'Expressway Tower B',
        address: 'Sector 142, Noida Expressway, Uttar Pradesh 201305 (SAMPLE ONLY)',
        lat: 28.498,
        lng: 77.412,
      },
    ],
  },
  FARIDABAD: {
    zones: [
      {
        name: 'Sector 15',
        code: 'Z-F15',
        pincodes: ['121007'],
        areas: ['Sector 15 Market', 'Sector 16', 'Sector 14'],
        distanceBand: '0-12 km',
        lat: 28.3955,
        lng: 77.319,
      },
      {
        name: 'Sector 21C',
        code: 'Z-21C',
        pincodes: ['121001'],
        areas: ['Sector 21C', 'Sector 21A', 'Badkhal'],
        distanceBand: '0-10 km',
        lat: 28.419,
        lng: 77.2995,
      },
      {
        name: 'NIT Faridabad',
        code: 'Z-NIT',
        pincodes: ['121004'],
        areas: ['NIT 1', 'NIT 5', 'Bata Chowk'],
        distanceBand: '0-8 km',
        lat: 28.387,
        lng: 77.298,
      },
      {
        name: 'Sector 37',
        code: 'Z-F37',
        pincodes: ['121003'],
        areas: ['Sector 37', 'Sarai Khawaja', 'Ashoka Enclave'],
        distanceBand: '18-28 km',
        lat: 28.4685,
        lng: 77.3125,
      },
      {
        name: 'Ballabhgarh',
        code: 'Z-BLG',
        pincodes: ['121004'],
        areas: ['Ballabhgarh', 'Sector 64', 'Sector 65'],
        distanceBand: '20-32 km',
        lat: 28.3401,
        lng: 77.3264,
      },
    ],
    sites: [
      {
        name: 'Faridabad Tech Park A',
        address: 'Sector 21C, Faridabad, Haryana 121001 (SAMPLE ONLY)',
        lat: 28.418,
        lng: 77.303,
      },
      {
        name: 'Mathura Road Campus B',
        address: 'Sector 27A, Faridabad, Haryana 121003 (SAMPLE ONLY)',
        lat: 28.457,
        lng: 77.31,
      },
    ],
  },
};

export const DEMO_WORKED_EXAMPLE = {
  tripId: 'demo_trip_worked',
  routeCode: 'NX-Z4-N01',
  zoneName: 'Rohini (Delhi NCR Sample)',
  vehicleTypeName: 'Sedan (4-Seater)',
  direction: 'DROP' as const,
  shiftLabel: 'Night Logout (22:30)',
  guardBoarded: true,
  waitingMinutes: 30,
  waitingFreeMin: 15,
  billableWaitBlocks: 1,
  tollAmount: 60,
  parkingAmount: 40,
  client: {
    base: 950,
    guard: 250,
    night: 150,
    waiting: 40,
    toll: 60,
    parking: 40,
    penalty: 0,
    total: 1490,
  },
  vendor: {
    base: 760,
    guard: 180,
    night: 110,
    waiting: 30,
    toll: 60,
    parking: 40,
    penalty: 0,
    total: 1180,
  },
  subVendor: {
    base: 640,
    guard: 140,
    night: 90,
    waiting: 25,
    toll: 60,
    parking: 40,
    penalty: 0,
    total: 995,
  },
  platformGrossMargin: 310, // 1490 - 1180
  vendorSubMargin: 185, // 1180 - 995
  taxiDeductionExample: 1100, // separate denied trip demo_trip_denied_01
};

export const DEMO_DRIVER_LOGIN = {
  driverId: 'demo_drv_01',
  name: 'Rajesh Kumar',
  email: 'driver.test@fleetops.in',
  phone: '+919800010001',
  vehicleRegNo: 'DL01AB1001',
};

function addDaysIso(baseIso: string, days: number): string {
  const dt = new Date(`${baseIso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

async function commitChunks(
  ops: Array<{ path: [string, ...string[]]; data: Record<string, unknown>; merge?: boolean }>
): Promise<void> {
  const CHUNK_SIZE = 350;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + CHUNK_SIZE)) {
      const ref = doc(db, ...(op.path as [string, string]));
      if (op.merge) {
        batch.set(ref, op.data, { merge: true });
      } else {
        batch.set(ref, op.data);
      }
    }
    await batch.commit();
  }
}

export async function loadFleetOpsDemoData(
  actor: UserRecord,
  onProgress?: (progress: DemoDataProgress) => void
): Promise<DemoDataSummary> {
  const actorUid = actor.uid ?? actor.email;
  const nowTs = serverTimestamp();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const todayIso = nowIso.slice(0, 10);
  const billingMonth = todayIso.slice(0, 7);
  const expiresAtMs = nowMs + 90 * 24 * 60 * 60 * 1000;

  const audit = {
    isActive: true,
    isDeleted: false,
    createdBy: actorUid,
    updatedBy: actorUid,
    createdAt: nowTs,
    updatedAt: nowTs,
  };

  const report = (step: string, pct: number) => {
    onProgress?.({ step, pct });
  };

  // ---------------------------------------------------------------------------
  // 1. CLIENT (must exist before sites, zones, shifts, employees, rosters)
  // ---------------------------------------------------------------------------
  report('Creating client, sites, zones, shifts & vehicle types…', 10);

  const loc = getDefaultLocation();
  const preset = DEMO_CITY_PRESETS[loc.code];
  const rto = loc.rtoPrefix;
  const gstCode = loc.gstStateCode;
  const clientId = 'demo_client_nexa';
  const driverTestLogin = {
    ...DEMO_DRIVER_LOGIN,
    vehicleRegNo: `${rto}AB1001`,
  };
  await commitChunks([
    {
      path: ['clients', clientId],
      data: {
        id: clientId,
        name: 'NexaTech Solutions India Pvt. Ltd.',
        code: 'NEXA',
        city: loc.code,
        gst: `${gstCode}AAACN4521K1Z8`,
        pan: 'AAACN4521K',
        address: preset.sites[0].address,
        contactPersons: [
          {
            name: 'Ananya Deshmukh',
            email: 'transport@nexatech-demo.in',
            phone: '+919811011223',
            designation: 'Admin & Transport Head',
          },
        ],
        billingCycle: 'Monthly',
        paymentTerms: 'Net 30',
        paymentTermsDays: 30,
        invoicePrefix: 'NXINV',
        status: 'active',
        ...audit,
      },
    },
  ]);

  const baseRates = [
    { clientBase: 550, vendorBase: 440, subBase: 370 },
    { clientBase: 600, vendorBase: 480, subBase: 400 },
    { clientBase: 500, vendorBase: 400, subBase: 335 },
    { clientBase: 950, vendorBase: 760, subBase: 640 },
    { clientBase: 1050, vendorBase: 840, subBase: 710 },
  ];

  const zones = preset.zones.map((z, idx) => ({
    id: `demo_zone_${idx + 1}`,
    ...z,
    ...baseRates[idx],
  }));

  const shifts = [
    {
      id: 'demo_shift_morn',
      name: 'Morning Login 09:00',
      loginTime: '09:00',
      logoutTime: '18:00',
      tripType: 'PICKUP',
      nightFlag: false,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      bufferMinutes: 20,
    },
    {
      id: 'demo_shift_eve',
      name: 'Evening Logout 18:00',
      loginTime: '09:00',
      logoutTime: '18:00',
      tripType: 'DROP',
      nightFlag: false,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      bufferMinutes: 15,
    },
    {
      id: 'demo_shift_night',
      name: 'Night Logout 22:30',
      loginTime: '13:30',
      logoutTime: '22:30',
      tripType: 'DROP',
      nightFlag: true,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      bufferMinutes: 15,
    },
  ];

  const vehicleTypes = [
    {
      id: 'demo_vt_hatch',
      code: 'HATCH',
      name: 'Hatchback (4-Seater)',
      totalSeats: 4,
      usableSeats: 3,
      fuelType: 'CNG',
      ac: true,
    },
    {
      id: 'demo_vt_sedan',
      code: 'SEDAN',
      name: 'Sedan (4-Seater)',
      totalSeats: 4,
      usableSeats: 4,
      fuelType: 'Diesel',
      ac: true,
    },
    {
      id: 'demo_vt_suv',
      code: 'SUV',
      name: 'SUV / MUV (6-Seater)',
      totalSeats: 6,
      usableSeats: 6,
      fuelType: 'Diesel',
      ac: true,
    },
  ];

  const sites = [
    {
      id: 'demo_site_campus_a',
      name: preset.sites[0].name,
      address: preset.sites[0].address,
      lat: preset.sites[0].lat,
      lng: preset.sites[0].lng,
      zoneId: 'demo_zone_3',
    },
    {
      id: 'demo_site_campus_b',
      name: preset.sites[1].name,
      address: preset.sites[1].address,
      lat: preset.sites[1].lat,
      lng: preset.sites[1].lng,
      zoneId: 'demo_zone_1',
    },
  ];

  await commitChunks([
    ...sites.map((s) => ({
      path: ['sites', s.id] as [string, string],
      data: {
        ...s,
        clientId,
        shiftIds: shifts.map((sh) => sh.id),
        rules: {
          escortNightShift: true,
          femaleLastDropGuard: true,
          geofenceRadiusM: 120,
        },
        status: 'active',
        ...audit,
      },
    })),
    ...zones.map((z) => ({
      path: ['zones', z.id] as [string, string],
      data: {
        id: z.id,
        clientId,
        city: loc.label,
        name: z.name,
        code: z.code,
        pincodes: z.pincodes,
        areas: z.areas,
        distanceBand: z.distanceBand,
        guardMandatory: z.id === 'demo_zone_4' || z.id === 'demo_zone_5',
        status: 'active',
        ...audit,
      },
    })),
    ...shifts.map((sh) => ({
      path: ['shifts', sh.id] as [string, string],
      data: {
        ...sh,
        clientId,
        status: 'active',
        ...audit,
      },
    })),
    ...vehicleTypes.map((vt) => ({
      path: ['vehicleTypes', vt.id] as [string, string],
      data: {
        ...vt,
        status: 'active',
        ...audit,
      },
    })),
  ]);

  // ---------------------------------------------------------------------------
  // 2. VENDORS (2 Primary) & SUB-VENDORS (2 Sub-vendors)
  // ---------------------------------------------------------------------------
  report('Onboarding 2 vendors, 2 sub-vendors & 3 rate cards…', 25);

  const vndApex = 'demo_vnd_apex';
  const vndMetro = 'demo_vnd_metro';
  const svndZenith = 'demo_svnd_zenith';
  const svndHorizon = 'demo_svnd_horizon';

  await commitChunks([
    {
      path: ['vendors', vndApex],
      data: {
        id: vndApex,
        legalName: 'Apex Mobility Services Pvt. Ltd.',
        tradeName: 'Apex Mobility',
        code: 'V-APEX',
        parentVendorId: null,
        level: 'vendor',
        contactPerson: 'Suresh Nair',
        phone: '+919811100001',
        email: 'ops@apexmobility-demo.in',
        address: `${zones[2].areas[0]}, ${loc.label} ${zones[2].pincodes[0]} (SAMPLE ONLY)`,
        gst: `${gstCode}AABCA1234F1Z2`,
        pan: 'AABCA1234F',
        tdsApplicable: true,
        tdsPct: 2,
        gstApplicable: true,
        gstPct: 5,
        paymentTerms: 'Net 30',
        clientIds: [clientId],
        zoneIds: zones.map((z) => z.id),
        siteIds: sites.map((s) => s.id),
        status: 'Active',
        ...audit,
      },
    },
    {
      path: ['vendors', vndMetro],
      data: {
        id: vndMetro,
        legalName: 'Metro Cab Fleet LLP',
        tradeName: 'Metro Cabs',
        code: 'V-METRO',
        parentVendorId: null,
        level: 'vendor',
        contactPerson: 'Kavitha Rao',
        phone: '+919811100002',
        email: 'dispatch@metrocabs-demo.in',
        address: `${zones[1].areas[0]}, ${loc.label} ${zones[1].pincodes[0]} (SAMPLE ONLY)`,
        gst: `${gstCode}AABCM5678G1Z9`,
        pan: 'AABCM5678G',
        tdsApplicable: true,
        tdsPct: 2,
        gstApplicable: true,
        gstPct: 5,
        paymentTerms: 'Net 30',
        clientIds: [clientId],
        zoneIds: zones.map((z) => z.id),
        siteIds: sites.map((s) => s.id),
        status: 'Active',
        ...audit,
      },
    },
    {
      path: ['vendors', svndZenith],
      data: {
        id: svndZenith,
        legalName: `Zenith Travels ${loc.label}`,
        tradeName: 'Zenith Travels',
        code: 'SV-ZEN',
        parentVendorId: vndApex,
        level: 'subvendor',
        contactPerson: 'Mahesh Verma',
        phone: '+919811200001',
        email: 'zenith@travels-demo.in',
        address: `${zones[3].areas[0]}, ${loc.label} ${zones[3].pincodes[0]} (SAMPLE ONLY)`,
        gst: `${gstCode}AABCZ9012H1Z1`,
        pan: 'AABCZ9012H',
        tdsApplicable: true,
        tdsPct: 1,
        gstApplicable: true,
        gstPct: 5,
        paymentTerms: 'Net 15',
        clientIds: [clientId],
        zoneIds: zones.map((z) => z.id),
        siteIds: sites.map((s) => s.id),
        status: 'Active',
        ...audit,
      },
    },
    {
      path: ['vendors', svndHorizon],
      data: {
        id: svndHorizon,
        legalName: 'Horizon Rides Services',
        tradeName: 'Horizon Rides',
        code: 'SV-HOR',
        parentVendorId: vndMetro,
        level: 'subvendor',
        contactPerson: 'Raghavendra Sharma',
        phone: '+919811200002',
        email: 'horizon@rides-demo.in',
        address: `${zones[4].areas[0]}, ${loc.label} ${zones[4].pincodes[0]} (SAMPLE ONLY)`,
        gst: `${gstCode}AABCH3456J1Z4`,
        pan: 'AABCH3456J',
        tdsApplicable: true,
        tdsPct: 1,
        gstApplicable: true,
        gstPct: 5,
        paymentTerms: 'Net 15',
        clientIds: [clientId],
        zoneIds: zones.map((z) => z.id),
        siteIds: sites.map((s) => s.id),
        status: 'Active',
        ...audit,
      },
    },
  ]);

  // ---------------------------------------------------------------------------
  // 3. THREE RATE CARDS (CLIENT, VENDOR, SUB_VENDOR) FOR ALL 5 ZONES
  // ---------------------------------------------------------------------------
  const buildSlabs = (
    tier: 'CLIENT' | 'VENDOR' | 'SUB_VENDOR'
  ) => {
    const slabs: Array<Record<string, unknown>> = [];
    for (const z of zones) {
      const baseSedan =
        tier === 'CLIENT' ? z.clientBase : tier === 'VENDOR' ? z.vendorBase : z.subBase;
      const vtMult = [
        { id: 'demo_vt_hatch', mult: 0.88 },
        { id: 'demo_vt_sedan', mult: 1.0 },
        { id: 'demo_vt_suv', mult: 1.32 },
      ];
      for (const vt of vtMult) {
        slabs.push({
          id: `slab_${tier.toLowerCase()}_${z.id}_${vt.id}`,
          zoneId: z.id,
          vehicleTypeId: vt.id,
          tripType: 'BOTH',
          shiftType: 'ALL',
          rate: Math.round(baseSedan * vt.mult),
          escort: tier === 'CLIENT' ? 250 : tier === 'VENDOR' ? 180 : 140,
          night: tier === 'CLIENT' ? 150 : tier === 'VENDOR' ? 110 : 90,
          waitingFreeMin: 15,
          waiting: tier === 'CLIENT' ? 40 : tier === 'VENDOR' ? 30 : 25,
          tollMode: 'ACTUAL',
          toll: 0,
        });
      }
    }
    return slabs;
  };

  await commitChunks([
    {
      path: ['rateCards', 'demo_rc_client'],
      data: {
        id: 'demo_rc_client',
        seriesId: 'demo_rc_client_s1',
        name: 'NexaTech Client Rate Card FY26-27',
        type: 'CLIENT',
        partyId: clientId,
        parentVendorId: null,
        clientIds: [clientId],
        version: 1,
        effectiveFrom: '2026-04-01',
        status: 'Active',
        billingModel: 'PER_TRIP_ZONE',
        pricingMode: 'ZONE_FIXED',
        clubbingRule: { mode: 'HIGHEST_ZONE_ONCE', flatClubbedRate: 0 },
        guardBillingBasis: 'PER_ROUTE',
        slabs: buildSlabs('CLIENT'),
        penalties: [
          {
            id: 'pen_late_c',
            type: 'LATE_ARRIVAL',
            label: 'Late Arrival > 15 min',
            lateThresholdMin: 15,
            mode: 'AMOUNT',
            value: 150,
          },
        ],
        ...audit,
      },
    },
    {
      path: ['rateCards', 'demo_rc_vendor'],
      data: {
        id: 'demo_rc_vendor',
        seriesId: 'demo_rc_vendor_s1',
        name: 'Apex Mobility Vendor Rate Card FY26-27',
        type: 'VENDOR',
        partyId: vndApex,
        parentVendorId: null,
        clientIds: [clientId],
        version: 1,
        effectiveFrom: '2026-04-01',
        status: 'Active',
        billingModel: 'PER_TRIP_ZONE',
        pricingMode: 'ZONE_FIXED',
        clubbingRule: { mode: 'HIGHEST_ZONE_ONCE', flatClubbedRate: 0 },
        guardBillingBasis: 'PER_ROUTE',
        slabs: buildSlabs('VENDOR'),
        penalties: [
          {
            id: 'pen_noshow_v',
            type: 'NO_SHOW_DRIVER',
            label: 'Driver No-Show Penalty',
            mode: 'AMOUNT',
            value: 350,
          },
        ],
        ...audit,
      },
    },
    {
      path: ['rateCards', 'demo_rc_subvendor'],
      data: {
        id: 'demo_rc_subvendor',
        seriesId: 'demo_rc_subvendor_s1',
        name: 'Zenith Sub-vendor Rate Card FY26-27',
        type: 'SUB_VENDOR',
        partyId: svndZenith,
        parentVendorId: vndApex,
        clientIds: [clientId],
        version: 1,
        effectiveFrom: '2026-04-01',
        status: 'Active',
        billingModel: 'PER_TRIP_ZONE',
        pricingMode: 'ZONE_FIXED',
        clubbingRule: { mode: 'HIGHEST_ZONE_ONCE', flatClubbedRate: 0 },
        guardBillingBasis: 'PER_ROUTE',
        slabs: buildSlabs('SUB_VENDOR'),
        penalties: [],
        ...audit,
      },
    },
  ]);

  // ---------------------------------------------------------------------------
  // 4. 30 VEHICLES, 30 DRIVERS (some expiring docs), 10 GUARDS, COMPLIANCE DOCS
  // ---------------------------------------------------------------------------
  report('Creating 30 vehicles, 30 drivers, 10 guards & compliance docs…', 45);

  const ownerConfigs = [
    { ownerVendorId: vndApex, parentVendorId: null },
    { ownerVendorId: vndMetro, parentVendorId: null },
    { ownerVendorId: svndZenith, parentVendorId: vndApex },
    { ownerVendorId: svndHorizon, parentVendorId: vndMetro },
  ];

  const driverNames = [
    'Rajesh Kumar', 'Vikram Singh', 'Manjunath Reddy', 'Deepak Verma', 'Karthik Rao',
    'Sanjay Sharma', 'Imran Khan', 'Naveen Gowda', 'Prakash Nair', 'Ramesh Yadav',
    'Ashok Patil', 'Harish Shetty', 'Santosh Mishra', 'Vinod Kumar', 'Srinivas Murthy',
    'Arjun Desai', 'Faisal Ahmed', 'Girish Bhat', 'Jitendra Tiwari', 'Lokesh Naidu',
    'Mohan Das', 'Nitin Joshi', 'Pawan Kulkarni', 'Rohit Chauhan', 'Shankar Hegde',
    'Tarun Kapoor', 'Umesh Sawant', 'Varun Menon', 'Yogesh Gupta', 'Zaid Siddiqui',
  ];

  const vehicleModels = [
    { typeId: 'demo_vt_sedan', make: 'Maruti', model: 'Dzire Tour S', seats: 4, fuel: 'CNG' },
    { typeId: 'demo_vt_sedan', make: 'Hyundai', model: 'Aura', seats: 4, fuel: 'CNG' },
    { typeId: 'demo_vt_hatch', make: 'Maruti', model: 'WagonR', seats: 3, fuel: 'CNG' },
    { typeId: 'demo_vt_suv', make: 'Toyota', model: 'Innova Crysta', seats: 6, fuel: 'Diesel' },
    { typeId: 'demo_vt_suv', make: 'Maruti', model: 'Ertiga Tour M', seats: 6, fuel: 'CNG' },
  ];

  const vehicleOps: Array<{ path: [string, string]; data: Record<string, unknown> }> = [];
  const driverOps: Array<{ path: [string, string]; data: Record<string, unknown> }> = [];
  const docCreateOps: Array<{ path: [string, string]; data: Record<string, unknown> }> = [];
  const docStatusOps: Array<{ path: [string, string]; data: Record<string, unknown>; merge: boolean }> = [];
  const cabStatusOps: Array<{ path: [string, string]; data: Record<string, unknown> }> = [];

  for (let i = 0; i < 30; i++) {
    const idx = String(i + 1).padStart(2, '0');
    const vid = `demo_veh_${idx}`;
    const did = `demo_drv_${idx}`;
    const regNo = `${rto}AB${1001 + i}`;
    const owner =
      i === 0 ? ownerConfigs[2] : ownerConfigs[i % ownerConfigs.length]; // drv_01 / veh_01 owned by Zenith (sub-vendor) for worked billing example
    const vm = i < 2 ? vehicleModels[0] : vehicleModels[i % vehicleModels.length];

    // Drivers 27, 28, 29 expiring soon (7d, 14d, 22d); driver 30 expired (-5d)
    const isExpired = i === 29;
    const isExpiringSoon = i >= 26 && i <= 28;
    const dlExpiry = isExpired
      ? addDaysIso(todayIso, -5)
      : isExpiringSoon
      ? addDaysIso(todayIso, i === 26 ? 7 : i === 27 ? 14 : 22)
      : addDaysIso(todayIso, 365);

    const compStatus = isExpired ? 'Expired Docs' : 'Compliant';
    const allocatable = !isExpired;

    vehicleOps.push({
      path: ['vehicles', vid],
      data: {
        id: vid,
        regNo,
        vehicleTypeId: vm.typeId,
        make: vm.make,
        model: vm.model,
        year: 2023 + (i % 3),
        fuelType: vm.fuel,
        seatingCapacity: vm.seats,
        colour: i % 2 === 0 ? 'White' : 'Silver',
        ownerVendorId: owner.ownerVendorId,
        parentVendorId: owner.parentVendorId,
        gpsDeviceId: `GPS-DEMO-${idx}`,
        status: isExpired ? 'Maintenance' : 'Active',
        assignedClientIds: [clientId],
        assignedZoneIds: [zones[i % zones.length].id],
        defaultDriverId: did,
        complianceStatus: compStatus,
        allocatable,
        ...audit,
      },
    });

    driverOps.push({
      path: ['drivers', did],
      data: {
        id: did,
        name: driverNames[i],
        phone: i === 0 ? DEMO_DRIVER_LOGIN.phone : `+91980001${String(1 + i).padStart(4, '0')}`,
        email: i === 0 ? DEMO_DRIVER_LOGIN.email : `driver${idx}@fleetops-demo.in`,
        licenceNo: `${rto}-202100${1000 + i}`,
        licenceExpiry: dlExpiry,
        ownerVendorId: owner.ownerVendorId,
        parentVendorId: owner.parentVendorId,
        assignedClientIds: [clientId],
        status: isExpired ? 'Inactive' : 'Active',
        complianceStatus: compStatus,
        allocatable,
        ...audit,
      },
    });

    // Compliance document for every expiring/expired driver plus first 6 healthy vehicles/drivers
    if (i < 6 || isExpiringSoon || isExpired) {
      const docId = `demo_doc_dl_${idx}`;
      docCreateOps.push({
        path: ['documents', docId],
        data: {
          id: docId,
          entityType: 'driver',
          entityId: did,
          entityLabel: `${driverNames[i]} (${regNo})`,
          ownerVendorId: owner.ownerVendorId,
          parentVendorId: owner.parentVendorId,
          docType: 'Driving Licence',
          docNumber: `${rto}-202100${1000 + i}`,
          issueDate: addDaysIso(todayIso, -700),
          expiryDate: dlExpiry,
          fileUrl: `https://example.invalid/demo-docs/${docId}.pdf`,
          fileName: `${docId}.pdf`,
          mimeType: 'application/pdf',
          fileSizeBytes: 124000,
          status: 'Uploaded',
          version: 1,
          ...audit,
        },
      });
      docStatusOps.push({
        path: ['documents', docId],
        merge: true,
        data: {
          status: isExpired ? 'Expired' : 'Approved',
          reviewedBy: actorUid,
          reviewedAt: nowIso,
          updatedBy: actorUid,
          updatedAt: nowTs,
        },
      });
    }

    // Cab Status entries for Control Desk (first 12 cabs)
    if (i < 12) {
      const z = zones[i % zones.length];
      cabStatusOps.push({
        path: ['cabStatus', vid],
        data: {
          id: vid,
          vehicleId: vid,
          regNo,
          vehicleTypeId: vm.typeId,
          vehicleTypeName:
            vehicleTypes.find((t) => t.id === vm.typeId)?.name ?? 'Sedan (4-Seater)',
          usableSeats: vm.seats,
          driverId: did,
          driverName: driverNames[i],
          driverPhone: i === 0 ? DEMO_DRIVER_LOGIN.phone : `+91980001${String(1 + i).padStart(4, '0')}`,
          vendorId: owner.parentVendorId ?? owner.ownerVendorId,
          subVendorId: owner.parentVendorId ? owner.ownerVendorId : null,
          clientIds: [clientId],
          zoneIds: [z.id],
          status:
            i === 0 || i === 1
              ? 'ON_TRIP'
              : i === 2
              ? 'FREE'
              : i === 3
              ? 'ALLOCATED'
              : i === 4
              ? 'OFF_DUTY'
              : 'FREE',
          lat: z.lat + (i % 3) * 0.004,
          lng: z.lng + (i % 2) * 0.003,
          address: `${z.name}, ${loc.label}`,
          currentTripId:
            i === 0 ? 'demo_trip_live_01' : i === 1 ? 'demo_trip_live_02' : null,
          lastUpdated: nowIso,
          lastUpdatedMs: nowMs,
          updatedBy: actorUid,
          updatedAt: nowTs,
          isActive: true,
          isDeleted: false,
        },
      });
    }
  }

  // 10 Guards
  const guardNames = [
    'Bhimsen Rao', 'Raghavendra K', 'Mohan Singh', 'Suresh Babu', 'Dilip Kumar',
    'Narayana Swamy', 'Raju Gowda', 'Balaji M', 'Shiva Prasad', 'Kishore Nayak',
  ];
  const guardOps = guardNames.map((name, i) => {
    const idx = String(i + 1).padStart(2, '0');
    const owner = ownerConfigs[i % 2];
    const isCompliant = i < 9;
    return {
      path: ['guards', `demo_grd_${idx}`] as [string, string],
      data: {
        id: `demo_grd_${idx}`,
        name,
        phone: `+91988002${String(1 + i).padStart(4, '0')}`,
        gender: 'Male',
        idProofType: 'Aadhaar',
        idProofNumber: `XXXX-XXXX-${4000 + i}`,
        suppliedBy: 'Vendor',
        supplierId: owner.ownerVendorId,
        supplierName: owner.ownerVendorId === vndApex ? 'Apex Mobility' : 'Metro Cabs',
        parentVendorId: null,
        assignedClientIds: [clientId],
        status: 'Active',
        complianceStatus: isCompliant ? 'Compliant' : 'Pending Compliance',
        allocatable: isCompliant,
        notes: 'Night shift escort certified',
        ...audit,
      },
    };
  });

  await commitChunks([...vehicleOps, ...driverOps, ...guardOps]);
  await commitChunks(docCreateOps);
  await commitChunks(docStatusOps);
  await commitChunks(cabStatusOps);

  // ---------------------------------------------------------------------------
  // 5. 80 EMPLOYEES across 5 zones, 2 sites, 3 shifts
  // ---------------------------------------------------------------------------
  report('Creating 80 employees & roster constraints…', 62);

  const firstNamesM = ['Aarav', 'Rohan', 'Aditya', 'Siddharth', 'Kiran', 'Nikhil', 'Pranav', 'Vivek', 'Rahul', 'Akash'];
  const firstNamesF = ['Priya', 'Sneha', 'Meera', 'Anjali', 'Kavya', 'Divya', 'Pooja', 'Neha', 'Ritu', 'Shruti'];
  const lastNames = ['Sharma', 'Iyer', 'Patel', 'Reddy', 'Nair', 'Gupta', 'Rao', 'Kulkarni', 'Verma', 'Joshi'];

  const employeeOps = Array.from({ length: 80 }, (_, i) => {
    const idx = String(i + 1).padStart(3, '0');
    const isFemale = i % 2 === 1;
    const fName = isFemale
      ? firstNamesF[Math.floor(i / 2) % firstNamesF.length]
      : firstNamesM[Math.floor(i / 2) % firstNamesM.length];
    const lName = lastNames[i % lastNames.length];
    const z = zones[i % zones.length];
    const sh = shifts[i % shifts.length];
    const site = sites[i % sites.length];
    const latOffset = ((i % 7) - 3) * 0.0045;
    const lngOffset = ((i % 5) - 2) * 0.0045;
    return {
      path: ['employees', `demo_emp_${idx}`] as [string, string],
      data: {
        id: `demo_emp_${idx}`,
        employeeId: `NX${1001 + i}`,
        name: `${fName} ${lName}`,
        gender: isFemale ? 'Female' : 'Male',
        phone: `+91990003${String(100 + i).padStart(4, '0')}`,
        email: `emp${idx}@nexatech-demo.in`,
        clientId,
        department: ['Engineering', 'Operations', 'Analytics', 'Finance', 'Support'][i % 5],
        siteId: site.id,
        homeAddress: `${z.areas[i % z.areas.length]}, ${z.name}, ${loc.label} ${z.pincodes[0]} (SAMPLE ONLY)`,
        pincode: z.pincodes[0],
        lat: Number((z.lat + latOffset).toFixed(6)),
        lng: Number((z.lng + lngOffset).toFixed(6)),
        zoneId: z.id,
        defaultShiftId: sh.id,
        pickupPoint: `${z.areas[i % z.areas.length]} Main Stop`,
        preferredDropPoint: `${z.areas[i % z.areas.length]} Gate`,
        specialNeeds: false,
        escortRequired: isFemale && sh.nightFlag,
        preferredLanguage: i % 3 === 0 ? 'hi' : 'en',
        doNotMessage: false,
        status: 'Active',
        ...audit,
      },
    };
  });

  const rosterConfigData = {
    ...buildDefaultRosterConfig(clientId),
    id: clientId,
    clientId,
    ...audit,
  };

  await commitChunks([
    ...employeeOps,
    { path: ['rosterConfigs', clientId], data: rosterConfigData },
  ]);

  // ---------------------------------------------------------------------------
  // 6. ROSTER (with guard route + deliberate shortfall), TRIPS, WORKED EXAMPLE
  // ---------------------------------------------------------------------------
  report('Creating sample roster (with cab shortfall), guard route & trips…', 76);

  const mkStop = (
    seq: number,
    empIdx: number,
    plannedTime: string,
    zoneId: string,
    zoneName: string,
    boardingStatus: 'Pending' | 'Boarded' | 'Dropped' | 'No-show' = 'Pending'
  ) => {
    const idx = String(empIdx + 1).padStart(3, '0');
    const isFemale = empIdx % 2 === 1;
    const z = zones.find((zz) => zz.id === zoneId) ?? zones[0];
    return {
      sequence: seq,
      employeeDocId: `demo_emp_${idx}`,
      employeeId: `NX${1001 + empIdx}`,
      employeeName: `${isFemale ? firstNamesF[Math.floor(empIdx / 2) % firstNamesF.length] : firstNamesM[Math.floor(empIdx / 2) % firstNamesM.length]} ${lastNames[empIdx % lastNames.length]}`,
      gender: isFemale ? 'Female' : 'Male',
      phone: `+91990003${String(100 + empIdx).padStart(4, '0')}`,
      address: `${z.areas[empIdx % z.areas.length]}, ${z.name}, ${loc.label}`,
      zoneId: z.id,
      zoneName,
      lat: Number((z.lat + ((empIdx % 5) - 2) * 0.003).toFixed(6)),
      lng: Number((z.lng + ((empIdx % 4) - 2) * 0.003).toFixed(6)),
      plannedTime,
      distanceFromPrevKm: seq === 1 ? 6 : 2.5,
      travelMinFromPrev: seq === 1 ? 15 : 8,
      detourKm: 1.2,
      detourMin: 4,
      directKmToSite: 14,
      directMinToSite: 32,
      escortRequired: isFemale,
      specialNeeds: false,
      boardingStatus,
      dropped: boardingStatus === 'Dropped',
    };
  };

  // Sample Roster with DELIBERATE CAB SHORTFALL (2 unassigned employees) + Guard Route
  const rosterId = 'demo_roster_today';
  const rosterRoutes = [
    {
      id: 'demo_route_01',
      code: 'NX-Z4-N01',
      zoneIds: ['demo_zone_4', 'demo_zone_3'],
      primaryZoneId: 'demo_zone_4',
      vehicleTypeId: 'demo_vt_sedan',
      vehicleTypeName: 'Sedan (4-Seater)',
      usableSeats: 4,
      stops: [
        mkStop(1, 3, '22:45', 'demo_zone_4', zones[3].name, 'Dropped'),
        mkStop(2, 7, '23:05', 'demo_zone_3', zones[2].name, 'Dropped'),
      ],
      totalKm: 24.5,
      totalDurationMin: 55,
      seatsUsed: 2,
      escortNeeded: true,
      nightShift: true,
      safetyWarnings: ['Night shift female passenger — guard required'],
      locked: false,
      vendorId: vndApex,
      subVendorId: svndZenith,
      vehicleId: 'demo_veh_01',
      vehicleRegNo: `${rto}AB1001`,
      driverId: 'demo_drv_01',
      driverName: 'Rajesh Kumar',
      driverPhone: DEMO_DRIVER_LOGIN.phone,
      allocationStatus: 'Driver Assigned',
      isClubbed: true,
      clubGroupId: 'demo_club_01',
      originalZoneIds: ['demo_zone_4', 'demo_zone_3'],
      guard: {
        required: true,
        guardId: 'demo_grd_01',
        guardName: 'Bhimsen Rao',
        guardPhone: '+919880020001',
        suppliedBy: 'Vendor',
        supplierId: vndApex,
        boarded: true,
        boardedAt: nowIso,
        chargeable: true,
      },
    },
    {
      id: 'demo_route_02',
      code: 'NX-Z2-N02',
      zoneIds: ['demo_zone_2'],
      primaryZoneId: 'demo_zone_2',
      vehicleTypeId: 'demo_vt_sedan',
      vehicleTypeName: 'Sedan (4-Seater)',
      usableSeats: 4,
      stops: [mkStop(1, 1, '22:40', 'demo_zone_2', zones[1].name, 'Pending')],
      totalKm: 11.2,
      totalDurationMin: 28,
      seatsUsed: 1,
      escortNeeded: false,
      nightShift: true,
      safetyWarnings: [],
      locked: false,
      vendorId: null,
      subVendorId: null,
      vehicleId: null,
      vehicleRegNo: null,
      driverId: null,
      driverName: null,
      driverPhone: null,
      allocationStatus: 'Pending',
      isClubbed: false,
      clubGroupId: null,
      originalZoneIds: ['demo_zone_2'],
    },
    {
      id: 'demo_route_03',
      code: 'NX-Z1-N03',
      zoneIds: ['demo_zone_1'],
      primaryZoneId: 'demo_zone_1',
      vehicleTypeId: 'demo_vt_hatch',
      vehicleTypeName: 'Hatchback (4-Seater)',
      usableSeats: 3,
      stops: [mkStop(1, 5, '22:45', 'demo_zone_1', zones[0].name, 'Pending')],
      totalKm: 10.4,
      totalDurationMin: 25,
      seatsUsed: 1,
      escortNeeded: false,
      nightShift: true,
      safetyWarnings: [],
      locked: false,
      vendorId: null,
      subVendorId: null,
      vehicleId: null,
      vehicleRegNo: null,
      driverId: null,
      driverName: null,
      driverPhone: null,
      allocationStatus: 'Pending',
      isClubbed: false,
      clubGroupId: null,
      originalZoneIds: ['demo_zone_1'],
    },
  ];

  // Worked billing trip (Completed, GPS-verified, Guard boarded, Clubbed, Sub-vendor executed)
  const workedTrip = {
    id: 'demo_trip_worked',
    rosterId,
    routeId: 'demo_route_01',
    routeCode: 'NX-Z4-N01',
    source: 'ROSTER',
    clientId,
    siteId: 'demo_site_campus_a',
    shiftId: 'demo_shift_night',
    date: todayIso,
    direction: 'DROP',
    shiftTime: '22:30',
    nightShift: true,
    vehicleTypeId: 'demo_vt_sedan',
    vehicleTypeName: 'Sedan (4-Seater)',
    vendorId: vndApex,
    subVendorId: svndZenith,
    vehicleId: 'demo_veh_01',
    vehicleRegNo: `${rto}AB1001`,
    driverId: 'demo_drv_01',
    driverName: 'Rajesh Kumar',
    driverPhone: DEMO_DRIVER_LOGIN.phone,
    escortNeeded: true,
    escortVerified: true,
    guardId: 'demo_grd_01',
    guard: {
      required: true,
      guardId: 'demo_grd_01',
      guardName: 'Bhimsen Rao',
      guardPhone: '+919880020001',
      suppliedBy: 'Vendor',
      supplierId: vndApex,
      boarded: true,
      boardedAt: nowIso,
      chargeable: true,
    },
    isClubbed: true,
    clubGroupId: 'demo_club_01',
    originalZoneIds: ['demo_zone_4', 'demo_zone_3'],
    stops: [
      mkStop(1, 3, '22:45', 'demo_zone_4', zones[3].name, 'Dropped'),
      mkStop(2, 7, '23:05', 'demo_zone_3', zones[2].name, 'Dropped'),
    ],
    employeeIds: ['demo_emp_004', 'demo_emp_008'],
    totalKm: 24.5,
    actualKm: 25.1,
    totalDurationMin: 55,
    actualDurationMin: 58,
    seatsUsed: 2,
    status: 'Completed',
    dispatchStatus: 'COMPLETED',
    billingStatus: 'Billable',
    closureStatus: 'Approved',
    closure: {
      actualKm: 25.1,
      actualDurationMin: 58,
      tollAmount: 60,
      parkingAmount: 40,
      waitingMinutes: 30,
      penaltyAmount: 0,
      remarks: 'Demo worked billing trip with guard & waiting verified',
    },
    gpsStats: {
      gpsKm: 24.9,
      trackPointCount: 8,
      verified: true,
      variancePct: 0.8,
      overspeedCount: 0,
      deviationCount: 0,
    },
    rateSnapshot: {
      clientRateCardId: 'demo_rc_client',
      vendorRateCardId: 'demo_rc_vendor',
      subVendorRateCardId: 'demo_rc_subvendor',
      zoneId: 'demo_zone_4',
      vehicleTypeId: 'demo_vt_sedan',
      tripType: 'DROP',
      shiftType: 'NIGHT',
      clientBaseRate: 950,
      clientGuardAmount: 250,
      clientNightAmount: 150,
      clientWaitingAmount: 40,
      clientTollAmount: 60,
      clientParkingAmount: 40,
      clientPenaltyAmount: 0,
      clientTotalBillable: 1490,
      vendorBaseRate: 760,
      vendorGuardAmount: 180,
      vendorNightAmount: 110,
      vendorWaitingAmount: 30,
      vendorTollAmount: 60,
      vendorParkingAmount: 40,
      vendorPenaltyAmount: 0,
      vendorTotalPayable: 1180,
      subVendorBaseRate: 640,
      subVendorGuardAmount: 140,
      subVendorNightAmount: 90,
      subVendorWaitingAmount: 25,
      subVendorTollAmount: 60,
      subVendorParkingAmount: 40,
      subVendorPenaltyAmount: 0,
      subVendorTotalPayable: 995,
      clientMargin: 310,
      vendorSubMargin: 185,
      clientRateMissing: false,
      vendorRateMissing: false,
      subVendorRateMissing: false,
      lockedAt: nowIso,
      lockedBy: actorUid,
    },
    ...audit,
  };

  // Live trip #1 assigned to TEST DRIVER demo_drv_01
  const liveTrip1 = {
    id: 'demo_trip_live_01',
    rosterId,
    routeId: 'demo_route_live_01',
    routeCode: 'NX-Z2-L01',
    source: 'ROSTER',
    clientId,
    siteId: 'demo_site_campus_a',
    shiftId: 'demo_shift_morn',
    date: todayIso,
    direction: 'PICKUP',
    shiftTime: '09:00',
    nightShift: false,
    vehicleTypeId: 'demo_vt_sedan',
    vehicleTypeName: 'Sedan (4-Seater)',
    vendorId: vndApex,
    subVendorId: svndZenith,
    vehicleId: 'demo_veh_01',
    vehicleRegNo: `${rto}AB1001`,
    driverId: 'demo_drv_01',
    driverName: 'Rajesh Kumar',
    driverPhone: DEMO_DRIVER_LOGIN.phone,
    escortNeeded: false,
    stops: [
      mkStop(1, 0, '08:10', 'demo_zone_1', zones[0].name, 'Boarded'),
      mkStop(2, 1, '08:30', 'demo_zone_2', zones[1].name, 'Pending'),
    ],
    employeeIds: ['demo_emp_001', 'demo_emp_002'],
    totalKm: 13.8,
    totalDurationMin: 36,
    seatsUsed: 2,
    status: 'In Progress',
    dispatchStatus: 'ACTIVE',
    startedAt: nowIso,
    startedBy: actorUid,
    billingStatus: 'Pending',
    closureStatus: 'Open',
    ...audit,
  };

  // Live trip #2
  const liveTrip2 = {
    id: 'demo_trip_live_02',
    rosterId,
    routeId: 'demo_route_live_02',
    routeCode: 'NX-Z5-L02',
    source: 'ROSTER',
    clientId,
    siteId: 'demo_site_campus_b',
    shiftId: 'demo_shift_morn',
    date: todayIso,
    direction: 'PICKUP',
    shiftTime: '09:00',
    nightShift: false,
    vehicleTypeId: 'demo_vt_sedan',
    vehicleTypeName: 'Sedan (4-Seater)',
    vendorId: vndMetro,
    subVendorId: svndHorizon,
    vehicleId: 'demo_veh_02',
    vehicleRegNo: `${rto}AB1002`,
    driverId: 'demo_drv_02',
    driverName: 'Vikram Singh',
    driverPhone: '+919800010002',
    escortNeeded: false,
    stops: [
      mkStop(1, 4, '08:05', 'demo_zone_5', zones[4].name, 'Boarded'),
      mkStop(2, 9, '08:35', 'demo_zone_1', zones[0].name, 'Pending'),
    ],
    employeeIds: ['demo_emp_005', 'demo_emp_010'],
    totalKm: 21.4,
    totalDurationMin: 48,
    seatsUsed: 2,
    status: 'In Progress',
    dispatchStatus: 'ACTIVE',
    startedAt: nowIso,
    startedBy: actorUid,
    billingStatus: 'Pending',
    closureStatus: 'Open',
    ...audit,
  };

  // Denied trip replaced by external taxi
  const deniedTrip = {
    id: 'demo_trip_denied_01',
    rosterId,
    routeId: 'demo_route_denied_01',
    routeCode: 'NX-Z3-T01',
    source: 'ROSTER',
    clientId,
    siteId: 'demo_site_campus_a',
    shiftId: 'demo_shift_eve',
    date: todayIso,
    direction: 'DROP',
    shiftTime: '18:00',
    nightShift: false,
    vehicleTypeId: 'demo_vt_sedan',
    vehicleTypeName: 'Sedan (4-Seater)',
    vendorId: vndApex,
    subVendorId: null,
    vehicleId: 'demo_veh_05',
    vehicleRegNo: `${rto}AB1005`,
    driverId: 'demo_drv_05',
    driverName: 'Karthik Rao',
    driverPhone: '+919800010005',
    escortNeeded: false,
    stops: [mkStop(1, 2, '18:15', 'demo_zone_3', zones[2].name, 'Pending')],
    employeeIds: ['demo_emp_003'],
    totalKm: 9.2,
    totalDurationMin: 24,
    seatsUsed: 1,
    status: 'Taxi Deployed',
    dispatchStatus: 'ACTIVE',
    taxiDetails: {
      isExternalTaxi: true,
      taxiDeploymentId: 'demo_tdep_01',
      supplierId: 'demo_tsup_fastcab',
      supplierName: 'FastCab Replacement Services',
      cabRegNo: `${rto}TX9988`,
      driverName: 'Ramesh Babu',
      driverPhone: '+919711099887',
      vehicleTypeId: 'demo_vt_sedan',
      vehicleTypeName: 'Sedan (4-Seater)',
      reason: 'CAB_DENIED',
      fixedAmount: 1100,
      deductionAmount: 1100,
      deductionId: 'demo_ded_01',
      originalTripPayableMode: 'NOT_PAYABLE',
      gpsExempt: true,
      deployedAt: nowIso,
      deployedBy: actorUid,
      notes: 'Original cab denied trip at 17:40 — replacement taxi deployed',
    },
    billingStatus: 'Pending',
    closureStatus: 'Open',
    ...audit,
  };

  await commitChunks([
    {
      path: ['rosters', rosterId],
      data: {
        id: rosterId,
        clientId,
        siteId: 'demo_site_campus_a',
        shiftId: 'demo_shift_night',
        date: todayIso,
        direction: 'DROP',
        title: `NexaTech Night Roster (${todayIso}) — Cab Shortfall Demo`,
        status: 'Routes Generated',
        employeeSource: 'MASTER',
        manualEmployeeIds: [],
        removedEmployeeIds: [],
        routes: rosterRoutes,
        assignedVendorIds: [vndApex, svndZenith],
        shortfallSummary: {
          unassignedEmployeeIds: ['demo_emp_015', 'demo_emp_020'],
          totalShortfall: 2,
          suggestions: [
            `Deliberate cab shortfall for testing: click Auto Club Routes to merge ${zones[1].name} (1 emp) and ${zones[0].name} (1 emp) into a single Sedan.`,
            'Route NX-Z4-N01 includes a boarded night-shift guard (Bhimsen Rao).',
          ],
        },
        guardSummary: {
          requiredRoutes: 1,
          assignedRoutes: 1,
          missingRoutes: 0,
        },
        ...audit,
      },
    },
    { path: ['trips', workedTrip.id], data: workedTrip },
    { path: ['trips', liveTrip1.id], data: liveTrip1 },
    { path: ['trips', liveTrip2.id], data: liveTrip2 },
    { path: ['trips', deniedTrip.id], data: deniedTrip },
  ]);

  // ---------------------------------------------------------------------------
  // 7. TAXI SUPPLIER, DEPLOYMENT, CAB DEDUCTION, FREE CAB EVENT
  // ---------------------------------------------------------------------------
  report('Seeding taxi replacement, deduction, templates & live GPS routes…', 88);

  await commitChunks([
    {
      path: ['taxiSuppliers', 'demo_tsup_fastcab'],
      data: {
        id: 'demo_tsup_fastcab',
        name: 'FastCab Replacement Services',
        contactPerson: 'Dinesh Kulkarni',
        phone: '+919740099000',
        email: 'booking@fastcab-demo.in',
        defaultBaseRate: 1100,
        notes: '24x7 emergency backup sedans',
        status: 'active',
        ...audit,
      },
    },
    {
      path: ['taxiDeployments', 'demo_tdep_01'],
      data: {
        id: 'demo_tdep_01',
        tripIds: [deniedTrip.id],
        primaryTripId: deniedTrip.id,
        routeCodes: ['NX-Z3-T01'],
        date: todayIso,
        billingMonth,
        clientId,
        siteId: 'demo_site_campus_a',
        shiftId: 'demo_shift_eve',
        reason: 'CAB_DENIED',
        reasonLabel: 'Cab Denied Pickup',
        delayMinutes: 20,
        originalVehicleId: 'demo_veh_05',
        originalVehicleRegNo: `${rto}AB1005`,
        originalDriverId: 'demo_drv_05',
        originalDriverName: 'Karthik Rao',
        originalVendorId: vndApex,
        originalSubVendorId: null,
        ownerPartyId: vndApex,
        ownerPartyLevel: 'vendor',
        parentVendorId: null,
        employeeNames: ['Siddharth Patel'],
        employeeCount: 1,
        supplierId: 'demo_tsup_fastcab',
        supplierName: 'FastCab Replacement Services',
        taxiRegNo: `${rto}TX9988`,
        taxiDriverName: 'Ramesh Babu',
        taxiDriverPhone: '+919711099887',
        taxiVehicleTypeId: 'demo_vt_sedan',
        taxiVehicleTypeName: 'Sedan (4-Seater)',
        taxiAmount: 1100,
        deductionAmount: 1100,
        remarks: 'Driver declined drop 20 min before shift end; replacement taxi arranged.',
        originalTripPayableMode: 'NOT_PAYABLE',
        deductionId: 'demo_ded_01',
        deployedBy: actorUid,
        deployedByName: actor.name || 'Demo Admin',
        deployedAt: nowIso,
        ...audit,
      },
    },
    {
      path: ['cabDeductions', 'demo_ded_01'],
      data: {
        id: 'demo_ded_01',
        deploymentId: 'demo_tdep_01',
        tripIds: [deniedTrip.id],
        primaryTripId: deniedTrip.id,
        routeCodes: ['NX-Z3-T01'],
        date: todayIso,
        billingMonth,
        clientId,
        vehicleId: 'demo_veh_05',
        vehicleRegNo: `${rto}AB1005`,
        driverId: 'demo_drv_05',
        driverName: 'Karthik Rao',
        vendorId: vndApex,
        subVendorId: null,
        ownerPartyId: vndApex,
        ownerPartyLevel: 'vendor',
        parentVendorId: null,
        supplierId: 'demo_tsup_fastcab',
        supplierName: 'FastCab Replacement Services',
        taxiRegNo: `${rto}TX9988`,
        reason: 'CAB_DENIED',
        reasonLabel: 'Cab Denied Pickup',
        taxiCost: 1100,
        amount: 1100,
        originalDeductionAmount: 1100,
        remarks: `Deducted against ${rto}AB1005 for replacement taxi deployment.`,
        status: 'Approved',
        autoApproved: false,
        approvedBy: actorUid,
        approvedByName: actor.name || 'Demo Admin',
        approvedAt: nowIso,
        ...audit,
      },
    },
    {
      path: ['freeCabEvents', 'demo_fce_01'],
      data: {
        id: 'demo_fce_01',
        vehicleId: 'demo_veh_03',
        regNo: `${rto}AB1003`,
        vehicleTypeId: 'demo_vt_hatch',
        vehicleTypeName: 'Hatchback (4-Seater)',
        driverId: 'demo_drv_03',
        driverName: 'Manjunath Reddy',
        driverPhone: '+919800010003',
        vendorId: vndApex,
        subVendorId: svndZenith,
        clientIds: [clientId],
        lastTripId: workedTrip.id,
        lat: zones[2].lat,
        lng: zones[2].lng,
        address: `${zones[2].areas[0]}, ${loc.label}`,
        freeAt: nowIso,
        freeAtMs: nowMs,
        acknowledged: false,
        escalationLevel: 0,
        idleMinutes: 4,
        active: true,
        ...audit,
      },
    },
  ]);

  // ---------------------------------------------------------------------------
  // 8. MESSAGE TEMPLATES (EN + HI) & SAMPLE SEND QUEUE
  // ---------------------------------------------------------------------------
  const templates = [
    {
      id: 'demo_tpl_drv_en',
      clientId: 'ALL',
      messageType: 'DRIVER_ROSTER',
      language: 'en',
      name: 'Driver Roster Dispatch (English)',
      body: 'Hello {{driverName}}, Trip {{routeCode}} assigned for {{date}} at {{plannedTime}}. Cab: {{cabRegNo}}. First stop: {{firstStop}}. Please confirm in Driver App.',
      isDefault: true,
    },
    {
      id: 'demo_tpl_drv_hi',
      clientId: 'ALL',
      messageType: 'DRIVER_ROSTER',
      language: 'hi',
      name: 'Driver Roster Dispatch (Hindi)',
      body: 'नमस्ते {{driverName}}, आपकी ट्रिप {{routeCode}} ({{date}}, {{plannedTime}}) तय हो गई है। गाड़ी: {{cabRegNo}}। पहला स्टॉप: {{firstStop}}। कृपया Driver App में स्वीकार करें।',
      isDefault: false,
    },
    {
      id: 'demo_tpl_emp_en',
      clientId: 'ALL',
      messageType: 'EMP_BOOKING',
      language: 'en',
      name: 'Employee Cab Details (English)',
      body: 'Hi {{employeeName}}, your cab {{cabRegNo}} driven by {{driverName}} ({{driverPhone}}) is scheduled at {{plannedTime}}. Live link: {{trackingUrl}}',
      isDefault: true,
    },
    {
      id: 'demo_tpl_emp_hi',
      clientId: 'ALL',
      messageType: 'EMP_BOOKING',
      language: 'hi',
      name: 'Employee Cab Details (Hindi)',
      body: 'नमस्ते {{employeeName}}, आपकी कैब {{cabRegNo}} (ड्राइवर: {{driverName}}, {{driverPhone}}) {{plannedTime}} पर पहुँचेगी। लाइव ट्रैक करें: {{trackingUrl}}',
      isDefault: false,
    },
  ];

  const sampleMessages = [
    {
      id: 'demo_msg_drv_01',
      tripId: liveTrip1.id,
      rosterId,
      clientId,
      siteId: 'demo_site_campus_a',
      shiftId: 'demo_shift_morn',
      vendorId: vndApex,
      subVendorId: svndZenith,
      date: todayIso,
      routeCode: liveTrip1.routeCode,
      messageType: 'DRIVER_ROSTER',
      trigger: 'ROSTER_PUBLISHED',
      recipientType: 'DRIVER',
      recipientId: 'demo_drv_01',
      recipientName: 'Rajesh Kumar',
      phone: DEMO_DRIVER_LOGIN.phone,
      phoneValid: true,
      language: 'en',
      channel: 'whatsapp',
      templateId: 'demo_tpl_drv_en',
      finalText: `Hello Rajesh Kumar, Trip NX-Z2-L01 assigned for ${todayIso} at 08:10. Cab: ${rto}AB1001. First stop: ${zones[0].areas[0]}. Please confirm in Driver App.`,
      status: 'Prepared',
      readByRecipient: false,
      plannedTime: '08:10',
    },
    {
      id: 'demo_msg_emp_01',
      tripId: liveTrip1.id,
      rosterId,
      clientId,
      siteId: 'demo_site_campus_a',
      shiftId: 'demo_shift_morn',
      vendorId: vndApex,
      subVendorId: svndZenith,
      date: todayIso,
      routeCode: liveTrip1.routeCode,
      messageType: 'EMP_BOOKING',
      trigger: 'DRIVER_ASSIGNED',
      recipientType: 'EMPLOYEE',
      recipientId: 'demo_emp_001',
      recipientName: 'Aarav Sharma',
      phone: '+919900030100',
      phoneValid: true,
      email: 'emp001@nexatech-demo.in',
      language: 'en',
      channel: 'whatsapp',
      templateId: 'demo_tpl_emp_en',
      finalText: `Hi Aarav Sharma, your cab ${rto}AB1001 driven by Rajesh Kumar (${DEMO_DRIVER_LOGIN.phone}) is scheduled at 08:10.`,
      status: 'Prepared',
      readByRecipient: false,
      plannedTime: '08:10',
    },
    {
      id: 'demo_msg_emp_02',
      tripId: liveTrip1.id,
      rosterId,
      clientId,
      siteId: 'demo_site_campus_a',
      shiftId: 'demo_shift_morn',
      vendorId: vndApex,
      subVendorId: svndZenith,
      date: todayIso,
      routeCode: liveTrip1.routeCode,
      messageType: 'EMP_BOOKING',
      trigger: 'DRIVER_ASSIGNED',
      recipientType: 'EMPLOYEE',
      recipientId: 'demo_emp_002',
      recipientName: 'Priya Iyer',
      phone: '+919900030101',
      phoneValid: true,
      email: 'emp002@nexatech-demo.in',
      language: 'hi',
      channel: 'whatsapp',
      templateId: 'demo_tpl_emp_hi',
      finalText: `नमस्ते Priya Iyer, आपकी कैब ${rto}AB1001 (ड्राइवर: Rajesh Kumar, ${DEMO_DRIVER_LOGIN.phone}) 08:30 पर पहुँचेगी।`,
      status: 'Prepared',
      readByRecipient: false,
      plannedTime: '08:30',
    },
  ];

  // ---------------------------------------------------------------------------
  // 9. SAMPLE GPS ROUTES (liveLocations + trackPoints chunks for Simulate GPS)
  // ---------------------------------------------------------------------------
  const buildGpsPoints = (coords: Array<[number, number]>, startMs: number) =>
    coords.map(([lat, lng], idx) => ({
      lat,
      lng,
      speedKmph: 28 + (idx % 3) * 8,
      heading: 120,
      accuracyM: 8,
      batteryPct: 86 - idx,
      timestamp: new Date(startMs + idx * 60000).toISOString(),
      epochMs: startMs + idx * 60000,
    }));

  const interpCoords = (
    from: { lat: number; lng: number },
    mid: { lat: number; lng: number },
    to: { lat: number; lng: number }
  ): Array<[number, number]> => [
    [Number(from.lat.toFixed(5)), Number(from.lng.toFixed(5))],
    [Number(((from.lat + mid.lat) / 2).toFixed(5)), Number(((from.lng + mid.lng) / 2).toFixed(5))],
    [Number(mid.lat.toFixed(5)), Number(mid.lng.toFixed(5))],
    [Number(((mid.lat + to.lat) / 2).toFixed(5)), Number(((mid.lng + to.lng) / 2).toFixed(5))],
    [Number(to.lat.toFixed(5)), Number(to.lng.toFixed(5))],
  ];

  const route1Coords = interpCoords(zones[0], zones[1], sites[0]);
  const route2Coords = interpCoords(zones[4], zones[0], sites[1]);

  await commitChunks([
    ...templates.map((t) => ({
      path: ['messageTemplates', t.id] as [string, string],
      data: { ...t, ...audit },
    })),
    ...sampleMessages.map((m) => ({
      path: ['messages', m.id] as [string, string],
      data: { ...m, ...audit },
    })),
    {
      path: ['liveLocations', 'demo_veh_01'],
      data: {
        id: 'demo_veh_01',
        vehicleId: 'demo_veh_01',
        vehicleRegNo: `${rto}AB1001`,
        tripId: liveTrip1.id,
        routeCode: liveTrip1.routeCode,
        driverId: 'demo_drv_01',
        driverName: 'Rajesh Kumar',
        clientId,
        siteId: 'demo_site_campus_a',
        shiftId: 'demo_shift_morn',
        ownerVendorId: svndZenith,
        parentVendorId: vndApex,
        lat: route1Coords[2][0],
        lng: route1Coords[2][1],
        speedKmph: 36,
        heading: 135,
        accuracyM: 9,
        batteryPct: 84,
        timestamp: nowIso,
        updatedAtEpochMs: nowMs,
        status: 'On time',
        activeTrip: true,
        nextStopLabel: zones[1].areas[0],
        etaMin: 9,
        delayMin: 0,
        updatedBy: actorUid,
        updatedAt: nowTs,
      },
    },
    {
      path: ['liveLocations', 'demo_veh_02'],
      data: {
        id: 'demo_veh_02',
        vehicleId: 'demo_veh_02',
        vehicleRegNo: `${rto}AB1002`,
        tripId: liveTrip2.id,
        routeCode: liveTrip2.routeCode,
        driverId: 'demo_drv_02',
        driverName: 'Vikram Singh',
        clientId,
        siteId: 'demo_site_campus_b',
        shiftId: 'demo_shift_morn',
        ownerVendorId: svndHorizon,
        parentVendorId: vndMetro,
        lat: route2Coords[2][0],
        lng: route2Coords[2][1],
        speedKmph: 22,
        heading: 98,
        accuracyM: 12,
        batteryPct: 79,
        timestamp: nowIso,
        updatedAtEpochMs: nowMs,
        status: 'Delayed',
        activeTrip: true,
        nextStopLabel: zones[0].areas[0],
        etaMin: 16,
        delayMin: 12,
        updatedBy: actorUid,
        updatedAt: nowTs,
      },
    },
    {
      path: ['trackPoints', 'demo_trip_live_01_c1'],
      data: {
        id: 'demo_trip_live_01_c1',
        tripId: liveTrip1.id,
        vehicleId: 'demo_veh_01',
        driverId: 'demo_drv_01',
        clientId,
        ownerVendorId: svndZenith,
        parentVendorId: vndApex,
        seq: 1,
        startTime: new Date(nowMs - 6 * 60000).toISOString(),
        endTime: nowIso,
        pointCount: route1Coords.length,
        expiresAtMs,
        points: buildGpsPoints(route1Coords, nowMs - 6 * 60000),
        ...audit,
      },
    },
    {
      path: ['trackPoints', 'demo_trip_live_02_c1'],
      data: {
        id: 'demo_trip_live_02_c1',
        tripId: liveTrip2.id,
        vehicleId: 'demo_veh_02',
        driverId: 'demo_drv_02',
        clientId,
        ownerVendorId: svndHorizon,
        parentVendorId: vndMetro,
        seq: 1,
        startTime: new Date(nowMs - 5 * 60000).toISOString(),
        endTime: nowIso,
        pointCount: route2Coords.length,
        expiresAtMs,
        points: buildGpsPoints(route2Coords, nowMs - 5 * 60000),
        ...audit,
      },
    },
    {
      path: ['trackPoints', 'demo_trip_worked_c1'],
      data: {
        id: 'demo_trip_worked_c1',
        tripId: workedTrip.id,
        vehicleId: 'demo_veh_01',
        driverId: 'demo_drv_01',
        clientId,
        ownerVendorId: svndZenith,
        parentVendorId: vndApex,
        seq: 1,
        startTime: new Date(nowMs - 55 * 60000).toISOString(),
        endTime: nowIso,
        pointCount: route1Coords.length,
        expiresAtMs,
        points: buildGpsPoints(route1Coords, nowMs - 55 * 60000),
        ...audit,
      },
    },
  ]);

  await writeAuditLog({
    userId: actorUid,
    action: 'DEMO_DATA_LOADED',
    entity: 'settings',
    entityId: 'demo_seed',
    after: {
      clientId,
      vehicles: 30,
      drivers: 30,
      employees: 80,
      guards: 10,
      rateCards: 3,
      trips: 4,
    },
  }).catch(() => undefined);

  report('Demo dataset ready!', 100);

  return {
    clients: 1,
    sites: 2,
    zones: 5,
    shifts: 3,
    vehicleTypes: 3,
    vendors: 2,
    subVendors: 2,
    vehicles: 30,
    drivers: 30,
    expiringDocs: 4,
    employees: 80,
    guards: 10,
    rateCards: 3,
    messageTemplates: templates.length,
    sendQueueMessages: sampleMessages.length,
    rosters: 1,
    trips: 4,
    taxiDeployments: 1,
    deductions: 1,
    gpsRoutes: 3,
    driverTestLogin,
    workedTripId: workedTrip.id,
  };
}
