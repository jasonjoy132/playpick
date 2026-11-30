// 한 판 시간: 파일 읽기·외부 AI 답 반영·회원 정보 수정 제보·상세 API
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMatchLength, matchText, maybeMatchBased, validMinutes } from '../server/services/matchLength.js';
import { applyMatchResults, parseMatchResults } from '../scripts/lib/matchResults.mjs';
import { validateFix, fixLines } from '../server/community/reports.js';
import { createApp } from '../server/app.js';
import { getConfig } from '../server/config.js';

test('글자: 분 · 범위 · 시간 단위로 딱 떨어질 때만 시간', () => {
  assert.equal(matchText({ min: 30, max: 30 }), '약 30분');
  assert.equal(matchText({ min: 25, max: 40 }), '약 25~40분');
  assert.equal(matchText({ min: 30, max: 60 }), '약 30~60분');
  assert.equal(matchText({ min: 60, max: 120 }), '약 1~2시간');
  assert.ok(validMinutes(1, 600) && !validMinutes(0, 5) && !validMinutes(40, 30) && !validMinutes(10, 601) && !validMinutes(1.5, 3));
});

test('후보: 멀티 모드가 있는 게임만 외부 AI에게 물음', () => {
  assert.ok(maybeMatchBased({ gameModes: ['Single player', 'Battle Royale'] }));
  assert.ok(maybeMatchBased({ gameModes: ['Multiplayer'] }));
  assert.ok(!maybeMatchBased({ gameModes: ['Single player'] }));
  assert.ok(!maybeMatchBased({}));
});

test('파일: 확인된 판 게임만 matchLength(AI 추정)로 붙이고, 회원 제보 값은 그대로', () => {
  const store = createMatchLength(null, {
    entries: {
      'igdb-1': { known: true, match: true, min: 25, max: 40, source: 'ai' },
      'igdb-2': { known: true, match: false, source: 'ai' },
      'igdb-3': { known: false, source: 'ai' },
      'igdb-4': { known: true, match: true, min: 50, max: 20, source: 'ai' }, // 잘못된 값은 무시
    },
  });
  const g = (id, extra = {}) => ({ id, source: 'IGDB', ...extra });
  const [a, b, c, d, e] = store.applyAll([g('igdb-1'), g('igdb-2'), g('igdb-3'), g('igdb-4'), g('igdb-1', { matchLength: { min: 10, max: 10, source: 'user' } })]);
  assert.deepEqual(a.matchLength, { min: 25, max: 40, source: 'ai' });
  assert.equal(b.matchLength, undefined, '판 게임 아님');
  assert.equal(c.matchLength, undefined, '모름');
  assert.equal(d.matchLength, undefined);
  assert.deepEqual(e.matchLength, { min: 10, max: 10, source: 'user' }, '회원 제보가 먼저');
  assert.equal(store.applyAll([{ id: 'x', isDemo: true, source: 'IGDB' }])[0].matchLength, undefined, '데모 게임은 키 없음');
});

test('외부 AI 답: CSV 읽기 → 시간·판 게임 아님·모름, 이상한 시간은 모름, 이미 확인한 값은 건너뜀', () => {
  const rows = parseMatchResults(`﻿id,known,match,min_minutes,max_minutes,evidence
1,true,true,25,40,"https://example.com/lol 평균 30분, 랭크 기준"
2,true,false,,,스토리 게임
3,false,,,,
4,true,true,90,30,뒤집힘
5,true,true,15,,한 값
9,true,true,10,20,`);
  assert.equal(rows[0].evidence, 'https://example.com/lol 평균 30분, 랭크 기준', '따옴표로 싼 근거의 쉼표도 그대로');
  const store = createMatchLength(null, { entries: { 'igdb-6': { known: true, match: true, min: 5, max: 5, source: 'ai' } } });
  const map = { 1: 'igdb-1', 2: 'igdb-2', 3: 'igdb-3', 4: 'igdb-4', 5: 'igdb-5', 6: 'igdb-6' };
  const { count } = applyMatchResults(store, map, [...rows, { id: 6, known: 'true', match: 'true', min: '99', max: '99' }]);
  assert.deepEqual(count, { saved: 2, notMatch: 1, unknown: 1, skipped: 1, badId: 1, badValue: 1 });
  assert.deepEqual(store.get({ id: 'igdb-1', source: 'IGDB' }), { min: 25, max: 40, source: 'ai' });
  assert.deepEqual(store.get({ id: 'igdb-5', source: 'IGDB' }), { min: 15, max: 15, source: 'ai' }, '최대를 비우면 최소와 같게');
  assert.equal(store.entry('igdb-2').match, false);
  assert.equal(store.entry('igdb-4').known, false);
  assert.equal(store.entry('igdb-6').min, 5, '이미 확인한 값은 그대로');
  assert.equal(store.entry('igdb-1').via, 'external');
});

test('회원 정보 수정 제보: 한 판 시간(분) 검증·화면 문구', () => {
  assert.deepEqual(validateFix({ matchMin: '20', matchMax: '35' }).match, { min: 20, max: 35 });
  assert.deepEqual(validateFix({ matchMin: '30' }).match, { min: 30, max: 30 }, '한 값만 적어도 됨');
  assert.throws(() => validateFix({ matchMin: '40', matchMax: '10' }), /한 판 시간/);
  assert.throws(() => validateFix({ matchMin: '0' }), /한 판 시간/);
  assert.throws(() => validateFix({ matchMin: '700' }), /한 판 시간/);
  assert.deepEqual(fixLines({ match: { min: 20, max: 35 } }), [{ field: 'match', label: '한 판 시간', value: '약 20~35분' }]);
});

test('상세 API: 파일 값은 matchLength(source ai)로 내려감', async () => {
  const game = { id: 'igdb-115', title: '테스트 대전 게임', source: 'IGDB', platforms: ['pc'], genres: ['action'], players: { min: 1, max: 10 }, recommendedPlayers: null, stores: [], imageUrl: null, altNames: [] };
  const catalog = { meta: { dataSource: 'live', isDemo: false, sources: ['IGDB'] }, getGame: async (id) => (id === game.id ? game : null), getMany: async () => [] };
  const partySize = { configured: false, applyCached: (g) => g, fill: async (games) => ({ games, warning: null }) };
  const matchLength = createMatchLength(null, { entries: { 'igdb-115': { known: true, match: true, min: 25, max: 40, source: 'ai' } } });
  const server = createApp({ ...getConfig(), dataSource: 'demo', dbFile: ':memory:', rawg: {}, appStore: {} }, { catalog, partySize, matchLength });
  await new Promise((r) => server.listen(0, r));
  try {
    const r = await (await fetch(`http://127.0.0.1:${server.address().port}/api/games/igdb-115`)).json();
    assert.deepEqual(r.game.matchLength, { min: 25, max: 40, source: 'ai' });
  } finally {
    server.close();
  }
});
