import { fail, int, object, onlyKeys, str } from './validate';

/**
 * V7 approved public compensation projection (§V7 overlay). A live public advert must carry an
 * approved, non-confidential pay projection: a worker gross band (no confidential margin, client
 * rate or internal cost), real benefits, and — only for umbrella assignments — the assignment
 * funding shown separately from an illustrative gross, never as a net-pay promise. Missing or
 * unapproved pay blocks live publication (R-T104).
 */

export const PAY_ROUTES = ['DIRECT_PAYE', 'UMBRELLA', 'PERMANENT', 'FIXED_TERM'] as const;
export type PayRoute = (typeof PAY_ROUTES)[number];
const PAY_UNITS = ['ANNUAL', 'HOUR', 'DAY', 'WEEK'] as const;
export const WORKER_BASES = ['SALARY', 'GROSS_WAGE'] as const;
export const PAY_FREQUENCIES = ['WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'OTHER_APPROVED'] as const;
export const BENEFIT_BASES = ['STATUTORY_ONLY', 'STATUTORY_AND_ACTUAL_ENHANCED'] as const;
export const BENEFIT_KINDS = ['STATUTORY', 'CONTRACTUAL_ENHANCED', 'CONDITIONAL_DISCRETIONARY'] as const;

export interface WorkerGross {
  currency: 'GBP';
  unit: (typeof PAY_UNITS)[number];
  basis: (typeof WORKER_BASES)[number];
  min_minor: number;
  max_minor: number;
}
export interface AssignmentFunding {
  currency: 'GBP';
  unit: (typeof PAY_UNITS)[number];
  basis: 'ASSIGNMENT_FUNDING';
  min_minor: number;
  max_minor: number;
}
export interface PublishedBenefit {
  name: string;
  kind: (typeof BENEFIT_KINDS)[number];
  wording: string;
  catalogue_revision_ref: string;
}
export interface PayPublication {
  job_ref: string;
  revision_ref: string;
  route: PayRoute;
  worker_gross: WorkerGross;
  assignment_funding?: AssignmentFunding;
  gross_illustration_note?: string;
  benefit_basis: (typeof BENEFIT_BASES)[number];
  benefits: PublishedBenefit[];
  pay_frequency: (typeof PAY_FREQUENCIES)[number];
  pay_hours_note: string;
  expires_at: string;
  approval_ref: string;
}

function band<B extends readonly string[]>(v: unknown, path: string, bases: B, units: readonly string[]): { currency: 'GBP'; unit: string; basis: B[number]; min_minor: number; max_minor: number } {
  const o = object(v, path);
  onlyKeys(o, ['currency', 'unit', 'basis', 'min_minor', 'max_minor'], path);
  if (o.currency !== 'GBP') fail(`${path}.currency`, 'must be GBP');
  if (!units.includes(o.unit as string)) fail(`${path}.unit`, 'is not an approved unit');
  if (!bases.includes(o.basis as string)) fail(`${path}.basis`, 'is not an approved basis');
  const min_minor = int(o.min_minor, `${path}.min_minor`, { min: 1 });
  const max_minor = int(o.max_minor, `${path}.max_minor`, { min: 1 });
  if (min_minor > max_minor) fail(path, 'min must not exceed max');
  return { currency: 'GBP', unit: o.unit as string, basis: o.basis as B[number], min_minor, max_minor };
}

export function validatePayPublication(input: unknown): PayPublication {
  const o = object(input, 'pay');
  onlyKeys(o, ['job_ref', 'revision_ref', 'route', 'worker_gross', 'assignment_funding', 'gross_illustration_note', 'benefit_basis', 'benefits', 'pay_frequency', 'pay_hours_note', 'expires_at', 'approval_ref'], 'pay');
  const job_ref = str(o.job_ref, 'pay.job_ref', { max: 100 });
  const revision_ref = str(o.revision_ref, 'pay.revision_ref', { max: 100 });
  if (!PAY_ROUTES.includes(o.route as PayRoute)) fail('pay.route', 'is not an approved route');
  const route = o.route as PayRoute;

  const wg = band(o.worker_gross, 'pay.worker_gross', WORKER_BASES, PAY_UNITS);
  if (wg.basis === 'SALARY' && wg.unit !== 'ANNUAL') fail('pay.worker_gross.unit', 'a salary must be annual');
  const worker_gross = wg as WorkerGross;

  if (!BENEFIT_BASES.includes(o.benefit_basis as (typeof BENEFIT_BASES)[number])) fail('pay.benefit_basis', 'is not an approved benefit basis');
  const benefit_basis = o.benefit_basis as (typeof BENEFIT_BASES)[number];

  if (!Array.isArray(o.benefits) || o.benefits.length < 1) fail('pay.benefits', 'at least one benefit is required');
  const benefits: PublishedBenefit[] = o.benefits.map((b, i) => {
    const bo = object(b, `pay.benefits[${i}]`);
    onlyKeys(bo, ['name', 'kind', 'wording', 'catalogue_revision_ref'], `pay.benefits[${i}]`);
    if (!BENEFIT_KINDS.includes(bo.kind as (typeof BENEFIT_KINDS)[number])) fail(`pay.benefits[${i}].kind`, 'is not an approved benefit kind');
    return {
      name: str(bo.name, `pay.benefits[${i}].name`, { max: 100 }),
      kind: bo.kind as (typeof BENEFIT_KINDS)[number],
      wording: str(bo.wording, `pay.benefits[${i}].wording`, { max: 1000 }),
      catalogue_revision_ref: str(bo.catalogue_revision_ref, `pay.benefits[${i}].catalogue_revision_ref`, { max: 100 }),
    };
  });
  if (benefit_basis === 'STATUTORY_ONLY') {
    if (!benefits.every((b) => b.kind === 'STATUTORY')) fail('pay.benefits', 'statutory-only publication may list statutory benefits only');
  } else if (!benefits.some((b) => b.kind === 'CONTRACTUAL_ENHANCED' || b.kind === 'CONDITIONAL_DISCRETIONARY')) {
    fail('pay.benefits', 'an enhanced benefit basis must list at least one enhanced or conditional benefit');
  }

  if (!PAY_FREQUENCIES.includes(o.pay_frequency as (typeof PAY_FREQUENCIES)[number])) fail('pay.pay_frequency', 'is not an approved frequency');
  const pay_frequency = o.pay_frequency as (typeof PAY_FREQUENCIES)[number];
  const pay_hours_note = str(o.pay_hours_note, 'pay.pay_hours_note', { max: 400 });
  const expires_at = str(o.expires_at, 'pay.expires_at', { max: 40 });
  const approval_ref = str(o.approval_ref, 'pay.approval_ref', { max: 100 });

  const out: PayPublication = { job_ref, revision_ref, route, worker_gross, benefit_basis, benefits, pay_frequency, pay_hours_note, expires_at, approval_ref };

  if (route === 'UMBRELLA') {
    if (!('assignment_funding' in o) || !('gross_illustration_note' in o)) fail('pay', 'an umbrella route needs assignment funding and a gross illustration note');
    out.assignment_funding = band(o.assignment_funding, 'pay.assignment_funding', ['ASSIGNMENT_FUNDING'] as const, PAY_UNITS) as AssignmentFunding;
    out.gross_illustration_note = str(o.gross_illustration_note, 'pay.gross_illustration_note', { min: 10, max: 1000 });
  } else if ('assignment_funding' in o || 'gross_illustration_note' in o) {
    fail('pay', 'assignment funding and a gross illustration note are only for an umbrella route');
  }

  return out;
}
