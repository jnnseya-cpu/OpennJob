/*
 * Shared helpers for the JNN Workforce Solutions candidate web UI.
 *
 * Exposes window.JNN: API base resolution, a session token kept in sessionStorage (it goes when
 * the tab closes; the secret is never stored), an authenticated fetch, and the sandbox sign-in +
 * candidate-membership binding flow (R31–R32). All requests go through window.fetch so tests can
 * wrap it; no request logs anything; page-derived text is written with textContent only.
 */
'use strict';

(function () {
  const SESSION_KEY = 'jnn.session'; // { token, tenantId, expiresAt }

  let basePromise;
  async function resolveBase() {
    if (!basePromise) {
      basePromise = (async () => {
        try {
          const res = await fetch('./jnn-config.json', { cache: 'no-store' });
          if (res.ok) {
            const cfg = await res.json();
            if (cfg && typeof cfg.apiBase === 'string') return cfg.apiBase.replace(/\/$/, '');
          }
        } catch (_e) {
          /* same origin */
        }
        return '';
      })();
    }
    return basePromise;
  }

  function getSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_e) {
      return null;
    }
  }
  function setSession(s) {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
  }
  function clearSession() {
    sessionStorage.removeItem(SESSION_KEY);
  }
  function isSignedIn() {
    return !!(getSession() && getSession().token);
  }

  class ApiError extends Error {
    constructor(status, message) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
    }
  }

  // A single request. auth:true attaches the stored bearer. Returns parsed JSON (or {}).
  async function api(path, opts) {
    const o = opts || {};
    const base = await resolveBase();
    const headers = {};
    if (o.body !== undefined) headers['content-type'] = 'application/json';
    if (o.auth) {
      const s = getSession();
      if (!s || !s.token) throw new ApiError(401, 'Please sign in first.');
      headers['authorization'] = `Bearer ${s.token}`;
    }
    const res = await window.fetch(`${base}${path}`, {
      method: o.method || (o.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
    });
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : {};
    } catch (_e) {
      json = {};
    }
    if (!res.ok) {
      const msg = json && typeof json.message === 'string' ? json.message : `Request failed (${res.status}).`;
      throw new ApiError(res.status, msg);
    }
    return json;
  }

  // Sandbox sign-in then bind a candidate membership in the tenant. Stores the bound token.
  async function signInAsCandidate(email, secret, tenantId) {
    const signIn = await api('/auth/sandbox/sign-in', { body: { email, secret } });
    const token = signIn.token;
    // Bind (idempotently) a candidate membership for this tenant using the subject bearer.
    await window.fetch(`${await resolveBase()}/api/v1/identity/membership`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ tenantId, acceptTerms: true }),
    }).then(async (res) => {
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new ApiError(res.status, j && j.message ? j.message : `Could not join as a candidate (${res.status}).`);
      }
    });
    setSession({ token, tenantId, expiresAt: signIn.expiresAt });
    return token;
  }

  async function signOut() {
    try {
      await api('/auth/sign-out', { method: 'POST', auth: true });
    } catch (_e) {
      /* best effort; clear locally regardless */
    }
    clearSession();
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const UNIT_WORD = { ANNUAL: 'a year', HOUR: 'an hour', DAY: 'a day', WEEK: 'a week' };
  const MODE_WORD = { ONSITE: 'On-site', HYBRID: 'Hybrid', REMOTE: 'Remote' };
  const CONTRACT_WORD = { PERMANENT: 'Permanent', TEMPORARY: 'Temporary', FIXED_TERM: 'Fixed-term', TEMP_TO_PERM: 'Temp-to-perm' };

  function pounds(minor) {
    return (minor / 100).toLocaleString('en-GB', { maximumFractionDigits: 0 });
  }
  function payLine(pay) {
    if (!pay) return null;
    const unit = UNIT_WORD[pay.unit] || '';
    if (pay.minMinor === pay.maxMinor) return `£${pounds(pay.minMinor)} ${unit}`;
    return `£${pounds(pay.minMinor)}–£${pounds(pay.maxMinor)} ${unit}`;
  }

  window.JNN = {
    resolveBase, getSession, setSession, clearSession, isSignedIn,
    api, signInAsCandidate, signOut, el, payLine, ApiError,
    UNIT_WORD, MODE_WORD, CONTRACT_WORD,
  };
})();
