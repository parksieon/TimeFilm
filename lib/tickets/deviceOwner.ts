import { createHash } from 'node:crypto';

export function deviceKey(token: string) {
  return createHash('sha256').update(token).digest('hex');
}
