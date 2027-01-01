// Canonical app catalog returned by /api/apps.
export const APP_CATALOG = [
  {
    id: 'portal',
    name: 'Portal',
    role: 'Multi-app hub and live probe console',
    runtime: 'static / node',
    defaultPort: 4000,
    subdomain: 'portal.local',
    subpath: '/',
    stripPrefix: false,
    healthPath: '/health',
    infoPath: '/info',
    spaFallback: false,
    staticRoot: 'apps/portal',
    hostingNote: 'Serve via Nginx root or proxy_pass to :4000.'
  },
  {
    id: 'docs-site',
    name: 'Docs',
    role: 'Multi-page routing and header reference',
    runtime: 'static / node',
    defaultPort: 4001,
    subdomain: 'docs.local',
    subpath: '/docs/',
    stripPrefix: true,
    healthPath: '/health',
    infoPath: '/info',
    spaFallback: false,
    staticRoot: 'apps/docs-site',
    hostingNote: 'Multi-page HTML; strip /docs/ prefix when proxying by subpath.'
  },
  {
    id: 'workspace',
    name: 'Workspace',
    role: 'Deployment checklist SPA (History API)',
    runtime: 'static SPA / node',
    defaultPort: 4002,
    subdomain: 'workspace.local',
    subpath: '/workspace/',
    stripPrefix: true,
    healthPath: '/health',
    infoPath: '/info',
    spaFallback: true,
    staticRoot: 'apps/workspace',
    hostingNote: 'Requires try_files $uri /index.html; for deep links like /checklist.'
  },
  {
    id: 'api',
    name: 'API',
    role: 'Multi-instance JSON API and task store',
    runtime: 'node',
    defaultPort: 4003,
    replicaPort: 4004,
    subdomain: 'api.local',
    subpath: '/api/',
    stripPrefix: false,
    healthPath: '/health',
    infoPath: '/api/info',
    spaFallback: false,
    staticRoot: null,
    hostingNote: 'Keep /api/ prefix (no trailing slash on proxy_pass). Optional replica on :4004.'
  }
];
