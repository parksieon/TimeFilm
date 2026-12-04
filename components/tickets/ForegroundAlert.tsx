'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getMessaging, isSupported, onMessage } from 'firebase/messaging';
import { firebaseApp } from '@/lib/firebase';
import { useAuth } from '@/context/auth-context';

export function ForegroundAlert() {
  const { user } = useAuth();
  const [message, setMessage] = useState<{ uid: string; title: string; body: string; url: string } | null>(null);
  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    if (user) void isSupported().then(supported => {
      if (!supported || !active) return;
      unsubscribe = onMessage(getMessaging(firebaseApp), payload => {
        const url = payload.data?.url;
        if (!url || !/^\/tickets\/\d+(?:__\d{3})?$/.test(url)) return;
        setMessage({ uid: user.uid, url, title: payload.notification?.title ?? '취소표 알림', body: payload.notification?.body ?? '' });
      });
    }).catch(() => {});
    return () => { active = false; unsubscribe?.(); };
  }, [user]);
  if (!user || !message || message.uid !== user.uid) return null;
  return <aside role="status" className="mb-4 rounded border border-blue-200 bg-blue-50 p-3 text-sm">
    <Link className="font-semibold underline" href={message.url}>{message.title}</Link>
    <p>{message.body}</p>
    <button onClick={() => setMessage(null)} className="mt-1 text-xs underline">닫기</button>
  </aside>;
}
