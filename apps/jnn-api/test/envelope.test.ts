import { describe, expect, it } from 'vitest';
import { InMemoryJnnRepository } from '../src/repository';
import { assertVersion, idempotencyScopeKey, runIdempotent, sha256, stableStringify } from '../src/envelope';
import { JnnError } from '../src/errors';

describe('command envelope (§6 idempotency + versioning)', () => {
  it('stableStringify is key-order independent', () => {
    expect(stableStringify({ a: 1, b: 2 })).toBe(stableStringify({ b: 2, a: 1 }));
    expect(sha256({ a: 1, b: 2 })).toBe(sha256({ b: 2, a: 1 }));
  });

  it('replays the stored receipt for the same key and body, without re-running', async () => {
    const repo = new InMemoryJnnRepository();
    const key = idempotencyScopeKey('mem_1', 'POST /x', 'ten_1', 'abc');
    const body = sha256({ n: 1 });
    let runs = 0;
    const produce = async () => {
      runs += 1;
      return { statusCode: 201, response: { id: 'created' } };
    };
    const first = await runIdempotent(repo, key, body, produce, '2027-01-01T00:00:00Z');
    const second = await runIdempotent(repo, key, body, produce, '2027-01-01T00:00:00Z');
    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.result.response).toEqual({ id: 'created' });
    expect(runs).toBe(1);
  });

  it('409s on the same key with a different body', async () => {
    const repo = new InMemoryJnnRepository();
    const key = idempotencyScopeKey('mem_1', 'POST /x', 'ten_1', 'abc');
    const produce = async () => ({ statusCode: 201, response: { ok: true } });
    await runIdempotent(repo, key, sha256({ n: 1 }), produce, '2027-01-01T00:00:00Z');
    await expect(runIdempotent(repo, key, sha256({ n: 2 }), produce, '2027-01-01T00:00:00Z')).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('assertVersion enforces optimistic concurrency (412)', () => {
    expect(() => assertVersion(3, 3)).not.toThrow();
    expect(() => assertVersion(3, undefined)).not.toThrow();
    try {
      assertVersion(3, 2);
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(JnnError);
      expect((e as JnnError).code).toBe('STALE_VERSION');
    }
  });
});
