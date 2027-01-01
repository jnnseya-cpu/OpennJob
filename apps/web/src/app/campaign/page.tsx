'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { rowsToCsv } from '@core/web';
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
type Offer = { id: string; employer: string; role: string; status: string; amount?: number; currency?: string; period?: string };
type OfferComparison = { comparisons: { offerId: string; employer: string; currency: string; grossAnnualEquivalent: number | null; basis: string; assumptions: string[] }[]; note: string };
type Offers = { offers: Offer[]; comparison: OfferComparison };
type Funnel = { windowDays: number | null; applications: number; screens: number; interviews: number; offers: number };
type Diagnosis = { funnels: Funnel[]; hypotheses: { area: string; confidence: string; note: string }[]; suggestedActions: string[]; sampleNote: string };
type Watch = { id: string; employer: string; status: string; signals: { id: string; summary: string; confidence: string }[] };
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
  const [offers, setOffers] = useState<Offers | null>(null);
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null);
  const [watchlist, setWatchlist] = useState<Watch[]>([]);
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
      const [ev, list, pos, pl, cs, of, dg, wl] = await Promise.all([
        api<Evidence>('/career/evidence'),
        api<Opportunity[]>('/career/opportunities'),
        api<Positioning>('/career/positioning'),
        api<Plan>('/career/plan'),
        api<Contact[]>('/career/contacts'),
        api<Offers>('/career/offers'),
        api<Diagnosis>('/career/diagnostics'),
        api<Watch[]>('/career/watchlist'),
      ]);
      setEvidence(ev);
      setOpps(list);
      setPositioning(pos);
      setPlan(pl);
      setContacts(cs);
      setOffers(of);
      setDiagnosis(dg);
      setWatchlist(wl);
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

  async function downloadPack(id: string) {
    try {
      const r = await api<{ fileName: string; text: string; assets: { name: string; contentType: string; base64: string }[] }>(`/career/opportunities/${id}/pack`);
      const save = (name: string, part: BlobPart, type: string) => {
        const blob = new Blob([part], { type });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        URL.revokeObjectURL(url);
      };
      save(r.fileName, r.text, 'text/plain;charset=utf-8');
      for (const asset of r.assets) {
        const raw = atob(asset.base64);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
        save(asset.name, bytes.buffer as ArrayBuffer, asset.contentType);
      }
    } catch (e) {
      setErr(errorText(e));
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

  // Offer quick-add
  const [offerEmployer, setOfferEmployer] = useState('');
  const [offerRole, setOfferRole] = useState('');
  const [offerAmount, setOfferAmount] = useState('');
  const [offerPeriod, setOfferPeriod] = useState('year');
  async function addOffer() {
    if (!offerEmployer.trim() || !offerRole.trim()) return;
    const amount = Number(offerAmount);
    await run(async () => {
      await api('/career/offers', {
        method: 'POST',
        body: { employer: offerEmployer.trim(), role: offerRole.trim(), ...(Number.isFinite(amount) && amount > 0 ? { amount, currency: 'GBP', period: offerPeriod } : {}) },
      });
      setOfferEmployer('');
      setOfferRole('');
      setOfferAmount('');
    });
  }

  // Watchlist quick-add
  const [watchEmployer, setWatchEmployer] = useState('');
  async function addWatch() {
    if (!watchEmployer.trim()) return;
    await run(async () => {
      await api('/career/watchlist', { method: 'POST', body: { employer: watchEmployer.trim() } });
      setWatchEmployer('');
    });
  }

  // JH-16 CSV snapshot (client-side; formula-injection-safe via core helper).
  function exportOpportunitiesCsv() {
    const rows = opps.map((o) => [o.title, o.employer, o.freshness, o.status]);
    const csv = rowsToCsv(['title', 'employer', 'freshness', 'status'], rows);
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'opennjob-opportunities.csv';
    link.click();
    URL.revokeObjectURL(url);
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

      {state.campaign && diagnosis ? (
        <section className="card">
          <h2>Weekly performance</h2>
          <p className="muted">{diagnosis.sampleNote}</p>
          <table className="funnel">
            <thead>
              <tr><th>Window</th><th>Applications</th><th>Screens</th><th>Interviews</th><th>Offers</th></tr>
            </thead>
            <tbody>
              {diagnosis.funnels.map((f) => (
                <tr key={f.windowDays ?? 'overall'}>
                  <td>{f.windowDays ? `${f.windowDays} days` : 'Overall'}</td>
                  <td>{f.applications}</td><td>{f.screens}</td><td>{f.interviews}</td><td>{f.offers}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {diagnosis.hypotheses.map((h, i) => (
            <div key={i} className="muted">• {h.note} <span className="tag">{h.confidence} confidence</span></div>
          ))}
          {diagnosis.suggestedActions.length ? (
            <ul className="opplist">{diagnosis.suggestedActions.map((a, i) => <li key={i}>{a}</li>)}</ul>
          ) : null}
        </section>
      ) : null}

      {state.campaign ? (
        <section className="card">
          <h2>Offers</h2>
          <p className="muted">Gross annual equivalents only, on editable assumptions — no tax, net or legal advice. OpennJob never negotiates or accepts on your behalf.</p>
          <div className="row">
            <input value={offerEmployer} onChange={(e) => setOfferEmployer(e.target.value)} placeholder="Employer" aria-label="Offer employer" />
            <input value={offerRole} onChange={(e) => setOfferRole(e.target.value)} placeholder="Role" aria-label="Offer role" />
            <input value={offerAmount} onChange={(e) => setOfferAmount(e.target.value)} placeholder="Amount (GBP)" aria-label="Offer amount" inputMode="numeric" />
            <select value={offerPeriod} onChange={(e) => setOfferPeriod(e.target.value)} aria-label="Pay period">
              <option value="year">per year</option>
              <option value="day">per day</option>
              <option value="hour">per hour</option>
            </select>
            <button onClick={addOffer} disabled={busy || !offerEmployer.trim() || !offerRole.trim()}>Record offer</button>
          </div>
          {offers && offers.offers.length ? (
            <>
              <ul className="opplist">
                {offers.comparison.comparisons.map((c) => (
                  <li key={c.offerId}>
                    <strong>{c.employer}</strong> — {c.grossAnnualEquivalent === null ? 'no usable amount' : `${c.currency} ${c.grossAnnualEquivalent.toLocaleString()} gross/year`}
                    <div className="muted">{c.basis} {c.assumptions.join(' ')}</div>
                  </li>
                ))}
              </ul>
              <p className="muted">{offers.comparison.note}</p>
            </>
          ) : (
            <p className="muted">No offers recorded.</p>
          )}
        </section>
      ) : null}

      {state.campaign ? (
        <section className="card">
          <h2>Employer watchlist</h2>
          <p className="muted">Your own list of employers to keep an eye on. OpennJob does not scrape sites — add signals you spot yourself.</p>
          <div className="row">
            <input value={watchEmployer} onChange={(e) => setWatchEmployer(e.target.value)} placeholder="Employer to watch" aria-label="Watch employer" />
            <button onClick={addWatch} disabled={busy || !watchEmployer.trim()}>Watch</button>
          </div>
          {watchlist.length ? (
            <ul className="opplist">
              {watchlist.map((w) => (
                <li key={w.id}>
                  <strong>{w.employer}</strong> <span className="tag">{w.status}</span>
                  {w.signals.length ? <span className="muted"> · {w.signals.length} signal(s)</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No watched employers yet.</p>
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
        <h2>Opportunities {opps.length ? <button className="linklike" onClick={exportOpportunitiesCsv}>Export CSV</button> : null}</h2>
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
                  <button className="linklike" onClick={() => downloadPack(o.id)}>Download pack</button>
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
