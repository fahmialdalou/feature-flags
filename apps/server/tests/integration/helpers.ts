import { afterAll, beforeAll } from 'vitest';
import { buildApp, type App } from '../../src/app.js';
import { createDb, type Db } from '../../src/db.js';
import { DEMO_PASSWORD } from '../../src/seed.js';
import { TEST_DATABASE_URL } from './global-setup.js';

export type Harness = { app: App; db: Db };

export function useApp(): Harness {
  const harness = {} as Harness;
  beforeAll(async () => {
    harness.db = createDb(TEST_DATABASE_URL);
    harness.app = await buildApp({ db: harness.db, session: { ttlHours: 1, secureCookie: false } });
  });
  afterAll(async () => {
    await harness.app.close();
    await harness.db.$disconnect();
  });
  return harness;
}

const sessions = new WeakMap<App, Map<string, string>>();

/** Signs in once per role and app; tests that need a fresh session call `signIn`. */
export async function login(app: App, role: 'owner' | 'editor' | 'viewer'): Promise<string> {
  const cache = sessions.get(app) ?? new Map<string, string>();
  sessions.set(app, cache);
  const cached = cache.get(role);
  if (cached) return cached;
  const cookie = await signIn(app, role);
  cache.set(role, cookie);
  return cookie;
}

export async function signIn(app: App, role: 'owner' | 'editor' | 'viewer'): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email: `${role}@switchyard.test`, password: DEMO_PASSWORD },
  });
  const cookie = response.cookies.find((entry) => entry.name === 'sy_session');
  if (!cookie) throw new Error(`login as ${role} failed: ${response.body}`);
  return `sy_session=${cookie.value}`;
}

let counter = 0;
export const unique = (prefix: string) => `${prefix}-${String(Date.now())}-${String(counter++)}`;
