import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.stop(); });

test('A01 회원가입: 비밀번호는 해시로 저장되고 역할은 항상 USER', async () => {
  const r = await s.call('POST', '/api/auth/signup', { body: { username: 'newbie1', password: 'secret-pass', name: '신입' } });
  assert.equal(r.status, 201);
  assert.equal(r.body.user.role, 'USER');
  const row = s.db.prepare("SELECT * FROM users WHERE username='newbie1'").get();
  assert.notEqual(row.password_hash, 'secret-pass');
  assert.equal(row.password_hash.length, 128);
});

test('A02 회원가입: role 필드를 몰래 보내면 거절 (관리자 자가 등록 방지)', async () => {
  const r = await s.call('POST', '/api/auth/signup', { body: { username: 'hacker1', password: 'secret-pass', name: 'x', role: 'ADMIN' } });
  assert.equal(r.status, 400);
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM users WHERE username='hacker1'").get().n, 0);
});

test('A03 회원가입: 중복 아이디는 409', async () => {
  const r = await s.call('POST', '/api/auth/signup', { body: { username: 'alice', password: 'secret-pass', name: '또민지' } });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'USERNAME_TAKEN');
});

test('A04 로그인: 틀린 비밀번호는 401', async () => {
  const r = await s.call('POST', '/api/auth/login', { body: { username: 'alice', password: 'wrong-password' } });
  assert.equal(r.status, 401);
  assert.equal(r.body.code, 'INVALID_CREDENTIALS');
});

test('A05 인증 필요 API: 토큰 없음/위조 토큰은 401', async () => {
  assert.equal((await s.call('GET', '/api/me')).status, 401);
  const r = await s.call('GET', '/api/me', { token: 'abc.def.ghi' });
  assert.equal(r.status, 401);
  assert.equal(r.body.code, 'INVALID_TOKEN');
});

test('A06 관리자 API: 일반 사용자는 403, 관리자는 200', async () => {
  assert.equal((await s.as('alice').get('/api/admin/users')).status, 403);
  assert.equal((await s.as('admin').get('/api/admin/users')).status, 200);
});
