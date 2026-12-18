/**
 * Scheduled Firebase Cloud Function v2 for GPS Tracking History Retention
 *
 * Purges expired trackPoints chunks whose expiresAtMs timestamp has passed,
 * honoring the runtime toggle stored at settings/integrations.
 *
 * Deploy when Cloud Functions billing/runtime is enabled:
 *   firebase deploy --only functions:purgeExpiredTrackPoints
 */

import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';

initializeApp();

const DATABASE_ID = 'ai-studio-60e41140-77ad-4f07-b297-5211a2bb224c';
const BATCH_LIMIT = 400;
const MAX_BATCHES_PER_RUN = 25;

export const purgeExpiredTrackPoints = onSchedule(
  {
    schedule: 'every day 02:30',
    timeZone: 'Asia/Kolkata',
  },
  async () => {
    const db = getFirestore(DATABASE_ID);

    const integrationsSnap = await db.collection('settings').doc('integrations').get();
    if (integrationsSnap.exists) {
      const cfg = integrationsSnap.data();
      if (cfg && cfg.retentionAutoPurgeEnabled === false) {
        return;
      }
    }

    const nowMs = Date.now();
    for (let round = 0; round < MAX_BATCHES_PER_RUN; round++) {
      const expiredSnap = await db
        .collection('trackPoints')
        .where('expiresAtMs', '<=', nowMs)
        .limit(BATCH_LIMIT)
        .get();

      if (expiredSnap.empty) {
        break;
      }

      const batch = db.batch();
      expiredSnap.forEach((docSnap) => {
        batch.delete(docSnap.ref);
      });
      await batch.commit();

      if (expiredSnap.size < BATCH_LIMIT) {
        break;
      }
    }
  }
);
