import { expect, test, type Page } from './fixtures.js';
import { origin } from './playground-helpers.js';

test.beforeEach(async ({ page }) => {
  // The whole canvas has to be on screen; its position depends on the browser's fonts.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(page.locator('[data-testid="canvas-root"]')).toHaveCount(2);
  await page.evaluate(() => {
    const hooks = window.__canvasPlayground;

    if (hooks === undefined) {
      throw new Error('Playground hooks are unavailable.');
    }

    hooks.editorA.document.load({
      format: 'drawback/document',
      formatVersion: 1,
      id: 'drawing',
      records: [
        {
          kind: 'layer',
          id: 'drawing-layer',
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

async function drag(
  page: Page,
  points: readonly (readonly [number, number])[],
  release = true,
): Promise<void> {
  const base = await origin(page);
  const [first, ...rest] = points;

  if (first === undefined) {
    return;
  }

  await page.mouse.move(base.x + first[0], base.y + first[1]);
  await page.mouse.down();

  for (const [x, y] of rest) {
    await page.mouse.move(base.x + x, base.y + y, { steps: 4 });
  }

  if (release) {
    await page.mouse.up();
  }
}

async function activate(page: Page, tool: string): Promise<void> {
  await page.evaluate((id) => window.__canvasPlayground?.editorA.tools.activate(id), tool);
}

async function rectangle(page: Page, x: number, y: number, style: object = {}): Promise<string> {
  return page.evaluate(
    ([left, top, extra]) =>
      window.__canvasPlayground?.editorA.elements.create({
        type: 'core.rectangle',
        x: left,
        y: top,
        w: 100,
        h: 80,
        style: { fillStyle: 'solid', fillColor: '#a5d8ff', ...extra },
      }) ?? '',
    [x, y, style] as const,
  );
}

async function ofType(page: Page, type: string) {
  return page.evaluate(
    (elementType) =>
      (window.__canvasPlayground?.editorA.elements.query({ type: elementType }) ?? []).map(
        (element) => ({
          id: element.id,
          x: element.x,
          y: element.y,
          w: element.w,
          h: element.h,
          props: element.props,
          style: element.style ?? {},
        }),
      ),
    type,
  );
}

async function historySize(page: Page): Promise<number> {
  return page.evaluate(() => window.__canvasPlayground?.editorA.history.entries().length ?? -1);
}

test('draws an arrow between shapes that follows a moved target and undoes in one step', async ({
  page,
}) => {
  const left = await rectangle(page, 60, 100);
  const right = await rectangle(page, 360, 100);
  await activate(page, 'core.arrow');
  await drag(page, [
    [110, 140],
    [250, 140],
    [410, 140],
  ]);

  const [arrow] = await ofType(page, 'core.arrow');
  expect(arrow?.props).toMatchObject({
    start: { binding: { elementId: left } },
    end: { binding: { elementId: right } },
  });
  const before = await historySize(page);

  await activate(page, 'core.select');
  await drag(
    page,
    [
      [440, 170],
      [440, 230],
      [440, 290],
    ],
    false,
  );
  const preview = await page.evaluate(
    (id) => window.__canvasPlayground?.editorA.interactions.effective(id as never)?.h ?? 0,
    arrow?.id ?? '',
  );
  expect(preview).toBeGreaterThan(100);
  await page.mouse.up();

  const [moved] = await ofType(page, 'core.arrow');
  expect(moved?.h).toBeGreaterThan(100);
  expect(await historySize(page)).toBe(before + 1);

  await page.evaluate(() => window.__canvasPlayground?.editorA.history.undo());
  const [restored] = await ofType(page, 'core.arrow');
  expect(restored).toMatchObject({ x: arrow?.x, y: arrow?.y, w: arrow?.w, h: arrow?.h });
});

/** Draws an arrow from inside one shape to inside another, and one within the second shape. */
async function drawInsideArrows(page: Page): Promise<string> {
  const left = await rectangle(page, 60, 100, { roughness: 0 });
  await page.evaluate(() => {
    const editor = window.__canvasPlayground?.editorA;

    if (editor === undefined) {
      throw new Error('Editor unavailable.');
    }

    editor.elements.create({
      type: 'core.ellipse',
      x: 320,
      y: 80,
      w: 200,
      h: 160,
      style: { fillStyle: 'solid', fillColor: '#ffc9c9', roughness: 0 },
    });
    editor.tools.setDefaults('core.arrow', { style: { roughness: 0 } });
  });
  await activate(page, 'core.arrow');
  await drag(page, [
    [90, 160],
    [200, 150],
    [370, 130],
  ]);
  await activate(page, 'core.arrow');
  await drag(page, [
    [380, 190],
    [420, 180],
    [470, 170],
  ]);
  await page.evaluate(() => window.__canvasPlayground?.editorA.selection.clear());
  return left;
}

async function arrowEnds(page: Page): Promise<number[][]> {
  return page.evaluate(() => {
    const editor = window.__canvasPlayground?.editorA;

    if (editor === undefined) {
      throw new Error('Editor unavailable.');
    }

    return editor.elements.query({ type: 'core.arrow' }).map(({ id }) => {
      const ends = editor.bindings.resolve(id);

      if (ends === undefined) {
        throw new Error(`Arrow ${id} has no resolved ends.`);
      }

      return [ends.start.x, ends.start.y, ends.end.x, ends.end.y].map(Math.round);
    });
  });
}

test('arrows stay at the points inside the shapes they connect', async ({ page }) => {
  const left = await drawInsideArrows(page);
  const ends = await arrowEnds(page);
  expect(ends).toHaveLength(2);
  expect(ends).toEqual(
    expect.arrayContaining([
      [90, 160, 370, 130],
      [380, 190, 470, 170],
    ]),
  );

  await activate(page, 'core.select');
  await drag(page, [
    [140, 120],
    [140, 180],
    [140, 240],
  ]);
  // Snapping may adjust where the shape lands.
  const y = await page.evaluate(
    (id) => window.__canvasPlayground?.editorA.elements.get(id as never)?.y ?? 0,
    left,
  );
  expect(y).toBeGreaterThan(200);
  expect(await arrowEnds(page)).toEqual(
    expect.arrayContaining([
      [90, Math.round(y + 60), 370, 130],
      [380, 190, 470, 170],
    ]),
  );
});

test(
  'matches the inside arrows visual baseline',
  { tag: '@visual' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'Visual baselines use Chromium at DPR 1.');
    const left = await drawInsideArrows(page);
    await page.evaluate(
      (id) => window.__canvasPlayground?.editorA.elements.update(id as never, { y: 200 }),
      left,
    );
    await page.mouse.move(0, 0);
    const base = await origin(page);
    // Only the drawing: the page around it depends on the system's fonts.
    await expect(page).toHaveScreenshot('inside-arrows.png', {
      clip: { x: Math.round(base.x) + 40, y: Math.round(base.y) + 60, width: 500, height: 240 },
    });
  },
);

test(
  'matches the arrow attachment guide visual baselines',
  { tag: '@visual' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'Visual baselines use Chromium at DPR 1.');
    await rectangle(page, 100, 100, { roughness: 0, fillStyle: 'none' });
    await activate(page, 'core.arrow');
    const base = await origin(page);
    const clip = {
      x: Math.round(base.x) + 70,
      y: Math.round(base.y) + 70,
      width: 160,
      height: 140,
    };

    for (const [name, x, y] of [
      ['anchor', 196, 142],
      ['edge', 206, 115],
    ] as const) {
      await page.mouse.move(base.x + x, base.y + y);
      await expect
        .poll(() =>
          page.evaluate(() => {
            const data =
              window.__canvasPlayground?.editorA.overlays.get('core.binding-candidate')?.data;
            return data?.anchor === undefined ? 'edge' : 'anchor';
          }),
        )
        .toBe(name);
      await expect(page).toHaveScreenshot(`arrow-guide-${name}.png`, { clip });
    }
  },
);

test('edits arrow points after a Mod+double-click and inserts points from midpoints', async ({
  page,
}) => {
  await activate(page, 'core.arrow');
  await drag(page, [
    [100, 300],
    [300, 300],
  ]);
  await activate(page, 'core.select');
  const base = await origin(page);
  await page.keyboard.down('ControlOrMeta');
  await page.mouse.dblclick(base.x + 200, base.y + 300);
  await page.keyboard.up('ControlOrMeta');

  await expect
    .poll(() => page.evaluate(() => window.__canvasPlayground?.editorA.linear.editing()?.id))
    .toBeTruthy();
  await drag(page, [
    [200, 300],
    [200, 250],
    [200, 200],
  ]);

  const [arrow] = await ofType(page, 'core.arrow');
  expect((arrow?.props as { points: unknown[] } | undefined)?.points).toHaveLength(3);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.__canvasPlayground?.editorA.linear.editing())).toBe(
    undefined,
  );
});

test('Mod+Enter shows the segment handles of a bent arrow right away', async ({ page }) => {
  await activate(page, 'core.arrow');
  await drag(page, [
    [100, 300],
    [300, 300],
  ]);
  await activate(page, 'core.select');
  const [arrow] = await ofType(page, 'core.arrow');
  await page.evaluate((id) => {
    const editor = window.__canvasPlayground?.editorA;

    if (editor === undefined) {
      throw new Error('Editor unavailable.');
    }

    editor.linear.insertPoint(id as never, 1, { x: 200, y: 200 });
    editor.selection.set([id as never]);
  }, arrow?.id);
  const pixels = () =>
    page.evaluate(
      () =>
        new Promise<string>((done) => {
          requestAnimationFrame(() =>
            requestAnimationFrame(() =>
              done([...document.querySelectorAll('canvas')].map((c) => c.toDataURL()).join()),
            ),
          );
        }),
    );
  const resting = await pixels();
  expect(await pixels()).toBe(resting);
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect.poll(pixels).not.toBe(resting);
  await page.keyboard.press('Escape');
  await expect.poll(pixels).toBe(resting);
});

test('binding an arrow end by dragging it clears the target highlight', async ({ page }) => {
  await page.evaluate(() => {
    window.__canvasPlayground?.editorA.transact((transaction) => {
      transaction.elements.create({ type: 'core.rectangle', x: 300, y: 250, w: 100, h: 100 });
    });
  });
  await activate(page, 'core.arrow');
  await drag(page, [
    [100, 300],
    [220, 300],
  ]);
  await activate(page, 'core.select');
  const [arrow] = await ofType(page, 'core.arrow');
  await page.evaluate(
    (id) => window.__canvasPlayground?.editorA.selection.set([id as never]),
    arrow?.id,
  );
  await drag(page, [
    [220, 300],
    [260, 300],
    [300, 300],
  ]);

  const [bound] = await ofType(page, 'core.arrow');
  expect((bound?.props as { end?: { binding?: unknown } } | undefined)?.end?.binding).toBeTruthy();
  expect(
    await page.evaluate(
      () => window.__canvasPlayground?.editorA.overlays.get('core.binding-candidate') ?? null,
    ),
  ).toBeNull();
});

test('draws freehand strokes with the mouse and keeps the pen tool active', async ({ page }) => {
  await activate(page, 'core.freedraw');
  await drag(page, [
    [100, 120],
    [160, 180],
    [240, 140],
    [300, 200],
  ]);

  const strokes = await ofType(page, 'core.freedraw');
  expect(strokes).toHaveLength(1);
  expect(
    (strokes[0]?.props as { points: number[] } | undefined)?.points.length,
  ).toBeGreaterThanOrEqual(9);
  expect(strokes[0]?.props).toMatchObject({ simulatePressure: true });
  expect(await page.evaluate(() => window.__canvasPlayground?.editorA.tools.active())).toBe(
    'core.freedraw',
  );
});

test('records pen pressure', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Synthetic pen input uses the Chromium DevTools protocol.');
  await activate(page, 'core.freedraw');
  const base = await origin(page);
  const session = await page.context().newCDPSession(page);
  const send = (type: string, x: number, y: number, force: number) =>
    session.send('Input.dispatchMouseEvent', {
      type,
      x: base.x + x,
      y: base.y + y,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1,
      pointerType: 'pen',
      force,
    } as never);

  await send('mousePressed', 100, 300, 0.2);

  for (let step = 1; step <= 10; step += 1) {
    await send('mouseMoved', 100 + step * 20, 300 + (step % 2) * 10, 0.2 + step * 0.07);
  }

  await send('mouseReleased', 300, 300, 0);

  const [stroke] = await ofType(page, 'core.freedraw');
  const props = stroke?.props as { points: number[]; simulatePressure: boolean };
  const pressures = props.points.filter((_, index) => index % 3 === 2);
  expect(props.simulatePressure).toBe(false);
  expect(Math.max(...pressures) - Math.min(...pressures)).toBeGreaterThan(0.2);
});

test('erases swept shapes in one undoable step', async ({ page }) => {
  await rectangle(page, 60, 100);
  await rectangle(page, 200, 100);
  const kept = await rectangle(page, 360, 300);
  const before = await historySize(page);
  await activate(page, 'core.eraser');
  await drag(page, [
    [80, 140],
    [180, 140],
    [280, 140],
  ]);

  expect((await ofType(page, 'core.rectangle')).map((element) => element.id)).toEqual([kept]);
  expect(await historySize(page)).toBe(before + 1);
  await page.evaluate(() => window.__canvasPlayground?.editorA.history.undo());
  expect(await ofType(page, 'core.rectangle')).toHaveLength(3);
});

test('style panel shows mixed values, applies to all and sets defaults', async ({ page }) => {
  const red = await rectangle(page, 60, 100, { strokeColor: '#e03131' });
  const plain = await rectangle(page, 260, 100);
  await page.evaluate(
    (ids) => window.__canvasPlayground?.editorA.selection.set(ids as never),
    [red, plain],
  );
  const stroke = page.locator('[data-testid="style-strokeColor"]');

  await expect(stroke).toHaveValue('__mixed');
  await stroke.selectOption('#1971c2');
  expect(
    (await ofType(page, 'core.rectangle')).map((element) => element.style.strokeColor),
  ).toEqual(['#1971c2', '#1971c2']);
  await expect(page.locator('[data-testid="style-startArrowhead"]')).toBeDisabled();

  await page.evaluate(() => window.__canvasPlayground?.editorA.selection.clear());
  await stroke.selectOption('#2f9e44');
  await activate(page, 'core.rectangle');
  await drag(page, [
    [100, 230],
    [200, 300],
  ]);
  const created = (await ofType(page, 'core.rectangle')).at(-1);
  expect(created?.style.strokeColor).toBe('#2f9e44');
});

test('matches the style visual baseline', { tag: '@visual' }, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Visual baselines use Chromium at DPR 1.');
  await page.evaluate(() => {
    const editor = window.__canvasPlayground?.editorA;

    if (editor === undefined) {
      throw new Error('Editor unavailable.');
    }

    const strokeStyles = ['solid', 'dashed', 'dotted'] as const;
    const heads = [
      'arrow',
      'triangle',
      'triangle-outline',
      'circle',
      'circle-outline',
      'diamond',
      'diamond-outline',
      'bar',
    ] as const;

    editor.transact((transaction) => {
      strokeStyles.forEach((strokeStyle, row) => {
        [1, 4].forEach((strokeWidth, column) => {
          transaction.elements.create({
            type: 'core.rectangle',
            x: 20 + column * 70,
            y: 20 + row * 55,
            w: 56,
            h: 40,
            style: {
              strokeStyle,
              strokeWidth,
              lineJoin: column === 0 ? 'miter' : 'round',
            },
          });
        });
      });
      transaction.elements.create({
        type: 'core.rectangle',
        x: 170,
        y: 20,
        w: 80,
        h: 60,
        style: { fillStyle: 'hachure', fillColor: '#1971c2', cornerRadius: 12 },
      });
      transaction.elements.create({
        type: 'core.diamond',
        x: 170,
        y: 95,
        w: 80,
        h: 70,
        style: { fillStyle: 'cross-hatch', fillColor: '#2f9e44', cornerRadius: 8 },
      });
      heads.forEach((head, index) => {
        transaction.elements.create({
          type: 'core.arrow',
          x: 280,
          y: 20 + index * 22,
          w: 120,
          h: 0,
          props: {
            points: [
              [0, 0],
              [120, 0],
            ],
          },
          style: { startArrowhead: index % 2 === 0 ? head : 'none', endArrowhead: head },
        });
      });
      transaction.elements.create({
        type: 'core.arrow',
        x: 430,
        y: 20,
        w: 160,
        h: 120,
        props: {
          points: [
            [0, 120],
            [60, 0],
            [160, 80],
          ],
          curved: true,
        },
        style: { strokeWidth: 3, endArrowhead: 'triangle', strokeColor: '#e03131' },
      });
      transaction.elements.create({
        type: 'core.line',
        x: 20,
        y: 200,
        w: 120,
        h: 80,
        props: {
          points: [
            [0, 80],
            [60, 0],
            [120, 80],
          ],
          closed: true,
        },
        style: { fillStyle: 'solid', fillColor: '#ffec99', lineCap: 'round', lineJoin: 'round' },
      });
      const points: number[] = [];

      for (let index = 0; index <= 40; index += 1) {
        points.push(index * 5, 30 + Math.sin(index / 4) * 25, 0.15 + (index / 40) * 0.8);
      }

      transaction.elements.create({
        type: 'core.freedraw',
        x: 170,
        y: 200,
        w: 200,
        h: 50,
        props: { points, simulatePressure: false },
        style: { strokeWidth: 4, strokeColor: '#9c36b5' },
      });
      transaction.elements.create({
        type: 'core.ellipse',
        x: 430,
        y: 190,
        w: 120,
        h: 90,
        style: { fillStyle: 'solid', fillColor: '#ffc9c9' },
      });
    });
    editor.tools.activate('core.arrow');
  });
  const base = await origin(page);
  await page.mouse.move(base.x + 490, base.y + 235);
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__canvasPlayground?.editorA.overlays.get('core.binding-candidate') === undefined
          ? 'none'
          : 'shown',
      ),
    )
    .toBe('shown');

  await expect(page.locator('#canvas-a [data-testid="canvas-root"]')).toHaveScreenshot(
    'styles.png',
    { animations: 'disabled' },
  );
});
