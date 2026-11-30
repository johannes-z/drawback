import { expect, test, type Page } from './fixtures.js';

interface Box {
  readonly x: number;
  readonly y: number;
}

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
      id: 'editing',
      records: [
        {
          kind: 'layer',
          id: 'editing-layer',
          order: 'a0',
          name: 'Layer 1',
          hidden: false,
          locked: false,
          opacity: 1,
        },
      ],
    });
    void hooks.editorA.viewport.set({ x: 0, y: 0, zoom: 1 });
  });
});

async function origin(page: Page): Promise<Box> {
  const bounds = await page.locator('#canvas-a').boundingBox();

  if (bounds === null) {
    throw new Error('Canvas host has no layout box.');
  }

  return { x: bounds.x, y: bounds.y };
}

async function drag(
  page: Page,
  from: readonly [number, number],
  to: readonly [number, number],
  modifier?: 'Shift' | 'Alt',
): Promise<void> {
  const base = await origin(page);

  if (modifier !== undefined) {
    await page.keyboard.down(modifier);
  }

  await page.mouse.move(base.x + from[0], base.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(base.x + (from[0] + to[0]) / 2, base.y + (from[1] + to[1]) / 2, {
    steps: 3,
  });
  await page.mouse.move(base.x + to[0], base.y + to[1], { steps: 3 });
  await page.mouse.up();

  if (modifier !== undefined) {
    await page.keyboard.up(modifier);
  }
}

async function click(page: Page, x: number, y: number, modifier?: 'Shift'): Promise<void> {
  const base = await origin(page);

  if (modifier !== undefined) {
    await page.keyboard.down(modifier);
  }

  await page.mouse.click(base.x + x, base.y + y);

  if (modifier !== undefined) {
    await page.keyboard.up(modifier);
  }
}

async function elements(page: Page) {
  return page.evaluate(() =>
    (window.__canvasPlayground?.editorA.elements.query() ?? []).map((element) => ({
      id: element.id,
      type: element.type,
      x: element.x,
      y: element.y,
      w: element.w,
      h: element.h,
      rotation: element.rotation,
      flipX: element.flipX,
    })),
  );
}

async function selection(page: Page) {
  return page.evaluate(() => [...(window.__canvasPlayground?.editorA.selection.get() ?? [])]);
}

async function historySize(page: Page) {
  return page.evaluate(() => window.__canvasPlayground?.editorA.history.entries().length ?? -1);
}

async function createFilled(page: Page, x: number, y: number, w = 100, h = 80) {
  return page.evaluate(
    ([left, top, width, height]) =>
      window.__canvasPlayground?.editorA.elements.create({
        type: 'core.rectangle',
        x: left,
        y: top,
        w: width,
        h: height,
        style: { fillStyle: 'solid', fillColor: '#ff0000', strokeWidth: 0 },
      }),
    [x, y, w, h] as const,
  );
}

test('draws shapes with the toolbar and keyboard, honouring Shift and tool lock', async ({
  page,
}) => {
  await page.locator('[data-testid="tool-core.rectangle"]').click();
  await drag(page, [100, 100], [220, 160]);
  await expect.poll(async () => (await elements(page)).length).toBe(1);
  expect((await elements(page))[0]).toMatchObject({
    type: 'core.rectangle',
    x: 100,
    y: 100,
    w: 120,
    h: 60,
  });
  await expect(page.locator('[data-testid="tool-core.select"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.locator('#canvas-a [data-testid="canvas-root"]').focus();
  await page.keyboard.press('q');
  await page.keyboard.press('o');
  await drag(page, [300, 100], [360, 130], 'Shift');
  await drag(page, [300, 250], [340, 290]);
  const ellipses = (await elements(page)).filter((element) => element.type === 'core.ellipse');
  expect(ellipses).toHaveLength(2);
  expect(ellipses[0]).toMatchObject({ w: 60, h: 60 });
  await expect(page.locator('[data-testid="tool-core.ellipse"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('selects by click, shift-click and marquee', async ({ page }) => {
  const a = await createFilled(page, 100, 100);
  const b = await createFilled(page, 300, 100);

  await click(page, 150, 140);
  expect(await selection(page)).toEqual([a]);
  await click(page, 350, 140, 'Shift');
  expect(await selection(page)).toEqual([a, b]);
  await click(page, 600, 260);
  expect(await selection(page)).toEqual([]);
  await drag(page, [50, 50], [450, 250]);
  expect(await selection(page)).toEqual([a, b]);
});

test('moves with one undo entry, resizes with Shift and rotates with snapping', async ({
  page,
}) => {
  const id = await createFilled(page, 100, 100, 100, 50);
  const before = await historySize(page);

  await drag(page, [150, 125], [250, 225]);
  expect((await elements(page))[0]).toMatchObject({ x: 200, y: 200 });
  expect(await historySize(page)).toBe(before + 1);

  await drag(page, [300, 250], [400, 275], 'Shift');
  expect((await elements(page))[0]).toMatchObject({ x: 200, y: 200, w: 200, h: 100 });

  const rotate = await page.evaluate(() => {
    const handle = window.__canvasPlayground?.editorA.selection
      .handles()
      .find((entry) => entry.id === 'rotate');
    return handle?.position;
  });
  await drag(page, [rotate?.x ?? 0, rotate?.y ?? 0], [403, 250], 'Shift');
  expect((await elements(page))[0]?.rotation).toBeCloseTo(Math.PI / 2, 6);
  expect(await selection(page)).toEqual([id]);
});

test('duplicates with Alt-drag and restores pixels when Escape cancels a drag', async ({
  page,
}) => {
  await createFilled(page, 100, 100);
  await drag(page, [150, 140], [350, 140], 'Alt');
  expect(await elements(page)).toHaveLength(2);

  const base = await origin(page);
  await page.mouse.move(base.x + 150, base.y + 140);
  await page.mouse.down();
  await page.mouse.move(base.x + 250, base.y + 300, { steps: 4 });
  await page.keyboard.press('Escape');
  await page.mouse.move(base.x + 260, base.y + 310);
  await page.mouse.up();

  expect((await elements(page))[0]).toMatchObject({ x: 100, y: 100 });
  const pixel = await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const canvas = document.querySelector('#canvas-a canvas[data-testid="canvas-scene"]');

    if (!(canvas instanceof HTMLCanvasElement)) {
      return [];
    }

    const ratio = canvas.width / canvas.clientWidth;
    return [...(canvas.getContext('2d')?.getImageData(150 * ratio, 140 * ratio, 1, 1).data ?? [])];
  });
  expect(pixel.slice(0, 3)).toEqual([255, 0, 0]);
});

test('runs keyboard shortcuts only for the focused editor and never from text inputs', async ({
  page,
}) => {
  const id = await createFilled(page, 100, 100);
  await click(page, 150, 140);

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  expect((await elements(page))[0]).toMatchObject({ x: 101, y: 105 });
  await page.keyboard.press('Shift+H');
  expect((await elements(page))[0]?.flipX).toBe(true);
  await page.keyboard.press('ControlOrMeta+d');
  expect(await elements(page)).toHaveLength(2);
  await page.keyboard.press('Delete');
  expect(await elements(page)).toHaveLength(1);
  await page.keyboard.press('ControlOrMeta+z');
  expect(await elements(page)).toHaveLength(2);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  expect(await elements(page)).toHaveLength(1);
  await page.keyboard.press('ControlOrMeta+a');
  expect(await selection(page)).toEqual([id]);

  await page.locator('[data-testid="outside-input"]').fill('rd');
  await page.locator('[data-testid="outside-input"]').press('Delete');
  expect(await elements(page)).toHaveLength(1);
  expect(await page.evaluate(() => window.__canvasPlayground?.editorA.tools.active())).toBe(
    'core.select',
  );

  const otherTool = await page.evaluate(() => window.__canvasPlayground?.editorB.tools.active());
  await page.locator('#canvas-b [data-testid="canvas-root"]').focus();
  await page.keyboard.press('r');
  expect(await page.evaluate(() => window.__canvasPlayground?.editorA.tools.active())).toBe(
    'core.select',
  );
  expect(await page.evaluate(() => window.__canvasPlayground?.editorB.tools.active())).not.toBe(
    otherTool,
  );
});

test('shows capability-aware handles and drags custom element handles', async ({ page }) => {
  const ids = await page.evaluate(() => {
    const editor = window.__canvasPlayground?.editorA;

    if (editor === undefined) {
      throw new Error('Editor unavailable.');
    }

    return {
      card: editor.elements.create({
        type: 'example.counter-card',
        x: 100,
        y: 100,
        w: 100,
        h: 60,
        props: { label: 'Card' },
      }),
      pin: editor.elements.create({
        type: 'example.pin',
        x: 400,
        y: 100,
        w: 30,
        h: 30,
        props: { label: 'Pin' },
      }),
    };
  });

  await click(page, 415, 115);
  expect(
    await page.evaluate(() => window.__canvasPlayground?.editorA.selection.handles().length),
  ).toBe(0);

  await click(page, 130, 105);
  expect(
    await page.evaluate(() =>
      window.__canvasPlayground?.editorA.selection.handles().map((handle) => handle.id),
    ),
  ).toEqual(['nw', 'ne', 'se', 'sw', 'rotate', 'stretch']);
  await drag(page, [212, 130], [262, 130]);
  expect((await elements(page)).find((element) => element.id === ids.card)?.w).toBe(150);
});

test('selects and moves with touch while two-finger pinch still zooms', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Touch emulation uses the Chromium DevTools protocol.');
  const id = await createFilled(page, 100, 100);
  const base = await origin(page);
  const session = await page.context().newCDPSession(page);
  const touch = async (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    points: readonly (readonly [number, number])[],
  ) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y], index) => ({ x: base.x + x, y: base.y + y, id: index })),
    });

  await touch('touchStart', [[150, 140]]);
  await touch('touchEnd', []);
  expect(await selection(page)).toEqual([id]);

  await touch('touchStart', [[150, 140]]);
  await touch('touchMove', [[200, 140]]);
  await touch('touchMove', [[250, 140]]);
  await touch('touchEnd', []);
  expect((await elements(page))[0]?.x).toBe(200);

  const zoom = await page.evaluate(
    () => window.__canvasPlayground?.editorA.viewport.get().zoom ?? 0,
  );
  await touch('touchStart', [
    [300, 300],
    [400, 300],
  ]);
  await touch('touchMove', [
    [250, 300],
    [450, 300],
  ]);
  await touch('touchEnd', []);
  expect(
    await page.evaluate(() => window.__canvasPlayground?.editorA.viewport.get().zoom ?? 0),
  ).toBeGreaterThan(zoom * 1.5);
});

test('matches selection chrome visual baselines', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Visual baselines use Chromium at DPR 1.');
  await createFilled(page, 100, 100);
  await createFilled(page, 300, 180, 80, 80);
  const root = page.locator('#canvas-a [data-testid="canvas-root"]');

  await click(page, 150, 140);
  await expect(root).toHaveScreenshot('m3-selection-single.png');
  await page.keyboard.press('ControlOrMeta+a');
  await expect(root).toHaveScreenshot('m3-selection-multi.png');

  const base = await origin(page);
  await page.mouse.move(base.x + 500, base.y + 400);
  await page.mouse.down();
  await page.mouse.move(base.x + 50, base.y + 60, { steps: 4 });
  await expect(root).toHaveScreenshot('m3-marquee.png');
  await page.mouse.up();
});
