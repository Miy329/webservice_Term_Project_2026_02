import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let s;
beforeEach(async () => { s = await startServer(); });
afterEach(async () => { await s.stop(); });
const DAY = 86400000;

test('G01 정상 흐름: 등록 → 참여 → 조기 마감(목표 달성) → 입금 확인 → 완료', async () => {
  const gb = await s.createGroupBuy({ targetQty: 3, maxQty: 5 });
  const a = await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 2 });
  assert.equal(a.status, 201);
  const b = await s.as('bob').post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 });
  assert.equal(b.status, 201);
  assert.equal(s.row(gb.id).joined_qty, 3);

  const closed = await s.as('host1').post(`/api/group-buys/${gb.id}/close`);
  assert.equal(closed.status, 200);
  assert.equal(closed.body.status, 'CLOSED');
  for (const p of [a.body, b.body]) assert.equal((await s.as('host1').post(`/api/participations/${p.id}/confirm-payment`)).status, 200);
  const done = await s.as('host1').post(`/api/group-buys/${gb.id}/complete`);
  assert.equal(done.body.status, 'COMPLETED');
  const actions = (await s.as('host1').get(`/api/group-buys/${gb.id}/logs`)).body.map(l => l.action);
  assert.deepEqual(actions, ['CREATE', 'JOIN', 'JOIN', 'CLOSE', 'CONFIRM_PAYMENT', 'CONFIRM_PAYMENT', 'COMPLETE']);
});

test('G02 수량 제한: 남은 수량 초과·1인 한도 초과는 409, 수량 변화 없음', async () => {
  const gb = await s.createGroupBuy({ targetQty: 2, maxQty: 4, perUserLimit: 3 });
  assert.equal((await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 3 })).status, 201);
  const over = await s.as('bob').post(`/api/group-buys/${gb.id}/participations`, { quantity: 2 });
  assert.equal(over.status, 409);
  assert.equal(over.body.code, 'OVER_CAPACITY');
  const limit = await s.as('charlie').post(`/api/group-buys/${gb.id}/participations`, { quantity: 4 });
  assert.equal(limit.status, 409);
  assert.equal(limit.body.code, 'OVER_PER_USER_LIMIT');
  assert.equal(s.row(gb.id).joined_qty, 3);
});

test('G03 중복 참여: 같은 요청을 두 번 보내도 참여 1건·수량 1번만 반영', async () => {
  const gb = await s.createGroupBuy();
  const [r1, r2] = await Promise.all([
    s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 }),
    s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 }),
  ]);
  assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);
  assert.equal(s.parts(gb.id).length, 1);
  assert.equal(s.row(gb.id).joined_qty, 1);
});

test('G04 동시 참여: 남은 1개를 여러 명이 동시에 신청해도 초과 판매 없음', async () => {
  const gb = await s.createGroupBuy({ targetQty: 1, maxQty: 1, perUserLimit: 1 });
  const results = await Promise.all(['alice', 'bob', 'charlie'].map(u =>
    s.as(u).post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 })));
  assert.equal(results.filter(r => r.status === 201).length, 1);
  assert.equal(s.row(gb.id).joined_qty, 1);
});

test('G05 주최자는 자기 공동구매에 참여 불가', async () => {
  const gb = await s.createGroupBuy();
  const r = await s.as('host1').post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'HOST_CANNOT_JOIN');
});

test('G06 수량 변경: 본인만 가능, 다른 사람이 바꾸면 403이고 데이터 유지', async () => {
  const gb = await s.createGroupBuy();
  const p = (await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 })).body;
  const ok = await s.as('alice').patch(`/api/participations/${p.id}`, { quantity: 3 });
  assert.equal(ok.status, 200);
  assert.equal(s.row(gb.id).joined_qty, 3);
  const other = await s.as('bob').patch(`/api/participations/${p.id}`, { quantity: 1 });
  assert.equal(other.status, 403);
  assert.equal(s.parts(gb.id)[0].quantity, 3);
});

test('G07 참여 취소: 본인만, 취소 후 재참여 가능', async () => {
  const gb = await s.createGroupBuy();
  const p = (await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 2 })).body;
  assert.equal((await s.as('bob').post(`/api/participations/${p.id}/cancel`)).status, 403);
  const c = await s.as('alice').post(`/api/participations/${p.id}/cancel`);
  assert.equal(c.body.status, 'CANCELLED');
  assert.equal(s.row(gb.id).joined_qty, 0);
  assert.equal((await s.as('alice').post(`/api/participations/${p.id}/cancel`)).body.code, 'PARTICIPATION_NOT_ACTIVE');
  const again = await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 });
  assert.equal(again.status, 201);
  assert.equal(again.body.id, p.id);
  assert.equal(s.row(gb.id).joined_qty, 1);
});

test('G08 마감 후 참여·취소·수량변경 불가', async () => {
  const gb = await s.createGroupBuy({ targetQty: 1 });
  const p = (await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 })).body;
  await s.as('host1').post(`/api/group-buys/${gb.id}/close`);
  assert.equal((await s.as('bob').post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 })).body.code, 'NOT_RECRUITING');
  assert.equal((await s.as('alice').post(`/api/participations/${p.id}/cancel`)).body.code, 'NOT_RECRUITING');
  assert.equal((await s.as('alice').patch(`/api/participations/${p.id}`, { quantity: 2 })).body.code, 'NOT_RECRUITING');
  assert.equal(s.parts(gb.id)[0].status, 'JOINED');
});

test('G09 마감 시각이 지나면 참여 불가 (상태가 아직 RECRUITING이어도)', async () => {
  const gb = await s.createGroupBuy();
  s.time.offsetMs = 2 * DAY;
  const r = await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'DEADLINE_PASSED');
});

test('G10 목표 미달: 마감 전 조기 마감은 거절, 마감 시각 이후에는 FAILED + 참여 전부 취소', async () => {
  const gb = await s.createGroupBuy({ targetQty: 3 });
  await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 });
  const early = await s.as('host1').post(`/api/group-buys/${gb.id}/close`);
  assert.equal(early.body.code, 'TARGET_NOT_REACHED');
  s.time.offsetMs = 2 * DAY;
  const r = await s.as('host1').post(`/api/group-buys/${gb.id}/close`);
  assert.equal(r.body.status, 'FAILED');
  assert.ok(s.parts(gb.id).every(p => p.status === 'CANCELLED'));
  assert.equal(s.row(gb.id).joined_qty, 0);
});

test('G11 권한: 일반 사용자는 남의 공동구매를 마감·취소·수정할 수 없고, 관리자는 마감·취소 가능', async () => {
  const gb = await s.createGroupBuy({ targetQty: 1 });
  await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 });
  assert.equal((await s.as('bob').post(`/api/group-buys/${gb.id}/close`)).status, 403);
  assert.equal((await s.as('bob').post(`/api/group-buys/${gb.id}/cancel`, { reason: '그냥요' })).status, 403);
  assert.equal((await s.as('bob').patch(`/api/group-buys/${gb.id}`, { title: '바꿈' })).status, 403);
  assert.equal((await s.as('alice').get(`/api/group-buys/${gb.id}/participations`)).status, 403);
  assert.equal(s.row(gb.id).status, 'RECRUITING');
  assert.equal((await s.as('admin').post(`/api/group-buys/${gb.id}/close`)).body.status, 'CLOSED');
});

test('G12 종료 상태(완료·취소·실패)에서는 어떤 상태 변경도 거절', async () => {
  const gb = await s.createGroupBuy();
  await s.as('host1').post(`/api/group-buys/${gb.id}/cancel`, { reason: '공급처 품절' });
  for (const action of ['close', 'complete']) {
    assert.equal((await s.as('host1').post(`/api/group-buys/${gb.id}/${action}`)).status, 409);
  }
  assert.equal((await s.as('host1').post(`/api/group-buys/${gb.id}/cancel`, { reason: '다시 취소' })).status, 409);
  assert.equal((await s.as('host1').patch(`/api/group-buys/${gb.id}`, { title: '수정' })).status, 409);
  assert.equal(s.row(gb.id).status, 'CANCELLED');
});

test('G13 완료는 CLOSED 상태에서만 (모집 중에 바로 완료 불가)', async () => {
  const gb = await s.createGroupBuy();
  const r = await s.as('host1').post(`/api/group-buys/${gb.id}/complete`);
  assert.equal(r.body.code, 'INVALID_STATE');
});

test('G14 수정: 참여자가 생기면 가격 변경 불가, 최대 수량을 참여 수량보다 줄일 수 없음', async () => {
  const gb = await s.createGroupBuy({ maxQty: 5 });
  assert.equal((await s.as('host1').patch(`/api/group-buys/${gb.id}`, { unitPrice: 9000 })).status, 200);
  await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 3 });
  assert.equal((await s.as('host1').patch(`/api/group-buys/${gb.id}`, { unitPrice: 8000 })).body.code, 'LOCKED_FIELD');
  assert.equal((await s.as('host1').patch(`/api/group-buys/${gb.id}`, { maxQty: 3 })).status, 200);
  assert.equal((await s.as('host1').patch(`/api/group-buys/${gb.id}`, { targetQty: 2, maxQty: 2 })).body.code, 'BELOW_JOINED');
  assert.equal(s.row(gb.id).unit_price, 9000);
});

test('G15 삭제: 참여 기록이 없으면 삭제, 있으면 409(모집 취소 안내)', async () => {
  const empty = await s.createGroupBuy();
  assert.equal((await s.as('host1').del(`/api/group-buys/${empty.id}`)).status, 204);
  assert.equal(s.row(empty.id), undefined);
  const used = await s.createGroupBuy();
  const p = (await s.as('alice').post(`/api/group-buys/${used.id}/participations`, { quantity: 1 })).body;
  await s.as('alice').post(`/api/participations/${p.id}/cancel`);
  const r = await s.as('host1').del(`/api/group-buys/${used.id}`);
  assert.equal(r.body.code, 'HAS_PARTICIPANTS');
  assert.ok(s.row(used.id));
});

test('G16 입력 오류: 필수값 누락·잘못된 타입·과거 마감·max<target은 400, 저장 안 됨', async () => {
  const before = s.db.prepare('SELECT COUNT(*) AS n FROM group_buys').get().n;
  const bad = [
    { title: '제목만' },
    { title: '가격문자', unitPrice: '1000', targetQty: 1, maxQty: 1, perUserLimit: 1, deadline: new Date(Date.now() + DAY).toISOString() },
    { title: '과거마감', unitPrice: 1000, targetQty: 1, maxQty: 1, perUserLimit: 1, deadline: '2020-01-01T00:00:00Z' },
    { title: '최대<목표', unitPrice: 1000, targetQty: 5, maxQty: 3, perUserLimit: 1, deadline: new Date(Date.now() + DAY).toISOString() },
  ];
  for (const body of bad) assert.equal((await s.as('host1').post('/api/group-buys', body)).status, 400, JSON.stringify(body));
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM group_buys').get().n, before);
  const gb = await s.createGroupBuy();
  assert.equal((await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 0 })).status, 400);
  assert.equal((await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, {})).status, 400);
});
