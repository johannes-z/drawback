import { expect, test } from './fixtures.js';

const APP = 'http://localhost:3005/';

test('the app remembers the picked tool options across reloads', async ({ page }) => {
  await page.goto(APP);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const panel = page.getByTestId('properties-panel');

  await page.getByTestId('tool-core.rectangle').click();
  await panel.getByTestId('fill-color').locator('[data-value="#ffc9c9"]').click();
  await page.getByTestId('tool-core.freedraw').click();
  await panel.getByTestId('freedraw-pressure').locator('[data-value="variable"]').click();
  // Saving is debounced.
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('drawback.toolDefaults')))
    .toContain('variable');

  await page.reload();
  await page.getByTestId('tool-core.ellipse').click();
  await expect(panel.getByTestId('fill-color').locator('[data-value="#ffc9c9"]')).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.getByTestId('tool-core.freedraw').click();
  await expect(
    panel.getByTestId('freedraw-pressure').locator('[data-value="variable"]'),
  ).toHaveAttribute('aria-checked', 'true');
});
