import { test, expect } from './fixtures';

const manuals = [
  { id: 'exter', name: 'Hyundai Exter', category: 'Compact SUV', brand: 'Hyundai' },
  { id: 'punch', name: 'Tata Punch', category: 'Micro SUV', brand: 'Tata' },
];
const thread = { id: '12345678-1234-1234-1234-123456789abc', manual_id: 'exter', title: 'New conversation', updated_at: '2026-01-01T00:00:00Z' };

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/auth/')) return route.continue();
    if (url.pathname === '/api/manuals') return route.fulfill({ json: manuals });
    if (url.pathname === '/api/conversations') return route.fulfill({ json: route.request().method() === 'POST' ? { ...thread, manual_id: route.request().postDataJSON().manual_id } : [] });
    if (url.pathname.endsWith('/messages')) {
      const content = route.request().postDataJSON().message;
      return route.fulfill({ json: [
        { id: 'user-1', role: 'user', content, sources: [], images: [] },
        { id: 'assistant-1', role: 'assistant', content: 'Read the tyre label [1].', sources: [{ id: 1, page: 26, manual_id: 'exter', car: 'Hyundai Exter', excerpt: '' }], images: [] },
      ] });
    }
    if (url.pathname.includes('/pages/')) return route.fulfill({ status: 404 });
    return route.abort();
  });
});

test('sends a question and opens its original manual reference', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Find the right tyre pressure/ }).click();
  await expect(page.getByText('Read the tyre label [1].')).toBeVisible();
  await page.getByRole('button', { name: '1 Hyundai Exter · Page 27', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Reference page' })).toBeVisible();
  await expect(page.getByText('This page is unavailable. Try the previous page.')).toBeVisible();
});

test('preserves the question after a failed answer', async ({ page }) => {
  await page.route('**/api/conversations/*/messages', route => route.fulfill({ status: 503, json: { detail: 'Please try again.' } }));
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Your question' }).fill('Where is the tyre label?');
  await page.getByRole('button', { name: 'Send question', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Please try again.' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Your question' })).toHaveValue('Where is the tyre label?');
});

test('mobile navigation changes vehicle without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Tata Punch Micro SUV' }).click();
  await expect(page.getByRole('heading', { name: 'Tata Punch', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});


test('all vehicles is the default and same-page citations open distinct handbooks', async ({ page }) => {
  let scope = '';
  await page.route('**/api/conversations', route => {
    if (route.request().method() === 'POST') {
      scope = route.request().postDataJSON().manual_id;
      return route.fulfill({ json: { ...thread, manual_id: scope } });
    }
    return route.fulfill({ json: [] });
  });
  await page.route('**/api/conversations/*/messages', route => route.fulfill({ json: [
    { id: 'answer', role: 'assistant', content: 'Exter [1]. Punch [2].', sources: [
      { id: 1, page: 26, manual_id: 'exter', car: 'Hyundai Exter', excerpt: '' },
      { id: 2, page: 26, manual_id: 'punch', car: 'Tata Punch', excerpt: '' },
    ], images: [] },
  ] }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'All vehicles', exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Your question' }).fill('Compare Exter and Punch');
  await page.getByRole('button', { name: 'Send question', exact: true }).click();
  await expect(page.getByText('Exter [1]. Punch [2].')).toBeVisible();
  expect(scope).toBe('all');
  for (const [id, car, slug] of [[1, 'Hyundai Exter', 'exter'], [2, 'Tata Punch', 'punch']]) {
    const request = page.waitForRequest(`**/api/manuals/${slug}/pages/26`);
    await page.getByRole('button', { name: `${id} ${car} · Page 27`, exact: true }).click();
    await request;
    await expect(page.getByRole('complementary', { name: 'Reference page' }).getByText(car as string, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Close reference', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Manual library', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: /All vehicles/ })).toHaveCount(0);
});
