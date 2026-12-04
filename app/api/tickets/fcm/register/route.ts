// /app/api/tickets/fcm/register/route.ts
// POST: register a browser FCM token under users/{uid}/devices/{token}.
// Body: { token: string, device?: string }
//
// 서브컬렉션 패턴인 이유: users/{uid} 문서는 공개 페이지 헤더용으로 read public 인데
// 그 안에 fcmTokens 배열을 두면 누구나 토큰·UA 를 enumerate 가능. 토큰은 본인만 read
// 가능한 서브컬렉션으로 분리해야 PoLP 가 지켜진다.
import { NextResponse } from 'next/server';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { adminDb } from '@/lib/firebase/admin';
import { deviceKey } from '@/lib/tickets/deviceOwner';

export const runtime = 'nodejs';

async function requireUid(req: Request): Promise<string> {
  const header = req.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) throw new Error('UNAUTHENTICATED');
  const idToken = header.slice('Bearer '.length);
  const decoded = await getAuth().verifyIdToken(idToken);
  return decoded.uid;
}

// FCM 토큰은 URL-safe base64 + ':' 만 사용 — Firestore doc id 에 안전하지만
// 만일을 대비해 path 구분자 '/' 만 한 번 더 escape.
function tokenToDocId(token: string): string {
  return token.replace(/\//g, '_');
}

async function changeDevice(req: Request, remove: boolean) {
  let uid: string;
  try { uid = await requireUid(req); } catch { return new NextResponse('Unauthorized', { status: 401 }); }

  const body = await req.json().catch(() => null) as { token?: string; device?: string; checkOnly?: boolean } | null;
  if (!body || typeof body.token !== 'string' || !body.token || body.token.length > 1000 || ['.', '..'].includes(body.token)) {
    return NextResponse.json({ error: 'invalid token' }, { status: 400 });
  }

  const db = adminDb();
  const userRef = db.collection('users').doc(uid);
  const token = body.token;
  const deviceId = tokenToDocId(token);
  const deviceRef = userRef.collection('devices').doc(deviceId);
  const owner = db.collection('ticketDeviceOwners').doc(deviceKey(token));
  const registered = await db.runTransaction(async tx => {
    const [binding, device] = await Promise.all([tx.get(owner), tx.get(deviceRef)]);
    const prior = binding.get('uid');
    if (remove) {
      if (device.get('token') === token) tx.delete(deviceRef);
      // A tombstone prevents an older duplicate registration being treated as a legacy device.
      if (!binding.exists || prior === uid) tx.set(owner, { uid: null });
      return false;
    }
    if (body.checkOnly === true) {
      if (device.get('token') !== token || (binding.exists && prior !== uid && binding.get('needsConfirmation') !== true)) return false;
      if (!binding.exists || binding.get('needsConfirmation') === true) tx.set(owner, { uid });
      return true;
    }
    if (typeof prior === 'string' && prior !== uid) tx.delete(db.collection('users').doc(prior).collection('devices').doc(deviceId));
    tx.set(owner, { uid });
    tx.set(deviceRef, { token, device: typeof body.device === 'string' ? body.device.slice(0, 200) : '', createdAt: Timestamp.now() });
    return true;
  });
  if (remove || body.checkOnly) return NextResponse.json({ registered }, { headers: { 'Cache-Control': 'private, no-store' } });

  // 기존 users/{uid}.fcmTokens 배열 잔존분 정리 — 한 번이라도 register 호출되면 자동 cleanup.
  // 실패해도 무시 (필드가 원래 없는 케이스가 정상).
  await userRef.update({ fcmTokens: FieldValue.delete() }).catch(() => {});

  return NextResponse.json({ ok: true });
}

export const POST = (req: Request) => changeDevice(req, false);
export const DELETE = (req: Request) => changeDevice(req, true);
