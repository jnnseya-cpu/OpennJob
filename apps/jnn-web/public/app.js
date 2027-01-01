/*
 * Candidate job search for JNN Workforce Solutions.
 *
 * Talks to the public v2 discovery endpoints (no account needed):
 *   POST <base>/public/v2/jobs/search   -> { jobs: PublicJobCard[], total }
 *   POST <base>/public/v2/job-facets    -> { workArrangement, contractType, sector }
 * When the visitor is signed in (see account.html), each card also offers "Save", and the current
 * filters can be saved as a search. Shared helpers live in lib.js (window.JNN).
 */
'use strict';

const J = window.JNN;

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

let lastQuery = {};

function renderCards(jobs) {
  const list = document.getElementById('results-list');
  list.replaceChildren();
  const signedIn = J.isSignedIn();
  for (const job of jobs) {
    const li = J.el('li', 'card');

    const head = J.el('div', 'card-head');
    head.appendChild(J.el('h3', null, job.roleTitle));
    if (signedIn) {
      const save = J.el('button', 'save-btn', 'Save');
      save.type = 'button';
      save.setAttribute('data-job', job.jobId);
      save.addEventListener('click', () => saveJob(job.jobId, save));
      head.appendChild(save);
    }
    li.appendChild(head);

    const tags = J.el('div', 'tags');
    tags.appendChild(J.el('span', `tag mode-${job.workArrangement}`, J.MODE_WORD[job.workArrangement] || job.workArrangement));
    tags.appendChild(J.el('span', 'tag', J.CONTRACT_WORD[job.contractType] || job.contractType));
    if (job.sector) tags.appendChild(J.el('span', 'tag', job.sector));
    li.appendChild(tags);

    if (job.summary) li.appendChild(J.el('p', 'summary', job.summary));

    const pl = J.payLine(job.pay);
    if (pl) li.appendChild(J.el('p', 'pay', pl));

    const meta = J.el('div', 'meta');
    if (job.workArrangement === 'REMOTE') {
      meta.appendChild(J.el('span', null, `Remote · ${job.remoteTerritory}`));
    } else if (job.publicArea) {
      meta.appendChild(J.el('span', null, `Area: ${job.publicArea}`));
    }
    if (typeof job.distanceMiles === 'number') {
      meta.appendChild(J.el('span', null, `About ${job.distanceMiles.toFixed(1)} miles away`));
    }
    li.appendChild(meta);

    list.appendChild(li);
  }
}

async function saveJob(jobId, btn) {
  btn.disabled = true;
  try {
    await J.api('/api/v1/my/saved-jobs', { body: { jobId }, auth: true });
    btn.textContent = 'Saved';
  } catch (e) {
    btn.disabled = false;
    btn.textContent = 'Try again';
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
  lastQuery = query;
  try {
    const [search, facets] = await Promise.all([
      J.api('/public/v2/jobs/search', { body: query }),
      J.api('/public/v2/job-facets', { body: query }).catch(() => null),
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

async function saveSearch(btn) {
  const note = document.getElementById('save-search-note');
  btn.disabled = true;
  try {
    const saved = await J.api('/api/v1/my/saved-searches', { body: lastQuery, auth: true });
    note.textContent = 'Saved. Manage it and set an alert on your account page.';
  } catch (e) {
    note.textContent = e.message || 'Could not save this search.';
  } finally {
    btn.disabled = false;
  }
}

function initTheme() {
  const toggle = document.getElementById('theme-toggle');
  const saved = localStorage.getItem('jnn.theme');
  if (saved === 'dark' || saved === 'light') document.body.setAttribute('data-theme', saved);
  const sync = () => {
    const dark = document.body.getAttribute('data-theme') === 'dark';
    toggle.textContent = dark ? 'Light mode' : 'Dark mode';
    toggle.setAttribute('aria-pressed', String(dark));
  };
  toggle.addEventListener('click', () => {
    const next = document.body.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.body.setAttribute('data-theme', next);
    localStorage.setItem('jnn.theme', next);
    sync();
  });
  sync();
}

function initAccountLink() {
  const link = document.getElementById('account-link');
  if (link) link.textContent = J.isSignedIn() ? 'My account' : 'Sign in';
  const saveSearchBtn = document.getElementById('save-search-btn');
  if (saveSearchBtn) {
    saveSearchBtn.hidden = !J.isSignedIn();
    saveSearchBtn.addEventListener('click', () => saveSearch(saveSearchBtn));
  }
}

function main() {
  initTheme();
  initAccountLink();
  const form = document.getElementById('filters');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    runSearch(form);
  });
  form.addEventListener('reset', () => {
    setTimeout(() => runSearch(form), 0);
  });
  runSearch(form); // show the live board at once
}

main();
