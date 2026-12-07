import { expect, test } from './fixtures.js';
import { boxOf } from './ui-helpers.js';

test.beforeEach(async ({ page }) => {
  await page.goto('http://localhost:3003/');
  await expect(page.locator('[data-testid="canvas-root"]')).toHaveCount(1);
});

test('host toolbar drives the editor through hooks', async ({ page }) => {
  await page.getByTestId('host-tool-core.ellipse').click();
  expect(await page.evaluate(() => window.__customUi.editor.tools.active())).toBe('core.ellipse');
  await expect(page.getByTestId('host-tool-core.ellipse')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('host-undo')).toBeDisabled();
  await page.getByTestId('host-add-note').click();
  await expect(page.getByTestId('host-undo')).toBeEnabled();
  await expect(page.getByTestId('host-selection')).toHaveText('1 selected');
  await page.getByTestId('host-undo').click();
  await expect(page.getByTestId('host-selection')).toHaveText('0 selected');
});

test('stock panels render outside the canvas container', async ({ page }) => {
  const sidebar = page.getByTestId('host-sidebar');
  await expect(sidebar.getByTestId('layers-panel')).toBeVisible();
  await expect(sidebar.getByTestId('minimap')).toBeVisible();
  expect(await page.locator('.host-editor [data-testid="layers-panel"]').count()).toBe(0);
  const note = await page.evaluate(
    () => window.__customUi.editor.elements.query({ type: 'host.note' })[0]!.id,
  );
  await sidebar.getByTestId(`layer-row-element-${note}`).click();
  await expect(sidebar.getByTestId('properties-panel')).toBeVisible();
  await sidebar.getByTestId('note-text').fill('Updated');
  await expect(page.getByTestId('note-view')).toHaveText('Updated');
});

test('React HTML views receive host context through portals', async ({ page }) => {
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-brand', 'acme');
});

test('the stock context menu works in a host layout', async ({ page }) => {
  const box = await boxOf(page.locator('[data-testid="canvas-root"]'));
  await page.mouse.click(box.x + 300, box.y + 100, { button: 'right' });
  await expect(page.getByTestId('context-menu')).toBeVisible();
  await page.getByTestId('menu-item-core.duplicate').click();
  expect(await page.evaluate(() => window.__customUi.editor.elements.query().length)).toBe(3);
});
