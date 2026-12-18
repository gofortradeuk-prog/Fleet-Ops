import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { buildCreateAuditFields, buildUpdateAuditFields, writeAuditLog } from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import type { IntegrationSettingsConfig } from '../types/notifications';

const ENV_MAPS_API_KEY =
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() ?? '';

export async function getIntegrationSettings(): Promise<IntegrationSettingsConfig> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'integrations'));
    if (snap.exists()) {
      return snap.data() as IntegrationSettingsConfig;
    }
  } catch {
    // Non-blocking fallback when unauthenticated or not yet created
  }
  return {
    id: 'integrations',
    googleMapsApiKey: '',
    emailIntegrationNote: 'Templates stored for zero-cost mailto and future webhook integration.',
    retentionAutoPurgeEnabled: true,
    isActive: true,
    isDeleted: false,
    createdBy: 'system',
    updatedBy: 'system',
    createdAt: null,
    updatedAt: null,
  };
}

export async function saveIntegrationSettings(
  actorUid: string,
  input: {
    googleMapsApiKey?: string;
    emailIntegrationNote?: string;
    retentionAutoPurgeEnabled?: boolean;
  }
): Promise<IntegrationSettingsConfig> {
  const ref = doc(db, 'settings', 'integrations');
  const existing = await getDoc(ref).catch(() => null);
  const cleanKey = (input.googleMapsApiKey ?? '').trim().slice(0, 128);
  const payload = {
    id: 'integrations' as const,
    googleMapsApiKey: cleanKey,
    emailIntegrationNote: (input.emailIntegrationNote ?? '').trim().slice(0, 300),
    retentionAutoPurgeEnabled: input.retentionAutoPurgeEnabled !== false,
  };

  try {
    if (existing?.exists()) {
      await updateDoc(ref, {
        ...payload,
        ...buildUpdateAuditFields(actorUid),
      });
    } else {
      await setDoc(ref, {
        ...payload,
        ...buildCreateAuditFields(actorUid),
      });
    }

    await writeAuditLog({
      userId: actorUid,
      action: 'INTEGRATION_SETTINGS_UPDATED',
      entity: 'settings',
      entityId: 'integrations',
      after: {
        hasCustomMapsKey: Boolean(cleanKey),
        retentionAutoPurgeEnabled: payload.retentionAutoPurgeEnabled,
      },
    });

    return {
      ...payload,
      isActive: true,
      isDeleted: false,
      createdBy: actorUid,
      updatedBy: actorUid,
      createdAt: null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/integrations');
  }
}

export async function resolveRuntimeMapsApiKey(): Promise<string> {
  if (ENV_MAPS_API_KEY) return ENV_MAPS_API_KEY;
  const cfg = await getIntegrationSettings();
  return cfg.googleMapsApiKey?.trim() || '';
}

export function getEnvMapsApiKey(): string {
  return ENV_MAPS_API_KEY;
}
