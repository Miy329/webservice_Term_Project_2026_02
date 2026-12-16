import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let s;
beforeEach(async () => { s = await startServer(); });
afterEach(async () => { await s.stop(); });

// 테스트 전용 트리거로 "이력 저장 단계에서 DB 오류"를 일부러 일으킵니다.
// 서비스 코드에는 특별 처리를 넣지 않았습니다. 트랜잭션이 제대로 묶였는지만 확인합니다.
function injectFailure(action) {
  s.db.exec(`CREATE TRIGGER inject_fail BEFORE INSERT ON activity_logs WHEN NEW.action='${action}'
    BEGIN SELECT RAISE(ABORT, 'TEST_INJECTED_FAILURE'); END;`);
}
function snapshot(id) {
  return { gb: s.row(id), parts: s.parts(id), logs: s.logCount(id) };
}

test('C01 모집 취소 도중 실패: 공동구매 상태·참여 상태·수량 모두 그대로 (부분 저장 없음)', async () => {
  const gb = await s.createGroupBuy({ targetQty: 3 });
  await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 });
  await s.as('bob').post(`/api/group-buys/${gb.id}/participations`, { quantity: 2 });
  const before = snapshot(gb.id);
  injectFailure('CANCEL');
  const r = await s.as('host1').post(`/api/group-buys/${gb.id}/cancel`, { reason: '공급처 품절' });
  assert.equal(r.status, 500);
  assert.deepEqual(snapshot(gb.id), before);
});

test('C02 참여 도중 실패: 참여 레코드도 수량 증가도 남지 않음', async () => {
  const gb = await s.createGroupBuy();
  const before = snapshot(gb.id);
  injectFailure('JOIN');
  const r = await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 2 });
  assert.equal(r.status, 500);
  assert.deepEqual(snapshot(gb.id), before);
  // 실패 후에도 정상 참여 가능 (잠금이 남지 않음)
  s.db.exec('DROP TRIGGER inject_fail');
  assert.equal((await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 2 })).status, 201);
});

test('C03 목표 미달 마감(FAILED) 도중 실패: 참여 취소가 일부만 반영되지 않음', async () => {
  const gb = await s.createGroupBuy({ targetQty: 5 });
  await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 });
  await s.as('bob').post(`/api/group-buys/${gb.id}/participations`, { quantity: 1 });
  s.time.offsetMs = 2 * 86400000;
  const before = snapshot(gb.id);
  injectFailure('FAIL');
  assert.equal((await s.as('host1').post(`/api/group-buys/${gb.id}/close`)).status, 500);
  assert.deepEqual(snapshot(gb.id), before);
});

test('C04 불변식: 여러 참여·변경·취소 후에도 joined_qty == JOINED 수량 합', async () => {
  const gb = await s.createGroupBuy({ targetQty: 2, maxQty: 6, perUserLimit: 3 });
  const a = (await s.as('alice').post(`/api/group-buys/${gb.id}/participations`, { quantity: 2 })).body;
  await s.as('bob').post(`/api/group-buys/${gb.id}/participations`, { quantity: 3 });
  await s.as('alice').patch(`/api/participations/${a.id}`, { quantity: 1 });
  await s.as('charlie').post(`/api/group-buys/${gb.id}/participations`, { quantity: 3 }); // 초과 → 409
  await s.as('alice').post(`/api/participations/${a.id}/cancel`);
  await s.as('charlie').post(`/api/group-buys/${gb.id}/participations`, { quantity: 3 }); // 이제 가능
  assert.equal(s.row(gb.id).joined_qty, s.sumJoined(gb.id));
  assert.equal(s.row(gb.id).joined_qty, 6);
});
