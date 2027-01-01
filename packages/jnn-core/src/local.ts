import { fail, object, oneOf, onlyKeys, requireKeys, str } from './validate';

/**
 * JNN 30-mile local workforce policy (JNN Requirements v5, §17). The gate is a straight-line WGS84
 * geodesic radius of exactly 30 statute miles — 30 × 1609.344 = 48,280.32 m, inclusive. The
 * classification is deterministic and decided from EXACT metres (never a rounded display), widened
 * only by a measurement-uncertainty band, never to compensate for low supply. A provisional status
 * is candidate discovery, not a decision: a human reviewer with authorised evidence issues the
 * final VERIFIED/ADJUSTMENT clearance, and a home address never enters a score, prompt or event.
 */

/** 30 statute miles in metres, exact: 30 × 1609.344. */
export const MAX_DISTANCE_METRES = '48280.32';
export const DISTANCE_METHOD = 'GEODESIC_WGS84';

export type ProvisionalDistanceState = 'PROVISIONAL_IN_RADIUS' | 'PROVISIONAL_OUTSIDE_RADIUS' | 'BOUNDARY_REVIEW' | 'REVIEW_REQUIRED';

/** The full LocationCase lifecycle (§17 L04). */
export type LocationCaseState =
  | 'NOT_COLLECTED' | 'EVIDENCE_PENDING' | 'PROVISIONAL_IN_RADIUS' | 'PROVISIONAL_OUTSIDE_RADIUS'
  | 'BOUNDARY_REVIEW' | 'RELOCATION_PENDING' | 'REVIEW_REQUIRED' | 'VERIFIED_IN_RADIUS'
  | 'VERIFIED_OUTSIDE_RADIUS' | 'LEGAL_ADJUSTMENT_APPROVED' | 'SUPERSEDED';
export const LOCATION_CASE_STATES: readonly LocationCaseState[] = [
  'NOT_COLLECTED', 'EVIDENCE_PENDING', 'PROVISIONAL_IN_RADIUS', 'PROVISIONAL_OUTSIDE_RADIUS',
  'BOUNDARY_REVIEW', 'RELOCATION_PENDING', 'REVIEW_REQUIRED', 'VERIFIED_IN_RADIUS',
  'VERIFIED_OUTSIDE_RADIUS', 'LEGAL_ADJUSTMENT_APPROVED', 'SUPERSEDED',
];

const DECIMAL = /^[0-9]+(\.[0-9]+)?$/;

/** Parse a non-negative decimal metre string to an exact integer scaled to 1e6 (micrometres). */
function toScaled(value: string, path: string): bigint {
  if (!DECIMAL.test(value)) fail(path, 'must be a non-negative decimal');
  const [whole, frac = ''] = value.split('.');
  if (frac.length > 6) fail(path, 'at most 6 decimal places are supported');
  return BigInt(whole + frac.padEnd(6, '0'));
}

const THRESHOLD = toScaled(MAX_DISTANCE_METRES, 'threshold');

/**
 * Classify an exact geodesic distance against the 30-mile threshold, widened by a conservative
 * measurement-uncertainty band. With d the distance and u the uncertainty (both in metres, as
 * exact decimal strings), min = max(0, d−u) and max = d + u. If either is unknown (null), the case
 * is REVIEW_REQUIRED — a missing bound is never treated as zero. The threshold is inclusive.
 */
export function classifyDistance(distanceMetres: string | null, uncertaintyMetres: string | null): ProvisionalDistanceState {
  if (distanceMetres === null || uncertaintyMetres === null) return 'REVIEW_REQUIRED';
  const d = toScaled(distanceMetres, 'distance_metres');
  const u = toScaled(uncertaintyMetres, 'uncertainty_metres');
  const min = d - u < 0n ? 0n : d - u;
  const max = d + u;
  if (max <= THRESHOLD) return 'PROVISIONAL_IN_RADIUS';
  if (min > THRESHOLD) return 'PROVISIONAL_OUTSIDE_RADIUS';
  return 'BOUNDARY_REVIEW';
}

export interface GeoCoordinate {
  lat: number;
  lon: number;
}

/**
 * Geodesic distance on the WGS84 ellipsoid (Vincenty inverse), in metres. Used only where an
 * approved geo service is unavailable and authorised coordinates are supplied; the result is fed to
 * `classifyDistance` with a measurement-uncertainty band. Never road miles, degree differences or
 * LLM arithmetic. Returns NaN for the rare antipodal non-convergence (the caller treats NaN as an
 * unknown distance → REVIEW_REQUIRED).
 */
export function geodesicDistanceMetres(a: GeoCoordinate, b: GeoCoordinate): number {
  const A = 6378137.0;
  const F = 1 / 298.257223563;
  const B = A * (1 - F);
  const toRad = (d: number): number => (d * Math.PI) / 180;
  const L = toRad(b.lon - a.lon);
  const U1 = Math.atan((1 - F) * Math.tan(toRad(a.lat)));
  const U2 = Math.atan((1 - F) * Math.tan(toRad(b.lat)));
  const sinU1 = Math.sin(U1), cosU1 = Math.cos(U1);
  const sinU2 = Math.sin(U2), cosU2 = Math.cos(U2);
  let lambda = L;
  let lambdaPrev = 0;
  let iter = 0;
  let cosSqAlpha = 0, sinSigma = 0, cos2SigmaM = 0, cosSigma = 0, sigma = 0;
  do {
    const sinLambda = Math.sin(lambda), cosLambda = Math.cos(lambda);
    sinSigma = Math.sqrt((cosU2 * sinLambda) ** 2 + (cosU1 * sinU2 - sinU1 * cosU2 * cosLambda) ** 2);
    if (sinSigma === 0) return 0; // coincident points
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    cosSqAlpha = 1 - sinAlpha * sinAlpha;
    cos2SigmaM = cosSqAlpha === 0 ? 0 : cosSigma - (2 * sinU1 * sinU2) / cosSqAlpha;
    const C = (F / 16) * cosSqAlpha * (4 + F * (4 - 3 * cosSqAlpha));
    lambdaPrev = lambda;
    lambda = L + (1 - C) * F * sinAlpha * (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
  } while (Math.abs(lambda - lambdaPrev) > 1e-12 && ++iter < 1000);
  if (iter >= 1000) return NaN; // failed to converge (near-antipodal)
  const uSq = (cosSqAlpha * (A * A - B * B)) / (B * B);
  const Acoef = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const Bcoef = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  const deltaSigma = Bcoef * sinSigma * (cos2SigmaM + (Bcoef / 4) * (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) - (Bcoef / 6) * cos2SigmaM * (-3 + 4 * sinSigma * sinSigma) * (-3 + 4 * cos2SigmaM * cos2SigmaM)));
  return B * Acoef * (sigma - deltaSigma);
}

// ---- Minimal local-clearance status contract (§17 L05, no location PII) ----

export type ClearanceStatus =
  | 'REVIEW_REQUIRED' | 'PROVISIONAL_IN_RADIUS' | 'PROVISIONAL_OUTSIDE_RADIUS' | 'BOUNDARY_REVIEW'
  | 'RELOCATION_PENDING' | 'VERIFIED_IN_RADIUS' | 'VERIFIED_OUTSIDE_RADIUS' | 'LEGAL_ADJUSTMENT_APPROVED' | 'SUPERSEDED';
export const CLEARANCE_STATUSES: readonly ClearanceStatus[] = [
  'REVIEW_REQUIRED', 'PROVISIONAL_IN_RADIUS', 'PROVISIONAL_OUTSIDE_RADIUS', 'BOUNDARY_REVIEW',
  'RELOCATION_PENDING', 'VERIFIED_IN_RADIUS', 'VERIFIED_OUTSIDE_RADIUS', 'LEGAL_ADJUSTMENT_APPROVED', 'SUPERSEDED',
];
/** The three statuses that can only be issued by an authorised human reviewer with evidence. */
export const REVIEWER_ISSUED_CLEARANCES: readonly ClearanceStatus[] = ['VERIFIED_IN_RADIUS', 'VERIFIED_OUTSIDE_RADIUS', 'LEGAL_ADJUSTMENT_APPROVED'];

export type LocalProducer = 'JNN_R' | 'VERYX';

export interface LocalClearanceStatusRecord {
  schema_version: 1;
  producer_product: LocalProducer;
  case_ref: string;
  tenant_ref: string;
  employer_ref: string;
  base_version_ref: string;
  policy_version_ref: string;
  status: ClearanceStatus;
  reviewer_ref?: string;
  approved_evidence_ref?: string;
}

const REF = { min: 1, max: 80, pattern: /^[A-Za-z0-9_-]{1,80}$/ } as const;
const REQUIRED: readonly string[] = ['schema_version', 'producer_product', 'case_ref', 'tenant_ref', 'employer_ref', 'base_version_ref', 'policy_version_ref', 'status'];
const OPTIONAL: readonly string[] = ['reviewer_ref', 'approved_evidence_ref'];

/**
 * Validate a minimal local-clearance status record — the only thing that may cross a handoff
 * boundary. It carries opaque refs and a status, NEVER an address, postcode or coordinate. A
 * verified or legal-adjustment clearance must name the human reviewer and the approved evidence.
 */
export function validateLocalClearanceStatus(input: unknown): LocalClearanceStatusRecord {
  const o = object(input, '');
  onlyKeys(o, [...REQUIRED, ...OPTIONAL], '');
  requireKeys(o, REQUIRED, '');
  if (o.schema_version !== 1) fail('schema_version', 'must be 1');
  const status = oneOf(o.status, CLEARANCE_STATUSES, 'status');
  const record: LocalClearanceStatusRecord = {
    schema_version: 1,
    producer_product: oneOf(o.producer_product, ['JNN_R', 'VERYX'] as const, 'producer_product'),
    case_ref: str(o.case_ref, 'case_ref', REF),
    tenant_ref: str(o.tenant_ref, 'tenant_ref', REF),
    employer_ref: str(o.employer_ref, 'employer_ref', REF),
    base_version_ref: str(o.base_version_ref, 'base_version_ref', REF),
    policy_version_ref: str(o.policy_version_ref, 'policy_version_ref', REF),
    status,
  };
  if (REVIEWER_ISSUED_CLEARANCES.includes(status)) {
    record.reviewer_ref = str(o.reviewer_ref, 'reviewer_ref', REF);
    record.approved_evidence_ref = str(o.approved_evidence_ref, 'approved_evidence_ref', REF);
  } else {
    if (o.reviewer_ref !== undefined) record.reviewer_ref = str(o.reviewer_ref, 'reviewer_ref', REF);
    if (o.approved_evidence_ref !== undefined) record.approved_evidence_ref = str(o.approved_evidence_ref, 'approved_evidence_ref', REF);
  }
  return record;
}
