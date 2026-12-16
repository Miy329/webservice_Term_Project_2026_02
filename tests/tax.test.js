import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

// 구매 국가와 관세 감수(ALLOW_TAXED) 모드
let s;
beforeEach(async () => { s = await startServer(); });
afterEach(async () => { await s.stop(); });
const taxed = () => s.createGroupBuy({ unitPrice: 50000, dutyFreeLimit: 200000, taxMode: 'ALLOW_TAXED', targetQty: 2, maxQty: 10, perUserLimit: 3 });
const join = (u, id, body) => s.as(u).post(`/api/group-buys/${id}/participations`, body);

test('X01 관세 감수 공구: 동의 없이 참여하면 409, 동의하면 면세 한도를 넘어도 참여', async () => {
  const gb = await taxed();
  const no = await join('alice', gb.id, { quantity: 3 });
  assert.equal(no.body.code, 'TAX_CONSENT_REQUIRED');
  assert.equal(s.parts(gb.id).length, 0);
  assert.equal((await join('alice', gb.id, { quantity: 3, taxConsent: true })).status, 201);
  assert.equal((await join('bob', gb.id, { quantity: 3, taxConsent: true })).status, 201);   // 300,000원 > 한도
  const d = (await s.call('GET', `/api/group-buys/${gb.id}`)).body;
  assert.equal(d.willBeTaxed, true);
  assert.equal(d.dutyFreeRemaining, -100000);
  assert.ok(s.parts(gb.id).every(p => p.tax_consent === 1));
});

test('X02 면세 전용 공구(기본)에서는 동의해도 한도 초과 불가', async () => {
  const gb = await s.createGroupBuy({ unitPrice: 50000, dutyFreeLimit: 200000, targetQty: 2, maxQty: 10, perUserLimit: 3 });
  await join('alice', gb.id, { quantity: 3 });
  const r = await join('bob', gb.id, { quantity: 2, taxConsent: true });
  assert.equal(r.body.code, 'OVER_DUTY_FREE_LIMIT');
});

test('X03 구매 국가: 미국은 면세 한도 기본값 270,000원, 그 외 200,000원, 목록에 없는 국가는 400', async () => {
  const us = await s.createGroupBuy({ originCountry: 'US' });
  const jp = await s.createGroupBuy({ originCountry: 'JP' });
  assert.equal(us.dutyFreeLimit, 270000);
  assert.equal(jp.dutyFreeLimit, 200000);
  assert.equal(us.countryName, '미국');
  const bad = await s.as('host1').post('/api/group-buys', { title: '나라 오류', unitPrice: 1000, targetQty: 1, maxQty: 1, perUserLimit: 1,
    originCountry: 'KR', deadline: new Date(Date.now() + 86400000).toISOString() });
  assert.equal(bad.status, 400);
});

test('X04 참여자가 생기면 관세 방식·국가 변경 불가 (동의하지 않은 사람에게 관세가 붙는 것 방지)', async () => {
  const gb = await s.createGroupBuy();
  await join('alice', gb.id, { quantity: 1 });
  assert.equal((await s.as('host1').patch(`/api/group-buys/${gb.id}`, { taxMode: 'ALLOW_TAXED' })).body.code, 'LOCKED_FIELD');
  assert.equal((await s.as('host1').patch(`/api/group-buys/${gb.id}`, { originCountry: 'US' })).body.code, 'LOCKED_FIELD');
  assert.equal(s.row(gb.id).tax_mode, 'DUTY_FREE_ONLY');
});
