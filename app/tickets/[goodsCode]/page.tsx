// /app/tickets/[goodsCode]/page.tsx
// Concert detail: per-block availability snapshot + alert history + "Test now" button.
'use client';

import { use, useEffect, useState } from 'react';
import { doc, getFirestore, onSnapshot } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { firebaseApp } from '@/lib/firebase';
import { useAuth } from '@/context/auth-context';
import { SubscriptionGrades } from '@/components/tickets/SubscriptionGrades';
import { SeatReadStatus, useRetryDeadline } from '@/components/tickets/SeatReadStatus';
import { AlertHistoryList } from '@/components/tickets/AlertHistoryList';
import type { ConcertView } from '@/lib/tickets/concertView';

type TestResult = {
  observedAt: number;
  totalAvail: number;
  totalSeats: number | null;
  partial: boolean;
  blocks: { code: string; label: string; avail: number; total: number | null }[];
};

function fmtDate(yyyymmdd?: string): string | null {
  if (!yyyymmdd || !/^\d{8}$/.test(yyyymmdd)) return null;
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
}

function todayYYYYMMDD_KST(): string {
  const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return (
    kst.getUTCFullYear().toString() +
    String(kst.getUTCMonth() + 1).padStart(2, '0') +
    String(kst.getUTCDate()).padStart(2, '0')
  );
}

export default function ConcertDetailPage({ params }: { params: Promise<{ goodsCode: string }> }) {
  const { goodsCode } = use(params);
  const { user, loading } = useAuth();
  if (loading) return <p>로그인 확인 중…</p>;
  if (!user) return <p>공연을 등록한 계정으로 로그인해 주세요.</p>;
  return <ConcertDetail key={goodsCode + '-' + user.uid} goodsCode={goodsCode} user={user} />;
}

function ConcertDetail({ goodsCode, user }: { goodsCode: string; user: User }) {
  const [concert, setConcert] = useState<ConcertView | null>(null);
  const [testing, setTesting] = useState(false);
  const [busyUntil, setBusyUntil] = useState(0);
  const retryAt = Math.max(busyUntil, concert?.state?.retryAfter ?? 0);
  const now = useRetryDeadline(retryAt);
  const [test, setTest] = useState<TestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current: AbortController | undefined;
    const refresh = async () => {
      current?.abort();
      const ac = new AbortController();
      current = ac;
      try {
        const res = await fetch('/api/tickets/concerts/' + encodeURIComponent(goodsCode) + '/status', {
          headers: { Authorization: 'Bearer ' + await user.getIdToken() }, signal: ac.signal, cache: 'no-store',
        });
        if (!res.ok) throw new Error();
        const view: ConcertView = await res.json();
        if (!ac.signal.aborted) { setConcert(view); setError(null); }
      } catch {
        if (!ac.signal.aborted) { setConcert(null); setError('공연을 불러올 수 없습니다. 구독한 계정인지 확인해 주세요.'); }
      }
    };
    void refresh();
    let timer: number | undefined;
    const signal = doc(getFirestore(firebaseApp), 'concerts', goodsCode, 'signals', 'status');
    const unsub = onSnapshot(signal, snap => { if (snap.exists() && !snap.metadata.fromCache) void refresh(); },
      () => { timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 60_000); });
    const onVisible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { unsub(); current?.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [goodsCode, user]);

  async function runTest() {
    setError(null);
    setTesting(true);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/tickets/concerts/${goodsCode}/test`, {
        headers: { Authorization: `Bearer ${idToken}` },
        cache: 'no-store',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        if (typeof data?.retryAfter === 'number') setBusyUntil(data.retryAfter);
        if (res.status === 429 && data?.retryAfter) return;
        throw new Error(data?.error ?? '좌석을 확인할 수 없습니다.');
      }
      setBusyUntil(0);
      setTest(data as TestResult);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setTesting(false);
    }
  }

  if (!concert) return <div className="text-sm text-gray-500">{error || '불러오는 중…'}</div>;

  const state = concert.state;
  const measured = !!state?.measuredBlocks;
  const hasExactTotal = measured && Object.keys(state.blockTotal ?? {}).length === state.measuredBlocks;

  const startStr = fmtDate(concert.playStartDate);
  const endStr = fmtDate(concert.playEndDate);
  const dateLabel =
    startStr && endStr && startStr !== endStr
      ? `${startStr} ~ ${endStr}`
      : startStr ?? endStr ?? null;
  const expired = !!concert.playEndDate && concert.playEndDate < todayYYYYMMDD_KST();

  return (
    <div className="space-y-6">
      <section>
        <h2 className="text-xl font-semibold">
          {concert.name}
          {expired && <span className="ml-2 text-xs font-normal text-gray-500">· 종료된 공연</span>}
        </h2>
        <div className="text-sm text-gray-500 font-mono">
          {concert.playSeq}회차 · 공연번호 {concert.goodsCode}
        </div>
        {dateLabel && (
          <div className={`text-sm mt-1 ${expired ? 'text-gray-400' : 'text-gray-600'}`}>
            공연일: {dateLabel}
          </div>
        )}
        <div className="text-sm mt-2">
          마지막 확인 잔여석 <span className="font-semibold">{measured ? `${state.totalAvail}석` : '미확인'}</span>
          {hasExactTotal && ` / 조회한 ${state.totalSeats}석`}{' '}
          {state?.updatedAt && (
            <span className="text-xs text-gray-500">
              (업데이트 {new Date(state.updatedAt).toLocaleString('ko-KR')})
            </span>
          )}
        </div>
        <SeatReadStatus status={state?.readStatus} retryAfter={state?.retryAfter} />
        <a
          href={`https://nol.yanolja.com/ticket/products/${concert.goodsCode}`}
          target="_blank"
          rel="noreferrer"
          className="inline-block mt-2 text-sm text-blue-600 hover:underline"
        >
          Interpark 페이지 열기 ↗
        </a>
      </section>

      <SubscriptionGrades key={`${goodsCode}-${user.uid}`} id={goodsCode} user={user} state={state} />

      <section className="border rounded-lg p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-semibold">블록별 현재 상태</h3>
          <button
            onClick={runTest}
            disabled={testing || retryAt > now}
            className="px-3 py-1 bg-blue-600 text-white rounded text-sm hover:bg-blue-700 disabled:opacity-50"
          >
            {testing ? '확인 중…' : retryAt > now ? '재조회 대기' : '지금 확인'}
          </button>
        </div>
        {error && <div className="text-sm text-red-600 mb-2">{error}</div>}
        {test?.observedAt && <p className="text-xs text-gray-500">확인 시각 {new Date(test.observedAt).toLocaleTimeString('ko-KR')} · 1분 이내 결과 공유</p>}
        {test?.partial && <p className="text-xs text-amber-800">일부 구역만 확인했습니다.</p>}

        <table className="w-full text-sm">
          <thead className="text-left text-gray-500">
            <tr>
              <th className="py-1">블록</th>
              <th className="py-1">코드</th>
              <th className="py-1 text-right">스냅샷</th>
              <th className="py-1 text-right">잔여석 등급</th>
              <th className="py-1 text-right">지금 확인</th>
            </tr>
          </thead>
          <tbody>
            {concert.blocks.map(b => {
              const snap = measured ? state.blockAvail[b.code] : undefined;
              const live = test?.blocks.find(x => x.code === b.code);
              const byGrade = state?.blockGradeAvail?.[b.code] ?? {};
              const parts = Object.entries(byGrade).map(([code, count]) =>
                `${concert.grades?.find(g => g.code === code)?.name ?? code} ${count}석`);
              const unknown = (snap ?? 0) - Object.values(byGrade).reduce((sum, n) => sum + n, 0);
              if (unknown > 0) parts.push(`등급 미확인 ${unknown}석`);
              return (
                <tr key={b.code} className="border-t">
                  <td className="py-1">{b.label}</td>
                  <td className="py-1 font-mono text-xs text-gray-500">{b.code}</td>
                  <td className={`py-1 text-right ${snap && snap > 0 ? 'text-red-600 font-semibold' : ''}`}>
                    {snap ?? '—'}
                  </td>
                  <td className="text-right text-xs">{parts.join(' · ') || '—'}</td>
                  <td className="py-1 text-right">
                    {live ? (
                      <span className={live.avail > 0 ? 'text-red-600 font-semibold' : ''}>
                        {live.avail}석{live.total !== null && ` / ${live.total}석`}
                      </span>
                    ) : (
                      <span className="text-gray-300">-</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section>
        <h3 className="font-semibold mb-2">알림 이력 (최근 20개)</h3>
        <AlertHistoryList key={`${goodsCode}-${user.uid}`} goodsCode={goodsCode} user={user} lastAlertAt={concert.lastAlertAt} />
      </section>
    </div>
  );
}
