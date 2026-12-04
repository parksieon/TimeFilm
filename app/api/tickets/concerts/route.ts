// /app/api/tickets/concerts/route.ts
// POST: upsert a concert and add the caller as a subscriber.
// Body: { goodsCode, placeCode, playSeq, venueTemplate, name, blocks: BlockSpec[] }
// Uses the caller's Firebase ID token (sent in Authorization header) to verify identity.
import { NextResponse } from 'next/server';
import { Timestamp } from 'firebase-admin/firestore';
import { listSubscriptions, venueGroups } from '@/lib/tickets/subscriptions';
import { fetchGoodsSummary } from '@/lib/tickets/interparkMeta';
import { validSelection } from '@/lib/tickets/seatBitmap';
import { adminDb } from '@/lib/firebase/admin';
import { getAuth } from 'firebase-admin/auth';
import type { BlockSpec, ConcertDoc, SubscriberDoc, VenueTemplate } from '@/lib/tickets/firestoreSchema';

export const runtime = 'nodejs';

async function requireUid(req: Request): Promise<string> {
  const header = req.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) throw new Error('UNAUTHENTICATED');
  const idToken = header.slice('Bearer '.length);
  const decoded = await getAuth().verifyIdToken(idToken);
  return decoded.uid;
}

type Body = {
  gradeCodes?: string[];
  goodsCode: string;
  placeCode: string;
  playSeq: string;
  venueTemplate: VenueTemplate;
  name: string;
  blocks: BlockSpec[];
  playStartDate?: string;  // YYYYMMDD (인터파크 summary 형식)
  playEndDate?: string;
};

export async function GET(req: Request) {
  let uid: string;
  try { uid = await requireUid(req); } catch { return new NextResponse('Unauthorized', { status: 401 }); }
  const headers = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };
  try {
    return NextResponse.json({ rows: await listSubscriptions(uid) }, { headers });
  } catch {
    return NextResponse.json({ error: '구독 목록을 불러올 수 없습니다.' }, { status: 503, headers });
  }
}

function validate(body: Body): string | null {
  if (!body.goodsCode || !/^\d+$/.test(body.goodsCode)) return 'invalid goodsCode';
  if (!body.placeCode || !/^\d+$/.test(body.placeCode)) return 'invalid placeCode';
  if (!/^\d{3}$/.test(body.playSeq)) return '회차는 세 자리 숫자로 입력해 주세요.';
  if (!body.name || body.name.length > 100) return 'invalid name';
  if (!Array.isArray(body.blocks) || body.blocks.length === 0) return 'no blocks selected';
  if (body.blocks.length > 100) return 'too many blocks';
  if (body.blocks.some(b => !b || typeof b.code !== 'string' || !/^\d{1,5}$/.test(b.code) ||
    typeof b.label !== 'string' || b.label.length > 100)) return 'invalid block';
  if (body.playStartDate && !/^\d{8}$/.test(body.playStartDate)) return 'invalid playStartDate';
  if (body.playEndDate && !/^\d{8}$/.test(body.playEndDate)) return 'invalid playEndDate';
  return null;
}

function unionBlocks(a: BlockSpec[], b: BlockSpec[]): BlockSpec[] {
  const map = new Map<string, BlockSpec>();
  for (const x of [...a, ...b]) map.set(x.code, x);
  return Array.from(map.values()).sort((x, y) => x.code.localeCompare(y.code));
}

export async function POST(req: Request) {
  let uid: string;
  try {
    uid = await requireUid(req);
  } catch {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  const body = await req.json().catch(() => null) as Body | null;
  if (!body) return NextResponse.json({ error: 'invalid request' }, { status: 400 });
  const err = validate(body);
  if (err) return NextResponse.json({ error: err }, { status: 400 });

  const db = adminDb();
  const summary = await fetchGoodsSummary(body.goodsCode).catch(() => null);
  if (!summary) return NextResponse.json({ error: '공연 등급 정보를 불러올 수 없습니다.' }, { status: 502 });
  if (body.placeCode !== summary.placeCode || !validSelection(body.gradeCodes === undefined ? [] : body.gradeCodes, summary.grades)) {
    return NextResponse.json({ error: '이 공연의 공연장과 알림 등급을 확인해 주세요.' }, { status: 400 });
  }
  const legacy = db.collection('concerts').doc(body.goodsCode);
  const layout = await venueGroups(summary.venueTemplate, summary.placeCode);
  const available = new Map(layout.flatMap(g => g.blocks).map(b => [b.code, b]));
  const concertId = await db.runTransaction(async tx => {
    const legacySnap = await tx.get(legacy);
    // Keep existing URLs (including older multi-session entries) intact.
    const useLegacy = legacySnap.exists ? legacySnap.get('playSeq') === body.playSeq : body.playSeq === '001';
    const concertRef = useLegacy ? legacy : db.collection('concerts').doc(`${body.goodsCode}__${body.playSeq}`);
    const subRef = concertRef.collection('subscribers').doc(uid);
    const concertSnap = useLegacy ? legacySnap : await tx.get(concertRef);
    const subSnap = await tx.get(subRef);
    const known = new Map(available);
    for (const b of (concertSnap.get('blocks') ?? []) as BlockSpec[]) if (!known.has(b.code)) known.set(b.code, b);
    const codes = [...new Set(body.blocks.map(b => b.code))];
    if (codes.some(code => !known.has(code))) return null;
    const selected = codes.map(code => known.get(code)!);

    const now = Timestamp.now();
    const wasEnabled = concertSnap.get('enabled') === true;
    const membershipCount = concertSnap.exists ? (await tx.get(concertRef.collection('subscribers').count())).data().count : 0;
    if (!wasEnabled) {
      const guard = db.collection('ticketOperations').doc('admission');
      await tx.get(guard);
      const active = await tx.get(db.collection('concerts').where('enabled', '==', true).select('monitorOwner', 'createdBy').limit(30));
      const own = active.docs.filter(item => (item.get('monitorOwner') ?? item.get('createdBy')) === uid);
      if (active.size >= 30 || own.length >= 8) return 'capacity';
      tx.set(guard, { updatedAt: now });
    }
    if (!concertSnap.exists) {
      const doc: ConcertDoc = {
        goodsCode: body.goodsCode,
        placeCode: body.placeCode,
        playSeq: body.playSeq,
        venueTemplate: summary.venueTemplate,
        name: summary.goodsName,
        grades: summary.grades,
        blocks: selected,
        state: { blockAvail: {}, totalAvail: 0, totalSeats: 0, updatedAt: null },
        enabled: true,
        subscriberCount: 1,
        createdBy: uid,
        createdAt: now,
        updatedAt: now,
        ...(summary.playStartDate ? { playStartDate: summary.playStartDate } : {}),
        ...(summary.playEndDate ? { playEndDate: summary.playEndDate } : {}),
      };
      tx.set(concertRef, doc);
    } else {
      const existing = concertSnap.data() as ConcertDoc;
      const merged = unionBlocks(existing.blocks ?? [], selected);
      if (merged.length > 100) return null;
      const update: Record<string, unknown> = {
        grades: summary.grades,
        blocks: merged,
        enabled: true,
        ...(!wasEnabled ? { monitorOwner: uid } : {}),
        subscriberCount: membershipCount + (subSnap.exists ? 0 : 1),
        updatedAt: now,
      };
      // 기존 공연 doc 에 일자가 없으면 backfill (마이그레이션)
      if (summary.playStartDate && !existing.playStartDate) update.playStartDate = summary.playStartDate;
      if (summary.playEndDate && !existing.playEndDate) update.playEndDate = summary.playEndDate;
      tx.update(concertRef, update);
    }

    const subDoc: SubscriberDoc = {
      ...(body.gradeCodes !== undefined ? { gradeCodes: body.gradeCodes } : {}),
      uid,
      blocks: selected,
      enabled: true,
      createdAt: subSnap.exists ? (subSnap.get('createdAt') as Timestamp) ?? now : now,
    };
    tx.set(subRef, subDoc, { merge: true });
    tx.set(concertRef.collection('signals').doc('status'), { observedAt: now });
    return concertRef.id;
  });

  if (concertId === 'capacity') return NextResponse.json({ error: '새 회차 감시 한도에 도달했습니다. 기존 회차 구독은 이용할 수 있습니다.' }, { status: 429 });
  if (!concertId) return NextResponse.json({ error: '이 공연의 구역을 다시 확인해 주세요.' }, { status: 400 });
  return NextResponse.json({ ok: true, goodsCode: body.goodsCode, concertId });
}
