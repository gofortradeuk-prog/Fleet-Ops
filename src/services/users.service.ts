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
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { normalizePermissions } from '../config/permissions';
import { buildCreateAuditFields, buildUpdateAuditFields, writeAuditLog } from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import type {
  ClientRecord,
  NotificationRecord,
  OrgType,
  PermissionsMatrix,
  UserRecord,
  UserRole,
  VendorRecord,
} from '../types/auth';

export interface SaveUserInput {
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  orgType: OrgType;
  orgId: string;
  orgName: string;
  parentVendorId: string | null;
  assignedClientIds?: string[];
  assignedVendorIds?: string[];
  permissions: PermissionsMatrix;
  status: 'active' | 'inactive';
}

export async function listScopedUsers(currentUser: UserRecord): Promise<UserRecord[]> {
  const usersRef = collection(db, 'users');

  try {
    if (currentUser.orgType === 'platform') {
      const q = query(usersRef, where('isDeleted', '==', false), limit(200));
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data() as UserRecord;
        return { ...data, permissions: normalizePermissions(data.permissions) };
      });
    }

    if (currentUser.orgType === 'vendor') {
      const ownVendorQ = query(
        usersRef,
        where('orgType', '==', 'vendor'),
        where('orgId', '==', currentUser.orgId),
        limit(100)
      );
      const subVendorQ = query(
        usersRef,
        where('orgType', '==', 'subvendor'),
        where('parentVendorId', '==', currentUser.orgId),
        limit(100)
      );
      const [ownSnap, subSnap] = await Promise.all([getDocs(ownVendorQ), getDocs(subVendorQ)]);
      const merged = new Map<string, UserRecord>();
      for (const d of [...ownSnap.docs, ...subSnap.docs]) {
        const data = d.data() as UserRecord;
        if (!data.isDeleted) {
          merged.set(data.email, {
            ...data,
            permissions: normalizePermissions(data.permissions),
          });
        }
      }
      return Array.from(merged.values());
    }

    const scopedQ = query(
      usersRef,
      where('orgType', '==', currentUser.orgType),
      where('orgId', '==', currentUser.orgId),
      limit(100)
    );
    const snap = await getDocs(scopedQ);
    return snap.docs
      .map((d) => d.data() as UserRecord)
      .filter((u) => !u.isDeleted)
      .map((u) => ({ ...u, permissions: normalizePermissions(u.permissions) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export async function createInvitedUser(
  actorUid: string,
  input: SaveUserInput
): Promise<void> {
  const emailKey = input.email.trim().toLowerCase();
  const ref = doc(db, 'users', emailKey);

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists() && !(existingSnap.data() as UserRecord).isDeleted) {
      throw new Error(`A user with Gmail "${emailKey}" already exists.`);
    }

    const payload = {
      uid: null,
      name: input.name.trim(),
      email: emailKey,
      phone: input.phone.trim(),
      role: input.role,
      orgType: input.orgType,
      orgId: input.orgId,
      orgName: input.orgName.trim(),
      parentVendorId: input.parentVendorId || null,
      assignedClientIds: input.assignedClientIds ?? [],
      assignedVendorIds: input.assignedVendorIds ?? [],
      permissions: input.permissions,
      status: input.status,
      ...buildCreateAuditFields(actorUid),
      isActive: input.status === 'active',
    };

    await setDoc(ref, payload);
    await writeAuditLog({
      userId: actorUid,
      action: 'USER_INVITED',
      entity: 'users',
      entityId: emailKey,
      after: {
        role: payload.role,
        orgType: payload.orgType,
        orgId: payload.orgId,
        status: payload.status,
      },
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('already exists')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.CREATE, `users/${emailKey}`);
  }
}

export async function updateUserAccount(
  actorUid: string,
  emailKey: string,
  input: Omit<SaveUserInput, 'email'>,
  beforeSnapshot?: Partial<UserRecord>
): Promise<void> {
  const ref = doc(db, 'users', emailKey.toLowerCase());
  try {
    const updates = {
      name: input.name.trim(),
      phone: input.phone.trim(),
      role: input.role,
      orgType: input.orgType,
      orgId: input.orgId,
      orgName: input.orgName.trim(),
      parentVendorId: input.parentVendorId || null,
      assignedClientIds: input.assignedClientIds ?? [],
      assignedVendorIds: input.assignedVendorIds ?? [],
      permissions: input.permissions,
      status: input.status,
      isActive: input.status === 'active',
      ...buildUpdateAuditFields(actorUid),
    };

    const changedPermissions: Record<string, { before: unknown; after: unknown }> = {};
    if (beforeSnapshot?.permissions) {
      const beforePerms = normalizePermissions(beforeSnapshot.permissions);
      const afterPerms = normalizePermissions(updates.permissions);
      for (const modKey of Object.keys(afterPerms) as Array<keyof PermissionsMatrix>) {
        const b = beforePerms[modKey];
        const a = afterPerms[modKey];
        if (JSON.stringify(b) !== JSON.stringify(a)) {
          changedPermissions[String(modKey)] = { before: b, after: a };
        }
      }
    }

    await updateDoc(ref, updates);
    await writeAuditLog({
      userId: actorUid,
      action: 'USER_UPDATED',
      entity: 'users',
      entityId: emailKey.toLowerCase(),
      before: beforeSnapshot
        ? {
            role: beforeSnapshot.role,
            orgType: beforeSnapshot.orgType,
            orgId: beforeSnapshot.orgId,
            status: beforeSnapshot.status,
            ...(Object.keys(changedPermissions).length > 0
              ? {
                  changedPermissions: Object.fromEntries(
                    Object.entries(changedPermissions).map(([k, v]) => [k, v.before])
                  ),
                }
              : {}),
          }
        : undefined,
      after: {
        role: updates.role,
        orgType: updates.orgType,
        orgId: updates.orgId,
        status: updates.status,
        ...(Object.keys(changedPermissions).length > 0
          ? {
              changedPermissions: Object.fromEntries(
                Object.entries(changedPermissions).map(([k, v]) => [k, v.after])
              ),
            }
          : {}),
      },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${emailKey}`);
  }
}

export async function toggleUserStatus(
  actorUid: string,
  targetUser: UserRecord,
  nextStatus: 'active' | 'inactive'
): Promise<void> {
  const ref = doc(db, 'users', targetUser.email.toLowerCase());
  try {
    await updateDoc(ref, {
      status: nextStatus,
      isActive: nextStatus === 'active',
      ...buildUpdateAuditFields(actorUid),
    });
    await writeAuditLog({
      userId: actorUid,
      action: nextStatus === 'active' ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      entity: 'users',
      entityId: targetUser.email.toLowerCase(),
      before: { status: targetUser.status },
      after: { status: nextStatus },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${targetUser.email}`);
  }
}

export async function listScopedOrganisations(currentUser: UserRecord): Promise<{
  clients: ClientRecord[];
  vendors: VendorRecord[];
}> {
  const clients: ClientRecord[] = [];
  const vendors: VendorRecord[] = [];

  try {
    if (currentUser.orgType === 'platform') {
      const [cSnap, vSnap] = await Promise.all([
        getDocs(query(collection(db, 'clients'), where('isDeleted', '==', false), limit(100))),
        getDocs(query(collection(db, 'vendors'), where('isDeleted', '==', false), limit(200))),
      ]);
      cSnap.forEach((d) => clients.push(d.data() as ClientRecord));
      vSnap.forEach((d) => vendors.push(d.data() as VendorRecord));
    } else if (currentUser.orgType === 'client') {
      const cDoc = await getDoc(doc(db, 'clients', currentUser.orgId));
      if (cDoc.exists()) clients.push(cDoc.data() as ClientRecord);
    } else if (currentUser.orgType === 'vendor') {
      const [ownVendorSnap, subVendorsSnap] = await Promise.all([
        getDoc(doc(db, 'vendors', currentUser.orgId)),
        getDocs(
          query(
            collection(db, 'vendors'),
            where('parentVendorId', '==', currentUser.orgId),
            limit(100)
          )
        ),
      ]);
      if (ownVendorSnap.exists()) vendors.push(ownVendorSnap.data() as VendorRecord);
      subVendorsSnap.forEach((d) => {
        const v = d.data() as VendorRecord;
        if (!v.isDeleted) vendors.push(v);
      });
    } else if (currentUser.orgType === 'subvendor') {
      const subDoc = await getDoc(doc(db, 'vendors', currentUser.orgId));
      if (subDoc.exists()) vendors.push(subDoc.data() as VendorRecord);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'clients|vendors');
  }

  return { clients, vendors };
}

export async function quickCreateClient(
  actorUid: string,
  name: string,
  code: string
): Promise<ClientRecord> {
  const cleanCode = code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  const id = `cli_${cleanCode.toLowerCase()}_${Date.now().toString(36)}`;
  const payload: Omit<ClientRecord, 'createdAt' | 'updatedAt'> & {
    createdAt: ReturnType<typeof buildCreateAuditFields>['createdAt'];
    updatedAt: ReturnType<typeof buildCreateAuditFields>['updatedAt'];
  } = {
    id,
    name: name.trim(),
    code: cleanCode,
    status: 'active',
    ...buildCreateAuditFields(actorUid),
  };

  try {
    await setDoc(doc(db, 'clients', id), payload);
    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `clients/${id}`);
  }
}

export async function quickCreateVendor(
  actorUid: string,
  params: {
    legalName: string;
    code: string;
    level: 'vendor' | 'subvendor';
    parentVendorId: string | null;
  }
): Promise<VendorRecord> {
  const cleanCode = params.code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  const prefix = params.level === 'vendor' ? 'vnd' : 'sub';
  const id = `${prefix}_${cleanCode.toLowerCase()}_${Date.now().toString(36)}`;
  const payload = {
    id,
    legalName: params.legalName.trim(),
    code: cleanCode,
    level: params.level,
    parentVendorId: params.level === 'subvendor' ? params.parentVendorId : null,
    status: 'active' as const,
    ...buildCreateAuditFields(actorUid),
  };

  try {
    await setDoc(doc(db, 'vendors', id), payload);
    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `vendors/${id}`);
  }
}

export async function listUserNotifications(uid: string): Promise<NotificationRecord[]> {
  try {
    const q = query(
      collection(db, 'notifications'),
      where('userId', '==', uid),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ ...(d.data() as NotificationRecord), id: d.id }))
      .filter((n) => !n.isDeleted);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'notifications');
  }
}

export async function markNotificationRead(actorUid: string, notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      read: true,
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}
