import { test, expect } from '@playwright/test';
import { loginTestAccount } from './fixtures';

test('signed-out users see sign-in and cannot call the chat API with legacy cookies or owner headers', async ({ page, context }) => {
  await context.addCookies([{ name: 'manual_session', value: 'old-anonymous-cookie', url: 'http://localhost:3000' }]);
  await page.goto('/');
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByRole('heading', { name: 'Welcome to your garage.' })).toBeVisible();
  const response = await context.request.get('/api/conversations', { headers: { 'X-Session-ID': '12345678-1234-1234-1234-123456789abc' } });
  expect(response.status()).toBe(401);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('accounts cannot read each other’s conversations and sign-out revokes access', async ({ browser, baseURL }) => {
  const first = await browser.newContext({ baseURL }), second = await browser.newContext({ baseURL });
  const a = await loginTestAccount(first, baseURL!), b = await loginTestAccount(second, baseURL!);
  try {
    const created = await first.request.post('/api/conversations', { headers: { origin: baseURL! }, data: { manual_id: 'verna' } });
    expect(created.status()).toBe(201);
    const thread = await created.json();
    expect((await first.request.get(`/api/conversations/${thread.id}/messages`)).status()).toBe(200);
    expect((await second.request.get(`/api/conversations/${thread.id}/messages`)).status()).toBe(404);
    const stolenOwner = await second.request.get(`/api/conversations/${thread.id}/messages`, { headers: { 'X-Session-ID': a.id } });
    expect(stolenOwner.status()).toBe(404);
    const page = await first.newPage();
    await page.goto('/');
    await expect(page.getByText('Test driver', { exact: true })).toBeAttached();
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    expect((await first.request.get('/api/conversations')).status()).toBe(401);
  } finally {
    await a.cleanup(); await b.cleanup(); await first.close(); await second.close();
  }
});
