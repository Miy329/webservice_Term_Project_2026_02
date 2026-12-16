import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from './password.js';

export const defaultDbPath = process.env.DB_PATH
  ? resolve(process.env.DB_PATH)
  : fileURLToPath(new URL('../data/app.sqlite', import.meta.url));

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

// 테이블 4개: users, group_buys, participations, activity_logs
// CHECK / UNIQUE 제약은 서비스 검사를 통과한 뒤의 "마지막 방어선"입니다.
export const SCHEMA = `
PRAGMA foreign_keys=ON;
PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'USER' CHECK(role IN ('USER','ADMIN')),
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (${NOW})
);
CREATE TABLE IF NOT EXISTS group_buys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  host_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  unit_price INTEGER NOT NULL CHECK(unit_price >= 0),
  shipping_fee INTEGER NOT NULL DEFAULT 0 CHECK(shipping_fee >= 0),
  origin_country TEXT NOT NULL DEFAULT 'JP' CHECK(origin_country IN ('JP','US','CN','UK','EU','OTHER')),
  duty_free_limit INTEGER NOT NULL DEFAULT 200000 CHECK(duty_free_limit > 0),
  tax_mode TEXT NOT NULL DEFAULT 'DUTY_FREE_ONLY' CHECK(tax_mode IN ('DUTY_FREE_ONLY','ALLOW_TAXED')),
  target_qty INTEGER NOT NULL CHECK(target_qty > 0),
  max_qty INTEGER NOT NULL CHECK(max_qty >= target_qty),
  per_user_limit INTEGER NOT NULL CHECK(per_user_limit > 0),
  joined_qty INTEGER NOT NULL DEFAULT 0 CHECK(joined_qty >= 0 AND joined_qty <= max_qty),
  deadline TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'RECRUITING'
    CHECK(status IN ('RECRUITING','CLOSED','COMPLETED','FAILED','CANCELLED')),
  created_at TEXT NOT NULL DEFAULT (${NOW}),
  updated_at TEXT NOT NULL DEFAULT (${NOW})
);
CREATE TABLE IF NOT EXISTS participations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_buy_id INTEGER NOT NULL REFERENCES group_buys(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  status TEXT NOT NULL DEFAULT 'JOINED' CHECK(status IN ('JOINED','CANCELLED')),
  shipping_share INTEGER CHECK(shipping_share >= 0),
  tax_consent INTEGER NOT NULL DEFAULT 0 CHECK(tax_consent IN (0,1)),
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT (${NOW}),
  updated_at TEXT NOT NULL DEFAULT (${NOW}),
  UNIQUE(group_buy_id, user_id)
);
CREATE TABLE IF NOT EXISTS activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_buy_id INTEGER NOT NULL REFERENCES group_buys(id) ON DELETE CASCADE,
  participation_id INTEGER REFERENCES participations(id) ON DELETE CASCADE,
  actor_id INTEGER NOT NULL REFERENCES users(id),
  action TEXT NOT NULL CHECK(action IN
    ('CREATE','UPDATE','JOIN','CHANGE_QTY','LEAVE','CLOSE','FAIL','CONFIRM_PAYMENT','COMPLETE','CANCEL')),
  from_status TEXT,
  to_status TEXT,
  quantity INTEGER,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (${NOW})
);
CREATE INDEX IF NOT EXISTS idx_gb_status ON group_buys(status);
CREATE INDEX IF NOT EXISTS idx_part_user ON participations(user_id);
CREATE INDEX IF NOT EXISTS idx_log_gb ON activity_logs(group_buy_id);
`;

export const SEED_USERS = [
  ['admin', '관리자', 'ADMIN'],
  ['host1', '김주최', 'USER'],
  ['alice', '민지', 'USER'],
  ['bob', '준호', 'USER'],
  ['charlie', '서연', 'USER'],
];

function seedPassword() {
  // 비밀번호는 코드·저장소에 두지 않고 환경변수(.env)로만 받습니다.
  if (!process.env.SEED_PASSWORD || process.env.SEED_PASSWORD.length < 8)
    throw new Error('SEED_PASSWORD 환경변수(8자 이상)를 .env에 설정하세요. 예시는 .env.example 참고');
  return process.env.SEED_PASSWORD;
}

// 빈 DB라면 시드 계정과 예시 공동구매를 넣습니다.
export function seed(db, password = seedPassword()) {
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) return;
  db.exec('BEGIN');
  try {
    const insertUser = db.prepare('INSERT INTO users(username,name,role,salt,password_hash) VALUES (?,?,?,?,?)');
    for (const [username, name, role] of SEED_USERS) {
      const { salt, hash } = hashPassword(password);
      insertUser.run(username, name, role, salt, hash);
    }
    const host = db.prepare("SELECT id FROM users WHERE username='host1'").get().id;
    const inDays = d => new Date(Date.now() + d * 86400000).toISOString();
    const insertGb = db.prepare(`INSERT INTO group_buys
      (host_id,title,description,unit_price,shipping_fee,origin_country,duty_free_limit,tax_mode,target_qty,max_qty,per_user_limit,deadline) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
    // 면세 한도(원)는 주최자가 입력하는 값 (예: 150달러 ≈ 200,000원, 미국발 200달러 ≈ 270,000원)
    insertGb.run(host, '일본 캐릭터 마스코트 인형 공동구매', '일본 공식 온라인숍 주문, EMS 배송. 배송비는 참여 인원수로 나눕니다.', 15000, 30000, 'JP', 200000, 'DUTY_FREE_ONLY', 5, 15, 3, inDays(3));
    insertGb.run(host, '일본 한정 아크릴 키링 세트', '현지 매장 한정 상품. 5세트 이상 모이면 주문합니다.', 9000, 24000, 'JP', 200000, 'DUTY_FREE_ONLY', 5, 20, 2, inDays(7));
    insertGb.run(host, '미국 직구 캐릭터 머그컵', '미국 공식몰 주문, 배대지 경유. 깨짐 주의 포장.', 22000, 40000, 'US', 270000, 'DUTY_FREE_ONLY', 4, 8, 2, inDays(1));
    insertGb.run(host, '영국 캐릭터 대형 인형 (관세 감수 공구)', '한도를 넘어도 진행합니다. 관세·부가세는 도착 후 실제 부과액을 인원수로 나눠 따로 정산합니다.', 65000, 45000, 'UK', 200000, 'ALLOW_TAXED', 4, 12, 2, inDays(5));
    const gbIds = db.prepare('SELECT id FROM group_buys').all().map(r => r.id);
    for (const id of gbIds) {
      db.prepare("INSERT INTO activity_logs(group_buy_id,actor_id,action,to_status) VALUES (?,?,'CREATE','RECRUITING')").run(id, host);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function openDb(path = defaultDbPath, { withSeed = true, password } = {}) {
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  if (withSeed) seed(db, password);
  return db;
}
