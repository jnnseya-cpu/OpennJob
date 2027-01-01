import { fail } from './validate';

/**
 * The only products that may originate a request on the shared gateways. VERYX is never one of
 * them: JNN-R reuses OpennJob's infrastructure but is its own product and never presents itself as
 * VERYX. (JNN Requirements v3, §15.4 and the R53 boundary gate.)
 *
 * VERYX appears in exactly one place in this package — as the external counterparty on the OPTIONAL
 * workforce bridge (see `bridge.ts`), which is off by default. It is never a product id here.
 */
export const PRODUCT_IDS = ['OPENNJOB', 'JNN_R'] as const;
export type ProductId = (typeof PRODUCT_IDS)[number];

export function isProductId(v: unknown): v is ProductId {
  return typeof v === 'string' && (PRODUCT_IDS as readonly string[]).includes(v);
}

/**
 * Field-name hints for money that belongs to a person's own balance. The shared AI gateway request
 * and the comms command are `additionalProperties: false`, so an unknown field is already rejected;
 * this extra guard turns a billing-shaped field into a clear, named refusal. A JNN-R request must
 * never be able to debit an applicant's credit — JNN is free to candidates and never invokes
 * pay-as-you-go billing. (JNN Requirements v3, R35.)
 */
const APPLICANT_BILLING_HINTS = /(wallet|credit|debit|charge|balance|ledger|invoice|payment|acu|paygo)/i;

/** Throws if any key on a gateway envelope looks like it would touch an applicant's balance. */
export function assertNoApplicantBilling(obj: Record<string, unknown>, path: string): void {
  for (const k of Object.keys(obj)) {
    if (APPLICANT_BILLING_HINTS.test(k)) fail(path ? `${path}.${k}` : k, 'a shared-gateway request never carries billing for an applicant (JNN never debits candidate credit)');
  }
}
