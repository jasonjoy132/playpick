# AGENTS.md — PlayPick(플레이픽) 저장소 지침

AI 코딩 에이전트(Claude Code·Codex·Gemini CLI 등)가 이 저장소에서 작업할 때 **항상** 지킬 공통 규칙입니다.
자세한 데이터 출처·기능 설명은 `CLAUDE.md`, 화면 디자인 규칙은 `DESIGN.md`, 제품 목적은 `PRODUCT.md`를 봅니다.
특정 작업의 절차는 `.agents/skills/<이름>/SKILL.md`(필요할 때만 읽음)에 있습니다.

## 서비스 한 줄

인원·플랫폼·장르로 **친구들과 같이 할 게임**을 찾아 주는 게임 큐레이션 사이트. 흐름: 조건 고르기 → 추천 목록 → 상세 → 구매처.
배포: https://playpick-sooty.vercel.app (main에 push → Vercel 자동 배포)

## 명령

| 명령 | 용도 |
|---|---|
| `npm ci` | 설치 (Node 22 이상) |
| `npm run dev` | 개발 서버 (http://localhost:4000, 화면 자동 다시 빌드) |
| `npm run build` | 화면 빌드 → `client/dist` |
| `npm test` | 단위 테스트 (`node:test`, `test/`) |
| `npm run test:e2e` | E2E 테스트 (Playwright Chromium, `e2e/`, 먼저 `npm run build`) |

**완료 기준**: 기능을 바꾸면 테스트를 함께 고치고 `npm test`와 `npm run test:e2e`가 모두 통과해야 끝난 것입니다.
GitHub Actions(`.github/workflows/ci.yml`)가 push·PR마다 같은 검사를 돌립니다.

## 구조

```
api/index.js            Vercel 서버리스 함수 → createApp
server/
  index.js              로컬 서버 시작
  app.js                모든 API 라우트(라우터·미들웨어 역할: CSRF·로그인·시도 제한·오류 형식)
  config.js             환경변수 읽기 (테스트 중엔 .env 안 읽음)
  db.js                 libSQL(SQLite 호환) 스키마·열 자동 추가
  community/            회원 데이터(계정·세션·리뷰·찜·제보·알림·뱃지) — DB 접근 + 규칙
  services/             도메인 로직(추천·순위·AI 추정·가격·지표)
  providers/            외부 API(IGDB·게관위·DeepL 등)
  data/*.json           미리 만든 데이터(git으로 배포, 서버는 읽기만)
client/
  index.html            HTML 틀(메타·OG·JSON-LD·다크 모드 스크립트)
  public/               정적 파일(아이콘·robots.txt·sitemap.xml) → dist로 평평하게 복사
  src/                  React 19 화면(자체 라우터 lib/router.jsx, 페이지 pages/, 컴포넌트 components/)
scripts/                데이터 미리 만들기·점검 스크립트(npm run …)
test/ · e2e/            단위·E2E 테스트
```

## 꼭 지킬 규칙

1. **비밀값은 서버 `.env`에만.** `.env`는 읽거나 고치지 않음. 새 키는 이름만 `.env.example`에 적음. 브라우저로 키를 보내거나 로그에 남기지 않음.
2. **확인되지 않은 데이터는 만들지 않음.** 없으면 '정보 없음'. 게임 이미지·구매처 주소를 지어내지 않음.
3. **출처 표시.** AI 값은 `source: 'ai'` → 화면 'AI 추정'. 회원 제보는 '사용자 제보 · 관리자 확인'.
4. **건드리지 않는 폴더:** `node_modules`, `.data`(회원 DB·사진), `.cache`. 캐시 삭제가 필요하면 먼저 사람에게 물음.
5. **DB 호출은 모두 비동기:** `await db.prepare(sql).get/all/run(...)`. 원격 DB는 외래 키 삭제(ON DELETE)를 믿지 않으므로 지울 때 자식 행을 직접 지움(`db.batch`로 한 번에 = 트랜잭션).
6. **상태를 바꾸는 API**(GET 말고)는 `app.js`가 Origin과 `X-Requested-With: playpick` 헤더를 확인함(CSRF 방지). 화면은 `client/src/lib/api.js`로만 요청.
7. **로그인·권한은 서버가 판단.** 사용자 ID·관리자 여부는 세션에서 읽음(`requireUser()`, `user.isAdmin`) — 요청 본문의 ID를 믿지 않음.
8. **색은 `styles.css` 토큰만**(`--bg`, `--surface-2` 등). 직접 hex를 쓰면 다크 모드가 깨짐.
9. **데이터 파일 스크립트**: `prefill:players`·`prefill:ended`·`import:status`는 같은 파일을 쓰므로 동시에 두 개 돌리지 않음.
10. **git**: 사람이 말할 때만 커밋·push. push 전에 `git status`로 `.env`·`.data/`·`.cache/`가 안 올라가는지 확인.

## 대화·문서

- 사용자와는 **한국어**로, 짧게.
- 화면 문구는 쉬운 한국어(전문 용어·영어 약어 피하기).
- 새 기능·규칙을 만들면 `CLAUDE.md`의 해당 절에 한두 줄로 남김.
