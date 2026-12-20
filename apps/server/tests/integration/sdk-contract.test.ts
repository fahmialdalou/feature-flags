import { createClient } from '@switchyard/sdk';
import { describe, expect, it } from 'vitest';
import { login, useApp } from './helpers.js';

const h = useApp();

describe('SDK against a running server', () => {
  it('evaluates locally exactly as the server does, for many contexts', async () => {
    const address = await h.app.listen({ port: 0, host: '127.0.0.1' });
    const cookie = await login(h.app, 'owner');
    const key = (kind: 'SERVER' | 'CLIENT') =>
      h.app
        .inject({
          method: 'POST',
          url: '/api/environments/production/keys',
          headers: { cookie },
          payload: { name: 'contract', kind },
        })
        .then((response) => response.json<{ secret: string }>().secret);
    const [serverKey, clientKey] = [await key('SERVER'), await key('CLIENT')];

    const client = createClient({ baseUrl: address, serverKey, poll: false });
    expect(await client.ready()).toBe('ready');

    const countries = ['DE', 'AT', 'FR', 'US'];
    let rolledOut = 0;
    for (let index = 0; index < 200; index++) {
      const context = {
        key: `user-${String(index)}`,
        country: countries[index % countries.length]!,
        email: index % 25 === 0 ? `staff${String(index)}@switchyard.test` : `customer${String(index)}@example.com`,
      };
      const remote = await h.app.inject({
        method: 'POST',
        url: '/sdk/v1/evaluate',
        headers: { authorization: `Bearer ${clientKey}` },
        payload: { context },
      });
      const remoteFlags = remote.json<{ flags: Record<string, { value: unknown }> }>().flags;
      for (const [flagKey, result] of Object.entries(remoteFlags)) {
        expect(client.variation(flagKey, context, null), `${flagKey} for ${context.key}`).toEqual(result.value);
      }
      if (client.variation('new-checkout', context, false)) rolledOut++;
    }
    // 25 % rollout plus staff and beta rules: a sanity range, not an exact count.
    expect(rolledOut).toBeGreaterThan(40);
    expect(rolledOut).toBeLessThan(90);
    client.close();
  });
});
