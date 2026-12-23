import { expect, test, type Page } from './fixtures.js';

const SCENE = {
  format: 'drawback/document',
  formatVersion: 1,
  id: 'export',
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

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-testid="canvas-root"]')).toHaveCount(2);
  await page.evaluate((snapshot) => {
    const editor = window.__canvasPlayground?.editorA;

    if (editor === undefined) {
      throw new Error('Playground hooks are unavailable.');
    }

    editor.document.load(snapshot);
    editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      style: { fillStyle: 'solid', fillColor: '#ff0000', strokeColor: '#ff0000' },
    });
    editor.elements.create({
      type: 'core.ellipse',
      x: 200,
      y: 0,
      w: 100,
      h: 100,
      style: { fillStyle: 'hachure', fillColor: '#0000ff', strokeColor: '#0000ff' },
    });
    editor.elements.create({
      type: 'core.arrow',
      x: 0,
      y: 150,
      w: 300,
      h: 0,
      props: {
        points: [
          [0, 0],
          [300, 0],
        ],
      },
    } as never);
    editor.text.create({ x: 0, y: 200, text: 'Export me\nTwo lines' });
  }, SCENE);
});

interface Decoded {
  readonly width: number;
  readonly height: number;
  readonly warnings: readonly { readonly reason: string }[];
  readonly pixels: Record<string, readonly number[]>;
}

async function exportPng(
  page: Page,
  options: Record<string, unknown>,
  points: Record<string, readonly [number, number]>,
): Promise<Decoded> {
  return page.evaluate(
    async ([exportOptions, samples]) => {
      const view = window.__canvasPlayground?.viewA;

      if (view === undefined) {
        throw new Error('No view.');
      }

      const result = await view.exportImage({ format: 'png', ...exportOptions });
      if (result.blob === undefined) {
        throw new Error('No PNG.');
      }

      const bitmap = await createImageBitmap(result.blob);
      // Not every engine has OffscreenCanvas (e.g. WebKit on Windows).
      const canvas = Object.assign(document.createElement('canvas'), {
        width: bitmap.width,
        height: bitmap.height,
      });
      const context = canvas.getContext('2d');

      if (context === null) {
        throw new Error('2D context unavailable.');
      }

      context.drawImage(bitmap, 0, 0);
      const pixels: Record<string, number[]> = {};

      for (const [name, [x, y]] of Object.entries(samples)) {
        pixels[name] = [...context.getImageData(x, y, 1, 1).data];
      }

      return { width: result.width, height: result.height, warnings: result.warnings, pixels };
    },
    [options, points] as const,
  );
}

test('PNG export covers content, padding, scale and background', async ({ page }) => {
  const content = await exportPng(page, {}, { red: [66, 66], corner: [2, 2] });
  expect(content.width).toBeGreaterThan(332);
  expect(content.pixels.red?.slice(0, 3)).toEqual([255, 0, 0]);
  expect(content.pixels.corner).toEqual([255, 255, 255, 255]);

  const scaled = await exportPng(
    page,
    { scale: 2, background: 'transparent' },
    { red: [132, 132], corner: [2, 2] },
  );
  expect(scaled.width).toBe(content.width * 2);
  expect(scaled.pixels.red?.slice(0, 3)).toEqual([255, 0, 0]);
  expect(scaled.pixels.corner?.[3]).toBe(0);
});

test('dark exports look like the dark view and keep their colors', async ({ page }) => {
  const dark = await exportPng(page, { theme: 'dark' }, { red: [66, 66], corner: [2, 2] });
  const [r = 0, g = 0, b = 0] = dark.pixels.corner ?? [];
  expect(Math.max(r, g, b)).toBeLessThan(40);
  const [red = 0, green = 0, blue = 0] = dark.pixels.red ?? [];
  expect(red).toBeGreaterThan(green + 60);
  expect(red).toBeGreaterThan(blue + 60);

  const svg = await page.evaluate(async () => {
    const view = window.__canvasPlayground?.viewA;
    return (await view?.exportImage({ format: 'svg', theme: 'dark' }))?.svg ?? '';
  });
  expect(svg).toContain('style="filter: invert(93%) hue-rotate(180deg)"');
});

test('PNG export of the selection only and with the grid', async ({ page }) => {
  await page.evaluate(() => {
    const editor = window.__canvasPlayground?.editorA;
    const ellipse = editor?.elements.query({ type: 'core.ellipse' })[0];
    editor?.selection.set(ellipse === undefined ? [] : [ellipse.id]);
    editor?.grid.set({ type: 'square', size: 20, color: '#00ff00', lineWidth: 2 });
  });
  const selection = await exportPng(
    page,
    { bounds: 'selection', padding: 0 },
    { center: [50, 50] },
  );
  expect(selection.width).toBeLessThanOrEqual(110);
  expect(selection.width).toBeGreaterThanOrEqual(100);

  const gridded = await exportPng(
    page,
    { bounds: { minX: -100, minY: -100, maxX: -40, maxY: -40 }, grid: true },
    { line: [20, 30], cell: [10, 10] },
  );
  expect(gridded.pixels.line?.[1]).toBeGreaterThan(150);
  expect(gridded.pixels.cell?.slice(0, 3)).toEqual([255, 255, 255]);
});

test('an overlay grid is exported over the elements, a background one under them', async ({
  page,
}) => {
  for (const placement of ['background', 'overlay'] as const) {
    await page.evaluate(
      (value) =>
        window.__canvasPlayground?.editorA.grid.set({
          type: 'square',
          size: 20,
          majorEvery: 2,
          color: '#00ff00',
          lineWidth: 2,
          placement: value,
        }),
      placement,
    );
    // Inside the red rectangle: a solid major line and the middle of a cell.
    const { pixels } = await exportPng(
      page,
      { bounds: { minX: 0, minY: 0, maxX: 60, maxY: 60 }, grid: true },
      { line: [40, 30], cell: [10, 10] },
    );
    const [red = 0, green = 0] = pixels.line ?? [];
    expect(placement === 'overlay' ? green : red).toBeGreaterThan(150);
    expect(placement === 'overlay' ? red : green).toBeLessThan(100);
    expect(pixels.cell?.slice(0, 3)).toEqual([255, 0, 0]);
  }
});

test('a grid placed above a layer is exported between that layer and the ones above', async ({
  page,
}) => {
  const layers = await page.evaluate(() => {
    const editor = window.__canvasPlayground?.editorA;
    const base = editor?.layers.list()[0];

    if (editor === undefined || base === undefined) {
      throw new Error('Playground hooks are unavailable.');
    }

    const top = editor.layers.create({ name: 'Top' });
    editor.elements.create({
      type: 'core.rectangle',
      layerId: top,
      x: 30,
      y: 20,
      w: 20,
      h: 20,
      style: { fillStyle: 'solid', fillColor: '#0000ff', strokeColor: '#0000ff' },
    });
    editor.grid.set({
      type: 'square',
      size: 20,
      majorEvery: 2,
      color: '#00ff00',
      lineWidth: 2,
      placement: { aboveLayer: base.id },
    });
    return { base: base.id, top };
  });
  // The major line at x = 40 crosses the red rectangle (below the grid) and the blue one (above).
  const { pixels } = await exportPng(
    page,
    { bounds: { minX: 0, minY: 0, maxX: 60, maxY: 60 }, grid: true },
    { onRed: [40, 10], onBlue: [40, 30] },
  );
  const [red = 0, green = 0] = pixels.onRed ?? [];
  expect(green).toBeGreaterThan(150);
  expect(red).toBeLessThan(100);
  expect(pixels.onBlue?.slice(0, 3)).toEqual([0, 0, 255]);

  const svg = await page.evaluate(
    async () =>
      (await window.__canvasPlayground?.viewA.exportImage({ format: 'svg', grid: true }))?.svg ??
      '',
  );
  const grid = svg.indexOf('data-grid=');
  expect(svg.indexOf(`data-layer-id="${layers.base}"`)).toBeLessThan(grid);
  expect(svg.indexOf(`data-layer-id="${layers.top}"`)).toBeGreaterThan(grid);
});

test('SVG export emits vector elements that render like the PNG', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const view = window.__canvasPlayground?.viewA;
    const svg = await view?.exportImage({ format: 'svg' });

    if (svg?.svg === undefined) {
      throw new Error('No SVG.');
    }

    const parsed = new DOMParser().parseFromString(svg.svg, 'image/svg+xml');
    const image = new Image();
    image.src = URL.createObjectURL(new Blob([svg.svg], { type: 'image/svg+xml' }));
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), {
      width: svg.width,
      height: svg.height,
    });
    const context = canvas.getContext('2d');

    if (context === null) {
      throw new Error('2D context unavailable.');
    }

    context.drawImage(image, 0, 0);
    return {
      parseError: parsed.querySelector('parsererror') !== null,
      elements: parsed.querySelectorAll('[data-element-id]').length,
      texts: [...parsed.querySelectorAll('text')].map((node) => node.textContent),
      paths: parsed.querySelectorAll('path').length,
      images: parsed.querySelectorAll('image').length,
      red: [...context.getImageData(66, 66, 1, 1).data],
      warnings: svg.warnings,
    };
  });
  expect(result.parseError).toBe(false);
  expect(result.elements).toBe(4);
  expect(result.texts).toEqual(['Export me', 'Two lines']);
  expect(result.paths).toBeGreaterThan(5);
  expect(result.images).toBe(0);
  expect(result.red.slice(0, 3)).toEqual([255, 0, 0]);
  expect(result.warnings).toEqual([]);
});

test('custom renderers without exportSvg fall back to raster with a warning', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const hooks = window.__canvasPlayground;
    const editor = hooks?.editorA;
    const view = hooks?.viewA;

    if (editor === undefined || view === undefined) {
      throw new Error('No editor.');
    }

    const svg = await view.exportImage({
      format: 'svg',
      renderers: [
        {
          type: 'core.rectangle',
          draw: (context) => {
            context.fillStyle = '#123456';
            context.fillRect(0, 0, 10, 10);
          },
        },
      ],
    });
    return {
      warnings: svg.warnings.map((warning) => warning.reason),
      images: new DOMParser()
        .parseFromString(svg.svg ?? '', 'image/svg+xml')
        .querySelectorAll('image').length,
    };
  });
  expect(result.warnings).toEqual(['svg-raster-fallback']);
  expect(result.images).toBe(1);
});

test('exported JSON re-imports with identical records', async ({ page }) => {
  const same = await page.evaluate(async () => {
    const hooks = window.__canvasPlayground;
    const editor = hooks?.editorA;

    if (editor === undefined || hooks === undefined) {
      throw new Error('No editor.');
    }

    const before = editor.document.serialize();
    const json = editor.io.stringify(editor.io.exportDocument());
    editor.document.load({
      ...before,
      records: before.records.filter((record) => record.kind === 'layer'),
    });
    await hooks.importText(json, 'replace');
    return JSON.stringify(editor.document.serialize()) === JSON.stringify(before);
  });
  expect(same).toBe(true);
});

test('bundles embed images and re-upload them on import', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const hooks = window.__canvasPlayground;
    const editor = hooks?.editorA;

    if (editor === undefined || hooks === undefined) {
      throw new Error('No editor.');
    }

    const asset = await editor.assets.addUrl(new URL('/samples/quadrants.png', location.href).href);
    editor.elements.create({
      type: 'core.image',
      x: 400,
      y: 0,
      w: 64,
      h: 64,
      props: { assetId: asset, naturalWidth: 64, naturalHeight: 64 },
    } as never);
    const { bundle, unembedded } = await editor.io.exportBundle();
    const message = await hooks.importText(editor.io.stringify(bundle), 'replace');
    await editor.assets.flush();
    const record = editor.assets.get(asset);
    return {
      embedded: Object.keys(bundle.assets).length,
      unembedded: unembedded.length,
      message,
      status: record?.status,
      src: record?.src ?? '',
    };
  });
  expect(result.embedded).toBe(1);
  expect(result.unembedded).toBe(0);
  expect(result.message).toContain('uploading');
  expect(result.status).toBe('ready');
  expect(result.src).not.toMatch(/^(blob|data):/);
});

test('matches the PNG and SVG export visual baselines', { tag: '@visual' }, async ({ page }) => {
  const images = await page.evaluate(async () => {
    const hooks = window.__canvasPlayground;

    if (hooks === undefined) {
      throw new Error('No playground.');
    }

    hooks.loadScene('tiny');
    await hooks.editorA.fonts.load(['core.sans', 'core.hand']);
    const encode = async (blob: Blob): Promise<string> => {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';

      for (const byte of bytes) {
        binary += String.fromCharCode(byte);
      }

      return btoa(binary);
    };
    const png = await hooks.viewA.exportImage({ format: 'png' });

    if (png.blob === undefined) {
      throw new Error('No PNG.');
    }

    const svg = await hooks.viewA.exportImage({ format: 'svg' });
    const image = new Image();
    image.src = URL.createObjectURL(new Blob([svg.svg ?? ''], { type: 'image/svg+xml' }));
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), {
      width: svg.width,
      height: svg.height,
    });
    const context = canvas.getContext('2d');

    if (context === null) {
      throw new Error('2D context unavailable.');
    }

    context.drawImage(image, 0, 0);
    const rasterized = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob === null ? reject(new Error('toBlob failed.')) : resolve(blob)),
        'image/png',
      ),
    );
    return {
      png: await encode(png.blob),
      svg: await encode(rasterized),
    };
  });
  expect(Buffer.from(images.png, 'base64')).toMatchSnapshot('export-tiny.png', {
    maxDiffPixelRatio: 0.002,
  });
  expect(Buffer.from(images.svg, 'base64')).toMatchSnapshot('export-tiny-svg.png', {
    maxDiffPixelRatio: 0.002,
  });
});

// Guards the SVG recording context against drift: every built-in renderer and style must
// export as vector SVG. A canvas call the recorder does not support falls back to raster.
test('every built-in element and style exports as vector SVG', async ({ page }) => {
  const reasons = await page.evaluate(async () => {
    const hooks = window.__canvasPlayground;
    const editor = hooks?.editorA;
    const view = hooks?.viewA;

    if (editor === undefined || view === undefined) {
      throw new Error('No editor.');
    }

    let x = 0;
    const next = () => (x += 140);
    for (const fillStyle of ['solid', 'hachure', 'cross-hatch']) {
      for (const strokeStyle of ['solid', 'dashed', 'dotted']) {
        for (const roughness of [0, 2]) {
          for (const type of ['core.rectangle', 'core.ellipse', 'core.diamond']) {
            editor.elements.create({
              type,
              x: next(),
              y: 0,
              w: 120,
              h: 80,
              style: { fillStyle, strokeStyle, roughness, fillColor: '#a5d8ff' },
              label: { text: 'Label' },
            } as never);
          }
        }
      }
    }
    editor.elements.create({
      type: 'core.arrow',
      x: next(),
      y: 200,
      w: 100,
      h: 60,
      props: {
        points: [
          [0, 0],
          [50, 60],
          [100, 0],
        ],
        curved: true,
      },
      style: { endArrowhead: 'triangle', startArrowhead: 'circle' },
    } as never);
    editor.elements.create({
      type: 'core.line',
      x: next(),
      y: 200,
      w: 100,
      h: 60,
      props: {
        points: [
          [0, 0],
          [100, 60],
        ],
      },
    } as never);
    editor.text.create({ x: next(), y: 200, text: 'Text', style: { fontFamily: 'core.hand' } });
    editor.elements.create({
      type: 'core.frame',
      x: next(),
      y: 300,
      w: 200,
      h: 120,
    } as never);
    editor.elements.create({ type: 'core.rectangle', x: x + 20, y: 320, w: 300, h: 40 } as never);

    const svg = await view.exportImage({ format: 'svg' });
    return svg.warnings.map((warning) => `${warning.reason}:${warning.elementId ?? ''}`);
  });
  expect(reasons.filter((reason) => reason.startsWith('svg-raster-fallback'))).toEqual([]);
});
