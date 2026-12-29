import {
  DRIVER_MANDATORY_DOC_TYPES,
  VEHICLE_MANDATORY_DOC_TYPES,
  type DriverRecord,
  type DriverStatus,
  type FleetComplianceEvaluation,
  type FleetComplianceStatus,
  type VehicleRecord,
} from '../types/fleet';
import type { VendorDocumentRecord } from '../types/vendor';

function todayIsoDefault(): string {
  return new Date().toISOString().slice(0, 10);
}

function plusDaysIsoDefault(days: number): string {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

export function evaluateVehicleCompliance(
  vehicle: Pick<VehicleRecord, 'id' | 'status' | 'complianceStatus' | 'manualCompliant'>,
  documents: VendorDocumentRecord[],
  todayIso: string = todayIsoDefault()
): FleetComplianceEvaluation {
  const soonIso = plusDaysIsoDefault(30);
  const entityDocs = documents.filter(
    (d) => d.entityType === 'vehicle' && d.entityId === vehicle.id && !d.isDeleted
  );

  const latestByType = new Map<string, VendorDocumentRecord>();
  for (const d of entityDocs) {
    const existing = latestByType.get(d.docType);
    if (!existing || (d.version || 0) > (existing.version || 0)) {
      latestByType.set(d.docType, d);
    }
  }

  const expiredDocTypes: string[] = [];
  const expiringSoonDocTypes: string[] = [];
  const rejectedDocTypes: string[] = [];
  const missingMandatoryTypes: string[] = [];
  let verifiedMandatoryCount = 0;

  for (const mType of VEHICLE_MANDATORY_DOC_TYPES) {
    const latest = latestByType.get(mType);
    if (!latest) {
      missingMandatoryTypes.push(mType);
      continue;
    }
    if (latest.status === 'Expired' || (latest.expiryDate && latest.expiryDate < todayIso)) {
      expiredDocTypes.push(mType);
    } else if (latest.status === 'Rejected') {
      rejectedDocTypes.push(mType);
    } else {
      if (latest.status === 'Verified' || latest.status === 'Approved') verifiedMandatoryCount++;
      if (latest.expiryDate && latest.expiryDate >= todayIso && latest.expiryDate <= soonIso) {
        expiringSoonDocTypes.push(mType);
      }
    }
  }

  for (const [docType, latest] of latestByType.entries()) {
    if (VEHICLE_MANDATORY_DOC_TYPES.includes(docType as (typeof VEHICLE_MANDATORY_DOC_TYPES)[number])) {
      continue;
    }
    if (
      (latest.status === 'Expired' || (latest.expiryDate && latest.expiryDate < todayIso)) &&
      !expiredDocTypes.includes(docType)
    ) {
      expiredDocTypes.push(docType);
    } else if (
      latest.expiryDate &&
      latest.expiryDate >= todayIso &&
      latest.expiryDate <= soonIso &&
      !expiringSoonDocTypes.includes(docType)
    ) {
      expiringSoonDocTypes.push(docType);
    }
  }

  const blockingReasons: string[] = [];
  if (vehicle.status !== 'Active') {
    blockingReasons.push(`Vehicle status is ${vehicle.status}`);
  }
  if (expiredDocTypes.length > 0) {
    blockingReasons.push(`Expired document(s): ${expiredDocTypes.join(', ')}`);
  }
  if (rejectedDocTypes.length > 0) {
    blockingReasons.push(`Rejected document(s): ${rejectedDocTypes.join(', ')}`);
  }
  if (vehicle.complianceStatus === 'Pending Compliance') {
    blockingReasons.push('Marked Pending Compliance');
  }

  if (vehicle.manualCompliant === true) {
    return {
      complianceStatus: 'Compliant',
      allocatable: vehicle.status === 'Active',
      blockingReasons: vehicle.status !== 'Active' ? [`Vehicle status is ${vehicle.status}`] : [],
      expiredDocTypes,
      expiringSoonDocTypes,
      rejectedDocTypes,
      verifiedMandatoryCount,
      requiredMandatoryCount: VEHICLE_MANDATORY_DOC_TYPES.length,
      missingMandatoryTypes,
    };
  }
  if (vehicle.manualCompliant === false) {
    return {
      complianceStatus: 'Non-Compliant',
      allocatable: false,
      blockingReasons: ['Manually marked Non-Compliant', ...blockingReasons],
      expiredDocTypes,
      expiringSoonDocTypes,
      rejectedDocTypes,
      verifiedMandatoryCount,
      requiredMandatoryCount: VEHICLE_MANDATORY_DOC_TYPES.length,
      missingMandatoryTypes,
    };
  }

  let complianceStatus: FleetComplianceStatus = vehicle.complianceStatus || 'Compliant';
  if (expiredDocTypes.length > 0) {
    complianceStatus = 'Expired Docs';
  } else if (rejectedDocTypes.length > 0) {
    complianceStatus = 'Non-Compliant';
  } else if (vehicle.complianceStatus === 'Pending Compliance') {
    complianceStatus = 'Pending Compliance';
  } else {
    complianceStatus = 'Compliant';
  }

  const allocatable =
    vehicle.status === 'Active' &&
    complianceStatus === 'Compliant' &&
    expiredDocTypes.length === 0 &&
    rejectedDocTypes.length === 0;

  return {
    complianceStatus,
    allocatable,
    blockingReasons,
    expiredDocTypes,
    expiringSoonDocTypes,
    rejectedDocTypes,
    verifiedMandatoryCount,
    requiredMandatoryCount: VEHICLE_MANDATORY_DOC_TYPES.length,
    missingMandatoryTypes,
  };
}

export function evaluateDriverCompliance(
  driver: Pick<
    DriverRecord,
    | 'id'
    | 'status'
    | 'complianceStatus'
    | 'manualCompliant'
    | 'licenceExpiry'
    | 'policeVerificationStatus'
    | 'backgroundCheckStatus'
  >,
  documents: VendorDocumentRecord[],
  todayIso: string = todayIsoDefault()
): FleetComplianceEvaluation {
  const soonIso = plusDaysIsoDefault(30);
  const entityDocs = documents.filter(
    (d) => d.entityType === 'driver' && d.entityId === driver.id && !d.isDeleted
  );

  const latestByType = new Map<string, VendorDocumentRecord>();
  for (const d of entityDocs) {
    const existing = latestByType.get(d.docType);
    if (!existing || (d.version || 0) > (existing.version || 0)) {
      latestByType.set(d.docType, d);
    }
  }

  const expiredDocTypes: string[] = [];
  const expiringSoonDocTypes: string[] = [];
  const rejectedDocTypes: string[] = [];
  const missingMandatoryTypes: string[] = [];
  let verifiedMandatoryCount = 0;

  if (driver.licenceExpiry && driver.licenceExpiry < todayIso) {
    expiredDocTypes.push('Driving Licence (Profile)');
  } else if (
    driver.licenceExpiry &&
    driver.licenceExpiry >= todayIso &&
    driver.licenceExpiry <= soonIso
  ) {
    expiringSoonDocTypes.push('Driving Licence');
  }

  for (const mType of DRIVER_MANDATORY_DOC_TYPES) {
    const latest = latestByType.get(mType);
    if (!latest) {
      missingMandatoryTypes.push(mType);
      continue;
    }
    if (latest.status === 'Expired' || (latest.expiryDate && latest.expiryDate < todayIso)) {
      if (!expiredDocTypes.includes(mType)) expiredDocTypes.push(mType);
    } else if (latest.status === 'Rejected') {
      rejectedDocTypes.push(mType);
    } else {
      if (latest.status === 'Verified' || latest.status === 'Approved') verifiedMandatoryCount++;
      if (
        latest.expiryDate &&
        latest.expiryDate >= todayIso &&
        latest.expiryDate <= soonIso &&
        !expiringSoonDocTypes.includes(mType)
      ) {
        expiringSoonDocTypes.push(mType);
      }
    }
  }

  const blockingReasons: string[] = [];
  if (driver.status !== 'Active') {
    blockingReasons.push(`Driver status is ${driver.status}`);
  }
  if (expiredDocTypes.length > 0) {
    blockingReasons.push(`Expired mandatory doc/licence: ${expiredDocTypes.join(', ')}`);
  }
  if (rejectedDocTypes.length > 0) {
    blockingReasons.push(`Rejected document(s): ${rejectedDocTypes.join(', ')}`);
  }
  if (
    driver.policeVerificationStatus === 'Expired' ||
    driver.policeVerificationStatus === 'Rejected'
  ) {
    blockingReasons.push(`Police verification is ${driver.policeVerificationStatus}`);
  }
  if (driver.backgroundCheckStatus === 'Failed') {
    blockingReasons.push('Background check Failed');
  }
  if (driver.status === 'Pending Compliance' || driver.complianceStatus === 'Pending Compliance') {
    if (!blockingReasons.includes('Driver status is Pending Compliance')) {
      blockingReasons.push('Marked Pending Compliance');
    }
  }

  if (driver.manualCompliant === true) {
    return {
      complianceStatus: 'Compliant',
      allocatable: driver.status === 'Active',
      blockingReasons: driver.status !== 'Active' ? [`Driver status is ${driver.status}`] : [],
      expiredDocTypes,
      expiringSoonDocTypes,
      rejectedDocTypes,
      verifiedMandatoryCount,
      requiredMandatoryCount: DRIVER_MANDATORY_DOC_TYPES.length,
      missingMandatoryTypes,
    };
  }
  if (driver.manualCompliant === false) {
    return {
      complianceStatus: 'Non-Compliant',
      allocatable: false,
      blockingReasons: ['Manually marked Non-Compliant', ...blockingReasons],
      expiredDocTypes,
      expiringSoonDocTypes,
      rejectedDocTypes,
      verifiedMandatoryCount,
      requiredMandatoryCount: DRIVER_MANDATORY_DOC_TYPES.length,
      missingMandatoryTypes,
    };
  }

  let complianceStatus: FleetComplianceStatus = driver.complianceStatus || 'Compliant';
  if (expiredDocTypes.length > 0 || driver.policeVerificationStatus === 'Expired') {
    complianceStatus = 'Expired Docs';
  } else if (
    rejectedDocTypes.length > 0 ||
    driver.policeVerificationStatus === 'Rejected' ||
    driver.backgroundCheckStatus === 'Failed'
  ) {
    complianceStatus = 'Non-Compliant';
  } else if (
    driver.status === 'Pending Compliance' ||
    driver.complianceStatus === 'Pending Compliance'
  ) {
    complianceStatus = 'Pending Compliance';
  } else {
    complianceStatus = 'Compliant';
  }

  const allocatable =
    driver.status === 'Active' &&
    complianceStatus === 'Compliant' &&
    expiredDocTypes.length === 0 &&
    rejectedDocTypes.length === 0;

  return {
    complianceStatus,
    allocatable,
    blockingReasons,
    expiredDocTypes,
    expiringSoonDocTypes,
    rejectedDocTypes,
    verifiedMandatoryCount,
    requiredMandatoryCount: DRIVER_MANDATORY_DOC_TYPES.length,
    missingMandatoryTypes,
  };
}

export function buildManualVehicleCompliancePatch(
  vehicle: Pick<VehicleRecord, 'status'>,
  compliant: boolean
): Pick<VehicleRecord, 'manualCompliant' | 'complianceStatus' | 'allocatable'> {
  if (compliant) {
    return {
      manualCompliant: true,
      complianceStatus: 'Compliant',
      allocatable: vehicle.status === 'Active',
    };
  }
  return {
    manualCompliant: false,
    complianceStatus: 'Non-Compliant',
    allocatable: false,
  };
}

export function buildManualDriverCompliancePatch(
  driver: Pick<DriverRecord, 'status'>,
  compliant: boolean
): {
  manualCompliant: boolean;
  complianceStatus: FleetComplianceStatus;
  allocatable: boolean;
  status?: DriverStatus;
  isActive?: boolean;
} {
  if (compliant) {
    // Promote Pending Compliance drivers to Active so checking the box makes them allocatable immediately.
    const promoteToActive = driver.status === 'Pending Compliance';
    const nextStatus: DriverStatus = promoteToActive ? 'Active' : driver.status;
    return {
      manualCompliant: true,
      complianceStatus: 'Compliant',
      allocatable: nextStatus === 'Active',
      ...(promoteToActive ? { status: 'Active', isActive: true } : {}),
    };
  }
  return {
    manualCompliant: false,
    complianceStatus: 'Non-Compliant',
    allocatable: false,
  };
}
