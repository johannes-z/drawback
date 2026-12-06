import { expect, test, type Page } from './fixtures.js';

const EMPTY = {
  format: 'drawback/document',
  formatVersion: 1,
  id: 'clipboard',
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

const SYNTHETIC_DATA = 'Firefox exposes clipboard and drag data of synthetic events as read-only.';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-testid="canvas-root"]')).toHaveCount(2);
  await page.evaluate((snapshot) => {
    const hooks = window.__canvasPlayground;

    if (hooks === undefined) {
      throw new Error('Playground hooks are unavailable.');
    }

    for (const editor of [hooks.editorA, hooks.editorB]) {
      editor.document.load({ ...snapshot, id: editor === hooks.editorA ? 'doc-a' : 'doc-b' });
      void editor.viewport.set({ x: 0, y: 0, zoom: 1 });
    }

    const id = hooks.editorA.elements.create({
      type: 'core.rectangle',
      x: 40,
      y: 40,
      w: 80,
      h: 60,
      style: { fillStyle: 'solid', fillColor: '#228be6' },
    });
    hooks.editorA.selection.set([id]);
  }, EMPTY);
});

async function count(page: Page, editor: 'editorA' | 'editorB'): Promise<number> {
  return page.evaluate(
    (name) => window.__canvasPlayground?.[name].elements.query().length ?? -1,
    editor,
  );
}

/** Dispatches a native clipboard event on a canvas root and returns the written formats. */
async function clipboardEvent(
  page: Page,
  host: '#canvas-a' | '#canvas-b',
  type: 'copy' | 'cut' | 'paste',
  data: Record<string, string> = {},
): Promise<Record<string, string>> {
  return page.evaluate(
    ([selector, kind, entries]) => {
      const root = document.querySelector(`${selector} [data-testid="canvas-root"]`);

      if (!(root instanceof HTMLElement)) {
        throw new Error('Canvas root missing.');
      }

      root.focus();
      const transfer = new DataTransfer();

      for (const [format, value] of Object.entries(entries)) {
        transfer.setData(format, value);
      }

      root.dispatchEvent(
        new ClipboardEvent(kind, { clipboardData: transfer, bubbles: true, cancelable: true }),
      );
      return Object.fromEntries(transfer.types.map((format) => [format, transfer.getData(format)]));
    },
    [host, type, data] as const,
  );
}

test('copy and paste through native clipboard events duplicate the selection', async ({
  page,
  browserName,
}) => {
  test.skip(browserName === 'firefox', SYNTHETIC_DATA);
  const written = await clipboardEvent(page, '#canvas-a', 'copy');
  expect(JSON.parse(written['text/plain'] ?? '{}').format).toBe('drawback/clipboard');
  expect(written['text/html']).toContain('data-drawback-clipboard');

  await clipboardEvent(page, '#canvas-a', 'paste', written);
  expect(await count(page, 'editorA')).toBe(2);
  const ids = await page.evaluate(() =>
    window.__canvasPlayground?.editorA.elements.query().map((e) => e.id),
  );
  expect(new Set(ids).size).toBe(2);

  const html = await clipboardEvent(page, '#canvas-a', 'paste', {
    'text/html': written['text/html'] ?? '',
  });
  expect(html).toBeDefined();
  expect(await count(page, 'editorA')).toBe(3);
});

test('cut removes the original and paste works in the other editor', async ({
  page,
  browserName,
}) => {
  test.skip(browserName === 'firefox', SYNTHETIC_DATA);
  const written = await clipboardEvent(page, '#canvas-a', 'cut');
  expect(await count(page, 'editorA')).toBe(0);

  await clipboardEvent(page, '#canvas-b', 'paste', written);
  expect(await count(page, 'editorB')).toBe(1);
  const pasted = await page.evaluate(() => window.__canvasPlayground?.editorB.elements.query()[0]);
  expect(pasted).toMatchObject({ type: 'core.rectangle', w: 80, h: 60 });
});

test('plain text pastes as a text element', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', SYNTHETIC_DATA);
  await clipboardEvent(page, '#canvas-a', 'paste', { 'text/plain': 'Hello table' });
  const texts = await page.evaluate(
    () => window.__canvasPlayground?.editorA.elements.query({ type: 'core.text' }) ?? [],
  );
  expect(texts).toHaveLength(1);
  expect((texts[0]!.props as { text: string }).text).toBe('Hello table');
});

test('Excalidraw clipboard data pastes as shapes with labels', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', SYNTHETIC_DATA);
  const before = await count(page, 'editorA');
  await clipboardEvent(page, '#canvas-a', 'paste', {
    'text/plain': JSON.stringify({
      type: 'excalidraw/clipboard',
      elements: [
        {
          id: 'shape',
          type: 'rectangle',
          x: 733,
          y: 200,
          width: 112,
          height: 145,
          angle: 0,
          strokeColor: '#1e1e1e',
          backgroundColor: 'transparent',
          fillStyle: 'solid',
          strokeWidth: 2,
          opacity: 100,
          groupIds: [],
          boundElements: [{ type: 'text', id: 'label' }],
        },
        {
          id: 'label',
          type: 'text',
          x: 765,
          y: 260,
          width: 48,
          height: 25,
          angle: 0,
          text: 'Test',
          originalText: 'Test',
          fontSize: 20,
          fontFamily: 5,
          textAlign: 'center',
          verticalAlign: 'middle',
          containerId: 'shape',
          lineHeight: 1.25,
        },
      ],
      files: {},
    }),
  });
  await expect.poll(() => count(page, 'editorA')).toBe(before + 1);
  const pasted = await page.evaluate(() => {
    const editor = window.__canvasPlayground?.editorA;
    const [id] = editor?.selection.get() ?? [];
    return id === undefined ? undefined : editor?.elements.get(id);
  });
  expect(pasted).toMatchObject({ type: 'core.rectangle', w: 112, label: { text: 'Test' } });
});

test('editable targets keep their native clipboard behavior', async ({ page }) => {
  await page.locator('[data-testid="outside-input"]').focus();
  const written = await page.evaluate(() => {
    const input = document.querySelector('[data-testid="outside-input"]');
    const transfer = new DataTransfer();
    input?.dispatchEvent(new ClipboardEvent('copy', { clipboardData: transfer, bubbles: true }));
    return transfer.types.length;
  });
  expect(written).toBe(0);
});

test('toolbar commands fall back to the shared buffer between editors', async ({ page }) => {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        write: () => Promise.reject(new Error('denied')),
        read: () => Promise.reject(new Error('denied')),
        readText: () => Promise.reject(new Error('denied')),
        writeText: () => Promise.reject(new Error('denied')),
      },
    });
  });
  const fallbacks = await page.evaluate(async () => {
    const hooks = window.__canvasPlayground;
    const reasons: string[] = [];
    hooks?.editorB.events.on('clipboard.fallback', (event) => reasons.push(event.operation));
    await hooks?.editorA.commands.execute('core.copy');
    await hooks?.editorB.commands.execute('core.paste');
    return reasons;
  });
  expect(fallbacks).toEqual(['paste']);
  expect(await count(page, 'editorB')).toBe(1);
});

test('dropping a payload pastes at the drop point', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', SYNTHETIC_DATA);
  const written = await clipboardEvent(page, '#canvas-a', 'copy');
  const bounds = await page.locator('#canvas-b').boundingBox();

  if (bounds === null) {
    throw new Error('Canvas host has no layout box.');
  }

  await page.evaluate(
    ([text, x, y]) => {
      const root = document.querySelector('#canvas-b [data-testid="canvas-root"]');
      const transfer = new DataTransfer();
      transfer.setData('text/plain', text);
      root?.dispatchEvent(
        new DragEvent('drop', {
          dataTransfer: transfer,
          clientX: x,
          clientY: y,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    [written['text/plain'] ?? '', bounds.x + 300, bounds.y + 200] as const,
  );
  const pasted = await page.evaluate(() => window.__canvasPlayground?.editorB.elements.query()[0]);
  expect(Math.abs((pasted?.x ?? 0) - 260)).toBeLessThan(2);
  expect(Math.abs((pasted?.y ?? 0) - 170)).toBeLessThan(2);
});

test('keyboard shortcuts copy and paste between editors', async ({
  page,
  browserName,
  context,
}) => {
  // Playwright's Windows WebKit port does not fire native copy/paste events for Ctrl+C/V on a
  // non-editable element (Linux WebKit and Safari do); the event-based paths are covered above.
  test.skip(
    browserName === 'webkit' && process.platform === 'win32',
    'WebKit on Windows does not dispatch clipboard events for keyboard shortcuts',
  );

  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }

  await page.locator('#canvas-a [data-testid="canvas-root"]').focus();
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => count(page, 'editorA')).toBe(2);
  await page.locator('#canvas-b [data-testid="canvas-root"]').focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => count(page, 'editorB')).toBe(1);
});
