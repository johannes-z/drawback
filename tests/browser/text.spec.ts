import { expect, test, type Page } from './fixtures.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-testid="canvas-root"]')).toHaveCount(2);
  await expect(page.locator('[data-testid="font-readout"]')).toContainText('sans loaded');
  await page.evaluate(() => {
    const hooks = window.__canvasPlayground;

    if (hooks === undefined) {
      throw new Error('Playground hooks are unavailable.');
    }

    hooks.editorA.document.load({
      format: 'interactive-canvas-document',
      formatVersion: 1,
      id: 'text',
      records: [
        {
          kind: 'layer',
          id: 'text-layer',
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

async function origin(page: Page): Promise<{ readonly x: number; readonly y: number }> {
  const bounds = await page.locator('#canvas-a').boundingBox();

  if (bounds === null) {
    throw new Error('Canvas host has no layout box.');
  }

  return { x: bounds.x, y: bounds.y };
}

async function texts(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (window.__canvasPlayground?.editorA.elements.query({ type: 'core.text' }) ?? []).map(
      (element) => (element.props as { text: string }).text,
    ),
  );
}

async function record(page: Page, id: string) {
  return page.evaluate(
    (elementId) => window.__canvasPlayground?.editorA.elements.get(elementId as never),
    id,
  );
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

async function rectangle(page: Page, x: number, y: number, w = 160, h = 60): Promise<string> {
  return page.evaluate(
    ([left, top, width, height]) =>
      window.__canvasPlayground?.editorA.elements.create({
        type: 'core.rectangle',
        x: left,
        y: top,
        w: width,
        h: height,
      }) ?? '',
    [x, y, w, h] as const,
  );
}

const editorLocator = (page: Page) => page.locator('#canvas-a [data-testid="text-editor"]');

test('creates text with the text tool and commits on Escape', async ({ page }) => {
  await page.locator('[data-testid="tool-core.text"]').click();
  const base = await origin(page);
  await page.mouse.click(base.x + 120, base.y + 120);
  await expect(editorLocator(page)).toBeFocused();
  await page.keyboard.type('Hello canvas');
  await page.keyboard.press('Enter');
  await page.keyboard.type('second line');
  await page.keyboard.press('Escape');

  await expect(editorLocator(page)).toHaveCount(0);
  expect(await texts(page)).toEqual(['Hello canvas\nsecond line']);
  const [created] = await page.evaluate(
    () => window.__canvasPlayground?.editorA.elements.query({ type: 'core.text' }) ?? [],
  );
  expect(created?.h).toBeCloseTo(50, 0);
  expect(await page.evaluate(() => window.__canvasPlayground?.editorA.tools.active())).toBe(
    'core.select',
  );
  expect(await page.evaluate(() => window.__canvasPlayground?.editorA.history.canUndo())).toBe(
    true,
  );
});

test('dragging with the text tool creates a fixed box that wraps', async ({ page }) => {
  await page.locator('[data-testid="tool-core.text"]').click();
  const base = await origin(page);
  await page.mouse.move(base.x + 100, base.y + 100);
  await page.mouse.down();
  await page.mouse.move(base.x + 220, base.y + 110, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.type('a fixed box wraps words onto new lines');
  await page.mouse.click(base.x + 500, base.y + 300);

  const [created] = await page.evaluate(
    () => window.__canvasPlayground?.editorA.elements.query({ type: 'core.text' }) ?? [],
  );
  expect(created?.w).toBeCloseTo(120, 0);
  expect((created?.props as { sizing?: string } | undefined)?.sizing).toBe('fixed');
  expect(created?.h).toBeGreaterThan(60);
});

test('double-click edits shape labels and grows the shape', async ({ page }) => {
  const id = await rectangle(page, 100, 100);
  const base = await origin(page);
  await page.mouse.dblclick(base.x + 180, base.y + 130);
  await expect(editorLocator(page)).toBeFocused();
  await page.keyboard.type('one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  await page.keyboard.press('Enter');
  await page.keyboard.type('three');
  await page.keyboard.press('ControlOrMeta+Enter');

  const updated = await record(page, id);
  expect(updated?.label).toEqual({ text: 'one\ntwo\nthree' });
  expect(updated?.h).toBeGreaterThan(80);
  expect(
    await page.evaluate(() => window.__canvasPlayground?.editorA.history.entries().length),
  ).toBe(2);
});

test('double-click on an arrow adds a label that cuts the line', async ({ page }) => {
  const id = await page.evaluate(
    () =>
      window.__canvasPlayground?.editorA.elements.create({
        type: 'core.arrow',
        x: 100,
        y: 200,
        w: 300,
        h: 0,
        props: {
          points: [
            [0, 0],
            [300, 0],
          ],
        },
        style: { strokeWidth: 4, strokeColor: '#e03131' },
      }) ?? '',
  );
  const base = await origin(page);
  expect(await pixel(page, 140, 200)).toEqual([224, 49, 49]);
  await page.mouse.dblclick(base.x + 250, base.y + 200);
  await page.keyboard.type('label');
  await page.keyboard.press('Escape');

  expect((await record(page, id))?.label).toEqual({ text: 'label' });
  const box = await page.evaluate(
    (elementId) => window.__canvasPlayground?.editorA.text.layout(elementId as never)?.box,
    id,
  );
  expect(box).toBeDefined();
  expect(await pixel(page, 100 + (box?.minX ?? 0) - 2, 200)).toEqual([255, 255, 255]);
  expect(await pixel(page, 140, 200)).toEqual([224, 49, 49]);
});

test('Enter edits the selected text and editor shortcuts do not fire while typing', async ({
  page,
}) => {
  const id = await page.evaluate(
    () => window.__canvasPlayground?.editorA.text.create({ text: 'abc', x: 100, y: 100 }) ?? '',
  );
  await page.evaluate(
    (elementId) => window.__canvasPlayground?.editorA.selection.set([elementId as never]),
    id,
  );
  await page.locator('#canvas-a [data-testid="canvas-root"]').focus();
  await page.keyboard.press('Enter');
  await expect(editorLocator(page)).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type('vr');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('replaced');
  await page.keyboard.press('Escape');

  expect(await page.evaluate(() => window.__canvasPlayground?.editorA.tools.active())).toBe(
    'core.select',
  );
  expect((await record(page, id))?.props).toMatchObject({ text: 'replaced' });
});

test('round-trips international text through the textarea', async ({ page }) => {
  const samples = [
    'Grüße aus München',
    'مرحبا بالعالم',
    'שלום עולם',
    'Family 👩‍👩‍👧 🇩🇪',
    'नमस्ते दुनिया',
    'สวัสดีชาวโลก',
    '日本語と中文と한국어',
  ];
  const base = await origin(page);

  for (const [index, sample] of samples.entries()) {
    await page.locator('[data-testid="tool-core.text"]').click();
    await page.mouse.click(base.x + 60, base.y + 40 + index * 40);
    await page.keyboard.insertText(sample);
    await page.keyboard.press('Escape');
  }

  expect((await texts(page)).sort()).toEqual([...samples].sort());
});

test('commits only the final text of an IME composition', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'IME composition is driven through the Chromium CDP.');
  const client = await page.context().newCDPSession(page);
  const previews: string[] = [];
  await page.exposeFunction('recordPreview', (text: string) => previews.push(text));
  await page.evaluate(() =>
    window.__canvasPlayground?.editorA.events.on('interaction.preview', (event) => {
      const text = (event.creations[0]?.props as { text?: string } | undefined)?.text;

      if (text !== undefined) {
        void (window as unknown as { recordPreview(text: string): void }).recordPreview(text);
      }
    }),
  );
  await page.locator('[data-testid="tool-core.text"]').click();
  const base = await origin(page);
  await page.mouse.click(base.x + 100, base.y + 100);
  await expect(editorLocator(page)).toBeFocused();

  for (const step of ['n', 'に', 'にほ', 'にほん']) {
    await client.send('Input.imeSetComposition', {
      text: step,
      selectionStart: step.length,
      selectionEnd: step.length,
    });
  }

  await expect
    .poll(() => page.evaluate(() => window.__canvasPlayground?.editorA.text.editing()?.composing))
    .toBe(true);
  await client.send('Input.insertText', { text: '日本' });
  await expect
    .poll(() => page.evaluate(() => window.__canvasPlayground?.editorA.text.editing()?.value))
    .toBe('日本');
  await page.keyboard.press('Escape');

  expect(await texts(page)).toEqual(['日本']);
  expect(previews.some((text) => /[nにほん]/.test(text) && text !== '日本')).toBe(false);
});

test('textarea line breaks match the layout engine', async ({ page }) => {
  const corpus = [
    'The quick brown fox jumps over the lazy dog again and again',
    'Well-known, comma-separated, hyphen-joined words wrap here',
    'Supercalifragilisticexpialidociousness is a long word',
    '漢字仮名交じり文を折り返して表示する',
    'Emoji 👩‍👩‍👧 and flags 🇩🇪🇯🇵 in a wrapped line of text',
  ];

  for (const zoom of [1, 2]) {
    const results = await page.evaluate(
      async ([items, scale]) => {
        const editor = window.__canvasPlayground?.editorA;

        if (editor === undefined) {
          return [];
        }

        await editor.viewport.set({ x: 0, y: 0, zoom: scale });
        const output: { expected: number; actual: number; text: string }[] = [];

        for (const [index, text] of items.entries()) {
          const id = editor.text.create({ text, x: 20, y: 20 + index * 120, width: 150 });
          editor.text.startEditing(id);
          await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
          const textarea = document.querySelector<HTMLTextAreaElement>(
            '#canvas-a [data-testid="text-editor"]',
          );
          const layout = editor.text.layout(id);
          const lineHeight = layout?.layout.lineHeight ?? 1;
          output.push({
            text,
            expected: layout?.layout.lines.length ?? 0,
            actual: Math.round((textarea?.scrollHeight ?? 0) / lineHeight),
          });
          editor.text.stopEditing({ commit: false });
        }

        return output;
      },
      [corpus, zoom] as const,
    );

    for (const result of results) {
      expect(result.actual, result.text).toBe(result.expected);
    }
  }
});

test('loads the bundled fonts and falls back when a font fails', async ({ page }) => {
  const statuses = await page.evaluate(async () => {
    const editor = window.__canvasPlayground?.editorA;

    if (editor === undefined) {
      return [];
    }

    editor.events.on('error', () => undefined);
    editor.fonts.register({
      id: 'example.missing',
      family: 'Missing Font',
      sources: [{ url: '/does-not-exist.woff2' }],
    });
    await editor.fonts.load('example.missing');
    editor.text.create({
      text: 'fallback',
      x: 40,
      y: 40,
      style: { fontFamily: 'example.missing' },
    });
    return [
      editor.fonts.status('core.sans'),
      editor.fonts.status('core.hand'),
      editor.fonts.status('example.missing'),
    ];
  });
  expect(statuses).toEqual(['loaded', 'loaded', 'failed']);
  expect(await texts(page)).toEqual(['fallback']);
});

test('matches the text visual baseline', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Visual baselines use Chromium at DPR 1.');
  await page.evaluate(() => {
    const editor = window.__canvasPlayground?.editorA;

    if (editor === undefined) {
      return;
    }

    editor.text.create({ text: 'Sans regular', x: 20, y: 40 });
    editor.text.create({
      text: 'Bold italic red',
      x: 20,
      y: 80,
      style: { fontWeight: 700, fontStyle: 'italic', textColor: '#e03131' },
    });
    editor.text.create({
      text: 'Hand-drawn font',
      x: 20,
      y: 120,
      style: { fontFamily: 'core.hand', fontSize: 28 },
    });
    editor.text.create({
      text: 'Centered text wraps inside a fixed box',
      x: 20,
      y: 170,
      width: 160,
      style: { textAlign: 'center' },
    });
    editor.elements.create({
      type: 'core.rectangle',
      x: 260,
      y: 20,
      w: 120,
      h: 60,
      label: { text: 'Rectangle' },
      style: { fillStyle: 'solid', fillColor: '#ffec99' },
    });
    editor.elements.create({
      type: 'core.ellipse',
      x: 400,
      y: 20,
      w: 140,
      h: 80,
      label: { text: 'Ellipse label' },
    });
    editor.elements.create({
      type: 'core.diamond',
      x: 240,
      y: 120,
      w: 200,
      h: 120,
      label: { text: 'Diamond' },
    });
    editor.elements.create({
      type: 'core.arrow',
      x: 450,
      y: 160,
      w: 170,
      h: 80,
      props: {
        points: [
          [0, 0],
          [90, 80],
          [180, 0],
        ],
        curved: true,
      },
      label: { text: 'curved', position: 0.5 },
    });
  });
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await expect(page.locator('#canvas-a')).toHaveScreenshot('m7-text.png');
});
