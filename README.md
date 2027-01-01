# Hostgrid — Multi-Application Hosting Lab (Developer Layer)

A clean, zero-dependency Node.js suite for practicing multi-application deployment in Nginx. This repository contains only the **developer layer** (applications, local launcher, automated checks, and route contracts). All Nginx configs, virtual host files, Dockerfiles, and TLS setup are intentionally left for you to write.

## Structure

```text
.
├── package.json              # Zero npm dependencies (Node >= 20)
├── shared/
│   ├── apps.js               # Canonical four-app catalog
│   └── http.js               # Static server, SPA fallback, header inspection, CORS, safe paths
├── apps/
│   ├── portal/               # :4000 — Multi-app directory, header inspector, replica burst tester
│   │   ├── server.js
│   │   ├── index.html
│   │   ├── tokens.css        # Console design tokens (kept identical across static apps)
│   │   ├── base.css
│   │   ├── styles.css
│   │   └── app.js
│   ├── docs-site/            # :4001 — Multi-page contracts, routing, and header docs
│   │   ├── server.js
│   │   ├── index.html
│   │   ├── routing.html
│   │   ├── headers.html
│   │   ├── tokens.css / base.css / styles.css / app.js
│   ├── workspace/            # :4002 — History API SPA backed by /api/tasks CRUD
│   │   ├── server.js         # SPA fallback returning X-App-Fallback: index.html
│   │   ├── index.html
│   │   └── tokens.css / base.css / styles.css / app.js
│   └── api/                  # :4003 (and optional replica :4004) — JSON API
│       └── server.js
└── scripts/
    ├── dev.js                # Launches all apps (supports --replicas for api-2 on :4004)
    └── verify.js             # Automated HTTP assertions on temporary ports :4100-:4104
```

## Quick start

```bash
npm run dev           # starts :4000 (portal), :4001 (docs), :4002 (workspace), :4003 (api-1)
npm run dev:replicas  # also starts :4004 (api-2) for upstream load-balancing practice
npm run verify        # runs smoke tests across temporary ports :4100-:4104
```

Run any single app independently:

```bash
npm run dev:portal
npm run dev:docs
npm run dev:workspace
npm run dev:api
```

Optional environment variables: `HOST` (default `127.0.0.1`), `PORT` (per app), `INSTANCE_ID`, and `CORS_ALLOW_ORIGIN` (comma-separated origins overriding the default `localhost`, `127.0.0.1`, and `*.local` dev allowlist).

## Route and port contract (for your Nginx setup)

| App | Default port | Subdomain | Subpath | Prefix rule | Health | Info |
| --- | --- | --- | --- | --- | --- | --- |
| Portal | `4000` | `portal.local` | `/` | Direct or static `root` (`apps/portal`) | `/health` | `/info` |
| Docs | `4001` | `docs.local` | `/docs/` | Strip `/docs/` prefix (or static `root` `apps/docs-site`) | `/health` | `/info` |
| Workspace | `4002` | `workspace.local` | `/workspace/` | Strip `/workspace/` prefix; SPA fallback to `index.html` | `/health` | `/info` |
| API | `4003` / `4004` | `api.local` | `/api/` | **Keep** `/api/` prefix (no trailing slash on `proxy_pass`) | `/health` | `/api/info` |

All static apps keep their CSS, JS, and links relative, so each directory can be served independently via Nginx `root` or proxied behind a subdomain or subpath without editing application code.

## API endpoints

- `GET /health` — service, `instance`, `pid`, `uptimeMs`, `timestamp`
- `GET /api/info` and `GET /api/echo` — headers, received path, prefix check, `viaProxy` detection (`Authorization`, `Cookie`, and `Proxy-Authorization` are redacted as `<redacted>`)
- `GET /api/apps` — canonical four-app catalog
- `GET / POST / PATCH / DELETE /api/tasks` — checklist items stored in memory per API instance (resets on restart)
- `GET /api/slow?ms=1500` — bounded delay (`0..5000 ms`) for testing proxy read timeouts

## What to practice with your Nginx config

1. **Direct vs proxied:** Open `http://127.0.0.1:4000/` (`Direct` mode) and click **Probe all**. Every target reports `viaProxy: false` with forwarded headers missing. Put Nginx in front and re-probe in `Subpath` or `Subdomain` mode.
2. **Virtual hosts vs subpaths:** Map `portal.local`, `docs.local`, `workspace.local`, and `api.local` to `127.0.0.1` in your hosts file, then switch Portal to **Subdomain** mode (or test single-origin **Subpath** mode).
3. **SPA fallback (`try_files`):** Open Workspace's `/checklist` or `/inspector` route directly and reload. HTML routes should return `200`, while missing `.css`/`.js` assets should return `404`.
4. **Upstream load balancing:** Start `npm run dev:replicas`, point your Nginx `upstream` block at `127.0.0.1:4003` and `127.0.0.1:4004`, and click **Send 6 requests** in Portal. Watch `X-Service-Instance` alternate between `api-1` and `api-2`.
5. **Timeouts:** Click **Test 1.5s delay** in Portal (or request `/api/slow?ms=2000`) and test shorter or longer `proxy_read_timeout` values in Nginx.
6. **Prefix mismatch check:** If `/api/` is stripped before reaching `:4003`, the API returns a `404` explaining why.

## Terminal smoke checks

```bash
curl -s http://127.0.0.1:4000/health
curl -s http://127.0.0.1:4002/checklist -D - -o /dev/null
curl -s http://127.0.0.1:4003/api/info
curl -s http://127.0.0.1:4003/api/slow?ms=500
```
