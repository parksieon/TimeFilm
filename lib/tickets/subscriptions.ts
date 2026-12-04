import { FieldPath, type DocumentSnapshot } from 'firebase-admin/firestore';
import { adminDb } from '../firebase/admin';
import type { BlockSpec, ConcertDoc, SubscriberDoc, SubscriptionRow, VenueTemplate } from './firestoreSchema';
import { getVenuePreset } from './venues';
import type { BlockGroup } from './seatLayoutResolver';

export async function venueGroups(template: VenueTemplate, placeCode: string, fallback: BlockSpec[] = []): Promise<BlockGroup[]> {
  const preset = getVenuePreset(template);
  if (preset) return preset.groups;
  const doc = await adminDb().collection('venues').doc(placeCode).get();
  return doc.get('groups') ?? [{ title: '구역', blocks: fallback }];
}

export async function listSubscriptions(uid: string): Promise<SubscriptionRow[]> {
  const db = adminDb();
  let subscriptions: DocumentSnapshot[];
  try {
    const result = await db.collectionGroup('subscribers').where('uid', '==', uid).get();
    subscriptions = result.docs;
  } catch (error) {
    // Older installations have no collection-group index. Read only the caller's
    // own subscriber document under each concert.
    if ((error as { code?: number }).code !== 9) throw error;
    subscriptions = [];
    const concerts = db.collection('concerts').orderBy(FieldPath.documentId()).select().limit(100);
    let page = await concerts.get();
    while (!page.empty) {
      const refs = page.docs.map(c => c.ref.collection('subscribers').doc(uid));
      subscriptions.push(...(await db.getAll(...refs)).filter(s => s.exists));
      if (page.size < 100) break;
      page = await concerts.startAfter(page.docs[page.size - 1]).get();
    }
  }
  const own = subscriptions.filter(s => s.id === uid && s.ref.parent.parent?.parent.path === 'concerts');
  if (!own.length) return [];
  const parents = await db.getAll(...own.map(s => s.ref.parent.parent!));
  return parents.flatMap((snap, i) => {
    if (!snap.exists) return [];
    const c = snap.data() as ConcertDoc;
    const sub = own[i].data() as SubscriberDoc;
    return [{
      id: snap.id, goodsCode: c.goodsCode, name: c.name, playSeq: c.playSeq,
      enabled: sub.enabled, myBlocks: (sub.blocks ?? []).length,
      gradeNames: (sub.gradeCodes ?? []).map(code => c.grades?.find(g => g.code === code)?.name ?? code),
      hasSnapshot: !!c.state?.measuredBlocks, readStatus: c.state?.readStatus, retryAfter: c.state?.retryAfter,
      exactSize: !!c.state?.measuredBlocks && Object.keys(c.state?.blockTotal ?? {}).length === c.state.measuredBlocks,
      totalAvail: c.state?.totalAvail ?? 0, totalSeats: c.state?.totalSeats ?? 0,
      updatedAt: c.state?.updatedAt?.toMillis() ?? null,
      playStartDate: c.playStartDate, playEndDate: c.playEndDate,
    }];
  });
}
