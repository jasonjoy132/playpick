// 검색 최적화 파일: robots.txt·sitemap.xml·index.html 구조화 데이터(JSON-LD)가 맞는지, 로컬 서버가 알맞은 형식으로 주는지
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createApp } from '../server/app.js';
import { getConfig } from '../server/config.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'); // Windows 줄바꿈도
const SITE = 'https://playpick-sooty.vercel.app';
// App.jsx 에 있는 공개 화면 주소 (사이트맵에 넣는 것)
const PUBLIC = ['/', '/popular', '/new', '/genres', '/hall-of-fame', '/sources', '/privacy', '/terms'];

test('robots.txt: 공개 화면은 허용, 회원·관리자 화면과 API는 막고 사이트맵을 알려 줌', () => {
  const txt = read('client/public/robots.txt');
  assert.match(txt, /^User-agent: \*$/m);
  for (const p of ['/api/', '/admin', '/mypage', '/wishlist', '/for-you', '/submit']) assert.match(txt, new RegExp(`^Disallow: ${p}$`, 'm'), p);
  assert.match(txt, new RegExp(`^Sitemap: ${SITE}/sitemap\\.xml$`, 'm'));
  const blocked = [...txt.matchAll(/^Disallow: (\S+)$/gm)].map((m) => m[1]);
  for (const p of PUBLIC.slice(1)) assert.ok(!blocked.some((b) => p.startsWith(b)), `${p} 가 막히면 안 됨`);
});

test('sitemap.xml: 공개 화면만, 실제 있는 주소, 막힌 주소 없음', () => {
  const xml = read('client/public/sitemap.xml');
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locs.map((u) => u.slice(SITE.length)), PUBLIC);
  for (const u of locs) assert.ok(u.startsWith(`${SITE}/`), u);
  const app = read('client/src/App.jsx');
  for (const p of PUBLIC) assert.ok(app.includes(`pathname === '${p}'`), `${p} 화면이 App.jsx 에 있어야 함`);
  for (const d of [...xml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((m) => m[1])) assert.match(d, /^\d{4}-\d{2}-\d{2}$/);
});

test('index.html 구조화 데이터(JSON-LD): schema.org WebSite + 검색 주소', () => {
  const html = read('client/index.html');
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  assert.equal(blocks.length, 1);
  const [ld] = blocks;
  assert.equal(ld['@context'], 'https://schema.org');
  assert.equal(ld['@type'], 'WebSite');
  assert.equal(ld.url, `${SITE}/`);
  assert.equal(ld.potentialAction['@type'], 'SearchAction');
  assert.equal(ld.potentialAction.target, `${SITE}/search?q={search_term_string}`);
  assert.match(read('client/src/pages/SearchPage.jsx'), /get\('q'\)/, '검색 화면이 q 로 검색어를 받아야 함');
});

let server, base, dist;
before(async () => {
  // 빌드 결과(client/dist)를 흉내 낸 임시 폴더에서 로컬 서버가 파일을 주는지 확인
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-seo-'));
  dist = path.join(root, 'client', 'dist');
  fs.mkdirSync(dist, { recursive: true });
  for (const f of ['robots.txt', 'sitemap.xml']) fs.copyFileSync(new URL(`../client/public/${f}`, import.meta.url), path.join(dist, f));
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>t</title>');
  server = createApp({ ...getConfig(), root, dataSource: 'demo', dbFile: ':memory:', appStore: {}, rawg: {} });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server?.close();
  fs.rmSync(path.dirname(path.dirname(dist)), { recursive: true, force: true });
});

test('로컬 서버: robots.txt 는 text/plain, sitemap.xml 은 application/xml 로 줌(화면으로 넘기지 않음)', async () => {
  const r = await fetch(`${base}/robots.txt`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/plain/);
  assert.match(await r.text(), /^User-agent/m);
  const s = await fetch(`${base}/sitemap.xml`);
  assert.equal(s.status, 200);
  assert.match(s.headers.get('content-type'), /^application\/xml/);
  assert.match(await s.text(), /<urlset/);
});
