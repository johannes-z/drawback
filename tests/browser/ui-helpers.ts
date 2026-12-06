import { expect, type Locator, type Page } from '@playwright/test';

export const EDITOR_URL = process.env.NX_EDITOR_URL ?? 'http://localhost:3002/';

export const EMPTY_DOCUMENT = {
  format: 'drawback/document',
  formatVersion: 1,
  id: 'ui',
  records: [
    {
      kind: 'layer',
      id: 'layer-main',
      order: 'a0',
      name: 'Main',
      hidden: false,
      locked: false,
      opacity: 1,
    },
  ],
};

/** Opens the default editor app with an empty document at zoom 1, origin top-left. */
export async function openEditor(page: Page): Promise<void> {
  await page.goto(EDITOR_URL);
  await expect(page.locator('[data-testid="editor-a"] [data-testid="canvas-root"]')).toHaveCount(1);
  await page.evaluate(async (snapshot) => {
    const hooks = window.__defaultEditor;

    if (hooks === undefined) {
      throw new Error('Default editor hooks are unavailable.');
    }

    hooks.editor.document.load(snapshot);
    await hooks.editor.viewport.set({ x: 0, y: 0, zoom: 1 });
  }, EMPTY_DOCUMENT);
}

export async function createElement(page: Page, input: Record<string, unknown>): Promise<string> {
  return page.evaluate(
    (value) => window.__defaultEditor.editor.elements.create(value as never),
    input,
  );
}

export async function elementOf(page: Page, id: string) {
  return page.evaluate(
    (elementId) => window.__defaultEditor.editor.elements.get(elementId as never),
    id,
  );
}

export async function select(page: Page, ids: readonly string[]): Promise<void> {
  await page.evaluate((list) => window.__defaultEditor.editor.selection.set(list as never), ids);
}

/** Canvas origin of editor A in page coordinates. */
export async function canvasOrigin(
  page: Page,
): Promise<{ readonly x: number; readonly y: number }> {
  const box = await page
    .locator('[data-testid="editor-a"] [data-testid="canvas-root"]')
    .boundingBox();

  if (box === null) {
    throw new Error('Canvas root has no layout box.');
  }

  return { x: box.x, y: box.y };
}

export async function scenePixel(page: Page, x: number, y: number): Promise<readonly number[]> {
  return page.evaluate(
    async ([px, py]) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const canvas = document.querySelector(
        '[data-testid="editor-a"] canvas[data-testid="canvas-scene"]',
      );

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

export async function drag(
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

export type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>;

export async function boxOf(locator: Locator): Promise<Box> {
  const value = await locator.boundingBox();

  if (value === null) {
    throw new Error('Element has no layout box.');
  }

  return value;
}

export const editorA = (page: Page) => page.locator('[data-testid="editor-a"]');
