import type { MatchResult } from './matching';

/**
 * JH-07 — vacancy intelligence. A deterministic intelligence pack from the vacancy's stated
 * requirements and the existing match: which requirements are evidenced vs unclear, gaps to
 * clarify, suggested interview themes and recruiter questions, and conservative advert-integrity
 * flags (never a claim that a company is fraudulent — only that something needs checking). It maps
 * only what the advert and the candidate's confirmed evidence say; it invents no project, award or
 * internal hiring demand.
 */
export interface VacancyIntelligence {
  schemaVersion: 'jh-vacancy-v1';
  requirements: { label: string; essential: boolean; evidence: 'evidenced' | 'unknown' }[];
  gapsToClarify: string[];
  interviewThemes: string[];
  questionsForRecruiter: string[];
  integrityFlags: { code: string; note: string }[];
}

const RISK_PATTERNS: { code: string; note: string; re: RegExp }[] = [
  { code: 'fee-request', note: 'The advert mentions a fee, deposit or payment from the applicant. Legitimate employers do not charge to apply — check before proceeding.', re: /\b(registration fee|application fee|training fee|upfront (payment|fee)|pay a deposit|send money)\b/i },
  { code: 'credential-request', note: 'The advert asks for sensitive details (passport, bank details, NI number) before any interview. Do not share these to apply.', re: /\b(bank details|national insurance number|ni number|passport number|share code)\b.*\b(to apply|up front|before)\b/i },
  { code: 'pay-claim', note: 'The advert makes a strong pay/earnings claim. Verify the actual terms in writing.', re: /\b(guaranteed income|earn up to|unlimited earnings|£\d{3,}\s*(?:per day|\/day))\b/i },
];

export function vacancyIntelligence(input: {
  job: { employer?: string; title?: string; criteria: { label: string; essential: boolean }[] };
  match: MatchResult;
  snapshotText?: string;
}): VacancyIntelligence {
  const matchedLabels = new Set(input.match.hits.filter((h) => h.matched).map((h) => h.criterion.label));
  const requirements = input.job.criteria.map((c) => ({ label: c.label, essential: c.essential, evidence: matchedLabels.has(c.label) ? ('evidenced' as const) : ('unknown' as const) }));
  const gapsToClarify = input.match.unmetEssential.slice();
  const interviewThemes = requirements.filter((r) => r.evidence === 'evidenced' && r.essential).slice(0, 4).map((r) => `Be ready to evidence: ${r.label}.`);
  const questionsForRecruiter = gapsToClarify.slice(0, 4).map((g) => `How important is "${g}" to this role, and what would success look like?`);

  const text = `${input.snapshotText ?? ''}`.slice(0, 20_000);
  const integrityFlags: { code: string; note: string }[] = [];
  for (const p of RISK_PATTERNS) if (p.re.test(text)) integrityFlags.push({ code: p.code, note: p.note });
  if (!input.job.employer || input.job.employer.trim().length < 2) integrityFlags.push({ code: 'vague-employer', note: 'The advert does not clearly name the employer. Confirm who you would be working for.' });

  return { schemaVersion: 'jh-vacancy-v1', requirements, gapsToClarify, interviewThemes, questionsForRecruiter, integrityFlags };
}

/**
 * JH-09 — the transparent document-alignment report for the Application Studio. It is NOT an ATS
 * simulator and never claims to pass a real employer system. It reuses the existing match result
 * (the same scoring the candidate already sees) and restates it as coverage of the advert's stated
 * essential and desirable requirements, the terms actually evidenced, what is missing, and where
 * the evidence is uncertain. It never keyword-stuffs, invents synonyms as experience, or hides the
 * original match score.
 */

export interface AlignmentReport {
  schemaVersion: 'jh-alignment-v1';
  /** The existing match score, unchanged and kept visible. */
  overallScore: number;
  essential: { total: number; covered: number; coverage: number };
  desirable: { total: number; covered: number; coverage: number };
  matchedTerms: { label: string; keyword?: string; evidence?: string }[];
  missing: { label: string; essential: boolean }[];
  /** Honest caveats: thin advert evidence, or a language credited from preferences not the CV text. */
  uncertainty: string[];
}

const ratio = (covered: number, total: number): number => (total === 0 ? 1 : Math.round((covered / total) * 100) / 100);

export function documentAlignment(match: MatchResult): AlignmentReport {
  const essential = match.hits.filter((h) => h.criterion.essential);
  const desirable = match.hits.filter((h) => !h.criterion.essential);
  const essCovered = essential.filter((h) => h.matched).length;
  const desCovered = desirable.filter((h) => h.matched).length;

  const matchedTerms = match.hits
    .filter((h) => h.matched)
    .map((h) => ({
      label: h.criterion.label,
      ...(h.keyword ? { keyword: h.keyword } : {}),
      ...(h.evidence ? { evidence: h.evidence } : {}),
    }));

  const missing = match.hits
    .filter((h) => !h.matched)
    .map((h) => ({ label: h.criterion.label, essential: h.criterion.essential }));

  const uncertainty: string[] = [];
  if (match.thinEvidence) uncertainty.push('The advert stated very few requirements, so this alignment is based on limited evidence.');
  if (match.hits.some((h) => h.statedLanguage)) uncertainty.push('A language requirement is credited from your stated preferences, not from CV text — confirm it is evidenced.');
  if (!match.eligible && match.missingCredential) uncertainty.push(`The role requires ${match.missingCredential}, which is not in your record.`);

  return {
    schemaVersion: 'jh-alignment-v1',
    overallScore: match.score,
    essential: { total: essential.length, covered: essCovered, coverage: ratio(essCovered, essential.length) },
    desirable: { total: desirable.length, covered: desCovered, coverage: ratio(desCovered, desirable.length) },
    matchedTerms,
    missing,
    uncertainty,
  };
}
