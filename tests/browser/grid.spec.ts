import { expect, test, type Page } from './fixtures.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-testid="canvas-root"]')).toHaveCount(2);
  await page.evaluate(() => {
    const hooks = window.__canvasPlayground;

    if (hooks === undefined) {
      throw new Error('Playground hooks are unavailable.');
    }

    hooks.editorA.document.load({
      format: 'interactive-canvas-document',
      formatVersion: 1,
      id: 'grid',
      records: [
        {
          kind: 'layer',
          id: 'layer-map',
          order: 'a0',
          name: 'Map',
          hidden: false,
          locked: false,
          opacity: 1,
        },
      ],
    });
    void hooks.editorA.viewport.set({ x: 0, y: 0, zoom: 1 });
  });
});

async function origin(page: Page): Promise<{ readonly x: number; readonly y: number }> {
  const bounds = await page.locator('#canvas-a').boundingBox();

  if (bounds === null) {
    throw new Error('Canvas host has no layout box.');
  }

  return { x: bounds.x, y: bounds.y };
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

const WHITE = [255, 255, 255];
const isWhite = (value: readonly number[]) =>
  value.every((channel, index) => channel === WHITE[index]);

test('grid panel switches grid types and the grid follows pan and zoom', async ({ page }) => {
  await page.locator('[data-testid="grid-size"]').fill('40');
  await page.locator('[data-testid="grid-type"]').selectOption('square');
  await expect
    .poll(() => page.evaluate(() => window.__canvasPlayground?.editorA.grid.get()))
    .toMatchObject({ type: 'square', size: 40 });
  expect(isWhite(await pixel(page, 80, 25))).toBe(false);
  expect(isWhite(await pixel(page, 100, 25))).toBe(true);

  await page.evaluate(() =>
    window.__canvasPlayground?.editorA.viewport.set({ x: 10, y: 0, zoom: 1 }),
  );
  expect(isWhite(await pixel(page, 70, 25))).toBe(false);
  expect(isWhite(await pixel(page, 80, 25))).toBe(true);

  await page.evaluate(() =>
    window.__canvasPlayground?.editorA.viewport.set({ x: 0, y: 0, zoom: 0.1 }),
  );
  const samples = await Promise.all([4, 8, 12, 16].map((x) => pixel(page, x, 25)));
  expect(samples.every(isWhite)).toBe(true);

  await page.evaluate(() =>
    window.__canvasPlayground?.editorA.viewport.set({ x: 0, y: 0, zoom: 1 }),
  );
  await page.locator('[data-testid="grid-type"]').selectOption('hex-flat');
  expect(await page.evaluate(() => window.__canvasPlayground?.editorA.grid.get().type)).toBe(
    'hex-flat',
  );
  await page.locator('[data-testid="grid-type"]').selectOption('none');
  expect(await page.evaluate(() => window.__canvasPlayground?.editorA.grid.get().type)).toBe(
    'none',
  );
});

test('dragging snaps to the grid with a guide and Mod-drag disables snapping', async ({ page }) => {
  const id = await page.evaluate(() => {
    const editor = window.__canvasPlayground?.editorA;
    editor?.grid.set({ type: 'square', size: 20 });
    return editor?.elements.create({
      type: 'core.rectangle',
      x: 100,
      y: 100,
      w: 40,
      h: 40,
      style: { fillStyle: 'solid', fillColor: '#a5d8ff' },
    });
  });
  const base = await origin(page);
  await page.mouse.move(base.x + 120, base.y + 120);
  await page.mouse.down();
  await page.mouse.move(base.x + 128, base.y + 124, { steps: 3 });
  await page.mouse.move(base.x + 133, base.y + 127, { steps: 3 });
  expect(
    await page.evaluate(
      () => window.__canvasPlayground?.editorA.overlays.get('core.snap-guide') !== undefined,
    ),
  ).toBe(true);
  await page.mouse.up();
  expect(
    await page.evaluate(
      (elementId) => window.__canvasPlayground?.editorA.elements.get(elementId as never),
      id,
    ),
  ).toMatchObject({ x: 120, y: 100 });
  expect(
    await page.evaluate(() => window.__canvasPlayground?.editorA.overlays.get('core.snap-guide')),
  ).toBeUndefined();

  await page.keyboard.down('ControlOrMeta');
  await page.mouse.move(base.x + 140, base.y + 120);
  await page.mouse.down();
  await page.mouse.move(base.x + 145, base.y + 124, { steps: 3 });
  await page.mouse.move(base.x + 147, base.y + 125, { steps: 3 });
  await page.mouse.up();
  await page.keyboard.up('ControlOrMeta');
  expect(
    await page.evaluate(
      (elementId) => window.__canvasPlayground?.editorA.elements.get(elementId as never),
      id,
    ),
  ).toMatchObject({ x: 127, y: 105 });
});

test('hex tokens land on cell centers', async ({ page }) => {
  await page.evaluate(() => {
    const hooks = window.__canvasPlayground;
    hooks?.loadScene('grid');
    void hooks?.editorA.viewport.set({ x: 0, y: 0, zoom: 1 });
  });
  const start = await page.evaluate(() =>
    window.__canvasPlayground?.editorA.elements.get('token-0' as never),
  );
  const base = await origin(page);
  const cx = (start?.x ?? 0) + 20;
  const cy = (start?.y ?? 0) + 20;
  await page.mouse.move(base.x + cx, base.y + cy);
  await page.mouse.down();
  await page.mouse.move(base.x + cx + 30, base.y + cy + 10, { steps: 4 });
  await page.mouse.move(base.x + cx + 57, base.y + cy + 8, { steps: 4 });
  await page.mouse.up();
  const result = await page.evaluate(() => {
    const editor = window.__canvasPlayground?.editorA;
    const token = editor?.elements.get('token-0' as never);
    const center = { x: (token?.x ?? 0) + 20, y: (token?.y ?? 0) + 20 };
    return { center, snapped: editor?.grid.snapPoint(center, 'center') };
  });
  expect(result.center.x).toBeCloseTo(result.snapped?.x ?? 0, 3);
  expect(result.center.y).toBeCloseTo(result.snapped?.y ?? 0, 3);
  expect(Math.round(result.center.x)).not.toBe(Math.round(cx));
});

test('matches the grid visual baselines', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Visual baselines use Chromium at DPR 1.');
  const root = page.locator('#canvas-a [data-testid="canvas-root"]');
  const configs = [
    ['square', { type: 'square', size: 20, majorEvery: 5, majorColor: '#495057' }],
    ['dot', { type: 'dot', size: 20, majorEvery: 4 }],
    ['hex-pointy', { type: 'hex-pointy', size: 24, majorEvery: 2 }],
    [
      'hex-flat-rotated',
      { type: 'hex-flat', size: 30, rotation: 0.3, color: '#1971c2', majorEvery: 1 },
    ],
  ] as const;

  for (const [name, config] of configs) {
    await page.evaluate(
      (grid) => window.__canvasPlayground?.editorA.grid.set(grid as never),
      config,
    );
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await expect(root).toHaveScreenshot(`m9-grid-${name}.png`, { animations: 'disabled' });
  }

  await page.evaluate(() => {
    const editor = window.__canvasPlayground?.editorA;
    editor?.grid.clear();
    editor?.snapping.configure({ objects: true });
    editor?.elements.create({ type: 'core.rectangle', x: 60, y: 60, w: 100, h: 80 });
    editor?.elements.create({
      type: 'core.rectangle',
      x: 300,
      y: 200,
      w: 80,
      h: 80,
      style: { fillStyle: 'solid', fillColor: '#ffc9c9' },
    });
  });
  const base = await origin(page);
  await page.mouse.move(base.x + 340, base.y + 240);
  await page.mouse.down();
  await page.mouse.move(base.x + 250, base.y + 150, { steps: 4 });
  await page.mouse.move(base.x + 203, base.y + 142, { steps: 4 });
  await expect(root).toHaveScreenshot('m9-snap-guides.png', { animations: 'disabled' });
  await page.mouse.up();
});
