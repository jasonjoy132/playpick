// 상세 화면 AI 한 판 시간: 파일·제보에 없는 멀티 게임만, 로그인한 회원이 열 때 한 번만 묻고 DB에 저장
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';
import { getConfig } from '../server/config.js';
import { buildMatchPrompt, readMatchAnswer } from '../server/services/aiMatch.js';
import { createMatchLength } from '../server/services/matchLength.js';

const game = (id, title, extra = {}) => ({ id, title, source: 'IGDB', platforms: ['pc'], genres: ['action'], gameModes: ['Multiplayer'], players: null, stores: [], imageUrl: null, altNames: [], ...extra });
const GAMES = {
  'igdb-1': game('igdb-1', 'Arena Clash'), // AI가 앎 → 20~35분
  'igdb-2': game('igdb-2', 'Story Co-op'), // AI: 판 게임 아님
  'igdb-3': game('igdb-3', 'Solo Story', { gameModes: ['Single player'] }), // 혼자 하는 게임은 묻지 않음
  'igdb-4': game('igdb-4', 'File Game'), // 파일(웹 검색 AI)에 이미 있음
  'igdb-5': game('igdb-5', 'File Unknown'), // 파일에서 '모름' → 다시 묻지 않음
};
const catalog = {
  meta: { dataSource: 'live', isDemo: false, sources: ['IGDB'] },
  getGame: async (id) => GAMES[id] ?? null,
  browse: async () => ({ games: [], hasMore: false }),
  search: async () => ({ games: [], warnings: [] }),
};
const partySize = { configured: false, applyCached: (g) => g, fill: async (games) => ({ games, warning: null }) };
const matchLength = createMatchLength(null, {
  entries: { 'igdb-4': { known: true, match: true, min: 10, max: 15, source: 'ai' }, 'igdb-5': { known: false, source: 'ai' } },
});

// 가짜 Gemini (실제 호출 없음)
const asked = [];
const fetchImpl = async (url, init) => {
  if (!String(url).includes('generativelanguage')) throw new Error(`예상 못 한 호출 ${url}`);
  const prompt = JSON.parse(init.body).contents[0].parts[0].text;
  if (!prompt.includes('separate sessions/matches')) throw new Error('한 판 시간 질문이 아님');
  asked.push(prompt);
  const ans = prompt.includes('Arena Clash') ? { known: true, isMatch: true, minMinutes: 20, maxMinutes: 35 } : { known: true, isMatch: false, minMinutes: null, maxMinutes: null };
  return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(ans) }] } }] }) };
};

let server, base;
before(async () => {
  server = createApp(
    { ...getConfig(), dataSource: 'demo', dbFile: ':memory:', appStore: {}, rawg: {}, aiPlaytime: { live: false }, aiMatch: { apiKey: 'k', live: true, dailyLimit: 5 } },
    { catalog, partySize, matchLength, fetchImpl, mailer: { configured: false, devLog: false, send: async () => {} } },
  );
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), 'X-Requested-With': 'playpick', ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
}

test('프롬프트·답 읽기: 모르면 모름, 판 게임 아님, 이상한 시간은 모름', () => {
  assert.match(buildMatchPrompt(game('igdb-9', '아레나', { originalTitle: 'Arena Clash' })), /"name":"Arena Clash"/);
  assert.deepEqual(readMatchAnswer({ known: true, isMatch: true, minMinutes: 20, maxMinutes: 35 }), { known: true, match: true, min: 20, max: 35 });
  assert.deepEqual(readMatchAnswer({ known: true, isMatch: true, minMinutes: 30, maxMinutes: null }), { known: true, match: true, min: 30, max: 30 });
  assert.equal(readMatchAnswer({ known: true, isMatch: false }).match, false);
  assert.equal(readMatchAnswer({ known: false, isMatch: true, minMinutes: 5, maxMinutes: 9 }).known, false);
  assert.equal(readMatchAnswer({ known: true, isMatch: true, minMinutes: 50, maxMinutes: 10 }).known, false);
});

test('로그인 안 하면 AI를 부르지 않고 물어볼 수 있다고만 알려 줌', async () => {
  const anon = client();
  const d = await anon('GET', '/api/games/igdb-1');
  assert.equal(d.body.game.matchAsk, true);
  assert.equal(d.body.game.matchLength, undefined);
  assert.equal((await anon('POST', '/api/games/igdb-1/match', {})).status, 401);
  assert.equal(asked.length, 0);
  // 혼자 하는 게임·파일에 있는 게임은 묻지 않음
  assert.equal((await anon('GET', '/api/games/igdb-3')).body.game.matchAsk, false);
  const f = (await anon('GET', '/api/games/igdb-4')).body.game;
  assert.equal(f.matchAsk, false);
  assert.deepEqual(f.matchLength, { min: 10, max: 15, source: 'ai' });
  assert.equal((await anon('GET', '/api/games/igdb-5')).body.game.matchAsk, false, '파일에서 모름이면 다시 안 물음');
});

test('회원이 열면 한 번만 묻고 저장 → 다음부터는 상세에 바로(실시간 AI 표시)', async () => {
  const c = client();
  assert.equal((await c('POST', '/api/auth/signup', { loginId: 'matcher', password: 'secret123', nickname: '판시간', email: 'm@example.com' })).status, 201);
  const r = await c('POST', '/api/games/igdb-1/match', {});
  assert.deepEqual(r.body, { match: { min: 20, max: 35, source: 'ai', live: true }, status: 'asked' });
  assert.equal(asked.length, 1);
  const again = await c('POST', '/api/games/igdb-1/match', {});
  assert.equal(again.body.status, 'known', '이미 저장된 값');
  assert.equal(asked.length, 1, '두 번 묻지 않음');
  const d = (await client()('GET', '/api/games/igdb-1')).body.game;
  assert.deepEqual(d.matchLength, { min: 20, max: 35, source: 'ai', live: true }, '비회원에게도 저장된 값은 보임');
  assert.equal(d.matchAsk, false);
  // 판 게임 아님 → 저장하고 '정보 없음', 다시 안 물음
  assert.deepEqual((await c('POST', '/api/games/igdb-2/match', {})).body, { match: null, status: 'asked' });
  assert.equal((await c('GET', '/api/games/igdb-2')).body.game.matchAsk, false);
  assert.equal((await c('POST', '/api/games/igdb-2/match', {})).body.status, 'cached');
  assert.equal(asked.length, 2);
  // 파일에서 모름인 게임은 회원이 열어도 안 물음
  assert.equal((await c('POST', '/api/games/igdb-5/match', {})).body.status, 'none');
  assert.equal(asked.length, 2);
});
