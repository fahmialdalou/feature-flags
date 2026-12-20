import { describe, expect, it } from 'vitest';
import { login, unique, useApp } from './helpers.js';

const h = useApp();

describe('audit log', () => {
  it('records who changed what, with the state before and after', async () => {
    const cookie = await login(h.app, 'owner');
    const key = unique('audited');
    await h.app.inject({
      method: 'POST',
      url: '/api/flags',
      headers: { cookie },
      payload: {
        key,
        name: key,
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
      url: `/api/flags/${key}/environments/production`,
      headers: { cookie },
      payload: { version: 1, enabled: true },
    });

    const page = (
      await h.app.inject({ url: `/api/audit?entityType=flag&entityKey=${key}`, headers: { cookie } })
    ).json<{
      entries: Array<{
        action: string;
        environment: string | null;
        before: { enabled: boolean } | null;
        after: { enabled: boolean };
      }>;
    }>();
    expect(page.entries.map((entry) => entry.action)).toEqual(['flag.environment.enabled', 'flag.created']);
    expect(page.entries[0]).toMatchObject({
      environment: 'production',
      before: { enabled: false },
      after: { enabled: true },
    });
  });

  it('paginates newest first with a cursor', async () => {
    const cookie = await login(h.app, 'viewer');
    const first = (await h.app.inject({ url: '/api/audit?limit=2', headers: { cookie } })).json<{
      entries: Array<{ id: string }>;
      next: string;
    }>();
    const second = (await h.app.inject({ url: `/api/audit?limit=2&before=${first.next}`, headers: { cookie } })).json<{
      entries: Array<{ id: string }>;
    }>();
    expect(BigInt(second.entries[0]!.id)).toBeLessThan(BigInt(first.entries[1]!.id));
  });

  it('cannot be changed or deleted, even with direct database access', async () => {
    await expect(h.db.$executeRawUnsafe(`UPDATE "AuditLog" SET "actorEmail" = 'someone-else'`)).rejects.toThrow(
      /append-only/,
    );
    await expect(h.db.$executeRawUnsafe(`DELETE FROM "AuditLog"`)).rejects.toThrow(/append-only/);
    await expect(h.db.$executeRawUnsafe(`TRUNCATE "AuditLog"`)).rejects.toThrow(/append-only/);
  });

  it('a rejected change leaves no audit entry', async () => {
    const cookie = await login(h.app, 'editor');
    const before = await h.db.auditLog.count();
    const stale = await h.app.inject({
      method: 'PATCH',
      url: '/api/flags/new-checkout/environments/development',
      headers: { cookie },
      payload: { version: 999, enabled: false },
    });
    expect(stale.statusCode).toBe(409);
    expect(await h.db.auditLog.count()).toBe(before);
  });
});
