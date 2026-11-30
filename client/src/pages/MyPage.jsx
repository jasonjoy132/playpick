import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useDocumentTitle } from '../lib/useDocumentTitle.js';
import { useAsync } from '../lib/useAsync.js';
import { usePageState } from '../lib/pageMemory.js';
import { useAuth } from '../lib/auth.jsx';
import { Link, navigate, useLocation } from '../lib/router.jsx';
import { toAvatarDataUrl } from '../lib/image.js';
import { Avatar } from '../components/Avatar.jsx';
import { BadgeIcon, NameBadge, UserBadge } from '../components/Badge.jsx';
import { BadgePicker } from '../components/BadgePicker.jsx';
import { Cover } from '../components/Cover.jsx';
import { EditedList } from '../components/AdminEdit.jsx';
import { ImpactCard, ImpactLine } from '../components/Contributors.jsx';
import { RatingBadge, StarsDisplay } from '../components/Stars.jsx';
import { ErrorState, Loading } from '../components/Status.jsx';
import { PROVIDER_LABEL, ProviderMark, oauthErrorText, oauthStartUrl } from '../components/SocialLogin.jsx';

const MENU = [
  { group: '내 정보', items: [['profile', '프로필 설정'], ['accounts', '연결된 계정'], ['password', '비밀번호 변경'], ['delete', '회원 탈퇴']] },
  { group: '게임', items: [['wishlist', '찜 목록'], ['reviews', '내 리뷰']], extra: [['/for-you', '나를 위한 추천']] },
  { group: '활동', items: [['recent', '최근 본 게임'], ['submissions', '내 제보'], ['badges', '뱃지·칭호']] },
];
const TITLES = Object.fromEntries(MENU.flatMap((m) => m.items));
const fmtDate = (iso) => new Date(iso).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' });
const fmtTime = (iso) => new Date(iso).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function MyPage({ section = 'profile', options }) {
  const { user, ready, refreshUser } = useAuth();
  // 마이페이지를 열면 내 정보를 다시 받아 그사이 승인된 제보로 얻은 새 칭호를 알림
  useEffect(() => {
    if (user) refreshUser();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, user?.id]);
  useDocumentTitle(TITLES[section] ? `마이페이지 · ${TITLES[section]}` : '마이페이지');
  if (!ready) return <Loading />;
  if (!user) {
    return (
      <div className="state">
        <h1>로그인이 필요해요</h1>
        <p className="muted">마이페이지는 로그인한 뒤 볼 수 있어요.</p>
        <Link to={`/login?next=${encodeURIComponent(`/mypage/${section}`)}`} className="btn btn-gold">
          로그인
        </Link>
      </div>
    );
  }
  if (!TITLES[section]) section = 'profile';
  const content = {
    profile: <ProfileSection />,
    accounts: <AccountsSection />,
    password: <PasswordSection />,
    delete: <DeleteAccountSection />,
    wishlist: <WishlistSection options={options} />,
    reviews: <ReviewsSection />,
    recent: <RecentSection />,
    submissions: <SubmissionsSection />,
    badges: <BadgesSection />,
  }[section];

  return (
    <div className="mypage">
      <aside className="mypage-nav" aria-label="마이페이지 메뉴">
        <div className="mypage-user">
          <Avatar user={user} size="lg" />
          <div>
            <p className="mypage-name">
              <NameBadge badge={user.badge} size="md" />
              {user.nickname}님
            </p>
            <p className="muted small">{user.hasPassword === false ? user.email : user.loginId}</p>
          </div>
        </div>
        {MENU.map((m) => (
          <nav key={m.group} aria-label={m.group}>
            <p className="mypage-group">{m.group}</p>
            {m.items.map(([key, label]) => (
              <Link key={key} to={`/mypage/${key}`} className={`${key === section ? 'is-active' : ''}${key === 'delete' ? ' mypage-danger' : ''}`} aria-current={key === section ? 'page' : undefined}>
                {label}
              </Link>
            ))}
            {m.extra?.map(([to, label]) => (
              <Link key={to} to={to} data-testid="mypage-for-you">
                {label}
              </Link>
            ))}
          </nav>
        ))}
      </aside>
      <section className="mypage-body" aria-labelledby="mypage-title" data-testid={`mypage-${section}`}>
        <h1 id="mypage-title">{TITLES[section]}</h1>
        {content}
      </section>
    </div>
  );
}

function Notice({ state }) {
  if (state?.error) return <p className="form-error" role="alert">{state.error}</p>;
  if (state?.ok) return <p className="form-success" role="status">{state.ok}</p>;
  return null;
}

/** 이메일 인증 상태 + 인증 메일 보내기 */
function EmailVerify() {
  const { user } = useAuth();
  const [state, setState] = useState(null);
  if (user.emailVerified) return <span className="email-ok" data-testid="email-verified">· 인증됨</span>;
  const send = async () => {
    setState({ busy: true });
    try {
      await api.sendVerifyEmail();
      setState({ ok: '인증 메일을 보냈어요. 메일함(스팸함 포함)에서 링크를 눌러 주세요.' });
    } catch (err) {
      setState({ error: err.message });
    }
  };
  return (
    <span className="email-verify" data-testid="email-unverified">
      <span className="muted"> · 인증 안 됨</span>{' '}
      <button type="button" className="btn btn-ghost btn-sm" onClick={send} disabled={state?.busy || Boolean(state?.ok)}>
        인증 메일 보내기
      </button>
      {user.adminPending && <span className="field-note">관리자 이메일이에요. 인증해야 관리자 기능을 쓸 수 있어요.</span>}
      <Notice state={state} />
    </span>
  );
}

function ProfileSection() {
  const { user, setUser } = useAuth();
  const [nickname, setNickname] = useState(user.nickname);
  const [nickState, setNickState] = useState(null);
  const [imgState, setImgState] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const saveNick = async (e) => {
    e.preventDefault();
    setBusy(true);
    setNickState(null);
    try {
      const r = await api.updateProfile({ nickname: nickname.trim() });
      setUser(r.user);
      setNickState({ ok: '닉네임을 바꿨어요.' });
    } catch (err) {
      setNickState({ error: err.message });
    } finally {
      setBusy(false);
    }
  };
  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setImgState(null);
    try {
      const r = await api.setAvatar(await toAvatarDataUrl(file));
      setUser(r.user);
      setImgState({ ok: '프로필 이미지를 바꿨어요.' });
    } catch (err) {
      setImgState({ error: err.message });
    } finally {
      setBusy(false);
    }
  };
  const removeImg = async () => {
    setBusy(true);
    setImgState(null);
    try {
      setUser((await api.removeAvatar()).user);
      setImgState({ ok: '기본 이미지로 바꿨어요.' });
    } catch (err) {
      setImgState({ error: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mypage-cards">
      <div className="panel">
        <h2>프로필 이미지</h2>
        <div className="avatar-edit">
          <Avatar user={user} size="xl" />
          <div className="avatar-actions">
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={pick} hidden data-testid="avatar-input" />
            <button type="button" className="btn btn-primary" onClick={() => fileRef.current?.click()} disabled={busy}>
              이미지 선택
            </button>
            {user.avatarUrl && (
              <button type="button" className="btn btn-ghost" onClick={removeImg} disabled={busy}>
                기본 이미지로
              </button>
            )}
            <p className="muted small">정사각형으로 잘라 256×256 크기로 저장돼요. 리뷰에 닉네임과 함께 표시됩니다.</p>
          </div>
        </div>
        <Notice state={imgState} />
      </div>
      <form className="panel auth-form" onSubmit={saveNick}>
        <h2>닉네임</h2>
        <div className="form-field">
          <label htmlFor="f-nick">닉네임</label>
          <input id="f-nick" value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={12} />
          <p className="field-note">한글·영문·숫자·밑줄 2~12자. 리뷰에 표시돼요.</p>
        </div>
        <Notice state={nickState} />
        <button type="submit" className="btn btn-primary" disabled={busy || nickname.trim() === user.nickname}>
          닉네임 저장
        </button>
        <dl className="info-table compact">
          <div>
            <dt>아이디</dt>
            <dd>{user.hasPassword === false ? <span className="muted">없음 — 연결된 계정으로 로그인해요</span> : user.loginId}</dd>
          </div>
          <div>
            <dt>이메일</dt>
            <dd>
              {user.email} <EmailVerify />
            </dd>
          </div>
          <div>
            <dt>가입일</dt>
            <dd>{fmtDate(user.createdAt)}</dd>
          </div>
        </dl>
      </form>
    </div>
  );
}

function PasswordSection() {
  const { user, refreshUser } = useAuth();
  const making = user.hasPassword === false; // 소셜로만 가입: 현재 비밀번호 없이 처음 만들기
  const [f, setF] = useState({ current: '', next: '', next2: '' });
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    if (f.next !== f.next2) return setState({ error: '새 비밀번호 확인이 일치하지 않습니다.' });
    setBusy(true);
    setState(null);
    try {
      await api.changePassword({ currentPassword: making ? undefined : f.current, newPassword: f.next });
      setF({ current: '', next: '', next2: '' });
      setState({ ok: making ? `비밀번호를 만들었어요. 이제 아이디 ${user.loginId}로도 로그인할 수 있어요.` : '비밀번호를 바꿨어요. 다른 기기에서는 로그아웃되었어요.' });
      if (making) refreshUser();
    } catch (err) {
      setState({ error: err.message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="panel auth-form narrow" onSubmit={submit} noValidate>
      {making ? (
        <p className="form-note muted" data-testid="password-making">
          지금은 연결된 계정으로만 로그인해요. 비밀번호를 만들면 아이디 <b>{user.loginId}</b>와 비밀번호로도 로그인할 수 있어요.
        </p>
      ) : (
        <div className="form-field">
          <label htmlFor="f-cur">현재 비밀번호</label>
          <input id="f-cur" type="password" value={f.current} onChange={set('current')} autoComplete="current-password" maxLength={64} />
        </div>
      )}
      <div className="form-field">
        <label htmlFor="f-new">새 비밀번호</label>
        <input id="f-new" type="password" value={f.next} onChange={set('next')} autoComplete="new-password" maxLength={64} />
        <p className="field-note">영문과 숫자를 포함해 8자 이상</p>
      </div>
      <div className="form-field">
        <label htmlFor="f-new2">새 비밀번호 확인</label>
        <input id="f-new2" type="password" value={f.next2} onChange={set('next2')} autoComplete="new-password" maxLength={64} />
      </div>
      <Notice state={state} />
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {making ? '비밀번호 만들기' : '비밀번호 변경'}
      </button>
    </form>
  );
}

/** 연결된 계정: Google·Discord 연결하기·끊기 */
function AccountsSection() {
  const { search } = useLocation();
  const qs = new URLSearchParams(search);
  const [nonce, setNonce] = useState(0);
  const info = useAsync(() => api.identities(), [nonce]);
  const [state, setState] = useState(() =>
    qs.get('oauthError') ? { error: oauthErrorText(qs.get('oauthError'), qs.get('provider')) } : qs.get('linked') ? { ok: `${PROVIDER_LABEL[qs.get('linked')] ?? ''} 계정을 연결했어요. 이제 이 계정으로도 로그인할 수 있어요.` } : null,
  );
  const [busy, setBusy] = useState(null);
  if (info.status === 'loading') return <Loading />;
  if (info.status === 'error') return <ErrorState error={info.error} onRetry={() => setNonce((n) => n + 1)} />;
  const { items, providers, hasPassword } = info.data;
  const all = [...new Set([...providers, ...items.map((x) => x.provider)])];
  const unlink = async (p) => {
    if (!window.confirm(`${PROVIDER_LABEL[p]} 계정 연결을 끊을까요? 이 계정으로는 더 이상 로그인할 수 없어요.`)) return;
    setBusy(p);
    setState(null);
    try {
      await api.unlinkIdentity(p);
      setState({ ok: `${PROVIDER_LABEL[p]} 계정 연결을 끊었어요.` });
      setNonce((n) => n + 1);
    } catch (err) {
      setState({ error: err.message });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="panel" data-testid="accounts">
      <p className="muted">연결한 계정으로 아이디·비밀번호 없이 로그인할 수 있어요. 받는 정보는 이메일·이름·계정 번호뿐이에요.</p>
      <Notice state={state} />
      {all.length === 0 && <p className="muted">지금은 연결할 수 있는 계정이 없어요.</p>}
      <ul className="identity-list">
        {all.map((p) => {
          const linked = items.find((x) => x.provider === p);
          const last = linked && !hasPassword && items.length <= 1;
          return (
            <li key={p} className="identity-row" data-testid={`identity-${p}`}>
              <span className={`identity-mark social-${p}`}>
                <ProviderMark provider={p} size={20} />
              </span>
              <div className="identity-info">
                <b>{PROVIDER_LABEL[p]}</b>
                <span className="muted small">{linked ? `${linked.email ?? ''} · ${fmtDate(linked.linkedAt)} 연결` : '연결 안 됨'}</span>
              </div>
              {linked ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => unlink(p)} disabled={busy === p || last} title={last ? '로그인할 방법이 하나뿐이라 끊을 수 없어요' : undefined}>
                  연결 끊기
                </button>
              ) : providers.includes(p) ? (
                <a className="btn btn-primary btn-sm" href={oauthStartUrl(p, { mode: 'link' })}>
                  연결하기
                </a>
              ) : null}
            </li>
          );
        })}
      </ul>
      {!hasPassword && items.length <= 1 && (
        <p className="muted small">
          로그인할 방법이 하나뿐이라 끊을 수 없어요. <Link to="/mypage/password">비밀번호를 만들거나</Link> 다른 계정을 연결하면 끊을 수 있어요.
        </p>
      )}
    </div>
  );
}

/** 회원 탈퇴: 지워지는 것·남는 것 안내 → 비밀번호 + '탈퇴' 입력 → 삭제 후 홈으로 */
function DeleteAccountSection() {
  const { user, logout, wishCount } = useAuth();
  const noPassword = user.hasPassword === false;
  const counts = useAsync(async () => {
    const [rv, s, im, rp] = await Promise.all([api.myReviews(), api.mySubmissions(), api.myImageSubmissions(), api.myReports()]);
    const pending = [...s.items, ...im.items, ...rp.items].filter((x) => x.status === 'pending').length;
    return { reviews: rv.items.length, pending };
  }, []);
  const [f, setF] = useState({ password: '', confirm: '' });
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const ready = (noPassword || f.password.length > 0) && f.confirm.trim() === '탈퇴';
  const n = (v) => (v == null ? '' : ` ${v}개`);
  const submit = async (e) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setState(null);
    try {
      await api.deleteAccount({ password: noPassword ? undefined : f.password, confirm: f.confirm.trim() });
      try {
        sessionStorage.setItem('pp-bye', '1');
      } catch {
        /* 안내만 못 보여 줌 */
      }
      await logout().catch(() => {});
      navigate('/', { replace: true });
    } catch (err) {
      setState({ error: err.message });
      setBusy(false);
    }
  };
  return (
    <div className="withdraw" data-testid="withdraw">
      <div className="withdraw-warn" role="note">
        <b>탈퇴하면 되돌릴 수 없어요.</b> 같은 아이디·이메일로 다시 가입할 수는 있지만, 지운 기록은 돌아오지 않아요.
      </div>
      <div className="withdraw-lists">
        <div className="panel">
          <h2 className="withdraw-h">바로 지워져요</h2>
          <ul>
            <li>계정(아이디·이메일·닉네임·프로필 사진)과 로그인 기록, 연결된 Google·Discord 계정 정보</li>
            <li>찜 목록{n(wishCount)}</li>
            <li>별점·리뷰{n(counts.data?.reviews)} — 게임 평점도 다시 계산돼요</li>
            <li>검토 중인 제보{n(counts.data?.pending)}</li>
            <li>최근 본 게임, 알림, 칭호</li>
          </ul>
        </div>
        <div className="panel">
          <h2 className="withdraw-h">작성자 없이 남아요</h2>
          <ul>
            <li>관리자가 승인한 게임·표지 사진·정보 수정·서비스 종료 제보 — 이미 게임 정보가 되어 '(탈퇴한 회원)'으로 표시돼요</li>
            <li>거절된 제보와 리뷰 신고 기록(누가 했는지는 지워져요)</li>
          </ul>
        </div>
      </div>
      <form className="panel auth-form narrow" onSubmit={submit} noValidate>
        {!noPassword && (
          <div className="form-field">
            <label htmlFor="w-pw">비밀번호</label>
            <input id="w-pw" type="password" value={f.password} onChange={set('password')} autoComplete="current-password" maxLength={64} />
          </div>
        )}
        <div className="form-field">
          <label htmlFor="w-confirm">확인을 위해 <b>탈퇴</b>라고 입력해 주세요</label>
          <input id="w-confirm" value={f.confirm} onChange={set('confirm')} autoComplete="off" maxLength={10} placeholder="탈퇴" />
        </div>
        <Notice state={state} />
        <button type="submit" className="btn btn-danger" disabled={busy || !ready} data-testid="confirm-withdraw">
          {busy ? '지우는 중…' : '회원 탈퇴'}
        </button>
      </form>
    </div>
  );
}

function GameRow({ gameId, title, imageUrl, isDemo, children, meta }) {
  return (
    <li className="game-row" data-testid="game-row">
      <Link to={`/games/${encodeURIComponent(gameId)}`} className="game-row-cover" tabIndex={-1} aria-hidden="true">
        <Cover game={{ id: gameId, title, imageUrl }} />
      </Link>
      <div className="game-row-body">
        <Link to={`/games/${encodeURIComponent(gameId)}`} className="game-row-title">
          {title}
        </Link>
        {isDemo && <span className="pill pill-demo">데모</span>}
        {meta}
      </div>
      <div className="game-row-actions">{children}</div>
    </li>
  );
}

export function WishlistSection({ options }) {
  const { refreshWishCount } = useAuth();
  const { status, data, error, retry } = useAsync(() => api.wishlist(), [], 'my-wishlist');
  // 뒤로 가기로 돌아와도 지운 게임이 다시 보이지 않게 지운 목록도 같은 기록 항목에 저장
  const [removed, setRemoved] = usePageState('my-wishlist:removed', () => new Set());
  if (status === 'loading') return <Loading message="찜 목록을 불러오는 중이에요…" />;
  if (status === 'error') return <ErrorState error={error} onRetry={retry} />;
  const items = data.items.filter((i) => !removed.has(i.gameId));
  const remove = async (id) => {
    await api.unwish(id);
    setRemoved((s) => new Set([...s, id]));
    refreshWishCount();
  };
  const label = (v) => options?.platforms.find((o) => o.value === v)?.label || v;
  if (!items.length) return <Empty title="아직 찜한 게임이 없어요" desc="게임 카드나 상세 화면의 ♡ 버튼을 눌러 찜해 보세요." testid="wishlist-empty" />;
  return (
    <>
      <p className="muted">{items.length}개 게임</p>
      <ul className="game-rows" data-testid="wishlist">
        {items.map((w) => (
          <GameRow
            key={w.gameId}
            {...w}
            meta={
              <p className="muted small">
                {w.platforms?.map(label).join(', ') || '플랫폼 정보 없음'} · {fmtDate(w.addedAt)}에 찜함 · <RatingBadge rating={w.userRating} />
              </p>
            }
          >
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(w.gameId)}>
              찜 해제
            </button>
          </GameRow>
        ))}
      </ul>
    </>
  );
}

function ReviewsSection() {
  const { status, data, error, retry } = useAsync(() => api.myReviews(), [], 'my-reviews');
  const [removed, setRemoved] = usePageState('my-reviews:removed', () => new Set());
  const [err, setErr] = useState(null);
  if (status === 'loading') return <Loading message="리뷰 내역을 불러오는 중이에요…" />;
  if (status === 'error') return <ErrorState error={error} onRetry={retry} />;
  const items = data.items.filter((r) => !removed.has(r.gameId));
  const remove = async (r) => {
    if (!window.confirm(`‘${r.title}’ 리뷰를 삭제할까요? 삭제한 리뷰는 되돌릴 수 없어요.`)) return;
    try {
      await api.deleteReview(r.gameId);
      setRemoved((s) => new Set([...s, r.gameId]));
    } catch (e) {
      setErr(e.message);
    }
  };
  if (!items.length) return <Empty title="아직 남긴 리뷰가 없어요" desc="게임 상세 화면에서 별점과 리뷰를 남길 수 있어요." testid="reviews-empty" />;
  return (
    <>
      <p className="muted">
        {items.length}개 리뷰 · 리뷰는 수정할 수 없고, 삭제한 뒤 다시 작성할 수 있어요.
      </p>
      {err && <p className="form-error">{err}</p>}
      <ul className="game-rows" data-testid="my-reviews">
        {items.map((r) => (
          <GameRow
            key={r.id}
            gameId={r.gameId}
            title={r.title}
            imageUrl={r.imageUrl}
            meta={
              <>
                <p className="review-meta">
                  <StarsDisplay value={r.rating} size="sm" /> <span className="muted small">{fmtDate(r.createdAt)}</span>{r.hidden && <span className="pill pill-warn" title="신고가 접수돼 관리자가 숨긴 리뷰예요. 다른 회원에게 보이지 않아요.">숨김</span>}
                </p>
                {r.content ? <p className="review-body">{r.content}</p> : <p className="muted small">(별점만 남김)</p>}
              </>
            }
          >
            <button type="button" className="btn btn-ghost btn-sm danger" onClick={() => remove(r)}>
              삭제
            </button>
          </GameRow>
        ))}
      </ul>
    </>
  );
}

function RecentSection() {
  const { status, data, error, retry } = useAsync(() => api.recent(), [], 'my-recent');
  const [items, setItems] = usePageState('my-recent:items', null);
  if (status === 'loading') return <Loading message="최근 본 게임을 불러오는 중이에요…" />;
  if (status === 'error') return <ErrorState error={error} onRetry={retry} />;
  const list = items ?? data.items;
  const remove = async (id) => setItems((await api.removeRecent(id)).items);
  const clear = async () => {
    if (window.confirm('최근 본 게임 기록을 모두 지울까요?')) setItems((await api.clearRecent()).items);
  };
  if (!list.length) return <Empty title="최근 본 게임이 없어요" desc="게임 상세 화면을 열면 여기에 기록돼요. (최근 30개)" testid="recent-empty" />;
  return (
    <>
      <div className="section-tools">
        <p className="muted">최근 상세 정보를 본 게임 {list.length}개 (최대 30개 저장)</p>
        <button type="button" className="btn btn-ghost btn-sm" onClick={clear}>
          전체 기록 지우기
        </button>
      </div>
      <ul className="game-rows" data-testid="recent">
        {list.map((r) => (
          <GameRow key={r.gameId} {...r} meta={<p className="muted small">{fmtTime(r.viewedAt)}에 봄</p>}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(r.gameId)} aria-label={`${r.title} 기록 삭제`}>
              기록 삭제
            </button>
          </GameRow>
        ))}
      </ul>
    </>
  );
}

const STATUS = {
  pending: ['검토 중', 'pill-wait'],
  approved: ['승인됨', 'pill-ok'],
  rejected: ['거절됨', 'pill-no'],
};

/** 내 제보: 게임·표지 사진·서비스 종료·정보 수정 제보를 한 목록으로 (요약 → 거르기 → 카드) */
const SUB_TYPES = [
  ['game', '게임'],
  ['image', '표지 사진'],
  ['ended', '서비스 종료'],
  ['fix', '정보 수정'],
];
const TYPE_NAME = Object.fromEntries(SUB_TYPES);
const TYPE_ICON = { game: '🎮', image: '🖼', ended: '⛔', fix: '✏️' };
const fmtShort = (iso) => new Date(iso).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
const fixText = (f = {}) =>
  [f.players && `추천 인원 ${f.players.min}~${f.players.max}명`, f.hours && `플레이 시간 ${f.hours}시간`, f.match && `한 판 ${f.match.min === f.match.max ? f.match.min : `${f.match.min}~${f.match.max}`}분`, f.storeUrl && '구매처'].filter(Boolean).join(' · ');

/** 정보 수정 제보 한 칸 → 짧은 문구 (긴 값은 이름만) */
const lineText = (l) => ({ storeUrl: '구매처', summary: '소개', removeStores: '구매처 빼기' })[l.field] ?? `${l.label} ${l.value}`;

/** 세 API 결과 → 같은 모양의 항목 (최신순) */
function toSubItems([games, images, reportsList]) {
  const base = (s) => ({ id: s.id, status: s.status, createdAt: s.createdAt, reviewedAt: s.reviewedAt, rejectReason: s.rejectReason, edited: s.edited ?? [] });
  return [
    ...games.items.map((s) => ({
      ...base(s),
      key: `g${s.id}`,
      type: 'game',
      title: s.title,
      gameId: s.gameId ?? null,
      link: s.gameId ? `/games/${s.gameId}` : null,
      imageUrl: s.imageUrl,
      what: [s.releaseYear && `${s.releaseYear}년`, s.publisher].filter(Boolean).join(' · ') || '새 게임 추가',
      done: '플레이픽에 게임이 추가됐어요. 고마워요!',
      testid: 'submission-row',
      cancel: () => api.cancelSubmission(s.id),
    })),
    ...images.items.map((s) => ({
      ...base(s),
      key: `p${s.id}`,
      type: 'image',
      gameId: s.gameId,
      title: s.gameTitle,
      link: `/games/${s.gameId}`,
      imageUrl: s.imageUrl,
      what: '게임 표지 사진',
      done: '게임 카드와 상세 화면에 표지로 나와요. 고마워요!',
      testid: 'image-submission-row',
      cancel: () => api.cancelImageSubmission(s.id),
    })),
    ...reportsList.items.map((s) => ({
      ...base(s),
      key: `r${s.id}`,
      type: s.kind === 'ended' ? 'ended' : 'fix',
      gameId: s.kind === 'ended' ? null : s.gameId,
      title: s.gameTitle,
      link: `/games/${s.gameId}`,
      imageUrl: null,
      what: s.kind === 'ended' ? '서비스가 종료된 게임이에요' : (s.lines?.length ? s.lines.map(lineText).join(' · ') : fixText(s.fix)) || '게임 정보 수정',
      done: s.kind === 'ended' ? '목록에서 내려졌어요. 고마워요!' : '게임 정보에 반영됐어요. 고마워요!',
      testid: 'report-row',
      cancel: () => api.cancelReport(s.id),
    })),
  ].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

const SUB_STATES = [
  ['pending', '검토 중', 'wait'],
  ['approved', '승인', 'ok'],
  ['rejected', '거절', 'no'],
];

function SubGuide() {
  return (
    <aside className="sub-guide" aria-label="제보하는 방법">
      <div>
        <b>플레이픽을 같이 채워 주세요</b>
        <ul>
          <li>
            <span>게임</span> 플레이픽에 없는 게임 → ‘게임 제보하기’
          </li>
          <li>
            <span>표지 사진</span> 사진 없는 게임의 상세 화면 → ‘표지 사진 제보’
          </li>
          <li>
            <span>종료·정보 수정</span> 게임 상세 오른쪽 → ‘정보가 틀렸나요?’
          </li>
        </ul>
      </div>
      <Link to="/submit" className="btn btn-gold btn-sm">
        게임 제보하기
      </Link>
    </aside>
  );
}

function SubmissionsSection() {
  const { status, data, error, retry } = useAsync(() => Promise.all([api.mySubmissions(), api.myImageSubmissions(), api.myReports(), api.myImpact().catch(() => null)]), []);
  const [type, setType] = useState('');
  const [state, setState] = useState('');
  const [err, setErr] = useState(null);
  if (status === 'loading') return <Loading message="제보 내역을 불러오는 중이에요…" />;
  if (status === 'error') return <ErrorState error={error} onRetry={retry} />;
  const all = toSubItems(data);
  const impact = data[3];
  const impactOf = new Map((impact?.items ?? []).map((x) => [x.gameId, x]));
  const cancel = async (s) => {
    if (!window.confirm(`‘${s.title}’ ${TYPE_NAME[s.type]} 제보를 취소할까요?`)) return;
    try {
      setErr(null);
      await s.cancel();
      retry();
    } catch (e) {
      setErr(e.message);
    }
  };
  if (!all.length)
    return (
      <>
        <div className="state" data-testid="submissions-empty">
          <h2>아직 제보한 내역이 없어요</h2>
          <p className="muted">관리자가 확인해 승인하면 플레이픽에 반영돼요. 승인·거절되면 알림으로 알려 드려요.</p>
        </div>
        <SubGuide />
      </>
    );
  const ofType = all.filter((s) => !type || s.type === type);
  const items = ofType.filter((s) => !state || s.status === state);
  const reset = () => {
    setType('');
    setState('');
  };
  return (
    <>
      <ImpactCard impact={impact} />
      <div className="sub-summary" role="group" aria-label="처리 상태로 거르기">
        {SUB_STATES.map(([st, label, tone]) => (
          <button
            key={st}
            type="button"
            className={`sub-stat tone-${tone}${state === st ? ' is-on' : ''}`}
            aria-pressed={state === st}
            onClick={() => setState((v) => (v === st ? '' : st))}
            data-testid={`sub-stat-${st}`}
          >
            <b>{ofType.filter((s) => s.status === st).length}</b>
            <span>{label}</span>
          </button>
        ))}
      </div>
      <div className="chipbar sub-filter" role="group" aria-label="제보 종류로 거르기">
        {[['', '전체'], ...SUB_TYPES].map(([v, label]) => {
          const n = v ? all.filter((s) => s.type === v).length : all.length;
          return (
            <button
              key={v || 'all'}
              type="button"
              className={`chipbar-item${type === v ? ' is-on' : ''}`}
              aria-pressed={type === v}
              onClick={() => setType(v)}
              disabled={Boolean(v) && !n}
              data-testid={`sub-type-${v || 'all'}`}
            >
              {label} <span className="sub-filter-n">{n}</span>
            </button>
          );
        })}
      </div>
      {err && <p className="form-error">{err}</p>}
      {items.length === 0 ? (
        <div className="state" data-testid="submissions-filter-empty">
          <h2>조건에 맞는 제보가 없어요</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={reset}>
            전체 보기
          </button>
        </div>
      ) : (
        <ul className="sub-list" data-testid="my-submissions">
          {items.map((s) => {
            const [name, cls] = STATUS[s.status];
            return (
              <li key={s.key} className={`sub-card is-${s.status}`} data-testid={s.testid}>
                <div className="sub-cover">
                  {s.imageUrl ? (
                    <Cover game={{ id: s.key, title: s.title, imageUrl: s.imageUrl }} />
                  ) : (
                    <span className="sub-cover-icon" aria-hidden="true">
                      {TYPE_ICON[s.type]}
                    </span>
                  )}
                </div>
                <div className="sub-main">
                  <p className="sub-top">
                    <span className="sub-type">{TYPE_NAME[s.type]}</span>
                    <span className={`pill ${cls}`}>{name}</span>
                    {s.status === 'approved' && s.edited.length > 0 && <span className="pill pill-user">관리자가 일부 수정</span>}
                  </p>
                  <h3 className="sub-title">{s.link ? <Link to={s.link}>{s.title}</Link> : s.title}</h3>
                  <p className="sub-what">{s.what}</p>
                  <p className="sub-time">
                    {fmtShort(s.createdAt)} 제보
                    {s.reviewedAt ? ` → ${fmtShort(s.reviewedAt)} ${s.status === 'approved' ? '승인' : '처리'}` : ' · 관리자 확인 중'}
                  </p>
                  {s.status === 'rejected' && s.rejectReason && (
                    <p className="sub-reason">
                      <b>거절 사유</b> {s.rejectReason}
                    </p>
                  )}
                  {s.status === 'approved' && <p className="sub-done">{s.done}</p>}
                  {s.status === 'approved' && <ImpactLine item={impactOf.get(s.gameId)} />}
                  {s.status === 'approved' && <EditedList edited={s.edited} title="관리자가 이렇게 고쳐서 반영했어요" />}
                </div>
                {s.status === 'pending' && (
                  <button type="button" className="btn btn-ghost btn-sm danger sub-cancel" onClick={() => cancel(s)}>
                    제보 취소
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <SubGuide />
    </>
  );
}

/** 뱃지·칭호: 받은 뱃지, 진행도, 대표 칭호 고르기 */
function BadgesSection() {
  const { setUser } = useAuth();
  const { status, data, error, retry } = useAsync(() => api.myBadges(), []);
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  if (status === 'loading') return <Loading message="뱃지를 불러오는 중이에요…" />;
  if (status === 'error') return <ErrorState error={error} onRetry={retry} />;
  const choose = async (id) => {
    setBusy(true);
    setState(null);
    try {
      const r = await api.selectBadge(id);
      setUser((u) => (u ? { ...u, badge: r.display } : u));
      setState({ ok: id ? '대표 칭호를 바꿨어요.' : '가장 높은 단계 칭호를 자동으로 달아요.' });
      retry();
    } catch (e) {
      setState({ error: e.message });
    } finally {
      setBusy(false);
    }
  };
  const tiers = data.badges.filter((b) => b.kind === 'tier' && b.track === 'submit');
  const reviewTiers = data.badges.filter((b) => b.kind === 'tier' && b.track === 'review');
  const photoTiers = data.badges.filter((b) => b.kind === 'tier' && b.track === 'photo');
  const infoTiers = data.badges.filter((b) => b.kind === 'tier' && b.track === 'info');
  const specials = data.badges.filter((b) => b.kind === 'special');
  const card = (b) => {
    const on = data.selected === b.id || (!data.selected && data.display?.id === b.id);
    return (
      <li key={b.id} className={`badge-card${b.earned ? ' is-earned' : ''}${on ? ' is-on' : ''}`} data-testid={`badge-${b.id}`}>
        <div className="badge-medal" aria-hidden="true">
          <BadgeIcon badge={b} className="badge-medal-icon" />
        </div>
        <div className="badge-info">
          <p className="badge-name">
            {b.name} {on && <span className="pill pill-ok">대표</span>}
          </p>
          <p className="muted small">{b.desc}</p>
          {!b.earned && (
            <div className="badge-progress" role="progressbar" aria-valuemin={0} aria-valuemax={b.need} aria-valuenow={b.have} aria-label={`${b.name} 진행도`}>
              <span style={{ width: `${(b.have / b.need) * 100}%` }} />
              <em>
                {b.have} / {b.need}
              </em>
            </div>
          )}
          {b.earned && !on && (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => choose(b.id)}>
              대표 칭호로 달기
            </button>
          )}
        </div>
      </li>
    );
  };
  return (
    <>
      <div className="badge-hero panel">
        <p className="muted small">지금 닉네임 앞에 달린 뱃지 (칭호 이름은 마우스를 올리면 보여요)</p>
        {data.display ? <UserBadge badge={data.display} size="lg" /> : <p>아직 칭호가 없어요. 리뷰를 남기거나 게임을 제보해서 첫 칭호를 받아 보세요!</p>}
        {data.next && (
          <p className="small">
            제보 승인 <b>{data.next.need - data.next.have}개</b> 더 받으면 <UserBadge badge={data.next} /> 칭호를 받아요.
          </p>
        )}
        {data.nextReview && (
          <p className="small" data-testid="next-review">
            리뷰 <b>{data.nextReview.need - data.nextReview.have}개</b> 더 쓰면 <UserBadge badge={data.nextReview} /> 칭호를 받아요.
          </p>
        )}
        {data.nextPhoto && (
          <p className="small" data-testid="next-photo">
            표지 사진 제보 <b>{data.nextPhoto.need - data.nextPhoto.have}개</b>가 더 승인되면 <UserBadge badge={data.nextPhoto} /> 칭호를 받아요.
          </p>
        )}
        {data.nextInfo && (
          <p className="small" data-testid="next-info">
            서비스 종료·정보 수정 제보 <b>{data.nextInfo.need - data.nextInfo.have}개</b>가 더 승인되면 <UserBadge badge={data.nextInfo} /> 칭호를 받아요.
          </p>
        )}
        <div className="form-actions">
          <Link to="/submit" className="btn btn-gold btn-sm">
            게임 제보하기
          </Link>
          {data.selected && (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => choose(null)}>
              자동(가장 높은 단계)으로
            </button>
          )}
        </div>
        <Notice state={state} />
      </div>
      <h2 className="badge-group">대표 칭호 고르기</h2>
      <p className="muted small">받은 칭호 중 마음에 드는 것을 눌러 닉네임 앞에 달 수 있어요. ‘자동’은 가장 높은 단계 칭호를 달아요.</p>
      <BadgePicker data={data} onChanged={() => {
          setState({ ok: '대표 칭호를 바꿨어요.' });
          retry();
        }} />
      <h2 className="badge-group">제보 칭호 · 승인된 제보 수</h2>
      <ul className="badge-grid">{tiers.map(card)}</ul>
      <h2 className="badge-group">리뷰 칭호 · 리뷰를 남긴 게임 수</h2>
      <ul className="badge-grid">{reviewTiers.map(card)}</ul>
      <h2 className="badge-group">사진 칭호 · 승인된 표지 사진 제보 수</h2>
      <p className="muted small">사진이 없는 게임의 상세 화면에서 ‘표지 사진 제보’로 올릴 수 있어요.</p>
      <ul className="badge-grid">{photoTiers.map(card)}</ul>
      <h2 className="badge-group">정보 칭호 · 승인된 서비스 종료·정보 수정 제보 수</h2>
      <p className="muted small">게임 상세 화면 오른쪽 ‘정보가 틀렸나요?’에서 제보할 수 있어요.</p>
      <ul className="badge-grid">{infoTiers.map(card)}</ul>
      <h2 className="badge-group">특별 뱃지</h2>
      <ul className="badge-grid">{specials.map(card)}</ul>
      <p className="muted small">제보는 관리자가 승인한 것만 세요. 승인된 게임이 내려지거나 리뷰를 지우면 개수에서 빠져요.</p>
    </>
  );
}

function Empty({ title, desc, testid }) {
  return (
    <div className="state" data-testid={testid}>
      <h2>{title}</h2>
      <p className="muted">{desc}</p>
      <Link to="/" className="btn btn-primary">
        게임 둘러보기
      </Link>
    </div>
  );
}
