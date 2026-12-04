// 정렬 버튼 두 개(추천 목록·검색 결과 같이 씀): 평가 순·평점 순
// 처음 누르면 많은/높은 순(↑), 고른 버튼을 다시 누르면 적은/낮은 순(↓). 고른 버튼은 전체 이름 + 화살표, 안 고른 버튼은 짧게
// 기본은 평가 많은 순(count) — 주소에 order 를 남기지 않음
const SORTS = [
  { key: 'count', label: '평가 순', desc: '평가 많은 순', asc: '평가 적은 순' },
  { key: 'rating', label: '평점 순', desc: '평점 높은 순', asc: '평점 낮은 순' },
];
export const ORDERS = ['count', 'count_asc', 'rating', 'rating_asc'];

/** 주소의 order 값 → 알려진 정렬(모르면 기본 평가 많은 순) */
export const orderFrom = (search) => ORDERS.find((o) => o === new URLSearchParams(search).get('order')) ?? 'count';

function SortArrow({ up }) {
  return (
    <svg className={`sort-arrow${up ? ' is-up' : ''}`} width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3v10M4 9l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function SortTabs({ order, onChange }) {
  const asc = order.endsWith('_asc');
  const sortKey = order.replace('_asc', '');
  return (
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
            onClick={() => onChange(on ? (asc ? o.key : `${o.key}_asc`) : o.key)}
          >
            {on ? now : o.label}
            {on && <SortArrow up={!low} />}
          </button>
        );
      })}
    </div>
  );
}
