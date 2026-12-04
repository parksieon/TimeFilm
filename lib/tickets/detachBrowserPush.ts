import type { User } from 'firebase/auth';
import { firebaseApp } from '@/lib/firebase';

export async function detachBrowserPush(user: User): Promise<boolean> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return true;
  const worker = await navigator.serviceWorker.getRegistration('/');
  if (!worker?.active || new URL(worker.active.scriptURL).pathname !== '/firebase-messaging-sw.js') return true;
  const subscription = await worker.pushManager.getSubscription();
  if (!subscription) return true;
  let serverDetached = false;
  try {
    const { getMessaging, getToken, deleteToken } = await import('firebase/messaging');
    const messaging = getMessaging(firebaseApp);
    const token = await getToken(messaging, { serviceWorkerRegistration: worker, vapidKey: process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY });
    const res = await fetch('/api/tickets/fcm/register', {
      method: 'DELETE', headers: { Authorization: 'Bearer ' + await user.getIdToken(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }), signal: AbortSignal.timeout(5000),
    });
    serverDetached = res.ok;
    if (await deleteToken(messaging)) return true;
  } catch {
    // Browser-level unsubscription also invalidates the old push endpoint.
  }
  return await subscription.unsubscribe().catch(() => false) || serverDetached;
}
