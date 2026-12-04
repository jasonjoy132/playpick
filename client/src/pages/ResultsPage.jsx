import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useDocumentTitle } from '../lib/useDocumentTitle.js';
import { useAsync } from '../lib/useAsync.js';
import { recall, remember, usePageState } from '../lib/pageMemory.js';
import { navigate, useLocation } from '../lib/router.jsx';
import { useFinder } from '../lib/finder.jsx';
import { criteriaFromSearch, criteriaToSearch, hasAnyCriteria } from '../lib/criteria.js';
import { criteriaLabels } from '../lib/format.js';
import { GameTile } from '../components/GameTile.jsx';
import { AutoMore } from '../components/AutoMore.jsx';
import { EmptyState, ErrorState, SkeletonGrid, Warnings } from '../components/Status.jsx';
import { RecFeedback } from '../components/RecFeedback.jsx';
import { track } from '../lib/track.js';

// 정렬 버튼 두 개: 평가 순·평점 순. 처음 누르면 많은/높은 순(↑), 고른 버튼을 다시 누르면 적은/낮은 순(↓)
// 고른 버튼은 전체 이름(평가 많은 순 등) + 화살표, 안 고른 버튼은 짧게. 기본은 평가 많은 순(주소에 order 없음)
const SORTS = [
  { key: 'count', label: '평가 순', desc: '평가 많은 순', asc: '평가 적은 순' },
  { key: 'rating', label: '평점 순', desc: '평점 높은 순', asc: '평점 낮은 순' },
];
const ORDERS = ['count', 'count_asc', 'rating', 'rating_asc'];
const ORDER_NOTE = {
  count: '평가 많은 순 · IGDB + PlayPick',
  count_asc: '평가 적은 순 · 평가 없는 게임은 맨 뒤',
  rating: '평점 높은 순 · 평가 50개 이상 먼저',
  rating_asc: '평점 낮은 순 · 평가 50개 이상 먼저',
};

function SortArrow({ up }) {
  return (
    <svg className={`sort-arrow${up ? ' is-up' : ''}`} width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3v10M4 9l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ResultsPage({ options }) {
  const { search } = useLocation();
  const { openFinder } = useFinder();
  const criteria = criteriaFromSearch(search);
  const order = ORDERS.find((o) => o === new URLSearchParams(search).get('order')) ?? 'count';
  const asc = order.endsWith('_asc');
  const sortKey = order.replace('_asc', '');
  const withOrder = (o) => (o === 'count' ? criteriaToSearch(criteria) : `${criteriaToSearch(criteria)}&order=${o}`);
  // 정렬도 주소에 남겨 뒤로 가기·상세에서 돌아올 때 그대로
  const qs = withOrder(order);
  const goOrder = (o) => navigate(`/results?${withOrder(o)}`, { replace: true });
  const { status, data, error, retry } = useAsync(
    () => (hasAnyCriteria(criteria) ? api.recommendations(qs) : Promise.resolve(null)),
    [qs],
    'results', // 뒤로 가기로 돌아오면 다시 받지 않음
  );
  useDocumentTitle('추천 게임 목록');

  if (!hasAnyCriteria(criteria)) {
    return <ErrorState title="선택된 조건이 없어요" error={{ message: '‘나만의 게임 찾기’에서 인원·플랫폼·장르를 선택해 주세요.' }} editCriteria={criteria} />;
  }

  return (
    <>
      <section className="page-head">
        <h1>추천 게임 목록</h1>
        <div className="criteria-summary" aria-label="선택한 조건">
          {criteriaLabels(criteria, options).map((l) => (
            <span key={l.key} className="criteria-pill">
              <b>{l.label}</b> {l.value}
            </span>
          ))}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => openFinder(criteria)} data-testid="edit-criteria">
            조건 변경
          </button>
        </div>
        <div className="tabs tabs-sub results-sort" role="tablist" aria-label="정렬">
          {SORTS.map((o) => {
            const on = sortKey === o.key;
            const low = on && asc; // 지금 적은/낮은 순
            const now = low ? o.asc : o.desc;
            return (
              <button
                key={o.key}
                type="button"
                role="tab"
                aria-selected={on}
                className={on ? 'is-on' : ''}
                aria-label={on ? now : o.desc}
                title={on ? `${now} · 다시 누르면 ${low ? o.desc : o.asc}` : o.desc}
                onClick={() => goOrder(on ? (asc ? o.key : `${o.key}_asc`) : o.key)}
              >
                {on ? now : o.label}
                {on && <SortArrow up={!low} />}
              </button>
            );
          })}
        </div>
      </section>

      {status === 'loading' && <SkeletonGrid message="조건에 맞는 게임을 찾는 중이에요…" />}
      {status === 'error' && <ErrorState error={error} onRetry={retry} editCriteria={criteria} />}
      {status === 'success' && <Results data={data} options={options} qs={qs} criteria={criteria} order={order} />}
    </>
  );
}

function Results({ data, options, qs, criteria, order }) {
  const { totalGames, warnings = [] } = data;
  // IGDB 전체 검색 + IGDB에 없는 게임위 게임을 한 목록으로(평가 수 합계 순, PlayPick 평가 없는 게관위 게임은 IGDB 뒤). '더 보기'는 섹션별로 서버에서 이어 받음
  // 더 불러온 목록·위치는 기록 항목에 저장 → 상세를 보고 뒤로 오면 떠나기 전 그대로
  const m = `results:${qs}`;
  const [full, setFull] = usePageState(`${m}:full`, data.fullMatches);
  const [partial, setPartial] = usePageState(`${m}:partial`, data.partialMatches);
  const [cursor, setCursor] = usePageState(`${m}:cursor`, () => ({ ...(data.next ?? {}), igdbDone: !!data.igdbDone }));
  const [more, setMore] = usePageState(`${m}:more`, () => ({ full: !!data.hasMoreFull, partial: !!data.hasMorePartial }));
  const [loading, setLoading] = useState(null);
  const [moreError, setMoreError] = useState(null);
  const [fullShown, setFullShown] = usePageState(`${m}:shown-full`, PAGE); // 모든 조건 일치 중 화면에 펼친 개수
  // 모든 조건 일치 정확한 개수: 목록을 먼저 보여 주고 서버가 따로 셈(500개까지, 넘으면 500+). 실패하면 IGDB 기준 '약 N'
  const needCount = () => (data.paged && (data.fullMatches.length > 0 || data.hasMoreFull) ? 'loading' : 'skip');
  const [exact, setExact] = usePageState(`${m}:count`, () => ({ status: needCount() }));
  useEffect(() => {
    if (exact.status !== 'loading') return undefined;
    let alive = true;
    api
      .recommendationsCount(qs)
      .then((r) => alive && setExact(r.count != null ? { status: 'done', count: r.count, plus: r.plus } : { status: 'none' }))
      .catch(() => alive && setExact({ status: 'none' }));
    return () => {
      alive = false;
    };
  }, [qs, exact.status]);
  useEffect(() => {
    if (recall(`${m}:data`) === data) return; // 뒤로 가기로 돌아온 같은 데이터면 저장해 둔 상태 그대로
    remember(`${m}:data`, data);
    // 익명 이용 기록(성과 분석): 새로 받은 추천 목록 한 번, '모든 조건 일치' 0개였는지
    track('results', { q: qs, zero: data.fullMatches.length === 0 && !data.hasMoreFull });
    setFull(data.fullMatches);
    setPartial(data.partialMatches);
    setCursor({ ...(data.next ?? {}), igdbDone: !!data.igdbDone });
    setMore({ full: !!data.hasMoreFull, partial: !!data.hasMorePartial });
    setMoreError(null);
    setFullShown(PAGE);
    setExact({ status: needCount() });
  }, [data]);

  const append = (cur, add) => {
    const seen = new Set(cur.map((x) => x.game.id));
    return [...cur, ...add.filter((x) => !seen.has(x.game.id))];
  };
  async function loadMore(section) {
    setLoading(section);
    setMoreError(null);
    try {
      const params = new URLSearchParams({ more: section, offset: cursor.offset ?? 0, goffset: cursor.goffset ?? 0 });
      if (cursor.igdbDone) params.set('igdbDone', '1');
      if (cursor.cut != null) params.set('cut', cursor.cut); // 앞 페이지까지 보여 준 점수(평가 수 합계) — PlayPick 평가 있는 게임을 제자리에 끼우는 데 씀
      const r = await api.recommendations(`${qs}&${params}`);
      // 게임위 게임은 판정 결과에 따라 두 섹션 어디로든 올 수 있어서 둘 다 이어 붙임
      setFull((cur) => append(cur, r.fullMatches));
      setPartial((cur) => append(cur, r.partialMatches));
      if (section === 'full') {
        setMore((m) => ({ ...m, full: !!r.hasMoreFull }));
        setCursor({ ...r.next, igdbDone: !!r.igdbDone });
      } else {
        setMore((m) => ({ ...m, partial: !!r.hasMorePartial }));
        setCursor((c) => ({ ...c, goffset: r.next.goffset }));
      }
    } catch (e) {
      setMoreError(e.message || '더 불러오지 못했어요.');
    } finally {
      setLoading(null);
    }
  }

  if (full.length + partial.length === 0 && !more.full && !more.partial)
    return (
      <>
        <Warnings warnings={warnings} />
        <EmptyState criteria={criteria} />
        <RecFeedback qs={qs} />
      </>
    );
  const remote = (section) =>
    data.paged ? { hasMore: more[section], loading: loading === section, error: loading ? null : moreError, onMore: () => loadMore(section) } : null;
  const n = data.totalFull;
  // '일부 조건 일치'는 모든 조건 일치를 끝까지 다 본 뒤에만 '비슷한 게임'으로 이어서 보여 줌
  // (결과가 많으면 끝에 닿지 않아 묻히지 않고, 적으면 다 본 뒤 자연스럽게 더 볼 수 있음). 0개면 바로 보여 줌
  const noFull = full.length === 0 && !more.full;
  // 서버에서 이어 받는 목록(paged)은 받은 만큼 다 보여 주므로, 더 받을 게 없으면 다 본 것
  const fullDone = !more.full && (data.paged || full.length <= fullShown);
  const showSimilar = fullDone && (partial.length > 0 || more.partial);
  // 개수는 처음부터 정해진 숫자만: 끝까지 받기 전에는 '더 보기'로 늘어나는 숫자를 보여 주지 않음
  const similarCount = more.partial ? '' : ` ${partial.length.toLocaleString('ko-KR')}개`;
  // 개수 글자: 끝까지 다 받았으면 그 수 · 서버가 센 정확한 수(500+) · 세는 중 · 못 세면 IGDB 기준 '약 N' / '여러 개'
  const fullCount = !data.paged || !more.full
    ? { text: full.length.toLocaleString('ko-KR') }
    : exact.status === 'done'
      ? { text: exact.plus ? `${exact.count.toLocaleString('ko-KR')}+` : exact.count.toLocaleString('ko-KR') }
      : exact.status === 'loading'
        ? { text: null, counting: true }
        : { text: n != null ? `약 ${n.toLocaleString('ko-KR')}` : null };
  return (
    <div className="results">
      <Warnings warnings={warnings} />
      <p className="result-count" data-testid="result-count">
        {noFull ? (
          <>
            모든 조건에 맞는 게임은 없어요. 일부 조건에 맞는 <b>비슷한 게임{similarCount}</b>을 보여 드려요.
          </>
        ) : data.paged ? (
          <>
            IGDB와 게임물관리위원회 전체에서 찾았어요. 모든 조건에 맞는 게임{' '}
            <b data-testid="full-count">{fullCount.counting ? '세는 중…' : fullCount.text != null ? `${fullCount.text}개` : '여러 개'}</b>({ORDER_NOTE[order]}).
          </>
        ) : (
          <>
            전체 {totalGames}개 게임 중 <b>{full.length}개</b>가 모든 조건에 일치해요.
          </>
        )}
      </p>
      {/* 목록은 스크롤하면 계속 불러와서 맨 아래엔 닿기 어려움 → 개수 안내 바로 아래 한 줄 */}
      <RecFeedback qs={qs} />
      {!noFull && (
        <ResultSection
          id="full" title="모든 조건 일치" desc="선택한 조건을 모두 만족하는 게임" items={full}
          totalText={fullCount.text}
          options={options} qs={qs} remote={remote('full')}
          shown={fullShown} setShown={setFullShown}
        />
      )}
      {showSimilar && (
        <ResultSection
          id="partial" title="비슷한 게임"
          desc={`${noFull ? '' : '모든 조건 일치 게임을 다 봤어요. '}일부 조건만 맞는 게임이에요 · ✓ 일치 · ✕ 불일치 · ? 정보 없음`}
          items={partial} totalText={more.partial ? null : partial.length.toLocaleString('ko-KR')}
          options={options} qs={qs} remote={remote('partial')} memo={`${m}:shown-partial`}
        />
      )}
    </div>
  );
}

const PAGE = 24;

function ResultSection({ id, title, desc, items, totalText, options, qs, emptyText, remote, maxAuto = Infinity, shown: shownProp, setShown: setShownProp, memo }) {
  const [ownShown, setOwnShown] = usePageState(memo ?? 'results:shown', PAGE);
  // 펼친 개수를 부모가 알아야 하면(모든 조건 일치를 다 봤는지) 부모 상태를 씀
  const shown = shownProp ?? ownShown;
  const setShown = setShownProp ?? setOwnShown;
  return (
    <section className="result-section" aria-labelledby={`sec-${id}`} data-testid={`section-${id}`}>
      <header className="section-head">
        <h2 id={`sec-${id}`}>
          {title}{' '}
          {/* 정해진 개수만(N · 500+ · 약 N). 끝까지 받기 전에 모르는 개수는 '더 보기'로 늘어나는 숫자 대신 비워 둠 */}
          {(totalText != null || !remote) && (
            <span className="count" data-testid={`count-${id}`}>
              {totalText ?? items.length.toLocaleString('ko-KR')}
            </span>
          )}
        </h2>
        <p className="muted">{desc}</p>
      </header>
      {items.length === 0 && !remote?.hasMore ? (
        <p className="section-empty">{emptyText}</p>
      ) : (
        <>
          <div className="card-grid">
            {/* 서버에서 이어 받는 목록은 받은 게임을 한 번에 다 보여 줌(24개씩 나눠 펼치면 찔끔찔끔 보임) */}
            {(remote ? items : items.slice(0, shown)).map(({ game, evaluation }) => (
              <GameTile key={game.id} game={game} evaluation={evaluation} options={options} search={qs} />
            ))}
          </div>
          {remote ? (
            remote.hasMore ? (
              <AutoMore
                onMore={remote.onMore} ahead={1200}
                busy={remote.loading} error={remote.error} watch={items.length} maxAuto={maxAuto} testid={`more-${id}`}
              >
                더 보기
              </AutoMore>
            ) : null
          ) : items.length > shown && (
            <AutoMore onMore={() => setShown((n) => n + PAGE)} watch={shown} maxAuto={maxAuto} testid={`more-${id}`}>
              더 보기 ({shown} / {items.length})
            </AutoMore>
          )}
        </>
      )}
    </section>
  );
}

