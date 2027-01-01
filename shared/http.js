import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

const INSPECTED_HEADERS = [
  'host',
  'x-real-ip',
  'x-forwarded-for',
  'x-forwarded-proto',
  'x-forwarded-host',
  'x-forwarded-port',
  'x-forwarded-prefix',
  'x-proxy-by',
  'x-request-id',
  'origin',
  'referer',
  'user-agent',
  'content-type',
  'accept',
  'accept-encoding',
  'cache-control',
  'connection'
];

const REDACTED_HEADERS = ['authorization', 'cookie', 'proxy-authorization'];
const LOCAL_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|[a-z0-9-]+\.local)(:\d+)?$/i;

export function parseEnvPort(envKey, fallback) {
  const raw = process.env[envKey];
  if (raw === undefined || raw === '') return fallback;
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error(`Invalid port in ${envKey}: "${raw}"`);
  }
  return num;
}

function getCorsOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return null;
  const configured = process.env.CORS_ALLOW_ORIGIN;
  if (configured) {
    const allowed = configured.split(',').map((item) => item.trim()).filter(Boolean);
    if (allowed.includes(origin)) return origin;
    return null;
  }
  return LOCAL_ORIGIN_RE.test(origin) ? origin : null;
}

function applyBaseHeaders(req, res, { cacheControl } = {}) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  if (cacheControl) {
    res.setHeader('Cache-Control', cacheControl);
  }
  const allowOrigin = getCorsOrigin(req);
  if (allowOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Request-ID');
    res.setHeader('Access-Control-Max-Age', '600');
  }
}

export function handlePreflight(req, res) {
  if (req.method !== 'OPTIONS') return false;
  applyBaseHeaders(req, res, { cacheControl: 'no-store' });
  res.statusCode = 204;
  res.end();
  return true;
}

export function sendJson(req, res, statusCode, payload, extraHeaders = {}) {
  applyBaseHeaders(req, res, { cacheControl: 'no-store' });
  for (const [key, value] of Object.entries(extraHeaders)) {
    res.setHeader(key, value);
  }
  const body = JSON.stringify(payload, null, 2);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

function sendText(req, res, statusCode, message) {
  applyBaseHeaders(req, res, { cacheControl: 'no-store' });
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(message));
  res.end(req.method === 'HEAD' ? undefined : message);
}

export async function readJsonBody(req, maxBytes = 64 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error(`Request body exceeds ${maxBytes} bytes`);
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  if (total === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const err = new Error('JSON body must be an object');
      err.statusCode = 400;
      throw err;
    }
    return parsed;
  } catch (cause) {
    if (cause.statusCode) throw cause;
    const err = new Error('Malformed JSON body');
    err.statusCode = 400;
    throw err;
  }
}

export function inspectRequest(req, { service, instance, port, startedAt, expectedPrefix = null }) {
  const rawUrl = req.url || '/';
  const parsed = new URL(rawUrl, 'http://localhost');
  const h = req.headers;

  const proxyHeaders = [
    'x-forwarded-for',
    'x-real-ip',
    'x-forwarded-proto',
    'x-forwarded-host',
    'x-proxy-by'
  ];
  const presentProxyHeaders = proxyHeaders.filter((key) => Boolean(h[key]));
  const viaProxy = presentProxyHeaders.length > 0;

  const headers = {};
  for (const key of INSPECTED_HEADERS) {
    if (h[key] !== undefined) headers[key] = String(h[key]);
  }
  for (const key of REDACTED_HEADERS) {
    if (h[key] !== undefined) headers[key] = '<redacted>';
  }

  const info = {
    ok: true,
    service,
    instance,
    pid: process.pid,
    port,
    uptimeMs: Math.round(process.uptime() * 1000),
    startedAt,
    timestamp: new Date().toISOString(),
    method: req.method,
    receivedPath: parsed.pathname,
    query: Object.fromEntries(parsed.searchParams.entries()),
    host: h.host || null,
    forwardedHost: h['x-forwarded-host'] || null,
    forwardedProto: h['x-forwarded-proto'] || null,
    forwardedFor: h['x-forwarded-for'] || null,
    realIp: h['x-real-ip'] || null,
    proxyBy: h['x-proxy-by'] || null,
    remoteAddress: req.socket?.remoteAddress || null,
    viaProxy,
    presentProxyHeaders,
    headers
  };

  if (expectedPrefix) {
    info.prefixCheck = {
      expected: expectedPrefix,
      actual: parsed.pathname.startsWith('/api/') ? 'preserved' : 'stripped',
      ok:
        expectedPrefix === 'preserved'
          ? parsed.pathname.startsWith('/api/')
          : !parsed.pathname.startsWith(`/${service}/`)
    };
  }
  return info;
}

function resolveSafePath(rootDir, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { error: 'bad-request' };
  }
  if (decoded.includes('\0')) return { error: 'bad-request' };

  const relative = decoded.replace(/^\/+/, '');
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, relative);
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    return { error: 'forbidden' };
  }
  return { path: resolvedTarget };
}

async function serveFile(req, res, filePath, extraHeaders = {}) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const body = await fs.readFile(filePath);
  const cacheControl =
    ext === '.html' ? 'no-cache' : 'public, max-age=0, must-revalidate';
  applyBaseHeaders(req, res, { cacheControl });
  for (const [key, value] of Object.entries(extraHeaders)) {
    res.setHeader(key, value);
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', body.byteLength);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

export function createStaticAppServer({
  service,
  rootDir,
  port,
  instance = `${service}-1`,
  spaFallback = false
}) {
  const resolvedRoot = path.resolve(rootDir);
  const startedAt = new Date().toISOString();

  const server = http.createServer(async (req, res) => {
    try {
      if (handlePreflight(req, res)) return;
      const parsed = new URL(req.url || '/', 'http://localhost');
      const pathname = parsed.pathname;

      if (pathname === '/health') {
        sendJson(req, res, 200, {
          ok: true,
          service,
          instance,
          pid: process.pid,
          uptimeMs: Math.round(process.uptime() * 1000),
          timestamp: new Date().toISOString()
        });
        return;
      }

      if (pathname === '/info') {
        const info = inspectRequest(req, { service, instance, port, startedAt });
        sendJson(req, res, 200, info, { 'X-Service-Instance': instance });
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendText(req, res, 405, 'Method not allowed');
        return;
      }

      const candidate = resolveSafePath(resolvedRoot, pathname);
      if (candidate.error === 'bad-request') {
        sendText(req, res, 400, 'Invalid path');
        return;
      }
      if (candidate.error === 'forbidden') {
        sendText(req, res, 403, 'Forbidden');
        return;
      }

      let target = candidate.path;
      let stat;
      try {
        stat = await fs.stat(target);
        if (stat.isDirectory()) {
          target = path.join(target, 'index.html');
          stat = await fs.stat(target);
        }
      } catch {
        stat = null;
      }

      if (stat && stat.isFile()) {
        await serveFile(req, res, target, { 'X-Service-Instance': instance });
        return;
      }

      const hasExtension = path.extname(pathname) !== '';
      if (spaFallback && !hasExtension) {
        const fallbackIndex = path.join(resolvedRoot, 'index.html');
        await serveFile(req, res, fallbackIndex, {
          'X-Service-Instance': instance,
          'X-App-Fallback': 'index.html'
        });
        return;
      }

      sendJson(req, res, 404, {
        ok: false,
        error: 'Not found',
        service,
        receivedPath: pathname
      });
    } catch (err) {
      sendJson(req, res, 500, {
        ok: false,
        error: 'Internal server error',
        detail: err.message
      });
    }
  });

  return server;
}

export function listenServer(server, { host, port, service, instance }) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      if (err.code === 'EADDRINUSE') {
        reject(new Error(`${service} (${instance}) cannot bind ${host}:${port} — port already in use.`));
        return;
      }
      reject(err);
    };
    server.once('error', onError);
    server.listen(port, host, () => {
      server.removeListener('error', onError);
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve({ host, port: boundPort, service, instance });
    });
  });
}

export function registerGracefulShutdown(server) {
  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
