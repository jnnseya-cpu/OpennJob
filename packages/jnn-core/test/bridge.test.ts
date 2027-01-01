import { describe, expect, it } from 'vitest';
import { assertBridgeEnabled, BRIDGE_ENABLED, ContractError, validateBridgeEvent } from '../src/index';
import events from './fixtures/workforce_bridge_events.json';

describe('optional workforce bridge', () => {
  it('is off by default and refuses to process until enabled', () => {
    expect(BRIDGE_ENABLED).toBe(false);
    expect(() => assertBridgeEnabled()).toThrow(/bridge is off/);
    expect(() => assertBridgeEnabled(true)).not.toThrow();
  });

  it('accepts every synthetic event and keeps each event id unique', () => {
    for (const e of events) expect(validateBridgeEvent(e).type).toBe(e.type);
    expect(new Set(events.map((e) => e.event_id)).size).toBe(events.length);
  });

  const clone = (i: number) => structuredClone(events[i]) as { producer: string; data: Record<string, unknown> };

  it('rejects a forbidden personal-data field smuggled into the payload', () => {
    const e = clone(1);
    e.data.bank_account = 'FORBIDDEN_SYNTHETIC';
    expect(() => validateBridgeEvent(e)).toThrow(/not an allowed field/);
  });

  it('rejects an umbrella placement with no chain version', () => {
    const e = clone(6);
    expect(e.data.route).toBe('UMBRELLA_EMPLOYMENT_SUPPLY');
    delete e.data.chain_version;
    expect(() => validateBridgeEvent(e)).toThrow(/chain_version/);
  });

  it('rejects an event whose producer is not the one the contract binds to', () => {
    const e = clone(1); // PlacementRequested.v1 must come from JNN_R
    e.producer = 'VERYX';
    expect(() => validateBridgeEvent(e)).toThrow(/producer/);
  });

  it('rejects an unknown event type', () => {
    expect(() => validateBridgeEvent({ ...clone(0), type: 'Something.v9' })).toThrow(ContractError);
  });
});
