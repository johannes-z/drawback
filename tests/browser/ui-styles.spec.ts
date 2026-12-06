import { expect, test, type Page } from './fixtures.js';
import {
  boxOf,
  canvasOrigin,
  createElement,
  drag,
  editorA,
  elementOf,
  openEditor,
  select,
} from './ui-helpers.js';

test.beforeEach(async ({ page }) => {
  await openEditor(page);
});

async function lastElement(page: Page, type: string) {
  const element = await page.evaluate(
    (kind) =>
      window.__defaultEditor.editor.elements
        .inRenderOrder()
        .filter((entry) => entry.type === kind)
        .at(-1),
    type,
  );

  if (element === undefined) {
    throw new Error(`No ${type} element exists.`);
  }

  return element;
}

test('the freedraw tool offers pressure and opacity, not sloppiness, in a panel that fits its content', async ({
  page,
}) => {
  await editorA(page).getByTestId('tool-core.freedraw').click();
  const panel = editorA(page).getByTestId('properties-panel');
  await expect(panel.getByTestId('freedraw-pressure')).toBeVisible();
  await expect(panel.getByTestId('opacity')).toBeVisible();
  await expect(panel.getByTestId('sloppiness')).toHaveCount(0);
  expect((await boxOf(panel)).height).toBeLessThan((await boxOf(editorA(page))).height / 2);

  await panel.getByTestId('freedraw-pressure').locator('[data-value="variable"]').click();
  await panel.getByTestId('opacity').fill('50');
  await drag(page, [400, 300], [520, 360]);
  const stroke = await lastElement(page, 'core.freedraw');
  expect(stroke.props).toMatchObject({ variability: 'variable' });
  expect(stroke.opacity).toBe(0.5);

  await select(page, [stroke.id]);
  await panel.getByTestId('freedraw-pressure').locator('[data-value="constant"]').click();
  expect((await lastElement(page, 'core.freedraw')).props).toMatchObject({
    variability: 'constant',
  });
});

test('sloppiness, stroke width and stroke style apply to the selection and stick for new shapes', async ({
  page,
}) => {
  const id = await createElement(page, { type: 'core.rectangle', x: 300, y: 200, w: 120, h: 80 });
  await select(page, [id]);
  const panel = editorA(page).getByTestId('properties-panel');
  await expect(panel.getByTestId('sloppiness').locator('[data-value="1"]')).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await panel.getByTestId('sloppiness').locator('[data-value="2"]').click();
  await panel.getByTestId('stroke-width').locator('[data-value="4"]').click();
  await panel.getByTestId('stroke-style').locator('[data-value="dotted"]').click();
  expect((await elementOf(page, id))?.style).toMatchObject({
    roughness: 2,
    strokeWidth: 4,
    strokeStyle: 'dotted',
  });

  await editorA(page).getByTestId('tool-core.ellipse').click();
  await drag(page, [500, 300], [620, 380]);
  expect((await lastElement(page, 'core.ellipse')).style).toMatchObject({
    roughness: 2,
    strokeWidth: 4,
    strokeStyle: 'dotted',
  });
});

test('a line closed on its first point becomes a fillable polygon', async ({ page }) => {
  await editorA(page).getByTestId('tool-core.line').click();
  const origin = await canvasOrigin(page);

  for (const [x, y] of [
    [400, 250],
    [520, 200],
    [600, 320],
    [460, 380],
    [401, 251],
  ] as const) {
    await page.mouse.click(origin.x + x, origin.y + y);
    await page.waitForTimeout(350);
  }

  const line = await lastElement(page, 'core.line');
  expect(line.props).toMatchObject({ closed: true, curved: true });
  await select(page, [line.id]);
  const panel = editorA(page).getByTestId('properties-panel');
  await expect(panel.getByTestId('line-polygon').locator('[data-value="closed"]')).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(panel.getByTestId('fill-color')).toBeVisible();
  await panel.getByTestId('line-edges').locator('[data-value="sharp"]').click();
  await panel.getByTestId('line-polygon').locator('[data-value="open"]').click();
  expect((await elementOf(page, line.id))?.props).toMatchObject({ closed: false, curved: false });
});

test('elbow arrows route around targets, follow moves and keep dragged segments', async ({
  page,
}) => {
  await createElement(page, { type: 'core.rectangle', x: 300, y: 100, w: 140, h: 90 });
  const target = await createElement(page, {
    type: 'core.rectangle',
    x: 620,
    y: 320,
    w: 140,
    h: 90,
  });
  await editorA(page).getByTestId('tool-core.arrow').click();
  await editorA(page)
    .getByTestId('properties-panel')
    .getByTestId('arrow-type')
    .locator('[data-value="elbow"]')
    .click();
  await drag(page, [440, 145], [620, 365]);
  const arrow = await lastElement(page, 'core.arrow');
  expect(arrow.props).toMatchObject({ elbowed: true });

  const route = () =>
    page.evaluate((id) => {
      const editor = window.__defaultEditor.editor;
      const element = editor.elements.get(id as never);

      if (element === undefined) {
        throw new Error('Arrow is gone.');
      }

      const points = (element.props as { points: [number, number][] }).points;
      return points.map(([x, y]) => ({
        x: Math.round(element.x + x),
        y: Math.round(element.y + y),
      }));
    }, arrow.id);
  const orthogonal = (points: readonly { x: number; y: number }[]) =>
    points.every((point, index) => {
      const next = points[index + 1];
      return next === undefined || point.x === next.x || point.y === next.y;
    });

  expect(orthogonal(await route())).toBe(true);
  await page.evaluate(
    (id) => window.__defaultEditor.editor.transform.move([id as never], { x: -60, y: 120 }),
    target,
  );
  const moved = await route();
  expect(orthogonal(moved)).toBe(true);
  expect(moved.at(-1)?.y).toBe(485);

  await select(page, [arrow.id]);
  const [, segment, next] = moved;

  if (segment === undefined || next === undefined) {
    throw new Error('The route has fewer than three points.');
  }

  const middle = { x: (segment.x + next.x) / 2, y: (segment.y + next.y) / 2 };
  await drag(page, [middle.x, middle.y], [middle.x + 80, middle.y]);
  const pinned = await route();
  expect(orthogonal(pinned)).toBe(true);
  expect(pinned.some((point) => point.x === middle.x + 80)).toBe(true);
  expect((await elementOf(page, arrow.id))?.props).toHaveProperty('fixedSegments.length', 1);

  await page.evaluate(
    (id) => window.__defaultEditor.editor.transform.move([id as never], { x: 0, y: 30 }),
    target,
  );
  const after = await route();
  expect(orthogonal(after)).toBe(true);
  expect(after.some((point) => point.x === middle.x + 80)).toBe(true);
});

test('text controls: color first, font family quick picks and picker, font size glyphs', async ({
  page,
}) => {
  const id = await page.evaluate(() =>
    window.__defaultEditor.editor.text.create({ x: 400, y: 200, text: 'Hello' }),
  );
  await select(page, [id]);
  const panel = editorA(page).getByTestId('properties-panel');
  const titles = await panel.locator('.db-section-title').allTextContents();
  expect(titles[0]).toBe('Text color');

  const family = panel.getByTestId('font-family');
  await expect(family.getByRole('radio')).toHaveCount(3);
  await family.getByRole('radio', { name: 'Hand-drawn' }).click();
  expect((await elementOf(page, id))?.style).toMatchObject({ fontFamily: 'core.hand' });
  await expect(family.getByTestId('font-picker-toggle')).toHaveAttribute('aria-pressed', 'false');

  await family.getByTestId('font-picker-toggle').click();
  const picker = page.getByTestId('font-picker');
  await expect(picker.getByTestId('font-search')).toBeFocused();
  await expect(picker.getByText('In this scene')).toBeVisible();
  await page.keyboard.type('lor');
  await expect(picker.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(picker).toHaveCount(0);
  expect((await elementOf(page, id))?.style).toMatchObject({ fontFamily: 'fonts.lora' });
  await expect(family.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(family.getByTestId('font-picker-toggle')).toHaveAttribute('aria-pressed', 'true');

  const size = panel.getByTestId('font-size');
  await expect(size.getByRole('radio')).toHaveText(['S', 'M', 'L', 'XL']);
  await size.getByRole('radio', { name: 'Extra large' }).click();
  expect((await elementOf(page, id))?.style).toMatchObject({ fontSize: 36 });
});

test('the default fonts have about the same width', async ({ page }) => {
  const widths = await page.evaluate(async () => {
    const editor = window.__defaultEditor.editor;
    await editor.fonts.load(['core.sans', 'core.hand', 'core.mono']);
    return ['core.sans', 'core.hand', 'core.mono'].map((family) => {
      const id = editor.text.create({
        x: 0,
        y: 0,
        text: 'The quick brown fox jumps over the lazy dog',
        style: { fontFamily: family, fontSize: 20 },
      });
      const element = editor.elements.get(id);

      if (element === undefined) {
        throw new Error('Text was not created.');
      }

      return element.w;
    });
  });
  const [sans = 0, hand = 0, mono = 0] = widths;
  expect(Math.abs(hand / sans - 1)).toBeLessThan(0.1);
  expect(Math.abs(mono / sans - 1)).toBeLessThan(0.1);
});

test('hovering an active option darkens it', async ({ page }) => {
  const id = await createElement(page, { type: 'core.rectangle', x: 300, y: 200, w: 80, h: 60 });
  await select(page, [id]);
  const active = editorA(page)
    .getByTestId('properties-panel')
    .getByTestId('stroke-width')
    .locator('[aria-checked="true"]');
  const background = () => active.evaluate((node) => getComputedStyle(node).backgroundColor);
  await page.mouse.move(0, 0);
  const idle = await background();
  await active.hover();
  await expect.poll(background).not.toBe(idle);
});

test('arrowheads are icon choices pointing the way the arrow ends do', async ({ page }) => {
  const id = await createElement(page, {
    type: 'core.arrow',
    x: 200,
    y: 200,
    w: 200,
    h: 0,
    props: {
      points: [
        [0, 0],
        [200, 0],
      ],
    },
  });
  await select(page, [id]);
  const panel = editorA(page).getByTestId('properties-panel');
  const heads = ['none', 'arrow', 'triangle', 'bar', 'circle'];

  for (const key of ['startArrowhead', 'endArrowhead']) {
    const group = panel.getByTestId(key);
    await expect(group.getByRole('radio')).toHaveCount(heads.length);

    for (const head of heads) {
      const option = group.locator(`[data-value="${head}"]`);
      // An icon, no text; the name stays for assistive technology and the tooltip.
      await expect(option.locator('svg')).toHaveCount(1);
      expect((await option.textContent())?.trim()).toBe('');
      await expect(option).toHaveAttribute('aria-label', /.+/);
    }
  }

  // The start row is the end row mirrored.
  const transform = (key: string) =>
    panel
      .getByTestId(key)
      .locator('[data-value="triangle"] svg > *')
      .first()
      .evaluate((node) => (node.tagName === 'g' ? node.getAttribute('transform') : null));
  expect(await transform('startArrowhead')).toBe('matrix(-1 0 0 1 24 0)');
  expect(await transform('endArrowhead')).toBeNull();

  await panel.getByTestId('endArrowhead').getByRole('radio', { name: 'Triangle' }).click();
  await panel.getByTestId('startArrowhead').getByRole('radio', { name: 'Circle' }).click();
  expect((await elementOf(page, id))?.style).toMatchObject({
    endArrowhead: 'triangle',
    startArrowhead: 'circle',
  });
  await expect(
    panel.getByTestId('endArrowhead').locator('[data-value="triangle"]'),
  ).toHaveAttribute('aria-checked', 'true');
});

test('actions are grouped into rows with separators, like the toolbar', async ({ page }) => {
  const id = await createElement(page, { type: 'core.rectangle', x: 200, y: 200, w: 120, h: 80 });
  await select(page, [id]);
  const actions = editorA(page).getByTestId('properties-panel').getByTestId('actions');
  const rows = actions.locator(':scope > .db-row');
  await expect(rows).toHaveCount(2);
  const groups = async (row: number) =>
    rows
      .nth(row)
      .locator(':scope > *')
      .evaluateAll((items) =>
        items
          .map((item) =>
            item.classList.contains('db-separator') ? '|' : item.getAttribute('aria-label'),
          )
          .join(' '),
      );
  expect(await groups(0)).toBe('Duplicate Delete | Group selection Ungroup');
  // Cropping only shows for an image.
  expect(await groups(1)).toBe('Flip horizontal Flip vertical | Lock or unlock Edit link…');

  // Each row stays on one line in the panel.
  for (let row = 0; row < 2; row += 1) {
    const tops = await rows
      .nth(row)
      .locator('button')
      .evaluateAll(
        (buttons) => new Set(buttons.map((button) => button.getBoundingClientRect().top)).size,
      );
    expect(tops).toBe(1);
  }

  const image = await createElement(page, { type: 'core.image', x: 400, y: 200, w: 100, h: 80 });
  await select(page, [image]);
  await expect(actions.getByRole('button', { name: 'Crop image' })).toBeVisible();
});
