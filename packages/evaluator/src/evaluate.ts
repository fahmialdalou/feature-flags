import { bucket, BUCKETS } from './hash.js';
import type {
  AttributeClause,
  Clause,
  ClauseValue,
  Context,
  ContextValue,
  Evaluation,
  Flag,
  JsonValue,
  Reason,
  Segment,
  Serve,
  Snapshot,
} from './types.js';

type Resolved = { variation: string; inRollout: boolean } | null;

class MalformedFlag extends Error {}

/** Own properties only: `constructor` or `toString` must not resolve to something inherited from Object. */
function attributeOf(context: Context, attribute: string): ContextValue | undefined {
  if (attribute === 'key') return context.key;
  return Object.hasOwn(context, attribute) ? context[attribute] : undefined;
}

function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Looks a flag up by key without reaching inherited properties such as `constructor`. */
export function flagFor(snapshot: Snapshot, key: string): Flag | undefined {
  return own(snapshot.flags, key);
}

function matchOne(actual: string | number | boolean, op: AttributeClause['op'], expected: ClauseValue): boolean {
  switch (op) {
    case 'in':
      return actual === expected;
    case 'notIn':
      return actual !== expected;
    case 'contains':
      return typeof actual === 'string' && typeof expected === 'string' && actual.includes(expected);
    case 'startsWith':
      return typeof actual === 'string' && typeof expected === 'string' && actual.startsWith(expected);
    case 'endsWith':
      return typeof actual === 'string' && typeof expected === 'string' && actual.endsWith(expected);
    case 'lt':
      return typeof actual === 'number' && typeof expected === 'number' && actual < expected;
    case 'lte':
      return typeof actual === 'number' && typeof expected === 'number' && actual <= expected;
    case 'gt':
      return typeof actual === 'number' && typeof expected === 'number' && actual > expected;
    case 'gte':
      return typeof actual === 'number' && typeof expected === 'number' && actual >= expected;
  }
}

export function matchesAttributeClause(context: Context, clause: AttributeClause): boolean {
  const raw = attributeOf(context, clause.attribute);
  if (raw === undefined) return false;
  const actuals = Array.isArray(raw) ? raw : [raw];
  if (clause.op === 'notIn') {
    return actuals.every((actual) => clause.values.every((expected) => matchOne(actual, 'notIn', expected)));
  }
  return actuals.some((actual) => clause.values.some((expected) => matchOne(actual, clause.op, expected)));
}

export function matchesSegment(context: Context, segment: Segment): boolean {
  if (segment.excluded.includes(context.key)) return false;
  if (segment.included.includes(context.key)) return true;
  return segment.rules.some((rule) => rule.clauses.every((clause) => matchesAttributeClause(context, clause)));
}

function matchesClause(context: Context, clause: Clause, segments: Record<string, Segment>): boolean {
  if ('segment' in clause) {
    const segment = own(segments, clause.segment);
    const matched = segment ? matchesSegment(context, segment) : false;
    return clause.negate ? !matched : matched;
  }
  return matchesAttributeClause(context, clause);
}

function resolveServe(flag: Flag, serve: Serve, context: Context): Resolved {
  if ('variation' in serve) return { variation: serve.variation, inRollout: false };
  const total = serve.rollout.reduce((sum, entry) => sum + entry.weight, 0);
  if (total !== BUCKETS || serve.rollout.some((entry) => entry.weight < 0)) throw new MalformedFlag();
  const by = serve.bucketBy ?? 'key';
  const value = attributeOf(context, by);
  if (value === undefined || Array.isArray(value)) return null;
  const position = bucket(flag.key, flag.salt, String(value));
  let upper = 0;
  for (const entry of serve.rollout) {
    upper += entry.weight;
    if (position < upper) return { variation: entry.variation, inRollout: true };
  }
  throw new MalformedFlag();
}

function result(flag: Flag, variationKey: string, reason: Reason, fallback: JsonValue): Evaluation {
  const variation = flag.variations.find((entry) => entry.key === variationKey);
  if (!variation) return error('MALFORMED_FLAG', fallback, flag.version);
  return { value: variation.value, variation: variation.key, reason, flagVersion: flag.version };
}

function error(
  errorKind: Extract<Reason, { kind: 'ERROR' }>['errorKind'],
  fallback: JsonValue,
  version: number | null,
) {
  return { value: fallback, variation: null, reason: { kind: 'ERROR', errorKind }, flagVersion: version } as const;
}

/**
 * Evaluates one flag for one context. Order: off → individual targets → rules top to bottom → fallthrough.
 * Never throws: anything unexpected returns the caller's fallback with an ERROR reason.
 */
export function evaluate(
  flag: Flag | undefined,
  context: Context,
  segments: Record<string, Segment>,
  fallback: JsonValue,
): Evaluation {
  if (!flag) return error('FLAG_NOT_FOUND', fallback, null);
  if (typeof context.key !== 'string' || context.key === '')
    return error('MISSING_CONTEXT_KEY', fallback, flag.version);
  const env = flag.environment;

  try {
    if (!env.enabled) return result(flag, env.offVariation, { kind: 'OFF' }, fallback);

    const target = env.targets.find((entry) => entry.values.includes(context.key));
    if (target) return result(flag, target.variation, { kind: 'TARGET_MATCH' }, fallback);

    for (const [ruleIndex, rule] of env.rules.entries()) {
      if (rule.clauses.every((clause) => matchesClause(context, clause, segments))) {
        const resolved = resolveServe(flag, rule.serve, context);
        if (resolved) {
          return result(
            flag,
            resolved.variation,
            { kind: 'RULE_MATCH', ruleId: rule.id, ruleIndex, inRollout: resolved.inRollout },
            fallback,
          );
        }
      }
    }

    const resolved = resolveServe(flag, env.fallthrough, context);
    if (!resolved) return result(flag, env.offVariation, { kind: 'FALLTHROUGH', inRollout: false }, fallback);
    return result(flag, resolved.variation, { kind: 'FALLTHROUGH', inRollout: resolved.inRollout }, fallback);
  } catch {
    return error('MALFORMED_FLAG', fallback, flag.version);
  }
}

export function evaluateAll(snapshot: Snapshot, context: Context): Record<string, Evaluation> {
  return Object.fromEntries(
    Object.values(snapshot.flags).map((flag) => [flag.key, evaluate(flag, context, snapshot.segments, null)]),
  );
}
