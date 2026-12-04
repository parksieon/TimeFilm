import { randomUUID } from 'node:crypto';
import { Timestamp, type DocumentReference } from 'firebase-admin/firestore';
import { fetchSeatStatus, type SeatStatusParams, type SeatStatusResult } from './interpark';

const FRESH_MS = 60_000;
// At most seven sequential five-second seatStatus requests fit in a reservation.
const LEASE_MS = 60_000;

type SavedRead = { key: string; at: number; result: SeatStatusResult };
type Gate = { saved?: SavedRead; lease?: string; leaseUntil?: number; retryAfter?: number };
type Read = { kind: 'ready'; value: SavedRead } | { kind: 'limited' | 'busy'; until: number };

export function hasPendingSeatRead(pendingAt: number | undefined, processedAt: number, now: number) {
  return !!pendingAt && pendingAt > processedAt && now - pendingAt < 120_000;
}

export async function sharedSeatRead(concert: DocumentReference, params: SeatStatusParams, forPoll = false): Promise<Read> {
  const gate = concert.collection('pollCache').doc('status');
  const key = JSON.stringify([params.goodsCode, params.placeCode, params.playSeq, [...new Set(params.blockCodes)].sort()]);
  const lease = randomUUID();
  const claim = await concert.firestore.runTransaction(async tx => {
    const [current, concertSnap] = await Promise.all([tx.get(gate), tx.get(concert)]);
    const data = (current.data() ?? {}) as Gate;
    const now = Date.now();
    const until = Math.max(data.retryAfter ?? 0, concertSnap.get('state.retryAfter') ?? 0);
    if (until > now) {
      const checked = concertSnap.get('state.checkedAt')?.toMillis?.() ?? 0;
      if (forPoll && data.saved?.key === key && data.saved.at === concertSnap.get('state.pendingSeatReadAt')
        && hasPendingSeatRead(data.saved.at, checked, now)) return { kind: 'ready', value: data.saved } as const;
      return { kind: 'limited', until } as const;
    }
    if (data.saved?.key === key && now < data.saved.at + FRESH_MS) return { kind: 'ready', value: data.saved } as const;
    if ((data.leaseUntil ?? 0) > now) return { kind: 'busy', until: data.leaseUntil! } as const;
    tx.set(gate, { lease, leaseUntil: now + LEASE_MS }, { merge: true });
    return null;
  });
  if (claim) return claim;

  const result = await fetchSeatStatus(params);
  const saved = { key, result, at: Date.now() };
  return concert.firestore.runTransaction(async tx => {
    const [snap, parent] = await Promise.all([tx.get(gate), tx.get(concert)]);
    const data = (snap.data() ?? {}) as Gate;
    const now = Date.now();
    const until = Math.max(data.retryAfter ?? 0, parent.get('state.retryAfter') ?? 0, result.retryAfter);
    const owned = data.lease === lease;
    // Map fields must be replaced so a new performance layout cannot inherit old bits.
    if (owned) tx.set(gate, { saved, retryAfter: until, leaseUntil: 0 });
    else if (until > now) tx.set(gate, { retryAfter: until }, { merge: true });
    if (parent.exists && (until > now || (owned && parent.get('state.readStatus') === 'limited'))) {
      tx.set(concert.collection('signals').doc('status'), { observedAt: Timestamp.now() });
    }
    if (parent.exists && until > now) {
      tx.update(concert, { 'state.retryAfter': until, 'state.readStatus': 'limited', 'state.lastRequestAt': now,
        ...(owned && Object.keys(result.bits).length ? { 'state.pendingSeatReadAt': saved.at } : {}) });
    } else if (parent.exists && owned && parent.get('state.readStatus') === 'limited') {
      tx.update(concert, { 'state.retryAfter': 0, 'state.readStatus': result.status, 'state.lastRequestAt': now });
    }
    if (until > now && (!owned || !Object.keys(result.bits).length)) return { kind: 'limited', until } as const;
    if (!owned) return { kind: 'busy', until: Math.max(now + 1000, data.leaseUntil ?? 0) } as const;
    return { kind: 'ready', value: saved } as const;
  });
}
