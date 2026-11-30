// 추천 목록 '모든 조건 일치' 정확한 개수(/api/recommendations/count): 목록과 같은 판정으로 500개까지 세고, 넘으면 500+
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';
import { getConfig } from '../server/config.js';

const game = (id, genres, count, players = { min: 1, max: 4 }) => ({
  id, title: `게임 ${id}`, source: 'IGDB', platforms: ['pc'], genres, players, recommendedPlayers: { ...players, source: 'igdb' },
  stores: [], imageUrl: null, altNames: [], globalRating: { avg: 4, count },
});
// 퍼즐: IGDB는 40개라고 세지만 그중 10개는 추천 인원이 1명뿐이라 '4명' 조건에서 빠짐 → 정확히 30개
const PUZZLE = Array.from({ length: 40 }, (_, i) => game(`igdb-${i + 1}`, ['puzzle'], 1000 - i, i < 30 ? { min: 1, max: 4 } : { min: 1, max: 1 }));
// 액션: 1200개 → 500+
const ACTION = Array.from({ length: 1200 }, (_, i) => game(`igdb-${5000 + i}`, ['action'], 9000 - i));
const calls = [];
const catalog = {
  meta: { dataSource: 'live', isDemo: false, sources: ['IGDB'] },
  getGame: async () => null,
  getMany: async () => [],
  findMatches: async (criteria, { offset, limit }) => {
    calls.push([criteria.genres[0], offset, limit]);
    const all = criteria.genres[0] === 'action' ? ACTION : PUZZLE;
    return { games: all.slice(offset, offset + limit), total: all.length, hasMore: offset + limit < all.length };
  },
  listGames: async () => ({ games: [], warnings: [] }),
  gracMatches: async () => ({ status: 'ready', items: [], total: 0, hasMore: false, nextOffset: 0 }),
};
const partySize = { configured: false, size: 0, applyCached: (g) => g, fill: async (games) => ({ games, warning: null }) };

let server, base;
before(async () => {
  server = createApp({ ...getConfig(), dataSource: 'demo', dbFile: ':memory:', rawg: {}, appStore: {} }, { catalog, partySize });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const count = async (qs) => (await fetch(`${base}/api/recommendations/count?${qs}`)).json();

test('500개 이하면 목록과 같은 판정으로 센 정확한 수 (IGDB 검색 수와 다를 수 있음)', async () => {
  const r = await count('genres=puzzle&platforms=pc&players=4');
  assert.deepEqual(r, { count: 30, plus: false, cap: 500 });
  const list = await (await fetch(`${base}/api/recommendations?genres=puzzle&platforms=pc&players=4`)).json();
  assert.equal(list.totalFull, 40, 'IGDB 기준 수는 40');
});

test('500개를 넘으면 500+ (500개 모이면 더 안 셈)', async () => {
  calls.length = 0;
  const r = await count('genres=action&platforms=pc');
  assert.deepEqual(r, { count: 500, plus: true, cap: 500 });
  assert.deepEqual(calls, [['action', 0, 500]], 'IGDB 한 번(500개)으로 끝');
  calls.length = 0;
  await count('genres=action&platforms=pc');
  assert.deepEqual(calls, [], '같은 조건은 잠깐 저장해 둔 값');
});

test('잘못된 조건은 400', async () => {
  const res = await fetch(`${base}/api/recommendations/count?players=99`);
  assert.equal(res.status, 400);
});
