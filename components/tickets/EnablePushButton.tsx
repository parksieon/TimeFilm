'use client';

import { useEffect, useState } from 'react';
import { getAuth } from 'firebase/auth';
import { getMessaging, getToken, isSupported } from 'firebase/messaging';
import { firebaseApp } from '@/lib/firebase';

async function registerDevice(sw: ServiceWorkerRegistration, checkOnly: boolean) {
  const token = await getToken(getMessaging(firebaseApp), {
    vapidKey: process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY, serviceWorkerRegistration: sw,
  });
  const idToken = await getAuth(firebaseApp).currentUser?.getIdToken();
  if (!idToken || !token) throw new Error('이 기기를 등록하지 못했습니다. 로그인 상태를 확인해 주세요.');
  const res = await fetch('/api/tickets/fcm/register', {
    method: 'POST', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ token, checkOnly, device: navigator.userAgent }),
  });
  if (!res.ok) throw new Error('이 기기의 알림 등록을 확인하지 못했습니다.');
  return !checkOnly || (await res.json()).registered === true;
}

export function EnablePushButton() {
  const [status, setStatus] = useState<'checking' | 'idle' | 'asking' | 'enabled' | 'denied' | 'unsupported' | 'error'>('checking');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function check() {
      if (!(await isSupported())) return 'unsupported' as const;
      if (Notification.permission === 'denied') return 'denied' as const;
      if (Notification.permission === 'granted') {
        const sw = await navigator.serviceWorker.getRegistration('/');
        if (sw?.active && await sw.pushManager.getSubscription() && await registerDevice(sw, true)) return 'enabled' as const;
      }
      return 'idle' as const;
    }
    check().then(s => { if (active) setStatus(s); }).catch(() => {
      if (active) { setStatus('error'); setError('이 기기의 알림 등록 상태를 확인하지 못했습니다.'); }
    });
    return () => { active = false; };
  }, []);

  async function enable() {
    setError('');
    setStatus('asking');
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setStatus(permission === 'denied' ? 'denied' : 'idle');
        return;
      }
      await navigator.serviceWorker.register('/firebase-messaging-sw.js');
      await registerDevice(await navigator.serviceWorker.ready, false);
      setStatus('enabled');
    } catch (e) {
      setStatus('error');
      setError((e as Error).message);
    }
  }

  if (status === 'unsupported') return <p className="text-sm text-gray-600">이 브라우저에서는 푸시를 사용할 수 없습니다. iPhone에서는 홈 화면에 추가한 뒤 아이콘으로 열어 주세요.</p>;
  if (status === 'enabled') return <p className="text-sm text-green-700">✓ 이 기기에서 푸시 알림 받는 중</p>;
  if (status === 'denied') return <p className="text-sm text-orange-700">이 기기의 브라우저 사이트 설정에서 알림을 허용해 주세요.</p>;
  return (
    <div>
      <button onClick={enable} disabled={status === 'asking' || status === 'checking'}
        className="rounded bg-blue-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">
        {status === 'asking' ? '등록 중…' : status === 'checking' ? '기기 확인 중…' : '이 기기에서 알림 받기'}
      </button>
      {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}
