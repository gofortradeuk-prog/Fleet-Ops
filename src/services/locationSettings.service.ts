import { doc, getDoc, onSnapshot, setDoc, updateDoc, type Unsubscribe } from 'firebase/firestore';
import { db } from '../config/firebase';
import { buildCreateAuditFields, buildUpdateAuditFields, writeAuditLog } from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import {
  DEFAULT_CITY_FALLBACK,
  normalizeCityCode,
  setCachedDefaultCity,
  type DefaultCityCode,
} from '../lib/locationDefaults';
import type { AuditFields } from '../types/auth';

export interface LocationSettingsRecord extends AuditFields {
  id: 'location';
  defaultCity: DefaultCityCode;
}

const SETTINGS_DOC_PATH = 'settings/location';

export function buildFallbackLocationSettings(): LocationSettingsRecord {
  return {
    id: 'location',
    defaultCity: DEFAULT_CITY_FALLBACK,
    isActive: true,
    isDeleted: false,
    createdBy: 'system',
    updatedBy: 'system',
    createdAt: null,
    updatedAt: null,
  };
}

export async function getLocationSettings(): Promise<LocationSettingsRecord> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'location'));
    if (snap.exists()) {
      const data = snap.data() as Partial<LocationSettingsRecord>;
      const city = normalizeCityCode(data.defaultCity) ?? DEFAULT_CITY_FALLBACK;
      setCachedDefaultCity(city);
      return {
        id: 'location',
        defaultCity: city,
        isActive: data.isActive ?? true,
        isDeleted: data.isDeleted ?? false,
        createdBy: data.createdBy ?? 'system',
        updatedBy: data.updatedBy ?? 'system',
        createdAt: data.createdAt ?? null,
        updatedAt: data.updatedAt ?? null,
      };
    }
  } catch {
    // Non-blocking fallback to DELHI if unauthenticated or doc not yet created
  }
  setCachedDefaultCity(DEFAULT_CITY_FALLBACK);
  return buildFallbackLocationSettings();
}

export function subscribeLocationSettings(
  onUpdate: (settings: LocationSettingsRecord) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'settings', 'location'),
    (snap) => {
      if (snap.exists()) {
        const data = snap.data() as Partial<LocationSettingsRecord>;
        const city = normalizeCityCode(data.defaultCity) ?? DEFAULT_CITY_FALLBACK;
        setCachedDefaultCity(city);
        onUpdate({
          id: 'location',
          defaultCity: city,
          isActive: data.isActive ?? true,
          isDeleted: data.isDeleted ?? false,
          createdBy: data.createdBy ?? 'system',
          updatedBy: data.updatedBy ?? 'system',
          createdAt: data.createdAt ?? null,
          updatedAt: data.updatedAt ?? null,
        });
      } else {
        setCachedDefaultCity(DEFAULT_CITY_FALLBACK);
        onUpdate(buildFallbackLocationSettings());
      }
    },
    (err) => {
      setCachedDefaultCity(DEFAULT_CITY_FALLBACK);
      onError?.(err);
    }
  );
}

export async function saveLocationSettings(
  actorUid: string,
  defaultCity: DefaultCityCode
): Promise<LocationSettingsRecord> {
  const validCity = normalizeCityCode(defaultCity) ?? DEFAULT_CITY_FALLBACK;
  const ref = doc(db, 'settings', 'location');
  const existing = await getDoc(ref).catch(() => null);
  const payload = {
    id: 'location' as const,
    defaultCity: validCity,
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

    setCachedDefaultCity(validCity);

    await writeAuditLog({
      userId: actorUid,
      action: 'LOCATION_SETTINGS_UPDATED',
      entity: 'settings',
      entityId: 'location',
      after: { defaultCity: validCity },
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
    handleFirestoreError(err, OperationType.WRITE, SETTINGS_DOC_PATH);
  }
}
