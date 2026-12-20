import { expect, test } from '@playwright/test';
import { createFlag, expectAccessible, signIn, uniqueKey } from './helpers';

test('sign-in page is accessible and rejects a wrong password', async ({ page }) => {
  await page.goto('/');
  await expectAccessible(page);
  await page.getByLabel('Email').fill('owner@switchyard.test');
  await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Email or password is wrong');
});

test('every main page passes axe for an owner', async ({ page }) => {
  await signIn(page, 'owner');
  await expectAccessible(page);
  for (const [link, heading] of [
    ['Segments', 'Segments'],
    ['API keys', 'API keys'],
    ['Audit log', 'Audit log'],
  ] as const) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: link }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expectAccessible(page);
  }
  await page.goto('/flags/new-checkout?env=production');
  await expect(page.getByRole('heading', { name: 'Everyone else' }).or(page.getByText('Everyone else'))).toBeVisible();
  await expectAccessible(page);
});

test('an editor rolls a flag out to 30 % in staging, and the audit log shows the change', async ({ page, request }) => {
  const key = uniqueKey('rollout');
  await createFlag(request, key);
  await signIn(page, 'editor');
  await page.goto(`/flags/${key}?env=staging`);

  await page.getByRole('switch', { name: 'Serve targeting in Staging' }).click();
  await page.getByLabel('Everyone else: variation or percentage rollout').selectOption('rollout');
  await page.getByLabel('Off (%)').fill('70');
  await expect(page.getByText('must be exactly 100 %')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save Staging' })).toBeDisabled();
  await page.getByLabel('On (%)').fill('30');
  await page.getByRole('button', { name: 'Save Staging' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();

  await page.getByRole('link', { name: 'Full history with changes' }).click();
  const entry = page.getByTestId('audit-entry').first();
  await expect(entry).toContainText('flag.environment.enabled');
  await expect(entry).toContainText('editor@switchyard.test');
  await expect(entry).toContainText('"weight": 30000');
});

test('an editor cannot change protected production but can preview it', async ({ page, request }) => {
  const key = uniqueKey('protected');
  await createFlag(request, key);
  await signIn(page, 'editor');
  await page.goto(`/flags/${key}?env=production`);
  await expect(page.getByText('Production is protected. Only owners can change it')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Serve targeting in Production' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save Production' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Evaluate' }).click();
  await expect(page.getByTestId('preview-result')).toContainText('OFF');
});

test('a concurrent edit is caught instead of silently overwritten', async ({ page, browser, request }) => {
  const key = uniqueKey('conflict');
  await createFlag(request, key);
  await signIn(page, 'editor');
  await page.goto(`/flags/${key}?env=development`);

  const other = await browser.newPage();
  await signIn(other, 'owner');
  await other.goto(`/flags/${key}?env=development`);
  await other.getByRole('switch', { name: 'Serve targeting in Development' }).click();
  await other.getByRole('button', { name: 'Save Development' }).click();
  await expect(other.getByText('Saved.')).toBeVisible();

  await page.getByRole('switch', { name: 'Serve targeting in Development' }).click();
  await page.getByRole('button', { name: 'Save Development' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'changed by someone else' })).toBeVisible();
  await page.getByRole('button', { name: 'Load the latest version' }).click();
  await expect(page.getByRole('switch', { name: 'Serve targeting in Development' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await other.close();
});

test('rules: add a country rule and preview who matches', async ({ page, request }) => {
  const key = uniqueKey('rules');
  await createFlag(request, key);
  await signIn(page, 'owner');
  await page.goto(`/flags/${key}?env=development`);
  await page.getByRole('switch', { name: 'Serve targeting in Development' }).click();
  await page.getByLabel('Everyone else: variation or percentage rollout').selectOption('off');
  await page.getByRole('button', { name: 'Add rule' }).click();
  const values = page.getByLabel('Rule 1, condition 1: values, comma separated');
  await values.fill('DE, AT');
  await values.blur();
  await page.getByRole('button', { name: 'Save Development' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();

  await page.getByLabel('Context (JSON)').fill('{"key": "u-1", "country": "AT"}');
  await page.getByRole('button', { name: 'Evaluate' }).click();
  await expect(page.getByTestId('preview-result')).toContainText('RULE_MATCH');
  await page.getByLabel('Context (JSON)').fill('{"key": "u-1", "country": "FR"}');
  await page.getByRole('button', { name: 'Evaluate' }).click();
  await expect(page.getByTestId('preview-result')).toContainText('FALLTHROUGH');
});

test('an owner creates a key, sees the secret once, and revokes it', async ({ page }) => {
  await signIn(page, 'owner');
  await page.getByRole('link', { name: 'API keys' }).click();
  await page.getByLabel('Environment').selectOption('staging');
  const name = uniqueKey('svc');
  await page.getByLabel('Key name').fill(name);
  await page.getByRole('button', { name: 'Create key' }).click();
  await expect(page.getByTestId('new-secret')).toHaveText(/^sy_server_/);

  await page.reload();
  await page.getByLabel('Environment').selectOption('staging');
  await expect(page.getByTestId('new-secret')).toHaveCount(0);
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: `Revoke ${name}` }).click();
  await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('Revoked');
});

test('a viewer reads everything but cannot change anything', async ({ page }) => {
  await signIn(page, 'viewer');
  await expect(page.getByRole('button', { name: 'New flag' })).toHaveCount(0);
  await page.getByRole('link', { name: 'New checkout' }).click();
  await expect(page.getByText('Your role can read flags but not change them.')).toBeVisible();
  await page.getByRole('link', { name: 'API keys' }).click();
  await expect(page.getByText('Your role cannot manage API keys.')).toBeVisible();
});

test('removing a condition keeps every other condition’s own values, and numbers stay numbers', async ({
  page,
  request,
}) => {
  const key = uniqueKey('clauses');
  await createFlag(request, key);
  await signIn(page, 'owner');
  await page.goto(`/flags/${key}?env=development`);
  await page.getByRole('button', { name: 'Add rule' }).click();
  await page.getByLabel('Rule 1, condition 1: values, comma separated').fill('DE');
  await page.getByRole('button', { name: 'Add condition' }).click();
  await page.getByLabel('Rule 1, condition 2: attribute').fill('plan');
  await page.getByLabel('Rule 1, condition 2: value type').selectOption('number');
  await page.getByLabel('Rule 1, condition 2: values, comma separated').fill('1, 2');

  await page.getByRole('button', { name: 'Remove rule 1, condition 1' }).click();
  await expect(page.getByLabel('Rule 1, condition 1: attribute')).toHaveValue('plan');
  await expect(page.getByLabel('Rule 1, condition 1: values, comma separated')).toHaveValue('1, 2');
  await page.getByRole('button', { name: 'Save Development' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();

  const saved = await request.get(`/api/flags/${key}`);
  const body = (await saved.json()) as { environments: Record<string, { rules: Array<{ clauses: unknown[] }> }> };
  const rules = body.environments['development']?.rules ?? [];
  expect(rules[0]?.clauses).toEqual([{ attribute: 'plan', op: 'in', values: [1, 2] }]);
});

test('a flag is server-side only until someone makes it available to client keys', async ({ page, request }) => {
  const key = uniqueKey('client');
  await createFlag(request, key);
  await signIn(page, 'editor');
  await page.goto(`/flags/${key}?env=development`);
  const toggle = page.getByRole('switch', { name: 'Available to client keys' });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('Browsers and apps with a client key can read this flag.')).toBeVisible();
});
