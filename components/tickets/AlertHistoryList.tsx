'use client';

import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';

type AlertEntry = {
  id: string;
  increasedBlocks: { code: string; delta: number; label: string }[];
  totalDelta: number;
  sentAt: number;
};

export function AlertHistoryList({ goodsCode, user, lastAlertAt }: { goodsCode: string; user: User; lastAlertAt?: number }) {
  const [alerts, setAlerts] = useState<AlertEntry[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch('/api/tickets/concerts/' + encodeURIComponent(goodsCode) + '/alerts', {
          headers: { Authorization: 'Bearer ' + await user.getIdToken() }, cache: 'no-store', signal: controller.signal,
        });
        if (!res.ok) throw new Error();
        const { alerts } = await res.json();
        if (!controller.signal.aborted) { setAlerts(alerts); setFailed(false); }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [goodsCode, user, lastAlertAt]);

  if (failed) return <p role="status">알림 이력을 불러올 수 없습니다.</p>;
  if (alerts.length === 0) {
    return <div className="text-sm text-gray-500">아직 알림 이력 없음</div>;
  }

  return (
    <ul className="divide-y border rounded">
      {alerts.map(a => (
        <li key={a.id} className="px-3 py-2 text-sm">
          <div className="flex items-center justify-between">
            <span className="font-medium text-red-600">+{a.totalDelta}석</span>
            <span className="text-xs text-gray-500">{new Date(a.sentAt).toLocaleString('ko-KR')}</span>
          </div>
          <div className="text-xs text-gray-600 mt-0.5">
            {a.increasedBlocks.map(b => `${b.label} +${b.delta}`).join(', ')}
          </div>
        </li>
      ))}
    </ul>
  );
}
