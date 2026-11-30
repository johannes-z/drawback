import { expect, test, type Page } from './fixtures.js';
import {
  canvasOrigin,
  createElement,
  editorA,
  elementOf,
  openEditor,
  scenePixel,
} from './ui-helpers.js';

test.beforeEach(async ({ page }) => {
  await openEditor(page);
});

async function drag(
  page: Page,
  from: readonly [number, number],
  to: readonly [number, number],
): Promise<void> {
  const origin = await canvasOrigin(page);
  await page.mouse.move(origin.x + from[0], origin.y + from[1]);
  await page.mouse.down();

  for (let step = 1; step <= 10; step += 1) {
    await page.mouse.move(
      origin.x + from[0] + ((to[0] - from[0]) * step) / 10,
      origin.y + from[1] + ((to[1] - from[1]) * step) / 10,
    );
  }

  await page.mouse.up();
}

async function frameId(page: Page): Promise<string | undefined> {
  return page.evaluate(
    () => window.__defaultEditor!.editor.elements.query({ type: 'core.frame' })[0]?.id,
  );
}

test('the frame tool draws a frame that adopts, moves and clips its children', async ({ page }) => {
  const inside = await createElement(page, {
    type: 'core.rectangle',
    x: 450,
    y: 250,
    w: 80,
    h: 60,
    style: { fillStyle: 'solid', fillColor: '#ffc9c9' },
  });
  const toolbar = editorA(page).getByTestId('toolbar');
  await toolbar.getByTestId('tool-overflow').click();
  await page.getByTestId('tool-overflow-menu').getByTestId('menu-item-core.frame').click();
  await drag(page, [400, 200], [700, 400]);

  const frame = await frameId(page);
  expect(frame).toBeDefined();
  expect((await elementOf(page, inside))?.frameId).toBe(frame);

  // Drag the frame by its name label: the child moves along.
  await page.evaluate(() => window.__defaultEditor!.editor.selection.clear());
  await drag(page, [410, 188], [460, 188]);
  expect((await elementOf(page, frame!))?.x).toBe(450);
  expect((await elementOf(page, inside))?.x).toBe(500);

  // Partly outside: the child is clipped at the frame's right edge (750).
  await page.evaluate(
    (id) => window.__defaultEditor!.editor.elements.update(id as never, { x: 720 }),
    inside,
  );
  expect((await elementOf(page, inside))?.frameId).toBe(frame);
  expect(await scenePixel(page, 735, 280)).toEqual([255, 201, 201]);
  expect(await scenePixel(page, 780, 280)).toEqual([255, 255, 255]);
});

test('double-clicking the frame name renames it', async ({ page }) => {
  const id = await createElement(page, { type: 'core.frame', x: 400, y: 200, w: 300, h: 200 });
  const origin = await canvasOrigin(page);
  await page.mouse.dblclick(origin.x + 415, origin.y + 188);
  const input = page.getByTestId('frame-name-editor');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('Frame');
  await page.keyboard.type('Dungeon');
  await page.keyboard.press('Enter');
  await expect(input).toHaveCount(0);
  expect((await elementOf(page, id))?.name).toBe('Dungeon');
});

test('canvas elements stack between HTML views in render order', async ({ page }) => {
  await createElement(page, {
    type: 'example.card',
    x: 300,
    y: 150,
    w: 200,
    h: 120,
    props: { label: 'Below' },
  });
  const middle = await createElement(page, {
    type: 'core.rectangle',
    x: 400,
    y: 200,
    w: 200,
    h: 120,
    style: { fillStyle: 'solid', fillColor: '#ffc9c9' },
  });
  await createElement(page, {
    type: 'example.card',
    x: 580,
    y: 250,
    w: 200,
    h: 120,
    props: { label: 'Above' },
  });
  const layers = async () =>
    page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLElement>(
          '[data-testid="editor-a"] canvas[data-testid^="canvas-scene"], [data-testid="editor-a"] [data-canvas-element-id]',
        ),
      ]
        .filter((node) => node.style.display !== 'none')
        .map((node) => ({
          kind: node.tagName === 'CANVAS' ? 'canvas' : 'html',
          z: Number(node.style.zIndex),
        }))
        .sort((left, right) => left.z - right.z)
        .map((node) => node.kind),
    );

  await expect.poll(layers).toEqual(['canvas', 'html', 'canvas', 'html']);

  // Sent behind the first card, the rectangle no longer needs a canvas of its own.
  await page.evaluate(
    (id) => window.__defaultEditor!.editor.order.sendToBack([id as never]),
    middle,
  );
  await expect.poll(layers).toEqual(['canvas', 'html', 'html']);
});
