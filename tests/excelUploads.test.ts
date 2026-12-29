import assert from 'node:assert/strict';
import test from 'node:test';
import {
  autoMapHeaders,
  cleanCellText,
  cleanPincode,
  detectHeaderRow,
  extractPincodesFromCell,
  extractRowsFromMatrix,
  normalizeHeaderKey,
  PINCODE_ZONE_HEADER_FIELDS,
} from '../src/lib/excel';
import { LOCATION_DEFAULTS, resolveNcrStandardZone } from '../src/lib/locationDefaults';
import { planPincodeZoneMapping } from '../src/services/masters.service';
import { terminate } from 'firebase/firestore';
import { db } from '../src/config/firebase';
import { after } from 'node:test';

after(async () => {
  await terminate(db);
});

test('normalizeHeaderKey ignores case, spaces, dots, underscores, hyphens', () => {
  assert.equal(normalizeHeaderKey('Pin_Code.'), 'pincode');
  assert.equal(normalizeHeaderKey('  CLIENT-CODE  '), 'clientcode');
  assert.equal(normalizeHeaderKey('\uFEFFZone.ID'), 'zoneid');
});

test('cleanCellText trims, collapses spaces, and converts numeric pincodes cleanly', () => {
  assert.equal(cleanCellText(110075), '110075');
  assert.equal(cleanCellText('110075.0'), '110075');
  assert.equal(cleanCellText('  Dwarka   Sector 10  '), 'Dwarka Sector 10');
});

test('cleanPincode validates 6-digit Indian pincodes and handles float, scientific, apostrophe, and hyphen formats', () => {
  assert.deepEqual(cleanPincode(110075), { value: '110075', valid: true });
  assert.deepEqual(cleanPincode('122002.0'), { value: '122002', valid: true });
  assert.deepEqual(cleanPincode('1.21001e+5'), { value: '121001', valid: true });
  assert.deepEqual(cleanPincode("'201310"), { value: '201310', valid: true });
  assert.deepEqual(cleanPincode('110-075'), { value: '110075', valid: true });
  assert.deepEqual(cleanPincode('122 002'), { value: '122002', valid: true });
  assert.equal(cleanPincode('12345').valid, false);
  assert.equal(cleanPincode('000000').valid, false);
  assert.equal(cleanPincode('011001').valid, false);
  assert.equal(cleanPincode('ABC123').valid, false);
  assert.equal(cleanPincode('').valid, false);
});

test('detectHeaderRow skips title rows and finds first row with >=2 known headers', () => {
  const matrix = [
    ['Delhi NCR Full Pincode Directory'],
    ['Generated for FleetOps ETMS — 2026'],
    [],
    ['Client-Code', 'Billing Zone', 'Post Office', 'District', 'PIN', 'State'],
    ['TECH01', 'Dwarka', 'Dwarka Sec 10', 'Delhi', 110075, 'Delhi'],
  ];
  const headerIdx = detectHeaderRow(matrix, PINCODE_ZONE_HEADER_FIELDS);
  assert.equal(headerIdx, 3);

  const { headers, rows } = extractRowsFromMatrix(matrix, headerIdx);
  const mapped = autoMapHeaders(headers, PINCODE_ZONE_HEADER_FIELDS);
  assert.equal(mapped.clientCode, 'Client-Code');
  assert.equal(mapped.zoneName, 'Billing Zone');
  assert.equal(mapped.area, 'Post Office');
  assert.equal(mapped.city, 'District');
  assert.equal(mapped.pincode, 'PIN');
  assert.equal(mapped.state, 'State');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].rowNumber, 5);
});

test('autoMapHeaders recognizes India Post and shorthand pincode column names', () => {
  const headers = ['Short Code', 'PIN NO', 'Office Name', 'District Name', 'State Name'];
  const mapped = autoMapHeaders(headers, PINCODE_ZONE_HEADER_FIELDS);
  assert.equal(mapped.zoneCode, 'Short Code');
  assert.equal(mapped.pincode, 'PIN NO');
  assert.equal(mapped.area, 'Office Name');
  assert.equal(mapped.city, 'District Name');
  assert.equal(mapped.state, 'State Name');
});

test('extractRowsFromMatrix handles 5,000 rows cleanly with 1-based Excel line numbers', () => {
  const matrix: unknown[][] = [
    ['Client Code', 'Zone Name', 'City', 'State', 'Pincode', 'Area'],
  ];
  for (let i = 0; i < 5000; i++) {
    matrix.push(['TECH01', `NCR Zone ${i % 10}`, 'Delhi', 'Delhi', 110001 + (i % 90), `Area ${i}`]);
  }
  const { rows } = extractRowsFromMatrix(matrix, 0);
  assert.equal(rows.length, 5000);
  assert.equal(rows[0].rowNumber, 2);
  assert.equal(rows[4999].rowNumber, 5001);
});

test('resolveNcrStandardZone resolves DEL, GGN, FBD, NOD, and GNOD accurately', () => {
  assert.equal(LOCATION_DEFAULTS.NOIDA.shortCode, 'NOD');
  assert.equal(resolveNcrStandardZone('Delhi')?.code, 'DEL');
  assert.equal(resolveNcrStandardZone('New Delhi')?.code, 'DEL');
  assert.equal(resolveNcrStandardZone('DEL')?.code, 'DEL');
  assert.equal(resolveNcrStandardZone('Gurgaon')?.code, 'GGN');
  assert.equal(resolveNcrStandardZone('Gurugram')?.code, 'GGN');
  assert.equal(resolveNcrStandardZone('GGN')?.code, 'GGN');
  assert.equal(resolveNcrStandardZone('Faridabad')?.code, 'FBD');
  assert.equal(resolveNcrStandardZone('FBD')?.code, 'FBD');
  assert.equal(resolveNcrStandardZone('Noida')?.code, 'NOD');
  assert.equal(resolveNcrStandardZone('NOD')?.code, 'NOD');
  assert.equal(resolveNcrStandardZone('Greater Noida')?.code, 'GNOD');
  assert.equal(resolveNcrStandardZone('Gr Noida')?.code, 'GNOD');
  assert.equal(resolveNcrStandardZone('Noida Extension')?.code, 'GNOD');
  assert.equal(resolveNcrStandardZone('GNOD')?.code, 'GNOD');
});

test('planPincodeZoneMapping auto-maps city-only Delhi NCR pincode sheet into DEL, GGN, FBD, NOD, GNOD', async () => {
  const client = {
    id: 'cli_1',
    name: 'Test Client',
    code: 'TECH01',
    status: 'active',
    isActive: true,
    isDeleted: false,
  } as never;

  const preview = await planPincodeZoneMapping({
    rows: [
      { rowNumber: 2, values: { City: 'Delhi', Pincode: "'110075", Area: 'Dwarka' } },
      { rowNumber: 3, values: { City: 'Gurgaon', Pincode: '122-002', Area: 'DLF Cyber City' } },
      { rowNumber: 4, values: { City: 'Faridabad', Pincode: '121001', Area: 'Sector 21C' } },
      { rowNumber: 5, values: { City: 'Noida', Pincode: '201309', Area: 'Sector 62' } },
      { rowNumber: 6, values: { City: 'Greater Noida', Pincode: '201310', Area: 'Pari Chowk' } },
    ],
    columnMap: { city: 'City', pincode: 'Pincode', area: 'Area' },
    mode: 'MIXED',
    groupBy: 'city',
    conflictStrategy: 'KEEP_FIRST',
    fallbackClientId: 'cli_1',
    clients: [client],
    existingZones: [],
  });

  assert.equal(preview.skippedCount, 0);
  assert.equal(preview.zonesToCreate, 5);
  assert.deepEqual(
    preview.mutations.map((m) => m.code).sort(),
    ['DEL', 'FBD', 'GGN', 'GNOD', 'NOD']
  );
  assert.equal(preview.outsideNcrCount, 0);
});

test('extractPincodesFromCell parses comma-formatted and multi-pincode cells cleanly', () => {
  assert.deepEqual(extractPincodesFromCell('110,075').validPins, ['110075']);
  assert.deepEqual(extractPincodesFromCell('110075, 110076').validPins, ['110075', '110076']);
  assert.deepEqual(extractPincodesFromCell('110075 / 110076; 110077').validPins, ['110075', '110076', '110077']);
  assert.deepEqual(extractPincodesFromCell('110075,110076').validPins, ['110075', '110076']);
  assert.deepEqual(extractPincodesFromCell('110075\n110078').validPins, ['110075', '110078']);
  assert.deepEqual(extractPincodesFromCell('110075.0').validPins, ['110075']);
  assert.deepEqual(extractPincodesFromCell('').validPins, []);
});

test('planPincodeZoneMapping handles 411 Delhi post-office rows across 53 unique pincodes and preserves all areas', async () => {
  const client = {
    id: 'cli_1',
    name: 'Test Client',
    code: 'TECH01',
    status: 'active',
    isActive: true,
    isDeleted: false,
  } as never;

  // Simulate an India Post Delhi sheet: 411 rows sharing 53 unique 6-digit pincodes,
  // with blank City/Zone columns inferred via unique NCR prefix 110 -> DEL.
  const rows = Array.from({ length: 411 }, (_, idx) => {
    const pin = String(110001 + (idx % 53));
    return {
      rowNumber: idx + 2,
      values: {
        Pincode: pin,
        'Office Name': `Delhi Post Office ${idx + 1}`,
      },
    };
  });

  const preview = await planPincodeZoneMapping({
    rows,
    columnMap: { pincode: 'Pincode', area: 'Office Name' },
    mode: 'MIXED',
    groupBy: 'city',
    conflictStrategy: 'KEEP_FIRST',
    fallbackClientId: 'cli_1',
    clients: [client],
    existingZones: [],
  });

  assert.equal(preview.skippedCount, 0);
  assert.equal(preview.pincodesToAdd, 53);
  assert.equal(preview.areasToAdd, 411);
  assert.equal(preview.duplicatePinRowCount, 411 - 53);
  assert.equal(preview.mutations.length, 1);
  assert.equal(preview.mutations[0].code, 'DEL');
  assert.equal(preview.zoneSummaries.length, 1);
  assert.equal(preview.zoneSummaries[0].rowsRead, 411);
  assert.equal(preview.zoneSummaries[0].uniquePincodesTotal, 53);
  assert.equal(preview.zoneSummaries[0].uniqueAreasTotal, 411);
  assert.equal(preview.zoneSummaries[0].duplicatePinRows, 358);
});

