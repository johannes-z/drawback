import { expect, type Page, test } from './fixtures.js';
import { canvasOrigin, createElement, openEditor, select } from './ui-helpers';

test.beforeEach(async ({ page }) => {
  await openEditor(page);
  await page.evaluate(() => {
    const editor = window.__defaultEditor!.editor;
    const opened: string[] = [];
    Reflect.set(window, '__opened', opened);
    editor.links.registerScheme('example', { open: (url) => opened.push(url) });
  });
});

const opened = (page: Page) => page.evaluate(() => Reflect.get(window, '__opened') as string[]);

test('the link badge and Mod+click open an element link', async ({ page }) => {
  const id = await createElement(page, {
    type: 'core.rectangle',
    x: 200,
    y: 200,
    w: 160,
    h: 100,
    style: { fillStyle: 'solid', fillColor: '#ffec99' },
  });
  await page.evaluate((elementId) => {
    window.__defaultEditor!.editor.links.set(elementId as never, 'example://note/1');
  }, id);
  const origin = await canvasOrigin(page);

  await page.mouse.click(origin.x + 360 + 4 + 9, origin.y + 200 - 4 - 9);
  await expect.poll(() => opened(page)).toEqual(['example://note/1']);

  await page.keyboard.down('ControlOrMeta');
  await page.mouse.click(origin.x + 280, origin.y + 250);
  await page.keyboard.up('ControlOrMeta');
  await expect.poll(() => opened(page)).toEqual(['example://note/1', 'example://note/1']);
  expect(await page.evaluate(() => window.__defaultEditor!.editor.selection.get())).toEqual([]);
});

test('links without an allowed scheme draw no badge and stay inert', async ({ page }) => {
  const id = await createElement(page, {
    type: 'core.rectangle',
    x: 200,
    y: 200,
    w: 160,
    h: 100,
    link: 'ftp://example.com',
    style: { fillStyle: 'solid', fillColor: '#ffec99' },
  });
  const origin = await canvasOrigin(page);
  await page.mouse.click(origin.x + 360 + 4 + 9, origin.y + 200 - 4 - 9);
  await page.keyboard.down('ControlOrMeta');
  await page.mouse.click(origin.x + 280, origin.y + 250);
  await page.keyboard.up('ControlOrMeta');
  expect(await opened(page)).toEqual([]);
  expect(await page.evaluate(() => window.__defaultEditor!.editor.selection.get())).toEqual([id]);
});

test('Mod+K, the context menu and the properties panel edit a link', async ({ page }) => {
  const id = await createElement(page, {
    type: 'core.rectangle',
    x: 200,
    y: 200,
    w: 160,
    h: 100,
    style: { fillStyle: 'solid', fillColor: '#ffec99' },
  });
  await select(page, [id]);
  const link = () =>
    page.evaluate((elementId) => window.__defaultEditor!.editor.links.get(elementId as never), id);
  const popover = page.getByTestId('link-editor');
  const input = popover.getByTestId('link-input');

  // No link and not editing: nothing to show.
  await expect(popover).toHaveCount(0);
  await page.locator('[data-testid="editor-a"] [data-testid="canvas-root"]').focus();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute('placeholder', 'Type or paste your link here');
  await input.fill('javascript:alert(1)');
  await input.press('Enter');
  await expect(popover.getByRole('alert')).toBeVisible();
  await input.fill('example://note/2');
  await input.press('Enter');
  await expect(input).toHaveCount(0);
  expect(await link()).toBe('example://note/2');

  // The saved link shows above the element; clicking it opens it.
  await expect(popover.getByTestId('link-url')).toHaveText('example://note/2');
  await popover.getByTestId('link-url').click();
  await expect.poll(() => opened(page)).toEqual(['example://note/2']);

  // Edit from the properties action, Escape cancels, the trash button removes the link.
  await page.getByTestId('action-ui.link.edit').click();
  await expect(input).toHaveValue('example://note/2');
  await input.press('Escape');
  await expect(input).toHaveCount(0);
  await popover.getByTestId('link-edit').click();
  await expect(input).toBeFocused();
  await input.press('Escape');
  await popover.getByTestId('link-remove').click();
  expect(await link()).toBeUndefined();
  await expect(popover).toHaveCount(0);

  const origin = await canvasOrigin(page);
  await page.mouse.click(origin.x + 280, origin.y + 250, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit link…' }).click();
  await expect(input).toBeVisible();
});
