const chip = document.getElementById('request-chip');
const originEl = document.getElementById('docs-origin');
const portalLink = document.getElementById('portal-back-link');
const searchInput = document.getElementById('doc-search');
const filterStatus = document.getElementById('filter-status');

if (originEl) originEl.textContent = location.origin;

if (portalLink) {
  if (location.port === '4001') {
    const proto = location.protocol === 'https:' ? 'https:' : 'http:';
    portalLink.href = `${proto}//127.0.0.1:4000/`;
  } else if (/^docs\./i.test(location.hostname)) {
    portalLink.href = `${location.protocol}//${location.hostname.replace(/^docs\./i, 'portal.')}/`;
  } else {
    portalLink.href = `${location.origin}/`;
  }
}

async function checkOrigin() {
  if (!chip) return;
  try {
    const res = await fetch('./info', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    chip.textContent = data.viaProxy ? `Proxied (${data.instance})` : `Direct (${data.instance})`;
    chip.className = `chip measured ${data.viaProxy ? 'chip--ok' : 'chip--cool'}`;
  } catch {
    chip.textContent = 'Static root';
    chip.className = 'chip measured chip--cool';
  }
}

function wireSearch() {
  if (!searchInput || !filterStatus) return;
  const sections = Array.from(document.querySelectorAll('.doc-section'));
  const params = new URLSearchParams(location.search);
  const initialQuery = params.get('q') || '';
  searchInput.value = initialQuery;

  const applyFilter = () => {
    const q = searchInput.value.trim().toLowerCase();
    let visible = 0;
    sections.forEach((section) => {
      const haystack = `${section.dataset.searchable || ''} ${section.textContent || ''}`.toLowerCase();
      const match = !q || haystack.includes(q);
      section.hidden = !match;
      if (match) visible += 1;
    });
    const url = new URL(location.href);
    if (q) url.searchParams.set('q', q);
    else url.searchParams.delete('q');
    history.replaceState(null, '', url.toString());

    if (!q) {
      filterStatus.textContent = '';
    } else if (visible === 0) {
      filterStatus.textContent = `No sections matched "${searchInput.value.trim()}". Clear the filter to show all topics.`;
    } else {
      filterStatus.textContent = `Showing ${visible} of ${sections.length} sections for "${searchInput.value.trim()}".`;
    }
  };

  searchInput.addEventListener('input', applyFilter);
  if (initialQuery) applyFilter();
}

checkOrigin();
wireSearch();
