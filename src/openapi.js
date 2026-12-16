// OpenAPI 3.0 명세. /docs (Swagger UI) 와 /openapi.json 으로 제공합니다.
const ref = name => ({ $ref: `#/components/schemas/${name}` });
const json = schema => ({ content: { 'application/json': { schema } } });
const err = (desc, codes) => ({ description: `${desc}${codes ? ` (code: ${codes})` : ''}`, ...json(ref('Error')) });
const idParam = (name = 'id') => ({ name, in: 'path', required: true, schema: { type: 'integer', minimum: 1 } });
const secured = [{ bearerAuth: [] }];
const common = {
  400: err('입력 형식 오류', 'BAD_INPUT'),
  401: err('로그인 필요/토큰 오류', 'TOKEN_REQUIRED, INVALID_TOKEN, TOKEN_EXPIRED'),
  403: err('권한 없음', 'FORBIDDEN'),
  404: err('대상 없음', 'NOT_FOUND'),
};

export const openapi = {
  openapi: '3.0.3',
  info: {
    title: '공동구매 서비스 API',
    version: '1.0.0',
    description: '모집 → 참여 → 마감 → 완료 흐름의 공동구매 서비스입니다.\n\n' +
      '1) POST /api/auth/login 으로 accessToken을 받습니다.\n2) 우측 상단 Authorize 버튼에 토큰을 붙여 넣습니다.\n3) 각 API의 Try it out 으로 호출합니다.',
  },
  tags: [{ name: '인증' }, { name: '공동구매' }, { name: '참여' }, { name: '관리자' }],
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      Error: { type: 'object', properties: { code: { type: 'string', example: 'OVER_CAPACITY' }, message: { type: 'string' } } },
      User: { type: 'object', properties: { id: { type: 'integer' }, username: { type: 'string' }, name: { type: 'string' }, role: { type: 'string', enum: ['USER', 'ADMIN'] } } },
      Token: { type: 'object', properties: { accessToken: { type: 'string' }, user: ref('User') } },
      GroupBuyInput: {
        type: 'object',
        required: ['title', 'unitPrice', 'targetQty', 'maxQty', 'perUserLimit', 'deadline'],
        properties: {
          title: { type: 'string', example: '일본 캐릭터 마스코트 인형 공동구매' },
          description: { type: 'string', example: '일본 공식 온라인숍 주문, EMS 배송' },
          unitPrice: { type: 'integer', example: 15000 },
          originCountry: { type: 'string', enum: ['JP', 'US', 'CN', 'UK', 'EU', 'OTHER'], example: 'JP', description: '구매 국가' },
          dutyFreeLimit: { type: 'integer', example: 200000, description: '면세 한도(원). 생략 시 국가별 기본값 (미국 270,000, 그 외 200,000)' },
          taxMode: { type: 'string', enum: ['DUTY_FREE_ONLY', 'ALLOW_TAXED'], example: 'DUTY_FREE_ONLY', description: 'DUTY_FREE_ONLY: 면세 한도 초과 참여 거절 / ALLOW_TAXED: 한도 초과 허용, 참여자 관세 동의 필수' },
          shippingFee: { type: 'integer', example: 30000, description: '해외 배송비 총액. 참여 인원수로 나눠 1인 배송비를 정함 (원 단위 올림)' },
          targetQty: { type: 'integer', example: 10, description: '이 수량 이상 모여야 모집 성공' },
          maxQty: { type: 'integer', example: 20, description: '전체 최대 수량 (초과 참여 불가)' },
          perUserLimit: { type: 'integer', example: 3, description: '1인당 최대 수량' },
          deadline: { type: 'string', format: 'date-time', example: '2026-12-31T23:59:00+09:00' },
        },
      },
      GroupBuy: {
        type: 'object',
        properties: {
          id: { type: 'integer' }, hostId: { type: 'integer' }, hostName: { type: 'string' }, title: { type: 'string' },
          description: { type: 'string' }, unitPrice: { type: 'integer' }, targetQty: { type: 'integer' }, maxQty: { type: 'integer' },
          perUserLimit: { type: 'integer' }, joinedQty: { type: 'integer' }, shippingFee: { type: 'integer' },
          participantCount: { type: 'integer', description: '참여 중인 인원' }, dutyFreeLimit: { type: 'integer' }, originCountry: { type: 'string' }, countryName: { type: 'string' },
          taxMode: { type: 'string', enum: ['DUTY_FREE_ONLY', 'ALLOW_TAXED'] }, willBeTaxed: { type: 'boolean', description: '모인 금액이 면세 한도를 넘었는지' },
          dutyFreeRemaining: { type: 'integer', description: '면세 한도까지 남은 금액' }, dutyFreeQtyLeft: { type: 'integer', description: '최대 수량·면세 한도를 모두 고려한 남은 수량' },
          shippingSharePreview: { type: 'integer', description: '현재 인원 기준 1인 배송비 (예상)' },
          shippingShareIfJoin: { type: 'integer', description: '한 명 더 참여할 때 1인 배송비' }, deadline: { type: 'string', format: 'date-time' },
          status: { type: 'string', enum: ['RECRUITING', 'CLOSED', 'COMPLETED', 'FAILED', 'CANCELLED'] },
          deadlinePassed: { type: 'boolean' }, createdAt: { type: 'string' }, updatedAt: { type: 'string' },
        },
      },
      Participation: {
        type: 'object',
        properties: {
          id: { type: 'integer' }, groupBuyId: { type: 'integer' }, userId: { type: 'integer' }, userName: { type: 'string' },
          quantity: { type: 'integer' }, status: { type: 'string', enum: ['JOINED', 'CANCELLED'] },
          shippingShare: { type: 'integer', nullable: true, description: '마감 시 확정된 1인 배송비' }, paidAt: { type: 'string', nullable: true, description: '주최자 입금 확인 시각' }, groupBuyTitle: { type: 'string' },
          groupBuyStatus: { type: 'string' }, createdAt: { type: 'string' }, updatedAt: { type: 'string' },
        },
      },
      Log: {
        type: 'object',
        properties: {
          id: { type: 'integer' }, action: { type: 'string' }, actorName: { type: 'string' }, fromStatus: { type: 'string', nullable: true },
          toStatus: { type: 'string', nullable: true }, quantity: { type: 'integer', nullable: true }, reason: { type: 'string', nullable: true }, createdAt: { type: 'string' },
        },
      },
    },
  },
  paths: {
    '/api/auth/signup': {
      post: {
        tags: ['인증'], summary: '회원가입 (항상 USER 역할)',
        requestBody: { required: true, ...json({ type: 'object', required: ['username', 'password', 'name'], properties: { username: { type: 'string', example: 'newuser1' }, password: { type: 'string', example: 'password1234' }, name: { type: 'string', example: '홍길동' } } }) },
        responses: { 201: { description: '가입 + 로그인 토큰', ...json(ref('Token')) }, 400: common[400], 409: err('아이디 중복', 'USERNAME_TAKEN') },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['인증'], summary: '로그인 → JWT 발급',
        requestBody: { required: true, ...json({ type: 'object', required: ['username', 'password'], properties: { username: { type: 'string', example: 'alice' }, password: { type: 'string' } } }) },
        responses: { 200: { description: '토큰', ...json(ref('Token')) }, 400: common[400], 401: err('아이디/비밀번호 불일치', 'INVALID_CREDENTIALS') },
      },
    },
    '/api/me': { get: { tags: ['인증'], summary: '내 정보', security: secured, responses: { 200: { description: 'OK', ...json(ref('User')) }, 401: common[401] } } },
    '/api/me/participations': { get: { tags: ['참여'], summary: '내 참여 목록', security: secured, responses: { 200: { description: 'OK', ...json({ type: 'array', items: ref('Participation') }) }, 401: common[401] } } },
    '/api/me/group-buys': { get: { tags: ['공동구매'], summary: '내가 주최한 공동구매', security: secured, responses: { 200: { description: 'OK', ...json({ type: 'array', items: ref('GroupBuy') }) }, 401: common[401] } } },
    '/api/group-buys': {
      get: {
        tags: ['공동구매'], summary: '공동구매 목록 + 통합 검색·필터 (로그인 불필요, 조건은 AND로 결합)',
        parameters: [
          { name: 'q', in: 'query', description: '상품명·설명 검색어 (부분 일치, 50자 이하)', schema: { type: 'string', example: '인형' } },
          { name: 'country', in: 'query', description: '구매 국가', schema: { type: 'string', enum: ['JP', 'US', 'CN', 'UK', 'EU', 'OTHER'] } },
          { name: 'taxMode', in: 'query', description: '관세 처리 방식', schema: { type: 'string', enum: ['DUTY_FREE_ONLY', 'ALLOW_TAXED'] } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['RECRUITING', 'CLOSED', 'COMPLETED', 'FAILED', 'CANCELLED'] } },
        ],
        responses: { 200: { description: 'OK', ...json({ type: 'array', items: ref('GroupBuy') }) }, 400: common[400] },
      },
      post: {
        tags: ['공동구매'], summary: '공동구매 등록 (로그인 사용자 = 주최자)', security: secured,
        requestBody: { required: true, ...json(ref('GroupBuyInput')) },
        responses: { 201: { description: '생성됨', ...json(ref('GroupBuy')) }, 400: common[400], 401: common[401] },
      },
    },
    '/api/group-buys/{id}': {
      get: { tags: ['공동구매'], summary: '상세 (로그인 시 myParticipation 포함)', parameters: [idParam()], responses: { 200: { description: 'OK', ...json(ref('GroupBuy')) }, 404: common[404] } },
      patch: {
        tags: ['공동구매'], summary: '수정 (주최자, 모집 중일 때만. 참여자가 있으면 가격·배송비·국가·면세 한도·관세 방식·1인 한도 변경 불가)', security: secured, parameters: [idParam()],
        requestBody: { required: true, ...json({ type: 'object', description: '바꿀 항목만 보냅니다.', properties: { title: { type: 'string' }, description: { type: 'string' }, unitPrice: { type: 'integer' }, shippingFee: { type: 'integer' }, originCountry: { type: 'string' }, dutyFreeLimit: { type: 'integer' }, taxMode: { type: 'string' }, targetQty: { type: 'integer' }, maxQty: { type: 'integer' }, perUserLimit: { type: 'integer' }, deadline: { type: 'string', format: 'date-time' } } }) },
        responses: { 200: { description: 'OK', ...json(ref('GroupBuy')) }, ...common, 409: err('상태/잠긴 항목', 'NOT_RECRUITING, LOCKED_FIELD, BELOW_JOINED') },
      },
      delete: {
        tags: ['공동구매'], summary: '삭제 (참여 기록이 전혀 없을 때만. 그 외에는 모집 취소 사용)', security: secured, parameters: [idParam()],
        responses: { 204: { description: '삭제됨' }, ...common, 409: err('참여 기록 있음', 'HAS_PARTICIPANTS') },
      },
    },
    '/api/group-buys/{id}/close': {
      post: {
        tags: ['공동구매'], summary: '마감 (주최자/관리자). 목표 달성 → CLOSED + 1인 배송비 확정, 마감 시각 이후 목표 미달 → FAILED', security: secured, parameters: [idParam()],
        responses: { 200: { description: 'OK', ...json(ref('GroupBuy')) }, ...common, 409: err('상태 오류', 'NOT_RECRUITING, TARGET_NOT_REACHED') },
      },
    },
    '/api/group-buys/{id}/complete': {
      post: { tags: ['공동구매'], summary: '완료 처리 CLOSED → COMPLETED (주최자/관리자, 전원 입금 확인 후)', security: secured, parameters: [idParam()], responses: { 200: { description: 'OK', ...json(ref('GroupBuy')) }, ...common, 409: err('상태 오류', 'INVALID_STATE, UNPAID_PARTICIPANTS') } },
    },
    '/api/group-buys/{id}/cancel': {
      post: {
        tags: ['공동구매'], summary: '모집 취소 (주최자/관리자). 모든 참여도 함께 취소 (한 트랜잭션)', security: secured, parameters: [idParam()],
        requestBody: { required: true, ...json({ type: 'object', required: ['reason'], properties: { reason: { type: 'string', example: '공급처 품절' } } }) },
        responses: { 200: { description: 'OK', ...json(ref('GroupBuy')) }, ...common, 409: err('종료된 상태', 'INVALID_STATE') },
      },
    },
    '/api/group-buys/{id}/participations': {
      get: { tags: ['참여'], summary: '참여자 목록 (주최자/관리자)', security: secured, parameters: [idParam()], responses: { 200: { description: 'OK', ...json({ type: 'array', items: ref('Participation') }) }, ...common } },
      post: {
        tags: ['참여'], summary: '참여하기', security: secured, parameters: [idParam()],
        requestBody: { required: true, ...json({ type: 'object', required: ['quantity'], properties: { quantity: { type: 'integer', example: 2 }, taxConsent: { type: 'boolean', description: '관세 감수(ALLOW_TAXED) 공동구매에서는 true 필수' } } }) },
        responses: {
          201: { description: '참여됨', ...json(ref('Participation')) }, ...common,
          409: err('업무 규칙 위반', 'NOT_RECRUITING, DEADLINE_PASSED, ALREADY_JOINED, OVER_CAPACITY, OVER_PER_USER_LIMIT, OVER_DUTY_FREE_LIMIT, TAX_CONSENT_REQUIRED, HOST_CANNOT_JOIN'),
        },
      },
    },
    '/api/group-buys/{id}/logs': { get: { tags: ['공동구매'], summary: '변경 이력 (주최자/관리자)', security: secured, parameters: [idParam()], responses: { 200: { description: 'OK', ...json({ type: 'array', items: ref('Log') }) }, ...common } } },
    '/api/participations/{id}': {
      patch: {
        tags: ['참여'], summary: '참여 수량 변경 (본인, 모집 중·마감 전)', security: secured, parameters: [idParam()],
        requestBody: { required: true, ...json({ type: 'object', required: ['quantity'], properties: { quantity: { type: 'integer', example: 3 } } }) },
        responses: { 200: { description: 'OK', ...json(ref('Participation')) }, ...common, 409: err('업무 규칙 위반', 'NOT_RECRUITING, DEADLINE_PASSED, OVER_CAPACITY, OVER_PER_USER_LIMIT, OVER_DUTY_FREE_LIMIT, PARTICIPATION_NOT_ACTIVE') },
      },
    },
    '/api/participations/{id}/cancel': {
      post: { tags: ['참여'], summary: '참여 취소 (본인, 모집 중·마감 전)', security: secured, parameters: [idParam()], responses: { 200: { description: 'OK', ...json(ref('Participation')) }, ...common, 409: err('업무 규칙 위반', 'NOT_RECRUITING, DEADLINE_PASSED, PARTICIPATION_NOT_ACTIVE') } },
    },
    '/api/participations/{id}/confirm-payment': {
      post: { tags: ['참여'], summary: '입금 확인 (주최자/관리자, 마감(CLOSED) 후, 1회만)', security: secured, parameters: [idParam()], responses: { 200: { description: 'OK', ...json(ref('Participation')) }, ...common, 409: err('업무 규칙 위반', 'NOT_CLOSED, ALREADY_PAID, PARTICIPATION_NOT_ACTIVE') } },
    },
    '/api/countries': { get: { tags: ['공동구매'], summary: '구매 가능 국가와 면세 한도 기본값', responses: { 200: { description: 'OK' } } } },
    '/api/admin/users': { get: { tags: ['관리자'], summary: '전체 회원 목록 (ADMIN)', security: secured, responses: { 200: { description: 'OK', ...json({ type: 'array', items: ref('User') }) }, 401: common[401], 403: common[403] } } },
  },
};
