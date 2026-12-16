import jwt from 'jsonwebtoken';
import { hashPassword, verifyPassword } from './password.js';
import { AppError, unauthorized, forbidden, conflict } from './errors.js';

const ISSUER = 'groupbuy-service';
const AUDIENCE = 'groupbuy-web';
export const publicUser = u => ({ id: u.id, username: u.username, name: u.name, role: u.role });

export function createAuth(db, secret, { expiresIn = '2h' } = {}) {
  const findById = db.prepare('SELECT * FROM users WHERE id=?');
  const findByName = db.prepare('SELECT * FROM users WHERE username=?');

  const issue = user => ({
    accessToken: jwt.sign({}, secret, { algorithm: 'HS256', subject: String(user.id), issuer: ISSUER, audience: AUDIENCE, expiresIn }),
    user: publicUser(user),
  });

  // 토큰 → 사용자. 역할(role)은 토큰이 아니라 매번 DB에서 읽습니다. (권한이 바뀌면 바로 반영)
  function verify(header) {
    if (!header.startsWith('Bearer ')) throw unauthorized();
    try {
      const payload = jwt.verify(header.slice(7), secret, { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE });
      if (!/^\d+$/.test(payload.sub)) throw new Error('bad sub');
      const user = findById.get(Number(payload.sub));
      if (!user) throw new Error('no user');
      return publicUser(user);
    } catch (e) {
      throw unauthorized(e.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
        '로그인이 만료되었거나 토큰이 유효하지 않습니다.');
    }
  }

  return {
    signup({ username, password, name }) {
      if (findByName.get(username)) throw conflict('USERNAME_TAKEN', '이미 사용 중인 아이디입니다.');
      const { salt, hash } = hashPassword(password);
      try {
        const r = db.prepare('INSERT INTO users(username,name,role,salt,password_hash) VALUES (?,?,\'USER\',?,?)')
          .run(username, name, salt, hash);
        return issue(findById.get(Number(r.lastInsertRowid)));
      } catch (e) {
        // 동시에 같은 아이디로 가입한 경우: UNIQUE 제약이 막고 409로 안내
        if (/UNIQUE constraint failed: users\.username/.test(e.message)) throw conflict('USERNAME_TAKEN', '이미 사용 중인 아이디입니다.');
        throw e;
      }
    },
    login(username, password) {
      const user = findByName.get(username);
      if (!user || !verifyPassword(password, user.salt, user.password_hash))
        throw new AppError(401, 'INVALID_CREDENTIALS', '아이디 또는 비밀번호가 올바르지 않습니다.');
      return issue(user);
    },
    // 로그인 필수
    required(req, _res, next) {
      try { req.user = verify(req.get('Authorization') || ''); next(); } catch (e) { next(e); }
    },
    // 로그인 선택 (상세 조회에서 "내 참여 정보"를 같이 보여줄 때)
    optional(req, _res, next) {
      const h = req.get('Authorization');
      if (!h) return next();
      try { req.user = verify(h); next(); } catch (e) { next(e); }
    },
  };
}

export const requireRole = role => (req, _res, next) =>
  next(req.user?.role === role ? undefined : forbidden('관리자만 사용할 수 있습니다.'));
