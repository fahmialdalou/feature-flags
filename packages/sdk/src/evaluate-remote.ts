import type { Context, JsonValue } from '@switchyard/evaluator';

export type RemoteFlags = Record<string, { value: JsonValue; variation: string | null; reason: { kind: string } }>;

/**
 * For browsers and mobile apps, with a client key (`sy_client_…`): the server evaluates and returns only values,
 * so rules and segment members never leave it. Returns null on any failure; callers keep their defaults.
 */
export async function fetchFlags(options: {
  baseUrl: string;
  clientKey: string;
  context: Context;
  flags?: string[];
  timeoutMs?: number;
  fetch?: typeof fetch;
}): Promise<RemoteFlags | null> {
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  try {
    const response = await fetchImpl(new URL('/sdk/v1/evaluate', options.baseUrl), {
      method: 'POST',
      headers: { authorization: `Bearer ${options.clientKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ context: options.context, ...(options.flags ? { flags: options.flags } : {}) }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 3_000),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { flags?: RemoteFlags };
    return body.flags ?? null;
  } catch {
    return null;
  }
}
