import { describe, expect, it } from 'vitest';
import { LoginThrottle } from '../../src/auth/login-throttle.js';
import { can } from '../../src/auth/rbac.js';
import { loadConfig } from '../../src/config.js';

describe('can', () => {
  const protectedScope = { protected: true };
  const open = { protected: false };

  it('lets viewers only read', () => {
    expect(can('VIEWER', 'read')).toBe(true);
    for (const action of ['flag:create', 'flag:update', 'flag:archive', 'segment:write', 'apikey:manage'] as const) {
      expect(can('VIEWER', action, open), action).toBe(false);
    }
  });

  it('needs an owner for anything that reaches a protected environment', () => {
    for (const action of ['flag:archive', 'flag:environment:update', 'segment:write', 'apikey:manage'] as const) {
      expect(can('EDITOR', action, open), action).toBe(true);
      expect(can('EDITOR', action, protectedScope), action).toBe(false);
      expect(can('OWNER', action, protectedScope), action).toBe(true);
    }
  });
});

describe('LoginThrottle', () => {
  it('blocks an account after the limit, then releases it when the window ends', () => {
    let now = 0;
    const throttle = new LoginThrottle(3, 60_000, () => now);
    for (let attempt = 0; attempt < 3; attempt++) {
      expect(throttle.retryAfter('a@x')).toBeNull();
      throttle.fail('a@x');
    }
    expect(throttle.retryAfter('a@x')).toBe(60);
    expect(throttle.retryAfter('b@x')).toBeNull();
    now = 60_000;
    expect(throttle.retryAfter('a@x')).toBeNull();
  });

  it('forgets failures after a successful sign-in', () => {
    const throttle = new LoginThrottle(2);
    throttle.fail('a@x');
    throttle.succeed('a@x');
    throttle.fail('a@x');
    expect(throttle.retryAfter('a@x')).toBeNull();
  });
});

describe('TRUST_PROXY', () => {
  const parse = (value?: string) =>
    loadConfig({ DATABASE_URL: 'postgresql://x', ...(value === undefined ? {} : { TRUST_PROXY: value }) }).TRUST_PROXY;

  it('trusts nobody by default', () => {
    expect(parse()).toBe(false);
  });

  it('accepts a hop count, addresses or CIDRs', () => {
    expect(parse('1')).toBe(1);
    expect(parse('10.0.0.0/8, 192.168.1.10')).toEqual(['10.0.0.0/8', '192.168.1.10']);
    expect(parse('true')).toBe(true);
  });
});

describe('demo seed configuration', () => {
  const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/db' };

  it('refuses demo accounts on a configuration with secure cookies, which is how production runs', () => {
    expect(() => loadConfig({ ...base, SEED_DEMO: 'true' })).toThrow(/SEED_DEMO .* local plain-HTTP use only/);
    expect(() => loadConfig({ ...base, SEED_DEMO: 'true', SESSION_SECURE_COOKIE: 'true' })).toThrow('SEED_DEMO');
  });

  it('allows demo accounts only for local plain-HTTP use', () => {
    expect(loadConfig({ ...base, SEED_DEMO: 'true', SESSION_SECURE_COOKIE: 'false' }).SEED_DEMO).toBe(true);
    expect(loadConfig(base).SEED_DEMO).toBe(false);
  });
});
