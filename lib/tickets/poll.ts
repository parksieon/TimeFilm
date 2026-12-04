import { Timestamp, type DocumentSnapshot } from 'firebase-admin/firestore';
import { fetchSeatStatus } from './interpark';
import { loadGradeLayout } from './gradeLayout';
import { availableByGrade, fitsBlock, newlyAvailable, personalChanges, type BlockGrades } from './seatBitmap';
import { pushToUser } from './fcm';
import type { ConcertDoc, ConcertState, SubscriberDoc } from './firestoreSchema';

export type PollOutcome = {
  goodsCode: string;
  ok: boolean;
  notified?: number;
  increased?: { code: string; delta: number; label: string }[];
  error?: string;
};

export async function pollConcert(doc: DocumentSnapshot): Promise<PollOutcome> {
  const data = doc.data() as ConcertDoc | undefined;
  if (!data?.blocks?.length) return { goodsCode: doc.id, ok: false, error: 'no blocks' };
  const { goodsCode, placeCode, playSeq, blocks } = data;
  const started = Timestamp.now();
  if ((data.state?.retryAfter ?? 0) > started.toMillis()) {
    return { goodsCode, ok: false, error: 'limited' };
  }
  const params = { goodsCode, placeCode, playSeq, blockCodes: blocks.map(b => b.code) };
  const result = await fetchSeatStatus(params);
  const measured = Object.keys(result.bits);
  const catalog = data.grades ?? [];
  let maps: Record<string, BlockGrades> = {};
  let retryAfter = result.retryAfter;
  if (measured.length && !retryAfter) {
    const candidates = newlyAvailable(data.state?.blockBits ?? {}, result.bits, {}, data.state?.pendingGradeBits).pending;
    const layout = await loadGradeLayout(doc.ref, { ...params, blockCodes: measured }, catalog, candidates, result.bits);
    maps = layout.maps;
    retryAfter = layout.retryAfter;
  }
  // Overlapping cron invocations must not notify twice or overwrite a newer snapshot.
  const changes = await doc.ref.firestore.runTransaction(async tx => {
    const current = (await tx.get(doc.ref)).data() as ConcertDoc | undefined;
    if (!current?.enabled || (current.state?.checkedAt?.toMillis() ?? 0) >= started.toMillis()) return [];
    const previous = current.state;
    if (!measured.length) {
      tx.update(doc.ref, { 'state.checkedAt': started, 'state.readStatus': result.status, 'state.retryAfter': retryAfter });
      return [];
    }
    const blockTotal: Record<string, number> = {};
    const blockGradeAvail: Record<string, Record<string, number>> = {};
    const gradedSeats: Record<string, number> = {};
    const mappedBlocks: string[] = [];
    for (const code of measured) {
      const map = maps[code];
      if (!fitsBlock(result.bits[code], map)) continue;
      blockTotal[code] = map.size;
      gradedSeats[code] = map.codes.filter(Boolean).length;
      blockGradeAvail[code] = availableByGrade(result.bits[code], map);
      if (map.codes.length === map.size && map.codes.every(Boolean)) mappedBlocks.push(code);
    }
    const diff = newlyAvailable(previous?.blockBits ?? {}, result.bits, maps, previous?.pendingGradeBits);
    const state: ConcertState = {
      pendingGradeBits: diff.pending,
      gradedSeats, blockGradeAvail,
      blockBits: { ...previous?.blockBits, ...result.bits }, blockAvail: result.blockAvail, blockTotal,
      totalAvail: result.totalAvail, totalSeats: Object.values(blockTotal).reduce((a, b) => a + b, 0),
      measuredBlocks: measured.length, mappedBlocks, updatedAt: started, checkedAt: started,
      readStatus: result.status, retryAfter,
    };
    tx.update(doc.ref, { state, updatedAt: started });
    return diff.changes;
  });

  if (!changes.length) return { goodsCode, ok: measured.length > 0, notified: 0, ...(measured.length ? {} : { error: result.status }) };
  const labels = new Map(blocks.map(b => [b.code, b.label]));
  const increased = changes.filter(c => c.delta > 0).map(c => ({ code: c.code, delta: c.delta, label: labels.get(c.code) ?? c.code }));
  const subs = await doc.ref.collection('subscribers').where('enabled', '==', true).get();
  const deliveries = await Promise.allSettled(subs.docs.map(async s => {
    const sub = s.data() as SubscriberDoc;
    // A malformed saved filter must never expand a subscription to all grades.
    if (sub.gradeCodes !== undefined && !Array.isArray(sub.gradeCodes)) return false;
    const hits = personalChanges(changes, (sub.blocks ?? []).map(b => b.code), sub.gradeCodes, catalog);
    if (!hits.length) return false;
    const body = hits.map(h => [h.gradeName, labels.get(h.code) ?? h.code, `+${h.delta}석`].filter(Boolean).join(' ')).join(', ');
    const { sent } = await pushToUser(s.id, { title: `${data.name} 취소표`, body, url: `/tickets/${doc.id}` });
    return sent > 0;
  }));
  const notified = deliveries.filter(d => d.status === 'fulfilled' && d.value).length;
  if (increased.length) await doc.ref.collection('alerts').add({
    increasedBlocks: increased, totalDelta: increased.reduce((sum, b) => sum + b.delta, 0),
    sentAt: started, notifiedCount: notified,
  });
  return { goodsCode, ok: true, notified, increased };
}
