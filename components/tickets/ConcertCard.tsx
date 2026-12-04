// /components/tickets/ConcertCard.tsx
// Dashboard card for one subscribed concert.
'use client';

import Link from 'next/link';
import { useState } from 'react';
import { getAuth } from 'firebase/auth';
import { firebaseApp } from '@/lib/firebase';
import type { SeatReadState } from '@/lib/tickets/firestoreSchema';

type Props = {
  gradeNames?: string[];
  hasSnapshot: boolean;
  exactSize: boolean;
  readStatus?: SeatReadState;
  concertId: string;
  playSeq: string;
  goodsCode: string;
  name: string;
  subscriberEnabled: boolean;
  myBlockCount: number;
  totalAvail: number;
  totalSeats: number;
  updatedAt: Date | null;
  playStartDate?: string;       // YYYYMMDD
  playEndDate?: string;
  onChanged?: () => void;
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

export function ConcertCard({
  concertId,
  playSeq,
  gradeNames,
  hasSnapshot,
  exactSize,
  readStatus,
  goodsCode,
  name,
  subscriberEnabled,
  myBlockCount,
  totalAvail,
  totalSeats,
  updatedAt,
  playStartDate,
  playEndDate,
  onChanged,
}: Props) {
  const [busy, setBusy] = useState(false);
  const enabled = subscriberEnabled;
  const [error, setError] = useState('');

  const startStr = fmtDate(playStartDate);
  const endStr = fmtDate(playEndDate);
  const dateLabel =
    startStr && endStr && startStr !== endStr
      ? `${startStr} ~ ${endStr}`
      : startStr ?? endStr ?? null;
  const expired = !!playEndDate && playEndDate < todayYYYYMMDD_KST();

  async function toggle() {
    setBusy(true);
    try {
      const idToken = await getAuth(firebaseApp).currentUser?.getIdToken();
      const res = await fetch(`/api/tickets/concerts/${concertId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ enabled: !enabled }),
      });
      if (!res.ok) throw new Error();
      setError('');
      onChanged?.();
    } catch {
      setError('알림 설정을 저장하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  async function unsubscribe() {
    if (!confirm(`"${name}" 구독을 해제하시겠습니까?`)) return;
    setBusy(true);
    try {
      const idToken = await getAuth(firebaseApp).currentUser?.getIdToken();
      const res = await fetch(`/api/tickets/concerts/${concertId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) throw new Error();
      onChanged?.();
    } catch {
      setError('구독을 해제하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`border rounded-lg p-4 bg-white shadow-sm ${expired ? 'opacity-60' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <Link href={`/tickets/${concertId}`} className="font-semibold hover:underline">
            {name}
          </Link>
          <div className="text-xs text-gray-500 font-mono">{goodsCode} · {playSeq}회차</div>
          {dateLabel && (
            <div className={`text-xs mt-0.5 ${expired ? 'text-gray-400' : 'text-gray-600'}`}>
              {dateLabel}{expired && ' · 종료'}
            </div>
          )}
        </div>
        <label className="flex items-center gap-1 text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={enabled}
            onChange={toggle}
            disabled={busy || expired}
            className="accent-blue-600"
          />
          <span className={enabled && !expired ? 'text-blue-600' : 'text-gray-400'}>
            {expired ? '종료' : enabled ? '알림 ON' : 'OFF'}
          </span>
        </label>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <Stat label="내 블록" value={String(myBlockCount)} />
        <Stat label="마지막 잔여석" value={hasSnapshot ? `${totalAvail}석` : '미확인'} highlight={hasSnapshot && totalAvail > 0} />
        <Stat label="조회한 좌석" value={exactSize ? `${totalSeats}석` : '—'} />
      </div>
      <p className="mt-2 text-xs">알림 등급 · {gradeNames?.length ? gradeNames.join(' · ') : '전체 등급'}</p>
      {readStatus && readStatus !== 'ok' && <p className="text-xs text-amber-800">{readStatus === 'limited' ? '예매처 조회 제한 중' : readStatus === 'partial' ? '일부 구역만 확인됨' : '예매처 좌석 조회 실패'}</p>}

      <div className="mt-3 flex items-center justify-between text-xs text-gray-500">
        {error && <span role="alert" className="text-red-600">{error}</span>}
        <span>{updatedAt ? `업데이트 ${updatedAt.toLocaleTimeString('ko-KR')}` : '아직 폴링 전'}</span>
        <button onClick={unsubscribe} disabled={busy} className="text-red-500 hover:underline">
          구독 해제
        </button>
      </div>
    </div>
  );
}

function Stat({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div>
      <div className={`text-base font-semibold ${highlight ? 'text-red-600' : ''}`}>{value}</div>
      <div className="text-xs text-gray-500">{label}</div>
    </div>
  );
}
