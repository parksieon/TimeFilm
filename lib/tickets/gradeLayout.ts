import { randomUUID } from 'node:crypto';
import type { DocumentReference } from 'firebase-admin/firestore';
import type { SeatGrade } from './firestoreSchema';
import { fetchGradeLayout, type SeatStatusParams } from './interpark';
import type { BlockGrades } from './seatBitmap';
import { fitsBlock } from './seatBitmap';

type CachedLayout = {
  key: string; maps: Record<string, BlockGrades>; expires: number; retryAfter: number;
  nextCheck: Record<string, number>;
  lease?: string; leaseUntil?: number;
};

export async function loadGradeLayout(ref: DocumentReference, params: SeatStatusParams, grades: SeatGrade[],
  candidates: Record<string, string>, current: Record<string, string>, cacheOnly = false) {
  const key = JSON.stringify([params.goodsCode, params.placeCode, params.playSeq, grades]);
  const layoutRef = ref.collection('layout').doc('seatMeta');
  const now = Date.now();
  const fresh = (v?: CachedLayout): CachedLayout => v?.key === key && v.expires > now ? v : {
    key, maps: {}, expires: now + 60 * 60_000, retryAfter: 0, nextCheck: {},
  };
  const cached = fresh((await layoutRef.get()).data() as CachedLayout | undefined);
  if (cacheOnly || cached.retryAfter > now) return cached;
  // Two small metadata requests per run gradually fill even a large hall.
  const urgent = params.blockCodes.filter(code => {
    const mask = candidates[code];
    if (!mask || !grades.length) return false;
    const map = cached.maps[code];
    if (!fitsBlock(current[code], map)) return true;
    for (let i = 0; i < mask.length; i++) {
      const nibble = parseInt(mask[i], 16);
      for (let bit = 0; nibble && bit < 4; bit++)
        if ((nibble & (8 >> bit)) && !map.codes[4 * i + bit]) return true;
    }
    return false;
  });
  const missing = params.blockCodes.filter(code => !cached.maps[code]);
  const due = [...new Set([...urgent, ...missing])].filter(code => !(cached.nextCheck[code] > now)).slice(0, 4);
  if (!due.length) return cached;
  const lease = randomUUID();
  const admitted = await ref.firestore.runTransaction(async tx => {
    const [doc, parent] = await Promise.all([tx.get(layoutRef), tx.get(ref)]);
    const value = fresh(doc.data() as CachedLayout | undefined);
    const at = Date.now();
    if ((parent.get('state.retryAfter') ?? 0) > at || value.retryAfter > at ||
      (value.leaseUntil ?? 0) > at || due.some(code => (value.nextCheck[code] ?? 0) > at)) return false;
    tx.set(layoutRef, { ...value, lease, leaseUntil: at + 30_000 });
    return true;
  });
  if (!admitted) return cached;
  const fetched = await fetchGradeLayout({ ...params, blockCodes: due }, grades);
  return ref.firestore.runTransaction(async tx => {
    const value = fresh((await tx.get(layoutRef)).data() as CachedLayout | undefined);
    if (value.lease !== lease) return value;
    delete value.lease;
    delete value.leaseUntil;
    Object.assign(value.maps, fetched.maps);
    for (const code of due) value.nextCheck[code] = now + (fetched.maps[code] ? 1 : 15) * 60_000;
    value.retryAfter = Math.max(value.retryAfter, fetched.retryAfter);
    if (Buffer.byteLength(JSON.stringify(value)) < 600_000) tx.set(layoutRef, value);
    return value;
  });
}
