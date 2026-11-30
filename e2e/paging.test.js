// E2E: '나만의 게임 찾기' 전체 검색 결과의 서버 페이지 '더 보기'
// 가짜 카탈로그(테스트 전용 데이터)를 주입해 IGDB 없이 화면 동작만 확인
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createApp } from '../server/app.js';
import { getConfig } from '../server/config.js';
import { evaluateGame } from '../server/services/recommend.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

// '더 보기'는 dispatchEvent('click')으로 누름: 보통 click()은 버튼까지 스크롤해서 스크롤 자동 불러오기(AutoMore)가 같이 일어나
// 페이지를 미리 다 받아 버리거나 버튼이 밀려나 가끔 실패했음
const TOTAL = 60;
const fake = (i) => ({
  id: `igdb-${9000 + i}`, title: `테스트 게임 ${i + 1}`, source: 'IGDB',
  players: { min: 1, max: 4 }, platforms: ['pc'], genres: ['action'], stores: [], imageUrl: null,
  globalRating: i < 30 ? { avg: 4, count: 30 - i } : null, // IGDB처럼 평가 많은 순 (30 → 1, 그 뒤는 평가 없음)
});
const gracGame = (i, criteria) => {
  const ai = criteria?.genres?.includes('shooting'); // 이 장르로 찾을 때만 'AI 추정 대상' 게임위 게임으로
  return { id: `grac-T${i}`, title: `국내 테스트 게임 ${i + 1}`, source: '게임물관리위원회', players: null, platforms: ['pc'], genres: ai ? ['shooting'] : ['action'], stores: [], imageUrl: null, domesticRating: true, ...(ai ? { recommendedPlayers: null } : {}) };
};
const calls = [];
const catalog = {
  meta: { dataSource: 'live', isDemo: false, sources: ['IGDB'] },
  async findMatches(criteria, { offset, limit }) {
    calls.push(offset);
    const games = Array.from({ length: TOTAL }, (_, i) => fake(i)).slice(offset, offset + limit);
    return { games, total: offset === 0 ? TOTAL : null, hasMore: offset + limit < TOTAL };
  },
  async gracMatches(criteria, { offset, limit }) {
    const all = Array.from({ length: 30 }, (_, i) => {
      const game = gracGame(i, criteria);
      return { game, evaluation: evaluateGame(game, criteria) };
    });
    const items = all.slice(offset, offset + limit);
    return { status: 'ready', items, total: 30, nextOffset: offset + items.length, hasMore: offset + limit < 30 };
  },
  async browse() {
    return { games: [], hasMore: false };
  },
  domesticGames: () => [
    { id: 'grac-UP1', title: '곧 나올 국내 게임', source: '게임물관리위원회', platforms: ['mobile'], genres: ['rpg'], players: null, stores: [], imageUrl: null, ratingDate: '2026-10-01', aiUpcoming: true },
    { id: 'grac-OLD', title: '서비스 중 게임', source: '게임물관리위원회', platforms: ['mobile'], genres: ['rpg'], players: null, stores: [], imageUrl: null, ratingDate: '2026-09-01' },
  ],
  async getGame(id) {
    if (/^grac-T\d+$/.test(id)) return gracGame(Number(id.slice(6)));
    if (id === 'igdb-778') return { id, title: '테스트 RPG', source: 'IGDB', players: { min: 1, max: 1 }, recommendedPlayers: { min: 1, max: 1, source: 'igdb' }, aiPlaytime: 30, platforms: ['pc'], genres: ['rpg'], stores: [], imageUrl: null, altNames: [], screenshots: ['data:image/gif;base64,R0lGODlhAQABAAAAACw=', 'data:image/gif;base64,R0lGODlhAQABAAAAACwA'], screenshotSource: 'IGDB' };
    return id === 'igdb-777'
      ? { id, title: '테스트 배틀로얄', originalTitle: 'Test Royale', source: 'IGDB', players: { min: 1, max: 100 }, recommendedPlayers: null, platforms: ['pc'], genres: ['shooting'], stores: [], imageUrl: null, altNames: [] }
      : null;
  },
  async listGames() {
    return { games: [{ ...fake(100), title: '일부 일치 게임', genres: ['puzzle'] }], warnings: [] };
  },
};

let server, base, browser;
before(async () => {
  // 테스트용 AI: 실제 Gemini를 부르지 않고 정해진 값만 붙임
  const partySize = {
    configured: true,
    applyCached: (games) => games,
    fill: async (games) => ({ games: games.map((g) => (g.recommendedPlayers === null ? { ...g, recommendedPlayers: { min: 1, max: 4, source: 'ai' } } : g)), warning: null }),
  };
  server = createApp({ ...getConfig(), dataSource: 'demo', dbFile: ':memory:', rawg: {}, appStore: {} }, { catalog, partySize });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

test('전체 검색: 개수 표시, 더 보기로 다음 페이지 요청', async () => {
  const page = await (await browser.newContext({ locale: 'ko-KR' })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/results?players=2&platforms=pc&genres=action`);
  const full = page.getByTestId('section-full');
  await full.waitFor();
  assert.match(await page.getByTestId('result-count').innerText(), /IGDB와 게임물관리위원회 전체에서 찾았어요/);
  // 목록을 먼저 보여 주고 서버가 따로 센 정확한 수(500개까지)로 채움
  await page.waitForFunction(() => document.querySelector('[data-testid="full-count"]')?.textContent === '60개');
  assert.match(await full.getByTestId('count-full').innerText(), /^60$/, '제목 옆 개수도 처음부터 정확한 수');
  assert.equal(await full.getByTestId('game-card').count(), 48, '받은 48개를 한 번에(24개씩 나눠 펼치지 않음)');
  assert.equal(await page.getByTestId('section-partial').count(), 0, '모든 조건 일치를 다 보기 전에는 비슷한 게임 없음');
  await page.getByTestId('more-full').dispatchEvent('click'); // 서버에서 다음 페이지
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="section-full"] [data-testid="game-card"]').length === 60);
  assert.equal(await page.getByTestId('more-full').count(), 0, '마지막 페이지면 버튼 없음');
  assert.match(await full.getByTestId('count-full').innerText(), /^60$/, '더 보기로 개수가 늘지 않음');
  assert.deepEqual(calls, [0, 0, 48], '첫 쪽 · 정확한 개수 세기(500개씩) · 다음 쪽');
  // 모든 조건 일치를 끝까지 다 보면 아래에 '비슷한 게임'(일부 일치 — 인원 모르는 게임위 게임 포함)이 이어짐
  const partial = page.getByTestId('section-partial');
  await partial.waitFor();
  assert.match(await partial.innerText(), /비슷한 게임/);
  assert.equal(await page.getByTestId('section-grac').count(), 0, '따로 된 칸 없음');
  assert.equal(await partial.getByTestId('game-card').count(), 25, '받아 둔 25개를 한 번에');
  // 스크롤을 끝까지 내리면 '더 보기'가 저절로: 서버에서 게임위 다음 페이지
  await page.waitForFunction(() => {
    window.scrollTo(0, document.body.scrollHeight);
    return document.querySelectorAll('[data-testid="section-partial"] [data-testid="game-card"]').length === 31;
  }, null, { polling: 200 });
  assert.equal(await partial.getByTestId('more-partial').count(), 0);
  assert.match(await partial.innerText(), /국내 테스트 게임/);
  assert.deepEqual(errors, []);
});

test('인원을 안 고르면 게임위 게임도 모든 조건 일치 — 평가 수 합계 순이라 PlayPick 평가 없는 게임위 게임은 IGDB 뒤에', async () => {
  const page = await (await browser.newContext({ locale: 'ko-KR' })).newPage();
  await page.goto(`${base}/results?platforms=pc&genres=action`);
  const full = page.getByTestId('section-full');
  await full.getByTestId('game-card').first().waitFor();
  const titles = await full.getByTestId('game-card').allInnerTexts();
  assert.equal(titles.length, 48, '첫 화면에 받은 48개');
  assert.ok(titles.every((t) => !t.includes('국내 테스트 게임')), 'IGDB가 남아 있으면 게임위 게임은 아직');
  await full.getByTestId('more-full').dispatchEvent('click'); // IGDB 마지막 12개 + 이어서 게임위
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="section-full"] [data-testid="game-card"]').length > 60);
  const after = await full.getByTestId('game-card').allInnerTexts();
  assert.ok(after.slice(0, 60).every((t) => !t.includes('국내 테스트 게임')));
  assert.match(after[60], /국내 테스트 게임 1/);
});

test('상세: AI 추정 추천 인원은 표시를 달고, 최대 인원도 함께', async () => {
  const page = await (await browser.newContext({ locale: 'ko-KR' })).newPage();
  await page.goto(`${base}/games/igdb-777`);
  await page.getByTestId('party-ai').waitFor();
  const text = await page.locator('main').innerText();
  assert.match(text, /추천 인원\s*1~4명/);
  assert.match(text, /최대 인원\s*1~100명/);
});

test('API: 게임위 게임도 AI 추천 인원이 붙으면 모든 조건 일치로 올라감', async () => {
  const r = await (await fetch(`${base}/api/recommendations?players=2&platforms=pc&genres=shooting`)).json();
  const g = r.fullMatches.filter((x) => x.game.source === '게임물관리위원회');
  assert.equal(g.length, 24);
  assert.deepEqual(g[0].game.recommendedPlayers, { min: 1, max: 4, source: 'ai' });
  assert.ok(!r.partialMatches.some((x) => x.game.source === '게임물관리위원회'));
});

test('상세: RAWG에 플레이 시간이 없으면 AI 추정(메인 스토리 기준)으로 표시', async () => {
  const page = await (await browser.newContext({ locale: 'ko-KR' })).newPage();
  await page.goto(`${base}/games/igdb-778`);
  await page.getByTestId('playtime-ai').waitFor();
  assert.match(await page.locator('main').innerText(), /평균 플레이 시간\s*약 30시간 \(메인 스토리 기준\)/);
  const shots = page.getByTestId('screenshots');
  assert.match(await shots.innerText(), /스크린샷\s*출처: IGDB/);
  assert.equal(await shots.locator('img').count(), 2);
});

test('출시 예정: AI가 미출시로 판단한 게임위 게임은 국내 출시 예정 칸에', async () => {
  const page = await (await browser.newContext({ locale: 'ko-KR' })).newPage();
  await page.goto(`${base}/new?tab=upcoming`);
  const sec = page.getByTestId('domestic-upcoming');
  await sec.waitFor();
  assert.equal(await sec.getByTestId('game-card').count(), 1);
  assert.match(await sec.innerText(), /곧 나올 국내 게임[\s\S]*등급분류/);
  assert.match(await sec.getByTestId('game-card').innerText(), /출시 예정/);
});

test('API: PlayPick 평가가 있는 게임위 게임은 평가 수 합계 자리에 끼고, 뒤쪽 게임위 목록에서는 빠짐', async () => {
  const res = await fetch(`${base}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'playpick' },
    body: JSON.stringify({ loginId: 'order_user1', password: 'secret123', nickname: '순서1', email: 'order1@example.com' }),
  });
  assert.equal(res.status, 201);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const put = await fetch(`${base}/api/games/grac-T5/reviews/mine`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'playpick', Cookie: cookie }, body: JSON.stringify({ rating: 5 }) });
  assert.equal(put.status, 200);
  const r = await (await fetch(`${base}/api/recommendations?platforms=pc&genres=action`)).json();
  const ids = r.fullMatches.map((x) => x.game.id);
  // 평가 1개 = 점수 1 → IGDB 평가 1개 게임(30번째) 바로 뒤, 평가 없는 IGDB 게임보다 앞
  assert.equal(ids.indexOf('grac-T5'), 30);
  assert.equal(ids[29], 'igdb-9029');
  assert.ok(r.next.cut != null);
  // 마지막 IGDB 페이지 + 게임위: 같은 게임이 다시 나오지 않음
  const r2 = await (await fetch(`${base}/api/recommendations?platforms=pc&genres=action&more=full&offset=${r.next.offset}&goffset=0&cut=${r.next.cut}`)).json();
  assert.ok(!r2.fullMatches.some((x) => x.game.id === 'grac-T5'));
  assert.ok(r2.fullMatches.some((x) => x.game.id === 'grac-T0'));
});
