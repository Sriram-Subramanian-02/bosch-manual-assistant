import { test, expect } from '@playwright/test';
import { loginTestAccount } from './fixtures';
import { localPreview } from './local-preview';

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

for (const preview of [false, true]) test(`email registration and login preserve conversations ${preview ? 'through a changing preview port' : 'on the app port'}`, async ({ page, context, baseURL }) => {
  const proxy = preview ? await localPreview(baseURL!) : null;
  const appURL = proxy?.url || baseURL!;
  const { MongoClient } = await import('mongodb');
  const { randomUUID } = await import('node:crypto');
  const client = new MongoClient(process.env.MONGO_DB_URL!);
  const db = client.db('bosch');
  const email = `e2e-password-${randomUUID()}@example.com`;
  const password = 'A private test passphrase 123!';
  try {
    await page.goto(`${appURL}/sign-in`);
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Create an account', exact: true }).click();
    await page.getByLabel('Name', { exact: true }).fill('Password driver');
    await page.getByLabel('Email address', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password', { exact: true }).fill('A different passphrase');
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Your passwords do not match.' })).toBeVisible();
    await page.getByLabel('Confirm password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await expect(page).toHaveURL(appURL + '/');
    const user = await db.collection('manual_auth_users').findOne({ email });
    expect(user?.emailVerified).toBe(false);
    const credential = await db.collection('manual_auth_credentials').findOne({ userId: user!._id });
    expect(credential?.providerId).toBe('credential');
    expect(credential?.password).toBeTruthy();
    expect(credential?.password).not.toBe(password);
    expect(user).not.toHaveProperty('password');
    const created = await context.request.post(`${appURL}/api/conversations`, { headers: { origin: appURL }, data: { manual_id: 'verna' } });
    expect(created.status()).toBe(201);
    const thread = await created.json();
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    expect((await context.request.get(`${appURL}/api/conversations/${thread.id}/messages`)).status()).toBe(401);
    await page.getByLabel('Email address').fill(email.toUpperCase());
    await page.getByLabel('Password', { exact: true }).fill('Wrong password 123!');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Email or password is incorrect.' })).toBeVisible();
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(appURL + '/');
    expect((await context.request.get(`${appURL}/api/conversations/${thread.id}/messages`)).status()).toBe(200);
  } finally {
    const user = await db.collection('manual_auth_users').findOne({ email });
    if (user) {
      const threads = await db.collection('manual_conversations_v2').find({ owner: user._id }).toArray();
      await db.collection('manual_messages_v2').deleteMany({ conversation_id: { $in: threads.map(t => t.id) } });
      await db.collection('manual_conversations_v2').deleteMany({ owner: user._id });
      await db.collection('manual_auth_credentials').deleteMany({ userId: user._id });
      await db.collection('manual_auth_sessions').deleteMany({ userId: user._id });
      await db.collection('manual_auth_users').deleteOne({ _id: user._id });
    }
    await client.close();
    await proxy?.close();
  }
});
