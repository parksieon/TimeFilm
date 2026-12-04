import test from 'node:test';
import assert from 'node:assert/strict';
import { availableByGrade, availableCount, fitsBlock, newlyAvailable, parseSeatLayout, personalChanges,
  readStatusBatch, validSelection } from '../lib/tickets/seatBitmap.ts';

const show = { goodsCode: '26001421', placeCode: '25001214', playSeq: '001' };
const grades = [{ code: '1', name: 'R석' }, { code: '2', name: 'S석' }, { code: '3', name: 'A석' }];
const mixed = { size: 4, codes: ['1', '2', '3', ''] };
const first = '00000000000000000000000000000000000000000000000000000000000000010';
const second = '0300300000000000000000000000000000000000000000000000000000000C018';

test('matches nine rendered positions, including the mixed R/S block and the C nibble', () => {
  assert.equal(availableCount(first), 1);
  assert.equal(availableCount(second), 8);
  const openedIndices = (bits) => {
    const codes = Array.from({length: 260}, (_, i) => String(i + 1));
    return Object.keys(availableByGrade(bits, {size: 260, codes})).map(n => Number(n) - 1);
  };
  assert.deepEqual(openedIndices(first), [255]);
  assert.deepEqual(openedIndices(second), [6, 7, 18, 19, 244, 245, 255, 256]);
});

test('matches scoped seat IDs, disallows mixed-seat guesses and missing grades', () => {
  const seat = (n, grade, name) => ({ seatInfoId: '26001421:25001214:001:' + n, seatGrade: grade, seatGradeName: name });
  const payload = { data: [{ blockKey: '001:102', seats: [
    seat(212, '2', 'S석'), seat(211, '1', 'R석'), seat(213, null, null), seat(214, '1', 'S석'),
  ] }] };
  assert.deepEqual(parseSeatLayout(payload, show, ['102'], grades)['102'], { size: 4, codes: ['1', '2', '', ''] });
  assert.deepEqual(parseSeatLayout(payload, { ...show, playSeq: '002' }, ['102'], grades), {});
  assert.deepEqual(parseSeatLayout(payload, show, ['103'], grades), {});
  payload.data[0].seats[1].seatInfoId = '26001421:25001214:001:222';
  assert.deepEqual(parseSeatLayout(payload, show, ['102'], grades)['102'].codes, []);
});

test('an R seat opening while S closes alerts only selected matching seats and blocks', () => {
  const {changes} = newlyAvailable({'102':'4'}, {'102':'8'}, {'102':mixed});
  assert.deepEqual(personalChanges(changes, ['102'], ['1'], grades), [{code:'102', delta:1, gradeName:'R석'}]);
  assert.deepEqual(personalChanges(changes, ['102'], ['2','3'], grades), []);
  assert.deepEqual(personalChanges(changes, ['101'], ['1'], grades), []);
  assert.deepEqual(personalChanges(changes, ['102'], undefined, grades), [{code:'102', delta:1}]);
});

test('missing grades wait, resolve once if still open, and discard closed seats', () => {
  const first = newlyAvailable({'102':'0'}, {'102':'8'}, {});
  assert.deepEqual(personalChanges(first.changes, ['102'], ['1'], grades), []);
  assert.deepEqual(first.pending, {'102':'8'});
  const later = newlyAvailable({'102':'8'}, {'102':'8'}, {'102':mixed}, first.pending);
  assert.deepEqual(personalChanges(later.changes, ['102'], ['1'], grades), [{code:'102', delta:1, gradeName:'R석'}]);
  assert.deepEqual(personalChanges(later.changes, ['102'], [], grades), []);
  assert.deepEqual(later.pending, {});
  assert.deepEqual(newlyAvailable({'102':'8'}, {'102':'0'}, {'102':mixed}, first.pending), {changes:[],pending:{}});
});

test('unknown blocks, failed/partial reads and padding are never a zero-seat baseline', () => {
  assert.equal(readStatusBatch(['8'], ['101','102']), null);
  assert.deepEqual(readStatusBatch([null, '0', 'reject'], ['101','102','103']), {'102':'0'});
  assert.deepEqual(newlyAvailable({}, {'102':'8'}, {'102':mixed}).changes, []);
  assert.deepEqual(newlyAvailable({'102':'00'}, {'102':'8'}, {'102':mixed}).changes, []);
  assert.deepEqual(newlyAvailable({'102':'8'}, {}, {}, {'102':'8'}).pending, {'102':'8'});
  assert.equal(fitsBlock('01', { size: 5, codes: [] }), false);
  assert.equal(fitsBlock('08', { size: 5, codes: [] }), true);
});

test('only selections in the current product catalog are accepted', () => {
  assert.ok(validSelection([], grades));
  assert.ok(validSelection(['1','3'], grades));
  assert.equal(validSelection(['9'], grades), false);
  assert.equal(validSelection(['1','1'], grades), false);
  assert.equal(validSelection(null, grades), false);
});
