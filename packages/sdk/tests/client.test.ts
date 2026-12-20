import type { Snapshot } from '@switchyard/evaluator';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient, fetchFlags } from '../src/index.js';

function snapshot(version: number, enabled: boolean, extra: Partial<Snapshot['flags']> = {}): Snapshot {
  return {
    environment: 'test',
    version,
    segments: {},
    flags: {
      checkout: {
        key: 'checkout',
        version,
        salt: 's',
        variations: [
          { key: 'off', value: false },
          { key: 'on', value: true },
        ],
        environment: { enabled, offVariation: 'off', targets: [], rules: [], fallthrough: { variation: 'on' } },
      },
      ...(extra as Snapshot['flags']),
    },
  };
}

type Reply = { status: number; body?: unknown; etag?: string } | Error;

function fakeServer(replies: Reply[]) {
  const requests: Array<{ url: string; headers: Record<string, string> }> = [];
  const impl = vi.fn(async (url: URL | RequestInfo, init?: RequestInit) => {
    requests.push({
      url: url instanceof Request ? url.url : url.toString(),
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    const reply = replies.shift() ?? { status: 304 };
    if (reply instanceof Error) throw reply;
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
      headers: reply.etag ? { etag: reply.etag } : {},
    });
  });
  return { impl: impl as unknown as typeof fetch, requests };
}

const base = { baseUrl: 'http://flags.test', serverKey: 'sy_server_test' };

afterEach(() => {
  vi.useRealTimers();
});

describe('SwitchyardClient', () => {
  it('returns the fallback until the first snapshot arrives, then evaluates locally', async () => {
    const { impl, requests } = fakeServer([{ status: 200, body: snapshot(1, true), etag: '"e1"' }]);
    const client = createClient({ ...base, fetch: impl, poll: false });
    expect(client.variation('checkout', { key: 'u1' }, false)).toBe(false);
    expect(await client.ready()).toBe('ready');
    expect(client.variation('checkout', { key: 'u1' }, false)).toBe(true);
    expect(requests[0]?.headers['authorization']).toBe('Bearer sy_server_test');
    client.close();
  });

  it('sends the ETag back and keeps the snapshot on 304', async () => {
    vi.useFakeTimers();
    const { impl, requests } = fakeServer([{ status: 200, body: snapshot(1, true), etag: '"e1"' }, { status: 304 }]);
    const client = createClient({ ...base, fetch: impl, pollIntervalMs: 1_000 });
    await client.ready();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(requests[1]?.headers['if-none-match']).toBe('"e1"');
    expect(client.variation('checkout', { key: 'u1' }, false)).toBe(true);
    client.close();
  });

  it('keeps the last good snapshot when the server fails, and backs off', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(1);
    const errors: Error[] = [];
    const { impl, requests } = fakeServer([
      { status: 200, body: snapshot(1, true), etag: '"e1"' },
      { status: 503 },
      new Error('ECONNRESET'),
      { status: 200, body: { nonsense: true } },
    ]);
    const client = createClient({
      ...base,
      fetch: impl,
      pollIntervalMs: 1_000,
      onError: (error) => errors.push(error),
    });
    await client.ready();

    await vi.advanceTimersByTimeAsync(1_000);
    expect(client.status()).toBe('stale');
    expect(client.variation('checkout', { key: 'u1' }, false)).toBe(true);

    await vi.advanceTimersByTimeAsync(1_999);
    expect(requests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests).toHaveLength(3);

    await vi.advanceTimersByTimeAsync(4_000);
    expect(errors.map((error) => error.message)).toEqual([
      'Switchyard config request failed with 503',
      'ECONNRESET',
      'Switchyard returned a malformed snapshot',
    ]);
    expect(client.variation('checkout', { key: 'u1' }, false)).toBe(true);
    client.close();
  });

  it('reports which flags changed', async () => {
    vi.useFakeTimers();
    const { impl } = fakeServer([
      { status: 200, body: snapshot(1, true), etag: '"e1"' },
      { status: 200, body: snapshot(2, false), etag: '"e2"' },
    ]);
    const client = createClient({ ...base, fetch: impl, pollIntervalMs: 1_000 });
    const events: unknown[] = [];
    client.onChange((event) => events.push(event));
    await client.ready();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(events.at(-1)).toEqual({ version: 2, changed: ['checkout'] });
    expect(client.variation('checkout', { key: 'u1' }, true)).toBe(false);
    client.close();
  });

  it('evaluates a bootstrap snapshot before any network call and survives a failed first fetch', async () => {
    const { impl } = fakeServer([new Error('offline')]);
    const client = createClient({
      ...base,
      fetch: impl,
      poll: false,
      bootstrap: snapshot(7, true),
      onError: () => undefined,
    });
    expect(client.variation('checkout', { key: 'u1' }, false)).toBe(true);
    expect(await client.ready()).toBe('stale');
    expect(client.version()).toBe(7);
  });

  it('reports failed when there is nothing to fall back on', async () => {
    const { impl } = fakeServer([new Error('offline')]);
    const client = createClient({ ...base, fetch: impl, poll: false, onError: () => undefined });
    expect(await client.ready()).toBe('failed');
    expect(client.detail('checkout', { key: 'u1' }, false)).toMatchObject({
      value: false,
      reason: { kind: 'ERROR', errorKind: 'FLAG_NOT_FOUND' },
    });
  });

  it('protects callers from a value of the wrong type', async () => {
    const { impl } = fakeServer([{ status: 200, body: snapshot(1, true) }]);
    const client = createClient({ ...base, fetch: impl, poll: false });
    await client.ready();
    expect(client.detail('checkout', { key: 'u1' }, 'fallback')).toMatchObject({
      value: 'fallback',
      reason: { kind: 'ERROR', errorKind: 'MALFORMED_FLAG' },
    });
  });

  it('stops polling after close', async () => {
    vi.useFakeTimers();
    const { impl, requests } = fakeServer([{ status: 200, body: snapshot(1, true) }]);
    const client = createClient({ ...base, fetch: impl, pollIntervalMs: 1_000 });
    await client.ready();
    client.close();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(requests).toHaveLength(1);
  });

  it('a throwing change listener does not break polling', async () => {
    vi.useFakeTimers();
    const { impl } = fakeServer([
      { status: 200, body: snapshot(1, true) },
      { status: 200, body: snapshot(2, false) },
      { status: 200, body: snapshot(3, true) },
    ]);
    const client = createClient({ ...base, fetch: impl, pollIntervalMs: 1_000, onError: () => undefined });
    client.onChange(() => {
      throw new Error('listener bug');
    });
    await client.ready();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(client.version()).toBe(3);
    client.close();
  });
});

describe('SwitchyardClient under concurrent and hostile responses', () => {
  it('shares one request between overlapping refreshes', async () => {
    const { impl, requests } = fakeServer([
      { status: 200, body: snapshot(1, true), etag: '"e1"' },
      { status: 200, body: snapshot(2, false), etag: '"e2"' },
    ]);
    const client = createClient({ ...base, fetch: impl, poll: false });
    await client.ready();
    await Promise.all([client.refresh(), client.refresh(), client.refresh()]);
    expect(requests).toHaveLength(2);
    expect(client.version()).toBe(2);
    client.close();
  });

  it('ignores a response older than the snapshot in use', async () => {
    const { impl } = fakeServer([
      { status: 200, body: snapshot(3, true), etag: '"e3"' },
      { status: 200, body: snapshot(2, false), etag: '"e2"' },
    ]);
    const client = createClient({ ...base, fetch: impl, poll: false });
    await client.ready();
    const changes = vi.fn();
    client.onChange(changes);
    await client.refresh();
    expect(client.version()).toBe(3);
    expect(client.variation('checkout', { key: 'u1' }, false)).toBe(true);
    expect(changes).not.toHaveBeenCalled();
    client.close();
  });

  it('keeps the last good snapshot when a flag inside the new one is malformed', async () => {
    const broken = { ...snapshot(2, false), flags: { checkout: { version: 2 } } };
    const errors: Error[] = [];
    const { impl } = fakeServer([
      { status: 200, body: snapshot(1, true), etag: '"e1"' },
      { status: 200, body: broken, etag: '"e2"' },
    ]);
    const client = createClient({ ...base, fetch: impl, poll: false, onError: (error) => errors.push(error) });
    await client.ready();
    await client.refresh();
    expect(client.version()).toBe(1);
    expect(client.status()).toBe('stale');
    expect(client.variation('checkout', { key: 'u1' }, false)).toBe(true);
    expect(errors[0]?.message).toContain('malformed');
    client.close();
  });

  it('does not treat inherited properties as flags', async () => {
    const { impl } = fakeServer([{ status: 200, body: snapshot(1, true), etag: '"e1"' }]);
    const client = createClient({ ...base, fetch: impl, poll: false });
    await client.ready();
    expect(client.detail('constructor', { key: 'u1' }, false).reason).toEqual({
      kind: 'ERROR',
      errorKind: 'FLAG_NOT_FOUND',
    });
    client.close();
  });
});

describe('fetchFlags', () => {
  it('returns null instead of throwing, so callers keep their defaults', async () => {
    const { impl } = fakeServer([{ status: 500 }, new Error('offline')]);
    const options = { baseUrl: 'http://flags.test', clientKey: 'sy_client_x', context: { key: 'u1' }, fetch: impl };
    expect(await fetchFlags(options)).toBeNull();
    expect(await fetchFlags(options)).toBeNull();
  });
});
