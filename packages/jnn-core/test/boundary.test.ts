import { describe, expect, it } from 'vitest';
import { assertNoApplicantBilling, ContractError, isProductId, PRODUCT_IDS, validateSharedAiRequest } from '../src/index';
import requests from './fixtures/jnn_shared_ai_requests.json';

describe('hard boundary rules', () => {
  it('VERYX is never a product of this package', () => {
    expect(PRODUCT_IDS).toEqual(['OPENNJOB', 'JNN_R']);
    expect(isProductId('VERYX')).toBe(false);
    expect(isProductId('JNN_R')).toBe(true);
  });

  it('a billing-shaped field on a gateway envelope is refused by name', () => {
    for (const field of ['wallet_id', 'credit_balance', 'debit_amount_pence', 'acu_charge', 'ledger_ref']) {
      expect(() => assertNoApplicantBilling({ [field]: 'x' }, '')).toThrow(/never debits candidate credit/);
    }
  });

  it('a JNN_R AI request can never be shaped to debit an applicant', () => {
    const r = { ...(structuredClone(requests[0]) as Record<string, unknown>), product_id: 'JNN_R', applicant_debit_pence: 100 };
    expect(() => validateSharedAiRequest(r)).toThrow(ContractError);
  });
});
