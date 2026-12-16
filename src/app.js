import express from 'express';
import swaggerUi from 'swagger-ui-express';
import { fileURLToPath } from 'node:url';
import { createAuth, requireRole } from './auth.js';
import { createRepository } from './repository.js';
import { createGroupBuyService, shippingShare, dutyFreeQtyLeft } from './groupbuy-service.js';
import { AppError, badInput, notFound, forbidden } from './errors.js';
import * as v from './validate.js';
import { openapi } from './openapi.js';

export const COUNTRIES = { JP: '일본', US: '미국', CN: '중국', UK: '영국', EU: '유럽', OTHER: '기타' };
// 국가별 면세 한도 기본값(원). 환율은 고려하지 않은 안내용 값이며 주최자가 바꿀 수 있음
// 일반 150달러 ≈ 200,000원, 미국발 200달러 ≈ 270,000원
export const DEFAULT_DUTY_FREE = country => (country === 'US' ? 270000 : 200000);
const STATUSES = ['RECRUITING', 'CLOSED', 'COMPLETED', 'FAILED', 'CANCELLED'];
const GB_FIELDS = ['title', 'description', 'unitPrice', 'shippingFee', 'originCountry', 'dutyFreeLimit', 'taxMode', 'targetQty', 'maxQty', 'perUserLimit', 'deadline'];

// 공동구매 입력값 형식 검사 (형식은 여기서, 업무 규칙은 service에서)
function groupBuyFields(b, partial) {
  const out = {};
  const has = k => b[k] !== undefined;
  if (!partial || has('title')) out.title = v.str(b.title, '제목', 2, 60);
  if (!partial || has('description')) out.description = v.str(b.description ?? '', '설명', 0, 1000);
  if (!partial || has('unitPrice')) out.unitPrice = v.int(b.unitPrice, '가격', 0, 10_000_000);
  if (!partial || has('shippingFee')) out.shippingFee = v.int(b.shippingFee ?? 0, '해외 배송비', 0, 10_000_000);
  if (!partial || has('originCountry')) {
    out.originCountry = b.originCountry ?? 'JP';
    if (!(out.originCountry in COUNTRIES)) throw badInput(`구매 국가는 ${Object.keys(COUNTRIES).join(', ')} 중 하나입니다.`);
  }
  if (!partial || has('dutyFreeLimit')) out.dutyFreeLimit = v.int(b.dutyFreeLimit ?? DEFAULT_DUTY_FREE(out.originCountry), '면세 한도', 1, 100_000_000);
  if (!partial || has('taxMode')) {
    out.taxMode = b.taxMode ?? 'DUTY_FREE_ONLY';
    if (!['DUTY_FREE_ONLY', 'ALLOW_TAXED'].includes(out.taxMode)) throw badInput('taxMode는 DUTY_FREE_ONLY 또는 ALLOW_TAXED 입니다.');
  }
  if (!partial || has('targetQty')) out.targetQty = v.int(b.targetQty, '목표 수량', 1, 10_000);
  if (!partial || has('maxQty')) out.maxQty = v.int(b.maxQty, '최대 수량', 1, 10_000);
  if (!partial || has('perUserLimit')) out.perUserLimit = v.int(b.perUserLimit, '1인당 한도', 1, 10_000);
  if (!partial || has('deadline')) out.deadline = v.date(b.deadline, '마감 시각');
  return out;
}

export function createApp({ db, secret, clock }) {
  const app = express();
  const repo = createRepository(db);
  const auth = createAuth(db, secret);
  const service = createGroupBuyService(repo, { clock });
  // 목록·상세 응답에 계산값 추가: 마감 시각 경과 여부, 1인 배송비 미리보기
  const withExpired = gb => gb && ({
    ...gb,
    deadlinePassed: service.isPast(gb.deadline),
    shippingSharePreview: shippingShare(gb.shippingFee, gb.participantCount),        // 지금 인원 기준
    shippingShareIfJoin: shippingShare(gb.shippingFee, gb.participantCount + 1),     // 한 명 더 참여하면
    countryName: COUNTRIES[gb.originCountry],
    willBeTaxed: gb.joinedQty * gb.unitPrice > gb.dutyFreeLimit,                    // 관세 감수 모드에서 한도 초과 여부
    dutyFreeRemaining: gb.dutyFreeLimit - gb.joinedQty * gb.unitPrice,               // 면세 한도까지 남은 금액 (음수면 초과)
    dutyFreeQtyLeft: gb.taxMode === 'ALLOW_TAXED' ? gb.maxQty - gb.joinedQty
      : Math.min(gb.maxQty - gb.joinedQty, dutyFreeQtyLeft(gb.dutyFreeLimit, gb.unitPrice, gb.joinedQty)), // 실제로 더 받을 수 있는 수량
  });
  const canManage = (user, gb) => user.role === 'ADMIN' || gb.hostId === user.id;

  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  // ---- 문서 ----
  app.get('/openapi.json', (_req, res) => res.json(openapi));
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi, { customSiteTitle: '공동구매 API 문서' }));

  app.get('/api/countries', (_req, res) => res.json(Object.entries(COUNTRIES).map(([code, name]) => ({ code, name, defaultDutyFreeLimit: DEFAULT_DUTY_FREE(code) }))));
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

  // ---- 인증 ----
  app.post('/api/auth/signup', (req, res) => {
    const b = v.body(req, ['username', 'password', 'name'], { required: ['username', 'password', 'name'] });
    if (typeof b.username !== 'string' || !/^[a-z0-9_]{4,20}$/.test(b.username))
      throw badInput('아이디는 영문 소문자·숫자·_ 4~20자입니다.');
    const password = v.str(b.password, '비밀번호', 8, 100);
    res.status(201).json(auth.signup({ username: b.username, password, name: v.str(b.name, '이름', 1, 30) }));
  });
  app.post('/api/auth/login', (req, res) => {
    const b = v.body(req, ['username', 'password'], { required: ['username', 'password'] });
    if (typeof b.username !== 'string' || typeof b.password !== 'string') throw badInput();
    res.json(auth.login(b.username, b.password));
  });
  app.get('/api/me', auth.required, (req, res) => res.json(req.user));
  app.get('/api/me/participations', auth.required, (req, res) => res.json(repo.myParticipations(req.user.id)));
  app.get('/api/me/group-buys', auth.required, (req, res) => res.json(repo.hostedBy(req.user.id).map(withExpired)));

  // ---- 공동구매 ----
  app.get('/api/group-buys', (req, res) => {
    // 통합 검색: q(상품명·설명), country(국가), taxMode(관세 방식), status(상태). 빈 값은 조건 없음
    const one = name => {
      const v = req.query[name];
      if (v === undefined || v === '') return undefined;
      if (typeof v !== 'string') throw badInput(`${name}는 한 번만 보낼 수 있습니다.`);   // ?q=a&q=b 같은 배열 입력 차단
      return v;
    };
    const status = one('status'), country = one('country'), taxMode = one('taxMode');
    const q = one('q')?.trim();
    if (status && !STATUSES.includes(status)) throw badInput('status 값이 올바르지 않습니다.');
    if (country && !(country in COUNTRIES)) throw badInput('country 값이 올바르지 않습니다.');
    if (taxMode && !['DUTY_FREE_ONLY', 'ALLOW_TAXED'].includes(taxMode)) throw badInput('taxMode 값이 올바르지 않습니다.');
    if (q && q.length > 50) throw badInput('검색어는 50자 이하입니다.');
    res.json(repo.groupBuys({ status, q, country, taxMode }).map(withExpired));
  });
  app.get('/api/group-buys/:id', auth.optional, (req, res) => {
    const gb = repo.groupBuy(v.id(req.params.id));
    if (!gb) throw notFound('공동구매');
    const myParticipation = req.user ? repo.participationOf(gb.id, req.user.id) ?? null : null;
    res.json({ ...withExpired(gb), myParticipation, canManage: req.user ? canManage(req.user, gb) : false });
  });
  app.post('/api/group-buys', auth.required, (req, res) => {
    const b = v.body(req, GB_FIELDS, { required: ['title', 'unitPrice', 'targetQty', 'maxQty', 'perUserLimit', 'deadline'] });
    const gb = service.create(req.user, groupBuyFields(b, false));
    res.status(201).location(`/api/group-buys/${gb.id}`).json(withExpired(gb));
  });
  app.patch('/api/group-buys/:id', auth.required, (req, res) => {
    const id = v.id(req.params.id);
    const b = v.body(req, GB_FIELDS);
    const patch = groupBuyFields(b, true);
    if (!Object.keys(patch).length) throw badInput('변경할 항목이 없습니다.');
    res.json(withExpired(service.update(req.user, id, patch)));
  });
  app.delete('/api/group-buys/:id', auth.required, (req, res) => {
    service.remove(req.user, v.id(req.params.id));
    res.status(204).end();
  });
  app.post('/api/group-buys/:id/close', auth.required, (req, res) => res.json(withExpired(service.close(req.user, v.id(req.params.id)))));
  app.post('/api/group-buys/:id/complete', auth.required, (req, res) => res.json(withExpired(service.complete(req.user, v.id(req.params.id)))));
  app.post('/api/group-buys/:id/cancel', auth.required, (req, res) => {
    const id = v.id(req.params.id);
    const b = v.body(req, ['reason'], { required: ['reason'] });
    res.json(withExpired(service.cancel(req.user, id, v.str(b.reason, '취소 사유', 2, 200))));
  });
  // 참여자 목록·변경 이력: 주최자와 관리자만
  for (const [path, fn] of [['participations', repo.participationsOf], ['logs', repo.logs]]) {
    app.get(`/api/group-buys/:id/${path}`, auth.required, (req, res) => {
      const gb = repo.groupBuy(v.id(req.params.id));
      if (!gb) throw notFound('공동구매');
      if (!canManage(req.user, gb)) throw forbidden('주최자 또는 관리자만 볼 수 있습니다.');
      res.json(fn(gb.id));
    });
  }

  // ---- 참여 ----
  app.post('/api/group-buys/:id/participations', auth.required, (req, res) => {
    const id = v.id(req.params.id);
    const b = v.body(req, ['quantity', 'taxConsent'], { required: ['quantity'] });
    if (b.taxConsent !== undefined && typeof b.taxConsent !== 'boolean') throw badInput('taxConsent는 true/false 입니다.');
    const p = service.join(req.user, id, v.int(b.quantity, '수량', 1, 10_000), b.taxConsent === true);
    res.status(201).location(`/api/participations/${p.id}`).json(p);
  });
  app.patch('/api/participations/:id', auth.required, (req, res) => {
    const id = v.id(req.params.id);
    const b = v.body(req, ['quantity'], { required: ['quantity'] });
    res.json(service.changeQuantity(req.user, id, v.int(b.quantity, '수량', 1, 10_000)));
  });
  app.post('/api/participations/:id/cancel', auth.required, (req, res) => res.json(service.leave(req.user, v.id(req.params.id))));
  app.post('/api/participations/:id/confirm-payment', auth.required, (req, res) => res.json(service.confirmPayment(req.user, v.id(req.params.id))));

  // ---- 관리자 ----
  app.get('/api/admin/users', auth.required, requireRole('ADMIN'), (_req, res) =>
    res.json(db.prepare('SELECT id, username, name, role, created_at AS createdAt FROM users ORDER BY id').all()));

  app.use('/api', (_req, _res, next) => next(notFound('API')));
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

  // 에러 응답 통일. 500은 내부 메시지를 숨깁니다.
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') err = badInput();
    const status = err instanceof AppError ? err.status : 500;
    if (status === 401) res.set('WWW-Authenticate', 'Bearer');
    if (status === 500) console.error('[500]', err.message);
    res.status(status).json({
      code: status === 500 ? 'INTERNAL_ERROR' : err.code,
      message: status === 500 ? '서버에서 처리하지 못했습니다. 변경 사항은 저장되지 않았습니다.' : err.message,
    });
  });
  return app;
}
