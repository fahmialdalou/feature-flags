import { describe, expect, it } from 'vitest';
import { digest } from '../../src/auth/crypto.js';
import { DEMO_PASSWORD } from '../../src/seed.js';
import { login, signIn, useApp } from './helpers.js';

const h = useApp();

describe('sessions', () => {
  it('signs in, reports the user and signs out', async () => {
    const cookie = await signIn(h.app, 'editor');
    const me = await h.app.inject({ url: '/api/auth/me', headers: { cookie } });
    expect(me.json()).toMatchObject({ email: 'editor@switchyard.test', role: 'EDITOR' });

    await h.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect((await h.app.inject({ url: '/api/auth/me', headers: { cookie } })).statusCode).toBe(401);
  });

  it('stores only a digest of the session token and sets a strict, http-only cookie', async () => {
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'viewer@switchyard.test', password: DEMO_PASSWORD },
    });
    const cookie = response.cookies[0]!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict' });
    expect(await h.db.session.findUnique({ where: { id: cookie.value } })).toBeNull();
    expect(await h.db.session.findUnique({ where: { id: digest(cookie.value) } })).not.toBeNull();
  });

  it('gives the same answer for an unknown email and a wrong password', async () => {
    const unknown = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'nobody@switchyard.test', password: 'x' },
    });
    const wrong = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'owner@switchyard.test', password: 'wrong' },
    });
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json());
  });

  it('rejects an expired session and removes it', async () => {
    const cookie = await signIn(h.app, 'viewer');
    const token = cookie.split('=')[1]!;
    await h.db.session.update({ where: { id: digest(token) }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await h.app.inject({ url: '/api/auth/me', headers: { cookie } })).statusCode).toBe(401);
    expect(await h.db.session.findUnique({ where: { id: digest(token) } })).toBeNull();
  });

  it('rejects cross-origin and non-JSON mutations before they reach a route', async () => {
    const cookie = await login(h.app, 'owner');
    const crossOrigin = await h.app.inject({
      method: 'PATCH',
      url: '/api/flags/new-checkout',
      headers: { cookie, origin: 'https://attacker.example', host: 'switchyard.local' },
      payload: { name: 'pwned' },
    });
    expect(crossOrigin.statusCode).toBe(403);
    const form = await h.app.inject({
      method: 'POST',
      url: '/api/flags',
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'key=x',
    });
    expect(form.statusCode).toBe(415);
  });

  it('rate-limits sign-in attempts', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 12; attempt++) {
      const response = await h.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'guessing-target@switchyard.test', password: 'wrong' },
      });
      statuses.push(response.statusCode);
    }
    expect(statuses.slice(0, 10).every((code) => code === 401)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);

    const otherAccount = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'viewer@switchyard.test', password: DEMO_PASSWORD },
    });
    expect(otherAccount.statusCode).toBe(200);
  });
});
