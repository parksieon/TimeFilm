import { NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase/admin';
import { publicProfile } from '@/lib/public-profile';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  const missing = () => NextResponse.json({ error: '프로필을 찾을 수 없습니다.' }, { status: 404 });
  if (!/^[a-z0-9][a-z0-9_-]{2,19}$/.test(username)) return missing();
  const db = adminDb();
  const profile = await db.runTransaction(async tx => {
    const mapping = await tx.get(db.collection('usernames').doc(username));
    const uid = mapping.get('uid');
    if (typeof uid !== 'string' || !uid || uid.includes('/')) return null;
    const account = await tx.get(db.collection('users').doc(uid));
    return publicProfile(uid, username, account.data());
  }, { readOnly: true });
  return profile ? NextResponse.json(profile, { headers: { 'Cache-Control': 'no-store' } }) : missing();
}
