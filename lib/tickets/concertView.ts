import type { ConcertDoc } from './firestoreSchema';

export function concertView(c: ConcertDoc) {
  const s = c.state;
  return {
    name: c.name, goodsCode: c.goodsCode, playSeq: c.playSeq,
    playStartDate: c.playStartDate, playEndDate: c.playEndDate,
    blocks: (c.blocks ?? []).map(({ code, label }) => ({ code, label })),
    grades: (c.grades ?? []).map(({ code, name }) => ({ code, name })),
    lastAlertAt: c.lastAlertAt?.toMillis(),
    state: {
      blockAvail: s?.blockAvail ?? {}, blockTotal: s?.blockTotal ?? {}, totalAvail: s?.totalAvail ?? 0,
      totalSeats: s?.totalSeats ?? 0, readStatus: s?.readStatus, retryAfter: s?.retryAfter,
      measuredBlocks: s?.measuredBlocks, mappedBlocks: s?.mappedBlocks, gradedSeats: s?.gradedSeats,
      blockGradeAvail: s?.blockGradeAvail, updatedAt: s?.updatedAt?.toMillis(),
    },
  };
}

export type ConcertView = ReturnType<typeof concertView>;
