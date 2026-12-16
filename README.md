# 야, 이렇게 사는게 더 싸: 해외 굿즈 공동구매 웹서비스

> 웹서비스설계 Term Project (2026-2학기)

**한 문장 소개:** 해외 굿즈(캐릭터 인형 등)를 혼자 사면 해외 배송비를 다 내야 하는 문제를 풀기 위해, 회원이 공동구매를 열고 다른 회원이 면세 한도 안에서 자기가 살 수량을 정해 참여하면 배송비를 참여 인원으로 n분의 1 나눠 마감 때 확정하고, 주최자가 입금 확인 후 완료하는 서비스입니다.

- 핵심 흐름: **모집 → 참여(배송비 예상) → 마감(배송비 확정) → 입금 확인 → 완료**
- 찾기: 상품명·설명 통합 검색 + 국가·관세 방식·상태 필터
- 지키는 규칙: 전체 최대 수량, 1인당 한도, 마감 시각, 마감 후 취소 불가, 1인 배송비 = 올림(총액 ÷ 인원), 모인 금액 ≤ 면세 한도(관세 감수 공구는 참여자 동의 시 초과 허용), 구매 국가별 면세 한도 기본값, 전원 입금 후 완료, 주최자 본인 참여 불가, 종료 상태 변경 금지
- 설계 문서(상태전이도, ERD, 규칙표, 테스트 시나리오): [docs/design.md](docs/design.md)

## 사용 기술

| 구분 | 기술 | 이유 |
|---|---|---|
| 서버 | Node.js 24, Express 5 | 수업 실습·과제 2와 같은 환경 |
| DB | SQLite (`node:sqlite` 내장 모듈) | 설치 없이 파일 하나로 동작, 트랜잭션·제약조건 지원 |
| 인증 | JWT (`jsonwebtoken`, HS256), scrypt 비밀번호 해시 | 6~7주차 JWT 로그인·접근제어 |
| 문서 | OpenAPI 3 + Swagger UI (`/docs`) | 7·14주차 Swagger |
| 화면 | HTML + 바닐라 JS (`public/`) | 빌드 과정 없이 서버가 바로 제공 |
| 테스트 | `node:test` + fetch (임시 DB·임의 포트) | 14주차 테스트 |
| 배포 | Docker / docker compose → JCloud | 13주차 Docker |

## 폴더 구조

```
src/
  server.js            서버 시작 (.env 읽기, JWT 키 준비)
  app.js               라우터: 입력 형식 검사 → 서비스 호출 → 응답
  auth.js              회원가입·로그인·JWT 검증 미들웨어
  groupbuy-service.js  ★ 업무 규칙 + 트랜잭션 (상태 전이, 수량 제한, 권한)
  repository.js        SQL만 모아 둔 저장소
  db.js                스키마(제약조건) + 시드 데이터
  openapi.js           Swagger 명세
public/                화면 (index.html, app.js, style.css)
tests/                 자동화 테스트 (A: 인증, G: 업무 규칙, S: 배송비·입금, D: 면세 한도, X: 국가·관세 감수, Q: 검색·필터, C: 일관성)
scripts/reset-db.js    DB 초기화
docs/design.md         설계 문서 (보고서 재료)
docs/report_draft.pdf  텀프로젝트 보고서 (초안)
```

## 로컬 실행

Node.js **24.x** (22.13 이상이면 동작) 와 npm이 필요합니다.

```sh
npm install
cp .env.example .env      # Windows PowerShell: Copy-Item .env.example .env
# .env 에서 SEED_PASSWORD(필수, 8자 이상)를 채웁니다. JWT_SECRET은 비우면 자동 생성
npm start
```

- 화면: http://localhost:3000
- API 문서(Swagger): http://localhost:3000/docs  → `POST /api/auth/login` 으로 토큰을 받고 **Authorize** 버튼에 붙여 넣으면 다른 API를 직접 호출할 수 있습니다.
- 첫 실행 시 `data/app.sqlite` 가 생성되고 시드 데이터가 들어갑니다.

## 환경변수

| 이름 | 필수 | 설명 |
|---|---|---|
| `PORT` | 아니오 | 서버 포트 (기본 3000) |
| `JWT_SECRET` | 배포 시 예 | JWT 서명 키, 32자 이상. 비우면 `data/jwt-secret.txt` 를 자동 생성 |
| `DB_PATH` | 아니오 | SQLite 파일 경로 (기본 `./data/app.sqlite`) |
| `SEED_PASSWORD` | 예 | 시드 계정 공통 비밀번호 (8자 이상). 없으면 서버가 시작되지 않음 |

비밀번호·비밀키는 저장소에 넣지 않습니다. `.env` 는 `.gitignore` 에 포함되어 있습니다.

## DB 초기화와 예시 데이터

```sh
npm run db:reset          # 확인 문구 RESET 입력. 서버를 먼저 끄세요.
```

시드 계정 (비밀번호는 `SEED_PASSWORD`, 채점용 실제 값은 LMS에만 기재)

| 아이디 | 이름 | 역할 | 용도 |
|---|---|---|---|
| admin | 관리자 | ADMIN | 모든 공동구매 마감·취소, 회원 목록 |
| host1 | 김주최 | USER | 시드 공동구매 3건의 주최자 |
| alice / bob / charlie | 민지 / 준호 / 서연 | USER | 참여자 |

시드 공동구매: 일본 캐릭터 마스코트 인형(배송비 30,000원, 목표 5/최대 15/1인 3), 일본 한정 아크릴 키링(24,000원, 5/20/2), 미국 직구 머그컵(40,000원, 면세 한도 270,000원, 4/8/2), 영국 캐릭터 대형 인형(관세 감수 공구, 45,000원, 4/12/2). 마감은 DB 생성 시점 기준 1~7일 뒤.

**이전 버전 DB가 있다면** 테이블 구조가 바뀌었으니 `npm run db:reset` 을 한 번 실행하세요.

## 테스트

```sh
npm test
```

테스트는 매번 임시 DB와 임의 포트로 서버를 띄우므로 실제 `data/` 를 건드리지 않습니다. 45개 시나리오의 준비·동작·기대 결과는 [docs/design.md](docs/design.md#5-테스트-시나리오) 에 있습니다.

## Docker로 실행

```sh
cp .env.example .env      # JWT_SECRET, SEED_PASSWORD 채우기
docker compose up -d --build
docker compose logs -f
```

DB는 `groupbuy-data` 볼륨에 저장되어 컨테이너를 다시 만들어도 유지됩니다. 초기화: `docker compose down -v` 후 다시 `up`.

## JCloud 배포 순서

1. JCloud 인스턴스에 접속해 Docker가 있는지 확인 (`docker --version`). 없으면 Node.js 24를 설치해 `npm ci && npm start` 로도 실행 가능합니다.
2. `git clone <저장소 주소> && cd <폴더>`
3. `.env` 작성: `PORT`(JCloud에서 외부에 열린 포트), `JWT_SECRET`(`openssl rand -hex 32`), `SEED_PASSWORD`
4. `docker compose up -d --build`
5. **다른 컴퓨터**의 브라우저에서 `http://<JCloud 주소>:<포트>` 접속 → 로그인 → 참여 → 마감까지 확인
6. 화면은 API를 상대 경로(`/api/...`)로 호출하므로 배포 주소가 바뀌어도 수정할 필요가 없습니다.

## 보고서

- [텀프로젝트 보고서 초안 PDF](docs/report_draft.pdf): 서비스 소개, 설계, 핵심 규칙, 테스트, 배포 내용 (최종본 제출 전 수정 예정)

## 배포 정보

- 접속 주소: http://s.jedutools.io:41055
- API 문서(Swagger): http://s.jedutools.io:41055/docs
- 배포 환경: JCloud students 프로젝트 인스턴스(Ubuntu 24.04), Docker compose로 실행 (서버 내부 3000번 포트 → 외부 41055번)
- 역할별 계정 아이디: admin(관리자), host1(주최자), alice, bob, charlie(참여자). 비밀번호는 LMS 제출란에만 적습니다.
- 기능 확인 순서: alice·bob·charlie 로그인 → 머그컵 참여(1인 배송비가 줄어드는 것 확인) → host1 로그인 → 마감(배송비 확정) → 입금 확인 → 완료
