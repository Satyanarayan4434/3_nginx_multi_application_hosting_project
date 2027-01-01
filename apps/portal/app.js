const APPS = [
  {
    id: 'portal',
    name: 'Portal',
    role: 'Multi-app hub and live probe console',
    port: 4000,
    subdomainLabel: 'portal',
    subpath: '/',
    probePath: '/info',
    openPath: '/'
  },
  {
    id: 'docs-site',
    name: 'Docs',
    role: 'Multi-page routing and header reference',
    port: 4001,
    subdomainLabel: 'docs',
    subpath: '/docs/',
    probePath: '/info',
    openPath: '/'
  },
  {
    id: 'workspace',
    name: 'Workspace',
    role: 'Deployment checklist SPA (History API)',
    port: 4002,
    subdomainLabel: 'workspace',
    subpath: '/workspace/',
    probePath: '/info',
    openPath: '/'
  },
  {
    id: 'api',
    name: 'API',
    role: 'Multi-instance JSON API and task store',
    port: 4003,
    subdomainLabel: 'api',
    subpath: '/api/',
    probePath: '/api/info',
    openPath: '/api/info'
  }
];

const KEY_PROXY_HEADERS = [
  'host',
  'x-real-ip',
  'x-forwarded-for',
  'x-forwarded-proto',
  'x-forwarded-host',
  'x-proxy-by'
];

const state = {
  mode: 'direct',
  domain: 'local',
  results: new Map(),
  loading: new Set(),
  selectedId: null,
  burst: [],
  burstBusy: false
};

const els = {
  matrixBody: document.getElementById('matrix-body'),
  inspectorSub: document.getElementById('inspector-sub'),
  inspectorInstance: document.getElementById('inspector-instance'),
  inspectorBody: document.getElementById('inspector-body'),
  copyJsonBtn: document.getElementById('copy-json-btn'),
  copyUrlsBtn: document.getElementById('copy-urls-btn'),
  probeAllBtn: document.getElementById('probe-all-btn'),
  burstBtn: document.getElementById('burst-btn'),
  slowBtn: document.getElementById('slow-btn'),
  replicaBody: document.getElementById('replica-body'),
  probeStatus: document.getElementById('probe-status'),
  statReachable: document.getElementById('stat-reachable'),
  statProxied: document.getElementById('stat-proxied'),
  statMode: document.getElementById('stat-mode'),
  statUpdated: document.getElementById('stat-updated'),
  domainField: document.getElementById('domain-field'),
  domainInput: document.getElementById('domain-input'),
  footerOrigin: document.getElementById('footer-origin')
};

function detectDefaultMode() {
  const params = new URLSearchParams(location.search);
  const requested = params.get('mode');
  if (requested === 'direct' || requested === 'subpath' || requested === 'subdomain') {
    return requested;
  }
  if (location.port === '4000') return 'direct';
  if (/^portal\./i.test(location.hostname)) return 'subdomain';
  return 'subpath';
}

function detectDefaultDomain() {
  const params = new URLSearchParams(location.search);
  const requested = params.get('domain');
  if (requested && /^[a-z0-9.-]+$/i.test(requested)) return requested;
  if (/^portal\.(.+)$/i.test(location.hostname)) {
    return location.hostname.replace(/^portal\./i, '');
  }
  return 'local';
}

function syncUrl() {
  const url = new URL(location.href);
  url.searchParams.set('mode', state.mode);
  if (state.mode === 'subdomain') {
    url.searchParams.set('domain', state.domain);
  } else {
    url.searchParams.delete('domain');
  }
  if (state.selectedId) {
    url.searchParams.set('app', state.selectedId);
  } else {
    url.searchParams.delete('app');
  }
  history.replaceState(null, '', url.toString());
}

function resolveUrls(app) {
  const proto = location.protocol === 'https:' ? 'https:' : 'http:';
  if (state.mode === 'direct') {
    const base = `${proto}//127.0.0.1:${app.port}`;
    return { probeUrl: `${base}${app.probePath}`, openUrl: `${base}${app.openPath}` };
  }
  if (state.mode === 'subdomain') {
    const domain = state.domain || 'local';
    const base = `${proto}//${app.subdomainLabel}.${domain}`;
    return { probeUrl: `${base}${app.probePath}`, openUrl: `${base}${app.openPath}` };
  }
  if (app.id === 'api') {
    return { probeUrl: `${location.origin}/api/info`, openUrl: `${location.origin}/api/info` };
  }
  if (app.id === 'portal') {
    return { probeUrl: `${location.origin}/info`, openUrl: `${location.origin}/` };
  }
  return {
    probeUrl: `${location.origin}${app.subpath}info`,
    openUrl: `${location.origin}${app.subpath}`
  };
}

function resolveSlowUrl(ms) {
  const api = APPS.find((item) => item.id === 'api');
  const { probeUrl } = resolveUrls(api);
  return probeUrl.replace(/\/info$/, `/slow?ms=${ms}`);
}

function makeEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function updateAppLinks() {
  document.querySelectorAll('[data-app-link]').forEach((anchor) => {
    const app = APPS.find((item) => item.id === anchor.dataset.appLink);
    if (!app) return;
    anchor.href = resolveUrls(app).openUrl;
  });
}

function setStatus(message) {
  els.probeStatus.textContent = message;
}

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], { hour12: false });
  } catch {
    return iso;
  }
}

function renderSummary() {
  const list = APPS.map((app) => state.results.get(app.id)).filter(Boolean);
  const okCount = list.filter((entry) => entry.ok).length;
  const proxiedCount = list.filter((entry) => entry.ok && entry.data?.viaProxy).length;
  els.statReachable.textContent = `${okCount} / ${APPS.length}`;
  els.statProxied.textContent = `${proxiedCount} / ${APPS.length}`;
  els.statMode.textContent = state.mode === 'subdomain' ? `*.${state.domain}` : state.mode;
  const latest = list
    .map((entry) => entry.checkedAt)
    .sort()
    .pop();
  els.statUpdated.textContent = latest ? formatTime(latest) : 'Not run';
}

function renderMatrix() {
  els.matrixBody.textContent = '';

  APPS.forEach((app) => {
    const { probeUrl, openUrl } = resolveUrls(app);
    const result = state.results.get(app.id);
    const isLoading = state.loading.has(app.id);
    const tr = document.createElement('tr');
    tr.dataset.selected = state.selectedId === app.id ? 'true' : 'false';

    // App cell
    const appTd = makeEl('td', 'cell-app');
    const appWrap = makeEl('div', 'app-cell');
    const link = makeEl('a', 'app-cell__name', app.name);
    link.href = openUrl;
    appWrap.append(link, makeEl('span', 'app-cell__role', app.role));
    appTd.append(appWrap);

    // Target URL cell
    const urlTd = makeEl('td');
    urlTd.dataset.label = 'Target';
    urlTd.append(makeEl('span', 'measured target-url', probeUrl));
    if (result && !result.ok) {
      urlTd.append(makeEl('span', 'row-error', result.error));
    }

    // Status cell
    const statusTd = makeEl('td');
    statusTd.dataset.label = 'Status';
    if (isLoading) {
      statusTd.append(makeEl('span', 'skeleton'));
    } else if (!result) {
      statusTd.append(makeEl('span', 'chip chip--idle', 'Idle'));
    } else if (result.ok) {
      statusTd.append(makeEl('span', 'chip chip--ok measured', `${result.status} OK`));
    } else {
      const code = result.status ? `${result.status}` : 'Error';
      statusTd.append(makeEl('span', 'chip chip--bad measured', code));
    }

    // Latency cell
    const latencyTd = makeEl('td', 'measured');
    latencyTd.dataset.label = 'Latency';
    latencyTd.textContent = isLoading ? '...' : result ? `${result.latencyMs} ms` : '—';

    // Proxy cell
    const proxyTd = makeEl('td');
    proxyTd.dataset.label = 'Proxy';
    if (isLoading) {
      proxyTd.append(makeEl('span', 'skeleton'));
    } else if (!result || !result.ok) {
      proxyTd.textContent = '—';
    } else if (result.data?.viaProxy) {
      proxyTd.append(makeEl('span', 'chip chip--ok', 'Proxied'));
    } else {
      proxyTd.append(makeEl('span', 'chip chip--cool', 'Direct'));
    }

    // Instance cell
    const instTd = makeEl('td', 'measured');
    instTd.dataset.label = 'Instance';
    instTd.textContent = isLoading
      ? '...'
      : result?.ok && result.data?.instance
        ? result.data.instance
        : '—';

    // Action cell
    const actTd = makeEl('td', 'cell-action');
    const btn = makeEl('button', 'btn btn--compact', state.selectedId === app.id ? 'Selected' : 'Inspect');
    btn.type = 'button';
    btn.disabled = isLoading;
    btn.addEventListener('click', () => inspectApp(app.id));
    actTd.append(btn);

    tr.append(appTd, urlTd, statusTd, latencyTd, proxyTd, instTd, actTd);
    els.matrixBody.append(tr);
  });
}

function renderInspector() {
  const app = APPS.find((item) => item.id === state.selectedId);
  const result = app ? state.results.get(app.id) : null;

  els.inspectorBody.textContent = '';

  if (!app) {
    els.inspectorSub.textContent = 'Choose an application row to compare raw forwarded headers and received path.';
    els.inspectorInstance.textContent = 'No selection';
    els.copyJsonBtn.disabled = true;
    const empty = makeEl('div', 'empty-state');
    empty.append(
      makeEl('p', 'empty-state__title', 'No response captured yet'),
      makeEl('p', 'empty-state__desc', 'Run Probe all or click Inspect on any application row to view its live request metadata.')
    );
    els.inspectorBody.append(empty);
    return;
  }

  if (state.loading.has(app.id)) {
    els.inspectorSub.textContent = `Probing ${app.name}...`;
    els.inspectorInstance.textContent = 'Loading';
    els.copyJsonBtn.disabled = true;
    const empty = makeEl('div', 'empty-state');
    empty.append(
      makeEl('p', 'empty-state__title', `Waiting for ${app.name}`),
      makeEl('p', 'empty-state__desc', 'Fetching /info headers and proxy metadata.')
    );
    els.inspectorBody.append(empty);
    return;
  }

  if (!result) {
    els.inspectorSub.textContent = `Click Inspect on ${app.name} to probe ${resolveUrls(app).probeUrl}.`;
    els.inspectorInstance.textContent = app.id;
    els.copyJsonBtn.disabled = true;
    return;
  }

  if (!result.ok) {
    els.inspectorSub.textContent = `${app.name} probe failed at ${resolveUrls(app).probeUrl}`;
    els.inspectorInstance.textContent = 'Unreachable';
    els.copyJsonBtn.disabled = true;
    const empty = makeEl('div', 'empty-state');
    empty.append(
      makeEl('p', 'empty-state__title', `Could not reach ${app.name}`),
      makeEl('p', 'empty-state__desc', result.error)
    );
    els.inspectorBody.append(empty);
    return;
  }

  const d = result.data;
  els.inspectorSub.textContent = `Captured from ${resolveUrls(app).probeUrl} at ${formatTime(result.checkedAt)}.`;
  els.inspectorInstance.textContent = d.instance || app.id;
  els.copyJsonBtn.disabled = false;

  const grid = makeEl('div', 'inspector-grid');

  const dl = makeEl('dl', 'facts-list');
  const facts = [
    ['Service', d.service || app.id, 'present'],
    ['Instance', d.instance || '—', 'present'],
    ['PID', String(d.pid ?? '—'), 'present'],
    ['Received path', d.receivedPath || '—', 'present'],
    ['Host header', d.host || 'Missing', d.host ? 'present' : 'missing'],
    ['Via proxy', d.viaProxy ? 'true' : 'false', d.viaProxy ? 'present' : ''],
    ['Remote address', d.remoteAddress || '—', 'present'],
    ['Latency', `${result.latencyMs} ms`, 'present']
  ];
  if (d.prefixCheck) {
    facts.push([
      'Prefix check',
      `${d.prefixCheck.actual} (expected ${d.prefixCheck.expected})`,
      d.prefixCheck.ok ? 'present' : 'missing'
    ]);
  }
  facts.forEach(([term, value, tone]) => {
    const dt = makeEl('dt', '', term);
    const dd = makeEl('dd', `measured ${tone}`.trim(), value);
    dl.append(dt, dd);
  });

  const table = makeEl('table', 'headers-table');
  const thead = document.createElement('thead');
  const hrow = document.createElement('tr');
  hrow.append(makeEl('th', '', 'Header'), makeEl('th', '', 'Received value'));
  thead.append(hrow);
  table.append(thead);

  const tbody = document.createElement('tbody');
  const headers = d.headers || {};
  const orderedKeys = [
    ...KEY_PROXY_HEADERS,
    ...Object.keys(headers).filter((key) => !KEY_PROXY_HEADERS.includes(key)).sort()
  ];

  orderedKeys.forEach((key) => {
    const isProxyKey = KEY_PROXY_HEADERS.includes(key);
    const val = headers[key];
    const tr = document.createElement('tr');
    if (isProxyKey && !val) tr.className = 'is-missing';
    else if (isProxyKey && val && key !== 'host') tr.className = 'is-proxy';
    tr.append(
      makeEl('td', 'measured', key),
      makeEl('td', 'measured', val || 'Missing')
    );
    tbody.append(tr);
  });

  table.append(tbody);
  grid.append(dl, table);
  els.inspectorBody.append(grid);
}

function renderBurst() {
  els.replicaBody.textContent = '';

  if (state.burst.length === 0) {
    const empty = makeEl('div', 'empty-state');
    empty.append(
      makeEl('p', 'empty-state__title', 'No burst recorded'),
      makeEl('p', 'empty-state__desc', 'Run npm run dev:replicas and place your Nginx upstream block in front of :4003 and :4004 to watch hits alternate.')
    );
    els.replicaBody.append(empty);
    return;
  }

  const counts = new Map();
  state.burst.forEach((item) => {
    if (!item.ok) return;
    const key = item.instance || 'unknown';
    counts.set(key, (counts.get(key) || 0) + 1);
  });

  const dist = makeEl('div', 'distribution');
  if (counts.size === 0) {
    dist.append(makeEl('span', 'chip chip--bad', 'All requests failed'));
  } else {
    counts.forEach((count, inst) => {
      const chip = makeEl('span', 'dist-item');
      chip.append(
        makeEl('span', 'measured', inst),
        makeEl('span', 'chip chip--cool measured', `${count} hit${count === 1 ? '' : 's'}`)
      );
      dist.append(chip);
    });
  }

  const list = makeEl('ol', 'trail');
  state.burst.forEach((item, index) => {
    const li = makeEl('li', 'trail__row');
    li.append(
      makeEl('span', 'measured trail__seq', `#${index + 1}`),
      makeEl('span', 'measured trail__inst', item.ok ? item.instance : 'failed'),
      makeEl('span', `chip measured ${item.ok ? 'chip--ok' : 'chip--bad'}`, item.ok ? `${item.status}` : 'Error'),
      makeEl('span', 'measured', `${item.latencyMs} ms`),
      makeEl('span', 'measured trail__host', item.note)
    );
    list.append(li);
  });

  els.replicaBody.append(dist, list);
}

async function fetchJsonWithTiming(url, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();
  try {
    const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
    const latencyMs = Math.round(performance.now() - start);
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const hint = data?.hint || data?.error || `HTTP ${res.status} returned from upstream.`;
      return { ok: false, status: res.status, latencyMs, error: hint, checkedAt: new Date().toISOString() };
    }
    if (!data || typeof data !== 'object') {
      return {
        ok: false,
        status: res.status,
        latencyMs,
        error: 'Expected JSON from /info. Check whether your Nginx location strips or redirects this path.',
        checkedAt: new Date().toISOString()
      };
    }
    return { ok: true, status: res.status, latencyMs, data, checkedAt: new Date().toISOString() };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - start);
    const error =
      err.name === 'AbortError'
        ? `Timed out after ${timeoutMs} ms.`
        : 'Unreachable. Verify the app is running and CORS or Nginx proxy_pass is configured.';
    return { ok: false, status: 0, latencyMs, error, checkedAt: new Date().toISOString() };
  } finally {
    clearTimeout(timer);
  }
}

async function probeOne(appId) {
  const app = APPS.find((item) => item.id === appId);
  if (!app) return;
  state.loading.add(appId);
  renderMatrix();
  if (state.selectedId === appId) renderInspector();

  const { probeUrl } = resolveUrls(app);
  const result = await fetchJsonWithTiming(probeUrl);
  state.loading.delete(appId);
  state.results.set(appId, result);
  renderSummary();
  renderMatrix();
  if (state.selectedId === appId) renderInspector();
  return result;
}

async function probeAll() {
  els.probeAllBtn.disabled = true;
  els.probeAllBtn.setAttribute('aria-busy', 'true');
  setStatus(`Probing 4 applications in ${state.mode} mode...`);

  await Promise.all(APPS.map((app) => probeOne(app.id)));

  els.probeAllBtn.disabled = false;
  els.probeAllBtn.removeAttribute('aria-busy');

  const okCount = APPS.filter((app) => state.results.get(app.id)?.ok).length;
  const proxiedCount = APPS.filter((app) => state.results.get(app.id)?.data?.viaProxy).length;
  setStatus(`${okCount} of ${APPS.length} applications reachable; ${proxiedCount} report proxy headers.`);

  if (!state.selectedId) {
    const first = APPS.find((app) => state.results.get(app.id)?.ok) || APPS[0];
    state.selectedId = first.id;
    syncUrl();
    renderMatrix();
    renderInspector();
  }
}

async function inspectApp(appId) {
  state.selectedId = appId;
  syncUrl();
  await probeOne(appId);
  const result = state.results.get(appId);
  const app = APPS.find((item) => item.id === appId);
  setStatus(
    result?.ok
      ? `Inspected ${app.name} (${result.data.instance}) in ${result.latencyMs} ms.`
      : `Inspection failed for ${app.name}.`
  );
  document.getElementById('inspector').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function runBurst() {
  if (state.burstBusy) return;
  state.burstBusy = true;
  els.burstBtn.disabled = true;
  els.slowBtn.disabled = true;
  els.burstBtn.setAttribute('aria-busy', 'true');
  state.burst = [];
  renderBurst();

  const api = APPS.find((item) => item.id === 'api');
  const { probeUrl } = resolveUrls(api);
  setStatus(`Sending 6 sequential requests to ${probeUrl}...`);

  for (let i = 0; i < 6; i += 1) {
    const result = await fetchJsonWithTiming(probeUrl);
    state.burst.push({
      ok: result.ok,
      status: result.status,
      latencyMs: result.latencyMs,
      instance: result.data?.instance,
      note: result.ok
        ? `host=${result.data.host || 'none'} viaProxy=${result.data.viaProxy}`
        : result.error
    });
    renderBurst();
  }

  const instances = new Set(state.burst.filter((item) => item.ok).map((item) => item.instance));
  setStatus(
    instances.size > 1
      ? `Burst complete: balanced across ${instances.size} API instances (${Array.from(instances).join(', ')}).`
      : instances.size === 1
        ? `Burst complete: all reachable requests hit ${Array.from(instances)[0]}.`
        : 'Burst complete: API did not respond.'
  );

  state.burstBusy = false;
  els.burstBtn.disabled = false;
  els.slowBtn.disabled = false;
  els.burstBtn.removeAttribute('aria-busy');
}

async function runSlowTest() {
  if (state.burstBusy) return;
  state.burstBusy = true;
  els.slowBtn.disabled = true;
  els.burstBtn.disabled = true;
  els.slowBtn.setAttribute('aria-busy', 'true');

  const url = resolveSlowUrl(1500);
  setStatus(`Calling ${url} to test proxy timeout behavior...`);
  const result = await fetchJsonWithTiming(url, 6000);
  state.burst = [
    {
      ok: result.ok,
      status: result.status,
      latencyMs: result.latencyMs,
      instance: result.data?.instance,
      note: result.ok
        ? `slow endpoint elapsed ${result.data.elapsedMs} ms (requested ${result.data.requestedMs} ms)`
        : result.error
    }
  ];
  renderBurst();
  setStatus(
    result.ok
      ? `Slow check completed in ${result.data.elapsedMs} ms via ${result.data.instance}.`
      : `Slow check failed: ${result.error}`
  );

  state.burstBusy = false;
  els.slowBtn.disabled = false;
  els.burstBtn.disabled = false;
  els.slowBtn.removeAttribute('aria-busy');
}

async function copyText(text, okMessage) {
  try {
    await navigator.clipboard.writeText(text);
    setStatus(okMessage);
  } catch {
    setStatus('Clipboard access was denied. Copy directly from the page.');
  }
}

function applyMode(nextMode, shouldProbe = false) {
  state.mode = nextMode;
  els.domainField.hidden = nextMode !== 'subdomain';
  const radio = document.querySelector(`input[name="mode"][value="${nextMode}"]`);
  if (radio) radio.checked = true;
  updateAppLinks();
  renderSummary();
  renderMatrix();
  syncUrl();
  if (shouldProbe) probeAll();
}

function init() {
  state.mode = detectDefaultMode();
  state.domain = detectDefaultDomain();
  const initialApp = new URLSearchParams(location.search).get('app');
  if (APPS.some((item) => item.id === initialApp)) state.selectedId = initialApp;

  els.domainInput.value = state.domain;
  els.footerOrigin.textContent = location.origin;

  document.querySelectorAll('input[name="mode"]').forEach((input) => {
    input.addEventListener('change', () => {
      if (input.checked) applyMode(input.value, false);
    });
  });

  els.domainInput.addEventListener('input', () => {
    const value = els.domainInput.value.trim().toLowerCase();
    const valid = /^[a-z0-9.-]+$/.test(value);
    els.domainInput.setAttribute('aria-invalid', valid ? 'false' : 'true');
    if (!valid) {
      setStatus('Use letters, numbers, dots, or hyphens for the base domain.');
      return;
    }
    state.domain = value;
    updateAppLinks();
    renderSummary();
    renderMatrix();
    syncUrl();
  });

  els.probeAllBtn.addEventListener('click', probeAll);
  els.burstBtn.addEventListener('click', runBurst);
  els.slowBtn.addEventListener('click', runSlowTest);

  els.copyUrlsBtn.addEventListener('click', () => {
    const lines = APPS.map((app) => `${app.name}: ${resolveUrls(app).probeUrl}`);
    copyText(lines.join('\n'), 'Copied target URLs to clipboard.');
  });

  els.copyJsonBtn.addEventListener('click', () => {
    const result = state.results.get(state.selectedId);
    if (!result?.data) return;
    copyText(JSON.stringify(result.data, null, 2), `Copied JSON response for ${state.selectedId}.`);
  });

  applyMode(state.mode, false);
  renderInspector();
  renderBurst();
}

init();
