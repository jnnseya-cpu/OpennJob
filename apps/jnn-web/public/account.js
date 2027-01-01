/*
 * Candidate account area: sign in, then manage saved jobs, saved searches and alerts over the
 * authenticated /api/v1/my/* routes. Shared helpers come from lib.js (window.JNN). No personal
 * data is stored in the browser beyond a session token and the chosen theme.
 */
'use strict';

const J = window.JNN;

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

function describeQuery(q) {
  const bits = [];
  if (Array.isArray(q.work_arrangements) && q.work_arrangements.length) bits.push(q.work_arrangements.map((m) => J.MODE_WORD[m] || m).join('/'));
  if (Array.isArray(q.contract_types) && q.contract_types.length) bits.push(q.contract_types.map((c) => J.CONTRACT_WORD[c] || c).join('/'));
  if (Array.isArray(q.sectors) && q.sectors.length) bits.push(q.sectors.join(', '));
  if (q.location_token && q.radius_miles) bits.push(`within ${q.radius_miles} mi of ${q.location_token}`);
  if (q.keyword) bits.push(`“${q.keyword}”`);
  if (q.include_remote) bits.push('incl. remote');
  return bits.length ? bits.join(' · ') : 'All roles';
}

async function loadSavedJobs() {
  const ul = document.getElementById('saved-jobs');
  const empty = document.getElementById('saved-jobs-empty');
  ul.replaceChildren();
  const jobs = await J.api('/api/v1/my/saved-jobs', { auth: true });
  empty.hidden = jobs.length !== 0;
  for (const s of jobs) {
    const li = J.el('li', 'row');
    li.appendChild(J.el('span', 'row-main', s.jobId));
    const btn = J.el('button', 'ghost-btn small', 'Remove');
    btn.type = 'button';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await J.api(`/api/v1/my/saved-jobs/${encodeURIComponent(s.jobId)}`, { method: 'DELETE', auth: true });
        await loadSavedJobs();
      } catch (_e) {
        btn.disabled = false;
      }
    });
    li.appendChild(btn);
    ul.appendChild(li);
  }
}

let savedSearches = [];

async function loadSavedSearches() {
  const ul = document.getElementById('saved-searches');
  const empty = document.getElementById('saved-searches-empty');
  ul.replaceChildren();
  savedSearches = await J.api('/api/v1/my/saved-searches', { auth: true });
  empty.hidden = savedSearches.length !== 0;
  for (const s of savedSearches) {
    const li = J.el('li', 'row');
    li.appendChild(J.el('span', 'row-main', describeQuery(s.query || {})));
    ul.appendChild(li);
  }
  // Refresh the alert form's saved-search picker.
  const picker = document.getElementById('alert-search');
  picker.replaceChildren();
  for (const s of savedSearches) {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = describeQuery(s.query || {});
    picker.appendChild(opt);
  }
}

async function loadAlerts() {
  const ul = document.getElementById('alerts');
  const empty = document.getElementById('alerts-empty');
  ul.replaceChildren();
  const alerts = await J.api('/api/v1/my/alerts', { auth: true });
  empty.hidden = alerts.length !== 0;
  const FREQ = { INSTANT: 'as roles appear', DAILY: 'daily', WEEKLY: 'weekly', PAUSED: 'paused' };
  for (const a of alerts) {
    const li = J.el('li', 'row');
    const label = `${a.channel === 'SMS' ? 'SMS' : 'E-mail'} · ${FREQ[a.frequency] || a.frequency}`;
    const main = J.el('span', 'row-main', label);
    if (a.status === 'UNSUBSCRIBED') main.appendChild(J.el('span', 'tag', 'unsubscribed'));
    li.appendChild(main);
    if (a.status === 'ACTIVE') {
      const btn = J.el('button', 'ghost-btn small', 'Unsubscribe');
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await J.api(`/public/v2/unsubscribe?token=${encodeURIComponent(a.unsubscribeToken)}`, { method: 'GET' });
          await loadAlerts();
        } catch (_e) {
          btn.disabled = false;
        }
      });
      li.appendChild(btn);
    }
    ul.appendChild(li);
  }
}

async function refreshAll() {
  await Promise.all([loadSavedJobs(), loadSavedSearches(), loadAlerts()]);
}

function showSignedIn(signedIn) {
  document.getElementById('signin-panel').hidden = signedIn;
  document.getElementById('account-panel').hidden = !signedIn;
}

function initSignIn() {
  const form = document.getElementById('signin-form');
  const err = document.getElementById('signin-error');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    const data = new FormData(form);
    try {
      await J.signInAsCandidate(
        (data.get('email') || '').toString().trim(),
        (data.get('secret') || '').toString(),
        (data.get('tenantId') || '').toString().trim(),
      );
      showSignedIn(true);
      await refreshAll();
    } catch (ex) {
      err.textContent = ex.message || 'Sign-in failed.';
      err.hidden = false;
    }
  });
}

function initAlertForm() {
  const form = document.getElementById('alert-form');
  const note = document.getElementById('alert-note');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    note.textContent = '';
    const data = new FormData(form);
    const savedSearchId = (data.get('savedSearchId') || '').toString();
    if (!savedSearchId) {
      note.textContent = 'Save a search first, then set an alert on it.';
      return;
    }
    try {
      await J.api('/api/v1/my/alerts', {
        body: { savedSearchId, channel: (data.get('channel') || 'EMAIL').toString(), frequency: (data.get('frequency') || 'DAILY').toString() },
        auth: true,
      });
      note.textContent = 'Alert created.';
      await loadAlerts();
    } catch (ex) {
      note.textContent = ex.message || 'Could not create the alert.';
    }
  });
}

function initSignOut() {
  document.getElementById('signout-btn').addEventListener('click', async () => {
    await J.signOut();
    showSignedIn(false);
  });
}

async function main() {
  initTheme();
  initSignIn();
  initAlertForm();
  initSignOut();
  if (J.isSignedIn()) {
    showSignedIn(true);
    try {
      await refreshAll();
    } catch (_e) {
      // A stale token: drop it and show the sign-in form.
      J.clearSession();
      showSignedIn(false);
    }
  } else {
    showSignedIn(false);
  }
}

main();
