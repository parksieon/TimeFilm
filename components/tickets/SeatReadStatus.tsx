'use client';

import { useEffect, useState } from 'react';
import { seatStatusText } from '@/lib/tickets/statusText';
import type { SeatReadState } from '@/lib/tickets/firestoreSchema';

export function useRetryDeadline(until = 0) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setTimeout(tick, Math.min(2_147_483_647, Math.max(0, until - Date.now() + 50)));
    document.addEventListener('visibilitychange', tick);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', tick); };
  }, [until]);
  return now;
}

export function SeatReadStatus({ status, retryAfter = 0 }: { status?: SeatReadState; retryAfter?: number }) {
  const now = useRetryDeadline(retryAfter);
  const message = seatStatusText(status, retryAfter, now);
  return message ? <p role="status" className="mt-1 text-xs text-amber-800">{message}</p> : null;
}
