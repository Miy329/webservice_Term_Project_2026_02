import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
// 비밀번호는 평문으로 저장하지 않고 salt + scrypt 해시로 저장합니다.
export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: scryptSync(password, salt, 64).toString('hex') };
}
export function verifyPassword(password, salt, hash) {
  const expected = Buffer.from(hash, 'hex');
  const actual = scryptSync(password, salt, 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
