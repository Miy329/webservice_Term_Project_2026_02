import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';

export const PASSWORD = 'test-password-1';

// 테스트마다 임시 DB + 임의 포트 서버. clock을 조절해 "마감 시각 이후"를 흉내 냅니다.
export async function startServer() {
  const dir = mkdtempSync(join(tmpdir(), 'groupbuy-test-'));
  const db = openDb(join(dir, 'test.sqlite'), { password: PASSWORD });
  const time = { offsetMs: 0 };
  const clock = () => new Date(Date.now() + time.offsetMs);
  const app = createApp({ db, secret: 'x'.repeat(40), clock });
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;

  async function call(method, path, { token, body } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
  const tokens = {};
  async function login(username) {
    if (!tokens[username]) {
      const r = await call('POST', '/api/auth/login', { body: { username, password: PASSWORD } });
      if (r.status !== 200) throw new Error(`login failed: ${username}`);
      tokens[username] = r.body.accessToken;
    }
    return tokens[username];
  }
  // 사용자 이름으로 호출: as('alice').post('/api/...', body)
  const as = username => ({
    get: async path => call('GET', path, { token: await login(username) }),
    post: async (path, body) => call('POST', path, { token: await login(username), body }),
    patch: async (path, body) => call('PATCH', path, { token: await login(username), body }),
    del: async path => call('DELETE', path, { token: await login(username) }),
  });
  async function createGroupBuy(overrides = {}, host = 'host1') {
    const r = await as(host).post('/api/group-buys', {
      title: '테스트 공동구매', description: '설명', unitPrice: 10000,
      targetQty: 3, maxQty: 5, perUserLimit: 3,
      deadline: new Date(Date.now() + 86400000).toISOString(), ...overrides,
    });
    if (r.status !== 201) throw new Error(`create failed: ${JSON.stringify(r.body)}`);
    return r.body;
  }
  const row = id => db.prepare('SELECT * FROM group_buys WHERE id=?').get(id);
  const parts = id => db.prepare('SELECT * FROM participations WHERE group_buy_id=? ORDER BY id').all(id);
  const logCount = id => db.prepare('SELECT COUNT(*) AS n FROM activity_logs WHERE group_buy_id=?').get(id).n;
  // 불변식: joined_qty == JOINED 참여 수량 합
  const sumJoined = id => db.prepare("SELECT COALESCE(SUM(quantity),0) AS s FROM participations WHERE group_buy_id=? AND status='JOINED'").get(id).s;

  return {
    call, as, login, createGroupBuy, db, time, row, parts, logCount, sumJoined,
    async stop() { await new Promise(r => server.close(r)); db.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}
