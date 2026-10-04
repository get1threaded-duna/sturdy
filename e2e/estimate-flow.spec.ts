import { test, expect, type Page } from '@playwright/test';

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z2h8AAAAASUVORK5CYII=',
  'base64'
);

async function openQuickEstimate(page: Page) {
  await page.goto('/');
  await page.getByText('Skip intro').click();
}

async function addPhoto(page: Page) {
  await page.locator('input[type="file"][accept="image/*"]').first().setInputFiles({
    name: 'job.png',
    mimeType: 'image/png',
    buffer: ONE_PIXEL_PNG,
  });
}

test('Quick Estimate requires a real job photo', async ({ page }) => {
  await openQuickEstimate(page);

  const generate = page.getByRole('button', { name: /GENERATE ESTIMATE/ });
  await expect(generate).toBeDisabled();

  await page.getByPlaceholder('Anything the voice note missed...').fill('Front door is sticking.');
  await expect(generate).toBeDisabled();

  await addPhoto(page);
  await expect(generate).toBeEnabled();
});

test('Quick Estimate sends photos and scheduling into the Leads estimator', async ({ page }) => {
  let body: Record<string, any> | null = null;

  await page.route('**/api/quick-estimate', async route => {
    body = route.request().postDataJSON();
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, leadId: 'lead-test', status: 'estimated' }),
    });
  });
  await page.route('**/leads/lead-test', route =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Lead ready</h1>' })
  );

  await openQuickEstimate(page);
  await page.locator('select').selectOption('Doors or windows');
  await page.getByPlaceholder('Anything the voice note missed...').fill('Rehang the storage door and check the finish.');
  await addPhoto(page);
  await page.getByRole('button', { name: /NO · MULTI-VISIT/ }).click();
  await page.getByRole('button', { name: /GENERATE ESTIMATE/ }).click();

  await page.waitForURL('**/leads/lead-test');

  expect(body).not.toBeNull();
  expect(body?.category).toBe('Doors or windows');
  expect(body?.note).toContain('Rehang the storage door');
  expect(body?.requiresMultipleVisits).toBe(true);
  expect(body?.photos).toHaveLength(1);
  expect(body?.photos?.[0]?.dataUrl).toMatch(/^data:image\/jpeg;base64,/);
  expect(body?.rateCard?.defaultMarkup).toBe(30);
  expect(body?.rateCard?.depositThreshold).toBe(500);
  expect(body?.rateCard?.depositPercent).toBe(50);
});
