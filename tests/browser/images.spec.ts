import { expect, test, type Page } from './fixtures.js';

const EMPTY = {
  format: 'interactive-canvas-document',
  formatVersion: 1,
  id: 'images',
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
};

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-testid="canvas-root"]')).toHaveCount(2);
  await page.evaluate((snapshot) => {
    const hooks = window.__canvasPlayground;

    if (hooks === undefined) {
      throw new Error('Playground hooks are unavailable.');
    }

    hooks.editorA.document.load(snapshot);
    void hooks.editorA.viewport.set({ x: 0, y: 0, zoom: 1 });
  }, EMPTY);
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

async function images(page: Page) {
  return page.evaluate(
    () => window.__canvasPlayground?.editorA.elements.query({ type: 'core.image' }) ?? [],
  );
}

async function transferImage(page: Page, kind: 'drop' | 'paste', x: number, y: number) {
  await page.evaluate(
    async ([type, clientX, clientY]) => {
      const blob = await (await fetch('/samples/quadrants.png')).blob();
      const file = new File([blob], 'quadrants.png', { type: 'image/png' });
      const data = new DataTransfer();
      data.items.add(file);
      const root = document.querySelector('#canvas-a [data-testid="canvas-root"]');

      if (!(root instanceof HTMLElement)) {
        throw new Error('Canvas root missing.');
      }

      if (type === 'drop') {
        root.dispatchEvent(
          new DragEvent('drop', {
            dataTransfer: data,
            clientX,
            clientY,
            bubbles: true,
            cancelable: true,
          }),
        );
      } else {
        root.focus();
        root.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        );
      }
    },
    [kind, x, y] as const,
  );
}

test('drop and paste upload images and never serialize blob URLs', async ({
  page,
  browserName,
}) => {
  const base = await origin(page);
  await transferImage(page, 'drop', base.x + 200, base.y + 150);
  await expect.poll(async () => (await images(page)).length).toBe(1);
  const [dropped] = await images(page);
  expect(dropped?.w).toBeCloseTo(dropped?.h ?? 0);
  expect((dropped?.x ?? 0) + (dropped?.w ?? 0) / 2).toBeCloseTo(200);
  expect((dropped?.y ?? 0) + (dropped?.h ?? 0) / 2).toBeCloseTo(150);
  const assetId = (dropped?.props as { assetId?: string } | undefined)?.assetId ?? '';

  await expect
    .poll(() =>
      page.evaluate(
        (id) => window.__canvasPlayground?.editorA.assets.get(id as never)?.src ?? '',
        assetId,
      ),
    )
    .toMatch(/^http:\/\/localhost:3000\/uploads\//);
  await expect
    .poll(() =>
      page.evaluate((id) => window.__canvasPlayground?.editorA.assets.state(id as never), assetId),
    )
    .toBe('ready');
  expect(await pixel(page, 150, 100)).toEqual([224, 49, 49]);
  expect(await pixel(page, 250, 200)).toEqual([240, 140, 0]);
  expect(
    await page.evaluate(() => window.__canvasPlayground?.editorA.history.entries().length),
  ).toBe(1);

  if (browserName === 'chromium') {
    await page.locator('#canvas-a [data-testid="canvas-root"]').focus();
    await page.mouse.move(base.x + 500, base.y + 300);
    await transferImage(page, 'paste', 0, 0);
    await expect.poll(async () => (await images(page)).length).toBe(2);
  }

  await page.evaluate(() => window.__canvasPlayground?.editorA.assets.flush());
  const serialized = await page.evaluate(() =>
    JSON.stringify(window.__canvasPlayground?.editorA.document.serialize()),
  );
  expect(serialized).not.toContain('blob:');
  expect(serialized).not.toContain('data:');
});

test('shared assets load once and placeholders show failing and missing assets', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/samples/')) {
      requests.push(new URL(request.url()).pathname);
    }
  });
  await page.evaluate(() => {
    const hooks = window.__canvasPlayground;
    hooks?.loadScene('images');
    void hooks?.editorA.viewport.set({ x: 0, y: 0, zoom: 1 });
  });
  await expect
    .poll(() =>
      page.evaluate(() => [
        window.__canvasPlayground?.editorA.assets.state('asset-gradient' as never),
        window.__canvasPlayground?.editorA.assets.state('asset-broken' as never),
        window.__canvasPlayground?.editorA.assets.state('asset-nowhere' as never),
      ]),
    )
    .toEqual(['ready', 'error', 'missing']);
  expect(requests.filter((path) => path === '/samples/gradient.png').length).toBeLessThanOrEqual(2);
  expect(await pixel(page, 470, 190)).toEqual([255, 245, 245]);

  await page.evaluate(() =>
    window.__canvasPlayground?.editorA.assets.replace(
      'asset-broken' as never,
      '/samples/quadrants.png',
    ),
  );
  await expect
    .poll(() =>
      page.evaluate(() => window.__canvasPlayground?.editorA.assets.state('asset-broken' as never)),
    )
    .toBe('ready');
});

test('crops with handles in crop mode and resets the crop', async ({ page }) => {
  const id = await page.evaluate(async () => {
    const editor = window.__canvasPlayground?.editorA;
    return editor?.images.insert({ url: '/samples/quadrants.png', x: 200, y: 200, w: 200 });
  });
  await expect
    .poll(() =>
      page.evaluate((elementId) => {
        const editor = window.__canvasPlayground?.editorA;
        const element = editor?.elements.get(elementId as never);
        return element === undefined
          ? undefined
          : editor?.assets.state((element.props as { assetId: string }).assetId as never);
      }, id),
    )
    .toBe('ready');
  const base = await origin(page);
  await page.mouse.dblclick(base.x + 200, base.y + 200);
  expect(await page.evaluate(() => window.__canvasPlayground?.editorA.images.cropping()?.id)).toBe(
    id,
  );
  await page.mouse.move(base.x + 300, base.y + 200);
  await page.mouse.down();
  await page.mouse.move(base.x + 250, base.y + 200, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press('Escape');

  const cropped = await page.evaluate(
    (elementId) => window.__canvasPlayground?.editorA.elements.get(elementId as never),
    id,
  );
  expect(cropped?.w).toBeCloseTo(150, 0);
  expect((cropped?.props as { crop?: { width: number } } | undefined)?.crop?.width).toBeCloseTo(
    150,
    0,
  );
  expect(await page.evaluate(() => window.__canvasPlayground?.editorA.images.cropping())).toBe(
    undefined,
  );
  expect(await pixel(page, 240, 150)).toEqual([25, 113, 194]);
  expect(await pixel(page, 270, 150)).toEqual([255, 255, 255]);

  await page.locator('[data-testid="command-core.image.resetCrop"]').click();
  const reset = await page.evaluate(
    (elementId) => window.__canvasPlayground?.editorA.elements.get(elementId as never),
    id,
  );
  expect(reset?.w).toBeCloseTo(200, 0);
  expect((reset?.props as { crop?: unknown } | undefined)?.crop).toBeUndefined();
});

test('masks clip pixels and replace keeps the element', async ({ page }) => {
  const id = await page.evaluate(async () =>
    window.__canvasPlayground?.editorA.images.insert({
      url: '/samples/quadrants.png',
      x: 200,
      y: 200,
      w: 200,
    }),
  );
  await expect.poll(() => pixel(page, 110, 110)).toEqual([224, 49, 49]);
  await page.evaluate(
    (elementId) => window.__canvasPlayground?.editorA.selection.set([elementId as never]),
    id,
  );
  await page.locator('[data-testid="image-mask"]').selectOption('ellipse');
  expect(await pixel(page, 110, 110)).toEqual([255, 255, 255]);
  expect(await pixel(page, 150, 150)).toEqual([224, 49, 49]);
  await page.locator('[data-testid="image-mask"]').selectOption('diamond');
  expect(await pixel(page, 130, 130)).toEqual([255, 255, 255]);
  expect(await pixel(page, 190, 130)).toEqual([224, 49, 49]);

  await page.evaluate(
    (elementId) =>
      window.__canvasPlayground?.editorA.images.replace(elementId as never, '/samples/checker.png'),
    id,
  );
  const replaced = await images(page);
  expect(replaced.map((element) => element.id)).toEqual([id]);
  expect((replaced[0]?.props as { naturalWidth?: number } | undefined)?.naturalWidth).toBe(256);
});

test('a tiny memory budget evicts and redraws images', async ({ page }) => {
  await page.evaluate(() => {
    const hooks = window.__canvasPlayground;
    hooks?.loadScene('images');
    hooks?.remountB({ memoryBudget: 1 });
  });
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__canvasPlayground?.editorB.assets.state('asset-gradient' as never),
      ),
    )
    .not.toBe('loading');
  await page.waitForTimeout(500);
  const stats = await page.evaluate(() => window.__canvasPlayground?.viewB.stats().images);
  expect(stats?.bytes ?? 0).toBeLessThanOrEqual(2048 * 2048 * 4);
});

test('disposing a view during a slow load aborts it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.evaluate(() => window.__canvasPlayground?.loadScene('images'));
  await expect
    .poll(() =>
      page.evaluate(() => window.__canvasPlayground?.editorB.assets.state('asset-slow' as never)),
    )
    .toBe('loading');
  await page.locator('[data-testid="toggle-second"]').click();
  await page.waitForTimeout(1800);
  expect(
    await page.evaluate(() =>
      window.__canvasPlayground?.editorB.assets.state('asset-slow' as never),
    ),
  ).toBe('idle');
  expect(errors).toEqual([]);
});

test('matches the image visual baseline', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Visual baselines use Chromium at DPR 1.');
  await page.evaluate(() => {
    const hooks = window.__canvasPlayground;
    hooks?.loadScene('images');
    void hooks?.editorA.viewport.set({ x: 0, y: 0, zoom: 1 });
  });
  await expect
    .poll(() =>
      page.evaluate(() =>
        ['asset-gradient', 'asset-quadrants', 'asset-slow', 'asset-broken'].map((id) =>
          window.__canvasPlayground?.editorA.assets.state(id as never),
        ),
      ),
    )
    .toEqual(['ready', 'ready', 'ready', 'error']);
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await expect(page.locator('#canvas-a')).toHaveScreenshot('m8-images.png');
});

test('visible images over the memory budget load only once', async ({ page }) => {
  const loads = await page.evaluate(async () => {
    const hooks = window.__canvasPlayground!;
    hooks.remountB({ memoryBudget: 60_000_000 });
    const editor = hooks.editorB;
    await editor.viewport.set({ x: 0, y: 0, zoom: 1 });
    let count = 0;
    editor.events.on('asset.state', ({ state }) => {
      count += state === 'loading' ? 1 : 0;
    });
    // 16 MB each when fully decoded, shown small.
    editor.transact((transaction) => {
      for (let index = 0; index < 12; index += 1) {
        const assetId = transaction.assets.create({
          type: 'image',
          status: 'ready',
          src: `/samples/large.png?copy=${index}`,
          width: 2048,
          height: 2048,
        });
        transaction.elements.create({
          type: 'core.image',
          x: 60 + (index % 4) * 80,
          y: 60 + Math.floor(index / 4) * 80,
          w: 70,
          h: 70,
          props: { assetId, naturalWidth: 2048, naturalHeight: 2048 },
        } as never);
      }
    });
    await new Promise((done) => setTimeout(done, 4000));
    return count;
  });
  expect(loads).toBe(12);
});

test('an uploaded file is not downloaded again', async ({ page }) => {
  const downloads: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'GET' && request.url().includes('/uploads/')) {
      downloads.push(request.url());
    }
  });
  const state = await page.evaluate(async () => {
    const { editorA } = window.__canvasPlayground!;
    const file = await (await fetch('/samples/checker.png')).blob();
    const id = await editorA.images.insert({ file: file as never, x: 200, y: 200, w: 200 });
    await new Promise((done) => setTimeout(done, 1500));
    const props = editorA.elements.get(id)?.props as { assetId: string } | undefined;
    return editorA.assets.state(props?.assetId as never);
  });
  expect(state).toBe('ready');
  // The second editor has its own document, so nothing else requests the file.
  expect(downloads).toEqual([]);
});

test('exports draw large images at full resolution', async ({ page }) => {
  const reds = await page.evaluate(async () => {
    const hooks = window.__canvasPlayground!;
    const id = hooks.editorA.transact((transaction) => {
      const assetId = transaction.assets.create({
        type: 'image',
        status: 'ready',
        src: '/samples/large.png',
        width: 2048,
        height: 2048,
      });
      return transaction.elements.create({
        type: 'core.image',
        x: 5000,
        y: 5000,
        w: 2048,
        h: 2048,
        props: { assetId, naturalWidth: 2048, naturalHeight: 2048 },
      } as never);
    });
    const { blob } = await hooks.viewA.exportImage({ ids: [id], format: 'png', padding: 0 });
    const bitmap = await createImageBitmap(blob!);
    const canvas = new OffscreenCanvas(4, 1);
    const context = canvas.getContext('2d')!;
    // The image's red channel restarts at 0 every 256 pixels.
    const left = Math.round((bitmap.width - 2048) / 2) + 254;
    context.drawImage(bitmap, left, 1000, 4, 1, 0, 0, 4, 1);
    const { data } = context.getImageData(0, 0, 4, 1);
    return [0, 1, 2, 3].map((index) => data[index * 4] ?? -1);
  });
  expect(reds).toEqual([254, 255, 0, 1]);
});
