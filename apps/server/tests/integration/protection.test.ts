import { describe, expect, it } from 'vitest';
import { login, unique, useApp } from './helpers.js';

const h = useApp();

type Role = 'viewer' | 'editor' | 'owner';

async function call(role: Role, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) {
  const cookie = await login(h.app, role);
  return h.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
}

async function version(flag: string, environment: string) {
  const row = await h.db.flagEnvironment.findFirstOrThrow({
    where: { flag: { key: flag }, environment: { key: environment } },
  });
  return row.version;
}

/** A new flag, switched on in production by an owner, optionally with a rule that uses a segment. */
async function liveInProduction(segment?: string) {
  const key = unique('live');
  await call('owner', 'POST', '/api/flags', {
    key,
    name: 'Live',
    variations: [
      { key: 'off', value: false },
      { key: 'on', value: true },
    ],
    offVariation: 'off',
    onVariation: 'on',
  });
  const response = await call('owner', 'PATCH', `/api/flags/${key}/environments/production`, {
    version: await version(key, 'production'),
    enabled: true,
    ...(segment ? { rules: [{ id: 'r1', clauses: [{ segment }], serve: { variation: 'on' } }] } : {}),
  });
  expect(response.statusCode).toBe(200);
  return key;
}

describe('protected environments cannot be changed by editors through a side door', () => {
  it('archiving a flag that is on in production needs an owner', async () => {
    const key = await liveInProduction();
    const editor = await call('editor', 'PATCH', `/api/flags/${key}`, { archived: true });
    expect(editor.statusCode).toBe(403);
    expect(editor.json<{ message: string }>().message).toContain('protected');
    expect((await call('owner', 'PATCH', `/api/flags/${key}`, { archived: true })).statusCode).toBe(200);
  });

  it('an editor may archive a flag that is off in every protected environment', async () => {
    const key = unique('dormant');
    await call('editor', 'POST', '/api/flags', {
      key,
      name: 'Dormant',
      variations: [
        { key: 'a', value: 1 },
        { key: 'b', value: 2 },
      ],
      offVariation: 'a',
      onVariation: 'b',
    });
    expect((await call('editor', 'PATCH', `/api/flags/${key}`, { archived: true })).statusCode).toBe(200);
  });

  it('exposing a live production flag to client keys needs an owner', async () => {
    const key = await liveInProduction();
    expect((await call('editor', 'PATCH', `/api/flags/${key}`, { clientSide: true })).statusCode).toBe(403);
    expect((await call('owner', 'PATCH', `/api/flags/${key}`, { clientSide: true })).statusCode).toBe(200);
  });

  it('editing a segment that production rules use needs an owner', async () => {
    const segment = unique('seg');
    await call('owner', 'POST', '/api/segments', { key: segment, name: 'Used in production' });
    await liveInProduction(segment);
    const current = await h.db.segment.findUniqueOrThrow({ where: { key: segment } });

    const editor = await call('editor', 'PATCH', `/api/segments/${segment}`, {
      version: current.version,
      included: ['someone'],
    });
    expect(editor.statusCode).toBe(403);
    expect(editor.json<{ message: string }>().message).toContain('Production');
    const owner = await call('owner', 'PATCH', `/api/segments/${segment}`, {
      version: current.version,
      included: ['someone'],
    });
    expect(owner.statusCode).toBe(200);
  });

  it('an editor may edit a segment no protected environment uses', async () => {
    const segment = unique('seg');
    await call('editor', 'POST', '/api/segments', { key: segment, name: 'Unused' });
    const response = await call('editor', 'PATCH', `/api/segments/${segment}`, { version: 1, included: ['someone'] });
    expect(response.statusCode).toBe(200);
  });

  it('only owners create or revoke production keys; everyone may preview', async () => {
    const payload = { name: 'k', kind: 'SERVER' };
    expect((await call('viewer', 'POST', '/api/environments/production/keys', payload)).statusCode).toBe(403);
    expect((await call('editor', 'POST', '/api/environments/production/keys', payload)).statusCode).toBe(403);
    const created = await call('owner', 'POST', '/api/environments/production/keys', payload);
    expect(created.statusCode).toBe(201);
    const { id } = created.json<{ id: string }>();
    expect((await call('editor', 'DELETE', `/api/keys/${id}`)).statusCode).toBe(403);
    expect((await call('owner', 'DELETE', `/api/keys/${id}`)).statusCode).toBe(204);

    for (const role of ['viewer', 'editor', 'owner'] as const) {
      const preview = await call(role, 'POST', '/api/flags/new-checkout/environments/production/preview', {
        context: { key: 'u1' },
      });
      expect(preview.statusCode, role).toBe(200);
    }
  });

  it('an update that changes nothing writes no audit entry', async () => {
    const before = await h.db.auditLog.count();
    const response = await call('owner', 'PATCH', '/api/flags/search-ranking', { name: 'Search ranking' });
    expect(response.statusCode).toBe(200);
    expect(await h.db.auditLog.count()).toBe(before);
  });

  it('requires a session for reads and writes alike', async () => {
    const routes: Array<[method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string]> = [
      ['GET', '/api/flags'],
      ['GET', '/api/flags/new-checkout'],
      ['GET', '/api/segments'],
      ['GET', '/api/environments'],
      ['GET', '/api/audit'],
      ['GET', '/api/environments/staging/keys'],
      ['POST', '/api/flags'],
      ['PATCH', '/api/flags/new-checkout'],
      ['PATCH', '/api/flags/new-checkout/environments/staging'],
      ['POST', '/api/flags/new-checkout/environments/staging/preview'],
      ['POST', '/api/segments'],
      ['PATCH', '/api/segments/beta-testers'],
      ['POST', '/api/environments/staging/keys'],
      ['DELETE', '/api/keys/00000000-0000-4000-8000-000000000000'],
    ];
    for (const [method, url] of routes) {
      const response = await h.app.inject({
        method,
        url,
        ...(method === 'GET' || method === 'DELETE' ? {} : { payload: {} }),
      });
      expect([401, 422], `${method} ${url}`).toContain(response.statusCode);
    }
  });
});

describe('races and hostile input', () => {
  it('two concurrent creates of one key give one 201 and one 409, never a 500', async () => {
    const key = unique('race');
    const body = {
      key,
      name: 'Race',
      variations: [
        { key: 'a', value: 1 },
        { key: 'b', value: 2 },
      ],
      offVariation: 'a',
      onVariation: 'b',
    };
    const codes = (
      await Promise.all([call('owner', 'POST', '/api/flags', body), call('editor', 'POST', '/api/flags', body)])
    )
      .map((response) => response.statusCode)
      .sort();
    expect(codes).toEqual([201, 409]);
  });

  it('rejects an opaque Origin as cross-origin instead of failing with 500', async () => {
    const cookie = await login(h.app, 'owner');
    const response = await h.app.inject({
      method: 'PATCH',
      url: '/api/flags/new-checkout',
      headers: { cookie, origin: 'null' },
      payload: { name: 'x' },
    });
    expect(response.statusCode).toBe(403);
  });

  it('the application role cannot rewrite the audit log or switch its triggers off', async () => {
    const asApp = (sql: string) =>
      h.db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL ROLE switchyard_app');
        await tx.$executeRawUnsafe(sql);
      });
    await expect(asApp(`ALTER TABLE "AuditLog" DISABLE TRIGGER ALL`)).rejects.toThrow(/must be owner/);
    await expect(asApp(`UPDATE "AuditLog" SET "actorEmail" = 'x'`)).rejects.toThrow(/permission denied/);
    await expect(asApp(`DELETE FROM "AuditLog"`)).rejects.toThrow(/permission denied/);
    await expect(asApp(`SELECT 1 FROM "Flag" LIMIT 1`)).resolves.toBeUndefined();
  });
});
