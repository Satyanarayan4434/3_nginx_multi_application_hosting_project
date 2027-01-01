import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const TARGETS = [
  { name: 'portal', entry: 'apps/portal/server.js', port: 4100, instance: 'portal-test' },
  { name: 'docs-site', entry: 'apps/docs-site/server.js', port: 4101, instance: 'docs-test' },
  { name: 'workspace', entry: 'apps/workspace/server.js', port: 4102, instance: 'workspace-test' },
  { name: 'api-1', entry: 'apps/api/server.js', port: 4103, instance: 'api-test-1' },
  { name: 'api-2', entry: 'apps/api/server.js', port: 4104, instance: 'api-test-2' }
];

function rawRequest({ port, path: reqPath, method = 'GET', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: reqPath, method, headers },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

async function waitForHealth(port, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await rawRequest({ port, path: '/health' });
      if (res.status === 200) return;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error(`Timed out waiting for /health on port ${port}`);
}

const children = [];
try {
  for (const t of TARGETS) {
    const child = spawn(process.execPath, [path.join(rootDir, t.entry)], {
      env: { ...process.env, HOST: '127.0.0.1', PORT: String(t.port), INSTANCE_ID: t.instance },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    children.push(child);
  }

  await Promise.all(TARGETS.map((t) => waitForHealth(t.port)));

  // 1. Health + instance identity on all 5 processes
  for (const t of TARGETS) {
    const res = await rawRequest({ port: t.port, path: '/health' });
    assert.equal(res.status, 200, `${t.name} /health must return 200`);
    const json = JSON.parse(res.text);
    assert.equal(json.ok, true);
    assert.equal(json.instance, t.instance);
  }
  console.log('PASS health and instance identity (5 processes)');

  // 2. Static HTML + relative assets
  const portalHtml = await rawRequest({ port: 4100, path: '/' });
  assert.equal(portalHtml.status, 200);
  assert.match(portalHtml.text, /Multi-application host matrix/);
  assert.equal(portalHtml.headers['x-content-type-options'], 'nosniff');

  const docsRouting = await rawRequest({ port: 4101, path: '/routing.html' });
  assert.equal(docsRouting.status, 200);
  assert.match(docsRouting.text, /Virtual hosts and subpaths/);
  console.log('PASS portal and docs-site static serving');

  // 3. Shared Console token/base parity across standalone apps
  const baseTokens = await fs.readFile(path.join(rootDir, 'apps/portal/tokens.css'), 'utf8');
  const baseRules = await fs.readFile(path.join(rootDir, 'apps/portal/base.css'), 'utf8');
  for (const dir of ['apps/docs-site', 'apps/workspace']) {
    assert.equal(await fs.readFile(path.join(rootDir, dir, 'tokens.css'), 'utf8'), baseTokens, `${dir}/tokens.css drifted`);
    assert.equal(await fs.readFile(path.join(rootDir, dir, 'base.css'), 'utf8'), baseRules, `${dir}/base.css drifted`);
  }
  console.log('PASS standalone tokens.css and base.css parity');

  // 4. Workspace SPA fallback vs missing asset 404
  const spaDeep = await rawRequest({ port: 4102, path: '/checklist' });
  assert.equal(spaDeep.status, 200);
  assert.equal(spaDeep.headers['x-app-fallback'], 'index.html');
  assert.match(spaDeep.headers['content-type'], /text\/html/);

  const spaMissingAsset = await rawRequest({ port: 4102, path: '/does-not-exist.css' });
  assert.equal(spaMissingAsset.status, 404);
  console.log('PASS workspace SPA fallback and missing-asset 404');

  // 5. Path traversal protection
  const traversal = await rawRequest({ port: 4100, path: '/../../package.json' });
  assert.ok([403, 404].includes(traversal.status), `traversal must be blocked, got ${traversal.status}`);
  const encodedTraversal = await rawRequest({ port: 4101, path: '/%2e%2e/%2e%2e/package.json' });
  assert.ok([403, 404].includes(encodedTraversal.status), `encoded traversal must be blocked, got ${encodedTraversal.status}`);
  console.log('PASS path traversal protection');

  // 6. Proxy detection + header redaction + prefix mismatch
  const directInfo = JSON.parse((await rawRequest({ port: 4103, path: '/api/info' })).text);
  assert.equal(directInfo.viaProxy, false);
  assert.equal(directInfo.prefixCheck.ok, true);

  const proxiedInfo = JSON.parse(
    (
      await rawRequest({
        port: 4103,
        path: '/api/info',
        headers: {
          Host: 'api.local',
          'X-Real-IP': '203.0.113.10',
          'X-Forwarded-For': '203.0.113.10',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'api.local',
          Authorization: 'Bearer secret-token',
          Cookie: 'session=secret'
        }
      })
    ).text
  );
  assert.equal(proxiedInfo.viaProxy, true);
  assert.equal(proxiedInfo.host, 'api.local');
  assert.equal(proxiedInfo.forwardedProto, 'https');
  assert.equal(proxiedInfo.headers.authorization, '<redacted>');
  assert.equal(proxiedInfo.headers.cookie, '<redacted>');

  const strippedPrefix = await rawRequest({ port: 4103, path: '/info' });
  assert.equal(strippedPrefix.status, 404);
  assert.match(strippedPrefix.text, /Prefix mismatch/);
  console.log('PASS proxy header detection, redaction, and prefix mismatch hint');

  // 7. Replica identity separation
  const r1 = JSON.parse((await rawRequest({ port: 4103, path: '/api/info' })).text);
  const r2 = JSON.parse((await rawRequest({ port: 4104, path: '/api/info' })).text);
  assert.equal(r1.instance, 'api-test-1');
  assert.equal(r2.instance, 'api-test-2');
  console.log('PASS multi-replica instance identity');

  // 8. CRUD lifecycle + validation + slow endpoint bounds
  const created = await rawRequest({
    port: 4103,
    path: '/api/tasks',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Verify verify.js smoke test', category: 'upstream' })
  });
  assert.equal(created.status, 201);
  const createdId = JSON.parse(created.text).task.id;

  const patched = await rawRequest({
    port: 4103,
    path: `/api/tasks/${createdId}`,
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ done: true })
  });
  assert.equal(patched.status, 200);
  assert.equal(JSON.parse(patched.text).task.done, true);

  const deleted = await rawRequest({ port: 4103, path: `/api/tasks/${createdId}`, method: 'DELETE' });
  assert.equal(deleted.status, 200);

  const badTask = await rawRequest({
    port: 4103,
    path: '/api/tasks',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'x', category: 'routing' })
  });
  assert.equal(badTask.status, 400);

  const slowOk = await rawRequest({ port: 4103, path: '/api/slow?ms=60' });
  assert.equal(slowOk.status, 200);
  assert.ok(JSON.parse(slowOk.text).elapsedMs >= 45);

  const slowBad = await rawRequest({ port: 4103, path: '/api/slow?ms=99999' });
  assert.equal(slowBad.status, 400);
  console.log('PASS API CRUD lifecycle, validation, and slow endpoint bounds');

  // 9. CORS allowlist check
  const allowedCors = await rawRequest({
    port: 4103,
    path: '/health',
    headers: { Origin: 'http://portal.local' }
  });
  assert.equal(allowedCors.headers['access-control-allow-origin'], 'http://portal.local');

  const blockedCors = await rawRequest({
    port: 4103,
    path: '/health',
    headers: { Origin: 'https://evil.example' }
  });
  assert.equal(blockedCors.headers['access-control-allow-origin'], undefined);
  console.log('PASS CORS origin allowlist');

  console.log('\nAll Hostgrid checks passed.');
} finally {
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
}
