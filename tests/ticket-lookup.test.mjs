import assert from 'node:assert/strict';
import test from 'node:test';
import { extractGoodsCode, fetchGoodsSummary } from '../lib/tickets/interparkMeta.ts';

const code = '26001421';
const detail = {
  goodsCode: code,
  goodsName: '국립합창단 〈헨델 메시아〉',
  placeCode: '25001214',
  placeName: '예술의전당 콘서트홀',
  playStartDate: '2026-12-15',
  playEndDate: '2026-12-16',
};

function productPage(...details) {
  const model = 'a:' + JSON.stringify(details.map(goodsDetail => ['$', 'section', null, { goodsDetail }]));
  // The real page may split a single product record over multiple inline scripts.
  const cut = model.lastIndexOf('goodsCode') + 3;
  return [model.slice(0, cut), model.slice(cut)].map(chunk =>
    '<script nonce="example">self.__next_f.push(' + JSON.stringify([1, chunk]) + ')</script>'
  ).join('');
}

test('NOL, legacy links, booking queries and bare codes resolve to the same product', () => {
  for (const input of [
    'https://nol.yanolja.com/ticket/products/26001421?utm_source=share',
    'https://tickets.interpark.com/goods/26001421',
    'https://tickets.interpark.com/onestop/api/seatStatus?goodsCode=26001421&playSeq=001',
    'https://ticket.interpark.com/Ticket/Goods/GoodsInfo.asp?GoodsCode=26001421',
    ' 26001421 ',
  ]) assert.equal(extractGoodsCode(input), code);
  assert.equal(extractGoodsCode('https://tickets.interpark.com/onestop/seat'), null);
  assert.equal(extractGoodsCode('https://nol.yanolja.com/ticket/products/26001421abc'), null);
});

test('reads only the requested product across chunks, including escaped text and nested fields', async t => {
  const goodsName = '합창단 "겨울" {공연}';
  const page = productPage(
    { ...detail, goodsCode: '12345678' },
    { ...detail, notes: { text: '중괄호 } 와 따옴표 "' }, goodsName },
  );
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, 'https://nol.yanolja.com/ticket/products/' + code);
    return new Response(page);
  });
  assert.deepEqual(await fetchGoodsSummary(code), {
    ...detail, goodsName, playStartDate: '20261215', playEndDate: '20261216',
    venueTemplate: 'SAC_CONCERT', supported: true, grades: [],
  });
  assert.equal(fetch.mock.callCount(), 1);
});

test('preserves an unknown venue and an open-ended run', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(productPage({
    ...detail, placeCode: '99999999', playEndDate: null,
  })));
  const meta = await fetchGoodsSummary(code);
  assert.equal(meta.placeCode, '99999999');
  assert.equal(meta.venueTemplate, 'CUSTOM');
  assert.equal(meta.supported, false);
  assert.equal(meta.playEndDate, '');
});

test('offers each official seat grade once regardless of price discounts', async t => {
  const prices = { all: [
    { seatGrade: '7', seatGradeName: 'R석', priceGrade: '01' },
    { seatGrade: '7', seatGradeName: 'R석', priceGrade: '02' },
    { seatGrade: '1', seatGradeName: 'S석', priceGrade: '01' },
  ] };
  const chunk = 'a:' + JSON.stringify({ goodsDetail: detail, prices });
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('<script>self.__next_f.push(' + JSON.stringify([1, chunk]) + ')</script>'));
  assert.deepEqual((await fetchGoodsSummary(code)).grades, [{ code: '7', name: 'R석' }, { code: '1', name: 'S석' }]);
});

test('does not substitute an unrelated product or retry a rate-limited page', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response(productPage({ ...detail, goodsCode: '12345678' })));
  await assert.rejects(fetchGoodsSummary(code), /공연장 정보를 확인할 수 없습니다/);
  fetch.mock.mockImplementation(async () => new Response(null, { status: 429 }));
  await assert.rejects(fetchGoodsSummary(code), /일시 제한/);
  assert.equal(fetch.mock.callCount(), 2);
});
