import type { SeatGrade } from './firestoreSchema';

export type Performance = { goodsCode: string; placeCode: string; playSeq: string };
export type BlockGrades = { size: number; codes: string[] };
export type SeatChange = { code: string; delta: number; grades: Record<string, number> };

export function isBitmap(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 8192 && /^[\da-f]+$/i.test(value);
}

export function readStatusBatch(values: unknown, blocks: string[]): Record<string, string> | null {
  if (!Array.isArray(values) || values.length !== blocks.length) return null;
  const result: Record<string, string> = {};
  blocks.forEach((code, index) => { if (isBitmap(values[index])) result[code] = values[index]; });
  return result;
}

const bitCounts = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

export function availableCount(bits: string) {
  let count = 0;
  for (const digit of bits) count += bitCounts[parseInt(digit, 16)];
  return count;
}

export function fitsBlock(bits: string, map?: BlockGrades): map is BlockGrades {
  if (!map || map.size <= 0 || Math.ceil(map.size / 4) !== bits.length) return false;
  const padding = (4 - map.size % 4) % 4;
  return (parseInt(bits[bits.length - 1], 16) & ((1 << padding) - 1)) === 0;
}

// The booking map uses the most significant bit for the first seat in each nibble.
export function availableByGrade(bits: string, map?: BlockGrades) {
  const counts: Record<string, number> = Object.create(null);
  if (fitsBlock(bits, map)) {
    map.codes.forEach((code, index) => {
      if (code && (parseInt(bits[Math.floor(index / 4)], 16) & (8 >> (index % 4))))
        counts[code] = (counts[code] ?? 0) + 1;
    });
  }
  return counts;
}

export function newlyAvailable(previous: Record<string, string>, current: Record<string, string>,
  layout: Record<string, BlockGrades>, waiting: Record<string, string> = {}) {
  const changes: SeatChange[] = [];
  const pending = { ...waiting };
  for (const [code, bits] of Object.entries(current)) {
    const old = previous[code];
    delete pending[code];
    if (!old || old.length !== bits.length) continue;
    const map = fitsBlock(bits, layout[code]) && fitsBlock(old, layout[code]) ? layout[code] : undefined;
    const grades: Record<string, number> = Object.create(null);
    let delta = 0;
    let unknown = '';
    const queued = waiting[code]?.length === bits.length ? waiting[code] : '';
    for (let i = 0; i < bits.length; i++) {
      const available = parseInt(bits[i], 16);
      const opened = available & ~parseInt(old[i], 16);
      delta += bitCounts[opened];
      let needsGrade = opened | (available & parseInt(queued[i] ?? '0', 16));
      if (needsGrade && map) for (let bit = 0; bit < 4; bit++) {
        const mask = 8 >> bit;
        const grade = map.codes[i * 4 + bit];
        if (grade && (needsGrade & mask)) {
          grades[grade] = (grades[grade] ?? 0) + 1;
          needsGrade &= ~mask;
        }
      }
      unknown += needsGrade.toString(16);
    }
    if (/[^0]/.test(unknown)) pending[code] = unknown;
    if (delta || Object.keys(grades).length) changes.push({ code, delta, grades });
  }
  return { changes, pending };
}

export function personalChanges(changes: SeatChange[], blocks: string[], selection: string[] | undefined,
  catalog: SeatGrade[]): { code: string; delta: number; gradeName?: string }[] {
  const interested = new Set(blocks);
  const wanted = new Set(selection ?? []);
  return changes.flatMap(change => {
    if (!interested.has(change.code)) return [];
    if (wanted.size === 0) return change.delta ? [{ code: change.code, delta: change.delta }] : [];
    return catalog.filter(g => wanted.has(g.code) && change.grades[g.code] > 0)
      .map(g => ({ code: change.code, delta: change.grades[g.code], gradeName: g.name }));
  });
}

export function validSelection(value: unknown, catalog: SeatGrade[]): value is string[] {
  return Array.isArray(value) && value.length <= 64 && value.every(code =>
    typeof code === 'string' && catalog.some(g => g.code === code)) && new Set(value).size === value.length;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function parseSeatLayout(payload: unknown, performance: Performance, blocks: string[],
  grades: SeatGrade[]): Record<string, BlockGrades> {
  const root = record(payload);
  const data = root?.data ?? payload;
  const items = Array.isArray(data) ? data : Object.values(record(data) ?? {});
  const result: Record<string, BlockGrades> = {};
  const allowed = new Set(grades.map(g => g.code));
  const prefix = `${performance.goodsCode}:${performance.placeCode}:${performance.playSeq}:`;
  for (const item of items) {
    const block = record(item);
    if (!block || typeof block.blockKey !== 'string' || !Array.isArray(block.seats)) continue;
    const code = block.blockKey.replace(/^001:/, '');
    if (!blocks.includes(code) || block.blockKey !== `001:${code}` || !block.seats.length || block.seats.length > 32768) continue;
    let foreign = false;
    const positions = block.seats.map((raw: unknown) => {
      const seat = record(raw) ?? {};
      const grade = String(seat.seatGrade ?? seat.gradeCode ?? '');
      const name = typeof seat.seatGradeName === 'string' ? seat.seatGradeName.trim() : '';
      const matching = grades.filter(g => g.name === name);
      const verified = allowed.has(grade) && (!name || matching.some(g => g.code === grade)) ? grade
        : !grade && matching.length === 1 ? matching[0].code : '';
      const id = String(seat.seatInfoId ?? seat.seatId ?? '');
      if (id.includes(':') && !id.startsWith(prefix)) foreign = true;
      const suffix = id.startsWith(prefix) ? id.slice(prefix.length) : '';
      return { grade: seat.isExposable === false ? '' : verified, id: /^\d{1,9}$/.test(suffix) ? Number(suffix) : null };
    });
    if (foreign) continue;
    // A mixed block needs an unambiguous order. The rendered map uses consecutive
    // scoped seat IDs within each block. Printed row/seat numbers can repeat.
    positions.sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
    const first = positions[0];
    const ordered = first.id !== null && positions.every((p, i) => p.id === first.id! + i);
    const uniform = !!first.grade && positions.every(p => p.grade === first.grade);
    result[code] = {
      size: positions.length, codes: ordered || uniform ? positions.map(p => p.grade) : [],
    };
  }
  return result;
}
