import { describe, expect, it } from 'vitest';
import { ContractError, classifyDistance, geodesicDistanceMetres, MAX_DISTANCE_METRES, REVIEWER_ISSUED_CLEARANCES, validateLocalClearanceStatus } from '../src/index';
import distanceVectors from './fixtures/local_distance_vectors.json';
import clearanceFixtures from './fixtures/local_clearance_status.json';

describe('30-mile local policy (§17)', () => {
  it('classifies every distance vector as specified', () => {
    for (const v of distanceVectors) {
      expect(classifyDistance(v.distance_metres, v.uncertainty_metres)).toBe(v.expected);
    }
  });

  it('30 miles is exactly 48280.32 m and is inclusive', () => {
    expect(MAX_DISTANCE_METRES).toBe('48280.32');
    expect(classifyDistance('48280.32', '0')).toBe('PROVISIONAL_IN_RADIUS'); // inclusive
    expect(classifyDistance('48280.320001', '0')).toBe('PROVISIONAL_OUTSIDE_RADIUS');
  });

  it('the §17 example set: 24mi in, 30.000 in, 30.001 out (not auto-declined), boundary needs review', () => {
    const mile = 1609.344;
    expect(classifyDistance((24 * mile).toFixed(6), '0')).toBe('PROVISIONAL_IN_RADIUS');
    expect(classifyDistance((29.999 * mile).toFixed(6), '0')).toBe('PROVISIONAL_IN_RADIUS');
    expect(classifyDistance((30 * mile).toFixed(6), '0')).toBe('PROVISIONAL_IN_RADIUS');
    expect(classifyDistance((30.001 * mile).toFixed(6), '0')).toBe('PROVISIONAL_OUTSIDE_RADIUS');
    expect(classifyDistance((50 * mile).toFixed(6), '0')).toBe('PROVISIONAL_OUTSIDE_RADIUS');
  });

  it('a missing distance or a missing uncertainty bound is REVIEW_REQUIRED, never zero', () => {
    expect(classifyDistance(null, null)).toBe('REVIEW_REQUIRED');
    expect(classifyDistance('46670.976', null)).toBe('REVIEW_REQUIRED');
  });

  it('geodesic distance on WGS84 is deterministic and sane (London → ~distance)', () => {
    // Two synthetic coordinates ~5km apart; assert it is close to 5km, not degrees or road miles.
    const d = geodesicDistanceMetres({ lat: 51.5, lon: -0.1 }, { lat: 51.5, lon: -0.02814 });
    expect(d).toBeGreaterThan(4900);
    expect(d).toBeLessThan(5100);
    expect(geodesicDistanceMetres({ lat: 51.5, lon: -0.1 }, { lat: 51.5, lon: -0.1 })).toBe(0);
  });
});

describe('local clearance status contract (§17 L05)', () => {
  it('validates every fixture (JNN_R and VERYX producers)', () => {
    for (const f of clearanceFixtures) {
      const r = validateLocalClearanceStatus(f);
      expect(r.status).toBe(f.status);
    }
  });

  it('a verified/adjustment clearance must name the human reviewer and evidence', () => {
    for (const status of REVIEWER_ISSUED_CLEARANCES) {
      expect(() => validateLocalClearanceStatus({ schema_version: 1, producer_product: 'JNN_R', case_ref: 'c', tenant_ref: 't', employer_ref: 'e', base_version_ref: 'b', policy_version_ref: 'p', status })).toThrow(ContractError);
    }
  });

  it('never accepts an address, postcode or coordinate key', () => {
    expect(() => validateLocalClearanceStatus({ schema_version: 1, producer_product: 'JNN_R', case_ref: 'c', tenant_ref: 't', employer_ref: 'e', base_version_ref: 'b', policy_version_ref: 'p', status: 'REVIEW_REQUIRED', postcode: 'SW1A 1AA' })).toThrow(ContractError);
  });
});
