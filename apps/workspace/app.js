const ROUTES = ['checklist', 'inspector', 'settings'];
const CATEGORIES = ['all', 'routing', 'headers', 'static', 'upstream', 'timeouts'];
const API_OVERRIDE_KEY = 'hostgrid.workspace.apiBase';

function detectBasePath() {
  const parts = location.pathname.split('/').filter(Boolean);
  if (parts.length > 0 && ROUTES.includes(parts[parts.length - 1])) {
    const prefix = parts.slice(0, -1).join('/');
    return prefix ? `/${prefix}/` : '/';
  }
  const normalized = location.pathname.replace(/\/index\.html$/i, '');
  return normalized.endsWith('/') ? normalized : `${normalized}/`;
}

function detectDefaultApiBase() {
  if (location.port === '4002') {
    const proto = location.protocol === 'https:' ? 'https:' : 'http:';
    return `${proto}//127.0.0.1:4003`;
  }
  if (/^workspace\./i.test(location.hostname)) {
    return `${location.protocol}//${location.hostname.replace(/^workspace\./i, 'api.')}`;
  }
  return location.origin;
}

const BASE_PATH = detectBasePath();

function readInitialRoute() {
  const parts = location.pathname.split('/').filter(Boolean);
  const tail = parts[parts.length - 1];
  if (ROUTES.includes(tail)) return tail;
  return 'checklist';
}

const state = {
  route: readInitialRoute(),
  category: new URLSearchParams(location.search).get('category') || 'all',
  apiBase: localStorage.getItem(API_OVERRIDE_KEY) || detectDefaultApiBase(),
  tasks: [],
  tasksLoading: false,
  tasksError: null,
  lastInstance: null,
  inspectorData: null,
  inspectorError: null,
  inspectorLoading: false
};

if (!CATEGORIES.includes(state.category)) state.category = 'all';

const els = {
  viewRoot: document.getElementById('view-root'),
  status: document.getElementById('ws-status'),
  instanceChip: document.getElementById('api-instance-chip'),
  routeReadout: document.getElementById('ws-route-readout'),
  portalLink: document.getElementById('portal-back-link')
};

if (els.portalLink) {
  if (location.port === '4002') {
    const proto = location.protocol === 'https:' ? 'https:' : 'http:';
    els.portalLink.href = `${proto}//127.0.0.1:4000/`;
  } else if (/^workspace\./i.test(location.hostname)) {
    els.portalLink.href = `${location.protocol}//${location.hostname.replace(/^workspace\./i, 'portal.')}/`;
  } else {
    els.portalLink.href = `${location.origin}/`;
  }
}

function makeEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function setStatus(text) {
  els.status.textContent = text;
}

function setInstanceChip(instance, ok = true) {
  state.lastInstance = instance || null;
  if (!instance) {
    els.instanceChip.textContent = ok ? 'API idle' : 'API unreachable';
    els.instanceChip.className = `chip measured ${ok ? 'chip--cool' : 'chip--bad'}`;
    return;
  }
  els.instanceChip.textContent = `Served by ${instance}`;
  els.instanceChip.className = 'chip measured chip--ok';
}

function routePath(route) {
  return route === 'checklist' ? BASE_PATH : `${BASE_PATH}${route}`;
}

function syncNav() {
  document.querySelectorAll('[data-spa-route]').forEach((link) => {
    const target = link.dataset.spaRoute;
    link.href = routePath(target);
    if (link.classList.contains('nav__link')) {
      if (target === state.route) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  });
  els.routeReadout.textContent = location.pathname;
}

function navigate(route, push = true) {
  if (!ROUTES.includes(route)) route = 'checklist';
  state.route = route;
  const target = new URL(routePath(route), location.origin);
  if (route === 'checklist' && state.category !== 'all') {
    target.searchParams.set('category', state.category);
  }
  if (push) history.pushState({ route }, '', target.pathname + target.search);
  else history.replaceState({ route }, '', target.pathname + target.search);
  syncNav();
  render();
  if (route === 'checklist') loadTasks();
  if (route === 'inspector') loadInspector();
}

async function apiRequest(path, options = {}) {
  const url = `${state.apiBase.replace(/\/$/, '')}${path}`;
  const res = await fetch(url, {
    cache: 'no-store',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    throw new Error(data?.hint || data?.error || `HTTP ${res.status} from ${url}`);
  }
  return data;
}

async function loadTasks() {
  state.tasksLoading = true;
  state.tasksError = null;
  render();
  try {
    const query = state.category === 'all' ? '' : `?category=${encodeURIComponent(state.category)}`;
    const data = await apiRequest(`/api/tasks${query}`);
    state.tasks = Array.isArray(data.tasks) ? data.tasks : [];
    setInstanceChip(data.instance, true);
    setStatus(`Loaded ${state.tasks.length} checklist task${state.tasks.length === 1 ? '' : 's'} from ${data.instance}.`);
  } catch (err) {
    state.tasksError = err.message || 'Unable to reach /api/tasks.';
    setInstanceChip(null, false);
    setStatus(`Could not load tasks: ${state.tasksError}`);
  } finally {
    state.tasksLoading = false;
    render();
  }
}

async function loadInspector() {
  state.inspectorLoading = true;
  state.inspectorError = null;
  render();
  try {
    const [wsRes, apiRes] = await Promise.all([
      fetch('./info', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      apiRequest('/api/info')
    ]);
    state.inspectorData = { workspace: wsRes, api: apiRes };
    setInstanceChip(apiRes.instance, true);
    setStatus(`Inspected Workspace and API (${apiRes.instance}) headers.`);
  } catch (err) {
    state.inspectorError = err.message || 'Unable to reach API /api/info.';
    setInstanceChip(null, false);
    setStatus(`Inspector check failed: ${state.inspectorError}`);
  } finally {
    state.inspectorLoading = false;
    render();
  }
}

function renderChecklistView() {
  const frag = document.createDocumentFragment();

  const head = makeEl('div', 'view-head');
  const copy = makeEl('div', 'view-head__copy');
  copy.append(
    makeEl('h1', '', 'Deployment checklist'),
    makeEl('p', 'lead', 'Tasks persist in memory per API instance so POST, PATCH, and DELETE verify live Nginx routing and upstream state.')
  );
  const refreshBtn = makeEl('button', 'btn', 'Refresh');
  refreshBtn.type = 'button';
  refreshBtn.disabled = state.tasksLoading;
  refreshBtn.addEventListener('click', loadTasks);
  head.append(copy, refreshBtn);

  // Add task panel
  const formPanel = makeEl('section', 'panel');
  const formBody = makeEl('div', 'panel__body');
  const form = makeEl('form', 'task-form');
  form.noValidate = true;

  const titleField = makeEl('div', 'field');
  const titleLabel = makeEl('label', '', 'New checklist item');
  titleLabel.htmlFor = 'task-title-input';
  const titleInput = makeEl('input', 'input');
  titleInput.id = 'task-title-input';
  titleInput.type = 'text';
  titleInput.placeholder = 'Verify gzip compression on docs.local';
  titleInput.maxLength = 120;
  titleInput.required = true;
  titleField.append(titleLabel, titleInput);

  const catField = makeEl('div', 'field');
  const catLabel = makeEl('label', '', 'Category');
  catLabel.htmlFor = 'task-category-select';
  const catSelect = makeEl('select', 'select');
  catSelect.id = 'task-category-select';
  CATEGORIES.filter((c) => c !== 'all').forEach((cat) => {
    const opt = makeEl('option', '', cat);
    opt.value = cat;
    catSelect.append(opt);
  });
  catField.append(catLabel, catSelect);

  const submitBtn = makeEl('button', 'btn btn--primary', 'Add task');
  submitBtn.type = 'submit';
  form.append(titleField, catField, submitBtn);

  const errSlot = makeEl('p', 'field__error');
  errSlot.id = 'task-form-error';
  errSlot.setAttribute('aria-live', 'polite');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const title = titleInput.value.trim();
    if (title.length < 3) {
      titleInput.setAttribute('aria-invalid', 'true');
      titleInput.setAttribute('aria-describedby', errSlot.id);
      errSlot.textContent = 'Enter at least 3 characters describing the check.';
      titleInput.focus();
      return;
    }
    titleInput.removeAttribute('aria-invalid');
    errSlot.textContent = '';
    submitBtn.disabled = true;
    try {
      const data = await apiRequest('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({ title, category: catSelect.value })
      });
      titleInput.value = '';
      setInstanceChip(data.instance, true);
      setStatus(`Added task on ${data.instance}.`);
      await loadTasks();
    } catch (err) {
      errSlot.textContent = err.message;
      setStatus(`Create failed: ${err.message}`);
    } finally {
      submitBtn.disabled = false;
    }
  });

  formBody.append(form, errSlot);
  formPanel.append(formBody);

  // Tasks list panel
  const listPanel = makeEl('section', 'panel');
  const listHead = makeEl('div', 'panel__head');
  const filterRow = makeEl('div', 'filter-row');
  filterRow.setAttribute('role', 'group');
  filterRow.setAttribute('aria-label', 'Filter tasks by category');

  CATEGORIES.forEach((cat) => {
    const btn = makeEl('button', 'tab-btn', cat === 'all' ? 'All' : cat);
    btn.type = 'button';
    btn.setAttribute('aria-pressed', state.category === cat ? 'true' : 'false');
    btn.addEventListener('click', () => {
      state.category = cat;
      const url = new URL(location.href);
      if (cat === 'all') url.searchParams.delete('category');
      else url.searchParams.set('category', cat);
      history.replaceState({ route: 'checklist' }, '', url.pathname + url.search);
      loadTasks();
    });
    filterRow.append(btn);
  });

  const apiLabel = makeEl('span', 'measured chip chip--cool', state.apiBase);
  listHead.append(filterRow, apiLabel);
  listPanel.append(listHead);

  if (state.tasksLoading) {
    const empty = makeEl('div', 'empty-state');
    empty.append(
      makeEl('p', 'empty-state__title', 'Loading tasks'),
      makeEl('p', 'empty-state__desc', `Requesting ${state.apiBase}/api/tasks...`)
    );
    listPanel.append(empty);
  } else if (state.tasksError) {
    const empty = makeEl('div', 'empty-state');
    empty.append(
      makeEl('p', 'empty-state__title', 'API unavailable'),
      makeEl('p', 'empty-state__desc', `${state.tasksError} Start the API or update the API base URL in Settings.`)
    );
    listPanel.append(empty);
  } else if (state.tasks.length === 0) {
    const empty = makeEl('div', 'empty-state');
    empty.append(
      makeEl('p', 'empty-state__title', 'No tasks in this category'),
      makeEl('p', 'empty-state__desc', 'Add a task above or switch back to All categories.')
    );
    listPanel.append(empty);
  } else {
    const ul = makeEl('ul', 'task-list');
    state.tasks.forEach((task) => {
      const li = makeEl('li', `task-row ${task.done ? 'is-done' : ''}`.trim());

      const main = makeEl('div', 'task-row__main');
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.className = 'task-check';
      check.checked = Boolean(task.done);
      check.setAttribute('aria-label', `Mark "${task.title}" as done`);
      check.addEventListener('change', async () => {
        check.disabled = true;
        try {
          const res = await apiRequest(`/api/tasks/${encodeURIComponent(task.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ done: check.checked })
          });
          task.done = res.task.done;
          li.classList.toggle('is-done', task.done);
          setInstanceChip(res.instance, true);
          setStatus(`Updated task on ${res.instance}.`);
        } catch (err) {
          check.checked = !check.checked;
          setStatus(`Update failed: ${err.message}`);
        } finally {
          check.disabled = false;
        }
      });

      const title = makeEl('span', 'task-title', task.title);
      main.append(check, title);

      const meta = makeEl('div', 'task-row__meta');
      meta.append(makeEl('span', 'chip chip--cool', task.category));
      const delBtn = makeEl('button', 'btn btn--compact', 'Delete');
      delBtn.type = 'button';
      delBtn.setAttribute('aria-label', `Delete "${task.title}"`);
      delBtn.addEventListener('click', async () => {
        delBtn.disabled = true;
        try {
          const res = await apiRequest(`/api/tasks/${encodeURIComponent(task.id)}`, {
            method: 'DELETE'
          });
          setInstanceChip(res.instance, true);
          setStatus(`Deleted task on ${res.instance}.`);
          await loadTasks();
        } catch (err) {
          delBtn.disabled = false;
          setStatus(`Delete failed: ${err.message}`);
        }
      });
      meta.append(delBtn);

      li.append(main, meta);
      ul.append(li);
    });
    listPanel.append(ul);
  }

  frag.append(head, formPanel, listPanel);
  return frag;
}

function buildFactsPanel(title, data) {
  const panel = makeEl('section', 'panel');
  const head = makeEl('div', 'panel__head');
  head.append(makeEl('h2', '', title));
  panel.append(head);

  const body = makeEl('div', 'panel__body');
  if (!data) {
    body.append(makeEl('p', 'empty-state__desc', 'Served as static root without /info endpoint.'));
    panel.append(body);
    return panel;
  }

  const dl = makeEl('dl', 'facts-list');
  [
    ['Instance', data.instance || '—'],
    ['Host', data.host || 'Missing'],
    ['Received path', data.receivedPath || '—'],
    ['Via proxy', String(Boolean(data.viaProxy))],
    ['X-Real-IP', data.realIp || 'Missing'],
    ['X-Forwarded-For', data.forwardedFor || 'Missing'],
    ['X-Forwarded-Proto', data.forwardedProto || 'Missing']
  ].forEach(([term, value]) => {
    dl.append(makeEl('dt', '', term), makeEl('dd', 'measured', value));
  });
  body.append(dl);
  panel.append(body);
  return panel;
}

function renderInspectorView() {
  const frag = document.createDocumentFragment();
  const head = makeEl('div', 'view-head');
  const copy = makeEl('div', 'view-head__copy');
  copy.append(
    makeEl('h1', '', 'SPA header inspector'),
    makeEl('p', 'lead', 'Compare what reaches the Workspace server versus the API upstream. Reload this deep link directly to verify try_files fallback.')
  );
  const btn = makeEl('button', 'btn btn--primary', 'Re-check headers');
  btn.type = 'button';
  btn.disabled = state.inspectorLoading;
  btn.addEventListener('click', loadInspector);
  head.append(copy, btn);

  frag.append(head);

  if (state.inspectorLoading) {
    const panel = makeEl('section', 'panel');
    const empty = makeEl('div', 'empty-state');
    empty.append(makeEl('p', 'empty-state__title', 'Reading upstream headers...'));
    panel.append(empty);
    frag.append(panel);
    return frag;
  }

  if (state.inspectorError) {
    const panel = makeEl('section', 'panel');
    const empty = makeEl('div', 'empty-state');
    empty.append(
      makeEl('p', 'empty-state__title', 'Could not inspect API'),
      makeEl('p', 'empty-state__desc', state.inspectorError)
    );
    panel.append(empty);
    frag.append(panel);
    return frag;
  }

  const grid = makeEl('div', 'split-grid');
  grid.append(
    buildFactsPanel('Workspace target', state.inspectorData?.workspace),
    buildFactsPanel('API upstream', state.inspectorData?.api)
  );
  frag.append(grid);
  return frag;
}

function renderSettingsView() {
  const frag = document.createDocumentFragment();
  const head = makeEl('div', 'view-head');
  const copy = makeEl('div', 'view-head__copy');
  copy.append(
    makeEl('h1', '', 'Workspace settings'),
    makeEl('p', 'lead', 'Override the API base URL if you mount /api/ on a custom host or port.')
  );
  head.append(copy);

  const panel = makeEl('section', 'panel');
  const body = makeEl('div', 'panel__body');
  const form = makeEl('form', 'settings-form');
  form.noValidate = true;

  const field = makeEl('div', 'field');
  const label = makeEl('label', '', 'API base URL');
  label.htmlFor = 'api-base-input';
  const input = makeEl('input', 'input measured');
  input.id = 'api-base-input';
  input.type = 'url';
  input.value = state.apiBase;
  input.placeholder = 'http://127.0.0.1:4003';
  const err = makeEl('p', 'field__error');
  err.id = 'settings-error';
  err.setAttribute('aria-live', 'polite');
  field.append(label, input, err);

  const pathNote = makeEl('p', 'empty-state__desc');
  pathNote.textContent = `Detected SPA base path: ${BASE_PATH}.`;

  const actions = makeEl('div', 'settings-actions');
  const saveBtn = makeEl('button', 'btn btn--primary', 'Save API URL');
  saveBtn.type = 'submit';
  const resetBtn = makeEl('button', 'btn', 'Reset to auto');
  resetBtn.type = 'button';
  resetBtn.addEventListener('click', () => {
    localStorage.removeItem(API_OVERRIDE_KEY);
    state.apiBase = detectDefaultApiBase();
    input.value = state.apiBase;
    err.textContent = '';
    setStatus(`Reset API base URL to ${state.apiBase}.`);
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const raw = input.value.trim().replace(/\/$/, '');
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('protocol');
      input.removeAttribute('aria-invalid');
      err.textContent = '';
      state.apiBase = parsed.origin;
      localStorage.setItem(API_OVERRIDE_KEY, state.apiBase);
      setStatus(`Saved API base URL: ${state.apiBase}.`);
    } catch {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', err.id);
      err.textContent = 'Enter a valid http:// or https:// origin (no trailing path).';
      input.focus();
    }
  });

  actions.append(saveBtn, resetBtn);
  form.append(field, pathNote, actions);
  body.append(form);
  panel.append(body);
  frag.append(head, panel);
  return frag;
}

function render() {
  els.viewRoot.textContent = '';
  if (state.route === 'inspector') els.viewRoot.append(renderInspectorView());
  else if (state.route === 'settings') els.viewRoot.append(renderSettingsView());
  else els.viewRoot.append(renderChecklistView());
}

document.addEventListener('click', (event) => {
  const link = event.target.closest('a[data-spa-route]');
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate(link.dataset.spaRoute, true);
});

window.addEventListener('popstate', () => {
  state.route = readInitialRoute();
  syncNav();
  render();
  if (state.route === 'checklist') loadTasks();
  if (state.route === 'inspector') loadInspector();
});

syncNav();
render();
if (state.route === 'inspector') loadInspector();
else if (state.route === 'checklist') loadTasks();
else setStatus('Update API base URL or return to Checklist.');
