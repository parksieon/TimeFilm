// /app/api/tickets/concerts/[goodsCode]/test/route.ts
// GET: fetch current seat status on demand (does NOT modify state or send alerts).
// Useful for the "Test" button on the dashboard to verify the concert is set up right.
import { NextResponse } from 'next/server';
import { getAuth } from 'firebase-admin/auth';
import { adminDb } from '@/lib/firebase/admin';
import { fetchSeatStatus } from '@/lib/tickets/interpark';
import { fitsBlock } from '@/lib/tickets/seatBitmap';
import type { BlockGrades } from '@/lib/tickets/seatBitmap';
import type { ConcertDoc } from '@/lib/tickets/firestoreSchema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function requireUid(req: Request): Promise<string> {
  const header = req.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) throw new Error('UNAUTHENTICATED');
  const decoded = await getAuth().verifyIdToken(header.slice('Bearer '.length));
  return decoded.uid;
}

export async function GET(req: Request, { params }: { params: Promise<{ goodsCode: string }> }) {
  let uid: string;
  try { uid = await requireUid(req); } catch { return new NextResponse('Unauthorized', { status: 401 }); }

  const { goodsCode } = await params;
  const db = adminDb();
  const snap = await db.collection('concerts').doc(goodsCode).get();
  if (!snap.exists) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const data = snap.data() as ConcertDoc;
  if (!(await snap.ref.collection('subscribers').doc(uid).get()).exists) return new NextResponse('Forbidden', { status: 403 });
  if ((data.state?.retryAfter ?? 0) > Date.now()) return NextResponse.json({ error: '예매처가 조회를 일시 제한했습니다.' }, { status: 429 });

  const result = await fetchSeatStatus({
    goodsCode: data.goodsCode,
    placeCode: data.placeCode,
    playSeq: data.playSeq,
    blockCodes: data.blocks.map(b => b.code),
  });

  if (result.retryAfter) await snap.ref.update({ 'state.retryAfter': result.retryAfter, 'state.readStatus': 'limited' });
  if (!Object.keys(result.bits).length) return NextResponse.json({ error: result.retryAfter
    ? '예매처가 조회를 일시 제한했습니다.' : '좌석 상태를 확인할 수 없습니다.' }, { status: result.retryAfter ? 429 : 502 });
  const layout = (await snap.ref.collection('layout').doc('seatMeta').get()).data();
  const maps: Record<string, BlockGrades> = layout && layout.expires > Date.now() ? layout.maps : {};
  const breakdown = data.blocks.filter(b => result.bits[b.code]).map(b => ({
    code: b.code,
    label: b.label,
    avail: result.blockAvail[b.code] ?? 0,
    total: fitsBlock(result.bits[b.code], maps[b.code]) ? maps[b.code].size : null,
  }));

  return NextResponse.json({
    ok: true,
    totalAvail: result.totalAvail,
    totalSeats: breakdown.every(b => b.total !== null) ? breakdown.reduce((n, b) => n + b.total!, 0) : null,
    partial: result.status !== 'ok',
    blocks: breakdown,
  });
}
