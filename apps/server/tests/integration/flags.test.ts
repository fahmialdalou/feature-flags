import { describe, expect, it } from 'vitest';
import { login, unique, useApp } from './helpers.js';

const h = useApp();

const booleanFlag = (key: string) => ({
  key,
  name: key,
  variations: [
    { key: 'off', value: false },
    { key: 'on', value: true },
  ],
  offVariation: 'off',
  onVariation: 'on',
});

async function environmentVersion(key: string) {
  return (await h.db.environment.findUniqueOrThrow({ where: { key } })).configVersion;
}

describe('flags', () => {
  it('creates a flag disabled in every environment and audits it', async () => {
    const cookie = await login(h.app, 'editor');
    const key = unique('flag');
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/flags',
      headers: { cookie },
      payload: booleanFlag(key),
    });
    expect(created.statusCode).toBe(201);

    const flag = (await h.app.inject({ url: `/api/flags/${key}`, headers: { cookie } })).json<{
      environments: Record<string, { enabled: boolean; version: number }>;
    }>();
    const environments = await h.db.environment.findMany({ select: { key: true } });
    expect(Object.keys(flag.environments).sort()).toEqual(environments.map((environment) => environment.key).sort());
    expect(Object.values(flag.environments).every((environment) => !environment.enabled)).toBe(true);

    const entry = await h.db.auditLog.findFirst({ where: { entityKey: key, action: 'flag.created' } });
    expect(entry?.actorEmail).toBe('editor@switchyard.test');

    const duplicate = await h.app.inject({
      method: 'POST',
      url: '/api/flags',
      headers: { cookie },
      payload: booleanFlag(key),
    });
    expect(duplicate.statusCode).toBe(409);
  });

  it('rejects a stale version with 409 and changes nothing', async () => {
    const cookie = await login(h.app, 'editor');
    const key = unique('flag');
    await h.app.inject({ method: 'POST', url: '/api/flags', headers: { cookie }, payload: booleanFlag(key) });
    const url = `/api/flags/${key}/environments/staging`;

    const first = await h.app.inject({
      method: 'PATCH',
      url,
      headers: { cookie },
      payload: { version: 1, enabled: true },
    });
    expect(first.json()).toMatchObject({ enabled: true, version: 2 });

    const stale = await h.app.inject({
      method: 'PATCH',
      url,
      headers: { cookie },
      payload: { version: 1, enabled: false },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ details: { currentVersion: 2 } });
    const after = (await h.app.inject({ url: `/api/flags/${key}`, headers: { cookie } })).json<{
      environments: { staging: { enabled: boolean } };
    }>();
    expect(after.environments.staging.enabled).toBe(true);
  });

  it('of two concurrent writers with the same version, exactly one wins', async () => {
    const cookie = await login(h.app, 'editor');
    const key = unique('flag');
    await h.app.inject({ method: 'POST', url: '/api/flags', headers: { cookie }, payload: booleanFlag(key) });
    const url = `/api/flags/${key}/environments/development`;
    const results = await Promise.all(
      [true, false, true, false].map((enabled) =>
        h.app.inject({ method: 'PATCH', url, headers: { cookie }, payload: { version: 1, enabled } }),
      ),
    );
    expect(results.map((result) => result.statusCode).sort()).toEqual([200, 409, 409, 409]);
  });

  it('bumps only the changed environment’s config version, and every one for shared changes', async () => {
    const cookie = await login(h.app, 'editor');
    const key = unique('flag');
    await h.app.inject({ method: 'POST', url: '/api/flags', headers: { cookie }, payload: booleanFlag(key) });

    const [development, staging] = [await environmentVersion('development'), await environmentVersion('staging')];
    await h.app.inject({
      method: 'PATCH',
      url: `/api/flags/${key}/environments/development`,
      headers: { cookie },
      payload: { version: 1, enabled: true },
    });
    expect(await environmentVersion('development')).toBe(development + 1);
    expect(await environmentVersion('staging')).toBe(staging);

    await h.app.inject({ method: 'PATCH', url: `/api/flags/${key}`, headers: { cookie }, payload: { archived: true } });
    expect(await environmentVersion('staging')).toBe(staging + 1);
  });

  it('validates references the schema cannot see', async () => {
    const cookie = await login(h.app, 'editor');
    const key = unique('flag');
    await h.app.inject({ method: 'POST', url: '/api/flags', headers: { cookie }, payload: booleanFlag(key) });
    const url = `/api/flags/${key}/environments/development`;
    const patch = (payload: object) =>
      h.app.inject({ method: 'PATCH', url, headers: { cookie }, payload: { version: 1, ...payload } });

    expect((await patch({ offVariation: 'maybe' })).json()).toMatchObject({ message: 'Unknown variation(s): maybe' });
    expect(
      (
        await patch({ rules: [{ id: 'r', clauses: [{ segment: 'no-such-segment' }], serve: { variation: 'on' } }] })
      ).json(),
    ).toMatchObject({ message: 'Unknown segment(s): no-such-segment' });
    expect((await patch({ fallthrough: { rollout: [{ variation: 'on', weight: 50_000 }] } })).statusCode).toBe(422);
    expect(
      (
        await patch({
          targets: [
            { variation: 'on', values: ['user-1'] },
            { variation: 'off', values: ['user-1'] },
          ],
        })
      ).json(),
    ).toMatchObject({ message: 'A context key can only be targeted once' });
  });

  it('previews an evaluation with the saved rules and a reason', async () => {
    const cookie = await login(h.app, 'viewer');
    const preview = await h.app.inject({
      method: 'POST',
      url: '/api/flags/new-checkout/environments/production/preview',
      headers: { cookie },
      payload: { context: { key: 'someone', email: 'dev@switchyard.test' } },
    });
    expect(preview.json()).toMatchObject({ value: true, reason: { kind: 'RULE_MATCH', ruleId: 'staff' } });
  });
});

describe('segments', () => {
  it('a partial update keeps the fields it does not mention', async () => {
    const cookie = await login(h.app, 'editor');
    const key = unique('segment');
    await h.app.inject({
      method: 'POST',
      url: '/api/segments',
      headers: { cookie },
      payload: { key, name: 'Pilot', included: ['a', 'b'] },
    });
    const updated = await h.app.inject({
      method: 'PATCH',
      url: `/api/segments/${key}`,
      headers: { cookie },
      payload: { version: 1, name: 'Pilot customers' },
    });
    expect(updated.json()).toMatchObject({ name: 'Pilot customers', included: ['a', 'b'], version: 2 });
  });
});
