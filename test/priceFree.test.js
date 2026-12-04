// 추천 '무료' 조건: IGDB에는 유료·무료 조건이 없어서, 무료로 확인된 인기 게임 번호를 IGDB에 같이 넘겨 처음부터 무료 게임만 받음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { getConfig } from '../server/config.js';
import { createPricing } from '../server/services/pricing.js';
import { createIgdbProvider } from '../server/providers/igdbProvider.js';

const IGDB_TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

test('pricing.popularFreeIds: 번호 파일 순서대로, 그사이 유료로 바뀐 게임은 빼고, 파일이 없으면 null', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-free-'));
  const file = path.join(dir, 'price-free-ids.json');
  fs.writeFileSync(file, JSON.stringify({ date: '2026-12-04', ids: [30, 10, 20] }));
  const entries = { 'igdb-10': { free: true, source: 'steam' }, 'igdb-20': { free: false, source: 'steam' }, 'igdb-30': { free: true, source: 'ai' } };
  const p = createPricing(null, { entries, freeIdsFile: file });
  assert.deepEqual(p.popularFreeIds(), [30, 10]);
  assert.deepEqual(p.freeIgdbIds(), [10, 30], '무료로 저장된 IGDB 번호 전체(스크립트용)');
  assert.equal(createPricing(null, { entries, freeIdsFile: path.join(dir, 'none.json') }).popularFreeIds(), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IGDB findMatches(onlyIds): 번호 조건을 붙여 묻고, 빈 목록이면 묻지 않음', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), body: init?.body });
    if (String(url).startsWith(IGDB_TOKEN_URL)) return json({ access_token: 't', expires_in: 3600 });
    if (String(url).endsWith('/v4/genres')) return json([{ id: 9, name: 'Puzzle' }]);
    if (String(url).endsWith('/v4/platforms')) return json([{ id: 6, name: 'PC (Microsoft Windows)' }]);
    if (String(url).endsWith('/v4/games/count')) return json({ count: 2 });
    return json([]);
  };
  const p = createIgdbProvider({ clientId: 'id', clientSecret: 'secret' }, { fetchImpl });
  await p.findMatches({ players: null, platforms: ['pc'], genres: ['puzzle'] }, { offset: 0, limit: 24, onlyIds: [5, 7] });
  const body = calls.find((c) => c.url.endsWith('/v4/games')).body;
  assert.match(body, /id = \(5,7\)/);
  assert.match(body, /platforms = \(6\)/);
  const before = calls.length;
  assert.deepEqual(await p.findMatches({ players: null, platforms: ['pc'], genres: ['puzzle'] }, { onlyIds: [] }), { games: [], total: 0, hasMore: false });
  assert.equal(calls.length, before, '빈 번호 목록이면 IGDB에 묻지 않음');
});

test("추천 '무료': 인기 무료 게임 번호를 IGDB 검색에 넘김(유료·조건 없음은 안 넘김), 번호가 없으면 예전처럼", async () => {
  const game = (n, free) => ({
    id: `igdb-${n}`, title: `게임 ${n}`, source: 'IGDB', platforms: ['pc'], genres: ['puzzle'], players: { min: 1, max: 4 },
    recommendedPlayers: { min: 1, max: 4, source: 'igdb' }, stores: [], imageUrl: null, altNames: [], globalRating: { avg: 4, count: 100 - n },
    price: { free, source: 'steam' },
  });
  const seen = [];
  const catalog = {
    meta: { dataSource: 'live', isDemo: false, sources: ['IGDB'] },
    getGame: async () => null,
    getMany: async () => [],
    findMatches: async (criteria, opt) => {
      seen.push(opt.onlyIds ?? null);
      const all = [game(1, true), game(2, false), game(3, true)];
      const games = opt.onlyIds ? all.filter((g) => opt.onlyIds.includes(Number(g.id.slice(5)))) : all;
      return { games, total: games.length, hasMore: false };
    },
    listGames: async () => ({ games: [], warnings: [] }),
    gracMatches: async () => ({ status: 'ready', items: [], total: 0, hasMore: false, nextOffset: 0 }),
  };
  const partySize = { configured: false, size: 0, applyCached: (g) => g, fill: async (games) => ({ games, warning: null }) };
  const start = async (pricing) => {
    const server = createApp({ ...getConfig(), dataSource: 'demo', dbFile: ':memory:', rawg: {}, appStore: {} }, { catalog, partySize, pricing });
    await new Promise((r) => server.listen(0, r));
    return { server, base: `http://127.0.0.1:${server.address().port}` };
  };
  const entries = { 'igdb-1': { free: true, source: 'steam' }, 'igdb-2': { free: false, source: 'steam' }, 'igdb-3': { free: true, source: 'steam' } };

  const a = await start(createPricing(null, { entries, freeIds: [3, 1] }));
  try {
    const free = await (await fetch(`${a.base}/api/recommendations?genres=puzzle&platforms=pc&price=free`)).json();
    assert.deepEqual(seen.at(-1), [3, 1]);
    assert.deepEqual(free.fullMatches.map((x) => x.game.id).sort(), ['igdb-1', 'igdb-3']);
    await fetch(`${a.base}/api/recommendations?genres=puzzle&platforms=pc&price=paid`);
    assert.equal(seen.at(-1), null, '유료는 번호 없이');
    await fetch(`${a.base}/api/recommendations?genres=puzzle&platforms=pc`);
    assert.equal(seen.at(-1), null);
    const n = await (await fetch(`${a.base}/api/recommendations/count?genres=puzzle&platforms=pc&price=free`)).json();
    assert.equal(n.count, 2);
    assert.deepEqual(seen.at(-1), [3, 1], '개수도 목록과 같은 번호 안에서');
  } finally {
    a.server.close();
  }

  const b = await start(createPricing(null, { entries }));
  try {
    const free = await (await fetch(`${b.base}/api/recommendations?genres=puzzle&platforms=pc&price=free`)).json();
    assert.equal(seen.at(-1), null, '번호 파일이 없으면 받은 뒤 거름');
    assert.deepEqual(free.fullMatches.map((x) => x.game.id).sort(), ['igdb-1', 'igdb-3']);
  } finally {
    b.server.close();
  }
});
