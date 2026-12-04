import { expect, test } from './fixtures.js';
import { canvasOrigin, createElement, editorA, openEditor } from './ui-helpers.js';

test.beforeEach(async ({ page }) => {
  await openEditor(page);
});

test('minimap toggles from the zoom controls', async ({ page }) => {
  await expect(editorA(page).getByTestId('minimap')).toHaveCount(0);
  await editorA(page).getByTestId('minimap-toggle').click();
  await expect(editorA(page).getByTestId('minimap')).toBeVisible();
  await expect(editorA(page).getByTestId('minimap-toggle')).toHaveAttribute('aria-pressed', 'true');
  await editorA(page).getByTestId('minimap-toggle').click();
  await expect(editorA(page).getByTestId('minimap')).toHaveCount(0);
});

test('no gap shows between the active minimap toggle and its hovered neighbor', async ({
  page,
}) => {
  await editorA(page).getByTestId('minimap-toggle').click();
  await editorA(page).getByTestId('zoom-menu').hover();
  await expect(editorA(page).getByTestId('zoom-menu')).toHaveCSS(
    'border-radius',
    '7px 0px 0px 7px',
  );
  await expect(editorA(page).getByTestId('minimap-toggle')).toHaveCSS(
    'border-radius',
    '0px 7px 7px 0px',
  );
});

test('minimap keeps its scale and shows the preview while an element is dragged', async ({
  page,
}) => {
  await createElement(page, {
    type: 'core.rectangle',
    x: 200,
    y: 150,
    w: 120,
    h: 90,
    style: { fillStyle: 'solid', fillColor: '#1971c2' },
  });
  await createElement(page, {
    type: 'core.rectangle',
    x: 900,
    y: 500,
    w: 120,
    h: 90,
    style: { fillStyle: 'solid', fillColor: '#1971c2' },
  });
  await editorA(page).getByTestId('minimap-toggle').click();
  await expect(editorA(page).getByTestId('minimap')).toBeVisible();

  await page.evaluate(() => {
    const canvas = document.querySelector(
      '[data-testid="editor-a"] canvas[data-testid="minimap"]',
    ) as HTMLCanvasElement;
    const context = canvas.getContext('2d')!;
    const frames: { viewWidth: number; checksum: number }[] = [];
    const sample = (): void => {
      const { data, width } = context.getImageData(0, 0, canvas.width, canvas.height);
      let minX = Infinity;
      let maxX = -Infinity;
      let checksum = 0;

      for (let index = 0; index < data.length; index += 4) {
        const r = data[index] ?? 0;
        const g = data[index + 1] ?? 0;
        const b = data[index + 2] ?? 0;
        checksum = (checksum * 31 + r + g * 7 + b * 13) % 1_000_000_007;

        // The tint of the visible area.
        if (b - r > 25) {
          const x = (index / 4) % width;
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
        }
      }

      frames.push({ viewWidth: maxX - minX, checksum });

      if (frames.length < 600) {
        requestAnimationFrame(sample);
      }
    };
    (window as unknown as { __minimapFrames: typeof frames }).__minimapFrames = frames;
    requestAnimationFrame(sample);
  });

  const origin = await canvasOrigin(page);
  await page.mouse.move(origin.x + 960, origin.y + 545);
  await page.mouse.down();

  for (let step = 1; step <= 30; step += 1) {
    await page.mouse.move(origin.x + 960 + step * 3, origin.y + 545 + step * 2);
  }

  const sampled = () =>
    page.evaluate(() =>
      (
        window as unknown as { __minimapFrames: { viewWidth: number; checksum: number }[] }
      ).__minimapFrames.slice(),
    );
  // Slow browsers may not have drawn the preview yet.
  await expect
    .poll(async () => new Set((await sampled()).map((frame) => frame.checksum)).size)
    .toBeGreaterThan(1);
  const midDrag = await sampled();
  await page.mouse.up();
  const widths = new Set(midDrag.map((frame) => frame.viewWidth));
  expect(widths.size).toBe(1);
});

test('minimap fits the content and the visible area tightly', async ({ page }) => {
  await createElement(page, { type: 'core.rectangle', x: 200, y: 150, w: 120, h: 90 });
  await editorA(page).getByTestId('minimap-toggle').click();
  await expect(editorA(page).getByTestId('minimap')).toBeVisible();
  const origin = await canvasOrigin(page);
  await page.mouse.move(origin.x + 400, origin.y + 300);
  await page.mouse.wheel(1500, 900);

  // Margins between the map's edges and everything drawn on it, in CSS pixels.
  const margins = () =>
    page.evaluate(() => {
      const canvas = document.querySelector(
        '[data-testid="editor-a"] canvas[data-testid="minimap"]',
      ) as HTMLCanvasElement;
      const { data, width, height } = canvas
        .getContext('2d')!
        .getImageData(0, 0, canvas.width, canvas.height);
      const ratio = width / canvas.clientWidth;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;

      for (let index = 0; index < data.length; index += 4) {
        if ((data[index] ?? 0) < 0xf0) {
          const x = (index / 4) % width;
          const y = Math.floor(index / 4 / width);
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
      }

      return {
        tightest: Math.min(minX, minY) / ratio,
        uneven: Math.max(Math.abs(minX - (width - 1 - maxX)), Math.abs(minY - (height - 1 - maxY))),
      };
    });
  await expect.poll(async () => (await margins()).tightest).toBeLessThan(12);
  expect((await margins()).tightest).toBeGreaterThan(4);
  expect((await margins()).uneven).toBeLessThan(5);
});
