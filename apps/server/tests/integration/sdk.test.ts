import { describe, expect, it } from 'vitest';
import { login, useApp } from './helpers.js';

const h = useApp();

async function createKey(environment: string, kind: 'SERVER' | 'CLIENT') {
  const cookie = await login(h.app, 'owner');
  const response = await h.app.inject({
    method: 'POST',
    url: `/api/environments/${environment}/keys`,
    headers: { cookie },
    payload: { name: `test ${kind}`, kind },
  });
  return response.json<{ id: string; secret: string; prefix: string }>();
}

const bearer = (secret: string) => ({ authorization: `Bearer ${secret}` });

describe('SDK API', () => {
  it('serves the environment snapshot with an ETag and answers 304 until something changes', async () => {
    const { secret } = await createKey('staging', 'SERVER');
    const first = await h.app.inject({ url: '/sdk/v1/config', headers: bearer(secret) });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ environment: 'staging' });
    const etag = first.headers.etag as string;

    const unchanged = await h.app.inject({
      url: '/sdk/v1/config',
      headers: { ...bearer(secret), 'if-none-match': etag },
    });
    expect(unchanged.statusCode).toBe(304);

    const cookie = await login(h.app, 'editor');
    const row = await h.db.flagEnvironment.findFirstOrThrow({
      where: { flag: { key: 'free-shipping-banner' }, environment: { key: 'staging' } },
    });
    await h.app.inject({
      method: 'PATCH',
      url: '/api/flags/free-shipping-banner/environments/staging',
      headers: { cookie },
      payload: { version: row.version, enabled: !row.enabled },
    });
    const changed = await h.app.inject({
      url: '/sdk/v1/config',
      headers: { ...bearer(secret), 'if-none-match': etag },
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.headers.etag).not.toBe(etag);
  });

  it('a key only ever sees its own environment', async () => {
    const { secret } = await createKey('development', 'SERVER');
    const snapshot = (await h.app.inject({ url: '/sdk/v1/config', headers: bearer(secret) })).json<{
      environment: string;
      flags: Record<string, { environment: { enabled: boolean } }>;
    }>();
    expect(snapshot.environment).toBe('development');
    expect(snapshot.flags['free-shipping-banner']?.environment.enabled).toBe(false);
  });

  it('client keys cannot download rules, see only client-side flags, and learn only a coarse reason', async () => {
    const cookie = await login(h.app, 'owner');
    await h.app.inject({
      method: 'PATCH',
      url: '/api/flags/new-checkout',
      headers: { cookie },
      payload: { clientSide: true },
    });
    await h.app.inject({
      method: 'PATCH',
      url: '/api/flags/search-ranking',
      headers: { cookie },
      payload: { clientSide: false },
    });
    const { secret } = await createKey('production', 'CLIENT');
    expect((await h.app.inject({ url: '/sdk/v1/config', headers: bearer(secret) })).statusCode).toBe(403);

    const result = await h.app.inject({
      method: 'POST',
      url: '/sdk/v1/evaluate',
      headers: bearer(secret),
      payload: {
        context: { key: 'user-1001' },
        flags: ['new-checkout', 'search-ranking', 'missing-flag', 'constructor'],
      },
    });
    expect(result.json()).toMatchObject({
      flags: {
        'new-checkout': { value: true, reason: { kind: 'RULE_MATCH' } },
        'search-ranking': { value: null, reason: { kind: 'ERROR' } },
        'missing-flag': { value: null, reason: { kind: 'ERROR' } },
        constructor: { value: null, reason: { kind: 'ERROR' } },
      },
    });
    expect(JSON.stringify(result.json())).not.toContain('beta');

    const everything = await h.app.inject({
      method: 'POST',
      url: '/sdk/v1/evaluate',
      headers: bearer(secret),
      payload: { context: { key: 'user-1001' } },
    });
    const keys = Object.keys(everything.json<{ flags: Record<string, unknown> }>().flags);
    expect(keys).toContain('new-checkout');
    expect(keys).not.toContain('search-ranking');
  });

  it('does not tell client keys that a user is individually targeted', async () => {
    const owner = await login(h.app, 'owner');
    const flag = `targeted-${String(Date.now())}`;
    await h.app.inject({
      method: 'POST',
      url: '/api/flags',
      headers: { cookie: owner },
      payload: {
        key: flag,
        name: 'Targeted',
        clientSide: true,
        variations: [
          { key: 'off', value: false },
          { key: 'on', value: true },
        ],
        offVariation: 'off',
        onVariation: 'on',
      },
    });
    await h.app.inject({
      method: 'PATCH',
      url: `/api/flags/${flag}/environments/development`,
      headers: { cookie: owner },
      payload: { version: 1, enabled: true, targets: [{ variation: 'on', values: ['vip-7'] }] },
    });
    const client = await createKey('development', 'CLIENT');
    const server = await createKey('development', 'SERVER');
    const reason = async (secret: string) => {
      const response = await h.app.inject({
        method: 'POST',
        url: '/sdk/v1/evaluate',
        headers: bearer(secret),
        payload: { context: { key: 'vip-7' }, flags: [flag] },
      });
      return response.json<{ flags: Record<string, { reason: { kind: string } }> }>().flags[flag]?.reason.kind;
    };
    expect(await reason(client.secret)).toBe('RULE_MATCH');
    expect(await reason(server.secret)).toBe('TARGET_MATCH');
  });

  it('stores only a digest, and a revoked key stops working at once', async () => {
    const { id, secret, prefix } = await createKey('staging', 'SERVER');
    const stored = await h.db.apiKey.findUniqueOrThrow({ where: { id } });
    expect(JSON.stringify(stored)).not.toContain(secret);
    expect(secret.startsWith(prefix)).toBe(true);

    const cookie = await login(h.app, 'owner');
    expect((await h.app.inject({ method: 'DELETE', url: `/api/keys/${id}`, headers: { cookie } })).statusCode).toBe(
      204,
    );
    expect((await h.app.inject({ url: '/sdk/v1/config', headers: bearer(secret) })).statusCode).toBe(401);
  });

  it('rejects missing and unknown keys', async () => {
    expect((await h.app.inject({ url: '/sdk/v1/config' })).statusCode).toBe(401);
    expect((await h.app.inject({ url: '/sdk/v1/config', headers: bearer('sy_server_unknown') })).statusCode).toBe(401);
  });
});
