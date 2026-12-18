import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider } from '../config/firebase';
import { createFullPermissions, normalizePermissions } from '../config/permissions';
import { buildCreateAuditFields, writeAuditLog } from '../lib/auditFields';
import { extractFriendlyErrorMessage, handleFirestoreError, OperationType } from '../lib/firestoreError';
import type { UserRecord } from '../types/auth';
import { useToast } from './ToastContext';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  userProfile: UserRecord | null;
  authReady: boolean;
  loading: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { showToast } = useToast();
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [userProfile, setUserProfile] = useState<UserRecord | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const loginUpdatedForUid = useRef<string | null>(null);

  const resolveUserProfile = useCallback(
    async (fbUser: FirebaseUser): Promise<UserRecord | null> => {
      const isDriverRoute =
        typeof window !== 'undefined' &&
        (window.location.pathname.startsWith('/driver') ||
          window.location.pathname.startsWith('/track/'));

      const rawEmail = fbUser.email;
      if (!rawEmail || !fbUser.emailVerified) {
        if (isDriverRoute) {
          return null;
        }
        setAuthError('Access denied – verified Google email is required.');
        await signOut(auth);
        return null;
      }

      const emailKey = rawEmail.trim().toLowerCase();
      const userDocRef = doc(db, 'users', emailKey);

      let userSnap;
      try {
        userSnap = await getDoc(userDocRef);
      } catch (err) {
        if (isDriverRoute) {
          return null;
        }
        handleFirestoreError(err, OperationType.GET, `users/${emailKey}`);
      }

      if (userSnap.exists()) {
        const data = userSnap.data() as UserRecord;
        if (data.status !== 'active' || data.isDeleted || !data.isActive) {
          if (isDriverRoute) {
            return null;
          }
          setAuthError('Access denied – contact your administrator');
          await signOut(auth);
          return null;
        }

        // First login UID link OR session login timestamp update
        const needsUidLink = !data.uid || data.uid !== fbUser.uid;
        if (needsUidLink || loginUpdatedForUid.current !== fbUser.uid) {
          try {
            await updateDoc(userDocRef, {
              uid: fbUser.uid,
              photoUrl: fbUser.photoURL ?? data.photoUrl ?? null,
              lastLoginAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
              updatedBy: fbUser.uid,
            });
            loginUpdatedForUid.current = fbUser.uid;

            if (needsUidLink) {
              await writeAuditLog({
                userId: fbUser.uid,
                action: 'USER_UID_LINKED',
                entity: 'users',
                entityId: emailKey,
                after: { uid: fbUser.uid, email: emailKey },
              });
            }
            await writeAuditLog({
              userId: fbUser.uid,
              action: 'USER_LOGIN',
              entity: 'users',
              entityId: emailKey,
              after: {
                email: emailKey,
                role: data.role,
                orgType: data.orgType,
                orgId: data.orgId,
              },
            });
          } catch (err) {
            if (!isDriverRoute) {
              handleFirestoreError(err, OperationType.UPDATE, `users/${emailKey}`);
            }
          }
        }

        return {
          ...data,
          uid: fbUser.uid,
          photoUrl: fbUser.photoURL ?? data.photoUrl ?? null,
          permissions: normalizePermissions(data.permissions),
        };
      }

      if (isDriverRoute) {
        // Driver Gmail user has no /users portal doc; keep Firebase Auth session intact for DriverAppPage.
        return null;
      }

      // User record does not exist: check if this is first-run bootstrap
      const bootstrapRef = doc(db, 'settings', 'bootstrap');
      let bootstrapSnap;
      try {
        bootstrapSnap = await getDoc(bootstrapRef);
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, 'settings/bootstrap');
      }

      if (!bootstrapSnap.exists()) {
        const displayName =
          fbUser.displayName?.trim() && fbUser.displayName.trim().length >= 2
            ? fbUser.displayName.trim().slice(0, 100)
            : emailKey.split('@')[0].slice(0, 100);

        const newSuperAdmin: Omit<UserRecord, 'createdAt' | 'updatedAt' | 'lastLoginAt'> & {
          createdAt: ReturnType<typeof serverTimestamp>;
          updatedAt: ReturnType<typeof serverTimestamp>;
          lastLoginAt: ReturnType<typeof serverTimestamp>;
        } = {
          uid: fbUser.uid,
          name: displayName,
          email: emailKey,
          phone: fbUser.phoneNumber || '',
          role: 'SUPER_ADMIN',
          orgType: 'platform',
          orgId: 'platform',
          orgName: 'FleetOps Platform',
          parentVendorId: null,
          permissions: createFullPermissions(),
          status: 'active',
          photoUrl: fbUser.photoURL ?? null,
          lastLoginAt: serverTimestamp(),
          ...buildCreateAuditFields(fbUser.uid),
        };

        try {
          const batch = writeBatch(db);
          batch.set(userDocRef, newSuperAdmin);
          batch.set(bootstrapRef, {
            bootstrappedBy: fbUser.uid,
            bootstrappedEmail: emailKey,
            ...buildCreateAuditFields(fbUser.uid),
          });
          await batch.commit();
          loginUpdatedForUid.current = fbUser.uid;

          await writeAuditLog({
            userId: fbUser.uid,
            action: 'SUPER_ADMIN_BOOTSTRAP',
            entity: 'users',
            entityId: emailKey,
            after: { role: 'SUPER_ADMIN', email: emailKey },
          });

          showToast({
            variant: 'success',
            title: 'Super Admin bootstrapped',
            description: `${emailKey} is now configured as the primary Super Admin.`,
          });

          return {
            ...newSuperAdmin,
            createdAt: null,
            updatedAt: null,
            lastLoginAt: null,
          };
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `users/${emailKey}`);
        }
      }

      // Not invited and bootstrap already completed
      setAuthError('Access denied – contact your administrator');
      await signOut(auth);
      return null;
    },
    [showToast]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setLoading(true);
      const isDriverRoute =
        typeof window !== 'undefined' &&
        (window.location.pathname.startsWith('/driver') ||
          window.location.pathname.startsWith('/track/'));

      if (!fbUser) {
        setFirebaseUser(null);
        setUserProfile(null);
        loginUpdatedForUid.current = null;
        setAuthReady(true);
        setLoading(false);
        return;
      }

      try {
        const profile = await resolveUserProfile(fbUser);
        if (profile) {
          setFirebaseUser(fbUser);
          setUserProfile(profile);
          setAuthError(null);
        } else if (isDriverRoute) {
          setFirebaseUser(fbUser);
          setUserProfile(null);
          setAuthError(null);
        } else {
          setFirebaseUser(null);
          setUserProfile(null);
        }
      } catch (err) {
        if (isDriverRoute) {
          setFirebaseUser(fbUser);
          setUserProfile(null);
        } else {
          const friendly = extractFriendlyErrorMessage(err);
          setAuthError(friendly);
          setFirebaseUser(null);
          setUserProfile(null);
          try {
            await signOut(auth);
          } catch {
            // Ignore signout cleanup error
          }
        }
      } finally {
        setAuthReady(true);
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, [resolveUserProfile]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
      // onAuthStateChanged handles invite check & UID linking
    } catch (err) {
      setLoading(false);
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('Google sign-in popup was closed before completing.');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Popup was blocked by your browser. Please allow popups and try again.');
      } else {
        setAuthError(extractFriendlyErrorMessage(err));
      }
    }
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
    setFirebaseUser(null);
    setUserProfile(null);
    setAuthError(null);
    loginUpdatedForUid.current = null;
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!auth.currentUser) return;
    const profile = await resolveUserProfile(auth.currentUser);
    setUserProfile(profile);
  }, [resolveUserProfile]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        userProfile,
        authReady,
        loading,
        authError,
        signInWithGoogle,
        signOutUser,
        refreshProfile,
        clearAuthError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
