import { describe, expect, it } from 'vitest';
import { ContractError, assertNoAutomaticAdverse, isHumanAdjudicated, validateIntegrityEvent } from '../src/index';
import events from './fixtures/jnn_integrity_events.json';

describe('assessment integrity events (§18)', () => {
  it('validates every minimal integrity event fixture', () => {
    for (const e of events) {
      const r = validateIntegrityEvent(e);
      expect(r.product_id).toBe('JNN_R');
      expect(r.event_type).toBe(e.event_type);
    }
  });

  it('is product-scoped: another product id is refused', () => {
    expect(() => validateIntegrityEvent({ ...events[0], product_id: 'VERYX' })).toThrow(ContractError);
    expect(() => validateIntegrityEvent({ ...events[0], product_id: 'OPENNJOB' })).toThrow(ContractError);
  });

  it('refuses any key carrying private content (clipboard, camera, keystrokes, location)', () => {
    for (const extra of [{ clipboard: 'secret' }, { camera_frame: 'x' }, { keystrokes: '...' }, { precise_location: '51,0' }]) {
      expect(() => validateIntegrityEvent({ ...events[0], ...extra })).toThrow(ContractError);
    }
  });

  it('an integrity signal can never produce an automatic adverse outcome', () => {
    expect(() => assertNoAutomaticAdverse({ automatic: true, adverse: true })).toThrow(/human adjudicator/);
    expect(() => assertNoAutomaticAdverse({ automatic: false, adverse: true })).not.toThrow(); // a human may decide adverse
    expect(() => assertNoAutomaticAdverse({ automatic: true, adverse: false })).not.toThrow();
  });

  it('protocol-complete and equivalent-reviewed are human-adjudicated states', () => {
    expect(isHumanAdjudicated('PROTOCOL_COMPLETE_REVIEWED')).toBe(true);
    expect(isHumanAdjudicated('APPROVED_EQUIVALENT_REVIEWED')).toBe(true);
    expect(isHumanAdjudicated('ATTEMPT_ACTIVE')).toBe(false);
  });
});
