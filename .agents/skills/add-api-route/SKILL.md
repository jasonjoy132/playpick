---
name: add-api-route
description: PlayPick 서버(server/app.js)에 새 API 라우트를 추가하거나 기존 라우트의 로그인·관리자 권한·시도 제한을 바꿀 때 쓰는 절차. 라우트 위치, CSRF·인증·인가·시도 제한·오류 형식, 화면 api.js 연결, 테스트까지. 화면만 바꾸는 작업, 데이터 파일(server/data) 갱신 스크립트, DB 스키마만 바꾸는 작업에는 쓰지 않음.
---

# API 라우트 추가·권한 변경 절차

PlayPick 서버는 프레임워크 없이 `node:http`로 동작합니다. 라우터·미들웨어 역할을 모두 `server/app.js`의 `handleApi`가 맡습니다.
아래 순서대로 하고, 마지막 검증까지 통과해야 끝난 것입니다.

## 1. 먼저 정할 것 (명세)

새 라우트마다 다음 다섯 줄을 먼저 적고 시작합니다.

| 항목 | 예 |
|---|---|
| 메서드·주소 | `POST /api/games/:id/match` |
| 누가 부르나 | 비회원 / 로그인 회원 / 관리자 |
| 입력 | 본문 JSON 필드, 최대 크기 |
| 성공 응답 | `200 { match, status }` |
| 실패 응답 | 401 로그인 필요 · 403 권한 없음 · 404 없음 · 429 너무 많음 · 400 잘못된 입력 |

## 2. 라우트 넣기 (`server/app.js` `handleApi`)

- 고정 주소: `if (p === '/api/…' && method === 'POST') { … }`
- 주소에 값이 있으면 정규식: `const m = p.match(/^\/api\/games\/([^/]+)\/match$/);` → `decodeURIComponent(m[1])`
- 비슷한 기능의 라우트 근처(주석 `// ── 계정 ──` 같은 묶음)에 둡니다.
- 응답은 항상 `sendJson(res, 상태, 본문)`, 오류는 `throw apiError(코드, '쉬운 한국어 문구', 상태)` — 오류 형식(`{ error: { code, message } }`)을 직접 만들지 않습니다.
- 본문은 `await readJson(req, 최대바이트)`로 읽고, 필드는 하나씩 검사(문자열 길이·숫자 범위·허용 값 목록)합니다. 검사 함수는 `server/community/validate.js`를 재사용합니다.

## 3. 보안 확인 (빠뜨리면 안 됨)

1. **CSRF**: GET이 아니면 `handleApi` 앞부분이 이미 Origin·`X-Requested-With: playpick`을 확인합니다. 이 검사보다 **위에** 라우트를 두지 않습니다.
2. **인증**: 회원 전용이면 맨 처음 `const u = requireUser();` (없으면 401).
3. **인가**: 관리자 전용이면 `if (!u.isAdmin) throw apiError('FORBIDDEN', '관리자만 …', 403);`
   - 누구의 데이터를 바꾸는지는 **세션의 `u.id`**로 정합니다. 본문·주소로 받은 사용자 ID를 믿지 않습니다.
4. **시도 제한**: 외부 API(IGDB·DeepL·Gemini)를 부르거나 메일을 보내거나 로그인 시도가 있으면 `limits`에 제한기를 추가합니다.
   - 한 서버 안에서만 세면 되는 것: `createRateLimiter({ limit, windowMs })`
   - 서버리스 인스턴스끼리 함께 세야 하는 것(로그인·메일·시간당 한도): `createDbRateLimiter(db, { name, limit, windowMs })`
   - 넘으면 `throw tooMany();` (429). 관리자는 보통 제외(`!user?.isAdmin && …`).
5. **비밀값**: 키는 `config`(서버 `.env`)에서만 읽고, 응답·로그에 넣지 않습니다. 새 키 이름은 `.env.example`에 적습니다.
6. **DB 쓰기**: `await db.prepare(sql).run(...)`. 여러 행을 함께 바꾸면 `db.batch([...])`(전부 반영 또는 전부 취소). 같은 요청이 두 번 와도 결과가 같게(이미 처리된 상태면 그대로 응답) 만듭니다.

## 4. 화면 연결

- `client/src/lib/api.js`에 함수 하나를 추가합니다(이 파일이 `X-Requested-With` 헤더를 붙임). 화면에서 `fetch`를 직접 쓰지 않습니다.
- 401이면 로그인 안내, 429면 '잠시 후 다시' 문구를 보여 줍니다.

## 5. 테스트

`test/<기능>.test.js`에 `node:test`로 추가합니다. 서버는 `createApp({ ...getConfig(), dataSource: 'demo', dbFile: ':memory:' }, deps)`로 띄우고, 외부 API는 `deps`(`fetchImpl`, `catalog` 등)로 가짜를 넣습니다(실제 호출 금지). 예: `test/aiMatch.test.js`.

최소한 다음을 확인합니다.

- [ ] 비회원 → 401 (회원 전용일 때)
- [ ] 일반 회원 → 403 (관리자 전용일 때)
- [ ] `X-Requested-With` 없는 POST → 403
- [ ] 잘못된 입력 → 400, 없는 대상 → 404
- [ ] 정상 요청 → 기대한 응답과 DB 변화
- [ ] 한도를 넘으면 429 (제한기를 추가했을 때)

## 6. 검증과 마무리

```bash
npm test
npm run build && npm run test:e2e
```

둘 다 통과하면 `CLAUDE.md`의 해당 기능 설명에 새 주소를 한 줄 적습니다. 커밋·push는 사람이 요청할 때만 합니다.
