import { expect, test } from './fixtures.js';
import { boxOf, editorA, openEditor, select } from './ui-helpers.js';

/** The viewports AGENTS.md asks for, both sides of the compact breakpoint, and widths between. */
const SIZES = [
  { width: 375, height: 812 },
  { width: 640, height: 800 },
  { width: 641, height: 800 },
  { width: 700, height: 800 },
  { width: 768, height: 1024 },
  { width: 1000, height: 800 },
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
];

for (const size of SIZES) {
  test(`the editor's controls fit ${size.width}×${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await openEditor(page);
    const compact = size.width <= 640;
    await expect(editorA(page).getByTestId('db-editor')).toHaveAttribute(
      'data-layout',
      compact ? 'compact' : 'regular',
    );
    const toolbar = await boxOf(editorA(page).getByTestId('toolbar'));
    expect(toolbar.x).toBeGreaterThanOrEqual(0);
    expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(size.width);

    const pill = await boxOf(editorA(page).getByTestId('toggle-second'));
    expect(pill.height, 'the pill keeps one line').toBeLessThan(40);

    if (!compact) {
      expect(toolbar.x + toolbar.width, 'the toolbar ends before the pill').toBeLessThanOrEqual(
        pill.x,
      );
    }
  });
}

test('the properties of several elements never scroll sideways', async ({ page }) => {
  await openEditor(page);
  const ids = await page.evaluate(() => {
    const { elements } = window.__defaultEditor.editor;
    return [
      elements.create({ type: 'core.rectangle', x: 300, y: 200, w: 120, h: 80 }),
      elements.create({ type: 'example.card', x: 500, y: 200, w: 160, h: 60 }),
    ];
  });
  await select(page, [ids[1] ?? '']);
  const panel = editorA(page).getByTestId('properties-panel');
  await expect(panel.getByTestId('card-label')).toBeVisible();

  for (const selection of [ids, [ids[1] ?? '']]) {
    await select(page, selection);
    await expect(panel).toBeVisible();
    expect(
      await panel.evaluate((element) =>
        [element, ...element.querySelectorAll('*')]
          .filter((part) => /auto|scroll/.test(getComputedStyle(part).overflowX))
          .every((part) => part.scrollWidth <= part.clientWidth),
      ),
    ).toBe(true);
  }
});
