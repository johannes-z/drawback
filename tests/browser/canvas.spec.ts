import { expect, test, type Page } from './fixtures.js';
import { boxOf } from './ui-helpers.js';

function parseWorldCoordinates(text: string | null): readonly [number, number] {
  const match = text?.match(/World (-?\d+\.\d+), (-?\d+\.\d+)/);

  if (match?.[1] === undefined || match[2] === undefined) {
    throw new Error(`Unable to parse world coordinates from "${String(text)}".`);
  }

  return [Number(match[1]), Number(match[2])];
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-testid="canvas-root"]')).toHaveCount(2);
});

test('renders the scene and sizes backing stores for device pixel ratio', async ({
  page,
}, testInfo) => {
  const scene = page.locator('#canvas-a canvas[data-testid="canvas-scene"]');
  await expect(scene).toBeVisible();
  const backingRatio = await scene.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) {
      throw new Error('Scene element is not a canvas.');
    }

    return element.width / Math.max(1, element.clientWidth);
  });
  expect(backingRatio).toBeGreaterThanOrEqual(testInfo.project.name === 'chromium-dpr2' ? 1.8 : 1);

  const nonBackgroundPixels = await scene.evaluate((canvas) => {
    if (!(canvas instanceof HTMLCanvasElement)) {
      throw new Error('Scene element is not a canvas.');
    }

    const context = canvas.getContext('2d');

    if (context === null) {
      throw new Error('2D context unavailable.');
    }

    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;

    for (let offset = 0; offset < image.data.length; offset += 4 * 19) {
      const red = image.data[offset] ?? 255;
      const green = image.data[offset + 1] ?? 255;
      const blue = image.data[offset + 2] ?? 255;

      if (red < 235 || green < 235 || blue < 235) {
        count += 1;
      }
    }

    return count;
  });

  expect(nonBackgroundPixels).toBeGreaterThan(5);
});

test('makes HTML element views interactive when selected and repaints on runtime changes', async ({
  page,
}) => {
  const card = await page.evaluate(() => {
    const hooks = window.__canvasPlayground;
    const element = hooks?.editorA.elements.query({ type: 'example.counter-card' })[0];

    if (hooks === undefined || element === undefined) {
      throw new Error('Counter card is unavailable.');
    }

    return {
      id: element.id,
      center: hooks.editorA.viewport.worldToScreen({
        x: element.x + element.w / 2,
        y: element.y + element.h / 2,
      }),
    };
  });
  const view = page.locator(`#canvas-a [data-canvas-element-id="${card.id}"]`);
  await expect(view).toHaveAttribute('data-canvas-interactive', 'false');
  const host = await boxOf(page.locator('#canvas-a'));
  await page.mouse.click(host.x + card.center.x, host.y + card.center.y);
  await expect(view).toHaveAttribute('data-canvas-interactive', 'true');
  const button = view.locator('button');
  const before = await button.textContent();

  await button.click();

  await expect(button).not.toHaveText(before ?? '');
});

test('supports wheel pan and cursor-centered modifier zoom', async ({ page }) => {
  const bounds = await boxOf(page.locator('#canvas-a'));
  const cursorX = bounds.x + bounds.width * 0.6;
  const cursorY = bounds.y + bounds.height * 0.55;
  await page.mouse.move(cursorX, cursorY);
  const pointer = page.locator('[data-testid="pointer-readout"]');
  const beforePan = await pointer.textContent();
  await page.mouse.wheel(0, 120);
  await expect.poll(() => pointer.textContent()).not.toBe(beforePan);

  const beforeZoom = parseWorldCoordinates(await pointer.textContent());
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Control');
  const afterZoom = parseWorldCoordinates(await pointer.textContent());
  expect(Math.abs(afterZoom[0] - beforeZoom[0])).toBeLessThanOrEqual(0.5);
  expect(Math.abs(afterZoom[1] - beforeZoom[1])).toBeLessThanOrEqual(0.5);
});

test('disposes and remounts one view without removing its editor state', async ({ page }) => {
  const secondRoot = page.locator('#canvas-b [data-testid="canvas-root"]');
  const zoomB = page.locator('[data-testid="stats-b"]');
  await expect(secondRoot).toHaveCount(1);
  const before = await zoomB.textContent();

  await page.locator('[data-testid="toggle-second"]').click();
  await expect(secondRoot).toHaveCount(0);
  await page.locator('[data-testid="zoom-in-b"]').click();
  await page.locator('[data-testid="toggle-second"]').click();

  await expect(secondRoot).toHaveCount(1);
  await expect(zoomB).not.toHaveText(before ?? '');
});

test('loads unknown elements and layer scenarios without losing the canvas view', async ({
  page,
}) => {
  await page.locator('[data-testid="scene-select"]').selectOption('unknown');
  await page.locator('[data-testid="load-scene"]').click();
  await expect(page.locator('#canvas-a canvas[data-testid="canvas-scene"]')).toBeVisible();
  await page.locator('[data-testid="scene-select"]').selectOption('layers');
  await page.locator('[data-testid="load-scene"]').click();
  await expect(page.locator('[data-testid="stats"]')).toContainText('drawn');
});

test('matches the mixed-shape visual baseline', { tag: '@visual' }, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Visual baselines use Chromium at DPR 1.');
  const scene = page.locator('#canvas-a canvas[data-testid="canvas-scene"]');

  await expect(scene).toHaveScreenshot('shapes.png', { animations: 'disabled' });
});

test('matches the layer visual baseline', { tag: '@visual' }, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Visual baselines use Chromium at DPR 1.');
  const scene = page.locator('#canvas-a canvas[data-testid="canvas-scene"]');
  await page.locator('[data-testid="scene-select"]').selectOption('layers');
  await page.locator('[data-testid="load-scene"]').click();

  await expect(scene).toHaveScreenshot('layers.png', { animations: 'disabled' });
});

test(
  'matches the custom-element visual baseline',
  { tag: '@visual' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'Visual baselines use Chromium at DPR 1.');
    const canvasRoot = page.locator('#canvas-a [data-testid="canvas-root"]');

    await expect(canvasRoot).toHaveScreenshot('custom-element.png', {
      animations: 'disabled',
    });
  },
);

interface ProbeScene {
  readonly layerHidden?: boolean;
  readonly layerOpacity?: number;
  readonly rotation?: number;
  readonly type?: string;
}

async function loadProbeScene(page: Page, scene: ProbeScene): Promise<void> {
  await page.evaluate((options) => {
    const hooks = window.__canvasPlayground;

    if (hooks === undefined) {
      throw new Error('Playground hooks are unavailable.');
    }

    hooks.editorA.document.load({
      format: 'drawback/document',
      formatVersion: 1,
      id: 'probe',
      records: [
        {
          kind: 'layer',
          id: 'probe-layer',
          order: 'a0',
          name: 'Probe',
          hidden: options.layerHidden ?? false,
          locked: false,
          opacity: options.layerOpacity ?? 1,
        },
        {
          kind: 'element',
          id: 'probe-element',
          type: options.type ?? 'core.rectangle',
          typeVersion: 1,
          layerId: 'probe-layer',
          order: 'a0',
          x: -150,
          y: -50,
          w: 100,
          h: 100,
          rotation: options.rotation ?? 0,
          flipX: false,
          flipY: false,
          hidden: false,
          locked: false,
          opacity: 1,
          style: { fillColor: '#ff0000', fillStyle: 'solid', strokeWidth: 0 },
          props: {},
        },
      ],
    });
    void hooks.editorA.viewport.set({ x: -300, y: -150, zoom: 1.5 });
  }, scene);
}

async function probeWorld(
  page: Page,
  worldX: number,
  worldY: number,
): Promise<readonly [number, number, number]> {
  return page.evaluate(
    async ([x, y]) => {
      const hooks = window.__canvasPlayground;
      const canvas = document.querySelector('#canvas-a canvas[data-testid="canvas-scene"]');

      if (hooks === undefined || !(canvas instanceof HTMLCanvasElement)) {
        throw new Error('Probe prerequisites are unavailable.');
      }

      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const screen = hooks.editorA.viewport.worldToScreen({ x, y });
      const ratio = canvas.width / canvas.clientWidth;
      const context = canvas.getContext('2d');
      const data = context?.getImageData(
        Math.round(screen.x * ratio),
        Math.round(screen.y * ratio),
        1,
        1,
      ).data;
      return [data?.[0] ?? -1, data?.[1] ?? -1, data?.[2] ?? -1] as const;
    },
    [worldX, worldY] as const,
  );
}

test('draws filled shapes at their world position after pan and zoom', async ({ page }) => {
  await loadProbeScene(page, {});
  expect(await probeWorld(page, -100, 0)).toEqual([255, 0, 0]);
  expect(await probeWorld(page, -20, 0)).toEqual([255, 255, 255]);
});

test('draws an overlay grid over the elements and a background grid under them', async ({
  page,
}) => {
  await loadProbeScene(page, {});

  for (const placement of ['background', 'overlay'] as const) {
    await page.evaluate(
      (value) =>
        window.__canvasPlayground?.editorA.grid.set({
          type: 'square',
          size: 20,
          majorEvery: 2,
          color: '#00ff00',
          lineWidth: 3,
          placement: value,
        }),
      placement,
    );
    // A solid major line through the red square, away from the horizontal one at y = 0.
    const [red, green] = await probeWorld(page, -80, 10);
    expect(placement === 'overlay' ? green : red).toBeGreaterThan(150);
    expect(placement === 'overlay' ? red : green).toBeLessThan(100);
    expect(await probeWorld(page, -70, 10)).toEqual([255, 0, 0]);
  }
});

test('draws a grid placed above a layer over it and under the layers above', async ({ page }) => {
  await loadProbeScene(page, {});
  await page.evaluate(() => {
    const editor = window.__canvasPlayground?.editorA;
    const probe = editor?.layers.list().find((layer) => layer.name === 'Probe');

    if (editor === undefined || probe === undefined) {
      throw new Error('Playground hooks are unavailable.');
    }

    const top = editor.layers.create({ name: 'Top' });
    editor.elements.create({
      type: 'core.rectangle',
      layerId: top,
      x: -100,
      y: 0,
      w: 40,
      h: 20,
      style: { fillColor: '#0000ff', fillStyle: 'solid', strokeWidth: 0 },
    });
    editor.grid.set({
      type: 'square',
      size: 20,
      majorEvery: 2,
      color: '#00ff00',
      lineWidth: 3,
      placement: { aboveLayer: probe.id },
    });
  });
  // The major line at x = -80 crosses the red square (below the grid) and the blue one (above).
  const [red = 0, green = 0] = await probeWorld(page, -80, 30);
  expect(green).toBeGreaterThan(150);
  expect(red).toBeLessThan(100);
  expect(await probeWorld(page, -80, 10)).toEqual([0, 0, 255]);
});

test('applies element rotation and non-rectangular geometry when drawing', async ({ page }) => {
  await loadProbeScene(page, { type: 'core.diamond' });
  expect(await probeWorld(page, -100, 0)).toEqual([255, 0, 0]);
  expect(await probeWorld(page, -145, -45)).toEqual([255, 255, 255]);

  await loadProbeScene(page, { rotation: Math.PI / 4 });
  expect(await probeWorld(page, -100, -65)).toEqual([255, 0, 0]);
  expect(await probeWorld(page, -145, -45)).toEqual([255, 255, 255]);
});

test('skips hidden layers and applies layer opacity', async ({ page }) => {
  await loadProbeScene(page, { layerHidden: true });
  expect(await probeWorld(page, -100, 0)).toEqual([255, 255, 255]);

  await loadProbeScene(page, { layerOpacity: 0.5 });
  const [red, green, blue] = await probeWorld(page, -100, 0);
  expect(red).toBeGreaterThan(245);
  expect(green).toBeGreaterThan(115);
  expect(green).toBeLessThan(140);
  expect(blue).toBe(green);
});

test('repaints runtime state without changing the document revision', async ({ page }) => {
  const result = await page.evaluate(() => {
    const hooks = window.__canvasPlayground;
    const card = hooks?.editorA.elements.query({ type: 'example.counter-card' })[0];

    if (hooks === undefined || card === undefined) {
      throw new Error('Counter card is unavailable.');
    }

    const revision = hooks.editorA.document.revision;
    hooks.editorA.elements.runtime.set(card.id, { count: 42 });
    return { before: revision, after: hooks.editorA.document.revision, id: card.id };
  });

  expect(result.after).toBe(result.before);
  await expect(
    page.locator(`#canvas-a [data-canvas-element-id="${result.id}"] button`),
  ).toContainText('42');
});

test('positions, culls and unmounts HTML element views', async ({ page }) => {
  const card = await page.evaluate(() => {
    const hooks = window.__canvasPlayground;
    const element = hooks?.editorA.elements.query({ type: 'example.counter-card' })[0];

    if (hooks === undefined || element === undefined) {
      throw new Error('Counter card is unavailable.');
    }

    const center = hooks.editorA.viewport.worldToScreen({
      x: element.x + element.w / 2,
      y: element.y + element.h / 2,
    });
    return { id: element.id, center };
  });
  const view = page.locator(`#canvas-a [data-canvas-element-id="${card.id}"]`);
  await expect(view).toHaveCount(1);
  const hostBox = await boxOf(page.locator('#canvas-a'));
  const viewBox = await boxOf(view);
  expect(Math.abs(viewBox.x + viewBox.width / 2 - hostBox.x - card.center.x)).toBeLessThan(1);
  expect(Math.abs(viewBox.y + viewBox.height / 2 - hostBox.y - card.center.y)).toBeLessThan(1);

  await page.evaluate(() => window.__canvasPlayground?.editorA.viewport.set({ x: 100_000 }));
  await expect(view).toHaveCount(0);

  await page.evaluate(() => window.__canvasPlayground?.editorA.viewport.zoomToFit());
  await expect(view).toHaveCount(1);
  await page.evaluate((id) => {
    window.__canvasPlayground?.editorA.elements.delete(id);
  }, card.id);
  await expect(view).toHaveCount(0);
});

async function viewportOf(page: Page, editor: 'editorA' | 'editorB') {
  return page.evaluate((name) => {
    const state = window.__canvasPlayground?.[name].viewport.get();

    if (state === undefined) {
      throw new Error('Viewport is unavailable.');
    }

    return { x: state.x, y: state.y, zoom: state.zoom };
  }, editor);
}

async function canvasPoint(page: Page): Promise<{ readonly x: number; readonly y: number }> {
  const bounds = await boxOf(page.locator('#canvas-a'));
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

test('pans with middle-button drag and space drag without touching the other editor', async ({
  page,
}) => {
  const point = await canvasPoint(page);
  const otherBefore = await viewportOf(page, 'editorB');
  const before = await viewportOf(page, 'editorA');

  await page.mouse.move(point.x, point.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(point.x + 60, point.y + 30, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  const afterMiddle = await viewportOf(page, 'editorA');
  expect(afterMiddle.x).toBeCloseTo(before.x - 60 / before.zoom, 3);
  expect(afterMiddle.y).toBeCloseTo(before.y - 30 / before.zoom, 3);

  await page.locator('#canvas-a [data-testid="canvas-root"]').focus();
  await page.keyboard.down('Space');
  await page.mouse.down();
  await page.mouse.move(point.x + 20, point.y + 30, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  const afterSpace = await viewportOf(page, 'editorA');
  expect(afterSpace.x).toBeCloseTo(afterMiddle.x + 40 / before.zoom, 3);

  expect(await viewportOf(page, 'editorB')).toEqual(otherBefore);
});

test('pans horizontally with shift and wheel', async ({ page }) => {
  const point = await canvasPoint(page);
  await page.mouse.move(point.x, point.y);
  const before = await viewportOf(page, 'editorA');

  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 100);
  await page.keyboard.up('Shift');

  await expect.poll(async () => (await viewportOf(page, 'editorA')).x).toBeGreaterThan(before.x);
  expect((await viewportOf(page, 'editorA')).y).toBeCloseTo(before.y, 6);
});
