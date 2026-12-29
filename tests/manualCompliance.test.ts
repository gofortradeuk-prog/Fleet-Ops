import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildManualDriverCompliancePatch,
  buildManualVehicleCompliancePatch,
  evaluateDriverCompliance,
  evaluateVehicleCompliance,
} from '../src/lib/fleetCompliance';
import type { VendorDocumentRecord } from '../src/types/vendor';

test('manualCompliant true marks vehicle Compliant and allocatable when Active, false marks Non-Compliant', () => {
  const expiredDoc: VendorDocumentRecord = {
    id: 'doc_1',
    entityType: 'vehicle',
    entityId: 'veh_1',
    docType: 'Insurance',
    status: 'Expired',
    expiryDate: '2020-01-01',
    version: 1,
    fileUrl: 'https://example.com/doc.pdf',
    fileName: 'ins.pdf',
    ownerVendorId: 'vnd_1',
    parentVendorId: null,
    isActive: true,
    isDeleted: false,
    createdBy: 'u1',
    updatedBy: 'u1',
    createdAt: null,
    updatedAt: null,
  };

  // Without manual override -> blocked by expired Insurance
  const autoEval = evaluateVehicleCompliance(
    { id: 'veh_1', status: 'Active', complianceStatus: 'Compliant' },
    [expiredDoc],
    '2026-12-29'
  );
  assert.equal(autoEval.complianceStatus, 'Expired Docs');
  assert.equal(autoEval.allocatable, false);

  // Manual tick ON -> Compliant & allocatable
  const tickedEval = evaluateVehicleCompliance(
    { id: 'veh_1', status: 'Active', complianceStatus: 'Expired Docs', manualCompliant: true },
    [expiredDoc],
    '2026-12-29'
  );
  assert.equal(tickedEval.complianceStatus, 'Compliant');
  assert.equal(tickedEval.allocatable, true);
  assert.equal(tickedEval.blockingReasons.length, 0);

  // Manual tick OFF -> Non-Compliant & not allocatable
  const untickedEval = evaluateVehicleCompliance(
    { id: 'veh_1', status: 'Active', complianceStatus: 'Compliant', manualCompliant: false },
    [],
    '2026-12-29'
  );
  assert.equal(untickedEval.complianceStatus, 'Non-Compliant');
  assert.equal(untickedEval.allocatable, false);
});

test('manualCompliant true promotes Pending Compliance driver to Active and allocatable, false marks Non-Compliant', () => {
  const promotePatch = buildManualDriverCompliancePatch({ status: 'Pending Compliance' }, true);
  assert.deepEqual(promotePatch, {
    manualCompliant: true,
    complianceStatus: 'Compliant',
    allocatable: true,
    status: 'Active',
    isActive: true,
  });

  const blockedPatch = buildManualDriverCompliancePatch({ status: 'Blocked' }, true);
  assert.equal(blockedPatch.complianceStatus, 'Compliant');
  assert.equal(blockedPatch.allocatable, false);
  assert.equal('status' in blockedPatch, false);

  const uncheckPatch = buildManualDriverCompliancePatch({ status: 'Active' }, false);
  assert.deepEqual(uncheckPatch, {
    manualCompliant: false,
    complianceStatus: 'Non-Compliant',
    allocatable: false,
  });

  const evalTicked = evaluateDriverCompliance(
    {
      id: 'drv_1',
      status: 'Active',
      complianceStatus: 'Pending Compliance',
      manualCompliant: true,
      licenceExpiry: '',
      policeVerificationStatus: 'Pending',
      backgroundCheckStatus: 'Pending',
    },
    [],
    '2026-12-29'
  );
  assert.equal(evalTicked.complianceStatus, 'Compliant');
  assert.equal(evalTicked.allocatable, true);

  const evalUnticked = evaluateDriverCompliance(
    {
      id: 'drv_1',
      status: 'Active',
      complianceStatus: 'Compliant',
      manualCompliant: false,
      licenceExpiry: '2030-01-01',
      policeVerificationStatus: 'Verified',
      backgroundCheckStatus: 'Verified',
    },
    [],
    '2026-12-29'
  );
  assert.equal(evalUnticked.complianceStatus, 'Non-Compliant');
  assert.equal(evalUnticked.allocatable, false);
});

test('vehicle compliance patch honors Active status and uncheck blocks allocation', () => {
  assert.deepEqual(buildManualVehicleCompliancePatch({ status: 'Active' }, true), {
    manualCompliant: true,
    complianceStatus: 'Compliant',
    allocatable: true,
  });
  assert.deepEqual(buildManualVehicleCompliancePatch({ status: 'Under Maintenance' }, true), {
    manualCompliant: true,
    complianceStatus: 'Compliant',
    allocatable: false,
  });
  assert.deepEqual(buildManualVehicleCompliancePatch({ status: 'Active' }, false), {
    manualCompliant: false,
    complianceStatus: 'Non-Compliant',
    allocatable: false,
  });
});

test('firestore.rules allows manualCompliant bool on vehicles and drivers and empty licence when manualCompliant is true', () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.match(rules, /'manualCompliant'/);
  assert.match(rules, /\(!\('manualCompliant' in data\) \|\| data\.manualCompliant is bool\)/);
  assert.match(rules, /data\.get\('manualCompliant', false\)/);
});
