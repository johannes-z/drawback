import { expect, test } from './fixtures.js';
import {
  boxOf,
  canvasOrigin,
  createElement,
  editorA,
  elementOf,
  openEditor,
  scenePixel,
  select,
} from './ui-helpers.js';

test.beforeEach(async ({ page }) => {
  await openEditor(page);
});

test.describe('toolbar', () => {
  test('tooltips list every shortcut; the hint shows the first', async ({ page }) => {
    const rectangle = editorA(page).getByTestId('tool-core.rectangle');
    await expect(rectangle).toHaveAttribute('title', 'Rectangle — R or 2');
    await expect(rectangle.locator('.db-tool-key')).toHaveText('R');
    // A single shortcut stays as it was.
    await expect(editorA(page).getByTestId('tool-core.hand')).toHaveAttribute(
      'title',
      'Hand (panning) — H',
    );
  });

  test('activates tools by click and shortcut and draws with them', async ({ page }) => {
    const toolbar = editorA(page).getByTestId('toolbar');
    await expect(toolbar).toHaveAttribute('role', 'toolbar');
    await toolbar.getByTestId('tool-core.rectangle').click();
    await expect(toolbar.getByTestId('tool-core.rectangle')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const origin = await canvasOrigin(page);
    await page.mouse.move(origin.x + 400, origin.y + 300);
    await page.mouse.down();
    await page.mouse.move(origin.x + 520, origin.y + 380, { steps: 4 });
    await page.mouse.up();
    const rectangles = await page.evaluate(
      () => window.__defaultEditor.editor.elements.query({ type: 'core.rectangle' }).length,
    );
    expect(rectangles).toBe(1);
    await expect(toolbar.getByTestId('tool-core.select')).toHaveAttribute('aria-pressed', 'true');

    await page.keyboard.press('o');
    await expect(toolbar.getByTestId('tool-core.ellipse')).toHaveAttribute('aria-pressed', 'true');
    await toolbar.getByTestId('tool-lock').click();
    await expect(toolbar.getByTestId('tool-lock')).toHaveAttribute('aria-pressed', 'true');
  });

  test('view mode pans without a toolbar and brings back the tool used before', async ({
    page,
  }) => {
    const tool = () => page.evaluate(() => window.__defaultEditor.editor.tools.active());
    const id = await createElement(page, { type: 'core.rectangle', x: 300, y: 200, w: 100, h: 80 });
    await select(page, [id]);
    await expect(editorA(page).getByTestId('properties-panel')).toBeVisible();
    await editorA(page).getByTestId('tool-core.ellipse').click();
    const layers = editorA(page).getByTestId('layers-toggle');
    const place = await layers.boundingBox();
    await page.keyboard.press('Alt+r');
    expect(await tool()).toBe('core.hand');
    await expect(editorA(page).getByTestId('toolbar')).toHaveCount(0);
    expect(await layers.boundingBox()).toEqual(place);
    await expect(editorA(page).getByTestId('properties-panel')).toHaveCount(0);
    await expect(editorA(page).getByTestId('undo-redo')).toHaveCount(0);
    await page.keyboard.press('Alt+r');
    expect(await tool()).toBe('core.ellipse');
    await expect(editorA(page).getByTestId('toolbar')).toBeVisible();
  });

  test('zen mode leaves only the icons of the toolbar', async ({ page }) => {
    const toolbar = editorA(page).getByTestId('toolbar');
    const hint = toolbar.getByTestId('tool-core.rectangle').locator('.db-tool-key');
    await expect(hint).toBeVisible();
    await editorA(page).getByTestId('canvas-root').focus();
    await page.keyboard.press('Alt+z');
    await expect(hint).toBeHidden();
    await expect(toolbar).toHaveCSS('box-shadow', 'none');
    await expect(toolbar).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await page.keyboard.press('Alt+z');
    await expect(hint).toBeVisible();
  });

  test('registered toolbar items render among the tools', async ({ page }) => {
    await editorA(page).getByTestId('tool-example-pin').click();
    const pins = await page.evaluate(
      () => window.__defaultEditor.editor.elements.query({ type: 'example.pin' }).length,
    );
    expect(pins).toBe(1);
  });
});

test.describe('properties panel', () => {
  test('applies styles to the selection and shows mixed values', async ({ page }) => {
    const a = await createElement(page, {
      type: 'core.rectangle',
      x: 300,
      y: 200,
      w: 120,
      h: 80,
      style: { fillStyle: 'solid', fillColor: '#ffffff' },
    });
    const b = await createElement(page, {
      type: 'core.ellipse',
      x: 500,
      y: 200,
      w: 120,
      h: 80,
      style: { fillStyle: 'solid', fillColor: '#a5d8ff' },
    });
    await select(page, [a]);
    const panel = editorA(page).getByTestId('properties-panel');
    await panel.getByTestId('fill-color').locator('[data-value="#ffc9c9"]').click();
    expect((await elementOf(page, a))?.style).toMatchObject({ fillColor: '#ffc9c9' });
    expect(await scenePixel(page, 360, 240)).toEqual([255, 201, 201]);

    await panel.getByTestId('stroke-width').locator('[data-value="4"]').click();
    expect((await elementOf(page, a))?.style).toMatchObject({ strokeWidth: 4 });
    await expect(panel.getByTestId('font-family')).toHaveCount(0);

    await select(page, [a, b]);
    await expect(panel.getByTestId('fill-color').locator('[aria-checked="true"]')).toHaveCount(0);
    await expect(panel.getByText('2 elements selected')).toBeVisible();
    await panel.getByTestId('stroke-color').locator('[data-value="#e03131"]').click();
    expect((await elementOf(page, b))?.style).toMatchObject({ strokeColor: '#e03131' });
  });

  test('position and size fields edit the selection in place', async ({ page }) => {
    const id = await createElement(page, { type: 'core.rectangle', x: 300, y: 200, w: 120, h: 80 });
    await select(page, [id]);
    const panel = editorA(page).getByTestId('properties-panel');
    const x = panel.getByTestId('geometry-x');
    await expect(x).toHaveValue('300');
    await expect(panel.getByTestId('geometry-angle')).toHaveValue('0');

    await x.fill('340');
    await x.press('Enter');
    expect(await elementOf(page, id)).toMatchObject({ x: 340, y: 200 });

    const width = panel.getByTestId('geometry-w');
    await width.fill('200');
    await width.press('Tab');
    expect(await elementOf(page, id)).toMatchObject({ x: 340, w: 200, h: 80 });

    await width.press('Shift+ArrowUp');
    await expect(width).toHaveValue('210');

    // Escape drops a typed value.
    const height = panel.getByTestId('geometry-h');
    await height.fill('5');
    await height.press('Escape');
    await expect(height).toHaveValue('80');

    // The wheel changes a focused field by 1 per notch and leaves unfocused ones alone.
    const y = panel.getByTestId('geometry-y');
    await y.scrollIntoViewIfNeeded();
    const yBox = await boxOf(y);
    await page.mouse.move(yBox.x + yBox.width / 2, yBox.y + yBox.height / 2);
    await page.mouse.wheel(0, 100);
    await expect(y).toHaveValue('200');
    await y.focus();
    // The unfocused wheel may have scrolled the panel: point at the field again.
    await y.scrollIntoViewIfNeeded();
    const focusedBox = await boxOf(y);
    await page.mouse.move(
      focusedBox.x + focusedBox.width / 2,
      focusedBox.y + focusedBox.height / 2,
    );
    // Slow runs must not split the wheel steps into several undo steps.
    await page.evaluate(() => window.__defaultEditor.editor.history.setMergeWindow(60_000));
    await page.mouse.wheel(0, -100);
    await page.mouse.wheel(0, -100);
    await expect(y).toHaveValue('202');
    await page.mouse.wheel(0, 100);
    await expect(y).toHaveValue('201');
    expect(await elementOf(page, id)).toMatchObject({ y: 201 });
    await page.evaluate(() => window.__defaultEditor.editor.history.undo());
    await expect(y).toHaveValue('200');

    // Dragging a label changes the value as one undo step.
    const glyph = panel
      .locator('.db-geometry-field')
      .filter({ has: page.getByTestId('geometry-x') })
      .locator('.db-geometry-glyph');
    await glyph.scrollIntoViewIfNeeded();
    const box = await boxOf(glyph);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect(x).toHaveValue('360');
    await page.evaluate(() => window.__defaultEditor.editor.history.undo());
    await expect(x).toHaveValue('340');

    // Shift+drag snaps the angle to 15° steps.
    const angle = panel
      .locator('.db-geometry-field')
      .filter({ has: page.getByTestId('geometry-angle') })
      .locator('.db-geometry-glyph');
    await angle.scrollIntoViewIfNeeded();
    const angleBox = await boxOf(angle);
    await page.mouse.move(angleBox.x + angleBox.width / 2, angleBox.y + angleBox.height / 2);
    await page.mouse.down();
    await page.keyboard.down('Shift');
    await page.mouse.move(angleBox.x + angleBox.width / 2 + 37, angleBox.y + angleBox.height / 2, {
      steps: 5,
    });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await expect(panel.getByTestId('geometry-angle')).toHaveValue('30');
    await page.evaluate(() => window.__defaultEditor.editor.history.undo());
    await expect(panel.getByTestId('geometry-angle')).toHaveValue('0');

    // Two elements show their bounds and no angle.
    const other = await createElement(page, { type: 'core.ellipse', x: 600, y: 300, w: 50, h: 50 });
    await select(page, [id, other]);
    await expect(width).toHaveValue('310');
    await expect(panel.getByTestId('geometry-angle')).toHaveCount(0);
  });

  test('color picker: grid hotkeys, Shift+1–5 shades, hex code', async ({ page }) => {
    const id = await createElement(page, {
      type: 'core.rectangle',
      x: 300,
      y: 200,
      w: 120,
      h: 80,
      style: { fillStyle: 'solid', fillColor: '#ffffff' },
    });
    await select(page, [id]);
    const panel = editorA(page).getByTestId('properties-panel');
    const style = async () => (await elementOf(page, id))?.style;
    const picker = page.getByTestId('color-picker');

    // Stroke: letters pick a family at the darkest shade, Shift+digit picks a shade.
    await panel.getByTestId('stroke-color').getByTestId('color-picker-toggle').click();
    await expect(picker).toBeVisible();
    await page.keyboard.press('a');
    await expect.poll(async () => (await style())?.strokeColor).toBe('#0c8599');
    await expect(picker.getByTestId('color-cyan')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Shift+Digit2');
    await expect.poll(async () => (await style())?.strokeColor).toBe('#99e9f2');
    await expect(picker.getByTestId('color-shade-2')).toHaveAttribute('aria-checked', 'true');
    // Another family keeps the chosen shade.
    await page.keyboard.press('s');
    await expect.poll(async () => (await style())?.strokeColor).toBe('#a5d8ff');

    // White, black and transparent have no shades.
    await page.keyboard.press('w');
    await expect(picker.getByTestId('color-no-shades')).toHaveText(
      'No shades available for this color',
    );

    // Hex code input.
    const hex = picker.getByTestId('color-hex');
    await expect(hex).toHaveValue('ffffff');
    await hex.fill('ff0000');
    await expect.poll(async () => (await style())?.strokeColor).toBe('#ff0000');
    // With an alpha channel too.
    await hex.fill('#ff000080');
    await expect.poll(async () => (await style())?.strokeColor).toBe('#ff000080');
    await expect(hex).toHaveValue('ff000080');
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);

    // The pipette uses the browser's EyeDropper (stubbed here: it cannot be driven by tests).
    await page.evaluate(() => {
      Reflect.set(
        window,
        'EyeDropper',
        class {
          open(): Promise<{ sRGBHex: string }> {
            return Promise.resolve({ sRGBHex: '#123456' });
          }
        },
      );
    });
    await panel.getByTestId('stroke-color').getByTestId('color-picker-toggle').click();
    await picker.getByTestId('color-eyedropper').click();
    await expect.poll(async () => (await style())?.strokeColor).toBe('#123456');
    await page.keyboard.press('Escape');

    // Background: the grid offers light shades.
    await panel.getByTestId('fill-color').getByTestId('color-picker-toggle').click();
    await page.keyboard.press('s');
    await expect.poll(async () => (await style())?.fillColor).toBe('#a5d8ff');
  });

  test('actions: group, lock, order and delete', async ({ page }) => {
    const a = await createElement(page, { type: 'core.rectangle', x: 300, y: 200, w: 100, h: 80 });
    const b = await createElement(page, { type: 'core.rectangle', x: 450, y: 200, w: 100, h: 80 });
    await select(page, [a, b]);
    const panel = editorA(page).getByTestId('properties-panel');
    await panel.getByTestId('action-core.group').click();
    expect((await elementOf(page, a))?.groupId).toBeDefined();
    await panel.getByTestId('action-core.lock.toggle').click();
    expect((await elementOf(page, a))?.locked).toBe(true);
    await panel.getByTestId('action-core.lock.toggle').click();
    await panel.getByTestId('action-core.ungroup').click();
    await select(page, [a]);
    await panel.getByTestId('action-core.bringToFront').click();
    const order = await page.evaluate(() =>
      window.__defaultEditor.editor.elements.inRenderOrder().map((element) => element.id),
    );
    expect(order.at(-1)).toBe(a);
    await panel.getByTestId('action-core.delete').click();
    expect(await elementOf(page, a)).toBeUndefined();
  });

  test('custom property editors edit their element type', async ({ page }) => {
    const id = await createElement(page, {
      type: 'example.card',
      x: 300,
      y: 200,
      w: 160,
      h: 60,
      props: { label: 'Old' },
    });
    await select(page, [id]);
    const input = editorA(page).getByTestId('card-label');
    await input.fill('Initiative');
    expect((await elementOf(page, id))?.props).toMatchObject({ label: 'Initiative' });
    await expect(editorA(page).getByTestId('card-view')).toHaveAttribute('data-host', 'editor-app');
  });

  test('drawing tool defaults are edited without a selection', async ({ page }) => {
    await editorA(page).getByTestId('tool-core.rectangle').click();
    const panel = editorA(page).getByTestId('properties-panel');
    await panel.getByTestId('stroke-style').locator('[data-value="dashed"]').click();
    const defaults = await page.evaluate(
      () => window.__defaultEditor.editor.styles.defaults({ tool: 'core.rectangle' }).strokeStyle,
    );
    expect(defaults).toBe('dashed');
  });
});

test.describe('navigation', () => {
  test('zoom controls, minimap and scroll back to content', async ({ page }) => {
    await createElement(page, { type: 'core.rectangle', x: 300, y: 200, w: 100, h: 80 });
    const zoom = () => page.evaluate(() => window.__defaultEditor.editor.viewport.get().zoom);
    await editorA(page).getByTestId('zoom-menu').click();
    await page.getByTestId('menu-item-zoom-in').click();
    await expect.poll(zoom).toBeGreaterThan(1);
    await expect(editorA(page).getByTestId('zoom-menu')).not.toHaveText('100%');
    await expect(page.getByTestId('zoom-menu-popover')).toHaveCount(0);
    await editorA(page).getByTestId('zoom-menu').click();
    await expect(page.getByTestId('menu-item-zoom-selection')).toBeDisabled();
    await page.getByTestId('menu-item-zoom-reset').click();
    await expect.poll(zoom).toBe(1);
    await editorA(page).getByTestId('canvas-root').focus();
    await page.keyboard.press('Control+=');
    await expect.poll(zoom).toBeGreaterThan(1);
    await page.keyboard.press('Shift+0');
    await expect.poll(zoom).toBe(1);

    await page.evaluate(() =>
      window.__defaultEditor.editor.viewport.set({ x: 50_000, y: 50_000, zoom: 0.5 }),
    );
    await expect(editorA(page).getByTestId('scroll-to-content')).toBeVisible();
    await editorA(page).getByTestId('scroll-to-content').click();
    await expect
      .poll(() => page.evaluate(() => window.__defaultEditor.editor.viewport.isContentVisible()))
      .toBe(true);
    await expect(editorA(page).getByTestId('scroll-to-content')).toHaveCount(0);
    await expect.poll(zoom).toBe(1);
    const centered = await page.evaluate(() => {
      const bounds = window.__defaultEditor.editor.viewport.visibleBounds();
      return { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
    });
    expect(centered.x).toBeCloseTo(350, 0);
    expect(centered.y).toBeCloseTo(240, 0);

    const before = await page.evaluate(() => window.__defaultEditor.editor.viewport.get());
    await editorA(page).getByTestId('minimap-toggle').click();
    const minimap = editorA(page).getByTestId('minimap');
    const box = await boxOf(minimap);
    await page.mouse.click(box.x + 4, box.y + 4);
    const after = await page.evaluate(() => window.__defaultEditor.editor.viewport.get());
    expect(after.x).not.toBeCloseTo(before.x, 0);
  });

  test('zen mode hides controls until exited', async ({ page }) => {
    const id = await createElement(page, { type: 'core.rectangle', x: 300, y: 200, w: 100, h: 80 });
    await select(page, [id]);
    await expect(editorA(page).getByTestId('zen-toggle')).toHaveCount(0);
    await editorA(page).getByTestId('canvas-root').focus();
    await page.keyboard.press('Alt+z');
    await expect(editorA(page).getByTestId('properties-panel')).toHaveCount(0);
    await expect(editorA(page).getByTestId('minimap-island')).toHaveCount(0);
    await expect(editorA(page).getByTestId('layers-panel')).toHaveCount(0);
    await expect(editorA(page).getByTestId('toolbar')).toBeVisible();
    await expect(editorA(page).getByTestId('zoom-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(editorA(page).getByTestId('layers-toggle')).toBeVisible();

    await page.keyboard.press('Alt+z');
    await expect(editorA(page).getByTestId('zen-exit')).toHaveCSS('box-shadow', 'none');
    await editorA(page).getByTestId('zen-exit').hover();
    await expect(editorA(page).getByTestId('zen-exit')).not.toHaveCSS(
      'background-color',
      'rgba(0, 0, 0, 0)',
    );
    await editorA(page).getByTestId('zen-exit').click();
    await expect(editorA(page).getByTestId('layers-toggle')).toBeVisible();
    await expect(editorA(page).getByTestId('zen-exit')).toHaveCount(0);
  });
});

test.describe('themes and instances', () => {
  test('theme switch, canvas background and token scoping', async ({ page }) => {
    const root = editorA(page).getByTestId('db-editor');
    await expect(root).toHaveAttribute('data-theme', 'light');
    await editorA(page).getByTestId('main-menu').click();
    await page.getByTestId('theme').locator('[data-value="dark"]').click();
    await page.keyboard.press('Escape');
    await expect(root).toHaveAttribute('data-theme', 'dark');
    // Dark mode filters the view (like Excalidraw); the canvas itself still draws white.
    expect(await scenePixel(page, 600, 500)).toEqual([255, 255, 255]);
    await expect(editorA(page).getByTestId('canvas-scene')).toHaveCSS(
      'filter',
      'invert(0.93) hue-rotate(180deg)',
    );
    const leak = await page.evaluate(() => {
      const probe = document.createElement('button');
      probe.className = 'db-icon-button';
      document.body.append(probe);
      const style = getComputedStyle(probe);
      const result = { radius: style.borderRadius, background: style.backgroundColor };
      probe.remove();
      return result;
    });
    expect(leak.radius).not.toBe('6px');
    await page.evaluate(() => window.__defaultEditor.editor.document.setBackground('#ffec99'));
    expect(await scenePixel(page, 600, 500)).toEqual([255, 236, 153]);
  });

  test('two editors on one page stay independent', async ({ page }) => {
    // Wide enough that each half keeps the regular layout (ellipse in the toolbar row).
    await page.setViewportSize({ width: 1600, height: 800 });
    await editorA(page).getByTestId('toggle-second').click();
    const second = page.getByTestId('editor-b');
    await expect(second.getByTestId('db-editor')).toHaveAttribute('data-theme', 'dark');
    await expect(editorA(page).getByTestId('db-editor')).toHaveAttribute('data-theme', 'light');
    await second.getByTestId('tool-core.ellipse').click();
    await expect(second.getByTestId('tool-core.ellipse')).toHaveAttribute('aria-pressed', 'true');
    await expect(editorA(page).getByTestId('tool-core.ellipse')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect(second.getByTestId('minimap-island')).toHaveCount(0);
  });
});

test.describe('accessibility and layout', () => {
  test('labels, roving focus, dialogs restore focus', async ({ page }) => {
    const buttons = editorA(page).getByTestId('toolbar').locator('button');
    const count = await buttons.count();

    for (let index = 0; index < count; index += 1) {
      expect(await buttons.nth(index).getAttribute('aria-label')).toBeTruthy();
    }

    await editorA(page).getByTestId('tool-core.select').focus();
    await page.keyboard.press('ArrowRight');
    const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
    expect(focused).toBe('tool-core.rectangle');

    await editorA(page).getByTestId('canvas-root').focus();
    await page.keyboard.press('Shift+?');
    const dialog = page.getByTestId('shortcuts-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'canvas-root',
    );
  });

  test('a narrow row moves the last tools into the menu instead of wrapping', async ({ page }) => {
    await page.setViewportSize({ width: 680, height: 800 });
    await expect(editorA(page).getByTestId('db-editor')).toHaveAttribute('data-layout', 'regular');
    const toolbar = editorA(page).getByTestId('toolbar');
    // The row settles once the resize observer reports the narrower top row.
    await expect(toolbar.getByTestId('tool-core.eraser')).toHaveCount(0);
    const tops = await toolbar
      .locator('button')
      .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top));
    // One row: a wrapped one would sit a whole button lower, not a fraction of a pixel.
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(8);
    expect(await toolbar.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    const menu = await boxOf(editorA(page).getByTestId('main-menu'));
    expect((await boxOf(toolbar)).x).toBeGreaterThanOrEqual(menu.x + menu.width);

    await toolbar.getByTestId('tool-overflow').click();
    const overflow = page.getByTestId('tool-overflow-menu');
    await expect(overflow.getByTestId('menu-item-core.eraser')).toBeVisible();
    await expect(overflow.getByTestId('menu-item-core.frame')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.setViewportSize({ width: 1200, height: 800 });
    await expect(toolbar.getByTestId('tool-core.eraser')).toBeVisible();
  });

  test('a row too narrow for the fewest tools takes the compact layout until it fits', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    const root = editorA(page).getByTestId('db-editor');
    await expect(root).toHaveAttribute('data-layout', 'regular');
    // A host's wide top-right controls leave the toolbar too little room.
    await editorA(page)
      .locator('.db-top-right')
      .evaluate((side) => {
        const wide = document.createElement('div');
        wide.id = 'wide-host-control';
        wide.style.width = '330px';
        side.append(wide);
      });
    await expect(root).toHaveAttribute('data-layout', 'compact');

    await page.evaluate(() => document.getElementById('wide-host-control')?.remove());
    await page.setViewportSize({ width: 1600, height: 800 });
    await expect(root).toHaveAttribute('data-layout', 'regular');
    await expect(
      editorA(page).getByTestId('toolbar').getByTestId('tool-core.eraser'),
    ).toBeVisible();
  });

  test('narrow containers move the toolbar to the bottom', async ({ page }) => {
    await page.setViewportSize({ width: 520, height: 800 });
    // The layout switches once the editor's resize observer reports the new size.
    await expect(editorA(page).getByTestId('db-editor')).toHaveAttribute('data-layout', 'compact');
    const toolbar = editorA(page).getByTestId('toolbar');
    expect((await boxOf(toolbar)).y).toBeGreaterThan(600);
    expect((await boxOf(editorA(page).getByTestId('undo'))).height).toBeGreaterThanOrEqual(36);
  });
});

test(
  'matches the default editor visual baselines',
  { tag: '@visual' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'Baselines are recorded in Chromium.');
    await page.evaluate(() => {
      const editor = window.__defaultEditor.editor;
      const a = editor.elements.create({
        type: 'core.rectangle',
        x: 320,
        y: 200,
        w: 160,
        h: 100,
        style: { fillStyle: 'hachure', fillColor: '#a5d8ff', strokeColor: '#1971c2' },
      });
      editor.elements.create({ type: 'core.ellipse', x: 540, y: 220, w: 140, h: 90 });
      editor.selection.set([a]);
    });
    await page.mouse.move(0, 0);
    await expect(editorA(page)).toHaveScreenshot('default-editor-light.png', {
      maxDiffPixelRatio: 0.01,
    });
    await editorA(page).getByTestId('main-menu').click();
    await page.getByTestId('theme').locator('[data-value="dark"]').click();
    await page.keyboard.press('Escape');
    await page.mouse.move(0, 0);
    await expect(editorA(page)).toHaveScreenshot('default-editor-dark.png', {
      maxDiffPixelRatio: 0.01,
    });
  },
);
