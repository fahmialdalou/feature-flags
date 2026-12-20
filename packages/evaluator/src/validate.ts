import type { Operator, Snapshot } from './types.js';

const OPERATORS = new Set<Operator>(['in', 'notIn', 'contains', 'startsWith', 'endsWith', 'lt', 'lte', 'gt', 'gte']);

type Shape = Record<string, unknown>;
const isObject = (value: unknown): value is Shape =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(isString);
const isClauseValue = (value: unknown) => ['string', 'number', 'boolean'].includes(typeof value);

function isAttributeClause(value: unknown): boolean {
  return (
    isObject(value) &&
    isString(value['attribute']) &&
    OPERATORS.has(value['op'] as Operator) &&
    Array.isArray(value['values']) &&
    value['values'].every(isClauseValue)
  );
}

function isClause(value: unknown): boolean {
  if (isObject(value) && 'segment' in value) {
    return isString(value['segment']) && (value['negate'] === undefined || typeof value['negate'] === 'boolean');
  }
  return isAttributeClause(value);
}

function isServe(value: unknown): boolean {
  if (!isObject(value)) return false;
  if ('variation' in value) return isString(value['variation']);
  return (
    Array.isArray(value['rollout']) &&
    value['rollout'].every(
      (entry) => isObject(entry) && isString(entry['variation']) && Number.isInteger(entry['weight']),
    ) &&
    (value['bucketBy'] === undefined || isString(value['bucketBy']))
  );
}

function isFlag(key: string, value: unknown): boolean {
  if (!isObject(value) || value['key'] !== key || typeof value['version'] !== 'number' || !isString(value['salt'])) {
    return false;
  }
  if (value['clientSide'] !== undefined && typeof value['clientSide'] !== 'boolean') return false;
  const environment = value['environment'];
  return (
    Array.isArray(value['variations']) &&
    value['variations'].every(
      (variation) => isObject(variation) && isString(variation['key']) && 'value' in variation,
    ) &&
    isObject(environment) &&
    typeof environment['enabled'] === 'boolean' &&
    isString(environment['offVariation']) &&
    Array.isArray(environment['targets']) &&
    environment['targets'].every(
      (target) => isObject(target) && isString(target['variation']) && isStringArray(target['values']),
    ) &&
    Array.isArray(environment['rules']) &&
    environment['rules'].every(
      (rule) =>
        isObject(rule) &&
        isString(rule['id']) &&
        Array.isArray(rule['clauses']) &&
        rule['clauses'].every(isClause) &&
        isServe(rule['serve']),
    ) &&
    isServe(environment['fallthrough'])
  );
}

function isSegment(key: string, value: unknown): boolean {
  return (
    isObject(value) &&
    value['key'] === key &&
    isStringArray(value['included']) &&
    isStringArray(value['excluded']) &&
    Array.isArray(value['rules']) &&
    value['rules'].every(
      (rule) => isObject(rule) && Array.isArray(rule['clauses']) && rule['clauses'].every(isAttributeClause),
    )
  );
}

/**
 * Checks every flag and segment, not just the outer shape, so a client never swaps a good snapshot
 * for one it can only partly evaluate.
 */
export function isSnapshot(value: unknown): value is Snapshot {
  if (!isObject(value) || !isString(value['environment']) || typeof value['version'] !== 'number') return false;
  const { flags, segments } = value;
  return (
    isObject(flags) &&
    isObject(segments) &&
    Object.entries(flags).every(([key, flag]) => isFlag(key, flag)) &&
    Object.entries(segments).every(([key, segment]) => isSegment(key, segment))
  );
}
