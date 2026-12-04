import { expect, test, type Page } from './fixtures.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-testid="canvas-root"]')).toHaveCount(2);
  await page.evaluate(() => {
    const hooks = window.__canvasPlayground;

    if (hooks === undefined) {
      throw new Error('Playground hooks are unavailable.');
    }

    const layer = (id: string, order: string, name: string, data?: Record<string, unknown>) => ({
      kind: 'layer',
      id,
      order,
      name,
      hidden: false,
      locked: false,
      opacity: 1,
      ...(data === undefined ? {} : { data }),
    });
    const element = (
      id: string,
      layerId: string,
      order: string,
      x: number,
      color: string,
      data?: Record<string, unknown>,
    ) => ({
      kind: 'element',
      id,
      type: 'core.rectangle',
      typeVersion: 1,
      layerId,
      order,
      x,
      y: 100,
      w: 100,
      h: 80,
      rotation: 0,
      flipX: false,
      flipY: false,
      hidden: false,
      locked: false,
      opacity: 1,
      style: { fillStyle: 'solid', fillColor: color, strokeWidth: 0 },
      props: {},
      ...(data === undefined ? {} : { data }),
    });
    hooks.editorA.document.load({
      format: 'interactive-canvas-document',
      formatVersion: 1,
      id: 'layers',
      records: [
        layer('map', 'a0', 'Map'),
        layer('gm', 'a1', 'GM', { 'example.gmOnly': true }),
        layer('tokens', 'a2', 'Tokens'),
        element('red', 'map', 'a0', 100, '#ff0000'),
        element('green', 'map', 'a1', 150, '#00ff00'),
        element('secret', 'gm', 'a0', 350, '#0000ff'),
        element('token', 'tokens', 'a0', 500, '#ff00ff', { 'example.ownerId': 'gm' }),
      ],
    });
    void hooks.editorA.viewport.set({ x: 0, y: 0, zoom: 1 });
  });
});

async function origin(page: Page) {
  const bounds = await page.locator('#canvas-a').boundingBox();

  if (bounds === null) {
    throw new Error('Canvas host has no layout box.');
  }

  return bounds;
}

async function pixel(page: Page, x: number, y: number): Promise<readonly number[]> {
  return page.evaluate(
    async ([px, py]) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const canvas = document.querySelector('#canvas-a canvas[data-testid="canvas-scene"]');

      if (!(canvas instanceof HTMLCanvasElement)) {
        return [];
      }

      const ratio = canvas.width / canvas.clientWidth;
      return [
        ...(canvas.getContext('2d')?.getImageData(px * ratio, py * ratio, 1, 1).data ?? []),
      ].slice(0, 3);
    },
    [x, y] as const,
  );
}

async function selection(page: Page) {
  return page.evaluate(() =>
    [...(window.__canvasPlayground?.editorA.selection.get() ?? [])].sort(),
  );
}

test('toggles layer visibility and locking from the panel', async ({ page }) => {
  expect(await pixel(page, 380, 140)).toEqual([0, 0, 255]);
  await page.locator('[data-testid="layer-visible-gm"]').uncheck();
  expect(await pixel(page, 380, 140)).toEqual([255, 255, 255]);
  await page.locator('[data-testid="layer-visible-gm"]').check();
  await page.locator('[data-testid="layer-locked-map"]').check();
  const base = await origin(page);
  await page.mouse.click(base.x + 120, base.y + 140);
  expect(await selection(page)).toEqual([]);
});

test('draws new elements into the active layer', async ({ page }) => {
  await page.locator('[data-testid="layer-active-tokens"]').check();
  await page.locator('[data-testid="tool-core.rectangle"]').click();
  const base = await origin(page);
  await page.mouse.move(base.x + 300, base.y + 250);
  await page.mouse.down();
  await page.mouse.move(base.x + 340, base.y + 280, { steps: 3 });
  await page.mouse.up();

  const layerId = await page.evaluate(() => {
    const editor = window.__canvasPlayground?.editorA;
    const created = editor?.elements.query().find((element) => element.x === 300);
    return created?.layerId;
  });
  expect(layerId).toBe('tokens');
});

test('selects, enters and exits groups with the mouse and keyboard', async ({ page }) => {
  await page.evaluate(() => {
    const editor = window.__canvasPlayground?.editorA;

    if (editor === undefined) {
      throw new Error('Editor unavailable.');
    }

    editor.groups.group(
      editor.elements
        .query()
        .filter((element) => element.id === 'red' || element.id === 'token')
        .map((element) => element.id),
    );
  });
  const base = await origin(page);

  await page.mouse.click(base.x + 120, base.y + 140);
  expect(await selection(page)).toEqual(['red', 'token']);
  await page.mouse.dblclick(base.x + 120, base.y + 140);
  expect(await selection(page)).toEqual(['red']);
  await page.keyboard.press('Escape');
  expect(await selection(page)).toEqual(['red', 'token']);
});

test('changes stacking order with ordering shortcuts', async ({ page }) => {
  expect(await pixel(page, 170, 140)).toEqual([0, 255, 0]);
  const base = await origin(page);
  await page.mouse.click(base.x + 110, base.y + 140);
  await page.keyboard.press('ControlOrMeta+Shift+BracketRight');
  expect(await pixel(page, 170, 140)).toEqual([255, 0, 0]);
});

test('hides GM layers and foreign tokens from the player role', async ({ page }) => {
  await page.locator('[data-testid="role-select"]').selectOption('player');
  expect(await pixel(page, 380, 140)).toEqual([255, 255, 255]);

  const base = await origin(page);
  await page.mouse.move(base.x + 550, base.y + 140);
  await page.mouse.down();
  await page.mouse.move(base.x + 650, base.y + 140, { steps: 4 });
  await page.mouse.up();
  const x = await page.evaluate(
    () => window.__canvasPlayground?.editorA.elements.get('token' as never)?.x,
  );
  expect(x).toBe(500);
  await expect(page.locator('[data-testid="explain-readout"]')).toContainText('denied-by-resolver');

  await page.locator('[data-testid="role-select"]').selectOption('gm');
  expect(await pixel(page, 380, 140)).toEqual([0, 0, 255]);
});

test('view mode hides handles and blocks deletion while external changes still apply', async ({
  page,
}) => {
  const base = await origin(page);
  await page.locator('[data-testid="mode-select"]').selectOption('view');
  await page.evaluate(() => window.__canvasPlayground?.editorA.tools.activate('core.select'));
  await page.mouse.click(base.x + 550, base.y + 140);
  expect(await selection(page)).toEqual(['token']);
  expect(
    await page.evaluate(() => window.__canvasPlayground?.editorA.selection.handles().length),
  ).toBe(0);
  await page.keyboard.press('Delete');
  expect(
    await page.evaluate(
      () => window.__canvasPlayground?.editorA.elements.get('token' as never) !== undefined,
    ),
  ).toBe(true);

  await page.evaluate(() => {
    window.__canvasPlayground?.editorA.sync.applyChanges({
      format: 'interactive-canvas-changes',
      formatVersion: 1,
      id: 'external-move',
      origin: { kind: 'remote' },
      ops: [{ op: 'patch', kind: 'element', id: 'token', set: { x: 100, y: 300 } }],
    });
  });
  expect(await pixel(page, 150, 340)).toEqual([255, 0, 255]);
});
