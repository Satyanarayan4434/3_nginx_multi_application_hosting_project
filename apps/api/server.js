import http from 'node:http';
import crypto from 'node:crypto';
import { APP_CATALOG } from '../../shared/apps.js';
import {
  handlePreflight,
  inspectRequest,
  listenServer,
  parseEnvPort,
  readJsonBody,
  registerGracefulShutdown,
  sendJson
} from '../../shared/http.js';

const host = process.env.HOST || '127.0.0.1';
const port = parseEnvPort('PORT', 4003);
const instance = process.env.INSTANCE_ID || 'api-1';
const startedAt = new Date().toISOString();

const ALLOWED_CATEGORIES = new Set(['routing', 'headers', 'static', 'upstream', 'timeouts']);

const tasks = [
  {
    id: 'task-vhost-portal',
    title: 'Serve portal via virtual host or Nginx root',
    category: 'static',
    done: false,
    createdAt: startedAt
  },
  {
    id: 'task-subpath-docs',
    title: 'Proxy /docs/ with trailing slash so prefix strips cleanly',
    category: 'routing',
    done: false,
    createdAt: startedAt
  },
  {
    id: 'task-spa-fallback',
    title: 'Configure try_files $uri /index.html; for workspace deep links',
    category: 'routing',
    done: false,
    createdAt: startedAt
  },
  {
    id: 'task-forwarded-headers',
    title: 'Forward Host, X-Real-IP, X-Forwarded-For, and X-Forwarded-Proto',
    category: 'headers',
    done: false,
    createdAt: startedAt
  },
  {
    id: 'task-upstream-pool',
    title: 'Balance /api/ across :4003 and :4004 using an upstream block',
    category: 'upstream',
    done: false,
    createdAt: startedAt
  },
  {
    id: 'task-slow-timeout',
    title: 'Test proxy_read_timeout against /api/slow?ms=2000',
    category: 'timeouts',
    done: false,
    createdAt: startedAt
  }
];

const server = http.createServer(async (req, res) => {
  try {
    if (handlePreflight(req, res)) return;
    const parsed = new URL(req.url || '/', 'http://localhost');
    const pathname = parsed.pathname;

    if (pathname === '/health' && (req.method === 'GET' || req.method === 'HEAD')) {
      sendJson(req, res, 200, {
        ok: true,
        service: 'api',
        instance,
        pid: process.pid,
        uptimeMs: Math.round(process.uptime() * 1000),
        timestamp: new Date().toISOString()
      }, { 'X-Service-Instance': instance });
      return;
    }

    if ((pathname === '/api/info' || pathname === '/api/echo') && (req.method === 'GET' || req.method === 'HEAD')) {
      const info = inspectRequest(req, {
        service: 'api',
        instance,
        port,
        startedAt,
        expectedPrefix: 'preserved'
      });
      sendJson(req, res, 200, info, { 'X-Service-Instance': instance });
      return;
    }

    if (pathname === '/api/apps' && (req.method === 'GET' || req.method === 'HEAD')) {
      sendJson(req, res, 200, {
        ok: true,
        instance,
        apps: APP_CATALOG
      }, { 'X-Service-Instance': instance });
      return;
    }

    if (pathname === '/api/slow' && (req.method === 'GET' || req.method === 'HEAD')) {
      const rawMs = parsed.searchParams.get('ms');
      const requestedMs = rawMs === null ? 600 : Number(rawMs);
      if (!Number.isFinite(requestedMs) || requestedMs < 0 || requestedMs > 5000) {
        sendJson(req, res, 400, {
          ok: false,
          error: 'Query param ms must be a number between 0 and 5000.',
          instance
        });
        return;
      }
      const start = Date.now();
      await new Promise((resolve) => setTimeout(resolve, Math.round(requestedMs)));
      const info = inspectRequest(req, {
        service: 'api',
        instance,
        port,
        startedAt,
        expectedPrefix: 'preserved'
      });
      sendJson(req, res, 200, {
        ok: true,
        instance,
        requestedMs: Math.round(requestedMs),
        elapsedMs: Date.now() - start,
        viaProxy: info.viaProxy,
        host: info.host,
        forwardedProto: info.forwardedProto,
        timestamp: info.timestamp
      }, { 'X-Service-Instance': instance });
      return;
    }

    if (pathname === '/api/tasks' && (req.method === 'GET' || req.method === 'HEAD')) {
      const category = parsed.searchParams.get('category');
      const filtered = category && category !== 'all'
        ? tasks.filter((item) => item.category === category)
        : tasks;
      sendJson(req, res, 200, {
        ok: true,
        instance,
        storage: 'in-memory per instance',
        tasks: filtered
      }, { 'X-Service-Instance': instance });
      return;
    }

    if (pathname === '/api/tasks' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const category = typeof body.category === 'string' ? body.category.trim().toLowerCase() : 'routing';
      if (title.length < 3 || title.length > 120) {
        sendJson(req, res, 400, {
          ok: false,
          error: 'title must be between 3 and 120 characters.',
          instance
        });
        return;
      }
      if (!ALLOWED_CATEGORIES.has(category)) {
        sendJson(req, res, 400, {
          ok: false,
          error: `category must be one of: ${Array.from(ALLOWED_CATEGORIES).join(', ')}.`,
          instance
        });
        return;
      }
      // shortcut: in-memory list resets on restart and stays per-replica; upgrade to shared DB if practicing persistent state.
      const task = {
        id: `task-${crypto.randomUUID().slice(0, 8)}`,
        title,
        category,
        done: false,
        createdAt: new Date().toISOString()
      };
      tasks.unshift(task);
      sendJson(req, res, 201, { ok: true, instance, task }, { 'X-Service-Instance': instance });
      return;
    }

    const taskMatch = pathname.match(/^\/api\/tasks\/([a-z0-9-]+)$/i);
    if (taskMatch) {
      const taskId = taskMatch[1];
      const idx = tasks.findIndex((item) => item.id === taskId);
      if (idx === -1) {
        sendJson(req, res, 404, { ok: false, error: `Task "${taskId}" not found on ${instance}.`, instance });
        return;
      }
      if (req.method === 'PATCH') {
        const body = await readJsonBody(req);
        if (body.done !== undefined && typeof body.done !== 'boolean') {
          sendJson(req, res, 400, { ok: false, error: 'done must be a boolean.', instance });
          return;
        }
        if (body.title !== undefined) {
          const title = typeof body.title === 'string' ? body.title.trim() : '';
          if (title.length < 3 || title.length > 120) {
            sendJson(req, res, 400, { ok: false, error: 'title must be between 3 and 120 characters.', instance });
            return;
          }
          tasks[idx].title = title;
        }
        if (body.done !== undefined) tasks[idx].done = body.done;
        sendJson(req, res, 200, { ok: true, instance, task: tasks[idx] }, { 'X-Service-Instance': instance });
        return;
      }
      if (req.method === 'DELETE') {
        const [removed] = tasks.splice(idx, 1);
        sendJson(req, res, 200, { ok: true, instance, deleted: removed }, { 'X-Service-Instance': instance });
        return;
      }
    }

    if (['/info', '/echo', '/apps', '/tasks', '/slow'].includes(pathname)) {
      sendJson(req, res, 404, {
        ok: false,
        error: 'Prefix mismatch: /api/ was stripped before reaching this upstream.',
        hint: 'Remove any trailing slash from proxy_pass in your location /api/ block so /api/... arrives intact.',
        receivedPath: pathname,
        instance
      }, { 'X-Service-Instance': instance });
      return;
    }

    sendJson(req, res, 404, {
      ok: false,
      error: 'Not found',
      service: 'api',
      instance,
      receivedPath: pathname
    }, { 'X-Service-Instance': instance });
  } catch (err) {
    const status = err.statusCode || 500;
    sendJson(req, res, status, {
      ok: false,
      error: err.message || 'Internal server error',
      instance
    }, { 'X-Service-Instance': instance });
  }
});

registerGracefulShutdown(server);
await listenServer(server, { host, port, service: 'api', instance });
console.log(`[api] ${instance} listening on http://${host}:${port}`);
