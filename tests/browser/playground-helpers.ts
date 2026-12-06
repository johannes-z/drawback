import type { Page } from '@playwright/test';

/** Top-left of the playground's editor A canvas in page coordinates. */
export async function origin(page: Page): Promise<{ readonly x: number; readonly y: number }> {
  const bounds = await page.locator('#canvas-a').boundingBox();

  if (bounds === null) {
    throw new Error('Canvas host has no layout box.');
  }

  return { x: bounds.x, y: bounds.y };
}

export async function pixel(page: Page, x: number, y: number): Promise<readonly number[]> {
  return page.evaluate(
    async ([px, py]) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const canvas = document.querySelector('#canvas-a canvas[data-testid="canvas-scene"]');

      const context = canvas instanceof HTMLCanvasElement ? canvas.getContext('2d') : null;

      if (!(canvas instanceof HTMLCanvasElement) || context === null) {
        throw new Error('The playground scene canvas is not available.');
      }

      const ratio = canvas.width / canvas.clientWidth;
      return [...context.getImageData(px * ratio, py * ratio, 1, 1).data].slice(0, 3);
    },
    [x, y] as const,
  );
}
