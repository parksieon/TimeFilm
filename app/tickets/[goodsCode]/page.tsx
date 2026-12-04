// /app/tickets/[goodsCode]/page.tsx
// Concert detail: per-block availability snapshot + alert history + "Test now" button.
'use client';

import { use, useEffect, useState } from 'react';
import { doc, getFirestore, onSnapshot } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { firebaseApp } from '@/lib/firebase';
import { useAuth } from '@/context/auth-context';
import { SubscriptionGrades } from '@/components/tickets/SubscriptionGrades';
import { AlertHistoryList } from '@/components/tickets/AlertHistoryList';
import type { ConcertDoc } from '@/lib/tickets/firestoreSchema';

type TestResult = {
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
  const [concert, setConcert] = useState<ConcertDoc | null>(null);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    const db = getFirestore(firebaseApp);
    const unsub = onSnapshot(doc(db, 'concerts', goodsCode), snap => {
      if (snap.exists()) setConcert(snap.data() as ConcertDoc);
    }, () => setError('공연을 불러올 수 없습니다. 로그인 상태를 확인해 주세요.'));
    return unsub;
  }, [goodsCode, user]);

  async function runTest() {
    setError(null);
    setTesting(true);
    try {
      const idToken = await getAuth(firebaseApp).currentUser?.getIdToken();
      const res = await fetch(`/api/tickets/concerts/${goodsCode}/test`, {
        headers: { Authorization: `Bearer ${idToken}` },
        cache: 'no-store',
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? '좌석을 확인할 수 없습니다.');
      setTest((await res.json()) as TestResult);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setTesting(false);
    }
  }

  if (!loading && !user) return <div className="text-sm">공연을 등록한 계정으로 로그인해 주세요.</div>;
  if (!concert || !user) return <div className="text-sm text-gray-500">{error || '불러오는 중…'}</div>;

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
          {state?.updatedAt?.toDate && (
            <span className="text-xs text-gray-500">
              (업데이트 {state.updatedAt.toDate().toLocaleString('ko-KR')})
            </span>
          )}
        </div>
        {state?.readStatus && state.readStatus !== 'ok' && (
          <p className="mt-1 text-sm text-amber-800">{state.readStatus === 'limited'
            ? '예매처가 좌석 조회를 일시 제한했습니다.' : state.readStatus === 'partial'
            ? '일부 구역의 좌석만 확인했습니다.' : '최근 조회에서 좌석 상태를 확인할 수 없었습니다.'}</p>
        )}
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
            disabled={testing}
            className="px-3 py-1 bg-blue-600 text-white rounded text-sm hover:bg-blue-700 disabled:opacity-50"
          >
            {testing ? '확인 중…' : '지금 확인'}
          </button>
        </div>
        {error && <div className="text-sm text-red-600 mb-2">{error}</div>}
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
        <AlertHistoryList goodsCode={goodsCode} />
      </section>
    </div>
  );
}
