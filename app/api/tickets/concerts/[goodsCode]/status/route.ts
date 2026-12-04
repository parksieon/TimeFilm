import { NextResponse } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebase/admin';
import { concertView } from '@/lib/tickets/concertView';
import type { ConcertDoc } from '@/lib/tickets/firestoreSchema';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ goodsCode: string }> }) {
  const header = req.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) return new NextResponse(null, { status: 401 });
  const user = await adminAuth().verifyIdToken(header.slice(7)).catch(() => null);
  if (!user) return new NextResponse(null, { status: 401 });
  const { goodsCode } = await params;
  const db = adminDb();
  const ref = db.collection('concerts').doc(goodsCode);
  const view = await db.runTransaction(async tx => {
    const [sub, concert] = await tx.getAll(ref.collection('subscribers').doc(user.uid), ref);
    return sub.exists && concert.exists ? concertView(concert.data() as ConcertDoc) : null;
  }, { readOnly: true });
  return view ? NextResponse.json(view, { headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization' } })
    : new NextResponse(null, { status: 404 });
}
