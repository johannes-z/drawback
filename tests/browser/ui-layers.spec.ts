import { expect, test, type Page } from './fixtures.js';
import { boxOf, createElement, editorA, elementOf, openEditor, select } from './ui-helpers.js';

test.beforeEach(async ({ page }) => {
  await openEditor(page);
});

const panel = (page: Page) => editorA(page).getByTestId('layers-panel');
const row = (page: Page, kind: string, id: string) =>
  panel(page).getByTestId(`layer-row-${kind}-${id}`);

test('tree shows layers, groups and elements and syncs selection both ways', async ({ page }) => {
  const a = await createElement(page, { type: 'core.rectangle', x: 100, y: 100, w: 80, h: 60 });
  const b = await createElement(page, {
    type: 'core.ellipse',
    x: 250,
    y: 100,
    w: 80,
    h: 60,
    name: 'Moon',
  });
  const c = await createElement(page, { type: 'core.rectangle', x: 400, y: 100, w: 80, h: 60 });
  const group = await page.evaluate(
    (ids) => window.__defaultEditor.editor.groups.group(ids as never),
    [a, c],
  );
  await expect(row(page, 'layer', 'layer-main')).toBeVisible();
  await expect(row(page, 'element', b)).toContainText('Moon');
  await expect(row(page, 'group', group)).toBeVisible();
  await expect(row(page, 'element', a)).toHaveCount(0);
  await row(page, 'group', group).locator('.db-tree-toggle').click();
  await expect(row(page, 'element', a)).toBeVisible();

  await row(page, 'element', b).click();
  expect(await page.evaluate(() => window.__defaultEditor.editor.selection.get())).toEqual([b]);
  await row(page, 'element', a).click({ modifiers: ['ControlOrMeta'] });
  expect(await page.evaluate(() => window.__defaultEditor.editor.selection.get())).toEqual([b, a]);
  await select(page, [c]);
  await expect(row(page, 'element', c)).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'element', b)).toHaveAttribute('aria-selected', 'false');
});

test('Escape closes the panel from the canvas or inside it, not while renaming', async ({
  page,
}) => {
  const canvas = editorA(page).getByTestId('canvas-root');
  const toggle = editorA(page).getByTestId('layers-toggle');
  await expect(panel(page)).toBeVisible();
  await canvas.focus();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);

  await toggle.click();
  await row(page, 'layer', 'layer-main').focus();
  await page.keyboard.press('F2');
  await panel(page).getByTestId('layer-rename').press('Escape');
  await expect(panel(page).getByTestId('layer-rename')).toHaveCount(0);
  await expect(panel(page)).toBeVisible();

  await row(page, 'layer', 'layer-main').focus();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(canvas).toBeFocused();
});

test('rename, visibility and lock toggles', async ({ page }) => {
  const id = await createElement(page, { type: 'core.rectangle', x: 100, y: 100, w: 80, h: 60 });
  await row(page, 'element', id).dblclick();
  await panel(page).getByTestId('layer-rename').fill('Door');
  await page.keyboard.press('Enter');
  expect((await elementOf(page, id))?.name).toBe('Door');
  await expect(row(page, 'element', id)).toContainText('Door');

  await row(page, 'layer', 'layer-main').focus();
  await page.keyboard.press('F2');
  await panel(page).getByTestId('layer-rename').fill('Map');
  await page.keyboard.press('Enter');
  expect(
    await page.evaluate(
      () => window.__defaultEditor.editor.layers.get('layer-main' as never)?.name,
    ),
  ).toBe('Map');

  await panel(page).getByTestId(`layer-visibility-${id}`).click();
  expect((await elementOf(page, id))?.hidden).toBe(true);
  await panel(page).getByTestId(`layer-lock-${id}`).click();
  expect((await elementOf(page, id))?.locked).toBe(true);
  await panel(page).getByTestId('layer-lock-layer-main').click();
  expect(
    await page.evaluate(
      () => window.__defaultEditor.editor.layers.get('layer-main' as never)?.locked,
    ),
  ).toBe(true);
});

test('deleting a layer removes its nested layers and elements after asking', async ({ page }) => {
  await expect(panel(page).getByTestId('layer-delete-layer-main')).toHaveCount(0);
  const [outer, inner] = await page.evaluate(() => {
    const { layers } = window.__defaultEditor.editor;
    const outer = layers.create({ name: 'Outer' });
    return [outer, layers.create({ name: 'Inner', parentId: outer })];
  });
  await page.evaluate((layerId) => {
    window.__defaultEditor.editor.layers.setActive(layerId as never);
  }, inner);
  const id = await createElement(page, { type: 'core.rectangle', x: 100, y: 100, w: 80, h: 60 });
  expect((await elementOf(page, id))?.layerId).toBe(inner);

  page.once('dialog', (dialog) => void dialog.dismiss());
  await panel(page).getByTestId(`layer-delete-${outer}`).click();
  await expect(row(page, 'layer', outer)).toBeVisible();

  page.once('dialog', (dialog) => void dialog.accept());
  await panel(page).getByTestId(`layer-delete-${outer}`).click();
  await expect(row(page, 'layer', outer)).toHaveCount(0);
  expect(await elementOf(page, id)).toBeUndefined();
  expect(
    await page.evaluate(() => window.__defaultEditor.editor.layers.list().map((layer) => layer.id)),
  ).toEqual(['layer-main']);

  await page.evaluate(() => window.__defaultEditor.editor.history.undo());
  await expect(row(page, 'layer', inner)).toBeVisible();
  expect((await elementOf(page, id))?.layerId).toBe(inner);
});

test('a layer row opens a layer menu that deletes the layer', async ({ page }) => {
  const id = await createElement(page, { type: 'core.rectangle', x: 100, y: 100, w: 80, h: 60 });
  await select(page, [id]);
  const menu = editorA(page).getByTestId('context-menu');
  await row(page, 'layer', 'layer-main').click({ button: 'right' });
  await expect(menu.locator('.db-menu-label')).toHaveText([
    'Cut',
    'Copy',
    'Paste',
    'Duplicate',
    'Lock',
    'Hide',
  ]);
  await expect(menu.getByTestId('menu-item-core.layer.cut')).toBeDisabled();
  await page.keyboard.press('Escape');

  const extra = await page.evaluate(() =>
    window.__defaultEditor.editor.layers.create({ name: 'Extra' }),
  );
  const layer = (layerId: string) =>
    page.evaluate((current) => window.__defaultEditor.editor.layers.get(current as never), layerId);
  const menuItem = async (layerId: string, name: string) => {
    await row(page, 'layer', layerId).click({ button: 'right' });
    await menu.getByTestId(`menu-item-core.layer.${name}`).click();
  };

  await menuItem(extra, 'visibility');
  expect((await layer(extra))?.hidden).toBe(true);
  await row(page, 'layer', extra).click({ button: 'right' });
  await expect(menu.getByTestId('menu-item-core.layer.visibility')).toContainText('Show');
  await page.keyboard.press('Escape');
  await menuItem(extra, 'visibility');
  expect((await layer(extra))?.hidden).toBe(false);
  await menuItem(extra, 'lock');
  expect((await layer(extra))?.locked).toBe(true);
  await menuItem(extra, 'lock');
  expect((await layer(extra))?.locked).toBe(false);

  await menuItem(extra, 'delete');
  await expect(row(page, 'layer', extra)).toHaveCount(0);
  expect(await elementOf(page, id)).toBeDefined();
});

test('layer menu cuts, copies, pastes and duplicates whole layers', async ({ page }) => {
  const menu = editorA(page).getByTestId('context-menu');
  const map = await page.evaluate(() =>
    window.__defaultEditor.editor.layers.create({ name: 'Map' }),
  );
  await page.evaluate((layerId) => {
    window.__defaultEditor.editor.layers.setActive(layerId as never);
  }, map);
  await createElement(page, { type: 'core.rectangle', x: 100, y: 100, w: 80, h: 60 });
  const names = () =>
    page.evaluate(() =>
      window.__defaultEditor.editor.layers
        .list()
        .map((layer) => layer.name)
        .sort(),
    );
  const count = () =>
    page.evaluate(
      () => window.__defaultEditor.editor.elements.query({ includeHidden: true }).length,
    );
  const menuItem = async (layerId: string, name: string) => {
    await row(page, 'layer', layerId).click({ button: 'right' });
    await menu.getByTestId(`menu-item-core.layer.${name}`).click();
  };

  await menuItem(map, 'duplicate');
  await expect.poll(names).toEqual(['Main', 'Map', 'Map copy']);
  expect(await count()).toBe(2);

  await menuItem(map, 'copy');
  await menuItem('layer-main', 'paste');
  await expect.poll(names).toEqual(['Main', 'Map', 'Map', 'Map copy']);
  expect(await count()).toBe(3);

  await menuItem(map, 'cut');
  await expect(row(page, 'layer', map)).toHaveCount(0);
  await expect.poll(names).toEqual(['Main', 'Map', 'Map copy']);
  expect(await count()).toBe(2);
});

test('layer menu shortcuts work on a focused layer row', async ({ page }) => {
  const menu = editorA(page).getByTestId('context-menu');
  const map = await page.evaluate(() =>
    window.__defaultEditor.editor.layers.create({ name: 'Map' }),
  );
  const layer = (layerId: string) =>
    page.evaluate((current) => window.__defaultEditor.editor.layers.get(current as never), layerId);
  const names = () =>
    page.evaluate(() =>
      window.__defaultEditor.editor.layers
        .list()
        .map((entry) => entry.name)
        .sort(),
    );

  await row(page, 'layer', map).click({ button: 'right' });
  await expect(menu.getByTestId('menu-item-core.layer.duplicate')).toContainText(/D$/);
  await expect(menu.getByTestId('menu-item-core.layer.delete')).toContainText(
    /Delete layer.*Delete$/,
  );
  await page.keyboard.press('Escape');

  await row(page, 'layer', map).focus();
  await page.keyboard.press('ControlOrMeta+Shift+H');
  expect((await layer(map))?.hidden).toBe(true);
  await page.keyboard.press('ControlOrMeta+Shift+L');
  expect((await layer(map))?.locked).toBe(true);
  await page.keyboard.press('ControlOrMeta+D');
  await expect.poll(names).toEqual(['Main', 'Map', 'Map copy']);
  await row(page, 'layer', map).focus();
  await page.keyboard.press('Delete');
  await expect(row(page, 'layer', map)).toHaveCount(0);
});

test('drag and drop reorders elements and moves them between layers', async ({ page }) => {
  const bottom = await createElement(page, {
    type: 'core.rectangle',
    x: 100,
    y: 100,
    w: 80,
    h: 60,
  });
  const top = await createElement(page, { type: 'core.ellipse', x: 150, y: 120, w: 80, h: 60 });
  const order = () =>
    page.evaluate(() =>
      window.__defaultEditor.editor.elements.inRenderOrder().map((element) => element.id),
    );
  expect(await order()).toEqual([bottom, top]);
  await row(page, 'element', bottom).dragTo(row(page, 'element', top), {
    targetPosition: { x: 40, y: 3 },
  });
  expect(await order()).toEqual([top, bottom]);

  await panel(page).getByTestId('layers-add').click();
  const added = await page.evaluate(() => window.__defaultEditor.editor.layers.active());
  await row(page, 'element', top).dragTo(row(page, 'layer', added));
  expect((await elementOf(page, top))?.layerId).toBe(added);
});

test('the drop indicator stays on across row gaps and row contents', async ({ page }) => {
  const box = { type: 'core.rectangle', y: 100, w: 60, h: 40 };
  const dragged = await createElement(page, { ...box, x: 100 });
  const middle = await createElement(page, { ...box, x: 200 });
  const top = await createElement(page, { ...box, x: 300 });
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await row(page, 'element', dragged).dispatchEvent('dragstart', { dataTransfer: transfer });
  const topBox = await boxOf(row(page, 'element', top));
  const middleBox = await boxOf(row(page, 'element', middle));
  const dragOver = (y: number, target: ReturnType<typeof row>) =>
    target.dispatchEvent('dragover', {
      dataTransfer: transfer,
      clientX: topBox.x + 40,
      clientY: y,
      bubbles: true,
    });

  await dragOver(topBox.y + topBox.height + 0.5, row(page, 'element', middle));
  await expect(row(page, 'element', top)).toHaveClass(/db-drop-below/);
  await expect(row(page, 'element', middle)).not.toHaveClass(/db-drop-/);
  const leave = (x: number, y: number) =>
    row(page, 'element', top).locator('.db-row-name').dispatchEvent('dragleave', {
      dataTransfer: transfer,
      clientX: x,
      clientY: y,
      bubbles: true,
    });
  await leave(topBox.x + 40, topBox.y + topBox.height + 0.5);
  await expect(row(page, 'element', top)).toHaveClass(/db-drop-below/);
  await dragOver(middleBox.y + 3, row(page, 'element', middle).locator('.db-row-name'));
  await expect(row(page, 'element', middle)).toHaveClass(/db-drop-above/);
  await leave(topBox.x - 50, middleBox.y + 3);
  await expect(panel(page).locator('[class*="db-drop-"]')).toHaveCount(0);
  await dragOver(middleBox.y + 3, row(page, 'element', middle));
  await row(page, 'element', dragged).dispatchEvent('dragend', { dataTransfer: transfer });
  await expect(panel(page).locator('[class*="db-drop-"]')).toHaveCount(0);
});

test('dropping elements next to an element of another layer moves them there', async ({ page }) => {
  const box = { type: 'core.rectangle', y: 100, w: 60, h: 40 };
  const first = await createElement(page, { ...box, x: 100 });
  const second = await createElement(page, { ...box, x: 200 });
  const other = await page.evaluate(() => {
    const editor = window.__defaultEditor.editor;
    return editor.layers.create({ name: 'Other' });
  });
  const anchor = await createElement(page, { ...box, x: 300, layerId: other });
  await select(page, [first, second]);
  await row(page, 'element', second).dragTo(row(page, 'element', anchor), {
    targetPosition: { x: 40, y: 3 },
  });
  const order = await page.evaluate(
    (layerId) =>
      window.__defaultEditor.editor.elements
        .inRenderOrder({ layerId: layerId as never })
        .map((element) => element.id),
    other,
  );
  expect(order).toEqual([anchor, first, second]);
});

test('dropping a nested layer below the rows moves it to the root', async ({ page }) => {
  const nested = await page.evaluate(() =>
    window.__defaultEditor.editor.layers.create({
      name: 'Nested',
      parentId: 'layer-main' as never,
    }),
  );
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  const tree = panel(page).getByTestId('layers-tree');
  const treeBox = await boxOf(tree);
  await row(page, 'layer', nested).dispatchEvent('dragstart', { dataTransfer: transfer });
  const below = {
    dataTransfer: transfer,
    clientX: treeBox.x + 60,
    clientY: treeBox.y + treeBox.height - 10,
    bubbles: true,
  };
  await tree.dispatchEvent('dragover', below);
  await expect(panel(page).locator('.db-drop-end')).toHaveCount(1);
  await tree.dispatchEvent('drop', below);
  const layers = await page.evaluate(() =>
    window.__defaultEditor.editor.layers
      .list()
      .map((layer) => `${layer.id}:${layer.parentId ?? 'root'}`),
  );
  expect(layers).toContain(`${nested}:root`);
  await expect(panel(page).locator('.db-drop-end')).toHaveCount(0);
});

test('the space above the first row drops above it', async ({ page }) => {
  const other = await page.evaluate(() =>
    window.__defaultEditor.editor.layers.create({ name: 'Other' }),
  );
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await row(page, 'layer', 'layer-main').dispatchEvent('dragstart', { dataTransfer: transfer });
  const first = await boxOf(row(page, 'layer', other));
  await panel(page)
    .getByTestId('layers-tree')
    .dispatchEvent('dragover', {
      dataTransfer: transfer,
      clientX: first.x + 60,
      clientY: first.y - 3,
      bubbles: true,
    });
  await expect(row(page, 'layer', other)).toHaveClass(/db-drop-above/);
});

test('expanded layers stay pinned while their contents scroll past', async ({ page }) => {
  await page.evaluate(() => {
    window.__defaultEditor.editor.elements.createMany(
      Array.from({ length: 60 }, (_, index) => ({
        type: 'core.rectangle',
        x: index * 30,
        y: 0,
        w: 20,
        h: 20,
      })),
    );
  });
  await expect(panel(page).getByTestId('layer-pinned-layer-main')).toHaveCount(0);
  await panel(page)
    .getByTestId('layers-tree')
    .evaluate((tree) => {
      tree.scrollTop = 400;
      tree.dispatchEvent(new Event('scroll'));
    });
  const pinned = panel(page).getByTestId('layer-pinned-layer-main');
  await expect(pinned).toBeVisible();
  const treeBox = await boxOf(panel(page).getByTestId('layers-tree'));
  expect(Math.abs((await boxOf(pinned)).y - treeBox.y)).toBeLessThan(2);
  await pinned.click();
  await expect(pinned).toHaveCount(0);
});

test('search filters rows and large documents stay virtualized', async ({ page }) => {
  await page.evaluate(() => {
    const editor = window.__defaultEditor.editor;
    editor.elements.createMany(
      Array.from({ length: 10_000 }, (_, index) => ({
        type: 'core.rectangle',
        x: (index % 100) * 30,
        y: Math.floor(index / 100) * 30,
        w: 20,
        h: 20,
        name: `Box ${index}`,
      })),
    );
  });
  const rendered = await panel(page).locator('[role="treeitem"]').count();
  expect(rendered).toBeLessThan(80);
  const started = Date.now();
  await panel(page)
    .getByTestId('layers-tree')
    .evaluate((tree) => {
      tree.scrollTop = tree.scrollHeight;
      tree.dispatchEvent(new Event('scroll'));
    });
  await expect(panel(page).getByText('Box 0', { exact: true })).toBeVisible();
  expect(Date.now() - started).toBeLessThan(2_000);

  await panel(page).getByTestId('layers-search').fill('Box 9999');
  await expect(panel(page).locator('[role="treeitem"]')).toHaveCount(2);
  await panel(page).getByTestId('layers-search').fill('nothing matches this');
  await expect(panel(page).getByText('No matches')).toBeVisible();
});

test('hide and lock are disabled where the permission is missing', async ({ page }) => {
  const id = await createElement(page, { type: 'core.rectangle', x: 100, y: 100, w: 80, h: 60 });
  await page.evaluate(() =>
    window.__defaultEditor.editor.permissions.setResolver((target, computed) =>
      target.kind === 'layer' ? computed.without('core.lock') : computed,
    ),
  );
  await expect(panel(page).getByTestId('layer-visibility-layer-main')).toBeDisabled();
  await expect(panel(page).getByTestId('layer-lock-layer-main')).toBeDisabled();
  await expect(panel(page).getByTestId(`layer-lock-${id}`)).toBeEnabled();
  await page.evaluate(() => window.__defaultEditor.editor.permissions.setResolver(undefined));
  await expect(panel(page).getByTestId('layer-lock-layer-main')).toBeEnabled();
});
