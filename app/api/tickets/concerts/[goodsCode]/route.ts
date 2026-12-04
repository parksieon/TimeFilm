// /app/api/tickets/concerts/[goodsCode]/route.ts
// PATCH: update caller's subscription (blocks, enabled)
// DELETE: unsubscribe (decrement subscriberCount; flip concert.enabled=false if last)
import { NextResponse } from 'next/server';
import { Timestamp } from 'firebase-admin/firestore';
import { fetchGoodsSummary } from '@/lib/tickets/interparkMeta';
import { validSelection } from '@/lib/tickets/seatBitmap';
import { getAuth } from 'firebase-admin/auth';
import { adminDb } from '@/lib/firebase/admin';
import type { BlockSpec, ConcertDoc } from '@/lib/tickets/firestoreSchema';
import { venueGroups } from '@/lib/tickets/subscriptions';

export const runtime = 'nodejs';

async function requireUid(req: Request): Promise<string> {
  const header = req.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) throw new Error('UNAUTHENTICATED');
  const decoded = await getAuth().verifyIdToken(header.slice('Bearer '.length));
  return decoded.uid;
}

type PatchBody = {
  blockCodes?: string[];
  gradeCodes?: string[];
  blocks?: BlockSpec[];
  enabled?: boolean;
};

export async function GET(req: Request, { params }: { params: Promise<{ goodsCode: string }> }) {
  let uid: string;
  try { uid = await requireUid(req); } catch { return new NextResponse('Unauthorized', { status: 401 }); }
  const { goodsCode: id } = await params;
  const ref = adminDb().collection('concerts').doc(id);
  const [concert, sub] = await Promise.all([ref.get(), ref.collection('subscribers').doc(uid).get()]);
  if (!concert.exists || !sub.exists) return NextResponse.json({ error: '구독한 공연이 아닙니다.' }, { status: 404 });
  const data = concert.data() as ConcertDoc;
  let grades = data.grades;
  if (!grades?.length) {
    const meta = await fetchGoodsSummary(data.goodsCode).catch(() => null);
    if (!meta) return NextResponse.json({ error: '공연의 등급 목록을 불러올 수 없습니다.' }, { status: 502 });
    grades = meta.grades;
    if (grades.length) await ref.update({ grades });
  }
  return NextResponse.json({ grades, gradeCodes: sub.get('gradeCodes') ?? [], groups: await venueGroups(data.venueTemplate, data.placeCode, data.blocks), blocks: sub.get('blocks') ?? [] },
    { headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization' } });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ goodsCode: string }> }) {
  let uid: string;
  try { uid = await requireUid(req); } catch { return new NextResponse('Unauthorized', { status: 401 }); }

  const { goodsCode } = await params;
  const body = await req.json().catch(() => null) as PatchBody | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'invalid settings' }, { status: 400 });
  const db = adminDb();
  const subRef = db.collection('concerts').doc(goodsCode).collection('subscribers').doc(uid);

  const concertRef = subRef.parent.parent!;
  const status = await db.runTransaction(async tx => {
    const [concert, sub] = await Promise.all([tx.get(concertRef), tx.get(subRef)]);
    if (!concert.exists || !sub.exists) return 404;
    const c = concert.data() as ConcertDoc;
    const update: Record<string, unknown> = {};
    if (body.gradeCodes !== undefined) {
      if (!validSelection(body.gradeCodes, c.grades ?? [])) return 400;
      update.gradeCodes = body.gradeCodes;
    }
    if (typeof body.enabled === 'boolean') update.enabled = body.enabled;
    if (body.blockCodes !== undefined || body.blocks !== undefined) {
      const ids = body.blockCodes ?? (Array.isArray(body.blocks) ? body.blocks.map(b => b?.code) : []);
      const available = new Map(c.blocks.map(b => [b.code, b]));
      for (const g of await venueGroups(c.venueTemplate, c.placeCode, c.blocks)) for (const b of g.blocks) available.set(b.code, b);
      if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some(id => !available.has(id))) return 400;
      const selected = [...new Set(ids)].map(code => available.get(code)!);
      const union = new Map(c.blocks.map(b => [b.code, b]));
      for (const b of selected) union.set(b.code, b);
      if (union.size > 100) return 400;
      if (union.size > c.blocks.length) tx.update(concertRef, { blocks: [...union.values()] });
      update.blocks = selected;
    }
    if (Object.keys(update).length) {
      tx.update(subRef, update);
      tx.set(concertRef.collection('signals').doc('status'), { observedAt: Timestamp.now() });
    }
    return 200;
  });
  if (status !== 200) return NextResponse.json({ error: status === 404 ? '구독한 공연이 아닙니다.' : '선택한 구역과 등급을 확인해 주세요.' }, { status });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ goodsCode: string }> }) {
  let uid: string;
  try { uid = await requireUid(req); } catch { return new NextResponse('Unauthorized', { status: 401 }); }

  const { goodsCode } = await params;
  const db = adminDb();
  const concertRef = db.collection('concerts').doc(goodsCode);
  const subRef = concertRef.collection('subscribers').doc(uid);

  await db.runTransaction(async tx => {
    const [c, s] = await Promise.all([tx.get(concertRef), tx.get(subRef)]);
    if (!s.exists) return;
    if (c.exists) {
      const count = await tx.get(concertRef.collection('subscribers').count());
      const newCount = Math.max(0, count.data().count - 1);
      tx.update(concertRef, {
        subscriberCount: newCount,
        enabled: newCount > 0 && c.get('enabled') === true,
        updatedAt: Timestamp.now(),
      });
    }
    tx.delete(subRef);
    tx.set(concertRef.collection('signals').doc('status'), { observedAt: Timestamp.now() });
  });

  return NextResponse.json({ ok: true });
}
