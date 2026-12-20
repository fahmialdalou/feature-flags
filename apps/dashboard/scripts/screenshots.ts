import { chromium } from '@playwright/test';

const base = process.env['BASE_URL'] ?? 'http://localhost:4000';
const out = new URL('../../../docs/screenshots/', import.meta.url);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
const shot = (name: string) => page.screenshot({ path: new URL(`${name}.png`, out).pathname });

await page.goto(base);
await shot('sign-in');
await page.getByLabel('Email').fill('owner@switchyard.test');
await page.getByLabel('Password').fill('switchyard-demo');
await page.getByRole('button', { name: 'Sign in' }).click();
await page.getByRole('heading', { level: 1, name: 'Flags' }).waitFor();
await shot('flags');

await page.goto(`${base}/flags/new-checkout?env=production`);
await page.getByText('Everyone else').waitFor();
await page.getByLabel('Context (JSON)').fill('{\n  "key": "user-1002",\n  "country": "DE"\n}');
await page.getByRole('button', { name: 'Evaluate' }).click();
await page.getByTestId('preview-result').waitFor();
await page.screenshot({ path: new URL('flag-production.png', out).pathname, fullPage: true });

// A real change through the UI, so the audit screenshot shows a meaningful diff.
await page.goto(`${base}/flags/new-checkout?env=production`);
await page.getByLabel('New checkout (%)').fill(process.env['ROLLOUT_ON'] ?? '30');
await page.getByLabel('Old checkout (%)').fill(String(100 - Number(process.env['ROLLOUT_ON'] ?? '30')));
await page.getByRole('button', { name: 'Save Production' }).click();
await page.getByText('Saved.').waitFor();

await page.goto(`${base}/audit?entityKey=new-checkout`);
await page.getByTestId('audit-entry').first().waitFor();
await shot('audit');

await browser.close();
console.log('screenshots written to docs/screenshots');
