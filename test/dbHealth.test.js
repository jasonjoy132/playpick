// 원격 DB(Turso)가 멈춰도 서버가 영원히 기다리지 않게: DB 요청 시간 제한, /api/health 는 DB보다 먼저 응답
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../server/app.js';
import { getConfig } from '../server/config.js';
import { openDb } from '../server/db.js';

test('원격 DB가 응답하지 않으면 정한 시간 뒤 DB_TIMEOUT 오류', async () => {
  // 연결은 받지만 답하지 않는 가짜 DB 서버
  const silent = http.createServer(() => {});
  await new Promise((r) => silent.listen(0, r));
  try {
    const db = openDb(`http://127.0.0.1:${silent.address().port}`, { authToken: 'test', timeoutMs: 300 });
    const t0 = Date.now();
    await assert.rejects(db.prepare('SELECT 1').get(), (e) => e.code === 'DB_TIMEOUT');
    assert.ok(Date.now() - t0 < 3000, '시간 제한 안에 끝남');
  } finally {
    silent.closeAllConnections?.();
    silent.close();
  }
});

test('/api/health 는 DB 없이 바로, ?db=1 이면 DB 응답 시간까지', async () => {
  const server = createApp({ ...getConfig(), dataSource: 'demo', dbFile: ':memory:' });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const plain = await (await fetch(`${base}/api/health`)).json();
    assert.equal(plain.ok, true);
    assert.equal(plain.db, undefined);
    const r = await fetch(`${base}/api/health?db=1`);
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.db.ok, true);
    assert.equal(typeof body.db.ms, 'number');
  } finally {
    server.close();
  }
});
