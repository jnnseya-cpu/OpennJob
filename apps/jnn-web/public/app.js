/*
 * Candidate job search for JNN Workforce Solutions.
 *
 * Talks ONLY to the public v2 discovery endpoints, which need no account:
 *   POST <base>/public/v2/jobs/search   -> { jobs: PublicJobCard[], total }
 *   POST <base>/public/v2/job-facets    -> { workArrangement, contractType, sector }
 *
 * The API base comes from ./jnn-config.json ({ "apiBase": "" } = same origin), else same origin.
 * Nothing personal is sent or stored; only the chosen theme is kept in localStorage.
 * All page-derived text is written with textContent, never innerHTML.
 */
'use strict';

const THEME_KEY = 'jnn.theme';

let apiBase = '';

async function resolveBase() {
  try {
    const res = await fetch('./jnn-config.json', { cache: 'no-store' });
    if (res.ok) {
      const cfg = await res.json();
      if (cfg && typeof cfg.apiBase === 'string') return cfg.apiBase.replace(/\/$/, '');
    }
  } catch (_e) {
    /* fall through to same origin */
  }
  return '';
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function pounds(minor) {
  return (minor / 100).toLocaleString('en-GB', { maximumFractionDigits: 0 });
}

const UNIT_WORD = { ANNUAL: 'a year', HOUR: 'an hour', DAY: 'a day', WEEK: 'a week' };
const MODE_WORD = { ONSITE: 'On-site', HYBRID: 'Hybrid', REMOTE: 'Remote' };
const CONTRACT_WORD = { PERMANENT: 'Permanent', TEMPORARY: 'Temporary', FIXED_TERM: 'Fixed-term', TEMP_TO_PERM: 'Temp-to-perm' };

function payLine(pay) {
  if (!pay) return null;
  const unit = UNIT_WORD[pay.unit] || '';
  if (pay.minMinor === pay.maxMinor) return `£${pounds(pay.minMinor)} ${unit}`;
  return `£${pounds(pay.minMinor)}–£${pounds(pay.maxMinor)} ${unit}`;
}

// Build the query object from the form, omitting empty groups (the API is strict about unknown/empty).
function readQuery(form) {
  const q = {};
  const data = new FormData(form);

  const keyword = (data.get('keyword') || '').toString().trim();
  if (keyword) q.keyword = keyword;

  const modes = data.getAll('work_arrangements');
  if (modes.length) q.work_arrangements = modes;

  const contracts = data.getAll('contract_types');
  if (contracts.length) q.contract_types = contracts;

  const sector = (data.get('sectors') || '').toString().trim();
  if (sector) q.sectors = [sector];

  const loc = (data.get('location_token') || '').toString().trim();
  const radius = (data.get('radius_miles') || '').toString().trim();
  if (loc && radius) {
    q.location_token = loc;
    q.radius_miles = Number(radius);
  }

  if (form.elements.include_remote.checked) q.include_remote = true;

  const basis = (data.get('pay_basis') || '').toString();
  if (basis) {
    const unit = (data.get('pay_unit') || 'ANNUAL').toString();
    const min = Number(data.get('pay_min') || 0);
    const max = Number(data.get('pay_max') || 0);
    q.pay = {
      unit,
      basis,
      currency: 'GBP',
      min_minor: Math.round(min * 100),
      max_minor: Math.round((max || min) * 100),
      include_undisclosed: false,
    };
  }

  const sort = (data.get('sort') || '').toString();
  if (sort) q.sort = sort;

  return q;
}

async function post(path, body) {
  const res = await fetch(`${apiBase}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : {}; } catch (_e) { json = {}; }
  if (!res.ok) {
    const msg = json && typeof json.message === 'string' ? json.message : `Search failed (${res.status}).`;
    throw new Error(msg);
  }
  return json;
}

function renderCards(jobs) {
  const list = document.getElementById('results-list');
  list.replaceChildren();
  for (const job of jobs) {
    const li = el('li', 'card');
    li.appendChild(el('h3', null, job.roleTitle));

    const tags = el('div', 'tags');
    const modeTag = el('span', `tag mode-${job.workArrangement}`, MODE_WORD[job.workArrangement] || job.workArrangement);
    tags.appendChild(modeTag);
    tags.appendChild(el('span', 'tag', CONTRACT_WORD[job.contractType] || job.contractType));
    if (job.sector) tags.appendChild(el('span', 'tag', job.sector));
    li.appendChild(tags);

    if (job.summary) li.appendChild(el('p', 'summary', job.summary));

    const pl = payLine(job.pay);
    if (pl) li.appendChild(el('p', 'pay', pl));

    const meta = el('div', 'meta');
    if (job.workArrangement === 'REMOTE') {
      meta.appendChild(el('span', null, `Remote · ${job.remoteTerritory}`));
    } else if (job.publicArea) {
      meta.appendChild(el('span', null, `Area: ${job.publicArea}`));
    }
    if (typeof job.distanceMiles === 'number') {
      meta.appendChild(el('span', null, `About ${job.distanceMiles.toFixed(1)} miles away`));
    }
    li.appendChild(meta);

    list.appendChild(li);
  }
}

function applyFacets(facets) {
  document.querySelectorAll('.count').forEach((span) => {
    const group = span.getAttribute('data-facet');
    const key = span.getAttribute('data-key');
    const n = facets && facets[group] ? facets[group][key] : undefined;
    span.textContent = typeof n === 'number' ? `(${n})` : '';
  });
  const sectorCounts = facets && facets.sector ? facets.sector : {};
  const entries = Object.entries(sectorCounts).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const hint = document.getElementById('sector-counts');
  hint.textContent = entries.length ? 'Live sectors: ' + entries.map(([k, v]) => `${k} (${v})`).join(', ') : '';
}

async function runSearch(form) {
  const results = document.getElementById('results');
  const countEl = document.getElementById('results-count');
  const emptyEl = document.getElementById('results-empty');
  const errorEl = document.getElementById('results-error');
  errorEl.hidden = true;
  results.setAttribute('aria-busy', 'true');
  const query = readQuery(form);
  try {
    const [search, facets] = await Promise.all([
      post('/public/v2/jobs/search', query),
      post('/public/v2/job-facets', query).catch(() => null),
    ]);
    const jobs = search.jobs || [];
    countEl.textContent = jobs.length === 1 ? '1 role found' : `${jobs.length} roles found`;
    renderCards(jobs);
    emptyEl.hidden = jobs.length !== 0;
    if (facets) applyFacets(facets);
  } catch (e) {
    countEl.textContent = 'Search';
    document.getElementById('results-list').replaceChildren();
    emptyEl.hidden = true;
    errorEl.textContent = e.message || 'Something went wrong with the search.';
    errorEl.hidden = false;
  } finally {
    results.setAttribute('aria-busy', 'false');
  }
}

function initTheme() {
  const toggle = document.getElementById('theme-toggle');
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === 'dark' || saved === 'light') document.body.setAttribute('data-theme', saved);
  const sync = () => {
    const dark = document.body.getAttribute('data-theme') === 'dark';
    toggle.textContent = dark ? 'Light mode' : 'Dark mode';
    toggle.setAttribute('aria-pressed', String(dark));
  };
  toggle.addEventListener('click', () => {
    const dark = document.body.getAttribute('data-theme') === 'dark';
    const next = dark ? 'light' : 'dark';
    document.body.setAttribute('data-theme', next);
    localStorage.setItem(THEME_KEY, next);
    sync();
  });
  sync();
}

async function main() {
  initTheme();
  apiBase = await resolveBase();
  const form = document.getElementById('filters');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    runSearch(form);
  });
  form.addEventListener('reset', () => {
    setTimeout(() => runSearch(form), 0);
  });
  // An initial, unfiltered search so a visitor sees the live board at once.
  runSearch(form);
}

main();
