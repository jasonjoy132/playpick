// 한 판 시간 — 롤·배그·오버쿡처럼 '판' 단위로 하는 게임에서 한 판(한 경기·한 라운드 묶음)에 걸리는 시간(분)
//  - '플레이 시간'(끝까지 깨는 데 걸리는 시간)과 따로. 판으로 하는 게임은 이쪽이 친구와 고를 때 더 쓸모 있음
//  - 순서: 회원 정보 수정 제보(관리자 승인, reports.apply → matchLength.source 'user') → 미리 저장한 외부 AI 답('AI 추정') → 정보 없음
//  - 파일: server/data/match-length.json (`npm run match:length -- --export` → 웹 검색 AI → `--import`, 서버는 읽기만)
//    { "igdb-115": { known: true, match: true, min: 25, max: 40, source: 'ai', via: 'external', evidence, date } }
//    match: false = 판 단위 게임이 아님(스토리 게임 등) · known: false = AI가 확인 못 함 → 둘 다 다시 내보내지 않으려고 저장
//  - IGDB·RAWG 등에는 이 정보가 없어 확인된 값이 없으면 보여 주지 않음(만들지 않기)
import fs from 'node:fs';
import path from 'node:path';
import { priceKey } from './pricing.js';

const RELOAD_MS = 30_000;
export const MATCH_MAX_MINUTES = 600;

/** 저장 키: 유료·무료와 같음(IGDB는 게임 id, 게관위는 기본 제목 키) */
export const matchKey = priceKey;

/** 판 단위로 할 가능성이 있는 게임(외부 AI에게 물을 후보): IGDB 멀티 모드가 있는 게임 — 실제 여부는 AI가 match 로 답함 */
const MULTI_MODES = /^(Multiplayer|Battle Royale|Co-operative|Split screen)$/i;
export const maybeMatchBased = (g) => (g.gameModes ?? []).some((m) => MULTI_MODES.test(m));

/** 올바른 분 범위인지 */
export const validMinutes = (min, max) => Number.isInteger(min) && Number.isInteger(max) && min >= 1 && max <= MATCH_MAX_MINUTES && min <= max;

/** 화면 글자: '약 30분' · '약 25~40분' · '약 1~2시간' (둘 다 시간 단위로 딱 떨어질 때만 시간) */
export function matchText({ min, max }) {
  const hours = min % 60 === 0 && max % 60 === 0;
  const v = (n) => (hours ? n / 60 : n);
  return `약 ${min === max ? v(min) : `${v(min)}~${v(max)}`}${hours ? '시간' : '분'}`;
}

/**
 * @param {string|null} file 저장 파일(null 이면 메모리만 — 테스트용)
 * @param {{ entries?: Record<string, object>, now?: () => number }} opt
 */
export function createMatchLength(file, { entries = {}, now = () => Date.now() } = {}) {
  let map = new Map(Object.entries(entries));
  let mtime = 0;
  let lastCheck = 0;
  let dirty = false;
  const load = () => {
    try {
      const m = fs.statSync(file).mtimeMs;
      if (m === mtime) return;
      map = new Map(Object.entries(JSON.parse(fs.readFileSync(file, 'utf8'))));
      mtime = m;
    } catch {
      /* 없거나 쓰는 중이면 그대로 */
    }
  };
  const fresh = () => {
    if (!file || now() - lastCheck < RELOAD_MS) return;
    lastCheck = now();
    load();
  };
  if (file) {
    load();
    lastCheck = now();
  }

  /** 화면에 보낼 값 { min, max, source: 'ai' } 또는 null */
  function get(game) {
    fresh();
    const e = map.get(matchKey(game));
    return e?.known === true && e.match === true && validMinutes(e.min, e.max) ? { min: e.min, max: e.max, source: 'ai' } : null;
  }

  return {
    get size() {
      fresh();
      return map.size;
    },
    get,
    /** 목록·상세에 `matchLength` 붙이기 (회원 제보로 이미 있으면 그대로) */
    applyAll(games) {
      return games.map((g) => {
        if (g.matchLength) return g;
        const v = get(g);
        return v ? { ...g, matchLength: v } : g;
      });
    },
    /** 스크립트용 */
    entry: (key) => map.get(key),
    has: (key) => map.has(key),
    set(key, value) {
      map.set(key, { ...value, date: new Date(now()).toISOString().slice(0, 10) });
      dirty = true;
    },
    save() {
      if (!file || !dirty) return;
      dirty = false;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries([...map].sort(([a], [b]) => a.localeCompare(b))), null, 0));
      fs.renameSync(tmp, file);
      mtime = fs.statSync(file).mtimeMs;
    },
  };
}
