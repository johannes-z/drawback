import { expect, test, type Page } from './fixtures.js';
import { boxOf } from './ui-helpers.js';

const URL = 'http://localhost:3001/';

const hostBox = (page: Page, peer: string) => boxOf(page.locator(`[data-testid="canvas-${peer}"]`));

async function hashes(page: Page): Promise<readonly string[]> {
  return page.evaluate(() => [
    window.__multiplayer?.hash(0) ?? '',
    window.__multiplayer?.hash(1) ?? '',
  ]);
}

async function overlayKinds(page: Page, peerIndex: number): Promise<readonly string[]> {
  return page.evaluate(
    (index) =>
      (window.__multiplayer?.peers()[index]?.editor.overlays.list() ?? []).map(
        (overlay) => `${overlay.owner ?? ''}:${overlay.kind}`,
      ),
    peerIndex,
  );
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'chromium-dpr2', 'Multiplayer flows are DPR independent.');
  await page.goto(URL);
  await expect(page.locator('[data-testid="canvas-root"]')).toHaveCount(2);
  await expect.poll(() => hashes(page).then(([a, b]) => a !== '' && a === b)).toBe(true);
});

test('initializes the second editor from a snapshot', async ({ page }) => {
  const counts = await page.evaluate(() =>
    (window.__multiplayer?.peers() ?? []).map(
      (peer) => peer.editor.elements.query({ includeHidden: true }).length,
    ),
  );
  expect(counts).toEqual([3, 3]);
  await expect(page.locator('[data-testid="converged"]')).toHaveText('Documents converged');
});

test('streams drag previews before the single commit', async ({ page }) => {
  const box = await hostBox(page, 'a');
  const rectangleId = await page.evaluate(
    () =>
      window.__multiplayer?.peers()[0]?.editor.elements.query({ type: 'core.rectangle' })[0]?.id ??
      '',
  );
  await page.mouse.move(box.x + 120, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 120, { steps: 5 });

  await expect
    .poll(() =>
      page.evaluate((id) => {
        const editor = window.__multiplayer?.peers()[1]?.editor;
        return {
          preview: editor?.interactions.effective(id as never)?.x,
          committed: editor?.elements.get(id as never)?.x,
        };
      }, rectangleId),
    )
    .toEqual({ preview: 140, committed: 60 });

  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate(
        (id) => window.__multiplayer?.peers()[1]?.editor.elements.get(id as never)?.x,
        rectangleId,
      ),
    )
    .toBe(140);
  expect(
    await page.evaluate(
      () => window.__multiplayer?.peers()[1]?.editor.interactions.remotePreviews().length,
    ),
  ).toBe(0);
  expect((await hashes(page))[0]).toBe((await hashes(page))[1]);
});

test('shows remote cursors in world space and remote laser trails', async ({ page }) => {
  const box = await hostBox(page, 'a');
  await page.mouse.move(box.x + 300, box.y + 250);
  await expect.poll(() => overlayKinds(page, 1)).toContain('presence:a:core.cursor');

  await page.evaluate(
    () => void window.__multiplayer?.peers()[1]?.editor.viewport.set({ x: -100, y: 0 }),
  );
  const cursor = await page.evaluate(
    () => window.__multiplayer?.peers()[1]?.editor.overlays.list({ kind: 'core.cursor' })[0]?.data,
  );
  expect(cursor).toMatchObject({ x: 300, y: 250, name: 'Alice' });

  await page.locator('[data-testid="a-tool-core.laser"]').click();
  await page.mouse.move(box.x + 100, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 320, { steps: 6 });
  await expect.poll(() => overlayKinds(page, 1)).toContain('presence:a:core.laser');
  await page.mouse.up();
  await expect
    .poll(() => overlayKinds(page, 1), { timeout: 5_000 })
    .not.toContain('presence:a:core.laser');
  expect((await hashes(page))[0]).toBe((await hashes(page))[1]);
});

test('removes a disconnected peer and resyncs it on reconnect', async ({ page }) => {
  const box = await hostBox(page, 'b');
  await page.mouse.move(box.x + 200, box.y + 200);
  await expect.poll(() => overlayKinds(page, 0)).toContain('presence:b:core.cursor');

  await page.locator('[data-testid="b-online"]').click();
  await expect.poll(() => overlayKinds(page, 0)).not.toContain('presence:b:core.cursor');
  await page.evaluate(() => {
    window.__multiplayer
      ?.peers()[0]
      ?.editor.elements.create({ type: 'core.rectangle', x: 500, y: 300, w: 40, h: 40 });
  });
  await expect(page.locator('[data-testid="converged"]')).toHaveText('Documents diverged');

  await page.locator('[data-testid="b-online"]').click();
  await expect(page.locator('[data-testid="converged"]')).toHaveText('Documents converged');
});

test('converges under latency and resyncs after dropped messages', async ({ page }) => {
  await page.evaluate(() =>
    window.__multiplayer?.hub()?.setConditions({ latency: 120, jitter: 60, dropRate: 0 }),
  );
  await page.evaluate(() => {
    const editor = window.__multiplayer?.peers()[0]?.editor;

    for (let index = 0; index < 10; index += 1) {
      editor?.elements.create({ type: 'core.ellipse', x: index * 30, y: 400, w: 20, h: 20 });
    }
  });
  await expect(page.locator('[data-testid="converged"]')).toHaveText('Documents converged', {
    timeout: 5_000,
  });

  await page.evaluate(() =>
    window.__multiplayer?.hub()?.setConditions({ latency: 0, jitter: 0, dropRate: 0.5 }),
  );
  await page.evaluate(() => {
    const editor = window.__multiplayer?.peers()[0]?.editor;

    for (let index = 0; index < 20; index += 1) {
      editor?.elements.create({ type: 'core.rectangle', x: index * 20, y: 450, w: 10, h: 10 });
    }
  });
  await page.evaluate(() => window.__multiplayer?.hub()?.setConditions({ dropRate: 0 }));
  await page.locator('[data-testid="b-online"]').click();
  await page.locator('[data-testid="b-online"]').click();
  await expect(page.locator('[data-testid="converged"]')).toHaveText('Documents converged');
  const duplicates = await page.evaluate(() => {
    const ids =
      window.__multiplayer
        ?.peers()[1]
        ?.editor.elements.query({ includeHidden: true })
        .map((element) => element.id) ?? [];
    return ids.length - new Set(ids).size;
  });
  expect(duplicates).toBe(0);
});

test('hides GM-only elements and their previews from a player', async ({ page }) => {
  await page.locator('[data-testid="b-role"]').selectOption('player');
  const diamond = await page.evaluate(
    () =>
      window.__multiplayer?.peers()[0]?.editor.elements.query({ type: 'core.diamond' })[0]?.id ??
      '',
  );
  expect(
    await page.evaluate(
      (id) =>
        window.__multiplayer
          ?.peers()[1]
          ?.editor.elements.inRenderOrder()
          .some((element) => element.id === id),
      diamond,
    ),
  ).toBe(false);

  const box = await hostBox(page, 'a');
  await page.mouse.move(box.x + 430, box.y + 130);
  await page.mouse.down();
  await page.mouse.move(box.x + 470, box.y + 130, { steps: 4 });
  await page.waitForTimeout(100);
  expect(
    await page.evaluate(
      () =>
        (window.__multiplayer?.peers()[1]?.editor.interactions.remotePreviews() ?? []).flatMap(
          (preview) => preview.records,
        ).length,
    ),
  ).toBe(0);
  await page.mouse.up();
});

test('synchronizes across browser tabs with BroadcastChannel', async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Cross-tab check runs on Chromium.');
  await page.goto(`${URL}?peer=tab-one&source=1`);
  const second = await context.newPage();
  await second.goto(`${URL}?peer=tab-two`);
  await expect
    .poll(() =>
      second.evaluate(
        () =>
          window.__multiplayer?.peers()[0]?.editor.elements.query({ includeHidden: true }).length,
      ),
    )
    .toBe(3);

  await second.evaluate(() => {
    window.__multiplayer
      ?.peers()[0]
      ?.editor.elements.create({ type: 'core.rectangle', x: 10, y: 10, w: 20, h: 20 });
  });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.__multiplayer?.peers()[0]?.editor.elements.query({ includeHidden: true }).length,
      ),
    )
    .toBe(4);
  await second.close();
});

test(
  'matches the remote presence visual baseline',
  { tag: '@visual' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'Visual baselines use Chromium at DPR 1.');
    await page.evaluate(() => {
      const editorB = window.__multiplayer?.peers()[1]?.editor;
      const editorA = window.__multiplayer?.peers()[0]?.editor;
      const id = editorA?.elements.query({ type: 'core.ellipse' })[0]?.id;

      if (editorA === undefined || editorB === undefined || id === undefined) {
        throw new Error('Editors unavailable.');
      }

      editorA.presence.configure({ track: { cursor: false } });
      editorB.presence.update('a', {
        cursor: { x: 200, y: 260 },
        selection: [id],
        name: 'Alice',
        color: '#e8590c',
      });
    });
    await expect(
      page.locator('[data-testid="canvas-b"] [data-testid="canvas-root"]'),
    ).toHaveScreenshot('remote-presence.png');
  },
);

test('streams bound arrows following a remote target drag before release', async ({ page }) => {
  const box = await hostBox(page, 'a');
  const arrowId = await page.evaluate(() => {
    const editor = window.__multiplayer?.peers()[0]?.editor;
    const target = editor?.elements.query({ type: 'core.rectangle' })[0];

    if (editor === undefined || target === undefined) {
      throw new Error('Editors unavailable.');
    }

    return editor.elements.create({
      type: 'core.arrow',
      x: 184,
      y: 260,
      w: 216,
      h: 0,
      props: {
        points: [
          [0, 0],
          [216, 0],
        ],
        start: { binding: { elementId: target.id, mode: 'element', gap: 4 } },
      },
    });
  });
  const committedY = await page.evaluate(
    (id) => window.__multiplayer?.peers()[1]?.editor.elements.get(id as never)?.y,
    arrowId,
  );
  await expect
    .poll(() =>
      page.evaluate(
        (id) => window.__multiplayer?.peers()[1]?.editor.elements.get(id as never) !== undefined,
        arrowId,
      ),
    )
    .toBe(true);

  await page.mouse.move(box.x + 120, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 200, { steps: 5 });

  await expect
    .poll(() =>
      page.evaluate((id) => {
        const editor = window.__multiplayer?.peers()[1]?.editor;
        const preview = editor?.interactions.effective(id as never);
        const committed = editor?.elements.get(id as never);
        return preview !== undefined && committed !== undefined && preview.y !== committed.y;
      }, arrowId),
    )
    .toBe(true);

  await page.mouse.up();
  await expect.poll(() => hashes(page).then(([a, b]) => a === b)).toBe(true);
  expect(
    await page.evaluate(
      (id) => window.__multiplayer?.peers()[1]?.editor.elements.get(id as never)?.y,
      arrowId,
    ),
  ).not.toBe(committedY);
});

test('streams live typing to the other editor before the commit', async ({ page }) => {
  const box = await hostBox(page, 'a');
  await page.locator('[data-testid="a-tool-core.text"]').click();
  await page.mouse.click(box.x + 300, box.y + 260);
  await page.keyboard.type('typed live');

  await expect
    .poll(() =>
      page.evaluate(() =>
        (window.__multiplayer?.peers()[1]?.editor.interactions.remotePreviews() ?? [])
          .flatMap((entry) => entry.records)
          .map((record) => (record.props as { text?: string }).text)
          .join(','),
      ),
    )
    .toBe('typed live');
  expect(
    await page.evaluate(
      () => window.__multiplayer?.peers()[1]?.editor.elements.query({ type: 'core.text' }).length,
    ),
  ).toBe(0);

  await page.keyboard.press('Escape');
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window.__multiplayer?.peers()[1]?.editor.elements.query({ type: 'core.text' }) ?? []).map(
          (element) => (element.props as { text: string }).text,
        ),
      ),
    )
    .toEqual(['typed live']);
  await expect.poll(() => hashes(page).then(([a, b]) => a === b)).toBe(true);
});

test('a dropped image uploads in A and appears in B', async ({ page }) => {
  const box = await hostBox(page, 'a');
  await page.evaluate(
    async ([clientX, clientY]) => {
      const blob = await (await fetch('/samples/quadrants.png')).blob();
      const data = new DataTransfer();
      data.items.add(new File([blob], 'quadrants.png', { type: 'image/png' }));
      document.querySelector('[data-testid="canvas-a"] [data-testid="canvas-root"]')?.dispatchEvent(
        new DragEvent('drop', {
          dataTransfer: data,
          clientX,
          clientY,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    [box.x + 300, box.y + 200] as const,
  );

  await expect
    .poll(() =>
      page.evaluate(() => {
        const editor = window.__multiplayer?.peers()[1]?.editor;
        const image = editor?.elements.query({ type: 'core.image' })[0];
        const assetId = (image?.props as { assetId?: string } | undefined)?.assetId;
        return assetId === undefined ? undefined : editor?.assets.state(assetId as never);
      }),
    )
    .toBe('ready');
  await expect.poll(() => hashes(page).then(([a, b]) => a === b)).toBe(true);
});

test('grid changes sync to the other editor', async ({ page }) => {
  await page.evaluate(() =>
    window.__multiplayer?.peers()[0]?.editor.grid.set({ type: 'hex-flat', size: 25 }),
  );
  await expect
    .poll(() => page.evaluate(() => window.__multiplayer?.peers()[1]?.editor.grid.get().type))
    .toBe('hex-flat');
  await expect.poll(() => hashes(page).then(([a, b]) => a === b)).toBe(true);
});

test('pasted content appears in the other editor and converges', async ({ page }) => {
  const ids = await page.evaluate(() => {
    const editor = window.__multiplayer?.peers()[0]?.editor;
    const all = editor?.elements.query().map((element) => element.id) ?? [];
    return editor?.clipboard.paste(editor.clipboard.serialize(all)).elementIds ?? [];
  });
  expect(ids).toHaveLength(3);
  await expect
    .poll(() =>
      page.evaluate(
        (pasted) =>
          pasted.filter((id) => window.__multiplayer?.peers()[1]?.editor.elements.get(id as never))
            .length,
        ids,
      ),
    )
    .toBe(3);
  await expect.poll(() => hashes(page).then(([a, b]) => a === b)).toBe(true);
});
