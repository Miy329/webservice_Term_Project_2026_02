import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

// 면세 한도: (모인 수량 + 내 수량) × 가격 ≤ 면세 한도
let s;
beforeEach(async () => { s = await startServer(); });
afterEach(async () => { await s.stop(); });
const join = (u, id, quantity) => s.as(u).post(`/api/group-buys/${id}/participations`, { quantity });
// 가격 50,000원, 면세 한도 200,000원 → 최대 4개까지 면세 (최대 수량은 10으로 넉넉하게)
const setup = () => s.createGroupBuy({ unitPrice: 50000, dutyFreeLimit: 200000, targetQty: 2, maxQty: 10, perUserLimit: 3 });

test('D01 경계값: 한도와 정확히 같으면 허용, 1개라도 넘으면 409 (저장 안 됨)', async () => {
  const gb = await setup();
  assert.equal((await join('alice', gb.id, 3)).status, 201);          // 150,000원
  const over = await join('bob', gb.id, 2);                            // 250,000원 → 초과
  assert.equal(over.status, 409);
  assert.equal(over.body.code, 'OVER_DUTY_FREE_LIMIT');
  assert.match(over.body.message, /최대 1개/);
  assert.equal(s.row(gb.id).joined_qty, 3);
  assert.equal((await join('bob', gb.id, 1)).status, 201);            // 200,000원 = 한도 → 허용
  const d = (await s.call('GET', `/api/group-buys/${gb.id}`)).body;
  assert.equal(d.dutyFreeRemaining, 0);
  assert.equal(d.dutyFreeQtyLeft, 0);
});

test('D02 수량 변경도 면세 한도 검사 (내 기존 수량은 빼고 계산)', async () => {
  const gb = await setup();
  const a = (await join('alice', gb.id, 2)).body;
  await join('bob', gb.id, 2);                                          // 합계 4개 = 200,000원
  assert.equal((await s.as('alice').patch(`/api/participations/${a.id}`, { quantity: 3 })).body.code, 'OVER_DUTY_FREE_LIMIT');
  assert.equal((await s.as('alice').patch(`/api/participations/${a.id}`, { quantity: 1 })).status, 200);
  assert.equal((await s.as('alice').patch(`/api/participations/${a.id}`, { quantity: 2 })).status, 200);
  assert.equal(s.row(gb.id).joined_qty, 4);
});

test('D03 등록 시 목표 수량만으로 면세 한도를 넘으면 400', async () => {
  const r = await s.as('host1').post('/api/group-buys', {
    title: '한도 초과 목표', unitPrice: 50000, dutyFreeLimit: 200000, targetQty: 5, maxQty: 10, perUserLimit: 2,
    deadline: new Date(Date.now() + 86400000).toISOString(),
  });
  assert.equal(r.status, 400);
});

test('D04 참여자가 생기면 면세 한도 변경 불가', async () => {
  const gb = await setup();
  await join('alice', gb.id, 1);
  const r = await s.as('host1').patch(`/api/group-buys/${gb.id}`, { dutyFreeLimit: 500000 });
  assert.equal(r.body.code, 'LOCKED_FIELD');
  assert.equal(s.row(gb.id).duty_free_limit, 200000);
});
