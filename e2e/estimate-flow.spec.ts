import { test, expect, type Page } from '@playwright/test';

// A fixed estimate so the flow is hermetic — no API key, no model call.
// Subtotal = 300 + 250 = 550; at the default 30% markup the total is 715.
const MOCK_ESTIMATE = {
  project_summary: 'Repair front gutter and repaint the front door',
  line_items: [
    { category: 'labor', description: 'Front Gutter Repair — rehang and reseal', quantity: 1, unit: 'job', unit_cost: 300 },
    { category: 'labor', description: 'Front Door Prep & Paint — sand, prime, two coats', quantity: 1, unit: 'job', unit_cost: 250 },
  ],
  notes: 'Paint color to be confirmed with the customer.',
};

// Stub the estimate API and silence the PDF popup (window.open on a blob URL).
async function stubBackend(page: Page) {
  await page.route('**/api/generate-estimate', (route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ estimate: MOCK_ESTIMATE }) })
  );
}

// Skip onboarding, enter a job, and land on the estimate review screen.
async function reachEstimate(page: Page) {
  await page.goto('/');
  await page.getByText('Skip intro').click();
  const notes = page.getByPlaceholder('Anything the voice note missed...');
  await notes.fill('Gutter is coming off the front of the house and the front door needs paint');
  await page.getByRole('button', { name: /GENERATE ESTIMATE/ }).click();
  await expect(page.getByText(MOCK_ESTIMATE.project_summary)).toBeVisible();
}

// Setting a React-controlled range input needs the native value setter plus an
// input event so React's onChange fires. locator.fill() does not drive ranges.
async function setRange(page: Page, value: string) {
  await page.locator('input[type="range"]').evaluate((el, val) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, val);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

test.beforeEach(async ({ page }) => {
  await stubBackend(page);
});

test('generates an estimate and applies the default markup', async ({ page }) => {
  await reachEstimate(page);

  // Both line items render...
  await expect(page.getByText('Front Gutter Repair — rehang and reseal')).toBeVisible();
  await expect(page.getByText('Front Door Prep & Paint — sand, prime, two coats')).toBeVisible();

  // ...with per-line totals marked up 30% (300 -> 390, 250 -> 325)...
  await expect(page.getByText('$390.00')).toBeVisible();
  await expect(page.getByText('$325.00')).toBeVisible();

  // ...and the grand total reflecting 30% on the 550 subtotal.
  await expect(page.getByText('incl. 30% on $550.00')).toBeVisible();
  await expect(page.getByText('$715', { exact: false })).toBeVisible();
});

test('recomputes the total when the markup slider changes', async ({ page }) => {
  await reachEstimate(page);

  // 550 subtotal at 50% markup = 825.
  await setRange(page, '50');
  await expect(page.getByText('incl. 50% on $550.00')).toBeVisible();
  await expect(page.getByText('$825', { exact: false })).toBeVisible();
});

test('edits a line item and the total follows through commit', async ({ page }) => {
  await reachEstimate(page);

  await page.getByRole('button', { name: /Edit/ }).click();

  // Unit-cost inputs are the decimal fields: [qty0, cost0, qty1, cost1].
  // The first line's unit cost is pre-filled to 300.00; bump it to 400.
  const firstUnitCost = page.locator('input[inputmode="decimal"]').nth(1);
  await firstUnitCost.fill('400');

  // Live edit total: (400 + 250) * 1.3 = 845.
  await expect(page.getByText('incl. 30% on $650.00')).toBeVisible();
  await expect(page.getByText('$845', { exact: false })).toBeVisible();

  await page.getByRole('button', { name: /Save changes/ }).click();

  // Back in read mode the committed total holds, and the new line total shows.
  await expect(page.getByRole('button', { name: /Edit/ })).toBeVisible();
  await expect(page.getByText('incl. 30% on $650.00')).toBeVisible();
  await expect(page.getByText('$520.00')).toBeVisible(); // 400 * 1.3
});

test('sends the estimate and increments the saved quote count', async ({ page }) => {
  await reachEstimate(page);

  await expect(page.evaluate(() => localStorage.getItem('sturdy_quote_count'))).resolves.toBeNull();

  // Assert the OUTCOME — a PDF actually reaches the user — rather than which
  // browser API delivered it. This test previously stubbed window.open and
  // counted calls, so it broke the moment that stopped being how the file was
  // delivered, while saying nothing about whether a Builder got their estimate.
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /SEND ESTIMATE/ }).click();

  // The button confirms the send...
  await expect(page.getByText('✓ ESTIMATE SENT')).toBeVisible();

  // ...a PDF is delivered, named so it can be found later...
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^Estimate-\d{4}-\d{2}-\d{2}.*\.pdf$/);

  // ...and the quote count persisted.
  await expect(page.evaluate(() => localStorage.getItem('sturdy_quote_count'))).resolves.toBe('1');
});

test('persists a draft and offers to resume it after reload', async ({ page }) => {
  await reachEstimate(page);

  // The auto-saved draft should be in localStorage.
  const draft = await page.evaluate(() => localStorage.getItem('sturdy_draft'));
  expect(draft).toContain('project_summary');

  // Reload lands on the capture screen (onboarding already complete) with a
  // resume affordance, which restores the estimate.
  await page.reload();
  const resume = page.getByRole('button', { name: /Resume last estimate/ });
  await expect(resume).toBeVisible();
  await resume.click();
  await expect(page.getByText(MOCK_ESTIMATE.project_summary)).toBeVisible();
});
