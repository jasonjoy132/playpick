// 한 판 시간(판 단위 게임) — 외부 웹 검색 AI로 조사해 server/data/match-length.json 에 저장. 서버는 이 파일만 읽습니다.
//
//   npm run match:length -- --export [--min 50] [--part 300] [--recheck]
//       IGDB 평가 N개(기본 50) 이상 본편 게임 중 멀티 모드(멀티·배틀로얄·협동·화면 분할)가 있는 게임 전부(50개 이상이면 약 1,600개)
//       그 밖의 게임은 상세 화면에서 로그인한 회원이 열 때 실시간 AI로(aiMatch.js)
//       → server/data/match-review/match-partN.csv(300개씩) + match.map.json, 질문은 PROMPT-MATCH.md
//       이미 답을 받은 게임(시간·'판 게임 아님'·모름)은 빼요(--recheck 면 모름도 다시)
//   npm run match:length -- --import <결과.csv...> [--dry] [--force]
//       외부 AI 답 반영: known 이고 판 게임이면 1~600분 범위만 저장('AI 추정'), 판 게임이 아니면 그렇다고 저장
//
// - IGDB·RAWG·HowLongToBeat 에는 '한 판' 시간이 없어서(끝까지 깨는 시간·총 플레이 시간뿐) 웹 검색 AI에게 근거와 함께 물어요
// - 서버가 켜져 있으면 30초 안에 반영
import fs from 'node:fs';
import path from 'node:path';
import { getConfig } from '../server/config.js';
import { createIgdbProvider } from '../server/providers/igdbProvider.js';
import { createMatchLength, matchKey, maybeMatchBased } from '../server/services/matchLength.js';
import { applyMatchResults, parseMatchResults } from './lib/matchResults.mjs';

const args = process.argv.slice(2);
const opt = (name, d) => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return d;
  const v = args[i + 1];
  return v == null || v.startsWith('--') ? true : Number.isNaN(Number(v)) ? v : Number(v);
};
const DRY = args.includes('--dry');
const config = getConfig();
const store = createMatchLength(config.matchLength.dataFile);
const REVIEW_DIR = path.join(path.dirname(config.matchLength.dataFile), 'match-review');
const MAP_FILE = path.join(REVIEW_DIR, 'match.map.json');

if (args.includes('--import')) {
  const files = args.filter((a, i) => !a.startsWith('--') && !['--pages', '--part'].includes(args[i - 1]));
  if (!files.length) {
    console.log('사용법: npm run match:length -- --import <결과 파일> [더 많은 파일] [--dry] [--force]');
    process.exit(1);
  }
  let idToKey;
  try {
    idToKey = JSON.parse(fs.readFileSync(MAP_FILE, 'utf8'));
  } catch {
    console.log(`${MAP_FILE} 이 없어요. 먼저 npm run match:length -- --export 로 내보낸 목록이 있어야 해요.`);
    process.exit(1);
  }
  const total = { saved: 0, notMatch: 0, unknown: 0, skipped: 0, badId: 0, badValue: 0 };
  for (const f of files) {
    const { count } = applyMatchResults(store, idToKey, parseMatchResults(fs.readFileSync(f, 'utf8')), { force: args.includes('--force') });
    console.log(`${f}: 시간 저장 ${count.saved}, 판 게임 아님 ${count.notMatch}, 모름 ${count.unknown}, 건너뜀(이미 있음) ${count.skipped}, 없는 id ${count.badId}, 시간 이상(모름으로) ${count.badValue}`);
    for (const k of Object.keys(total)) total[k] += count[k];
  }
  if (DRY) console.log('--dry: 저장하지 않았어요.');
  else store.save();
  console.log(`합계 시간 저장 ${total.saved}, 판 게임 아님 ${total.notMatch}, 모름 ${total.unknown + total.badValue}`);
  process.exit(0);
}

if (!args.includes('--export')) {
  console.log('사용법: npm run match:length -- --export  또는  --import <결과.csv> [--dry] [--force]');
  process.exit(1);
}
if (!config.igdb.clientId || !config.igdb.clientSecret) {
  console.log('.env 에 IGDB_CLIENT_ID / IGDB_CLIENT_SECRET 이 없어 후보 게임 목록을 만들 수 없어요.');
  process.exit(1);
}
const MIN = Math.max(Number(opt('min', 50)), 1);
const RECHECK = args.includes('--recheck');
const igdb = createIgdbProvider(config.igdb);
const seen = new Map();
// 평가 많은 순으로 500개씩 끝까지 (IGDB는 5000번째 뒤로 못 넘겨 봄 — 50개 이상이면 약 3천 개라 충분)
for (let offset = 0; offset < 5000; offset += 500) {
  const { games, rows, total } = await igdb.listPopular({ offset, limit: 500, minRatings: MIN });
  if (offset === 0) console.log(`IGDB 평가 ${MIN}개 이상 본편 ${total ?? '?'}개`);
  for (const g of games) if (!seen.has(g.id)) seen.set(g.id, g);
  if (rows < 500) break;
}
const HIDDEN_STATUS = new Set(['Offline', 'Cancelled', 'Delisted']);
const done = (key) => {
  const e = store.entry(key);
  return e && (e.known === true || !RECHECK);
};
const list = [...seen.values()].filter((g) => maybeMatchBased(g) && !HIDDEN_STATUS.has(g.gameStatus) && !done(matchKey(g)));
console.log(`받은 ${seen.size}개 중 멀티 모드가 있고 아직 모르는 게임 ${list.length}개`);

fs.mkdirSync(REVIEW_DIR, { recursive: true });
for (const f of fs.readdirSync(REVIEW_DIR)) if (/^match-part\d+\.csv$|^match\.map\.json$/.test(f)) fs.rmSync(path.join(REVIEW_DIR, f));
const cell = (v) => (/[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ''));
const head = 'id,title,original_title,platform,genre,modes,year';
const row = (g, i) => [i + 1, g.title, g.originalTitle, g.platformsRaw, g.genresRaw, (g.gameModes ?? []).join(', '), g.releaseDate?.slice(0, 4)].map(cell).join(',');
const N = Math.max(Number(opt('part', 300)), 50);
fs.writeFileSync(MAP_FILE, JSON.stringify(Object.fromEntries(list.map((g, i) => [i + 1, matchKey(g)]))));
for (let i = 0; i < list.length; i += N) fs.writeFileSync(path.join(REVIEW_DIR, `match-part${i / N + 1}.csv`), `﻿${[head, ...list.slice(i, i + N).map((g, k) => row(g, i + k))].join('\n')}\n`);
console.log(`📄 ${list.length}개 → ${path.join(REVIEW_DIR, 'match-part1')}~${Math.ceil(list.length / N)}.csv (${N}개씩) + match.map.json`);
console.log('   PROMPT-MATCH.md 질문과 함께 외부 AI(웹 검색 켜기)에 주고, 답은 npm run match:length -- --import <결과.csv> --dry 로 먼저 확인하세요.');
