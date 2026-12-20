import { describe, expect, it } from 'vitest';
import { bucket, BUCKETS, evaluate, flagFor, murmur3, type Flag, type Segment } from '@switchyard/evaluator';

const base = (overrides: Partial<Flag['environment']> = {}): Flag => ({
  key: 'new-checkout',
  version: 3,
  salt: 's1',
  variations: [
    { key: 'on', value: true },
    { key: 'off', value: false },
  ],
  environment: {
    enabled: true,
    offVariation: 'off',
    targets: [],
    rules: [],
    fallthrough: { variation: 'on' },
    ...overrides,
  },
});

const betaTesters: Segment = {
  key: 'beta-testers',
  included: ['u-included'],
  excluded: ['u-excluded'],
  rules: [{ clauses: [{ attribute: 'email', op: 'endsWith', values: ['@velorn.example'] }] }],
};

describe('murmur3', () => {
  it('matches the reference vectors', () => {
    expect(murmur3('')).toBe(0);
    expect(murmur3('hello')).toBe(0x248bfa47);
    expect(murmur3('The quick brown fox jumps over the lazy dog')).toBe(0x2e4ff723);
    expect(murmur3('äöü')).toBe(murmur3('äöü'));
  });
});

describe('evaluate', () => {
  it('serves the off variation when disabled, whatever the rules say', () => {
    const flag = base({ enabled: false, targets: [{ variation: 'on', values: ['u1'] }] });
    expect(evaluate(flag, { key: 'u1' }, {}, null)).toMatchObject({ value: false, reason: { kind: 'OFF' } });
  });

  it('checks individual targets before rules', () => {
    const flag = base({
      targets: [{ variation: 'off', values: ['vip'] }],
      rules: [{ id: 'r1', clauses: [{ attribute: 'key', op: 'in', values: ['vip'] }], serve: { variation: 'on' } }],
    });
    expect(evaluate(flag, { key: 'vip' }, {}, null).reason).toEqual({ kind: 'TARGET_MATCH' });
  });

  it('applies rules top to bottom and requires every clause to match', () => {
    const flag = base({
      fallthrough: { variation: 'off' },
      rules: [
        {
          id: 'de-pro',
          clauses: [
            { attribute: 'country', op: 'in', values: ['DE', 'AT'] },
            { attribute: 'plan', op: 'in', values: ['pro'] },
          ],
          serve: { variation: 'on' },
        },
        { id: 'catch-de', clauses: [{ attribute: 'country', op: 'in', values: ['DE'] }], serve: { variation: 'off' } },
      ],
    });
    expect(evaluate(flag, { key: 'a', country: 'AT', plan: 'pro' }, {}, null)).toMatchObject({
      value: true,
      reason: { kind: 'RULE_MATCH', ruleId: 'de-pro', ruleIndex: 0 },
    });
    expect(evaluate(flag, { key: 'b', country: 'DE', plan: 'free' }, {}, null).reason).toMatchObject({
      ruleId: 'catch-de',
    });
    expect(evaluate(flag, { key: 'c', country: 'FR' }, {}, null).reason).toEqual({
      kind: 'FALLTHROUGH',
      inRollout: false,
    });
  });

  it('matches segments by exclusion, inclusion, then rules', () => {
    const flag = base({
      fallthrough: { variation: 'off' },
      rules: [{ id: 'beta', clauses: [{ segment: 'beta-testers' }], serve: { variation: 'on' } }],
    });
    const segments = { 'beta-testers': betaTesters };
    expect(evaluate(flag, { key: 'u-included' }, segments, null).value).toBe(true);
    expect(evaluate(flag, { key: 'u-excluded', email: 'x@velorn.example' }, segments, null).value).toBe(false);
    expect(evaluate(flag, { key: 'u9', email: 'ana@velorn.example' }, segments, null).value).toBe(true);
    expect(evaluate(flag, { key: 'u9', email: 'ana@other.example' }, segments, null).value).toBe(false);
    expect(evaluate(flag, { key: 'u-included' }, {}, null).value).toBe(false);
  });

  it('supports negated segments', () => {
    const flag = base({
      fallthrough: { variation: 'off' },
      rules: [{ id: 'not-beta', clauses: [{ segment: 'beta-testers', negate: true }], serve: { variation: 'on' } }],
    });
    expect(evaluate(flag, { key: 'u-included' }, { 'beta-testers': betaTesters }, null).value).toBe(false);
    expect(evaluate(flag, { key: 'someone' }, { 'beta-testers': betaTesters }, null).value).toBe(true);
  });

  it('compares numbers only with numbers and strings only with strings', () => {
    const rule = (op: 'gte' | 'startsWith', values: Array<string | number>) =>
      base({
        fallthrough: { variation: 'off' },
        rules: [{ id: 'r', clauses: [{ attribute: 'age', op, values }], serve: { variation: 'on' } }],
      });
    expect(evaluate(rule('gte', [18]), { key: 'a', age: 18 }, {}, null).value).toBe(true);
    expect(evaluate(rule('gte', [18]), { key: 'a', age: '18' }, {}, null).value).toBe(false);
    expect(evaluate(rule('startsWith', ['1']), { key: 'a', age: 18 }, {}, null).value).toBe(false);
  });

  it('treats array attributes as "any element" and notIn as "no element"', () => {
    const flag = (op: 'in' | 'notIn') =>
      base({
        fallthrough: { variation: 'off' },
        rules: [{ id: 'r', clauses: [{ attribute: 'groups', op, values: ['staff'] }], serve: { variation: 'on' } }],
      });
    expect(evaluate(flag('in'), { key: 'a', groups: ['beta', 'staff'] }, {}, null).value).toBe(true);
    expect(evaluate(flag('notIn'), { key: 'a', groups: ['beta', 'staff'] }, {}, null).value).toBe(false);
    expect(evaluate(flag('notIn'), { key: 'a', groups: ['beta'] }, {}, null).value).toBe(true);
    expect(evaluate(flag('notIn'), { key: 'a' }, {}, null).value).toBe(false);
  });

  it('returns the caller fallback with a reason instead of throwing', () => {
    expect(evaluate(undefined, { key: 'a' }, {}, 'fallback')).toMatchObject({
      value: 'fallback',
      reason: { kind: 'ERROR', errorKind: 'FLAG_NOT_FOUND' },
    });
    expect(evaluate(base(), { key: '' }, {}, 'fallback').reason).toEqual({
      kind: 'ERROR',
      errorKind: 'MISSING_CONTEXT_KEY',
    });
    const badWeights = base({ fallthrough: { rollout: [{ variation: 'on', weight: 10 }] } });
    expect(evaluate(badWeights, { key: 'a' }, {}, 'fallback').reason).toEqual({
      kind: 'ERROR',
      errorKind: 'MALFORMED_FLAG',
    });
    const unknownVariation = base({ fallthrough: { variation: 'missing' } });
    expect(evaluate(unknownVariation, { key: 'a' }, {}, 'fallback').value).toBe('fallback');
  });
});

describe('percentage rollouts', () => {
  const rollout = (percent: number): Flag =>
    base({
      fallthrough: {
        rollout: [
          { variation: 'on', weight: percent * 1000 },
          { variation: 'off', weight: BUCKETS - percent * 1000 },
        ],
      },
    });
  const users = Array.from({ length: 50_000 }, (_, index) => `user-${String(index)}`);
  const enabled = (flag: Flag) => new Set(users.filter((key) => evaluate(flag, { key }, {}, null).value === true));

  it('serves close to the configured share', () => {
    const share = enabled(rollout(25)).size / users.length;
    expect(share).toBeGreaterThan(0.24);
    expect(share).toBeLessThan(0.26);
  });

  it('is sticky: raising 10 % → 30 % only adds users', () => {
    const at10 = enabled(rollout(10));
    const at30 = enabled(rollout(30));
    expect([...at10].every((key) => at30.has(key))).toBe(true);
  });

  it('is independent per flag, so the same users are not always first', () => {
    const a = enabled(rollout(10));
    const b = enabled({ ...rollout(10), key: 'another-flag' });
    const overlap = [...a].filter((key) => b.has(key)).length / a.size;
    expect(overlap).toBeGreaterThan(0.07);
    expect(overlap).toBeLessThan(0.13);
  });

  it('can bucket by another attribute, e.g. a company, so whole accounts switch together', () => {
    const flag = base({
      fallthrough: {
        bucketBy: 'companyId',
        rollout: [
          { variation: 'on', weight: 50_000 },
          { variation: 'off', weight: 50_000 },
        ],
      },
    });
    const values = ['u1', 'u2', 'u3', 'u4'].map((key) => evaluate(flag, { key, companyId: 'acme' }, {}, null).value);
    expect(new Set(values).size).toBe(1);
    expect(evaluate(flag, { key: 'u5' }, {}, null).reason).toEqual({ kind: 'FALLTHROUGH', inRollout: false });
  });

  it('reports bucket positions in range', () => {
    for (const key of users.slice(0, 1000)) {
      const position = bucket('f', 's', key);
      expect(position).toBeGreaterThanOrEqual(0);
      expect(position).toBeLessThan(BUCKETS);
    }
  });
});

describe('hostile keys and attribute types', () => {
  it('never resolves inherited properties as attributes, segments or flags', () => {
    const rule = (attribute: string, op: 'in' | 'notIn') =>
      base({ rules: [{ id: 'r', clauses: [{ attribute, op, values: ['x'] }], serve: { variation: 'on' } }] });
    expect(evaluate(rule('toString', 'notIn'), { key: 'u' }, {}, null).reason.kind).toBe('FALLTHROUGH');
    expect(evaluate(rule('constructor', 'notIn'), { key: 'u' }, {}, null).reason.kind).toBe('FALLTHROUGH');

    const bySegment = base({ rules: [{ id: 'r', clauses: [{ segment: 'constructor' }], serve: { variation: 'on' } }] });
    expect(evaluate(bySegment, { key: 'u' }, {}, null).reason.kind).toBe('FALLTHROUGH');

    const snapshot = { environment: 'e', version: 1, flags: {}, segments: {} };
    expect(flagFor(snapshot, 'constructor')).toBeUndefined();
    expect(evaluate(flagFor(snapshot, 'constructor'), { key: 'u' }, {}, null).reason).toEqual({
      kind: 'ERROR',
      errorKind: 'FLAG_NOT_FOUND',
    });
  });

  it('does not put everyone in one bucket when bucketBy names an inherited property', () => {
    const flag = base({
      fallthrough: { bucketBy: 'constructor', rollout: [{ variation: 'on', weight: 100_000 }] },
    });
    expect(evaluate(flag, { key: 'u' }, {}, null).reason).toEqual({ kind: 'FALLTHROUGH', inRollout: false });
  });

  it('matches boolean attributes against boolean clause values', () => {
    const flag = base({
      rules: [{ id: 'r', clauses: [{ attribute: 'beta', op: 'in', values: [true] }], serve: { variation: 'on' } }],
    });
    expect(evaluate(flag, { key: 'u', beta: true }, {}, null).reason.kind).toBe('RULE_MATCH');
    expect(evaluate(flag, { key: 'u', beta: false }, {}, null).reason.kind).toBe('FALLTHROUGH');
    expect(evaluate(flag, { key: 'u', beta: 'true' }, {}, null).reason.kind).toBe('FALLTHROUGH');
  });
});
