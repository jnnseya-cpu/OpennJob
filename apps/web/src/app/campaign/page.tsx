'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, errorText } from '../../lib/api';

/**
 * OpennJob campaign — the campaign command centre (Phase 1). A thin, honest view over the career routes:
 * it starts and shows a campaign, snapshots the CV as an evidence revision, and captures and lists
 * opportunities with their freshness. It never submits anything to an employer and never answers a
 * declaration; it reuses the same API client and session as the rest of the app. The whole page is
 * only reachable when the server has the feature enabled (the route 404s otherwise).
 */

type Campaign = {
  id: string;
  status: string;
  goal: string;
  timezone: string;
  dailyApplicationTarget: number;
  dailyContactTarget: number;
  configVersion: number;
};
type State = { enabled: boolean; campaign: Campaign | null; existingMinScore: number | null };
type Revision = { id: string; revisionNo: number; confirmationState: string; createdAt: string };
type Claim = { claimId: string; kind: string; verificationState: string };
type Evidence = { revisions: Revision[]; claims: Claim[]; activeRevision: Revision | null };
type Track = { kind: string; titleFamilies: string[]; confirmed: boolean; gapQuestions: string[] };
type Positioning = { headline?: string; tracks: Track[]; exclusions: string[]; summary: string; source: string };
type Alignment = { overallScore: number; essential: { covered: number; total: number }; desirable: { covered: number; total: number }; missing: { label: string; essential: boolean }[]; uncertainty: string[] };
type Studio = { alignment: Alignment; intelligence: { integrityFlags: { code: string; note: string }[]; gapsToClarify: string[] } };
type PlannedAction = { ref: string; kind: string; label: string; reason: string };
type Plan = { top: PlannedAction[]; backlog: PlannedAction[] };
type Contact = { id: string; name: string; relationshipType: string; confidence: string; replyState: string; followUpCount: number };
type Opportunity = {
  id: string;
  title: string;
  employer: string;
  location?: string;
  sourceType: string;
  freshness: string;
  status: string;
  createdAt: string;
};

const GOALS: [string, string][] = [
  ['fast_return', 'Back into work quickly'],
  ['advancement', 'A step up'],
  ['contract_interim', 'Contract or interim'],
  ['transition', 'Change direction'],
];
const GOAL_LABEL = Object.fromEntries(GOALS);
const FRESHNESS_LABEL: Record<string, string> = {
  verified_live: 'Verified live',
  first_seen: 'Newly captured',
  stale_unverified: 'Not re-checked',
  expired: 'Expired',
  closed: 'Closed',
  unavailable: 'Unavailable',
  source_blocked: 'Source blocked',
  signal_only: 'Lead only',
};

export default function CampaignPage() {
  const [state, setState] = useState<State | null>(null);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [opps, setOpps] = useState<Opportunity[]>([]);
  const [positioning, setPositioning] = useState<Positioning | null>(null);
  const [aligns, setAligns] = useState<Record<string, Studio | 'none'>>({});
  const [plan, setPlan] = useState<Plan | null>(null);
  const [prep, setPrep] = useState<Record<string, { responsibilities: string[]; starBank: unknown[]; questionsForEmployer: string[] }>>({});
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactName, setContactName] = useState('');
  const [contactRel, setContactRel] = useState('recruiter');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // Start-campaign form
  const [goal, setGoal] = useState('fast_return');
  const [dailyApps, setDailyApps] = useState(4);

  // Evidence form
  const [cvText, setCvText] = useState('');

  // Per-opportunity priority score (advisory), fetched on demand.
  const [quals, setQuals] = useState<Record<string, { priorityScore: number | null; coverage: number; recommendation: string }>>({});

  // Capture form
  const [capTitle, setCapTitle] = useState('');
  const [capEmployer, setCapEmployer] = useState('');
  const [capRef, setCapRef] = useState('');
  const [capNote, setCapNote] = useState('');

  const load = useCallback(async () => {
    setErr('');
    try {
      const s = await api<State>('/career/campaign');
      setState(s);
      const [ev, list, pos, pl, cs] = await Promise.all([
        api<Evidence>('/career/evidence'),
        api<Opportunity[]>('/career/opportunities'),
        api<Positioning>('/career/positioning'),
        api<Plan>('/career/plan'),
        api<Contact[]>('/career/contacts'),
      ]);
      setEvidence(ev);
      setOpps(list);
      setPositioning(pos);
      setPlan(pl);
      setContacts(cs);
    } catch (e) {
      setErr(errorText(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setErr('');
    try {
      await fn();
      await load();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const startCampaign = () =>
    run(() => api('/career/campaign', { method: 'POST', body: { goal, dailyApplicationTarget: Number(dailyApps) } }));
  const pauseCampaign = () => state?.campaign && run(() => api(`/career/campaign/${state.campaign!.id}/pause`, { method: 'POST', body: {} }));
  const saveRevision = () =>
    cvText.trim() && run(async () => { await api('/career/evidence/revision', { method: 'POST', body: { cvText, origin: 'paste', confirm: true } }); setCvText(''); });
  const capture = () =>
    capTitle.trim() && capEmployer.trim() &&
    run(async () => {
      await api('/career/opportunities/capture', {
        method: 'POST',
        body: { title: capTitle, employer: capEmployer, sourceRef: capRef || undefined, description: capNote || undefined },
      });
      setCapTitle('');
      setCapEmployer('');
      setCapRef('');
      setCapNote('');
    });

  async function alignment(id: string) {
    try {
      const r = await api<Studio>(`/career/opportunities/${id}/studio`);
      setAligns((prev) => ({ ...prev, [id]: r }));
    } catch {
      setAligns((prev) => ({ ...prev, [id]: 'none' }));
    }
  }

  async function interviewPrep(id: string) {
    try {
      const r = await api<{ prep: { responsibilities: string[]; starBank: unknown[]; questionsForEmployer: string[] } }>(`/career/opportunities/${id}/interview`);
      setPrep((prev) => ({ ...prev, [id]: r.prep }));
    } catch (e) {
      setErr(errorText(e));
    }
  }

  async function addContact() {
    if (!contactName.trim()) return;
    await run(async () => {
      await api('/career/contacts', { method: 'POST', body: { name: contactName.trim(), relationshipType: contactRel } });
      setContactName('');
    });
  }

  async function qualify(id: string) {
    setErr('');
    try {
      const q = await api<{ priorityScore: number | null; coverage: number; recommendation: string }>(`/career/opportunities/${id}/qualify`);
      setQuals((prev) => ({ ...prev, [id]: q }));
    } catch (e) {
      setErr(errorText(e));
    }
  }

  if (!state) return <main className="page"><p>{err ? err : 'Loading your campaign…'}</p></main>;

  return (
    <main className="page">
      <h1>Campaign</h1>
      <p className="lede">
        Your private command centre: a focused campaign, an evidence vault built from your own CV, and every opportunity you
        capture in one place. OpennJob never submits anything for you here and never answers a declaration — that stays with you.
      </p>
      {err ? <p className="error" role="alert">{err}</p> : null}

      {!state.campaign ? (
        <section className="card">
          <h2>Start a campaign</h2>
          <label>
            What are you aiming for?
            <select value={goal} onChange={(e) => setGoal(e.target.value)}>
              {GOALS.map(([id, label]) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          </label>
          <label>
            Applications a day to aim for
            <input type="number" min={0} max={100} value={dailyApps} onChange={(e) => setDailyApps(Number(e.target.value))} />
          </label>
          <button className="primary" onClick={startCampaign} disabled={busy}>Start campaign</button>
        </section>
      ) : (
        <section className="card">
          <h2>{GOAL_LABEL[state.campaign.goal] ?? state.campaign.goal}</h2>
          <p>
            Status: <strong>{state.campaign.status}</strong> · aiming for {state.campaign.dailyApplicationTarget} applications a day.
          </p>
          {state.campaign.status === 'active' ? (
            <button onClick={pauseCampaign} disabled={busy}>Pause campaign tasks</button>
          ) : null}
        </section>
      )}

      <section className="card">
        <h2>Evidence vault</h2>
        <p className="muted">Snapshot your CV as a confirmed revision. Claims are always yours to confirm; nothing is marked independently verified on your behalf.</p>
        {evidence?.activeRevision ? (
          <p>Latest revision: <strong>#{evidence.activeRevision.revisionNo}</strong> ({evidence.activeRevision.confirmationState}). {evidence.claims.length} claim(s) on file.</p>
        ) : (
          <p className="muted">No revision yet.</p>
        )}
        <label>
          Paste your CV text
          <textarea value={cvText} onChange={(e) => setCvText(e.target.value)} rows={5} placeholder="Paste the CV you want this campaign to build on…" />
        </label>
        <button onClick={saveRevision} disabled={busy || !cvText.trim()}>Save revision</button>
        <p className="muted">Your profile CV stays the master — <Link href="/profile/">edit it here</Link>.</p>
      </section>

      {plan && plan.top.length ? (
        <section className="card">
          <h2>Today&rsquo;s plan</h2>
          <p className="muted">Deterministic priorities from your tasks and opportunities. Nothing is sent automatically.</p>
          <ul className="opplist">
            {plan.top.map((a) => (
              <li key={a.ref}>
                <span className="tag">{a.kind.replace(/_/g, ' ')}</span> {a.label}
                <div className="muted">{a.reason}</div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {state.campaign ? (
        <section className="card">
          <h2>Network</h2>
          <p className="muted">Your own contacts. OpennJob drafts outreach for you to review and send — it never sends on your behalf.</p>
          <div className="row">
            <input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="Contact name" aria-label="Contact name" />
            <select value={contactRel} onChange={(e) => setContactRel(e.target.value)} aria-label="Relationship">
              <option value="recruiter">Recruiter</option>
              <option value="hiring_manager">Hiring manager</option>
              <option value="former_colleague">Former colleague</option>
              <option value="client">Client</option>
              <option value="supplier">Supplier</option>
              <option value="alumni">Alumni</option>
              <option value="other">Other</option>
            </select>
            <button onClick={addContact} disabled={busy || !contactName.trim()}>Add contact</button>
          </div>
          {contacts.length ? (
            <ul className="opplist">
              {contacts.map((c) => (
                <li key={c.id}>
                  <strong>{c.name}</strong> <span className="tag">{c.relationshipType.replace(/_/g, ' ')}</span>
                  <span className="tag">{c.confidence}</span>
                  {c.replyState !== 'none' ? <span className="tag">{c.replyState.replace(/_/g, ' ')}</span> : null}
                  {c.followUpCount ? <span className="muted"> · {c.followUpCount} follow-up(s)</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No contacts yet.</p>
          )}
        </section>
      ) : null}

      {positioning && positioning.tracks.length ? (
        <section className="card">
          <h2>Positioning</h2>
          <p className="muted">{positioning.summary}</p>
          <ul className="opplist">
            {positioning.tracks.map((tr, i) => (
              <li key={`${tr.kind}-${i}`}>
                <strong>{tr.kind}</strong>: {tr.titleFamilies.join(', ')}
                <span className="tag">{tr.confirmed ? 'confirmed' : 'suggested'}</span>
                {tr.gapQuestions.map((g, j) => (
                  <div key={j} className="muted">• {g}</div>
                ))}
              </li>
            ))}
          </ul>
          {positioning.exclusions.length ? <p className="muted">Exclusions: {positioning.exclusions.join('; ')}</p> : null}
        </section>
      ) : null}

      <section className="card">
        <h2>Opportunities</h2>
        {!state.campaign ? (
          <p className="muted">Start a campaign first to capture opportunities.</p>
        ) : (
          <>
            <div className="grid">
              <label>Job title<input value={capTitle} onChange={(e) => setCapTitle(e.target.value)} placeholder="e.g. Registered Nurse" /></label>
              <label>Employer<input value={capEmployer} onChange={(e) => setCapEmployer(e.target.value)} placeholder="e.g. Example NHS Trust" /></label>
              <label>Advert link (optional)<input value={capRef} onChange={(e) => setCapRef(e.target.value)} placeholder="https://…" /></label>
              <label>Your note (optional)<input value={capNote} onChange={(e) => setCapNote(e.target.value)} placeholder="Why this one?" /></label>
            </div>
            <button onClick={capture} disabled={busy || !capTitle.trim() || !capEmployer.trim()}>Capture opportunity</button>
          </>
        )}
        {opps.length ? (
          <ul className="opplist">
            {opps.map((o) => {
              const q = quals[o.id];
              return (
                <li key={o.id}>
                  <strong>{o.title}</strong> — {o.employer}
                  {o.location ? ` · ${o.location}` : ''}
                  <span className="tag">{FRESHNESS_LABEL[o.freshness] ?? o.freshness}</span>
                  <span className="tag">{o.status}</span>
                  {q ? (
                    <span className="tag" title={`Advisory planning score only — not a chance of being hired. Coverage ${Math.round(q.coverage * 100)}%.`}>
                      Priority {q.priorityScore ?? '—'} · {q.recommendation.replace(/_/g, ' ')}
                    </span>
                  ) : (
                    <button className="linklike" onClick={() => qualify(o.id)}>Priority score</button>
                  )}
                  {(() => {
                    const s = aligns[o.id];
                    if (s === undefined) return <button className="linklike" onClick={() => alignment(o.id)}>Alignment</button>;
                    if (s === 'none') return <span className="tag">No linked vacancy</span>;
                    return (
                      <>
                        <span className="tag" title={s.alignment.uncertainty.join(' ')}>
                          Fit {s.alignment.overallScore} · essential {s.alignment.essential.covered}/{s.alignment.essential.total}
                        </span>
                        {s.intelligence.integrityFlags.map((f) => (
                          <div key={f.code} className="error">⚠ {f.note}</div>
                        ))}
                      </>
                    );
                  })()}
                  {(() => {
                    const p = prep[o.id];
                    if (p === undefined) return <button className="linklike" onClick={() => interviewPrep(o.id)}>Interview prep</button>;
                    return (
                      <div className="muted">
                        Prep: {p.responsibilities.length} responsibilities · {p.starBank.length} STAR example(s) · {p.questionsForEmployer.length} questions for the employer
                      </div>
                    );
                  })()}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">Nothing captured yet.</p>
        )}
      </section>
    </main>
  );
}
