import { doc, writeBatch, type WriteBatch } from 'firebase/firestore';
import { db } from '../config/firebase';
import {
  buildCreateAuditFields,
  buildUpdateAuditFields,
  writeAuditLog,
} from '../lib/auditFields';
import {
  cleanBulkMobile,
  type BulkConnectPlan,
  type BulkDriverUpdatePlan,
  type PlannedConnectRow,
  type PlannedDriverUpdateRow,
} from '../lib/bulkConnectDrivers';
import { exportToExcel, downloadExcelTemplate } from '../lib/excel';
import { extractFriendlyErrorMessage } from '../lib/firestoreError';
import { evaluateDriverCompliance, getTodayIso } from './fleet.service';
import type {
  DriverRecord,
  DriverVehicleMappingRecord,
  VehicleRecord,
} from '../types/fleet';
import type { VendorDocumentRecord } from '../types/vendor';

const MAX_OPS_PER_BATCH = 400;

function makeDocId(prefix: string, seed: string): string {
  const clean = seed
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 32);
  return `${prefix}_${clean || 'item'}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export interface BulkProgressInfo {
  processed: number;
  total: number;
  batchNumber: number;
  committedOps: number;
}

export interface BulkConnectExecutionResult {
  created: number;
  linked: number;
  unchanged: number;
  skipped: number;
  errors: number;
  failedRows: Array<{
    rowNumber: number;
    regNo: string;
    driverName: string;
    driverPhone: string;
    licenceNo: string;
    licenceExpiry: string;
    reason: string;
  }>;
}

export interface BulkUpdateExecutionResult {
  updated: number;
  newlyCompliant: number;
  unchanged: number;
  unmatched: number;
  errors: number;
  failedRows: Array<{
    rowNumber: number;
    driverPhone: string;
    driverName?: string;
    status: string;
    reason: string;
  }>;
}

interface MutableBatchState {
  batch: WriteBatch;
  ops: number;
  batchNumber: number;
  committedOps: number;
  rowBuffer: PlannedConnectRow[];
}

export async function executeBulkConnectDrivers(params: {
  actorUid: string;
  plan: BulkConnectPlan;
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  existingMappings: DriverVehicleMappingRecord[];
  onProgress?: (info: BulkProgressInfo) => void;
}): Promise<BulkConnectExecutionResult> {
  const { actorUid, plan, vehicles, drivers, existingMappings, onProgress } = params;
  const todayIso = getTodayIso();
  const nowIso = new Date().toISOString();

  // Live mutable tracking so intra-file cascading link releases stay exact across batches.
  const liveVehById = new Map<string, VehicleRecord>();
  const liveVehDefaultDriver = new Map<string, string | null>();
  for (const v of vehicles) {
    if (v.isDeleted) continue;
    liveVehById.set(v.id, v);
    liveVehDefaultDriver.set(v.id, v.defaultDriverId ?? null);
  }

  const liveDrvById = new Map<string, DriverRecord>();
  const liveDrvDefaultVehicle = new Map<string, string | null>();
  for (const d of drivers) {
    if (d.isDeleted) continue;
    liveDrvById.set(d.id, d);
    liveDrvDefaultVehicle.set(d.id, d.defaultVehicleId ?? null);
  }

  const openMappingsByVeh = new Map<string, Set<string>>();
  const openMappingsByDrv = new Map<string, Set<string>>();
  const addOpenMap = (mId: string, vehId: string, drvId: string) => {
    if (!openMappingsByVeh.has(vehId)) openMappingsByVeh.set(vehId, new Set());
    openMappingsByVeh.get(vehId)!.add(mId);
    if (!openMappingsByDrv.has(drvId)) openMappingsByDrv.set(drvId, new Set());
    openMappingsByDrv.get(drvId)!.add(mId);
  };
  const closeOpenMap = (mId: string, vehId: string, drvId: string) => {
    openMappingsByVeh.get(vehId)?.delete(mId);
    openMappingsByDrv.get(drvId)?.delete(mId);
  };
  const mappingById = new Map<string, { vehicleId: string; driverId: string }>();
  for (const m of existingMappings) {
    if (!m.isDeleted && m.mappingType === 'DEFAULT_ASSIGNMENT' && m.isCurrent) {
      mappingById.set(m.id, { vehicleId: m.vehicleId, driverId: m.driverId });
      addOpenMap(m.id, m.vehicleId, m.driverId);
    }
  }

  const actionableRows = plan.rows.filter(
    (r) => r.action === 'CREATE_AND_LINK' || r.action === 'LINK_EXISTING'
  );
  const failedRows: BulkConnectExecutionResult['failedRows'] = plan.errorRows.map((r) => ({
    rowNumber: r.rowNumber,
    regNo: r.regNo || r.rawRegNo,
    driverName: r.driverName,
    driverPhone: r.driverPhone,
    licenceNo: r.licenceNo,
    licenceExpiry: r.licenceExpiry,
    reason: r.error || 'Validation error',
  }));

  let created = 0;
  let linked = 0;
  let processed = 0;
  let unchanged = plan.unchangedCount;
  const skipped = plan.skippedCount;

  const state: MutableBatchState = {
    batch: writeBatch(db),
    ops: 0,
    batchNumber: 0,
    committedOps: 0,
    rowBuffer: [],
  };

  const commitBatch = async (
    createdInBatch: number,
    linkedInBatch: number,
    unchangedInBatch: number
  ) => {
    if (state.ops === 0) return;
    state.batchNumber += 1;
    try {
      await state.batch.commit();
      state.committedOps += state.ops;
      created += createdInBatch;
      linked += linkedInBatch;
      unchanged += unchangedInBatch;
    } catch (err) {
      const reason = extractFriendlyErrorMessage(err);
      for (const r of state.rowBuffer) {
        failedRows.push({
          rowNumber: r.rowNumber,
          regNo: r.regNo || r.rawRegNo,
          driverName: r.driverName,
          driverPhone: r.driverPhone,
          licenceNo: r.licenceNo,
          licenceExpiry: r.licenceExpiry,
          reason: `Batch save failed: ${reason}`,
        });
      }
    } finally {
      state.batch = writeBatch(db);
      state.ops = 0;
      state.rowBuffer = [];
      onProgress?.({
        processed,
        total: actionableRows.length,
        batchNumber: state.batchNumber,
        committedOps: state.committedOps,
      });
    }
  };

  let createdInBatch = 0;
  let linkedInBatch = 0;
  let unchangedInBatch = 0;

  for (const row of actionableRows) {
    const vehicle = row.vehicleId ? liveVehById.get(row.vehicleId) : undefined;
    if (!vehicle || !row.ownerVendorId) {
      failedRows.push({
        rowNumber: row.rowNumber,
        regNo: row.regNo || row.rawRegNo,
        driverName: row.driverName,
        driverPhone: row.driverPhone,
        licenceNo: row.licenceNo,
        licenceExpiry: row.licenceExpiry,
        reason: 'Vehicle or owner vendor not available at commit time',
      });
      processed += 1;
      continue;
    }

    const isCreate = row.action === 'CREATE_AND_LINK';
    const targetDriverId = isCreate
      ? makeDocId('drv', `${row.driverPhone}_${row.driverName}`)
      : row.existingDriverId!;

    // Guard against redundant op if a prior row in the same batch already connected them
    const currentVehDrv = liveVehDefaultDriver.get(vehicle.id) ?? null;
    const currentDrvVeh = isCreate ? null : liveDrvDefaultVehicle.get(targetDriverId) ?? null;
    if (!isCreate && currentVehDrv === targetDriverId && currentDrvVeh === vehicle.id) {
      unchangedInBatch += 1;
      processed += 1;
      continue;
    }

    // Calculate exact ops needed for this row to flush before exceeding 400 ops
    const openForVeh = Array.from(openMappingsByVeh.get(vehicle.id) ?? []);
    const openForDrv = isCreate ? [] : Array.from(openMappingsByDrv.get(targetDriverId) ?? []);
    const toCloseIds = Array.from(new Set([...openForVeh, ...openForDrv]));
    const prevDriverOnVeh = currentVehDrv && currentVehDrv !== targetDriverId ? currentVehDrv : null;
    const prevVehOnDrv = !isCreate && currentDrvVeh && currentDrvVeh !== vehicle.id ? currentDrvVeh : null;
    const releaseOldDrv = Boolean(
      prevDriverOnVeh && liveDrvDefaultVehicle.get(prevDriverOnVeh) === vehicle.id
    );
    const releaseOldVeh = Boolean(
      prevVehOnDrv && liveVehDefaultDriver.get(prevVehOnDrv) === targetDriverId
    );

    const estimatedOps =
      1 + // create or update driver
      1 + // update vehicle
      1 + // create new DEFAULT_ASSIGNMENT mapping
      toCloseIds.length +
      (releaseOldDrv ? 1 : 0) +
      (releaseOldVeh ? 1 : 0);

    if (state.ops > 0 && state.ops + estimatedOps > MAX_OPS_PER_BATCH) {
      await commitBatch(createdInBatch, linkedInBatch, unchangedInBatch);
      createdInBatch = 0;
      linkedInBatch = 0;
      unchangedInBatch = 0;
    }

    const parentVendorId = row.parentVendorId ?? null;
    const resolvedDriverName = isCreate
      ? row.driverName
      : liveDrvById.get(targetDriverId)?.name ?? row.driverName;

    // 1. Close open DEFAULT_ASSIGNMENT mappings on BOTH sides (same semantics as saveVehicle/saveDriver)
    for (const mId of toCloseIds) {
      state.batch.update(doc(db, 'driverVehicleMappings', mId), {
        isCurrent: false,
        assignedTo: nowIso,
        ...buildUpdateAuditFields(actorUid),
      });
      state.ops += 1;
      const meta = mappingById.get(mId);
      if (meta) {
        closeOpenMap(mId, meta.vehicleId, meta.driverId);
      }
    }

    // 2. Release previous link on vehicle's old driver (if pointing back to this vehicle)
    if (releaseOldDrv && prevDriverOnVeh) {
      state.batch.update(doc(db, 'drivers', prevDriverOnVeh), {
        defaultVehicleId: null,
        ...buildUpdateAuditFields(actorUid),
      });
      state.ops += 1;
      liveDrvDefaultVehicle.set(prevDriverOnVeh, null);
    }

    // 3. Release previous link on driver's old vehicle (if pointing back to this driver)
    if (releaseOldVeh && prevVehOnDrv) {
      state.batch.update(doc(db, 'vehicles', prevVehOnDrv), {
        defaultDriverId: null,
        ...buildUpdateAuditFields(actorUid),
      });
      state.ops += 1;
      liveVehDefaultDriver.set(prevVehOnDrv, null);
    }

    // 4. Create new driver (Pending Compliance, NOT allocatable) or update existing driver's defaultVehicleId
    if (isCreate) {
      const notes = row.missingLicence
        ? 'Licence missing — created via Bulk Connect Drivers'
        : 'Created via Bulk Connect Drivers';
      const newDriverDoc = {
        id: targetDriverId,
        name: row.driverName,
        phone: row.driverPhone,
        alternatePhone: '',
        email: '',
        dob: '',
        bloodGroup: '',
        address: '',
        photoUrl: null,
        licenceNo: row.licenceNo || '',
        licenceType: '',
        licenceExpiry: row.licenceExpiry || '',
        aadhaarLast4: '',
        policeVerificationStatus: 'Pending' as const,
        backgroundCheckStatus: 'Pending' as const,
        badgeNumber: '',
        ownerVendorId: row.ownerVendorId,
        parentVendorId,
        status: 'Pending Compliance' as const,
        joiningDate: todayIso,
        defaultVehicleId: vehicle.id,
        currentDutyVehicleId: null,
        currentDutyDate: null,
        complianceStatus: 'Pending Compliance' as const,
        allocatable: false,
        trackingConsentAt: null,
        performance: {
          tripsDone: 0,
          onTimePct: null,
          complaints: 0,
          sosIncidents: 0,
          rating: 3.0,
        },
        notes,
        ...buildCreateAuditFields(actorUid),
        isActive: false,
      };
      state.batch.set(doc(db, 'drivers', targetDriverId), newDriverDoc);
      state.ops += 1;
      liveDrvById.set(targetDriverId, {
        ...newDriverDoc,
        isDeleted: false,
        createdAt: null,
        updatedAt: null,
      });
      liveDrvDefaultVehicle.set(targetDriverId, vehicle.id);
      createdInBatch += 1;
    } else {
      state.batch.update(doc(db, 'drivers', targetDriverId), {
        defaultVehicleId: vehicle.id,
        ...buildUpdateAuditFields(actorUid),
      });
      state.ops += 1;
      liveDrvDefaultVehicle.set(targetDriverId, vehicle.id);
      linkedInBatch += 1;
    }

    // 5. Update vehicle's defaultDriverId
    state.batch.update(doc(db, 'vehicles', vehicle.id), {
      defaultDriverId: targetDriverId,
      ...buildUpdateAuditFields(actorUid),
    });
    state.ops += 1;
    liveVehDefaultDriver.set(vehicle.id, targetDriverId);

    // 6. Write new DEFAULT_ASSIGNMENT mapping history entry (exact same structure as saveVehicle/saveDriver)
    const mapId = makeDocId('map', `${vehicle.id}_${targetDriverId}`);
    state.batch.set(doc(db, 'driverVehicleMappings', mapId), {
      id: mapId,
      vehicleId: vehicle.id,
      regNo: vehicle.regNo,
      driverId: targetDriverId,
      driverName: resolvedDriverName,
      ownerVendorId: vehicle.ownerVendorId,
      parentVendorId: vehicle.parentVendorId ?? null,
      mappingType: 'DEFAULT_ASSIGNMENT',
      dutyDate: null,
      assignedFrom: nowIso,
      assignedTo: null,
      isCurrent: true,
      locationSource: vehicle.gpsDeviceId ? 'GPS_DEVICE' : 'DRIVER_PHONE',
      notes: isCreate
        ? 'Default driver created & linked via Bulk Connect Drivers'
        : 'Default driver linked via Bulk Connect Drivers',
      ...buildCreateAuditFields(actorUid),
    });
    state.ops += 1;
    mappingById.set(mapId, { vehicleId: vehicle.id, driverId: targetDriverId });
    addOpenMap(mapId, vehicle.id, targetDriverId);

    state.rowBuffer.push(row);
    processed += 1;
  }

  // Commit trailing batch
  if (state.ops > 0) {
    await commitBatch(createdInBatch, linkedInBatch, unchangedInBatch);
  }

  const summary: BulkConnectExecutionResult = {
    created,
    linked,
    unchanged,
    skipped,
    errors: failedRows.length,
    failedRows,
  };

  await writeAuditLog({
    userId: actorUid,
    action: 'BULK_CONNECT_DRIVERS_IMPORTED',
    entity: 'vehicles',
    entityId: 'bulk_connect',
    after: {
      totalRows: plan.totalRows,
      created: summary.created,
      linked: summary.linked,
      unchanged: summary.unchanged,
      skipped: summary.skipped,
      errors: summary.errors,
      missingLicenceCount: plan.missingLicenceCount,
    },
  });

  return summary;
}

export async function executeBulkUpdateDriverDetails(params: {
  actorUid: string;
  plan: BulkDriverUpdatePlan;
  drivers: DriverRecord[];
  documents: VendorDocumentRecord[];
  onProgress?: (info: BulkProgressInfo) => void;
}): Promise<BulkUpdateExecutionResult> {
  const { actorUid, plan, drivers, documents, onProgress } = params;
  const driverById = new Map<string, DriverRecord>();
  for (const d of drivers) {
    if (!d.isDeleted) driverById.set(d.id, d);
  }
  const todayIso = getTodayIso();

  const updateRows = plan.rows.filter((r) => r.status === 'UPDATE' && r.driverId);
  const failedRows: BulkUpdateExecutionResult['failedRows'] = plan.rows
    .filter((r) => r.status === 'ERROR' || r.status === 'UNMATCHED')
    .map((r) => ({
      rowNumber: r.rowNumber,
      driverPhone: r.driverPhone,
      driverName: r.driverName,
      status: r.status,
      reason: r.reason || r.status,
    }));

  let updated = 0;
  let newlyCompliant = 0;
  let processed = 0;
  let batch = writeBatch(db);
  let ops = 0;
  let batchNumber = 0;
  let committedOps = 0;
  let batchRows: PlannedDriverUpdateRow[] = [];
  let newlyCompliantInBatch = 0;

  const commit = async () => {
    if (ops === 0) return;
    batchNumber += 1;
    try {
      await batch.commit();
      committedOps += ops;
      updated += batchRows.length;
      newlyCompliant += newlyCompliantInBatch;
    } catch (err) {
      const reason = extractFriendlyErrorMessage(err);
      for (const r of batchRows) {
        failedRows.push({
          rowNumber: r.rowNumber,
          driverPhone: r.driverPhone,
          driverName: r.driverName,
          status: 'ERROR',
          reason: `Batch update failed: ${reason}`,
        });
      }
    } finally {
      batch = writeBatch(db);
      ops = 0;
      batchRows = [];
      newlyCompliantInBatch = 0;
      onProgress?.({
        processed,
        total: updateRows.length,
        batchNumber,
        committedOps,
      });
    }
  };

  for (const row of updateRows) {
    const existing = driverById.get(row.driverId!);
    if (!existing) {
      processed += 1;
      continue;
    }

    if (ops >= MAX_OPS_PER_BATCH) {
      await commit();
    }

    const merged: DriverRecord = {
      ...existing,
      ...row.patch,
    };

    const hasValidLicence =
      merged.licenceNo.trim().length >= 4 &&
      merged.licenceExpiry.trim().length >= 8 &&
      merged.licenceExpiry >= todayIso;

    // First evaluate as-is; if driver was Pending Compliance and now has all mandatory verified docs
    // plus valid licence, re-evaluate eligibility without auto-activating Status.
    let evalRes = evaluateDriverCompliance(merged, documents, todayIso);
    if (
      evalRes.complianceStatus === 'Pending Compliance' &&
      hasValidLicence &&
      evalRes.verifiedMandatoryCount >= evalRes.requiredMandatoryCount &&
      evalRes.expiredDocTypes.length === 0 &&
      evalRes.rejectedDocTypes.length === 0 &&
      merged.policeVerificationStatus !== 'Expired' &&
      merged.policeVerificationStatus !== 'Rejected' &&
      merged.backgroundCheckStatus !== 'Failed'
    ) {
      evalRes = evaluateDriverCompliance(
        {
          ...merged,
          complianceStatus: 'Compliant',
          status: merged.status === 'Pending Compliance' ? 'Active' : merged.status,
        },
        documents,
        todayIso
      );
    }

    const wasCompliant = existing.complianceStatus === 'Compliant';
    const becomesCompliant = evalRes.complianceStatus === 'Compliant';
    if (!wasCompliant && becomesCompliant) {
      newlyCompliantInBatch += 1;
    }

    // Never auto-activate a driver whose status is not already Active.
    const nextAllocatable = existing.status === 'Active' && evalRes.allocatable;

    // Update ONLY the provided changed fields + recomputed compliance fields.
    batch.update(doc(db, 'drivers', existing.id), {
      ...row.patch,
      complianceStatus: evalRes.complianceStatus,
      allocatable: nextAllocatable,
      ...buildUpdateAuditFields(actorUid),
    });
    ops += 1;
    batchRows.push(row);
    processed += 1;
  }

  if (ops > 0) {
    await commit();
  }

  const result: BulkUpdateExecutionResult = {
    updated,
    newlyCompliant,
    unchanged: plan.unchangedCount,
    unmatched: plan.unmatchedCount,
    errors: failedRows.filter((r) => r.status === 'ERROR').length,
    failedRows,
  };

  await writeAuditLog({
    userId: actorUid,
    action: 'BULK_UPDATE_DRIVER_DETAILS_IMPORTED',
    entity: 'drivers',
    entityId: 'bulk_update_details',
    after: {
      totalRows: plan.totalRows,
      updated: result.updated,
      newlyCompliant: result.newlyCompliant,
      unchanged: result.unchanged,
      unmatched: result.unmatched,
      errors: result.errors,
    },
  });

  return result;
}

export async function downloadBulkConnectTemplate(): Promise<void> {
  await downloadExcelTemplate(
    [
      'Registration Number',
      'Driver Name',
      'Driver Mobile Number',
      'vendorCode',
      'licenceNo',
      'licenceExpiry',
    ],
    [
      {
        'Registration Number': 'DL01AB1234',
        'Driver Name': 'Rajesh Kumar',
        'Driver Mobile Number': '9876543210',
        vendorCode: '',
        licenceNo: '',
        licenceExpiry: '',
      },
      {
        'Registration Number': 'HR26DK5678',
        'Driver Name': 'Suresh Yadav',
        'Driver Mobile Number': '9811122233',
        vendorCode: '',
        licenceNo: 'HR2620220012345',
        licenceExpiry: '2030-12-31',
      },
    ],
    'BulkConnectDrivers',
    'FleetOps_Bulk_Connect_Drivers_Template.xlsx'
  );
}

export async function downloadBulkUpdateTemplate(): Promise<void> {
  await downloadExcelTemplate(
    [
      'driverPhone',
      'licenceNo',
      'licenceExpiry',
      'alternatePhone',
      'email',
      'dob',
      'aadhaarLast4',
    ],
    [
      {
        driverPhone: '9876543210',
        licenceNo: 'DL0120230098765',
        licenceExpiry: '2031-06-30',
        alternatePhone: '',
        email: '',
        dob: '1990-05-15',
        aadhaarLast4: '4321',
      },
    ],
    'UpdateDriverDetails',
    'FleetOps_Bulk_Update_Driver_Details_Template.xlsx'
  );
}

export async function downloadBulkConnectErrorReport(
  rows: BulkConnectExecutionResult['failedRows']
): Promise<void> {
  await exportToExcel(
    rows.map((r) => ({
      RowNumber: r.rowNumber,
      RegistrationNumber: r.regNo,
      DriverName: r.driverName,
      DriverMobileNumber: r.driverPhone,
      LicenceNo: r.licenceNo,
      LicenceExpiry: r.licenceExpiry,
      Reason: r.reason,
    })),
    'Errors',
    `FleetOps_Bulk_Connect_Errors_${getTodayIso()}.xlsx`
  );
}

export async function downloadDriversNeedingLicenceExcel(
  drivers: DriverRecord[],
  vehicles: VehicleRecord[]
): Promise<number> {
  const vehById = new Map<string, VehicleRecord>();
  for (const v of vehicles) {
    if (!v.isDeleted) vehById.set(v.id, v);
  }
  const rows = drivers
    .filter(
      (d) =>
        !d.isDeleted &&
        (d.status === 'Pending Compliance' ||
          !d.licenceNo?.trim() ||
          !d.licenceExpiry?.trim())
    )
    .map((d) => ({
      driverPhone: cleanBulkMobile(d.phone).value || d.phone,
      licenceNo: d.licenceNo || '',
      licenceExpiry: d.licenceExpiry || '',
      driverName: d.name,
      currentRegNo: d.defaultVehicleId ? vehById.get(d.defaultVehicleId)?.regNo ?? '' : '',
      status: d.status,
    }));
  if (rows.length > 0) {
    await exportToExcel(
      rows,
      'DriversNeedingLicence',
      `FleetOps_Drivers_Needing_Licence_${getTodayIso()}.xlsx`
    );
  }
  return rows.length;
}

export async function downloadBulkUpdateErrorReport(
  rows: BulkUpdateExecutionResult['failedRows']
): Promise<void> {
  await exportToExcel(
    rows.map((r) => ({
      RowNumber: r.rowNumber,
      DriverPhone: r.driverPhone,
      DriverName: r.driverName || '',
      Status: r.status,
      Reason: r.reason,
    })),
    'Errors',
    `FleetOps_Bulk_Update_Driver_Errors_${getTodayIso()}.xlsx`
  );
}
