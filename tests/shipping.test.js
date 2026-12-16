import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

// 해외 배송비 n분의 1 분담과 입금 확인 규칙
let s;
beforeEach(async () => { s = await startServer(); });
afterEach(async () => { await s.stop(); });
const join = (u, id, quantity = 1) => s.as(u).post(`/api/group-buys/${id}/participations`, { quantity });

test('S01 배송비 미리보기: 참여 인원이 늘수록 1인 배송비가 줄어듦 (수량이 아니라 인원으로 나눔)', async () => {
  const gb = await s.createGroupBuy({ shippingFee: 30000, targetQty: 1, maxQty: 10 });
  assert.equal((await s.call('GET', `/api/group-buys/${gb.id}`)).body.shippingShareIfJoin, 30000);
  await join('alice', gb.id, 3);
  let d = (await s.call('GET', `/api/group-buys/${gb.id}`)).body;
  assert.equal(d.participantCount, 1);
  assert.equal(d.shippingSharePreview, 30000);
  assert.equal(d.shippingShareIfJoin, 15000);
  await join('bob', gb.id, 1);
  await join('charlie', gb.id, 1);
  d = (await s.call('GET', `/api/group-buys/${gb.id}`)).body;
  assert.equal(d.shippingSharePreview, 10000);
});

test('S02 마감 시 1인 배송비 확정: 나누어떨어지지 않으면 원 단위 올림, 확정 후에는 변하지 않음', async () => {
  const gb = await s.createGroupBuy({ shippingFee: 10000, targetQty: 3 });
  await join('alice', gb.id); await join('bob', gb.id); await join('charlie', gb.id);
  // 마감 전에는 확정값 없음
  assert.ok(s.parts(gb.id).every(p => p.shipping_share === null));
  await s.as('host1').post(`/api/group-buys/${gb.id}/close`);
  assert.deepEqual(s.parts(gb.id).map(p => p.shipping_share), [3334, 3334, 3334]);
  const log = (await s.as('host1').get(`/api/group-buys/${gb.id}/logs`)).body.at(-1);
  assert.match(log.reason, /3334원/);
});

test('S03 마감 후 참여 취소가 막혀서 남은 사람의 배송비가 늘어나지 않음', async () => {
  const gb = await s.createGroupBuy({ shippingFee: 20000, targetQty: 2 });
  const a = (await join('alice', gb.id)).body;
  await join('bob', gb.id);
  await s.as('host1').post(`/api/group-buys/${gb.id}/close`);
  assert.equal((await s.as('alice').post(`/api/participations/${a.id}/cancel`)).status, 409);
  assert.deepEqual(s.parts(gb.id).map(p => p.shipping_share), [10000, 10000]);
});

test('S04 입금 확인: 주최자만, 마감 후에만, 한 번만', async () => {
  const gb = await s.createGroupBuy({ targetQty: 1 });
  const a = (await join('alice', gb.id)).body;
  const early = await s.as('host1').post(`/api/participations/${a.id}/confirm-payment`);
  assert.equal(early.body.code, 'NOT_CLOSED');
  await s.as('host1').post(`/api/group-buys/${gb.id}/close`);
  assert.equal((await s.as('alice').post(`/api/participations/${a.id}/confirm-payment`)).status, 403);
  assert.equal((await s.as('bob').post(`/api/participations/${a.id}/confirm-payment`)).status, 403);
  assert.equal((await s.as('host1').post(`/api/participations/${a.id}/confirm-payment`)).status, 200);
  const again = await s.as('host1').post(`/api/participations/${a.id}/confirm-payment`);
  assert.equal(again.body.code, 'ALREADY_PAID');
  assert.equal(s.logCount(gb.id), 4); // CREATE, JOIN, CLOSE, CONFIRM_PAYMENT (중복 확인은 기록 안 됨)
});

test('S05 미입금자가 있으면 완료 불가, 전원 입금 후 완료', async () => {
  const gb = await s.createGroupBuy({ targetQty: 2 });
  const a = (await join('alice', gb.id)).body;
  const b = (await join('bob', gb.id)).body;
  await s.as('host1').post(`/api/group-buys/${gb.id}/close`);
  await s.as('host1').post(`/api/participations/${a.id}/confirm-payment`);
  const r = await s.as('host1').post(`/api/group-buys/${gb.id}/complete`);
  assert.equal(r.body.code, 'UNPAID_PARTICIPANTS');
  assert.equal(s.row(gb.id).status, 'CLOSED');
  await s.as('host1').post(`/api/participations/${b.id}/confirm-payment`);
  assert.equal((await s.as('host1').post(`/api/group-buys/${gb.id}/complete`)).body.status, 'COMPLETED');
});

test('S06 참여자가 생기면 배송비 총액 변경 불가 (다른 사람 부담액이 바뀌므로)', async () => {
  const gb = await s.createGroupBuy({ shippingFee: 30000 });
  assert.equal((await s.as('host1').patch(`/api/group-buys/${gb.id}`, { shippingFee: 25000 })).status, 200);
  await join('alice', gb.id);
  const r = await s.as('host1').patch(`/api/group-buys/${gb.id}`, { shippingFee: 50000 });
  assert.equal(r.body.code, 'LOCKED_FIELD');
  assert.equal(s.row(gb.id).shipping_fee, 25000);
});

test('S07 마감(정산 확정) 도중 실패: 배송비 확정값도 상태도 남지 않음', async () => {
  const gb = await s.createGroupBuy({ shippingFee: 9000, targetQty: 2 });
  await join('alice', gb.id); await join('bob', gb.id);
  s.db.exec(`CREATE TRIGGER inject_fail BEFORE INSERT ON activity_logs WHEN NEW.action='CLOSE'
    BEGIN SELECT RAISE(ABORT, 'TEST_INJECTED_FAILURE'); END;`);
  assert.equal((await s.as('host1').post(`/api/group-buys/${gb.id}/close`)).status, 500);
  assert.equal(s.row(gb.id).status, 'RECRUITING');
  assert.ok(s.parts(gb.id).every(p => p.shipping_share === null));
});
