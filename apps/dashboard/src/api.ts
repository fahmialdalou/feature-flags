export type Role = 'VIEWER' | 'EDITOR' | 'OWNER';
export type Me = { id: string; email: string; name: string; role: Role };
export type Environment = { key: string; name: string; protected: boolean; configVersion: number };
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type Variation = { key: string; name: string; value: JsonValue };
export type Operator = 'in' | 'notIn' | 'contains' | 'startsWith' | 'endsWith' | 'lt' | 'lte' | 'gt' | 'gte';
export type ClauseValue = string | number | boolean;
export type AttributeClause = { attribute: string; op: Operator; values: ClauseValue[] };
export type Clause = AttributeClause | { segment: string; negate?: boolean };
export type Serve =
  { variation: string } | { rollout: Array<{ variation: string; weight: number }>; bucketBy?: string };
export type Rule = { id: string; description?: string; clauses: Clause[]; serve: Serve };
export type Target = { variation: string; values: string[] };
export type FlagEnvironment = {
  enabled: boolean;
  offVariation: string;
  targets: Target[];
  rules: Rule[];
  fallthrough: Serve;
  version: number;
  updatedAt: string;
};
export type FlagSummary = {
  key: string;
  name: string;
  description: string;
  archived: boolean;
  clientSide: boolean;
  updatedAt: string;
  environments: Record<string, { enabled: boolean; rules: number }>;
};
export type FlagDetail = Omit<FlagSummary, 'environments'> & {
  variations: Variation[];
  environments: Record<string, FlagEnvironment>;
};
export type SegmentSummary = {
  key: string;
  name: string;
  description: string;
  included: number;
  excluded: number;
  rules: number;
  updatedAt: string;
};
export type Segment = {
  key: string;
  name: string;
  description: string;
  included: string[];
  excluded: string[];
  rules: Array<{ clauses: AttributeClause[] }>;
  version: number;
};
export type ApiKey = {
  id: string;
  name: string;
  kind: 'SERVER' | 'CLIENT';
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};
export type AuditEntry = {
  id: string;
  at: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityKey: string;
  environment: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};
export type Evaluation = {
  value: JsonValue;
  variation: string | null;
  reason: { kind: string; ruleId?: string; inRollout?: boolean; errorKind?: string };
};

/** FormData values are strings for text inputs; files and missing fields become ''. */
export function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/** An error message for people, including which fields failed validation. */
export function describeError(caught: unknown, fallback = 'Something went wrong'): string {
  if (!(caught instanceof ApiError)) return caught instanceof Error ? caught.message : fallback;
  const details = Array.isArray(caught.details)
    ? (caught.details as Array<{ path?: string; message?: string }>)
        .map((issue) => [issue.path?.replace(/^\//, '').replaceAll('/', '.'), issue.message].filter(Boolean).join(': '))
        .filter(Boolean)
    : [];
  return details.length > 0 ? `${caught.message}: ${details.join('; ')}` : caught.message;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(path, {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    headers: init.body === undefined ? {} : { 'content-type': 'application/json' },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
    message?: string;
    details?: unknown;
  };
  if (!response.ok) {
    throw new ApiError(response.status, body.error ?? 'error', body.message ?? response.statusText, body.details);
  }
  return body as T;
}
