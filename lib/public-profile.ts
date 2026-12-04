export function publicProfile(uid: string, username: string, account?: Record<string, unknown>) {
  if (!account || account.username !== username) return null;
  const profile: Record<string, string> = { uid, username };
  for (const field of ['displayName', 'photoURL', 'bio', 'bgmYoutubeUrl', 'bgImageURL']) {
    if (typeof account[field] === 'string') profile[field] = account[field];
  }
  return profile;
}
