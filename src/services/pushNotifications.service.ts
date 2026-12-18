import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { getApp } from 'firebase/app';
import { auth, db } from '../config/firebase';
import { buildCreateAuditFields, buildUpdateAuditFields } from '../lib/auditFields';

export interface PushRegistrationResult {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  token: string | null;
  reason?: string;
}

export async function isWebPushSupported(): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  try {
    return await isSupported();
  } catch {
    return false;
  }
}

export async function registerUserPushToken(params: {
  uid: string;
  userType: 'portal' | 'driver';
  driverId?: string | null;
  requestPermission?: boolean;
}): Promise<PushRegistrationResult> {
  const supported = await isWebPushSupported();
  if (!supported) {
    return {
      supported: false,
      permission: 'unsupported',
      token: null,
      reason: 'Browser notifications or FCM Web Push are not supported in this context.',
    };
  }

  let permission = Notification.permission;
  if (permission === 'default' && params.requestPermission) {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    return {
      supported: true,
      permission,
      token: null,
      reason:
        permission === 'denied'
          ? 'Browser notifications are blocked. Enable notifications in browser site settings.'
          : 'Notification permission has not been granted yet.',
    };
  }

  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.uid !== params.uid) {
    return {
      supported: true,
      permission,
      token: null,
      reason: 'Active authenticated session is required.',
    };
  }

  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY;
  if (!vapidKey) {
    // Store preference readiness cleanly without attempting invalid VAPID call
    return {
      supported: true,
      permission,
      token: null,
      reason: 'Browser permission granted. Add VITE_FIREBASE_VAPID_KEY in environment to activate FCM push delivery.',
    };
  }

  try {
    const messaging = getMessaging(getApp());
    const swReg =
      'serviceWorker' in navigator
        ? await navigator.serviceWorker.getRegistration().catch(() => undefined)
        : undefined;
    const token = await getToken(messaging, {
      vapidKey,
      ...(swReg ? { serviceWorkerRegistration: swReg } : {}),
    });
    if (!token) {
      return { supported: true, permission, token: null, reason: 'Could not obtain FCM token.' };
    }

    const tokenId =
      params.userType === 'driver' && params.driverId
        ? `fcm_drv_${params.driverId}`
        : `fcm_usr_${params.uid}`;
    const ref = doc(db, 'deviceTokens', tokenId);
    const existing = await getDoc(ref).catch(() => null);
    const nowIso = new Date().toISOString();
    const payload = {
      id: tokenId,
      token,
      authUid: params.uid,
      userType: params.userType,
      driverId: params.driverId ?? null,
      deviceLabel: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 120) : 'Web Browser',
      active: true,
      lastSeenAt: nowIso,
    };

    if (existing?.exists()) {
      await updateDoc(ref, {
        ...payload,
        ...buildUpdateAuditFields(params.uid),
      });
    } else {
      await setDoc(ref, {
        ...payload,
        ...buildCreateAuditFields(params.uid),
      });
    }

    return { supported: true, permission, token };
  } catch (err) {
    return {
      supported: true,
      permission,
      token: null,
      reason: err instanceof Error ? err.message : 'Unable to register FCM device token.',
    };
  }
}

export async function revokeUserPushToken(params: {
  uid: string;
  userType: 'portal' | 'driver';
  driverId?: string | null;
}): Promise<void> {
  const tokenId =
    params.userType === 'driver' && params.driverId
      ? `fcm_drv_${params.driverId}`
      : `fcm_usr_${params.uid}`;
  try {
    const ref = doc(db, 'deviceTokens', tokenId);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        active: false,
        ...buildUpdateAuditFields(params.uid),
      });
    }
  } catch {
    // Best-effort revocation
  }
}

export async function listenForegroundPushMessages(
  onPayload: (title: string, body: string) => void
): Promise<() => void> {
  const supported = await isWebPushSupported();
  if (!supported || !import.meta.env.VITE_FIREBASE_VAPID_KEY) {
    return () => undefined;
  }
  try {
    const messaging = getMessaging(getApp());
    return onMessage(messaging, (payload) => {
      const title = payload.notification?.title || 'FleetOps Notification';
      const body = payload.notification?.body || '';
      onPayload(title, body);
    });
  } catch {
    return () => undefined;
  }
}
