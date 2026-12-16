// DB를 지우고 시드 데이터로 다시 만듭니다. 서버를 먼저 종료하세요.
import { existsSync, rmSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
if (existsSync('.env')) process.loadEnvFile('.env');
const { openDb, defaultDbPath } = await import('../src/db.js');

const force = process.argv.includes('--yes');
if (!force) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${defaultDbPath} 의 모든 데이터를 지웁니다. 계속하려면 RESET 입력: `);
  rl.close();
  if (answer.trim() !== 'RESET') { console.log('취소했습니다.'); process.exit(0); }
}
for (const suffix of ['', '-wal', '-shm']) rmSync(defaultDbPath + suffix, { force: true });
openDb(defaultDbPath).close();
console.log('DB를 초기화하고 시드 데이터를 넣었습니다.');
