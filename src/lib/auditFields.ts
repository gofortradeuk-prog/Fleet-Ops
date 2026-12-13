import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from '../config/firebase';
import { handleFirestoreError, OperationType } from './firestoreError';

export function buildCreateAuditFields(actorUid: string) {
  return {
    isActive: true,
    isDeleted: false,
    createdBy: actorUid,
    updatedBy: actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export function buildUpdateAuditFields(actorUid: string) {
  return {
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  };
}

export async function writeAuditLog(params: {
  userId: string;
  action: string;
  entity: string;
  entityId: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}): Promise<void> {
  const path = 'auditLogs';
  try {
    await addDoc(collection(db, path), {
      userId: params.userId,
      action: params.action,
      entity: params.entity,
      entityId: params.entityId,
      ...(params.before ? { before: params.before } : {}),
      ...(params.after ? { after: params.after } : {}),
      timestamp: serverTimestamp(),
      ...buildCreateAuditFields(params.userId),
    });
  } catch (error) {
    // Audit logging shouldn't break primary UI flow if non-critical, but still surface structured info
    console.warn('Audit log write warning:', error);
    if (error instanceof Error && error.message.includes('internal')) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }
}
