import { NextResponse } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebase/admin';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ goodsCode: string }> }) {
  const header = req.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) return new NextResponse(null, { status: 401 });
  const identity = await adminAuth().verifyIdToken(header.slice(7)).catch(() => null);
  if (!identity) return new NextResponse(null, { status: 401 });
  const { goodsCode } = await params;
  const concert = adminDb().collection('concerts').doc(goodsCode);
  const own = await concert.collection('subscribers').doc(identity.uid).get();
  if (!own.exists) return new NextResponse(null, { status: 403 });
  const rows = await concert.collection('alerts').orderBy('sentAt', 'desc').limit(20).get();
  const alerts = rows.docs.map(d => ({
    id: d.id, totalDelta: d.get('totalDelta') ?? 0, sentAt: d.get('sentAt')?.toMillis?.() ?? 0,
    increasedBlocks: (d.get('increasedBlocks') ?? []).map((b: { code: string; label: string; delta: number }) =>
      ({ code: b.code, label: b.label, delta: b.delta })),
  }));
  return NextResponse.json({ alerts }, { headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization' } });
}
