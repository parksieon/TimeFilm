import type { SeatGrade, VenueTemplate } from './firestoreSchema';

const PRODUCT_BASE = 'https://nol.yanolja.com/ticket/products';

const PLACE_CODE_TO_TEMPLATE: Record<string, VenueTemplate> = {
  '25001214': 'SAC_CONCERT',
  '17000515': 'IBK_CHAMBER',
  '25001205': 'LOTTE_CONCERT',
};

/** NOL product links, legacy Interpark goods links, booking URLs and bare codes. */
export function extractGoodsCode(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d{6,}$/.test(trimmed)) return trimmed;
  const path = trimmed.match(/\/(?:goods|ticket\/products)\/(\d{6,})(?=[/?#]|$)/i);
  if (path) return path[1];
  return trimmed.match(/[?&]goodsCode=(\d{6,})(?=[&#]|$)/i)?.[1] ?? null;
}

export type GoodsMeta = {
  grades: SeatGrade[];
  goodsCode: string;
  goodsName: string;
  placeCode: string;
  placeName: string;
  playStartDate: string; // YYYYMMDD
  playEndDate: string;
  venueTemplate: VenueTemplate;
  supported: boolean;
};

function compactDate(value: unknown): string {
  if (typeof value !== 'string') return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match) return match.slice(1).join('');
  return /^\d{8}$/.test(value) ? value : '';
}

// The public product page serializes its model into script chunks. Decode them as
// JSON strings and join them first; a chunk boundary need not be a field boundary.
function readProductModel(html: string): string {
  const chunks: string[] = [];
  const scripts = /<script\b[^>]*>\s*self\.__next_f\.push\(\s*\[\s*1\s*,\s*("(?:\\.|[^"\\])*")\s*\]\s*\)\s*;?\s*<\/script>/g;
  for (const match of html.matchAll(scripts)) {
    chunks.push(JSON.parse(match[1]) as string);
  }
  return chunks.join('');
}

// Parse one object without evaluating script code. Braces inside strings or
// nested values must not terminate the outer goodsDetail object.
function readDetailObject(model: string, start: number): Record<string, unknown> | null {
  const tokens = /"(?:\\.|[^"\\])*"|[{}]/g;
  tokens.lastIndex = start;
  let depth = 0;
  let token;
  while ((token = tokens.exec(model)) !== null) {
    if (token[0] === '{') depth++;
    if (token[0] === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(model.slice(start, tokens.lastIndex));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function readGrades(model: string): SeatGrade[] {
  const match = /[{,]\s*"prices"\s*:\s*(?=\{)/.exec(model);
  if (!match) return [];
  const prices = readDetailObject(model, match.index + match[0].length);
  const grades = new Map<string, string>();
  if (Array.isArray(prices?.all)) {
    for (const row of prices.all) {
      if (!row || typeof row.seatGradeName !== 'string') continue;
      const code = String(row.seatGrade ?? '');
      const name = row.seatGradeName.trim();
      if (/^[a-zA-Z0-9_-]{1,16}$/.test(code) && name && name.length <= 60) grades.set(code, name);
    }
  }
  return Array.from(grades, ([code, name]) => ({ code, name }));
}

function parseGoodsSummary(html: string, goodsCode: string): GoodsMeta {
  const model = readProductModel(html);
  for (const match of model.matchAll(/[{,]\s*"goodsDetail"\s*:\s*(?=\{)/g)) {
    const detail = readDetailObject(model, match.index! + match[0].length);
    if (detail?.goodsCode !== goodsCode) continue;
    const { goodsName, placeCode, placeName } = detail;
    if (
      typeof goodsName !== 'string' || !goodsName.trim() ||
      typeof placeCode !== 'string' || !/^\d+$/.test(placeCode) ||
      typeof placeName !== 'string' || !placeName.trim()
    ) continue;

    const template = PLACE_CODE_TO_TEMPLATE[placeCode] ?? 'CUSTOM';
    return {
      goodsCode, goodsName, placeCode, placeName,
      grades: readGrades(model),
      playStartDate: compactDate(detail.playStartDate),
      playEndDate: compactDate(detail.playEndDate),
      venueTemplate: template,
      supported: template !== 'CUSTOM',
    };
  }
  throw new Error('NOL 상품 페이지에서 이 공연의 공연장 정보를 확인할 수 없습니다.');
}

export async function fetchGoodsSummary(goodsCode: string): Promise<GoodsMeta> {
  if (!/^\d{6,}$/.test(goodsCode)) throw new Error('공연번호를 확인해 주세요.');
  let res: Response;
  try {
    res = await fetch(`${PRODUCT_BASE}/${goodsCode}`, {
      headers: { Accept: 'text/html', 'Accept-Language': 'ko' },
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
      next: { revalidate: 300 },
    });
  } catch (cause) {
    throw new Error('NOL 상품 페이지에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.', { cause });
  }
  if (res.status === 404) throw new Error('NOL에서 해당 공연을 찾을 수 없습니다.');
  if (res.status === 429) throw new Error('NOL이 공연 조회를 일시 제한했습니다. 잠시 후 다시 시도해 주세요.');
  if (!res.ok) throw new Error(`NOL 공연 정보 조회 실패 (HTTP ${res.status})`);
  return parseGoodsSummary(await res.text(), goodsCode);
}
