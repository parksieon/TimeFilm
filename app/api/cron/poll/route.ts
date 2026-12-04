// /app/api/cron/poll/route.ts
// 매분 트리거되어 enabled 공연만 폴링. 공연 종료일이 지난 doc 은 폴링 직전에
// enabled=false 로 auto-disable 시켜서 다음 사이클부터 대기열에서 빠짐.
import { NextResponse } from 'next/server';
import { Timestamp } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase/admin';
import { hasPendingSeatRead } from '@/lib/tickets/sharedSeatRead';
import { pollConcert, type PollOutcome } from '@/lib/tickets/poll';
import type { ConcertDoc } from '@/lib/tickets/firestoreSchema';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

// 인터파크 summary 는 KST 기준 YYYYMMDD. cron 은 UTC 에서 도니까 KST 자정 경계로 환산.
function todayYYYYMMDD_KST(): string {
  const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const yyyy = kst.getUTCFullYear();
  const mm = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(kst.getUTCDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}`;
}

export async function GET(req: Request) {
  // fail-closed: 시크릿이 환경에 없으면 인증 우회되지 않도록 즉시 500.
  // Vercel cron / Cloudflare worker 둘 다 `Authorization: Bearer ${CRON_SECRET}` 로 호출.
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return new NextResponse('Server misconfigured: CRON_SECRET missing', { status: 500 });
  }
  if (req.headers.get('authorization') !== `Bearer ${secret}`) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  const db = adminDb();
  const snap = await db.collection('concerts').where('enabled', '==', true).get();

  const today = todayYYYYMMDD_KST();
  const active: typeof snap.docs = [];
  const expiredIds: string[] = [];

  for (const doc of snap.docs) {
    const data = doc.data() as ConcertDoc;
    // playEndDate 가 없는 기존 공연은 만료 처리 안 함 (마이그레이션 안전장치).
    if (data.playEndDate && data.playEndDate < today) {
      expiredIds.push(doc.id);
    } else {
      active.push(doc);
    }
  }

  // 만료 공연 일괄 disable (병렬). 실패해도 폴링 계속 진행.
  if (expiredIds.length > 0) {
    await Promise.allSettled(
      expiredIds.map(id =>
        db.collection('concerts').doc(id).update({ enabled: false, updatedAt: Timestamp.now() })
      )
    );
  }

  const now = Date.now();
  const due = active.filter(d => !(d.get('state.retryAfter') > now) ||
    hasPendingSeatRead(d.get('state.pendingSeatReadAt'), d.get('state.checkedAt')?.toMillis?.() ?? 0, now));
  const lastAttempt = (d: typeof due[number]) => Math.max(d.get('schedulerAttemptAt') ?? 0, d.get('state.checkedAt')?.toMillis?.() ?? 0, d.get('state.lastRequestAt') ?? 0);
  const pending = (d: typeof due[number]) => hasPendingSeatRead(d.get('state.pendingSeatReadAt'), d.get('state.checkedAt')?.toMillis?.() ?? 0, now);
  due.sort((a, b) => Number(pending(b)) - Number(pending(a)) || lastAttempt(a) - lastAttempt(b) || a.id.localeCompare(b.id));
  const selected = due.slice(0, 3);
  const results = await Promise.allSettled(selected.map(async d => {
    await d.ref.update({ schedulerAttemptAt: now });
    return pollConcert(d);
  }));
  const summary = results.map<PollOutcome | { ok: false; error: string }>(r =>
    r.status === 'fulfilled' ? r.value : { ok: false, error: r.reason?.message ?? 'unknown' }
  );

  return NextResponse.json({
    polled: selected.length,
    deferred: due.length - selected.length,
    coolingDown: active.length - due.length,
    expired: expiredIds.length,
    notified: summary.reduce((a, r) => a + ('notified' in r ? r.notified ?? 0 : 0), 0),
    results: summary,
  });
}
