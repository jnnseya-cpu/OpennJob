/**
 * JH-09 / JH-T27 — a downloadable application pack for one opportunity, as pure deterministic text.
 *
 * The pack gathers what the candidate already has — the role, the supporting statement (only if an
 * application exists), the CV text, the evidence alignment and the declarations that only they may
 * answer — into readable, selectable plain text. It invents nothing and answers no declaration. The
 * API renders the same statement and CV as PDFs alongside this text (the sanctioned fallback when a
 * DOCX renderer is not verified). A content hash and a safe file name make the download stable and
 * path-safe; the pack is built per user by a user-scoped route, so there is no cross-user download.
 */

import type { AlignmentReport } from './career-studio';

export interface ApplicationPackInput {
  opportunityId: string;
  title: string;
  employer: string;
  location?: string;
  source?: string;
  /** The tailored or master CV text. */
  cvText: string;
  /** The supporting statement, when an application has been prepared; absent otherwise. */
  statement?: string;
  /** Present only when the opportunity is linked to a catalogue vacancy. */
  alignment?: AlignmentReport;
  /** ISO timestamp the pack was built. */
  generatedAt: string;
  /** A revision marker for the inputs (e.g. the CV revision hash), for traceability. */
  revision: string;
}

export interface ApplicationPack {
  schemaVersion: 'jh-pack-v1';
  /** Path-safe: lowercase, only [a-z0-9-], no separators, bounded length. */
  fileName: string;
  revision: string;
  text: string;
}

/** The declarations OpennJob never answers in a pack — the candidate completes these on the form. */
export const PACK_CANDIDATE_DECLARATIONS: readonly string[] = [
  'Right-to-work and visa/sponsorship questions (confirm against your own documents)',
  'Criminal convictions or cautions',
  'Health, disability and occupational-health questions',
  'Safeguarding and barred-list declarations',
  'Fitness to practise and professional-conduct declarations',
  'Security clearance and vetting',
  'Any “I declare / I confirm” statement on the form',
];

/** Build a path-safe file stem from the employer and role, bounded to keep file systems happy. */
export function safePackFileName(employer: string, title: string, opportunityId: string): string {
  const slug = `${employer} ${title}`
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  const suffix = opportunityId.replace(/[^a-z0-9]+/gi, '').slice(-8).toLowerCase();
  const stem = slug ? `${slug}-${suffix}` : `application-${suffix}`;
  return `opennjob-application-${stem}`;
}

function alignmentLines(a: AlignmentReport): string[] {
  const lines: string[] = [];
  lines.push(`Match score: ${a.overallScore}% (advisory; your review decides).`);
  lines.push(`Essential requirements evidenced: ${a.essential.covered} of ${a.essential.total}.`);
  lines.push(`Desirable requirements evidenced: ${a.desirable.covered} of ${a.desirable.total}.`);
  if (a.matchedTerms.length) {
    lines.push('', 'Evidenced requirements:');
    for (const t of a.matchedTerms) lines.push(`  - ${t.label}${t.evidence ? `: “${t.evidence}”` : ''}`);
  }
  if (a.missing.length) {
    lines.push('', 'Not yet evidenced (clarify or strengthen before you submit):');
    for (const m of a.missing) lines.push(`  - ${m.label}${m.essential ? ' (essential)' : ''}`);
  }
  for (const u of a.uncertainty) lines.push(`  • ${u}`);
  return lines;
}

export function buildApplicationPack(input: ApplicationPackInput): ApplicationPack {
  const L: string[] = [];
  L.push('OPENNJOB APPLICATION PACK');
  L.push('='.repeat(26));
  L.push(`Role: ${input.title}`);
  L.push(`Employer: ${input.employer}`);
  if (input.location) L.push(`Location: ${input.location}`);
  if (input.source) L.push(`Source: ${input.source}`);
  L.push(`Prepared: ${input.generatedAt}`);
  L.push(`Inputs revision: ${input.revision}`);
  L.push('');
  L.push('This pack was prepared from your own CV and details. You review everything and you submit.');
  L.push('OpennJob does not submit this form and answers none of the declarations below.');
  L.push('');

  L.push('1. SUPPORTING STATEMENT');
  L.push('-----------------------');
  L.push(input.statement?.trim() ? input.statement.trim() : '(No statement prepared yet. Prepare an application for this role to generate one from your own words.)');
  L.push('');

  L.push('2. CV');
  L.push('-----');
  L.push(input.cvText.trim() || '(No CV text on file. Add your CV on your profile.)');
  L.push('');

  if (input.alignment) {
    L.push('3. EVIDENCE ALIGNMENT');
    L.push('---------------------');
    L.push(...alignmentLines(input.alignment));
    L.push('');
  }

  const n = input.alignment ? 4 : 3;
  L.push(`${n}. DECLARATIONS ONLY YOU ANSWER`);
  L.push('-'.repeat(`${n}. DECLARATIONS ONLY YOU ANSWER`.length));
  L.push('OpennJob never fills these. Answer each one yourself, truthfully, on the employer’s form:');
  for (const d of PACK_CANDIDATE_DECLARATIONS) L.push(`  [ ] ${d}`);
  L.push('');
  L.push('No job or interview is guaranteed. Check every answer before you submit.');

  const text = L.join('\n');
  return {
    schemaVersion: 'jh-pack-v1',
    fileName: safePackFileName(input.employer, input.title, input.opportunityId),
    revision: input.revision,
    text,
  };
}
