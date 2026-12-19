import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from './fixtures.js';
import { canvasOrigin, createElement, editorA, elementOf, openEditor } from './ui-helpers.js';

test.beforeEach(async ({ page }) => {
  await openEditor(page);
});

test('element context menu with keyboard navigation and custom items', async ({ page }) => {
  const id = await createElement(page, {
    type: 'core.rectangle',
    x: 300,
    y: 200,
    w: 120,
    h: 80,
    style: { fillStyle: 'solid', fillColor: '#a5d8ff' },
  });
  const origin = await canvasOrigin(page);
  await page.mouse.click(origin.x + 360, origin.y + 240, { button: 'right' });
  const menu = page.getByTestId('context-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByTestId('menu-item-core.copy')).toBeVisible();
  await expect(menu.getByTestId('menu-item-core.delete')).toBeVisible();
  expect(await page.evaluate(() => window.__defaultEditor.editor.selection.get())).toEqual([id]);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  expect(await elementOf(page, id)).toBeUndefined();

  const card = await createElement(page, {
    type: 'example.card',
    x: 300,
    y: 200,
    w: 160,
    h: 60,
    props: { label: 'C' },
  });
  await page.evaluate(
    (cardId) => window.__defaultEditor.editor.elements.runtime.set(cardId as never, { count: 5 }),
    card,
  );
  await page.mouse.click(origin.x + 380, origin.y + 210, { button: 'right' });
  await page.getByTestId('menu-item-example.card.reset').click();
  expect(
    await page.evaluate(
      (cardId) => window.__defaultEditor.editor.elements.runtime.get(cardId as never),
      card,
    ),
  ).toEqual({ count: 0 });
});

test('canvas context menu offers paste and select all; Escape closes', async ({ page }) => {
  await createElement(page, { type: 'core.rectangle', x: 300, y: 200, w: 120, h: 80 });
  const origin = await canvasOrigin(page);
  await page.mouse.click(origin.x + 700, origin.y + 500, { button: 'right' });
  const menu = page.getByTestId('context-menu');
  await expect(menu.getByTestId('menu-item-core.selectAll')).toBeVisible();
  await expect(menu.getByTestId('menu-item-core.delete')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await page.mouse.click(origin.x + 700, origin.y + 500, { button: 'right' });
  await menu.getByTestId('menu-item-core.selectAll').click();
  expect(await page.evaluate(() => window.__defaultEditor.editor.selection.get().length)).toBe(1);
});

test('canvas context menu lists view toggles with check marks', async ({ page }) => {
  const origin = await canvasOrigin(page);
  const menu = page.getByTestId('context-menu');
  const open = async (): Promise<void> => {
    await page.mouse.click(origin.x + 700, origin.y + 500, { button: 'right' });
    await expect(menu).toBeVisible();
  };

  await open();
  const ids = await menu
    .locator('[data-testid^="menu-item-"]')
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('data-testid')?.slice('menu-item-'.length)),
    );
  expect(ids).toEqual([
    'core.paste',
    'ui.copyAsPng',
    'ui.copyAsSvg',
    'core.selectAll',
    'core.grid.toggle',
    'core.snapping.objects.toggle',
    'core.bindings.toggle',
    'core.snapping.midpoints.toggle',
    'core.zen.toggle',
    'core.view.toggle',
    'ui.minimap.toggle',
    'ui.canvasProperties.toggle',
  ]);
  // No item looks pre-selected: the menu itself has focus.
  await expect(menu).toBeFocused();

  const snapObjects = menu.getByTestId('menu-item-core.snapping.objects.toggle');
  await expect(snapObjects).toHaveAttribute('role', 'menuitemcheckbox');
  await expect(snapObjects).toHaveAttribute('aria-checked', 'false');
  await expect(menu.getByTestId('menu-item-core.bindings.toggle')).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await snapObjects.click();
  expect(await page.evaluate(() => window.__defaultEditor.editor.snapping.settings().objects)).toBe(
    true,
  );
  await open();
  await expect(snapObjects).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');

  await expect(editorA(page).getByTestId('minimap-island')).toHaveCount(0);
  await open();
  await menu.getByTestId('menu-item-ui.minimap.toggle').click();
  await expect(editorA(page).getByTestId('minimap-island')).toBeVisible();
  await expect(editorA(page).getByTestId('minimap-toggle')).toHaveAttribute('aria-pressed', 'true');
  await open();
  await menu.getByTestId('menu-item-ui.minimap.toggle').click();
  await expect(editorA(page).getByTestId('minimap-island')).toHaveCount(0);
  await open();
  await expect(menu.getByTestId('menu-item-ui.minimap.toggle')).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await menu.getByTestId('menu-item-ui.canvasProperties.toggle').click();
  await expect(
    page.getByTestId('main-menu-popover').getByTestId('canvas-properties'),
  ).toBeVisible();
});

test('element menu groups link actions and copies a link to the object', async ({
  page,
  browserName,
  context,
}) => {
  test.skip(browserName !== 'chromium', 'Reading the clipboard back needs Chromium permissions');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const target = await createElement(page, {
    type: 'core.rectangle',
    x: 300,
    y: 200,
    w: 120,
    h: 80,
    // Filled, so right-clicking its middle hits the shape rather than the canvas.
    style: { fillStyle: 'solid', fillColor: '#a5d8ff' },
  });
  const source = await createElement(page, { type: 'core.rectangle', x: 60, y: 60, w: 80, h: 60 });
  const origin = await canvasOrigin(page);
  const menu = page.getByTestId('context-menu');

  await page.mouse.click(origin.x + 360, origin.y + 240, { button: 'right' });
  await expect(menu.getByTestId('menu-item-ui.copyElementLink')).toBeVisible();
  const rows = await menu.locator('.db-menu-group').evaluateAll((groups) =>
    groups.map((group) => ({
      id: group.querySelector('[data-testid^="menu-item-"]')?.getAttribute('data-testid'),
      separated: group.querySelector('.db-separator') !== null,
    })),
  );
  const at = (id: string) => rows.findIndex((row) => row.id === `menu-item-${id}`);
  // Edit link and Copy link to object form their own group, Duplicate starts the next one.
  expect(at('ui.copyElementLink')).toBe(at('ui.link.edit') + 1);
  expect(rows[at('ui.link.edit')]?.separated).toBe(true);
  expect(rows[at('ui.copyElementLink')]?.separated).toBe(false);
  expect(rows[at('core.duplicate')]?.separated).toBe(true);
  await expect(menu.getByTestId('menu-item-ui.copyElementLink')).toHaveText('Copy link to object');

  await menu.getByTestId('menu-item-ui.copyElementLink').click();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(url).searchParams.get('element')).toBe(target);
  await expect(page.getByTestId('ui-notice')).toHaveText('Link copied');
  await expect(page.getByTestId('ui-notice')).toBeHidden({ timeout: 4000 });

  // Linking another shape to it and clicking its link icon moves the view to the target
  // without selecting it.
  await page.evaluate(
    ([sourceId, link]) => {
      const editor = window.__defaultEditor.editor;
      editor.links.set(sourceId as never, link);
      editor.selection.clear();
    },
    [source, url] as const,
  );
  await page.mouse.click(origin.x + 140 + 4 + 9, origin.y + 60 - 4 - 9);
  const viewCenter = () =>
    page.evaluate(() => {
      const editor = window.__defaultEditor.editor;
      const { width, height } = editor.viewport.size();
      const center = editor.viewport.screenToWorld({ x: width / 2, y: height / 2 });
      return [Math.round(center.x), Math.round(center.y)];
    });
  await expect.poll(viewCenter).toEqual([360, 240]);
  expect(await page.evaluate(() => window.__defaultEditor.editor.selection.get())).toEqual([]);
});

test('copy to clipboard as PNG and SVG from the element menu', async ({
  page,
  browserName,
  context,
}) => {
  test.skip(browserName !== 'chromium', 'Reading the clipboard back needs Chromium permissions');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await createElement(page, { type: 'core.rectangle', x: 300, y: 200, w: 120, h: 80 });
  const origin = await canvasOrigin(page);
  const menu = page.getByTestId('context-menu');
  const clipboardTypes = (): Promise<string[]> =>
    page.evaluate(async () => (await navigator.clipboard.read()).flatMap((item) => item.types));

  await page.mouse.click(origin.x + 360, origin.y + 240, { button: 'right' });
  await menu.getByTestId('menu-item-ui.copyAsPng').click();
  await expect.poll(clipboardTypes).toContain('image/png');

  await page.mouse.click(origin.x + 360, origin.y + 240, { button: 'right' });
  await menu.getByTestId('menu-item-ui.copyAsSvg').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('<svg');
});

test('element menu: lock label, frame items, unbind and copy text', async ({
  page,
  browserName,
  context,
}) => {
  const id = await createElement(page, {
    type: 'core.rectangle',
    x: 300,
    y: 200,
    w: 120,
    h: 80,
    style: { fillStyle: 'solid', fillColor: '#a5d8ff' },
    label: { text: 'Test' },
  });
  const origin = await canvasOrigin(page);
  const menu = page.getByTestId('context-menu');
  const open = async () => {
    await page.mouse.click(origin.x + 310, origin.y + 210, { button: 'right' });
    await expect(menu).toBeVisible();
  };

  await open();
  const lock = menu.getByTestId('menu-item-core.lock.toggle');
  await expect(lock).toHaveText(/^Lock/);
  await expect(menu.getByTestId('menu-item-core.frame.wrap')).toBeVisible();
  await expect(menu.getByTestId('menu-item-core.text.unbind')).toBeVisible();
  await expect(menu.getByTestId('menu-item-ui.copyAsText')).toBeVisible();
  await lock.click();
  await open();
  await expect(lock).toHaveText(/^Unlock/);
  await lock.click();

  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await open();
    await menu.getByTestId('menu-item-ui.copyAsText').click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('Test');
  }

  await open();
  await menu.getByTestId('menu-item-core.text.unbind').click();
  const texts = () =>
    page.evaluate(() =>
      window.__defaultEditor.editor.elements
        .query()
        .filter((element) => element.type === 'core.text')
        .map((element) => (element.props as { text: string }).text),
    );
  expect(await texts()).toEqual(['Test']);
  expect((await elementOf(page, id))?.label).toBeUndefined();

  await open();
  await expect(menu.getByTestId('menu-item-core.text.unbind')).toHaveCount(0);
  await menu.getByTestId('menu-item-core.frame.wrap').click();
  const [frameId] = await page.evaluate(() => window.__defaultEditor.editor.selection.get());
  expect((await elementOf(page, frameId ?? ''))?.type).toBe('core.frame');
  expect((await elementOf(page, id))?.frameId).toBe(frameId);

  // The wrapping frame's left border, 16px outside the rectangle.
  const openFrame = async () => {
    await page.mouse.click(origin.x + 284, origin.y + 240, { button: 'right' });
    await expect(menu).toBeVisible();
  };
  await openFrame();
  await expect(menu.getByTestId('menu-item-core.frame.wrap')).toHaveCount(0);
  await menu.getByTestId('menu-item-core.frame.selectChildren').click();
  expect(await page.evaluate(() => window.__defaultEditor.editor.selection.get())).toContain(id);

  await page.evaluate(
    (frame) => window.__defaultEditor.editor.selection.set([frame as never]),
    frameId,
  );
  await openFrame();
  await menu.getByTestId('menu-item-core.frame.removeChildren').click();
  expect((await elementOf(page, id))?.frameId).toBeUndefined();
});

test('export dialog downloads PNG and SVG', async ({ page }) => {
  await createElement(page, { type: 'core.rectangle', x: 300, y: 200, w: 120, h: 80 });
  await editorA(page).getByTestId('main-menu').click();
  await page.getByTestId('menu-item-exportImage').click();
  const dialog = page.getByTestId('export-dialog');
  await expect(dialog.getByTestId('export-preview')).toBeVisible();
  const [png] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByTestId('export-png').click(),
  ]);
  expect(png.suggestedFilename()).toBe('canvas.png');
  const bytes = await readFile((await png.path()) ?? '');
  expect([...bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  await dialog.getByTestId('export-name').fill('my-drawing');
  // Follows the light editor theme until switched.
  await expect(dialog.getByTestId('export-dark')).not.toBeChecked();
  await dialog.getByTestId('export-dark').click();
  await expect(dialog.getByTestId('export-dark')).toBeChecked();
  await dialog.getByTestId('export-scale').getByRole('radio', { name: '2×' }).click();
  await expect(dialog.getByTestId('export-size')).toContainText('px');
  const [svg] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByTestId('export-svg').click(),
  ]);
  expect(svg.suggestedFilename()).toBe('my-drawing.svg');
  expect((await readFile((await svg.path()) ?? '')).toString()).toContain(
    'style="filter: invert(93%) hue-rotate(180deg)"',
  );
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('export dialog copies the image to the clipboard', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium grants clipboard read access.');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await createElement(page, { type: 'core.rectangle', x: 300, y: 200, w: 120, h: 80 });
  await editorA(page).getByTestId('main-menu').click();
  await page.getByTestId('menu-item-exportImage').click();
  await page.getByTestId('export-dialog').getByTestId('export-copy').click();
  await expect
    .poll(() =>
      page.evaluate(async () => (await navigator.clipboard.read()).flatMap((item) => item.types)),
    )
    .toContain('image/png');
});

test('save and open a document file', async ({ page }) => {
  await page.evaluate(async () => {
    const editor = window.__defaultEditor.editor;
    const assetId = await editor.assets.addUrl(
      new URL('/samples/quadrants.png', location.href).href,
    );
    editor.elements.create({
      type: 'core.image',
      x: 300,
      y: 200,
      w: 64,
      h: 64,
      props: { assetId, naturalWidth: 64, naturalHeight: 64 },
    } as never);
  });
  await editorA(page).getByTestId('main-menu').click();
  const [saved] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('menu-item-save').click(),
  ]);
  expect(saved.suggestedFilename()).toBe('canvas.drawback');
  const json = await readFile((await saved.path()) ?? '');
  expect(Object.keys(JSON.parse(json.toString()).assets)).toHaveLength(1);
  await page.evaluate(() => {
    const editor = window.__defaultEditor.editor;
    editor.transform.delete(editor.elements.query().map((element) => element.id));
  });
  await editorA(page)
    .getByTestId('open-file')
    .setInputFiles({ name: 'canvas.drawback', mimeType: '', buffer: json });
  await expect
    .poll(() => page.evaluate(() => window.__defaultEditor.editor.elements.query().length))
    .toBe(1);
  // Opening replaces the drawing, so it asks first.
  const messages: string[] = [];
  page.once('dialog', (dialog) => {
    messages.push(dialog.message());
    void dialog.dismiss();
  });
  const empty = {
    type: 'excalidraw',
    elements: [],
  };
  await editorA(page)
    .getByTestId('open-file')
    .setInputFiles({
      name: 'other.excalidraw',
      mimeType: '',
      buffer: Buffer.from(JSON.stringify(empty)),
    });
  await expect.poll(() => messages).toEqual([expect.stringContaining('other.excalidraw')]);
  expect(await page.evaluate(() => window.__defaultEditor.editor.elements.query().length)).toBe(1);
  page.once('dialog', (dialog) => void dialog.accept());
  await editorA(page)
    .getByTestId('open-file')
    .setInputFiles({
      name: 'broken.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"format":"nope"}'),
    });
  await expect(page.getByTestId('ui-error')).toContainText('Could not open the file');
});

test('reset clears locked shapes and extra layers', async ({ page }) => {
  await page.evaluate(() => {
    const { editor } = window.__defaultEditor;
    const outer = editor.layers.create({ name: 'Outer' });
    const layerId = editor.layers.create({ name: 'Inner', parentId: outer });
    editor.elements.create({
      type: 'core.rectangle',
      layerId,
      x: 300,
      y: 200,
      w: 120,
      h: 80,
      locked: true,
    });
  });
  page.once('dialog', (dialog) => void dialog.accept());
  await editorA(page).getByTestId('main-menu').click();
  await page.getByTestId('menu-item-reset').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { editor } = window.__defaultEditor;
        return {
          elements: editor.elements.query({ includeHidden: true }).length,
          layers: editor.layers.list().map((layer) => layer.name),
        };
      }),
    )
    .toEqual({ elements: 0, layers: ['Layer 1'] });
});

test('opens Excalidraw files', async ({ page }) => {
  const file = {
    type: 'excalidraw',
    elements: [{ id: 'a', type: 'diamond', x: 10, y: 20, width: 100, height: 60 }],
  };
  await editorA(page)
    .getByTestId('open-file')
    .setInputFiles({
      name: 'drawing.excalidraw',
      mimeType: '',
      buffer: Buffer.from(JSON.stringify(file)),
    });
  await expect
    .poll(() =>
      page.evaluate(() => window.__defaultEditor.editor.elements.query().map(({ type }) => type)),
    )
    .toEqual(['core.diamond']);
});

/** Opens a drawing with one arrow that ends inside both shapes and one that stops at their edges. */
async function openAttachedArrows(page: Page): Promise<void> {
  const shape = { width: 120, height: 100, roughness: 0, fillStyle: 'solid' };
  const arrow = { type: 'arrow', roughness: 0, endArrowhead: 'arrow' };
  const end = (elementId: string, mode: string, y: number) => ({
    elementId,
    mode,
    fixedPoint: [0.5, y],
  });
  const file = {
    type: 'excalidraw',
    elements: [
      { ...shape, id: 'box', type: 'rectangle', x: 320, y: 200, backgroundColor: '#a5d8ff' },
      { ...shape, id: 'round', type: 'ellipse', x: 560, y: 200, backgroundColor: '#ffc9c9' },
      {
        ...arrow,
        id: 'inside',
        x: 380,
        y: 225,
        points: [
          [0, 0],
          [240, 0],
        ],
        startBinding: end('box', 'inside', 0.25),
        endBinding: end('round', 'inside', 0.25),
      },
      {
        ...arrow,
        id: 'edge',
        x: 444,
        y: 250,
        points: [
          [0, 0],
          [112, 0],
        ],
        startBinding: end('box', 'orbit', 0.5),
        endBinding: end('round', 'orbit', 0.5),
      },
    ],
  };
  await editorA(page)
    .getByTestId('open-file')
    .setInputFiles({
      name: 'drawing.excalidraw',
      mimeType: '',
      buffer: Buffer.from(JSON.stringify(file)),
    });
  await expect
    .poll(() => page.evaluate(() => window.__defaultEditor.editor.elements.query().length))
    .toBe(4);
  await page.evaluate(() => window.__defaultEditor.editor.viewport.set({ x: 0, y: 0, zoom: 1 }));
}

test('arrows in opened Excalidraw files follow the shapes they end inside', async ({ page }) => {
  await openAttachedArrows(page);
  const ends = (id: string) =>
    page.evaluate((arrowId) => {
      const resolved = window.__defaultEditor.editor.bindings.resolve(arrowId as never);

      if (resolved === undefined) {
        throw new Error(`Arrow ${arrowId} has no resolved ends.`);
      }

      const { start, end } = resolved;
      return [start.x, start.y, end.x, end.y].map(Math.round);
    }, id);
  expect(await ends('inside')).toEqual([380, 225, 620, 225]);

  const origin = await canvasOrigin(page);
  await page.mouse.move(origin.x + 340, origin.y + 280);
  await page.mouse.down();
  await page.mouse.move(origin.x + 340, origin.y + 330, { steps: 4 });
  await page.mouse.move(origin.x + 340, origin.y + 380, { steps: 4 });
  await page.mouse.up();

  await expect.poll(() => ends('inside')).toEqual([380, 325, 620, 225]);
  // The other arrow still starts outside the box, which now spans 320–440 × 300–400.
  const [x = 0, y = 0] = await ends('edge');
  expect(x > 440 || y < 300).toBe(true);

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => ends('inside')).toEqual([380, 225, 620, 225]);
});

test(
  'matches the attached arrows visual baselines',
  { tag: '@visual' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'Baselines are recorded in Chromium.');
    await openAttachedArrows(page);
    const origin = await canvasOrigin(page);
    // Only the drawing: the surrounding UI depends on the system's fonts.
    const clip = { x: origin.x + 300, y: origin.y + 180, width: 400, height: 240 };
    await page.mouse.move(0, 0);
    await expect(page).toHaveScreenshot('attached-arrows-opened.png', { clip });
    await page.evaluate(() =>
      window.__defaultEditor.editor.elements.update('box' as never, { y: 300 }),
    );
    await expect(page).toHaveScreenshot('attached-arrows-moved.png', { clip });
  },
);

test('shortcut reference lists tools and commands and filters', async ({ page }) => {
  await editorA(page).getByTestId('main-menu').click();
  await page.getByTestId('menu-item-shortcuts').click();
  const dialog = page.getByTestId('shortcuts-dialog');
  await expect(dialog.getByText('Rectangle', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Undo', { exact: true })).toBeVisible();
  const size = await dialog.boundingBox();
  await dialog.getByTestId('shortcuts-search').fill('zen');
  await expect(dialog.getByText('Zen mode')).toBeVisible();
  await expect(dialog.getByText('Undo', { exact: true })).toHaveCount(0);
  expect(await dialog.boundingBox()).toEqual(size);
  await dialog.getByTestId('shortcuts-search').fill('');
  await expect(dialog.getByText('Undo', { exact: true })).toBeVisible();
  expect(await dialog.boundingBox()).toEqual(size);

  const search = dialog.getByTestId('shortcuts-search');
  const place = await search.boundingBox();
  const last = dialog.locator('dt').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await expect(dialog.getByText('Rectangle', { exact: true })).not.toBeInViewport();
  expect(await search.boundingBox()).toEqual(place);
});

test('command categories are sections of the shortcut reference', async ({ page }) => {
  await page.evaluate(() => {
    const { editor } = window.__defaultEditor;
    const commands = [
      ['app.roll', 'Roll dice', 'Dice', 'Alt+1'],
      ['app.reroll', 'Reroll', 'Dice', 'Alt+2'],
      ['app.next', 'Next turn', 'Combat', 'Alt+3'],
      ['app.ping', 'Ping', undefined, 'Alt+4'],
    ] as const;

    for (const [id, label, category, shortcut] of commands) {
      editor.commands.register({
        id,
        label,
        ...(category === undefined ? {} : { category }),
        run: () => undefined,
      });
      editor.input.keymap.bind(shortcut, id);
    }
  });
  await editorA(page).getByTestId('main-menu').click();
  await page.getByTestId('menu-item-shortcuts').click();
  const section = (title: string) =>
    page
      .getByTestId('shortcuts-dialog')
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: title, exact: true }) })
      .locator('dt');
  await expect(section('Dice')).toHaveText(['Roll dice', 'Reroll']);
  await expect(section('Combat')).toHaveText(['Next turn']);
  await expect(section('Other')).toHaveText(['Ping']);
});

test('canvas settings in the main menu change grid and background', async ({ page }) => {
  await editorA(page).getByTestId('main-menu').click();
  const dialog = page.getByTestId('main-menu-popover');
  await dialog.getByTestId('grid-type').locator('[data-value="hex-flat"]').click();
  expect(await page.evaluate(() => window.__defaultEditor.editor.grid.get().type)).toBe('hex-flat');
  await dialog.getByTestId('grid-size').fill('32');
  expect(await page.evaluate(() => window.__defaultEditor.editor.grid.get().size)).toBe(32);
  const placement = dialog.getByTestId('grid-placement');
  await expect(placement.locator('[data-value="background"]')).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await placement.locator('[data-value="overlay"]').click();
  expect(await page.evaluate(() => window.__defaultEditor.editor.grid.get().placement)).toBe(
    'overlay',
  );
  await dialog.getByTestId('grid-opacity').fill('40');
  expect(await page.evaluate(() => window.__defaultEditor.editor.grid.get().opacity)).toBe(0.4);
  await dialog.getByTestId('canvas-background').locator('[data-value="#fffce8"]').click();
  expect(await page.evaluate(() => window.__defaultEditor.editor.document.background())).toBe(
    '#fffce8',
  );
  await dialog.getByTestId('grid-color').locator('[data-value="#343a40"]').click();
  expect(await page.evaluate(() => window.__defaultEditor.editor.grid.get().color)).toBe('#343a40');
});

test('the placement switch is hidden while the host places the grid above a layer', async ({
  page,
}) => {
  await page.evaluate(() => {
    const { editor } = window.__defaultEditor;
    const map = editor.layers.create({ name: 'Map' });
    editor.grid.set({ type: 'square', placement: { aboveLayer: map } });
  });
  await editorA(page).getByTestId('main-menu').click();
  const popover = page.getByTestId('main-menu-popover');
  await expect(popover.getByTestId('grid-size')).toBeVisible();
  await expect(popover.getByTestId('grid-placement')).toHaveCount(0);

  await page.evaluate(() => window.__defaultEditor.editor.grid.set({ placement: 'overlay' }));
  await expect(
    popover.getByTestId('grid-placement').locator('[data-value="overlay"]'),
  ).toHaveAttribute('aria-checked', 'true');
});

test('a host can offer its own grid placements, including above a layer', async ({ page }) => {
  await page.getByTestId('toggle-second').click();
  const base = await page.evaluate(() => {
    const { secondEditor } = window.__defaultEditor;
    secondEditor.grid.set({ type: 'square', placement: 'background' });
    return secondEditor.layers.list()[0]?.id;
  });
  await page.locator('[data-testid="editor-b"]').getByTestId('main-menu').click();
  const placement = page.getByTestId('main-menu-popover').getByTestId('grid-placement');
  await expect(placement).toHaveValue('0');

  await placement.selectOption('1');
  expect(
    await page.evaluate(() => window.__defaultEditor.secondEditor.grid.get().placement),
  ).toEqual({ aboveLayer: base });

  await page.evaluate(() =>
    window.__defaultEditor.secondEditor.grid.set({ placement: { aboveLayer: 'gone' as never } }),
  );
  await expect(placement).toHaveValue('-1');
});

test('toolbar overflow menu holds image and laser tools', async ({ page }) => {
  const toolbar = editorA(page).getByTestId('toolbar');
  await expect(toolbar.getByTestId('tool-core.laser')).toHaveCount(0);
  await expect(toolbar.getByTestId('tool-core.image')).toHaveCount(0);
  await toolbar.getByTestId('tool-overflow').click();
  const menu = page.getByTestId('tool-overflow-menu');
  await expect(menu.getByTestId('menu-item-core.image')).toBeVisible();
  await menu.getByTestId('menu-item-core.laser').click();
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => window.__defaultEditor.editor.tools.active())).toBe(
    'core.laser',
  );
  await expect(toolbar.getByTestId('tool-overflow')).toHaveAttribute('aria-pressed', 'true');
});

test('a color picker opened from the main menu keeps the menu open', async ({ page }) => {
  await editorA(page).getByTestId('main-menu').click();
  const menu = page.getByTestId('main-menu-popover');
  await menu.getByTestId('canvas-background').getByTestId('color-picker-toggle').click();
  await page.getByTestId('color-picker').click({ position: { x: 10, y: 10 } });
  await expect(menu).toBeVisible();
});

test('language picker switches the UI to German', async ({ page }) => {
  await editorA(page).getByTestId('main-menu').click();
  await page.getByTestId('main-menu-popover').getByTestId('language').selectOption('de');
  await expect(page.getByTestId('menu-item-shortcuts')).toContainText('Tastenkürzel');
  await expect(editorA(page).getByTestId('help')).toHaveAttribute('aria-label', 'Tastenkürzel');
});

test('help button opens the shortcut reference', async ({ page }) => {
  await editorA(page).getByTestId('help').click();
  await expect(page.getByTestId('shortcuts-dialog')).toBeVisible();
});

test('the grid step accepts 1 (no major lines)', async ({ page }) => {
  await page.evaluate(() =>
    window.__defaultEditor.editor.grid.set({ type: 'square', majorEvery: 5 }),
  );
  await editorA(page).getByTestId('main-menu').click();
  const field = page.getByTestId('main-menu-popover').getByLabel('Major lines every');
  await field.fill('1');
  expect(await page.evaluate(() => window.__defaultEditor.editor.grid.get().majorEvery)).toBe(1);
});

test('separators keep their height when the context menu scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 360 });
  await createElement(page, {
    type: 'core.rectangle',
    x: 300,
    y: 150,
    w: 120,
    h: 80,
    style: { fillStyle: 'solid', fillColor: '#a5d8ff' },
  });
  const origin = await canvasOrigin(page);
  await page.mouse.click(origin.x + 360, origin.y + 190, { button: 'right' });
  const menu = page.getByTestId('context-menu');
  await expect(menu).toBeVisible();
  const [overflowing, heights] = await menu.evaluate((element) => [
    element.scrollHeight > element.clientHeight,
    [...element.querySelectorAll('.db-separator')].map(
      (separator) => separator.getBoundingClientRect().height,
    ),
  ]);
  expect(overflowing).toBe(true);
  expect(heights.length).toBeGreaterThan(0);
  expect(heights.every((height) => height === 1)).toBe(true);
});
