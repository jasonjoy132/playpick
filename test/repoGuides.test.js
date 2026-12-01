// 저장소 지침(AGENTS.md)·에이전트 스킬(SKILL.md)·CI 설정이 실제 저장소와 어긋나지 않는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const scripts = JSON.parse(read('package.json')).scripts;

test('AGENTS.md: 적힌 npm 명령은 package.json 에 있고, 적힌 파일·폴더가 실제로 있음', () => {
  const md = read('AGENTS.md');
  for (const [, name] of md.matchAll(/`npm (?:run )?([\w:-]+)`/g)) {
    if (name === 'ci') continue; // npm 기본 명령
    assert.ok(scripts[name] || ['test', 'start'].includes(name), `package.json 에 ${name} 이 없음`);
  }
  for (const p of ['CLAUDE.md', 'DESIGN.md', 'PRODUCT.md', 'server/app.js', 'server/db.js', 'client/src/lib/api.js', 'client/src/lib/router.jsx', '.github/workflows/ci.yml']) {
    assert.ok(fs.existsSync(new URL(`../${p}`, import.meta.url)), p);
  }
  assert.ok(md.split('\n').length <= 200, '지침은 200줄 안으로(모든 작업에 필요한 것만)');
});

test('스킬: 폴더마다 SKILL.md, 앞머리 name = 폴더 이름, description 에 쓰지 않을 상황도', () => {
  const dir = new URL('../.agents/skills/', import.meta.url);
  const names = fs.readdirSync(dir);
  assert.ok(names.length >= 1);
  for (const n of names) {
    const md = fs.readFileSync(new URL(`${n}/SKILL.md`, dir), 'utf8').replace(/\r\n/g, '\n'); // Windows 줄바꿈도
    const front = md.match(/^---\n([\s\S]*?)\n---\n/);
    assert.ok(front, `${n}: 앞머리(---) 없음`);
    const field = (k) => front[1].match(new RegExp(`^${k}: (.+)$`, 'm'))?.[1];
    assert.equal(field('name'), n);
    assert.match(n, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    const desc = field('description');
    assert.ok(desc && desc.length <= 1024, `${n}: description 1~1024자`);
    assert.match(desc, /쓰지 않음/, `${n}: 쓰지 않을 상황을 적어야 잘못 불리지 않음`);
  }
});

test('add-api-route 스킬이 말하는 함수·파일이 서버 코드에 실제로 있음', () => {
  const app = read('server/app.js');
  for (const s of ['requireUser', 'apiError(', 'sendJson(', 'readJson(', 'tooMany', 'createRateLimiter', 'createDbRateLimiter', "'x-requested-with'"]) assert.ok(app.includes(s), s);
  assert.ok(fs.existsSync(new URL('../server/community/validate.js', import.meta.url)));
  assert.ok(fs.existsSync(new URL('../test/aiMatch.test.js', import.meta.url)));
});

test('CI: Node 22, npm ci → 빌드 → 단위 테스트 → E2E 순서, 읽기 권한만', () => {
  const yml = read('.github/workflows/ci.yml').replace(/\r\n/g, '\n');
  assert.match(yml, /node-version: 22/);
  const order = ['npm ci', 'npm run build', 'npm test', 'playwright install', 'npm run test:e2e'].map((s) => yml.indexOf(s));
  assert.ok(order.every((i) => i > 0), '단계 빠짐');
  assert.deepEqual([...order].sort((a, b) => a - b), order, '순서');
  assert.match(yml, /permissions:\s*\n\s*contents: read/);
  assert.doesNotMatch(yml, /secrets\./, 'CI 테스트는 비밀값이 필요 없어야 함');
});
