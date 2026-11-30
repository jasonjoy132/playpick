// 외부 AI가 답한 한 판 시간 결과 읽기·반영 (match-length.mjs --import)
//  - 결과 형식: CSV(id,known,match,min_minutes,max_minutes,evidence) · 마크다운 표 · JSON 배열
//  - known 이 true 이고 match 가 true 이면 1 ≤ min ≤ max ≤ 600 분일 때만 시간 저장(출처 'ai', via 'external' → 화면 'AI 추정')
//  - match 가 false(판 단위 게임이 아님)도 저장해 다시 내보내지 않음. 모르면 known: false 로 저장
//  - 이미 값이 있으면 건너뜀(force 면 덮어씀)
import { splitCsv } from './playersResults.mjs';
import { validMinutes } from '../../server/services/matchLength.js';

const COLS = ['id', 'known', 'match', 'min_minutes', 'max_minutes', 'evidence'];
const YES = /^(true|yes|y|1|o|예|네|확인|앎|안다)$/i;
const NO = /^(false|no|n|0|x|아니오|아니요|아님)$/i;
const yes = (v) => v === true || YES.test(String(v ?? '').trim());
const no = (v) => v === false || NO.test(String(v ?? '').trim());
const int = (v) => {
  const t = String(v ?? '').trim();
  if (!t) return null; // 빈 칸은 0이 아니라 '없음'
  const n = Number(t);
  return Number.isInteger(n) ? n : null;
};

export function parseMatchResults(text) {
  const t = String(text).replace(/^﻿/, '').trim();
  const pick = (o) => ({ id: Number(o.id), known: o.known, match: o.match, min: o.min_minutes ?? o.min, max: o.max_minutes ?? o.max, evidence: o.evidence ?? '' });
  const json = t.match(/\[[\s\S]*\]/);
  if (json) {
    try {
      const arr = JSON.parse(json[0]);
      if (Array.isArray(arr) && arr.every((x) => x && typeof x === 'object')) return arr.map(pick);
    } catch {
      /* CSV로 */
    }
  }
  let cols = COLS;
  const out = [];
  for (const raw of t.split(/\r?\n/)) {
    const line = raw.trim().replace(/^\||\|$/g, '');
    if (!line || /^```/.test(line) || /^[-:| ]+$/.test(line)) continue;
    const cells = line.includes('|') && !line.includes(',') ? line.split('|').map((c) => c.trim()) : splitCsv(line);
    if (/^id$/i.test(cells[0])) {
      cols = cells.map((c) => c.toLowerCase());
      continue;
    }
    if (!/^\d+$/.test(cells[0] ?? '')) continue;
    const o = Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? '']));
    if (cols.length < cells.length && cols.at(-1) === 'evidence') o.evidence = cells.slice(cols.length - 1).join(',');
    out.push(pick(o));
  }
  return out;
}

/**
 * @param {{ entry: (k: string) => any, set: Function }} store createMatchLength 결과
 * @returns {{ count: { saved: number, notMatch: number, unknown: number, skipped: number, badId: number, badValue: number } }}
 */
export function applyMatchResults(store, idToKey, rows, { force = false } = {}) {
  const count = { saved: 0, notMatch: 0, unknown: 0, skipped: 0, badId: 0, badValue: 0 };
  for (const r of rows) {
    const key = idToKey[r.id];
    if (!key) {
      count.badId++;
      continue;
    }
    if (!force && store.entry(key)?.known === true) {
      count.skipped++;
      continue;
    }
    const base = { source: 'ai', via: 'external' };
    if (!yes(r.known)) {
      store.set(key, { ...base, known: false });
      count.unknown++;
      continue;
    }
    if (no(r.match)) {
      store.set(key, { ...base, known: true, match: false });
      count.notMatch++;
      continue;
    }
    const min = int(r.min);
    const max = int(r.max) ?? min;
    if (!yes(r.match) || !validMinutes(min, max)) {
      count.badValue++;
      store.set(key, { ...base, known: false });
      continue;
    }
    store.set(key, { ...base, known: true, match: true, min, max, ...(r.evidence ? { evidence: String(r.evidence).slice(0, 200) } : {}) });
    count.saved++;
  }
  return { count };
}
