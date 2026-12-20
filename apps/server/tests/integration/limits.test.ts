import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type App } from '../../src/app.js';
import { createDb, type Db } from '../../src/db.js';
import { DEMO_PASSWORD } from '../../src/seed.js';
import { TEST_DATABASE_URL } from './global-setup.js';
import { unique } from './helpers.js';

let db: Db;
let app: App;

beforeAll(async () => {
  db = createDb(TEST_DATABASE_URL);
  // Small limits so the tests stay fast; trustProxy is left at its default (false).
  app = await buildApp({
    db,
    session: { ttlHours: 1, secureCookie: false },
    limits: { perIpPerMinute: 5, failuresPerAccount: 3, sdkPerMinute: 4 },
  });
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

const login = (email: string, password: string, forwardedFor: string, remoteAddress = '10.0.0.1') =>
  app.inject({
    method: 'POST',
    url: '/api/auth/login',
    remoteAddress,
    headers: { 'x-forwarded-for': forwardedFor },
    payload: { email, password },
  });

describe('limits', () => {
  it('ignores a client-chosen X-Forwarded-For unless a proxy is trusted', async () => {
    const codes: number[] = [];
    for (let attempt = 0; attempt < 7; attempt++) {
      codes.push(
        (await login(`${unique('spray')}@switchyard.test`, 'wrong', `203.0.113.${String(attempt)}`)).statusCode,
      );
    }
    expect(codes.slice(0, 5).every((code) => code === 401)).toBe(true);
    expect(codes.slice(5)).toEqual([429, 429]);
  });

  it('locks one account after repeated failures, whatever address the guesses come from', async () => {
    const email = `${unique('target')}@switchyard.test`;
    const codes: number[] = [];
    for (let attempt = 0; attempt < 4; attempt++) {
      codes.push((await login(email, 'wrong', 'unused', `10.1.0.${String(attempt)}`)).statusCode);
    }
    expect(codes).toEqual([401, 401, 401, 429]);
  });

  it('a correct password resets the account counter', async () => {
    await login('viewer@switchyard.test', 'wrong', 'unused', '10.2.0.1');
    await login('viewer@switchyard.test', 'wrong', 'unused', '10.2.0.2');
    expect((await login('viewer@switchyard.test', DEMO_PASSWORD, 'unused', '10.2.0.3')).statusCode).toBe(200);
    await login('viewer@switchyard.test', 'wrong', 'unused', '10.2.0.4');
    await login('viewer@switchyard.test', 'wrong', 'unused', '10.2.0.5');
    expect((await login('viewer@switchyard.test', DEMO_PASSWORD, 'unused', '10.2.0.6')).statusCode).toBe(200);
  });

  it('limits SDK requests per address, so forged keys do not each get a fresh allowance', async () => {
    const codes: number[] = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      const response = await app.inject({
        url: '/sdk/v1/config',
        remoteAddress: '10.3.0.1',
        headers: { authorization: `Bearer sy_server_forged${String(attempt)}` },
      });
      codes.push(response.statusCode);
    }
    expect(codes).toEqual([401, 401, 401, 401, 429, 429]);
    const elsewhere = await app.inject({ url: '/sdk/v1/config', remoteAddress: '10.3.0.2' });
    expect(elsewhere.statusCode).toBe(401);
  });
});
