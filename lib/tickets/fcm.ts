// /lib/tickets/fcm.ts
// Server-side push delivery using Firebase Admin SDK.
// 토큰 저장소: users/{uid}/devices/{tokenId} 서브컬렉션.
// Cleans up tokens that the FCM API reports as invalid by deleting that device doc.
import { adminDb, adminMessaging } from '../firebase/admin';
import { deviceKey } from './deviceOwner';
import { FieldPath, type DocumentReference } from 'firebase-admin/firestore';
import type { FcmToken } from './firestoreSchema';

type PushPayload = {
  title: string;
  body: string;
  url: string;          // deep-link, e.g. /tickets/26004120
};

const INVALID_TOKEN_ERRORS = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

export async function pushToUser(uid: string, payload: PushPayload): Promise<{ sent: number; pruned: number }> {
  const db = adminDb();
  const devicesSnap = await db.collection('users').doc(uid).collection('devices').get();
  if (devicesSnap.empty) return { sent: 0, pruned: 0 };

  const saved = devicesSnap.docs.map(d => ({ ref: d.ref, token: (d.data() as FcmToken).token }))
    .filter(d => typeof d.token === 'string' && d.token.length > 0);
  if (!saved.length) return { sent: 0, pruned: 0 };
  const bindings = await db.getAll(...saved.map(d => db.collection('ticketDeviceOwners').doc(deviceKey(d.token))));
  const owners = new Map(saved.map((d, i) => [d.token, bindings[i].exists ? bindings[i].get('uid') : undefined]));
  if (bindings.some(b => !b.exists)) {
    const missing = new Map(saved.filter(d => owners.get(d.token) === undefined).map(d => [d.token, [] as string[]]));
    const directory = db.collectionGroup('devices');
    try {
      for (const [token, matches] of missing) {
        const docs = await directory.where('token', '==', token).select('token').limit(2).get();
        for (const doc of docs.docs) if (doc.ref.parent.parent?.parent.path === 'users') matches.push(doc.ref.parent.parent.id);
      }
    } catch (error) {
      if ((error as { code?: number }).code !== 9) throw error;
      // Collection-group field indexes are optional in older projects. Page the directory only during migration.
      for (const matches of missing.values()) matches.length = 0;
      const query = directory.orderBy(FieldPath.documentId()).select('token').limit(200);
      let page = await query.get();
      while (!page.empty) {
        for (const doc of page.docs) {
          const matches = missing.get(doc.get('token'));
          if (matches && matches.length < 2 && doc.ref.parent.parent?.parent.path === 'users') matches.push(doc.ref.parent.parent.id);
        }
        if (page.size < 200 || [...missing.values()].every(matches => matches.length > 1)) break;
        page = await query.startAfter(page.docs[page.size - 1]).get();
      }
    }
    for (const [token, matches] of missing) {
      const ownerRef = db.collection('ticketDeviceOwners').doc(deviceKey(token));
      const bound = await db.runTransaction(async tx => {
        const prior = await tx.get(ownerRef);
        if (prior.exists) return prior.get('uid');
        const unique = matches.length === 1 ? matches[0] : null;
        tx.set(ownerRef, { uid: unique, needsConfirmation: !unique });
        return unique;
      });
      owners.set(token, bound);
    }
  }
  const devices = saved.filter(d => owners.get(d.token) === uid);
  if (!devices.length) return { sent: 0, pruned: 0 };
  const tokenStrings = devices.map(d => d.token);

  const res = await adminMessaging().sendEachForMulticast({
    tokens: tokenStrings,
    notification: { title: payload.title, body: payload.body },
    webpush: {
      notification: { title: payload.title, body: payload.body, icon: '/tickets/icon-192.png' },
      fcmOptions: { link: new URL(payload.url, 'https://timefilm.vercel.app').href },
    },
    data: { url: payload.url },
  });

  const invalidRefs: DocumentReference[] = [];
  res.responses.forEach((r, i) => {
    if (!r.success && r.error && INVALID_TOKEN_ERRORS.has(r.error.code)) {
      invalidRefs.push(devices[i].ref);
    }
  });

  if (invalidRefs.length > 0) {
    const batch = db.batch();
    for (const ref of invalidRefs) batch.delete(ref);
    await batch.commit();
  }

  return { sent: res.successCount, pruned: invalidRefs.length };
}
