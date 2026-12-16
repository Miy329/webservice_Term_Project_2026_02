import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openDb, defaultDbPath } from './db.js';
import { createApp } from './app.js';

// .env 파일이 있으면 읽습니다 (Node 22.13+/24 내장 기능)
if (existsSync('.env')) process.loadEnvFile('.env');

function loadSecret() {
  if (process.env.JWT_SECRET) {
    if (process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET은 32자 이상이어야 합니다.');
    return process.env.JWT_SECRET;
  }
  // 환경변수가 없으면 DB 옆에 임의 키를 만들어 저장 (저장소에는 올라가지 않음)
  const file = `${dirname(defaultDbPath)}/jwt-secret.txt`;
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file)) writeFileSync(file, randomBytes(48).toString('hex'), { mode: 0o600 });
  return readFileSync(file, 'utf8').trim();
}

const db = openDb(defaultDbPath);
const app = createApp({ db, secret: loadSecret() });
const port = Number(process.env.PORT || 3000);
app.listen(port, '0.0.0.0', () => {
  console.log(`공동구매 서비스 실행 중: http://localhost:${port}`);
  console.log(`API 문서(Swagger): http://localhost:${port}/docs`);
});
