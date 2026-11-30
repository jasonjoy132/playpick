// E2E: 한 판 시간 — 파일(웹 검색 AI)에 있으면 바로, 없는 멀티 게임은 로그인 안내 → 로그인하면 실시간 AI 추정(한 번만)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createApp } from '../server/app.js';
import { getConfig } from '../server/config.js';
import { createMatchLength } from '../server/services/matchLength.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const base0 = { source: 'IGDB', platforms: ['pc'], genres: ['action'], gameModes: ['Multiplayer'], players: null, stores: [], imageUrl: null, altNames: [] };
const GAMES = {
  'igdb-601': { ...base0, id: 'igdb-601', title: 'Known Arena' }, // 파일에 있음
  'igdb-602': { ...base0, id: 'igdb-602', title: 'Live Arena' }, // 실시간 AI
};
const catalog = {
  meta: { dataSource: 'live', isDemo: false, sources: ['IGDB'] },
  getGame: async (id) => GAMES[id] ?? null,
  browse: async () => ({ games: [], hasMore: false }),
  search: async () => ({ games: [], warnings: [] }),
  featured: async () => [],
};
const partySize = { configured: false, applyCached: (g) => g, fill: async (games) => ({ games, warning: null }) };
const matchLength = createMatchLength(null, { entries: { 'igdb-601': { known: true, match: true, min: 25, max: 40, source: 'ai', via: 'external' } } });
let geminiCalls = 0;
const fetchImpl = async (url) => {
  if (!String(url).includes('generativelanguage')) throw new Error(`예상 못 한 호출 ${url}`);
  geminiCalls++;
  await new Promise((r) => setTimeout(r, 300)); // 'AI 추정 중…'이 잠깐 보이게
  return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"known":true,"isMatch":true,"minMinutes":10,"maxMinutes":15}' }] } }] }) };
};

let server, base, browser;
before(async () => {
  server = createApp(
    { ...getConfig(), dataSource: 'demo', dbFile: ':memory:', appStore: {}, rawg: {}, aiPlaytime: { live: false }, aiMatch: { apiKey: 'k', live: true, dailyLimit: 10 } },
    { catalog, partySize, matchLength, fetchImpl, mailer: { configured: false, devLog: false, send: async () => {} } },
  );
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

const matchRow = (page) => page.locator('.info-table div', { hasText: '한 판 시간' });

test('파일에 있는 게임: 핵심 정보·상세 정보에 한 판 시간(AI 추정)', async () => {
  const page = await browser.newPage({ locale: 'ko-KR' });
  await page.goto(`${base}/games/igdb-601`);
  await page.getByTestId('key-match').waitFor();
  assert.match(await page.getByTestId('key-match').innerText(), /한 판 시간\s*약 25~40분\s*AI 추정/);
  assert.match(await matchRow(page).textContent(), /약 25~40분/);
  await page.close();
});

test('없는 멀티 게임: 로그인 안내 → 로그인하면 AI 추정 중… → 값, AI는 한 번만', async () => {
  const anon = await browser.newPage({ locale: 'ko-KR' });
  await anon.goto(`${base}/games/igdb-602`);
  await anon.getByTestId('match-login').waitFor();
  assert.match(await anon.getByTestId('match-login').textContent(), /로그인 후 AI 추정 한 판 시간을 확인할 수 있어요/);
  assert.equal(geminiCalls, 0);

  const ctx = await browser.newContext({ locale: 'ko-KR' });
  const r = await ctx.request.post(`${base}/api/auth/signup`, {
    headers: { 'X-Requested-With': 'playpick' },
    data: { loginId: 'mtester', password: 'secret123', nickname: 'mtester', email: 'mt@example.com' },
  });
  assert.equal(r.status(), 201);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/games/igdb-602`);
  await page.getByTestId('match-loading').waitFor();
  await matchRow(page).getByTestId('match-ai').waitFor();
  assert.match(await matchRow(page).textContent(), /약 10~15분/);
  assert.equal(geminiCalls, 1);

  await anon.reload();
  await matchRow(anon).getByTestId('match-ai').waitFor();
  assert.equal(await anon.getByTestId('match-login').count(), 0, '저장된 값은 비회원에게도');
  assert.equal(geminiCalls, 1, 'AI는 한 번만');
  assert.deepEqual(errors, []);
});
