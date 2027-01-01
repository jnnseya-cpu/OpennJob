import { describe, expect, it } from 'vitest';
import { ContractError, validateSharedAiRequest } from '../src/index';
import requests from './fixtures/jnn_shared_ai_requests.json';

describe('shared AI gateway request contract', () => {
  it('accepts every synthetic example and preserves the product id', () => {
    for (const r of requests) {
      const parsed = validateSharedAiRequest(r);
      expect(parsed.product_id).toBe(r.product_id);
      expect(parsed.financial_limit_pence).toBeGreaterThanOrEqual(0);
    }
  });

  const base = () => structuredClone(requests[0]) as Record<string, unknown>;

  it('rejects VERYX as a product id', () => {
    expect(() => validateSharedAiRequest({ ...base(), product_id: 'VERYX' })).toThrow(ContractError);
  });

  it('rejects a field that would touch an applicant wallet', () => {
    expect(() => validateSharedAiRequest({ ...base(), opennjob_wallet_id: 'forbidden_synthetic' })).toThrow(/never debits candidate credit|not an allowed field/);
  });

  it('rejects a negative financial limit', () => {
    expect(() => validateSharedAiRequest({ ...base(), financial_limit_pence: -1 })).toThrow(ContractError);
  });

  it('rejects a missing required field', () => {
    const o = base();
    delete o.trace_id;
    expect(() => validateSharedAiRequest(o)).toThrow(/trace_id/);
  });

  it('rejects a deadline that is not an RFC3339 date-time', () => {
    expect(() => validateSharedAiRequest({ ...base(), deadline: 'tomorrow' })).toThrow(/deadline/);
  });
});
