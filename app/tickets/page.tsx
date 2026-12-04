'use client';

import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { useAuth } from '@/context/auth-context';
import { EnablePushButton } from '@/components/tickets/EnablePushButton';
import { ConcertCard } from '@/components/tickets/ConcertCard';
import { AddConcertModule } from '@/components/tickets/AddConcertModule';
import type { SubscriptionRow } from '@/lib/tickets/firestoreSchema';

export default function TicketsDashboard() {
  const { user, loading } = useAuth();
  if (loading) return <p className="text-sm text-gray-500">로그인 확인 중…</p>;
  if (!user) return <p className="text-sm text-gray-600">상단 메뉴에서 공연을 등록한 계정으로 로그인해 주세요.</p>;
  return <Subscriptions key={user.uid} user={user} />;
}

function Subscriptions({ user }: { user: User }) {
  const [rows, setRows] = useState<SubscriptionRow[] | null>(null);
  const [error, setError] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision(n => n + 1);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/tickets/concerts', {
          headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal,
        });
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!controller.signal.aborted) { setRows(data.rows); setError(false); }
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { controller.abort(); document.removeEventListener('visibilitychange', onVisible); };
  }, [user, revision]);

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-start justify-between gap-3">
        <EnablePushButton />
        <button onClick={() => setShowAdd(v => !v)} className="px-3 py-1.5 bg-gray-100 border rounded text-sm">
          {showAdd ? '닫기' : '+ 공연 추가'}
        </button>
      </section>
      {showAdd && <AddConcertModule />}
      <section>
        <h2 className="text-lg font-semibold mb-1">내가 구독한 공연</h2>
        <p className="text-sm text-gray-600 mb-3">같은 계정으로 로그인한 기기에서 공연과 알림 설정을 함께 사용합니다.</p>
        {error ? (
          <p role="alert" className="text-sm">공연 목록을 불러오지 못했습니다. <button onClick={refresh} className="text-blue-600 underline">다시 불러오기</button></p>
        ) : rows === null ? <p className="text-sm text-gray-500">불러오는 중…</p>
          : rows.length === 0 ? <p className="text-sm text-gray-500 border-dashed border-2 rounded p-6 text-center">아직 구독한 공연이 없습니다.</p>
          : <div className="grid sm:grid-cols-2 gap-3">{rows.map(r => (
            <ConcertCard key={r.id} concertId={r.id} goodsCode={r.goodsCode} name={r.name}
              playSeq={r.playSeq} subscriberEnabled={r.enabled} myBlockCount={r.myBlocks}
              totalAvail={r.totalAvail} totalSeats={r.totalSeats}
              gradeNames={r.gradeNames} hasSnapshot={!!r.hasSnapshot} exactSize={!!r.exactSize} readStatus={r.readStatus} retryAfter={r.retryAfter}
              updatedAt={r.updatedAt ? new Date(r.updatedAt) : null}
              playStartDate={r.playStartDate} playEndDate={r.playEndDate} onChanged={refresh} />
          ))}</div>}
      </section>
    </div>
  );
}
