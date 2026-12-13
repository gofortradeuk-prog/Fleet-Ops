/**
 * Reference Firebase Cloud Function v2 Scheduled Daily Compliance Check
 *
 * Deploy to Firebase Functions when Cloud Functions billing/runtime is enabled:
 *   firebase deploy --only functions:dailyComplianceCheck
 *
 * Meanwhile, FleetOps also runs an identical client-side daily sweep on app load
 * and via the "Run Daily Check" button in /compliance (throttled per day).
 */

import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';

initializeApp();

const DATABASE_ID = 'ai-studio-60e41140-77ad-4f07-b297-5211a2bb224c';

export const dailyComplianceCheck = onSchedule(
  {
    schedule: 'every day 06:00',
    timeZone: 'Asia/Kolkata',
  },
  async () => {
    const db = getFirestore(DATABASE_ID);
    const todayIso = new Date().toISOString().slice(0, 10);

    const [docsSnap, vehiclesSnap, driversSnap, usersSnap] = await Promise.all([
      db.collection('documents').where('isDeleted', '==', false).get(),
      db.collection('vehicles').where('isDeleted', '==', false).get(),
      db.collection('drivers').where('isDeleted', '==', false).get(),
      db.collection('users').where('isDeleted', '==', false).get(),
    ]);

    const batch = db.batch();
    const expiredEntityIds = new Set<string>();
    const expiringSoonVendorIds = new Set<string>();
    let expiredCount = 0;

    docsSnap.forEach((docSnap) => {
      const data = docSnap.data();
      const expiryDate = typeof data.expiryDate === 'string' ? data.expiryDate : '';
      if (!expiryDate) return;

      if (expiryDate < todayIso) {
        if (data.status !== 'Expired') {
          batch.update(docSnap.ref, {
            status: 'Expired',
            updatedAt: FieldValue.serverTimestamp(),
            updatedBy: 'system_scheduler',
          });
          expiredCount++;
        }
        expiredEntityIds.add(`${data.entityType}:${data.entityId}`);
        if (data.ownerVendorId) expiringSoonVendorIds.add(data.ownerVendorId);
      } else {
        const diffDays = Math.round(
          (Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${todayIso}T00:00:00Z`)) / 86400000
        );
        if (diffDays <= 30 && data.ownerVendorId) {
          expiringSoonVendorIds.add(data.ownerVendorId);
        }
      }
    });

    // Block expired vehicles & drivers from roster allocation
    vehiclesSnap.forEach((vSnap) => {
      const v = vSnap.data();
      if (expiredEntityIds.has(`vehicle:${v.id}`) && (v.allocatable || v.complianceStatus !== 'Expired Docs')) {
        batch.update(vSnap.ref, {
          complianceStatus: 'Expired Docs',
          allocatable: false,
          updatedAt: FieldValue.serverTimestamp(),
          updatedBy: 'system_scheduler',
        });
      }
    });

    driversSnap.forEach((dSnap) => {
      const d = dSnap.data();
      const dlExpired = typeof d.licenceExpiry === 'string' && d.licenceExpiry < todayIso;
      if (
        (dlExpired || expiredEntityIds.has(`driver:${d.id}`)) &&
        (d.allocatable || d.complianceStatus !== 'Expired Docs')
      ) {
        batch.update(dSnap.ref, {
          complianceStatus: 'Expired Docs',
          allocatable: false,
          updatedAt: FieldValue.serverTimestamp(),
          updatedBy: 'system_scheduler',
        });
      }
    });

    // Fan-out in-app notifications to Compliance Managers & affected vendors
    usersSnap.forEach((uSnap) => {
      const u = uSnap.data();
      if (!u.uid || u.status !== 'active') return;
      const shouldNotify =
        u.role === 'COMPLIANCE_MANAGER' ||
        u.role === 'SUPER_ADMIN' ||
        ((u.orgType === 'vendor' || u.orgType === 'subvendor') &&
          expiringSoonVendorIds.has(u.orgId));

      if (shouldNotify) {
        const notifRef = db.collection('notifications').doc();
        batch.set(notifRef, {
          userId: u.uid,
          type: 'COMPLIANCE_EXPIRY_ALERT',
          message: `Daily scheduled check (${todayIso}): ${expiredCount} document(s) expired today. Open Compliance Dashboard for 7/15/30-day alerts.`,
          read: false,
          link: '/compliance',
          isActive: true,
          isDeleted: false,
          createdBy: 'system_scheduler',
          updatedBy: 'system_scheduler',
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    });

    await batch.commit();
  }
);
