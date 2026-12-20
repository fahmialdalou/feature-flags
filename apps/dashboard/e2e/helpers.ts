import AxeBuilder from '@axe-core/playwright';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const PASSWORD = 'switchyard-demo';

export async function signIn(page: Page, role: 'owner' | 'editor' | 'viewer') {
  await page.goto('/');
  await page.getByLabel('Email').fill(`${role}@switchyard.test`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Flags' })).toBeVisible();
}

export async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(
    results.violations.map(
      (violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
    ),
  ).toEqual([]);
}

/** Creates a flag through the API with a fresh session, so tests never depend on each other's state. */
export async function createFlag(request: APIRequestContext, key: string) {
  const login = await request.post('/api/auth/login', { data: { email: 'owner@switchyard.test', password: PASSWORD } });
  expect(login.ok()).toBe(true);
  const created = await request.post('/api/flags', {
    data: {
      key,
      name: `E2E ${key}`,
      variations: [
        { key: 'off', name: 'Off', value: false },
        { key: 'on', name: 'On', value: true },
      ],
      offVariation: 'off',
      onVariation: 'on',
    },
  });
  expect(created.status()).toBe(201);
}

export const uniqueKey = (prefix: string) => `${prefix}-${Date.now().toString(36)}`;
