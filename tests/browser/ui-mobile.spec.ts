import { expect, test, type Locator, type Page } from './fixtures.js';
import { canvasOrigin, createElement, editorA, openEditor, select } from './ui-helpers.js';

const PHONE = { width: 390, height: 844 };
const PHONE_LANDSCAPE = { width: 844, height: 390 };

type Box = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

async function box(locator: Locator): Promise<Box> {
  const value = await locator.boundingBox();

  if (value === null) {
    throw new Error('Element has no layout box.');
  }

  return value;
}

/** Asserts that `locator` lies fully inside the viewport. */
async function expectOnScreen(page: Page, locator: Locator): Promise<void> {
  const rect = await box(locator);
  const viewport = page.viewportSize()!;
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.y).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width).toBeLessThanOrEqual(viewport.width + 0.5);
  expect(rect.y + rect.height).toBeLessThanOrEqual(viewport.height + 0.5);
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

const root = (page: Page) => editorA(page).getByTestId('db-editor');
const toolbar = (page: Page) => editorA(page).getByTestId('toolbar');
const propertiesToggle = (page: Page) => editorA(page).getByTestId('properties-toggle');
const layersToggle = (page: Page) => editorA(page).getByTestId('layers-toggle');
const propertiesPanel = (page: Page) => editorA(page).getByTestId('properties-panel');
const layersPanel = (page: Page) => editorA(page).locator('.db-layers');

async function addRectangle(page: Page): Promise<string> {
  return createElement(page, { type: 'core.rectangle', x: 120, y: 200, w: 120, h: 80 });
}

test.describe('phone portrait', () => {
  test.use({ viewport: PHONE });

  test.beforeEach(async ({ page }) => {
    await openEditor(page);
  });

  test('uses the compact layout with the toolbar docked at the bottom', async ({ page }) => {
    await expect(root(page)).toHaveAttribute('data-layout', 'compact');
    const bar = await box(toolbar(page));
    const viewport = page.viewportSize()!;
    // Docked to the bottom edge, inside the screen.
    expect(viewport.height - (bar.y + bar.height)).toBeLessThan(24);
    await expectOnScreen(page, toolbar(page));
    // Shortcut hints are desktop-only.
    await expect(toolbar(page).locator('.db-tool-key').first()).toBeHidden();
    // Excalidraw-sized buttons: compact, still a comfortable tap target.
    const select = await box(toolbar(page).getByTestId('tool-core.select'));
    expect(select.height).toBe(36);
    expect(select.width).toBe(36);
  });

  test('the layers panel a host opens initially stays closed', async ({ page }) => {
    // The editor app passes initialOpen={['layers']}.
    await expect(layersPanel(page)).toHaveCount(0);
    await expect(layersToggle(page)).toHaveAttribute('aria-pressed', 'false');
  });

  test('only undo and redo stay in the bottom controls', async ({ page }) => {
    await expect(editorA(page).getByTestId('undo')).toBeVisible();
    await expect(editorA(page).getByTestId('redo')).toBeVisible();
    // Zoom (with the minimap), grid and the shortcuts help are not needed on a phone.
    await expect(editorA(page).locator('.db-zoom')).toHaveCount(0);
    await expect(editorA(page).locator('.db-minimap-toggle')).toHaveCount(0);
    await expect(editorA(page).getByTestId('help')).toHaveCount(0);
    await expect(editorA(page).getByTestId('grid-toggle')).toHaveCount(0);
    await expect(editorA(page).locator('.db-bottom-left > *')).toHaveCount(0);
    await expect(editorA(page).locator('.db-bottom-right > *')).toHaveCount(1);
    await expect(editorA(page).locator('.db-bottom-right').getByTestId('undo-redo')).toBeVisible();
  });

  test('undo and redo are subtle and line up with the toolbar', async ({ page }) => {
    const history = editorA(page).getByTestId('undo-redo');
    const style = await history.evaluate((element) => {
      const computed = getComputedStyle(element);
      return { background: computed.backgroundColor, shadow: computed.boxShadow };
    });
    // No island: bare icons over the canvas.
    expect(style.background).toBe('rgba(0, 0, 0, 0)');
    expect(style.shadow).toBe('none');

    // Aligned right: the redo icon sits right above the toolbar's last button.
    const redo = await box(editorA(page).getByTestId('redo'));
    const last = await box(toolbar(page).getByTestId('tool-overflow'));
    expect(Math.abs(redo.x + redo.width - (last.x + last.width))).toBeLessThanOrEqual(1);
    expect(redo.y + redo.height).toBeLessThanOrEqual(last.y);
    expect(last.y - (redo.y + redo.height)).toBeLessThan(32);
    const undo = await box(editorA(page).getByTestId('undo'));
    expect(undo.x).toBeGreaterThan(
      (await box(toolbar(page))).x + (await box(toolbar(page))).width / 2,
    );

    // They still work.
    await createElement(page, { type: 'core.rectangle', x: 0, y: 0, w: 40, h: 40 });
    await editorA(page).getByTestId('undo').click();
    expect(
      await page.evaluate(
        () => window.__defaultEditor!.editor.elements.query({ type: 'core.rectangle' }).length,
      ),
    ).toBe(0);
    await editorA(page).getByTestId('redo').click();
    expect(
      await page.evaluate(
        () => window.__defaultEditor!.editor.elements.query({ type: 'core.rectangle' }).length,
      ),
    ).toBe(1);
  });

  test('every overlay control stays on screen without horizontal overflow', async ({ page }) => {
    const controls = editorA(page)
      .locator('.db-top-left > *, .db-top-right > *, .db-bottom-left > *, .db-bottom-right > *')
      .filter({ visible: true });
    const count = await controls.count();
    expect(count).toBeGreaterThan(3);

    for (let index = 0; index < count; index += 1) {
      await expectOnScreen(page, controls.nth(index));
    }

    // The bottom controls never sit under the toolbar.
    const bar = await box(toolbar(page));

    for (const selector of ['.db-bottom-left > *', '.db-bottom-right > *']) {
      const items = editorA(page).locator(selector).filter({ visible: true });

      for (let index = 0; index < (await items.count()); index += 1) {
        expect(overlaps(await box(items.nth(index)), bar)).toBe(false);
      }
    }

    const overflow = await root(page).evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    );
    expect(overflow).toBe(0);
  });

  test('properties open from the style toggle, not on selection', async ({ page }) => {
    await expect(propertiesToggle(page)).toHaveCount(0);
    const id = await addRectangle(page);
    await select(page, [id]);
    await expect(propertiesToggle(page)).toBeVisible();
    await expect(propertiesPanel(page)).toHaveCount(0);

    await propertiesToggle(page).click();
    await expect(propertiesToggle(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(propertiesPanel(page)).toBeVisible();

    // The sheet spans the screen between the top bar and the bottom controls.
    await expectOnScreen(page, propertiesPanel(page));
    const sheet = await box(propertiesPanel(page));
    expect(sheet.width).toBeGreaterThan(PHONE.width - 40);
    expect(overlaps(sheet, await box(toolbar(page)))).toBe(false);
    expect(overlaps(sheet, await box(editorA(page).locator('.db-bottom-left')))).toBe(false);
    expect(overlaps(sheet, await box(propertiesToggle(page)))).toBe(false);

    // The panel's own content scrolls instead of growing past the sheet.
    const scroll = propertiesPanel(page).locator('.db-scroll').first();
    const scrollBox = await box(scroll);
    expect(scrollBox.y + scrollBox.height).toBeLessThanOrEqual(sheet.y + sheet.height + 0.5);

    await propertiesToggle(page).click();
    await expect(propertiesPanel(page)).toHaveCount(0);
  });

  test('the style toggle is offered while a drawing tool is active', async ({ page }) => {
    await toolbar(page).getByTestId('tool-group-shapes').click();
    await expect(propertiesToggle(page)).toBeVisible();
    await toolbar(page).getByTestId('tool-core.hand').click();
    await expect(propertiesToggle(page)).toHaveCount(0);
  });

  test('properties and layers share the sheet: opening one closes the other', async ({ page }) => {
    await select(page, [await addRectangle(page)]);
    await propertiesToggle(page).click();
    await expect(propertiesPanel(page)).toBeVisible();

    await layersToggle(page).click();
    await expect(layersPanel(page)).toBeVisible();
    await expect(propertiesPanel(page)).toHaveCount(0);
    await expect(propertiesToggle(page)).toHaveAttribute('aria-pressed', 'false');
    await expectOnScreen(page, layersPanel(page));
    expect(overlaps(await box(layersPanel(page)), await box(toolbar(page)))).toBe(false);

    await propertiesToggle(page).click();
    await expect(propertiesPanel(page)).toBeVisible();
    await expect(layersPanel(page)).toHaveCount(0);
  });

  test('a style change from the sheet applies to the selection', async ({ page }) => {
    const id = await addRectangle(page);
    await select(page, [id]);
    await propertiesToggle(page).click();
    const opacity = propertiesPanel(page).getByTestId('opacity');
    await opacity.scrollIntoViewIfNeeded();
    await opacity.fill('50');
    const opacityOf = await page.evaluate(
      (elementId) => window.__defaultEditor!.editor.elements.get(elementId as never)?.opacity,
      id,
    );
    expect(opacityOf).toBeCloseTo(0.5);
  });

  test('the toolbar shows only the essential tools and fits without scrolling', async ({
    page,
  }) => {
    const bar = toolbar(page);
    const buttons = bar.locator('.db-icon-button');
    // Built-in tools in phone order; host toolbar items (the editor app's pin) stay in the row.
    expect(
      await bar
        .locator(
          '[data-testid^="tool-core."], [data-testid^="tool-group-"], [data-testid="tool-overflow"]',
        )
        .evaluateAll((list) => list.map((button) => (button as HTMLElement).dataset['testid'])),
    ).toEqual([
      'tool-core.hand',
      'tool-core.select',
      'tool-core.freedraw',
      'tool-core.eraser',
      'tool-group-shapes',
      'tool-group-linear',
      'tool-overflow',
    ]);
    await expect(bar.getByTestId('tool-example-pin')).toBeVisible();
    // No lock button, group separators or shortcut hints in the single phone row.
    await expect(bar.locator('.db-tool-key')).toHaveCount(0);
    await expect(bar.getByTestId('tool-lock')).toHaveCount(0);
    await expect(bar.locator('.db-separator')).toHaveCount(0);
    expect(await bar.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);

    for (let index = 0; index < (await buttons.count()); index += 1) {
      await expectOnScreen(page, buttons.nth(index));
    }
  });

  test('the other tools are in the overflow menu, which opens upward', async ({ page }) => {
    const bar = toolbar(page);
    const overflow = bar.getByTestId('tool-overflow');
    await overflow.click();
    const menu = editorA(page).getByTestId('tool-overflow-menu');
    await expect(menu).toBeVisible();
    await expectOnScreen(page, menu);
    const menuBox = await box(menu);
    expect(menuBox.y + menuBox.height).toBeLessThanOrEqual((await box(bar)).y + 0.5);

    const labels = await menu.getByRole('menuitem').allTextContents();

    for (const name of ['text', 'image', 'frame', 'laser']) {
      expect(labels.some((label) => label.toLowerCase().includes(name))).toBe(true);
    }

    // Grouped tools are not repeated in the menu.
    for (const name of ['diamond', 'ellipse', 'arrow', 'line']) {
      expect(labels.some((label) => label.toLowerCase().includes(name))).toBe(false);
    }

    // No hotkey hints on a phone.
    await expect(menu.locator('kbd')).toHaveCount(0);

    // Picking one activates it and marks the menu button as holding the active tool.
    await menu.getByRole('menuitem').filter({ hasText: 'Text' }).click();
    await expect(menu).toHaveCount(0);
    expect(await page.evaluate(() => window.__defaultEditor!.editor.tools.active())).toBe(
      'core.text',
    );
    await expect(overflow).toHaveAttribute('aria-pressed', 'true');

    // The tool lock is a desktop feature: neither in the row nor in the menu on phones.
    await overflow.click();
    await expect(menu.getByRole('menuitemcheckbox')).toHaveCount(0);
    await expect(menu.locator('.db-separator')).toHaveCount(0);
    await expect(menu).not.toContainText('Keep selected tool');
  });

  test('tool groups open a popover above the toolbar and remember the last tool', async ({
    page,
  }) => {
    const bar = toolbar(page);
    const shapes = bar.getByTestId('tool-group-shapes');
    const popover = editorA(page).getByTestId('tool-group-shapes-menu');
    const active = () => page.evaluate(() => window.__defaultEditor!.editor.tools.active());

    // A tap activates the group's tool and shows its options.
    await shapes.click();
    expect(await active()).toBe('core.rectangle');
    await expect(shapes).toHaveAttribute('aria-pressed', 'true');
    await expect(popover).toBeVisible();
    await expectOnScreen(page, popover);
    const popoverBox = await box(popover);
    expect(popoverBox.y + popoverBox.height).toBeLessThanOrEqual((await box(bar)).y + 0.5);
    expect(
      await popover
        .locator('.db-icon-button')
        .evaluateAll((list) => list.map((button) => (button as HTMLElement).dataset['testid'])),
    ).toEqual(['tool-core.rectangle', 'tool-core.diamond', 'tool-core.ellipse']);
    await expect(popover.getByTestId('tool-core.rectangle')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Picking another shape activates it, closes the popover and becomes the button's face.
    await popover.getByTestId('tool-core.ellipse').click();
    await expect(popover).toHaveCount(0);
    expect(await active()).toBe('core.ellipse');
    await expect(shapes).toHaveAttribute('aria-label', 'Ellipse');

    // Tapping the active group again toggles the popover without changing the tool.
    await shapes.click();
    await expect(popover).toBeVisible();
    await shapes.click();
    await expect(popover).toHaveCount(0);
    expect(await active()).toBe('core.ellipse');

    // Another tool takes over; the group keeps showing (and re-activates) the last shape.
    await bar.getByTestId('tool-core.select').click();
    await expect(shapes).toHaveAttribute('aria-pressed', 'false');
    await expect(shapes).toHaveAttribute('aria-label', 'Ellipse');
    await shapes.click();
    expect(await active()).toBe('core.ellipse');
    await page.keyboard.press('Escape');
    await expect(popover).toHaveCount(0);

    // The line group works the same way.
    const linear = bar.getByTestId('tool-group-linear');
    await linear.click();
    expect(await active()).toBe('core.arrow');
    await editorA(page).getByTestId('tool-group-linear-menu').getByTestId('tool-core.line').click();
    expect(await active()).toBe('core.line');
    await expect(linear).toHaveAttribute('aria-label', 'Line');
  });

  test('draws with a tool picked from the bottom toolbar', async ({ page }) => {
    await toolbar(page).getByTestId('tool-group-shapes').click();
    await page.keyboard.press('Escape');
    const origin = await canvasOrigin(page);
    await page.mouse.move(origin.x + 100, origin.y + 250);
    await page.mouse.down();
    await page.mouse.move(origin.x + 220, origin.y + 330, { steps: 4 });
    await page.mouse.up();
    const rectangles = await page.evaluate(
      () => window.__defaultEditor!.editor.elements.query({ type: 'core.rectangle' }).length,
    );
    expect(rectangles).toBe(1);
  });
});

test.describe('phone portrait: no minimap', () => {
  test.use({ viewport: PHONE });

  test.beforeEach(async ({ page }) => {
    await openEditor(page);
  });

  test('offers no minimap toggle, in the controls or the context menu', async ({ page }) => {
    await expect(editorA(page).getByTestId('minimap-toggle')).toHaveCount(0);
    const origin = await canvasOrigin(page);
    await page.mouse.click(origin.x + 200, origin.y + 300, { button: 'right' });
    const menu = page.getByTestId('context-menu');
    await expect(menu.getByTestId('menu-item-core.selectAll')).toBeVisible();
    await expect(menu.getByTestId('menu-item-ui.minimap.toggle')).toHaveCount(0);
  });

  test('the minimap command cannot run', async ({ page }) => {
    const result = await page.evaluate(() => {
      const { editor } = window.__defaultEditor!;
      return {
        canExecute: editor.commands.canExecute('ui.minimap.toggle'),
        executed: editor.commands.execute('ui.minimap.toggle'),
      };
    });
    expect(result).toEqual({ canExecute: false, executed: false });
    await expect(editorA(page).getByTestId('minimap')).toHaveCount(0);
  });
});

test.describe('phone landscape (touch)', () => {
  test.use({ viewport: PHONE_LANDSCAPE, hasTouch: true });

  test('short touch screens use the compact layout too', async ({ page }) => {
    await openEditor(page);
    await expect(root(page)).toHaveAttribute('data-layout', 'compact');
    await select(page, [await addRectangle(page)]);
    await propertiesToggle(page).tap();
    await expect(propertiesPanel(page)).toBeVisible();
    await expectOnScreen(page, propertiesPanel(page));
    expect(overlaps(await box(propertiesPanel(page)), await box(toolbar(page)))).toBe(false);
    await expectOnScreen(page, toolbar(page));
  });
});

test.describe('short desktop window', () => {
  test.use({ viewport: PHONE_LANDSCAPE, hasTouch: false });

  test('keeps the regular layout with a mouse', async ({ page }) => {
    await openEditor(page);
    await expect(root(page)).toHaveAttribute('data-layout', 'regular');
  });
});

test.describe('resizing', () => {
  test('switches layouts as the editor resizes', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openEditor(page);
    await expect(root(page)).toHaveAttribute('data-layout', 'regular');
    // The editor app opens the layers panel initially; properties follow the selection.
    await expect(layersPanel(page)).toBeVisible();
    await select(page, [await addRectangle(page)]);
    await expect(propertiesPanel(page)).toBeVisible();
    await expect(propertiesToggle(page)).toHaveCount(0);

    await page.setViewportSize(PHONE);
    await expect(root(page)).toHaveAttribute('data-layout', 'compact');
    await expect(layersPanel(page)).toHaveCount(0);
    await expect(propertiesPanel(page)).toHaveCount(0);
    await expect(propertiesToggle(page)).toBeVisible();

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(root(page)).toHaveAttribute('data-layout', 'regular');
    await expect(propertiesPanel(page)).toBeVisible();
    await expect(propertiesToggle(page)).toHaveCount(0);
  });

  test('an open minimap hides in the compact layout and returns after', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openEditor(page);
    await editorA(page).getByTestId('minimap-toggle').click();
    await expect(editorA(page).getByTestId('minimap')).toBeVisible();

    await page.setViewportSize(PHONE);
    await expect(root(page)).toHaveAttribute('data-layout', 'compact');
    await expect(editorA(page).getByTestId('minimap')).toHaveCount(0);

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(root(page)).toHaveAttribute('data-layout', 'regular');
    await expect(editorA(page).getByTestId('minimap')).toBeVisible();
  });
});
