/* JNN-R staff console. Drives a role from nothing to a published board listing against the real
 * JNN-R API: staff sign-in -> membership select -> TOTP MFA -> the gated pipeline (mandate is
 * pre-seeded; quote, rubric, requisition approval, work arrangement, pay publication) -> publish.
 * The candidate site's own session (jnn.session) is separate; staff hold their own bearer token. */
(() => {
  const J = window.JNN;
  const STAFF_TENANT = 'ten_demo';
  let token = '';
  let membershipId = '';

  async function staffApi(method, path, body) {
    const base = await J.resolveBase();
    const headers = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await window.fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    let json = {};
    try { json = await res.json(); } catch { /* no body */ }
    if (!res.ok) throw new J.ApiError(res.status, (json && json.message) || `Request failed (${res.status})`, json);
    return json;
  }

  const show = (id) => { const e = document.getElementById(id); if (e) e.hidden = false; };
  const hide = (id) => { const e = document.getElementById(id); if (e) e.hidden = true; };
  function fail(id, err) {
    const e = document.getElementById(id);
    e.textContent = err instanceof J.ApiError ? err.message : 'Something went wrong. Please try again.';
    e.hidden = false;
  }

  // ---- Step 1: sign in + select staff membership --------------------------------------------
  document.getElementById('signin-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    hide('signin-error');
    const email = document.getElementById('email').value.trim().toLowerCase();
    const secret = document.getElementById('secret').value;
    try {
      const si = await staffApi('POST', '/auth/sandbox/sign-in', { email, secret });
      token = si.token;
      const staff = (si.memberships || []).find((m) => m.role === 'operations_lead' || m.role === 'recruiter');
      if (!staff) throw new J.ApiError(403, 'This account has no staff membership in the sandbox.');
      membershipId = staff.id;
      await staffApi('POST', '/auth/sandbox/select', { membershipId });
      document.getElementById('signout-btn').hidden = false;
      hide('staff-signin');
      show('staff-mfa');
    } catch (e) { fail('signin-error', e); }
  });

  // ---- Step 2: MFA enrol + verify -----------------------------------------------------------
  document.getElementById('mfa-enroll-btn').addEventListener('click', async () => {
    hide('mfa-error');
    try {
      const { secret } = await staffApi('POST', '/api/v1/identity/mfa/enroll');
      document.getElementById('mfa-secret').textContent = secret;
      document.getElementById('mfa-code').focus();
    } catch (e) { fail('mfa-error', e); }
  });

  document.getElementById('mfa-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    hide('mfa-error');
    const code = document.getElementById('mfa-code').value.trim();
    if (!/^\d{6}$/.test(code)) { fail('mfa-error', new J.ApiError(422, 'Enter the 6-digit code from your authenticator.')); return; }
    try {
      await staffApi('POST', '/api/v1/identity/mfa/verify', { code });
      hide('staff-mfa');
      show('staff-post');
    } catch (e) { fail('mfa-error', e); }
  });

  // ---- Work-arrangement fields react to the chosen type -------------------------------------
  const waSelect = document.getElementById('workArrangement');
  function syncAreaFields() {
    document.getElementById('area-fields').style.display = waSelect.value === 'REMOTE' ? 'none' : '';
  }
  waSelect.addEventListener('change', syncAreaFields);
  syncAreaFields();

  // ---- Step 3: the publish pipeline ---------------------------------------------------------
  const progress = document.getElementById('progress');
  function step(label) {
    const li = J.el('li', 'step', label);
    progress.appendChild(li);
    return (ok) => { li.classList.add(ok ? 'ok' : 'bad'); };
  }

  function workArrangementBody(d) {
    if (d.workArrangement === 'REMOTE') {
      return {
        workArrangement: 'REMOTE', baseRef: null, basePurpose: 'NONE_APPROVED_ALTERNATIVE',
        publicAreaToken: null, baseLat: null, baseLon: null, remoteTerritory: d.territory || 'GB',
        attendanceCadence: 'NO_ROUTINE_ATTENDANCE', legallyApprovedLocalPolicy: 'APPROVED_LAWFUL_ALTERNATIVE',
        approvedReviewRef: 'rev_demo_1',
      };
    }
    return {
      workArrangement: d.workArrangement, baseRef: `base_${d.areaToken}`, basePurpose: 'ATTENDANCE',
      publicAreaToken: d.areaToken, baseLat: d.lat, baseLon: d.lon, remoteTerritory: d.territory || 'GB',
      attendanceCadence: d.workArrangement === 'HYBRID' ? 'HYBRID_AGREED' : 'REGULAR_ONSITE',
      legallyApprovedLocalPolicy: 'REQUIRED_30_MILE', approvedReviewRef: 'rev_demo_1',
    };
  }

  function payPublicationBody(jobId, d) {
    const unit = d.payPeriod;
    const basis = unit === 'ANNUAL' ? 'SALARY' : 'GROSS_WAGE';
    const route = d.contractType === 'Permanent' ? 'PERMANENT' : d.contractType === 'Fixed-term' ? 'FIXED_TERM' : 'DIRECT_PAYE';
    return {
      job_ref: jobId, revision_ref: 'rev_1', route,
      worker_gross: { currency: 'GBP', unit, basis, min_minor: Math.round(d.payMin * 100), max_minor: Math.round(d.payMax * 100) },
      benefit_basis: 'STATUTORY_ONLY',
      benefits: [{ name: 'Workplace pension', kind: 'STATUTORY', wording: 'Auto-enrolment workplace pension', catalogue_revision_ref: 'cat_1' }],
      pay_frequency: unit === 'ANNUAL' ? 'MONTHLY' : 'WEEKLY',
      pay_hours_note: d.hours, expires_at: new Date(Date.now() + 30 * 864e5).toISOString(), approval_ref: 'appr_1',
    };
  }

  async function publish(d) {
    const future = new Date(Date.now() + 30 * 864e5).toISOString();
    const period = d.payPeriod === 'ANNUAL' ? 'annual' : 'hourly';

    let done = step('Creating the requisition…');
    const req = await staffApi('POST', '/api/v1/requisitions', {
      clientId: 'client_demo', roleTitle: d.roleTitle, hours: d.hours,
      requirements: [], payBasis: period,
      advertisedRate: { min: d.payMin, max: d.payMax, currency: 'GBP', period },
      source: 'staff console',
    }); done(true);

    done = step('Requesting and approving the rate quote…');
    const quote = await staffApi('POST', `/api/v1/requisitions/${req.id}/quote-requests`, { route: 'Direct PAYE', rateInputs: `${d.payMin}-${d.payMax} ${period}` });
    await staffApi('POST', `/api/v1/quote-requests/${quote.id}/approve`, { approvedRate: { min: d.payMin, max: d.payMax, currency: 'GBP', period }, validUntil: future }); done(true);

    done = step('Adding and approving the assessment rubric…');
    const rubric = await staffApi('POST', `/api/v1/requisitions/${req.id}/rubrics`, {
      purpose: `Fair assessment for ${d.roleTitle}`,
      sections: [{ section: 'CV', weight: 25 }, { section: 'APPLICATION', weight: 25 }, { section: 'COMPETENCY', weight: 25 }, { section: 'BEHAVIOUR', weight: 25 }],
      criteria: [
        { criterion_id: 'c1', section: 'CV', text: 'Relevant experience', weight: 25 },
        { criterion_id: 'c2', section: 'APPLICATION', text: 'Clear written answers', weight: 25 },
        { criterion_id: 'c3', section: 'COMPETENCY', text: 'Role competency', weight: 25 },
        { criterion_id: 'c4', section: 'BEHAVIOUR', text: 'Teamwork and conduct', weight: 25 },
      ],
    });
    await staffApi('POST', `/api/v1/rubrics/${rubric.id}/approve`); done(true);

    done = step('Approving the requisition (all gates)…');
    await staffApi('POST', `/api/v1/requisitions/${req.id}/approve`); done(true);

    done = step('Publishing the job record…');
    const job = await staffApi('POST', `/api/v1/requisitions/${req.id}/publish`, {
      summary: d.summary, location: d.location, workMode: d.workArrangement, contractType: d.contractType, channels: ['jnn-board'],
    }); done(true);

    done = step('Setting and approving the work arrangement…');
    const wa = await staffApi('POST', `/api/v1/requisitions/${req.id}/work-arrangements`, workArrangementBody(d));
    await staffApi('POST', `/api/v1/work-arrangements/${wa.id}/approve`); done(true);

    done = step('Publishing the pay band…');
    await staffApi('POST', `/api/v1/jobs/${job.id}/pay-publication`, payPublicationBody(job.id, d)); done(true);

    done = step('Making the role live on the board…');
    const proj = await staffApi('POST', `/api/v1/jobs/${job.id}/projection/publish`, { sector: d.sector }); done(true);

    return proj;
  }

  document.getElementById('post-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    hide('post-error'); hide('post-done');
    progress.replaceChildren();
    const btn = document.getElementById('publish-btn');
    btn.disabled = true;
    const d = {
      roleTitle: document.getElementById('roleTitle').value.trim(),
      summary: document.getElementById('summary').value.trim(),
      sector: document.getElementById('sector').value.trim(),
      contractType: document.getElementById('contractType').value,
      location: document.getElementById('location').value.trim(),
      hours: document.getElementById('hours').value.trim(),
      workArrangement: document.getElementById('workArrangement').value,
      areaToken: document.getElementById('areaToken').value.trim(),
      lat: Number(document.getElementById('lat').value),
      lon: Number(document.getElementById('lon').value),
      territory: document.getElementById('territory').value.trim(),
      payPeriod: document.getElementById('payPeriod').value,
      payMin: Number(document.getElementById('payMin').value),
      payMax: Number(document.getElementById('payMax').value),
    };
    try {
      const proj = await publish(d);
      const doneEl = document.getElementById('post-done');
      doneEl.innerHTML = '';
      doneEl.appendChild(J.el('strong', null, `“${proj.roleTitle}” is live on the board. `));
      const link = J.el('a', null, 'View it on the board →');
      link.href = './index.html';
      doneEl.appendChild(link);
      doneEl.hidden = false;
      document.getElementById('post-form').reset();
      syncAreaFields();
    } catch (e) {
      const last = progress.querySelector('.step:not(.ok):not(.bad)');
      if (last) last.classList.add('bad');
      fail('post-error', e);
    } finally {
      btn.disabled = false;
    }
  });

  // ---- Sign out + theme ---------------------------------------------------------------------
  document.getElementById('signout-btn').addEventListener('click', async () => {
    try { await staffApi('POST', '/auth/sign-out'); } catch { /* ignore */ }
    token = ''; membershipId = '';
    location.reload();
  });

  const themeBtn = document.getElementById('theme-toggle');
  themeBtn.addEventListener('click', () => {
    const dark = document.body.getAttribute('data-theme') === 'dark';
    document.body.setAttribute('data-theme', dark ? 'light' : 'dark');
    themeBtn.setAttribute('aria-pressed', String(!dark));
    themeBtn.textContent = dark ? 'Dark mode' : 'Light mode';
  });
})();
