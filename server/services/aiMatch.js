// 상세 화면에서 바로 묻는 AI 한 판 시간 (로그인한 회원이 상세를 열었을 때만) — aiPlaytime.js 와 같은 방식
//  - 대상: 한 판 시간이 아무 데도 없는(회원 제보·미리 받은 웹 검색 AI 파일 모두 없음) IGDB 게임 중 멀티 모드가 있는 게임
//    (평가 50개 이상 게임은 `npm run match:length` 로 웹 검색 AI에게 미리 물어 파일에 둠 — 이건 그 밖의 게임용)
//  - 결과는 DB(ai_match)에 저장 → 한 게임은 한 번만 물음. '판 게임 아님'·'모름'도 저장(다시 묻지 않음)
//  - 하루 상한(dailyLimit)을 넘거나 AI 오류면 저장하지 않음 → 나중에 다시 시도. 같은 게임을 여럿이 동시에 열어도 호출은 한 번
//  - 화면에는 항상 'AI 추정'(source 'ai', live: true). 무료 Gemini 키는 웹 검색이 막혀 있어 확실히 아는 게임만 답하게 함
import { GEMINI_API_BASE } from './partySize.js';
import { maybeMatchBased, validMinutes } from './matchLength.js';
import { netReason } from '../providers/errors.js';

/** 게임 하나 → 프롬프트 */
export function buildMatchPrompt(g) {
  const info = { name: g.originalTitle || g.title, year: g.firstYear ?? (g.releaseDate ? Number(String(g.releaseDate).slice(0, 4)) : null), modes: g.gameModes ?? [], genres: g.genresRaw ?? null, platforms: g.platformsRaw ?? null };
  return [
    'Is the video game below played in separate sessions/matches/rounds that end and restart (like a League of Legends match, a PUBG round, a Tekken match, an Overcooked level, a Mario Kart grand prix)?',
    'If so, about how many minutes does one typical match/session take with default settings? Give a range in whole minutes (minMinutes, maxMinutes).',
    'Return a JSON object {known, isMatch, minMinutes, maxMinutes}.',
    '- known: true only if you specifically know this exact game. If not, known=false and the rest null. Do not guess from the title or genre.',
    '- isMatch=false for story/open-world/MMO games without separate matches (minutes null).',
    '',
    JSON.stringify(info),
  ].join('\n');
}

/** 이 게임에 AI 한 판 시간을 물어볼 수 있는지 (IGDB 게임 중 멀티 모드가 있는 게임) */
export const canAskMatch = (g) => !g.isDemo && g.source === 'IGDB' && maybeMatchBased(g);

/** Gemini 답 → { known, match, min, max } (이상한 값은 '모름') */
export function readMatchAnswer(obj) {
  if (obj?.known !== true) return { known: false, match: null, min: null, max: null };
  if (obj.isMatch === false) return { known: true, match: false, min: null, max: null };
  const min = Number(obj.minMinutes);
  const max = obj.maxMinutes == null ? min : Number(obj.maxMinutes);
  return obj.isMatch === true && validMinutes(min, max) ? { known: true, match: true, min, max } : { known: false, match: null, min: null, max: null };
}

/**
 * @param {{ prepare: Function }} db
 * @param {{ apiKey?: string, model?: string, apiBase?: string, live?: boolean, dailyLimit?: number, timeoutMs?: number }} cfg
 */
export function createAiMatch(db, cfg = {}, { fetchImpl = globalThis.fetch, now = () => Date.now(), log = () => {} } = {}) {
  const enabled = Boolean(cfg.apiKey) && cfg.live !== false;
  const model = cfg.model || 'gemini-flash-lite-latest';
  const dailyLimit = cfg.dailyLimit ?? 300;
  const q = {
    get: db.prepare('SELECT known, is_match, min_minutes, max_minutes FROM ai_match WHERE game_id = ?'),
    put: db.prepare('INSERT OR IGNORE INTO ai_match (game_id, known, is_match, min_minutes, max_minutes, model, requested_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    today: db.prepare('SELECT COUNT(*) AS n FROM ai_match WHERE created_at >= ?'),
  };
  const inflight = new Map();

  /** 저장된 값: undefined(아직 안 물음) | null(모름·판 게임 아님) | { min, max } */
  async function cached(id) {
    const row = await q.get.get(id);
    if (!row) return undefined;
    return row.known && row.is_match && validMinutes(row.min_minutes, row.max_minutes) ? { min: row.min_minutes, max: row.max_minutes } : null;
  }

  async function callGemini(game) {
    let res;
    try {
      res = await fetchImpl(`${cfg.apiBase || GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: buildMatchPrompt(game) }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            responseSchema: {
              type: 'OBJECT',
              properties: {
                known: { type: 'BOOLEAN' },
                isMatch: { type: 'BOOLEAN', nullable: true },
                minMinutes: { type: 'INTEGER', nullable: true },
                maxMinutes: { type: 'INTEGER', nullable: true },
              },
              required: ['known', 'isMatch', 'minMinutes', 'maxMinutes'],
            },
          },
        }),
        signal: AbortSignal.timeout(cfg.timeoutMs ?? 15_000),
      });
    } catch (e) {
      throw Object.assign(new Error(`Gemini API에 연결할 수 없습니다 (${netReason(e, cfg.timeoutMs ?? 15_000)})`), { code: 'GEMINI_NETWORK' });
    }
    const body = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(`Gemini API 오류 (HTTP ${res.status})`), { code: res.status === 429 ? 'GEMINI_QUOTA' : 'GEMINI_HTTP' });
    const text = body?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') ?? '';
    try {
      return readMatchAnswer(JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')));
    } catch {
      throw Object.assign(new Error('Gemini 응답을 해석할 수 없습니다.'), { code: 'GEMINI_INVALID' });
    }
  }

  return {
    enabled,
    cached,
    /**
     * 저장된 값이 있으면 그것, 없으면 AI에게 물어 저장
     * @returns {Promise<{ match: { min: number, max: number }|null, status: 'cached'|'asked'|'off'|'limit'|'error' }>}
     */
    async ask(game, userId) {
      const hit = await cached(game.id);
      if (hit !== undefined) return { match: hit, status: 'cached' };
      if (!enabled) return { match: null, status: 'off' };
      if (inflight.has(game.id)) return inflight.get(game.id);
      const today = new Date(now()).toISOString().slice(0, 10);
      if ((await q.today.get(today)).n >= dailyLimit) return { match: null, status: 'limit' };
      const p = (async () => {
        const t0 = now();
        try {
          const a = await callGemini(game);
          await q.put.run(game.id, a.known ? 1 : 0, a.match ? 1 : 0, a.min, a.max, model, userId ?? null, new Date(now()).toISOString());
          log(`[ai-match] ${game.id} ${a.match ? `${a.min}~${a.max}분` : a.known ? '판 게임 아님' : '모름'} (${now() - t0}ms)`);
          return { match: a.match ? { min: a.min, max: a.max } : null, status: 'asked' };
        } catch (e) {
          log(`[ai-match] ${game.id} 실패: ${e.message}`);
          return { match: null, status: 'error' };
        } finally {
          inflight.delete(game.id);
        }
      })();
      inflight.set(game.id, p);
      return p;
    },
  };
}
