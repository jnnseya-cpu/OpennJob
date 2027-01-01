import { describe, expect, it } from 'vitest';
import { ContractError, validateSharedCommsCommand } from '../src/index';
import commands from './fixtures/jnn_comms_commands.json';

describe('shared communications gateway command contract', () => {
  it('accepts every synthetic example', () => {
    for (const c of commands) expect(validateSharedCommsCommand(c).producer_product).toBe(c.producer_product);
  });

  it('every command is uniquely keyed by producer, tenant and idempotency key', () => {
    const keys = commands.map((c) => `${c.producer_product}|${c.tenant_id}|${c.idempotency_key}`);
    expect(new Set(keys).size).toBe(commands.length);
  });

  const base = () => structuredClone(commands[0]) as Record<string, unknown>;

  it('rejects VERYX as the producer', () => {
    expect(() => validateSharedCommsCommand({ ...base(), producer_product: 'VERYX' })).toThrow(ContractError);
  });

  it('rejects raw recipient detail smuggled in as an extra field', () => {
    expect(() => validateSharedCommsCommand({ ...base(), email_address: 'synthetic@example.invalid' })).toThrow(/not an allowed field/);
  });

  it('rejects an unknown purpose', () => {
    expect(() => validateSharedCommsCommand({ ...base(), purpose: 'SELL_DATA' })).toThrow(/purpose/);
  });
});
