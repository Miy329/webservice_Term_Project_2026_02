import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

// 통합 검색·필터: q(상품명·설명), country, taxMode, status — 조건은 AND
let s;
before(async () => {
  s = await startServer();
  await s.createGroupBuy({ title: '일본 마스코트 인형', description: '공식몰', originCountry: 'JP' });
  await s.createGroupBuy({ title: '미국 머그컵', description: '인형 그림이 그려진 컵', originCountry: 'US' });
  await s.createGroupBuy({ title: '영국 대형 곰', description: '관세 감수', originCountry: 'UK', taxMode: 'ALLOW_TAXED', unitPrice: 90000, targetQty: 3 });
  await s.createGroupBuy({ title: '100% 순면 에코백', description: '할인율_표기', originCountry: 'JP' });
});
after(async () => { await s.stop(); });
const titles = async qs => (await s.call('GET', `/api/group-buys?${qs}`)).body.map(g => g.title);
const mine = list => list.filter(t => !['일본 캐릭터 마스코트 인형 공동구매', '일본 한정 아크릴 키링 세트', '미국 직구 캐릭터 머그컵', '영국 캐릭터 대형 인형 (관세 감수 공구)'].includes(t));

test('Q01 검색어는 상품명과 설명 모두에서 찾음', async () => {
  const r = mine(await titles('q=' + encodeURIComponent('인형')));
  assert.deepEqual(r.sort(), ['미국 머그컵', '일본 마스코트 인형'].sort());
});

test('Q02 국가·관세 방식 필터와 검색어는 AND로 결합', async () => {
  assert.deepEqual(mine(await titles('country=US')), ['미국 머그컵']);
  assert.deepEqual(mine(await titles('taxMode=ALLOW_TAXED')), ['영국 대형 곰']);
  assert.deepEqual(mine(await titles('q=' + encodeURIComponent('인형') + '&country=JP')), ['일본 마스코트 인형']);
  assert.deepEqual(mine(await titles('country=UK&taxMode=DUTY_FREE_ONLY')), []);
});

test('Q03 % 와 _ 는 글자 그대로 검색 (LIKE 특수문자 이스케이프), SQL 문법을 넣어도 안전', async () => {
  assert.deepEqual(mine(await titles('q=' + encodeURIComponent('100%'))), ['100% 순면 에코백']);
  assert.deepEqual(mine(await titles('q=' + encodeURIComponent('율_표'))), ['100% 순면 에코백']);
  assert.deepEqual(mine(await titles('q=' + encodeURIComponent("' OR 1=1 --"))), []);
});

test('Q04 잘못된 필터 값·중복 파라미터·너무 긴 검색어는 400', async () => {
  for (const qs of ['country=KR', 'taxMode=FREE', 'status=OPEN', 'q=a&q=b', 'q=' + 'x'.repeat(51)]) {
    assert.equal((await s.call('GET', `/api/group-buys?${qs}`)).status, 400, qs);
  }
});
