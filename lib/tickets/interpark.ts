import type { SeatGrade, SeatReadState } from './firestoreSchema';
import { availableCount, readStatusBatch, parseSeatLayout, type BlockGrades, type Performance } from './seatBitmap';

export type SeatStatusParams = Performance & { blockCodes: string[] };
export type SeatStatusResult = {
  bits: Record<string, string>; blockAvail: Record<string, number>; totalAvail: number;
  status: SeatReadState; retryAfter: number;
};

async function readSeatResource(kind: 'seatStatus' | 'seatMeta', params: Performance, blocks: string[]) {
  const url = new URL(`https://tickets.interpark.com/onestop/api/${kind}`);
  for (const key of ['goodsCode', 'placeCode', 'playSeq'] as const) url.searchParams.set(key, params[key]);
  for (const code of blocks) url.searchParams.append('blockKeys', `001:${code}`);
  url.searchParams.set('bizCode', '61776');
  const res = await fetch(url, {
    headers: { Accept: 'application/json' }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
  });
  if (res.status === 429) {
    const header = res.headers.get('Retry-After');
    const until = header && /^\d+$/.test(header) ? Date.now() + Number(header) * 1000 : Date.parse(header ?? '');
    return { payload: null, retryAfter: Math.max(Date.now() + 5 * 60_000, Number.isFinite(until) ? until : 0) };
  }
  if (!res.ok) throw new Error('좌석 자료를 조회할 수 없습니다.');
  return { payload: await res.json(), retryAfter: 0 };
}

export async function fetchSeatStatus(params: SeatStatusParams): Promise<SeatStatusResult> {
  const bits: Record<string, string> = {};
  const blockAvail: Record<string, number> = {};
  const blocks = [...new Set(params.blockCodes)].filter(code => /^\d{1,5}$/.test(code));
  let retryAfter = 0;
  for (let i = 0; i < blocks.length; i += 16) {
    const batch = blocks.slice(i, i + 16);
    try {
      const response = await readSeatResource('seatStatus', params, batch);
      if (response.retryAfter) { retryAfter = response.retryAfter; break; }
      // Without one slot per requested block the positional association is ambiguous.
      const parsed = readStatusBatch(response.payload?.data, batch);
      if (!parsed) break;
      Object.assign(bits, parsed);
      for (const [code, value] of Object.entries(parsed)) blockAvail[code] = availableCount(value);
    } catch { break; }
  }
  const count = Object.keys(bits).length;
  const status = retryAfter ? 'limited' : !count ? 'unavailable' : count < params.blockCodes.length ? 'partial' : 'ok';
  return { bits, blockAvail, totalAvail: Object.values(blockAvail).reduce((a, b) => a + b, 0), status, retryAfter };
}

export async function fetchGradeLayout(params: SeatStatusParams, grades: SeatGrade[]) {
  const blocks = [...new Set(params.blockCodes)].filter(code => /^\d{1,5}$/.test(code));
  const maps: Record<string, BlockGrades> = {};
  let retryAfter = 0;
  for (let i = 0; i < blocks.length; i += 2) {
    const batch = blocks.slice(i, i + 2);
    try {
      const response = await readSeatResource('seatMeta', params, batch);
      if (response.retryAfter) { retryAfter = response.retryAfter; break; }
      const parsed = parseSeatLayout(response.payload, params, batch, grades);
      if (!Object.keys(parsed).length) break;
      Object.assign(maps, parsed);
    } catch { break; }
  }
  return { maps, retryAfter };
}
