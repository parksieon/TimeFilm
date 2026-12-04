import test from 'node:test';
import assert from 'node:assert/strict';
import { publicProfile } from '../lib/public-profile.ts';
import { seatStatusText } from '../lib/tickets/statusText.ts';
import { resolveSeatLayout } from '../lib/tickets/seatLayoutResolver.ts';

test('published usernames display only profile fields and use the mapping owner', () => {
  const stored = { username: 'alice', uid: 'unexpected', displayName: 'Alice', quotaBytes: 500, fcmTokens: ['private'], bio: 99 };
  assert.deepEqual(publicProfile('owner', 'alice', stored), { uid: 'owner', username: 'alice', displayName: 'Alice' });
  assert.equal(publicProfile('owner', 'old-name', stored), null);
  assert.equal(publicProfile('owner', 'alice', { displayName: 'Ticket watcher' }), null);
  assert.equal(publicProfile('owner', 'alice'), null);
});

test('expired deadlines do not claim a current provider block', () => {
  const until = Date.parse('2026-12-04T04:26:39Z');
  assert.match(seatStatusText('limited', until, until - 1), /13:26:39/);
  assert.match(seatStatusText('limited', until, until), /대기 시간이 지나/);
  assert.match(seatStatusText('limited', 0, until), /이전 조회/);
  assert.equal(seatStatusText('ok', 0, until), '');
  assert.match(seatStatusText('partial', 0, until), /일부 구역/);
});

test('a limited venue lookup stops and discards an incomplete layout', async t => {
  const limited = () => new Response(null, { status: 429, headers: { 'Retry-After': '420' } });
  const fetcher = t.mock.method(globalThis, 'fetch', limited);
  const lookup = () => resolveSeatLayout('fixture', 'fixture', '001');
  const isLimited = error => error.status === 429 && error.retryAfter === '420';
  await assert.rejects(lookup, isLimited);
  assert.equal(fetcher.mock.callCount(), 1);
  fetcher.mock.mockImplementationOnce(() => Response.json({ data: [
    { blockKey: '001:001', seats: [{ floor: '1층' }] },
  ] }));
  await assert.rejects(lookup, isLimited);
  assert.equal(fetcher.mock.callCount(), 3);
});
