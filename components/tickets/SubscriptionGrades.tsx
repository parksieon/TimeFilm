'use client';

import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import type { BlockSpec, ConcertState, SeatGrade } from '@/lib/tickets/firestoreSchema';
import { BlockPicker, type BlockPickerGroup } from './BlockPicker';
import { GradePicker } from './GradePicker';

type Settings = { grades: SeatGrade[]; gradeCodes: string[]; blocks: BlockSpec[]; groups: BlockPickerGroup[] };

export function SubscriptionGrades({ id, user, state }: { id: string; user: User; state: Pick<ConcertState, 'mappedBlocks' | 'gradedSeats'> }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [missing, setMissing] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [blocks, setBlocks] = useState<BlockSpec[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const ac = new AbortController();
    async function load() {
      const token = await user.getIdToken();
      const res = await fetch(`/api/tickets/concerts/${id}`, {
        headers: { Authorization: `Bearer ${token}` }, signal: ac.signal, cache: 'no-store',
      });
      if (res.status === 404) { if (!ac.signal.aborted) setMissing(true); return; }
      if (!res.ok) throw new Error();
      const value = await res.json() as Settings;
      if (!ac.signal.aborted) { setSettings(value); setSelection(value.gradeCodes); setBlocks(value.blocks); setMessage(''); }
    }
    load().catch(() => { if (!ac.signal.aborted) setMessage('알림 설정을 불러오지 못했습니다.'); });
    return () => ac.abort();
  }, [id, user, revision]);

  async function save() {
    if (!settings) return;
    setBusy(true); setMessage('');
    try {
      const token = await user.getIdToken();
      const res = await fetch(`/api/tickets/concerts/${id}`, {
        method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ gradeCodes: selection, blockCodes: blocks.map(b => b.code) }),
      });
      if (!res.ok) throw new Error();
      setSettings({ ...settings, gradeCodes: selection, blocks });
      setMessage('알림 등급을 저장했습니다.');
    } catch { setMessage('저장하지 못했습니다. 다시 시도해 주세요.'); }
    finally { setBusy(false); }
  }
  if (missing) return null;
  if (!settings) return <p className="text-sm text-gray-600">{message || '알림 설정 불러오는 중…'} {message && <button onClick={() => setRevision(n => n + 1)} className="underline">다시 불러오기</button>}</p>;
  const covered = settings.blocks.filter(b => state?.mappedBlocks?.includes(b.code)).length;
  const knownSeats = settings.blocks.reduce((total, b) => total + (state?.gradedSeats?.[b.code] ?? 0), 0);
  const sameCodes = (a: string[], b: string[]) => [...a].sort().join(',') === [...b].sort().join(',');
  const changed = !sameCodes(selection, settings.gradeCodes) || !sameCodes(blocks.map(b => b.code), settings.blocks.map(b => b.code));
  return (
    <section className="border rounded-lg p-4 space-y-3">
      <GradePicker grades={settings.grades} value={selection} onChange={v => { setSelection(v); setMessage(''); }} />
      <details className="text-sm">
        <summary className="cursor-pointer">알림 받을 블록 · {blocks.length}개 선택</summary>
        <div className="mt-2 space-y-2">
          <button type="button" className="text-blue-700 underline" onClick={() => setBlocks(settings.groups.flatMap(g => g.blocks))}>공연 전체 블록 선택</button>
          <BlockPicker groups={settings.groups} value={blocks} onChange={setBlocks} />
        </div>
      </details>
      <p className="text-xs text-gray-600">내 블록에서 등급이 확인된 좌석 {knownSeats}석 · 배치 전체 확인 {covered}/{settings.blocks.length}개 블록</p>
      {settings.gradeCodes.length > 0 && covered < settings.blocks.length && (
        <p className="text-sm text-amber-800">배치 정보가 없는 좌석은 등급 알림을 보류합니다.</p>
      )}
      <button type="button" onClick={save} disabled={busy || !changed || !blocks.length}
        className="rounded bg-blue-700 px-3 py-1.5 text-sm text-white disabled:opacity-45">{busy ? '저장 중…' : '등급 설정 저장'}</button>
      {message && <p role="status" className="text-sm">{message}</p>}
    </section>
  );
}
