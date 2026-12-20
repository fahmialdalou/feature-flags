export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type Variation = { key: string; value: JsonValue; name?: string };

export type Operator = 'in' | 'notIn' | 'contains' | 'startsWith' | 'endsWith' | 'lt' | 'lte' | 'gt' | 'gte';

export type ClauseValue = string | number | boolean;
export type AttributeClause = { attribute: string; op: Operator; values: ClauseValue[] };
export type SegmentClause = { segment: string; negate?: boolean };
export type Clause = AttributeClause | SegmentClause;

/** Weights are in thousandths of a percent: 100_000 is 100 %. */
export type WeightedVariation = { variation: string; weight: number };
export type Serve = { variation: string } | { rollout: WeightedVariation[]; bucketBy?: string };

export type Rule = { id: string; description?: string; clauses: Clause[]; serve: Serve };

export type Target = { variation: string; values: string[] };

export type FlagEnvironment = {
  enabled: boolean;
  offVariation: string;
  targets: Target[];
  rules: Rule[];
  fallthrough: Serve;
};

/** A flag as seen by one environment. */
export type Flag = {
  key: string;
  version: number;
  salt: string;
  variations: Variation[];
  environment: FlagEnvironment;
  /** Whether client (browser) keys may evaluate it. Evaluation itself ignores this. */
  clientSide?: boolean;
};

export type Segment = {
  key: string;
  included: string[];
  excluded: string[];
  rules: Array<{ clauses: AttributeClause[] }>;
};

/** Everything a server-side SDK needs to evaluate locally. */
export type Snapshot = {
  environment: string;
  version: number;
  flags: Record<string, Flag>;
  segments: Record<string, Segment>;
};

export type ContextValue = string | number | boolean | Array<string | number>;
export type Context = { key: string; [attribute: string]: ContextValue | undefined };

export type ErrorKind = 'FLAG_NOT_FOUND' | 'MALFORMED_FLAG' | 'MISSING_CONTEXT_KEY';

export type Reason =
  | { kind: 'OFF' }
  | { kind: 'TARGET_MATCH' }
  | { kind: 'RULE_MATCH'; ruleId: string; ruleIndex: number; inRollout: boolean }
  | { kind: 'FALLTHROUGH'; inRollout: boolean }
  | { kind: 'ERROR'; errorKind: ErrorKind };

export type Evaluation = { value: JsonValue; variation: string | null; reason: Reason; flagVersion: number | null };
