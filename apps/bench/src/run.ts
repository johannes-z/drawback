import { chromium, type Page } from '@playwright/test';
import {
  createChangeSet,
  createEditor,
  type ChangeOperation,
  type ElementId,
  type JsonValue,
  type LayerId,
} from '@drawback/core';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

interface BenchElement {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

interface PlaygroundHooks {
  readonly editorA: {
    readonly document: {
      serialize(): { readonly records: readonly unknown[] };
    };
    readonly elements: {
      query(filter?: { readonly includeHidden?: boolean }): readonly BenchElement[];
      hitTest(
        point: { readonly x: number; readonly y: number },
        options?: { readonly limit?: number },
      ): readonly string[];
      intersecting(box: {
        readonly minX: number;
        readonly minY: number;
        readonly maxX: number;
        readonly maxY: number;
      }): readonly unknown[];
      readonly runtime: {
        set(id: string, value: unknown): void;
      };
    };
    readonly viewport: {
      get(): { readonly x: number; readonly y: number; readonly zoom: number };
      panBy(dx: number, dy: number): void;
      set(state: { readonly x: number; readonly y: number; readonly zoom: number }): Promise<void>;
    };
    readonly sync: {
      applyChanges(changeSet: unknown): { readonly status: string };
    };
    readonly selection: { set(ids: readonly string[]): void };
    readonly interactions: {
      begin(options: { readonly kind: string; readonly elementIds?: readonly string[] }): {
        preview(id: string, patch: { readonly x: number; readonly y: number }): void;
        commit(options?: { readonly label?: string }): unknown;
      };
      applyRemotePreview(peerId: string, preview: unknown): void;
      clearRemote(peerId?: string): void;
    };
    readonly history: {
      undo(): boolean;
      redo(): boolean;
      entries(): readonly unknown[];
    };
    readonly commands: { execute(id: string, args?: unknown): boolean };
    readonly transform: {
      move(ids: readonly string[], delta: { readonly x: number; readonly y: number }): void;
    };
    readonly permissions: {
      can(capability: string, target?: string): boolean;
      setActor(actor: unknown): void;
    };
    readonly presence: {
      update(peerId: string, state: unknown): void;
      clear(): void;
    };
  };
  loadScene(name: string): void;
  mountDisposeCycles(count: number): number;
}

type BenchWindow = Window & { readonly __canvasPlayground?: PlaygroundHooks };

interface M6Editor {
  readonly document: { load(snapshot: unknown): void };
  readonly elements: {
    create(input: unknown): string;
    createMany(inputs: readonly unknown[]): readonly string[];
    query(filter?: { readonly type?: string }): readonly BenchElement[];
    hitTest(
      point: { readonly x: number; readonly y: number },
      options?: { readonly limit?: number },
    ): readonly string[];
  };
  readonly transact: (run: (transaction: M6Editor) => void, options?: unknown) => void;
  readonly viewport: {
    panBy(dx: number, dy: number): void;
    set(state: { readonly x: number; readonly y: number; readonly zoom: number }): Promise<void>;
  };
  readonly interactions: {
    begin(options: { readonly kind: string; readonly elementIds?: readonly string[] }): {
      preview(id: string, patch: { readonly x: number; readonly y: number }): void;
      previewed(): readonly unknown[];
      commit(options?: { readonly label?: string }): unknown;
    };
    rendered(): readonly unknown[];
  };
  readonly styles: {
    apply(
      ids: readonly string[],
      patch: Record<string, unknown>,
    ): { readonly applied: readonly string[] };
  };
}

type M6Window = Window & { readonly __canvasPlayground?: { readonly editorA: M6Editor } };

interface M7Editor extends M6Editor {
  readonly document: {
    load(snapshot: unknown): void;
    serialize(): { readonly records: readonly unknown[] };
  };
  readonly text: {
    create(input: unknown): string;
    layoutOf(record: unknown): unknown;
    startCreating(options: unknown): unknown;
    update(value: string, state?: unknown): void;
    stopEditing(options?: unknown): void;
    measurer(): { readonly stats?: { readonly hits: number; readonly misses: number } };
  };
}

type M7Window = Window & { readonly __canvasPlayground?: { readonly editorA: M7Editor } };

function percentile(samples: readonly number[], value: number): number {
  const sorted = [...samples].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * value) - 1);
  return sorted[index] ?? 0;
}

/** A VTT server: checked apply as the sending player, then one projection per viewer (M12). */
function serverAuthorityBench(): Record<
  string,
  { readonly medianMs: number; readonly p95Ms: number } | { readonly totalMs: number }
> {
  const editor = createEditor();
  const base = editor.layers.list()[0]?.id as LayerId;
  const gm = editor.layers.create({ name: 'GM', data: { 'bench.gm': true } });
  const roleOf = (actor: JsonValue | undefined): unknown =>
    actor !== null && typeof actor === 'object' ? Reflect.get(actor, 'role') : undefined;
  editor.permissions.setResolver((target, computed, context) => {
    if (roleOf(context.actor) === 'gm') return computed;
    const record = target.record;
    const layerId =
      record?.kind === 'element'
        ? record.layerId
        : record?.kind === 'layer'
          ? record.id
          : undefined;
    const layer = layerId === undefined ? undefined : context.get('layer', layerId);
    return layer?.kind === 'layer' && layer.data?.['bench.gm'] === true
      ? computed.without('core.view')
      : computed;
  });
  const ids: ElementId[] = [];
  editor.transact((transaction) => {
    for (let index = 0; index < 10_000; index += 1) {
      ids.push(
        transaction.elements.create({
          type: 'core.rectangle',
          layerId: index % 10 === 0 ? gm : base,
          x: (index % 100) * 30,
          y: Math.floor(index / 100) * 30,
          w: 20,
          h: 20,
        }),
      );
    }
  });
  const viewers = Array.from({ length: 10 }, (_, index) =>
    index === 0 ? { role: 'gm', id: 'gm' } : { role: 'player', id: `p${index}` },
  );
  const sender = { role: 'player', id: 'p1' };
  const perChange: number[] = [];
  const start = performance.now();

  for (let index = 0; index < 1_000; index += 1) {
    const id = ids[(index * 7 + 1) % ids.length] as ElementId;
    const changeStart = performance.now();
    const result = editor.sync.applyChanges(
      createChangeSet(`bench-${index}`, { kind: 'remote', peerId: 'p1' }, [
        { op: 'patch', kind: 'element', id, set: { x: index } },
      ]),
      { trust: 'checked', actor: sender },
    );

    if (result.status === 'applied') {
      for (const viewer of viewers) editor.sync.project(result.changeSet, viewer);
    }

    perChange.push(performance.now() - changeStart);
  }

  const totalMs = performance.now() - start;
  const snapshotStart = performance.now();
  editor.document.snapshotFor(sender);
  const snapshotMs = performance.now() - snapshotStart;
  editor.dispose();
  return {
    serverApplyAndProject1kFor10Viewers: { totalMs },
    serverApplyAndProjectPerChange: {
      medianMs: percentile(perChange, 0.5),
      p95Ms: percentile(perChange, 0.95),
    },
    serverSnapshotFor10k: { totalMs: snapshotMs },
  };
}

async function waitForServer(url: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(url);

      if (response.ok) {
        return;
      }
    } catch (error) {
      if (!(error instanceof TypeError)) {
        throw error;
      }
    }

    await Bun.sleep(100);
  }

  throw new Error(`Playground server did not start at ${url}.`);
}

async function getHooks(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    return (window as BenchWindow).__canvasPlayground !== undefined;
  });
}

const workspaceRoot = fileURLToPath(new URL('../../../', import.meta.url));
const playgroundRoot = join(workspaceRoot, 'apps', 'playground');
const baseUrl = 'http://localhost:3000';
let server: ReturnType<typeof Bun.spawn> | undefined;
let editorServer: ReturnType<typeof Bun.spawn> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

try {
  let serverAlreadyRunning = false;

  try {
    serverAlreadyRunning = (await fetch(baseUrl)).ok;
  } catch (error) {
    if (!(error instanceof TypeError)) {
      throw error;
    }
  }

  if (!serverAlreadyRunning) {
    server = Bun.spawn([process.execPath, '--hot', './server.ts'], {
      cwd: playgroundRoot,
      stdout: 'ignore',
      stderr: 'inherit',
    });
    await waitForServer(baseUrl);
  }

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(baseUrl);
  await getHooks(page);

  const runs: Record<string, unknown> = {};
  await page.evaluate(() => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    hooks.loadScene('mixed-1k');
  });
  const panTimings = await page.evaluate(async () => {
    const hooks = (window as BenchWindow).__canvasPlayground;

    if (hooks === undefined) {
      throw new Error('Playground benchmark hooks were not installed.');
    }

    const timings: number[] = [];

    for (let index = 0; index < 300; index += 1) {
      const start = performance.now();
      hooks.editorA.viewport.panBy(1, 0);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      timings.push(performance.now() - start);
    }

    return timings;
  });
  runs.pan300Frames = {
    medianMs: percentile(panTimings, 0.5),
    p95Ms: percentile(panTimings, 0.95),
  };
  const zoomTimings = await page.evaluate(async () => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    const timings: number[] = [];

    for (const zoom of [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30]) {
      const start = performance.now();
      await hooks.editorA.viewport.set({ zoom, x: -100, y: 80 });
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      timings.push(performance.now() - start);
    }

    return timings;
  });
  runs.zoomSweep = {
    medianMs: percentile(zoomTimings, 0.5),
    p95Ms: percentile(zoomTimings, 0.95),
  };

  const dragTimings = await page.evaluate(async () => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    await hooks.editorA.viewport.set({ x: -800, y: -500, zoom: 1 });
    const elements = hooks.editorA.elements.query().slice(0, 500);
    const gesture = hooks.editorA.interactions.begin({
      kind: 'translate',
      elementIds: elements.map((element) => element.id),
    });
    const timings: number[] = [];

    for (let frame = 1; frame <= 120; frame += 1) {
      const start = performance.now();

      for (const element of elements) {
        gesture.preview(element.id, { x: element.x + frame, y: element.y });
      }

      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      timings.push(performance.now() - start);
    }

    gesture.commit({ label: 'Bench drag' });
    return timings;
  });
  runs.dragPreview500 = {
    medianMs: percentile(dragTimings, 0.5),
    p95Ms: percentile(dragTimings, 0.95),
  };

  await page.evaluate(() => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    hooks.loadScene('mixed-10k');
  });
  const serialization = await page.evaluate(() => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    const start = performance.now();
    const snapshot = hooks.editorA.document.serialize();
    return { durationMs: performance.now() - start, records: snapshot.records.length };
  });
  runs.serialize10k = serialization;

  runs.renderAll10kFrame = await page.evaluate(async () => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    const timings: number[] = [];

    for (let index = 0; index < 20; index += 1) {
      const start = performance.now();
      hooks.editorA.viewport.panBy(index % 2 === 0 ? 1 : -1, 0);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      timings.push(performance.now() - start);
    }

    const sorted = [...timings].sort((left, right) => left - right);
    return { medianMs: sorted[10] ?? 0, visibleElements: hooks.editorA.elements.query().length };
  });

  runs.undoRedo1k = await page.evaluate(() => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    const ids = hooks.editorA.elements
      .query()
      .slice(0, 1_000)
      .map((element) => element.id);
    hooks.editorA.transform.move(ids, { x: 3, y: 0 });
    const undoStart = performance.now();
    hooks.editorA.history.undo();
    const undoMs = performance.now() - undoStart;
    const redoStart = performance.now();
    hooks.editorA.history.redo();
    return { undoMs, redoMs: performance.now() - redoStart };
  });

  runs.collaboration = await page.evaluate(async () => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    const editor = hooks.editorA;
    const elements = editor.elements.query().slice(0, 500);
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const overlayFrames: number[] = [];

    for (let frameIndex = 0; frameIndex < 120; frameIndex += 1) {
      const start = performance.now();

      for (let peer = 0; peer < 20; peer += 1) {
        editor.presence.update(`bench-${peer}`, {
          name: `Peer ${peer}`,
          cursor: { x: peer * 20 + frameIndex, y: peer * 10 },
          ...(peer < 5
            ? {
                laser: {
                  id: `laser-${peer}`,
                  points: Array.from({ length: 40 }, (_, point) => ({
                    x: point * 5,
                    y: peer * 30 + point,
                    t: performance.now() - (40 - point) * 10,
                  })),
                  color: '#ff2d55',
                  width: 4,
                  opacity: 0.9,
                  trailDuration: 1000,
                  fadeDuration: 400,
                  done: false,
                },
              }
            : {}),
        });
      }

      await frame();
      overlayFrames.push(performance.now() - start);
    }

    editor.presence.clear();
    await editor.viewport.set({ x: -800, y: -500, zoom: 1 });
    const previewFrames: number[] = [];

    for (let frameIndex = 0; frameIndex < 60; frameIndex += 1) {
      const start = performance.now();

      for (let peer = 0; peer < 10; peer += 1) {
        const patches: Record<string, { x: number; y: number }> = {};

        for (const element of elements.slice(peer * 50, peer * 50 + 50)) {
          patches[element.id] = { x: element.x + frameIndex, y: element.y };
        }

        editor.interactions.applyRemotePreview(`bench-${peer}`, {
          previewId: `preview-${peer}`,
          kind: 'translate',
          patches,
          creations: [],
          done: false,
        });
      }

      await frame();
      previewFrames.push(performance.now() - start);
    }

    editor.interactions.clearRemote();
    const sort = (values: number[]) => [...values].sort((left, right) => left - right);
    const overlaySorted = sort(overlayFrames);
    const previewSorted = sort(previewFrames);
    return {
      overlayFrameMedianMs: overlaySorted[60] ?? 0,
      overlayFrameP95Ms: overlaySorted[114] ?? 0,
      remotePreviewFrameMedianMs: previewSorted[30] ?? 0,
      remotePreviewFrameP95Ms: previewSorted[57] ?? 0,
    };
  });

  runs.permissions10k = await page.evaluate(() => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    const editor = hooks.editorA;
    const ids = editor.elements.query({ includeHidden: true }).map((element) => element.id);
    editor.permissions.setActor({ role: 'player', id: 'player-1' });
    const coldStart = performance.now();

    for (const id of ids) {
      editor.permissions.can('core.move', id);
    }

    const coldMs = performance.now() - coldStart;
    const timings: number[] = [];

    for (const id of ids) {
      const start = performance.now();
      editor.permissions.can('core.move', id);
      timings.push(performance.now() - start);
    }

    const hitStart = performance.now();

    for (let index = 0; index < 1_000; index += 1) {
      editor.elements.hitTest({ x: (index % 500) - 250, y: ((index * 7) % 500) - 250 });
    }

    const hitTest1kMs = performance.now() - hitStart;
    editor.permissions.setActor({ role: 'gm', id: 'gm' });
    const moveIds = ids.slice(0, 1_000);
    const commitStart = performance.now();
    editor.transform.move(moveIds, { x: 1, y: 0 });
    const enforcedMove1kMs = performance.now() - commitStart;
    const sorted = [...timings].sort((left, right) => left - right);
    return {
      elements: ids.length,
      coldAllMs: coldMs,
      warmP95Ms: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
      hitTest1kWithResolverMs: hitTest1kMs,
      enforcedMove1kMs,
    };
  });

  runs.nudgeMerge50 = await page.evaluate(() => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    const ids = hooks.editorA.elements
      .query()
      .slice(0, 100)
      .map((element) => element.id);
    hooks.editorA.selection.set(ids);
    const before = hooks.editorA.history.entries().length;
    const timings: number[] = [];

    for (let index = 0; index < 50; index += 1) {
      const start = performance.now();
      hooks.editorA.commands.execute('core.nudge', { x: 1, y: 0 });
      timings.push(performance.now() - start);
    }

    const sorted = [...timings].sort((left, right) => left - right);
    return {
      medianMs: sorted[Math.floor(sorted.length / 2)] ?? 0,
      maxMs: sorted.at(-1) ?? 0,
      historyEntriesAdded: hooks.editorA.history.entries().length - before,
    };
  });

  await page.evaluate(() => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    hooks.loadScene('mixed-50k');
  });
  const targets = await page.evaluate(() => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    return hooks.editorA.elements.query({ includeHidden: true }).slice(0, 1_000);
  });
  const operations: ChangeOperation[] = targets.map((element) => ({
    op: 'patch',
    kind: 'element',
    id: element.id,
    set: { x: element.x + 1 },
  }));
  const changeSet = createChangeSet('bench-apply-1k', { kind: 'remote' }, operations);
  const serializedChangeSet = JSON.stringify(changeSet);
  const applyDuration = await page.evaluate((serializedInput: string) => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    const start = performance.now();
    const input: unknown = JSON.parse(serializedInput);
    const result = hooks.editorA.sync.applyChanges(input);
    return { durationMs: performance.now() - start, status: result.status };
  }, serializedChangeSet);
  runs.applyChanges1kAt50k = applyDuration;
  const leafChangeSet = createChangeSet(
    'bench-apply-leaf-1k',
    { kind: 'remote' },
    targets.map((element, index) => ({
      op: 'patch',
      kind: 'element',
      id: element.id,
      set: { 'style.strokeWidth': (index % 5) + 1 },
    })),
  );
  runs.applyLeafChanges1kAt50k = await page.evaluate((serializedInput: string) => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    const start = performance.now();
    const result = hooks.editorA.sync.applyChanges(JSON.parse(serializedInput));
    return { durationMs: performance.now() - start, status: result.status };
  }, JSON.stringify(leafChangeSet));

  const queryTimings = await page.evaluate(() => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    const timings: number[] = [];

    for (let index = 0; index < 10_000; index += 1) {
      const start = performance.now();
      hooks.editorA.elements.hitTest(
        { x: (index % 1_000) - 500, y: ((index * 17) % 1_000) - 500 },
        { limit: 1 },
      );
      timings.push(performance.now() - start);
    }

    return timings;
  });
  runs.hitTest10k = {
    medianMs: percentile(queryTimings, 0.5),
    p95Ms: percentile(queryTimings, 0.95),
  };
  const intersectionTimings = await page.evaluate(() => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    const timings: number[] = [];

    for (let index = 0; index < 1_000; index += 1) {
      const start = performance.now();
      hooks.editorA.elements.intersecting({
        minX: index - 500,
        minY: index % 100,
        maxX: index + 500,
        maxY: (index % 100) + 500,
      });
      timings.push(performance.now() - start);
    }

    return timings;
  });
  runs.intersecting1k = {
    medianMs: percentile(intersectionTimings, 0.5),
    p95Ms: percentile(intersectionTimings, 0.95),
  };

  const emptyDocument = {
    format: 'interactive-canvas-document',
    formatVersion: 1,
    id: 'bench-m6',
    records: [
      {
        kind: 'layer',
        id: 'bench-layer',
        order: 'a0',
        name: 'Layer 1',
        hidden: false,
        locked: false,
        opacity: 1,
      },
    ],
  };

  runs.freedrawCommit1k = await page.evaluate(async (snapshot) => {
    const editor = (window as unknown as M6Window).__canvasPlayground?.editorA;
    if (editor === undefined) throw new Error('Playground benchmark hooks were not installed.');
    editor.document.load(snapshot);
    await editor.viewport.set({ x: -50, y: -50, zoom: 1 });
    const points: number[] = [];

    for (let index = 0; index < 1_000; index += 1) {
      points.push(index * 0.6, 200 + Math.sin(index / 20) * 120, 0.3 + (index % 50) / 100);
    }

    const commitTimings: number[] = [];
    const paintTimings: number[] = [];

    for (let run = 0; run < 20; run += 1) {
      const start = performance.now();
      editor.elements.create({
        type: 'core.freedraw',
        x: run * 2,
        y: 0,
        w: 599.4,
        h: 240,
        props: { points, simulatePressure: false },
      });
      commitTimings.push(performance.now() - start);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      paintTimings.push(performance.now() - start);
    }

    commitTimings.sort((left, right) => left - right);
    paintTimings.sort((left, right) => left - right);
    return {
      commitMedianMs: commitTimings[10],
      commitP95Ms: commitTimings[19],
      commitToPaintMedianMs: paintTimings[10],
    };
  }, emptyDocument);

  const boundDrag = await page.evaluate(async (snapshot) => {
    const editor = (window as unknown as M6Window).__canvasPlayground?.editorA;
    if (editor === undefined) throw new Error('Playground benchmark hooks were not installed.');
    editor.document.load(snapshot);
    await editor.viewport.set({ x: -20, y: -20, zoom: 0.5 });
    const targets = editor.elements.createMany(
      Array.from({ length: 500 }, (_, index) => ({
        type: 'core.rectangle',
        x: (index % 25) * 120,
        y: Math.floor(index / 25) * 120,
        w: 60,
        h: 60,
      })),
    );
    editor.elements.createMany(
      targets.map((target, index) => ({
        type: 'core.arrow',
        x: (index % 25) * 120 + 64,
        y: Math.floor(index / 25) * 120 + 30,
        w: 52,
        h: 0,
        props: {
          points: [
            [0, 0],
            [52, 0],
          ],
          start: { binding: { elementId: target, mode: 'element', gap: 4 } },
          end: {
            binding:
              index % 25 === 24 ? null : { elementId: targets[index + 1], mode: 'element', gap: 4 },
          },
        },
      })),
    );
    const elements = editor.elements.query({ type: 'core.rectangle' });
    const gesture = editor.interactions.begin({
      kind: 'translate',
      elementIds: elements.map((element) => element.id),
    });
    const frameTimings: number[] = [];
    const computeTimings: number[] = [];

    for (let frame = 1; frame <= 120; frame += 1) {
      const start = performance.now();

      for (const element of elements) {
        gesture.preview(element.id, { x: element.x, y: element.y + frame });
      }

      editor.interactions.rendered();
      computeTimings.push(performance.now() - start);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      frameTimings.push(performance.now() - start);
    }

    const commitStart = performance.now();
    gesture.commit({ label: 'Bench bound drag' });
    return { frameTimings, computeTimings, commitMs: performance.now() - commitStart };
  }, emptyDocument);
  runs.dragBound500 = {
    medianMs: percentile(boundDrag.frameTimings, 0.5),
    p95Ms: percentile(boundDrag.frameTimings, 0.95),
    computeP95Ms: percentile(boundDrag.computeTimings, 0.95),
    commitMs: boundDrag.commitMs,
  };

  const hachurePan = await page.evaluate(async (snapshot) => {
    const editor = (window as unknown as M6Window).__canvasPlayground?.editorA;
    if (editor === undefined) throw new Error('Playground benchmark hooks were not installed.');
    editor.document.load(snapshot);
    editor.elements.createMany(
      Array.from({ length: 2_000 }, (_, index) => ({
        type: 'core.rectangle',
        x: (index % 50) * 30,
        y: Math.floor(index / 50) * 22,
        w: 24,
        h: 16,
        style: { fillStyle: index % 2 === 0 ? 'hachure' : 'cross-hatch', fillColor: '#1971c2' },
      })),
    );
    await editor.viewport.set({ x: 0, y: 0, zoom: 0.9 });
    const timings: number[] = [];

    for (let index = 0; index < 120; index += 1) {
      const start = performance.now();
      editor.viewport.panBy(index % 2 === 0 ? 1 : -1, 0);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      timings.push(performance.now() - start);
    }

    return timings;
  }, emptyDocument);
  runs.panHachure2k = {
    medianMs: percentile(hachurePan, 0.5),
    p95Ms: percentile(hachurePan, 0.95),
  };

  const mixed = await page.evaluate((snapshot) => {
    const editor = (window as unknown as M6Window).__canvasPlayground?.editorA;
    if (editor === undefined) throw new Error('Playground benchmark hooks were not installed.');
    editor.document.load(snapshot);
    const inputs: unknown[] = [];

    for (let index = 0; index < 50_000; index += 1) {
      const x = (index % 250) * 40 - 5_000;
      const y = Math.floor(index / 250) * 40 - 4_000;
      const kind = index % 4;
      inputs.push(
        kind === 0
          ? {
              type: 'core.line',
              x,
              y,
              w: 30,
              h: 20,
              props: {
                points: [
                  [0, 0],
                  [15, 20],
                  [30, 0],
                ],
              },
            }
          : kind === 1
            ? {
                type: 'core.freedraw',
                x,
                y,
                w: 30,
                h: 20,
                props: { points: [0, 0, 0.5, 10, 20, 0.5, 20, 5, 0.5, 30, 20, 0.5] },
              }
            : { type: kind === 2 ? 'core.rectangle' : 'core.ellipse', x, y, w: 30, h: 20 },
      );
    }

    editor.elements.createMany(inputs);
    const hitTimings: number[] = [];

    for (let index = 0; index < 10_000; index += 1) {
      const start = performance.now();
      editor.elements.hitTest(
        { x: ((index * 37) % 10_000) - 5_000, y: ((index * 17) % 8_000) - 4_000 },
        { limit: 1 },
      );
      hitTimings.push(performance.now() - start);
    }

    const ids = editor.elements
      .query()
      .slice(0, 10_000)
      .map((element) => element.id);
    const applyStart = performance.now();
    const result = editor.styles.apply(ids, { strokeColor: '#e03131', strokeWidth: 3 });
    return {
      hitTimings,
      applyMs: performance.now() - applyStart,
      applied: result.applied.length,
    };
  }, emptyDocument);
  runs.hitTest50kMixed = {
    medianMs: percentile(mixed.hitTimings, 0.5),
    p95Ms: percentile(mixed.hitTimings, 0.95),
  };
  runs.stylesApply10kMixed = { durationMs: mixed.applyMs, applied: mixed.applied };

  const text = await page.evaluate(async (snapshot) => {
    const editor = (window as unknown as M7Window).__canvasPlayground?.editorA;
    if (editor === undefined) throw new Error('Playground benchmark hooks were not installed.');
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    editor.document.load(snapshot);
    const createStart = performance.now();
    editor.elements.createMany(
      Array.from({ length: 10_000 }, (_, index) => ({
        type: 'core.rectangle',
        x: (index % 100) * 130,
        y: Math.floor(index / 100) * 70,
        w: 120,
        h: 60,
        label: { text: `Label ${index} with a few words` },
      })),
    );
    const createMs = performance.now() - createStart;
    const records = editor.document
      .serialize()
      .records.filter((record) => (record as { kind: string }).kind === 'element');
    const copies = records.map((record) => ({ ...(record as object) }));
    const freshStart = performance.now();

    for (const record of copies) {
      editor.text.layoutOf(record);
    }

    const freshMs = performance.now() - freshStart;
    const warmStart = performance.now();

    for (const record of copies) {
      editor.text.layoutOf(record);
    }

    const warmMs = performance.now() - warmStart;
    const stats = (
      editor.text.measurer() as {
        readonly stats?: { readonly hits: number; readonly misses: number };
      }
    ).stats;

    editor.document.load(snapshot);
    editor.elements.createMany(
      Array.from({ length: 5_000 }, (_, index) => ({
        type: 'core.text',
        x: (index % 50) * 160,
        y: Math.floor(index / 50) * 30,
        w: 1,
        h: 1,
        props: { text: `Text element ${index}`, sizing: 'auto' },
      })),
    );
    await editor.viewport.set({ x: 0, y: 0, zoom: 0.5 });
    const panTimings: number[] = [];

    for (let index = 0; index < 120; index += 1) {
      const start = performance.now();
      editor.viewport.panBy(index % 2 === 0 ? 2 : -2, 0);
      await frame();
      panTimings.push(performance.now() - start);
    }

    const autoIds = editor.elements
      .query({ type: 'core.text' })
      .slice(0, 1_000)
      .map((element) => element.id);
    const applyStart = performance.now();
    editor.styles.apply(autoIds, { fontSize: 28 });
    const fontSizeMs = performance.now() - applyStart;

    editor.document.load(snapshot);
    await editor.viewport.set({ x: 0, y: 0, zoom: 1 });
    editor.text.startCreating({ x: 40, y: 40, sizing: 'fixed', width: 600 });
    let value = 'x'.repeat(900);
    const typingTimings: number[] = [];

    for (let index = 0; index < 100; index += 1) {
      value += index % 8 === 0 ? ' ' : 'a';
      const start = performance.now();
      editor.text.update(value);
      await frame();
      typingTimings.push(performance.now() - start);
    }

    editor.text.stopEditing({ commit: true });
    return { createMs, freshMs, warmMs, stats, panTimings, fontSizeMs, typingTimings };
  }, emptyDocument);
  runs.textLabels10k = {
    createManyMs: text.createMs,
    layoutFreshRecordsMs: text.freshMs,
    layoutWarmMs: text.warmMs,
    measurerHitRate:
      text.stats === undefined
        ? null
        : text.stats.hits / Math.max(1, text.stats.hits + text.stats.misses),
  };
  runs.panText5k = {
    medianMs: percentile(text.panTimings, 0.5),
    p95Ms: percentile(text.panTimings, 0.95),
  };
  runs.stylesApplyFontSize1k = { durationMs: text.fontSizeMs };
  runs.typing1kChars = {
    medianMs: percentile(text.typingTimings, 0.5),
    p95Ms: percentile(text.typingTimings, 0.95),
  };

  const imageRuns = await page.evaluate(async (snapshot) => {
    const hooks = (window as unknown as { __canvasPlayground?: Record<string, unknown> })
      .__canvasPlayground as {
      editorA: {
        document: { load(snapshot: unknown): void };
        transact(
          run: (transaction: {
            assets: { create(input: unknown): string };
            elements: { create(input: unknown): string };
          }) => void,
          options?: unknown,
        ): void;
        viewport: {
          set(state: { x: number; y: number; zoom: number }): Promise<void>;
          panBy(dx: number, dy: number): void;
        };
        assets: {
          state(id: string): string;
          referencedBy(filter?: unknown): readonly string[];
        };
        elements: { createMany(inputs: readonly unknown[]): readonly string[] };
      };
      viewA: { stats(): { images: { images: number; bytes: number; levels: number } } };
    };
    const editor = hooks.editorA;
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const waitReady = async (ids: readonly string[], label: string) => {
      const start = performance.now();

      while (ids.some((id) => editor.assets.state(id) !== 'ready')) {
        if (performance.now() - start > 30_000) {
          throw new Error(
            `${label}: images did not load in time (${ids.map((id) => editor.assets.state(id)).join(',')}).`,
          );
        }

        await frame();
      }

      return performance.now() - start;
    };
    const place = (count: number, assets: number, file: string, width: number, height: number) => {
      const assetIds = Array.from({ length: assets }, (_, index) => `bench-asset-${index}`);
      editor.transact((transaction) => {
        for (const [index, id] of assetIds.entries()) {
          transaction.assets.create({
            id,
            type: 'image',
            status: 'ready',
            src: `/samples/${file}?i=${index}`,
            width,
            height,
          });
        }

        for (let index = 0; index < count; index += 1) {
          transaction.elements.create({
            type: 'core.image',
            x: (index % 25) * 130,
            y: Math.floor(index / 25) * 70,
            w: 120,
            h: 60,
            props: {
              assetId: assetIds[index % assets],
              naturalWidth: width,
              naturalHeight: height,
            },
          });
        }
      });
      return assetIds;
    };

    editor.document.load(snapshot);
    await editor.viewport.set({ x: 0, y: 0, zoom: 0.25 });
    const firstAssets = place(50, 50, 'gradient.png', 400, 200);
    const firstPaintMs = await waitReady(firstAssets, 'first paint');

    editor.document.load(snapshot);
    await editor.viewport.set({ x: 0, y: 0, zoom: 0.25 });
    const panAssets = place(500, 50, 'gradient.png', 400, 200);
    await waitReady(panAssets, 'pan');
    const pan = async () => {
      const timings: number[] = [];

      for (let index = 0; index < 120; index += 1) {
        const start = performance.now();
        editor.viewport.panBy(index % 2 === 0 ? 3 : -3, 0);
        await frame();
        timings.push(performance.now() - start);
      }

      return timings;
    };
    const panQuarter = await pan();
    await editor.viewport.set({ x: 0, y: 0, zoom: 1 });
    const panFull = await pan();

    editor.document.load(snapshot);
    await editor.viewport.set({ x: 0, y: 0, zoom: 0.5 });
    const largeAssets = place(10, 10, 'large.png', 2048, 2048);
    await waitReady(largeAssets, 'large');
    await frame();
    const fullMemory = hooks.viewA.stats().images;
    await editor.viewport.set({ x: 0, y: 0, zoom: 0.05 });
    await frame();
    await frame();
    const zoomedOutMemory = hooks.viewA.stats().images;

    editor.document.load(snapshot);
    const inputs: unknown[] = [];

    for (let index = 0; index < 10_000; index += 1) {
      inputs.push({
        type: index % 2 === 0 ? 'core.image' : 'core.rectangle',
        x: (index % 100) * 20,
        y: Math.floor(index / 100) * 20,
        w: 10,
        h: 10,
        ...(index % 2 === 0
          ? { props: { assetId: `ref-${index % 200}`, naturalWidth: 10, naturalHeight: 10 } }
          : {}),
      });
    }

    editor.elements.createMany(inputs);
    const referenceStart = performance.now();
    const referenced = editor.assets.referencedBy({ visibleTo: { role: 'player' } }).length;
    const referencedByMs = performance.now() - referenceStart;
    editor.document.load(snapshot);
    return {
      firstPaintMs,
      panQuarter,
      panFull,
      fullMemory,
      zoomedOutMemory,
      referencedByMs,
      referenced,
    };
  }, emptyDocument);
  runs.imagesFirstPaint50 = { durationMs: imageRuns.firstPaintMs };
  runs.panImages500Zoom025 = {
    medianMs: percentile(imageRuns.panQuarter, 0.5),
    p95Ms: percentile(imageRuns.panQuarter, 0.95),
  };
  runs.panImages500Zoom1 = {
    medianMs: percentile(imageRuns.panFull, 0.5),
    p95Ms: percentile(imageRuns.panFull, 0.95),
  };
  runs.imageMemory10Large = {
    fullResolution: imageRuns.fullMemory,
    afterZoomOut: imageRuns.zoomedOutMemory,
  };
  runs.referencedBy10k = { durationMs: imageRuns.referencedByMs, assets: imageRuns.referenced };

  const gridRuns = await page.evaluate(async (snapshot) => {
    const editor = (
      window as unknown as {
        __canvasPlayground: {
          editorA: {
            document: { load(snapshot: unknown): void };
            grid: { set(patch: unknown, options?: unknown): void; cellAt(point: unknown): unknown };
            viewport: {
              set(state: { x: number; y: number; zoom: number }): Promise<void>;
              panBy(dx: number, dy: number): void;
            };
            elements: {
              createMany(inputs: readonly unknown[]): readonly string[];
              get(id: string): { x: number; y: number; w: number; h: number } | undefined;
            };
            snapping: { snapBox(box: unknown, options?: unknown): unknown };
          };
        };
      }
    ).__canvasPlayground.editorA;
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const pan = async () => {
      const timings: number[] = [];

      for (let index = 0; index < 60; index += 1) {
        const start = performance.now();
        editor.viewport.panBy(index % 2 === 0 ? 3 : -3, 0);
        await frame();
        timings.push(performance.now() - start);
      }

      return timings;
    };
    const results: Record<string, number[]> = {};

    for (const type of ['square', 'hex-pointy'] as const) {
      editor.document.load(snapshot);
      editor.grid.set({ type, size: 20, majorEvery: type === 'square' ? 5 : undefined });

      for (const zoom of [0.25, 1, 4]) {
        await editor.viewport.set({ x: 0, y: 0, zoom });
        results[`${type}@${zoom}`] = await pan();
      }
    }

    editor.document.load(snapshot);
    const inputs: unknown[] = [];

    for (let index = 0; index < 10_000; index += 1) {
      inputs.push({
        type: 'core.rectangle',
        x: (index % 100) * 60,
        y: Math.floor(index / 100) * 60,
        w: 40,
        h: 40,
      });
    }

    const ids = editor.elements.createMany(inputs);
    await editor.viewport.set({ x: 0, y: 0, zoom: 0.5 });
    const moving = ids.slice(0, 50);
    const box = { minX: 0, minY: 0, maxX: 0, maxY: 0 };

    for (const id of moving) {
      const element = editor.elements.get(id);

      if (element !== undefined) {
        box.maxX = Math.max(box.maxX, element.x + element.w);
        box.maxY = Math.max(box.maxY, element.y + element.h);
      }
    }

    const snapTimings: number[] = [];

    for (let index = 0; index < 120; index += 1) {
      const offset = index * 1.7;
      const start = performance.now();
      editor.snapping.snapBox(
        {
          minX: box.minX + offset,
          minY: box.minY + offset,
          maxX: box.maxX + offset,
          maxY: box.maxY + offset,
        },
        { exclude: moving },
      );
      snapTimings.push(performance.now() - start);
    }

    editor.document.load(snapshot);
    editor.grid.set({ type: 'hex-flat', size: 20, rotation: 0.3 });
    const cellStart = performance.now();

    for (let index = 0; index < 1_000_000; index += 1) {
      editor.grid.cellAt({ x: (index * 7.3) % 5000, y: (index * 3.1) % 5000 });
    }

    const cellAtMs = performance.now() - cellStart;
    editor.document.load(snapshot);
    return { results, snapTimings, cellAtMs };
  }, emptyDocument);

  for (const [key, timings] of Object.entries(gridRuns.results)) {
    runs[`panGrid:${key}`] = {
      medianMs: percentile(timings, 0.5),
      p95Ms: percentile(timings, 0.95),
    };
  }

  runs.snapBox50of10k = {
    medianMs: percentile(gridRuns.snapTimings, 0.5),
    p95Ms: percentile(gridRuns.snapTimings, 0.95),
  };
  runs.cellAt1M = { durationMs: gridRuns.cellAtMs };

  const ioRuns = await page.evaluate(async (snapshot) => {
    const hooks = (
      window as unknown as {
        __canvasPlayground: {
          editorA: {
            document: { load(snapshot: unknown): void; serialize(): unknown };
            elements: { createMany(inputs: readonly unknown[]): readonly string[] };
            selection: { set(ids: readonly string[]): void };
            clipboard: {
              serialize(ids: readonly string[]): unknown;
              paste(payload: unknown): unknown;
            };
            assets: { register(input: unknown): string };
            io: {
              exportDocument(): unknown;
              stringify(file: unknown): string;
              importDocument(input: unknown): unknown;
              exportBundle(options: unknown): Promise<unknown>;
            };
          };
          viewA: { exportImage(options: unknown): Promise<unknown> };
        };
      }
    ).__canvasPlayground;
    const editor = hooks.editorA;
    const shapes = (count: number, columns: number): unknown[] =>
      Array.from({ length: count }, (_, index) => ({
        type: index % 3 === 0 ? 'core.ellipse' : 'core.rectangle',
        x: (index % columns) * 60,
        y: Math.floor(index / columns) * 60,
        w: 40,
        h: 40,
        style: index % 5 === 0 ? { fillStyle: 'hachure', fillColor: '#228be6' } : {},
      }));
    const time = async (run: () => unknown): Promise<number> => {
      const start = performance.now();
      await run();
      return performance.now() - start;
    };

    editor.document.load(snapshot);
    const thousand = editor.elements.createMany(shapes(1_000, 40));
    let payload: unknown;
    const copy1k = await time(() => (payload = editor.clipboard.serialize(thousand)));
    const paste1k = await time(() => editor.clipboard.paste(payload));

    editor.document.load(snapshot);
    editor.elements.createMany(shapes(50_000, 250));
    const json = editor.io.stringify(editor.io.exportDocument());
    editor.document.load(snapshot);
    const import50k = await time(() => editor.io.importDocument(json));

    editor.document.load(snapshot);
    editor.elements.createMany(shapes(10_000, 100));
    const png10k = await time(() => hooks.viewA.exportImage({ format: 'png', scale: 0.5 }));

    editor.document.load(snapshot);
    editor.elements.createMany(shapes(1_000, 40));
    const svg1k = await time(() => hooks.viewA.exportImage({ format: 'svg' }));

    editor.document.load(snapshot);
    const sample = await (await fetch('/samples/quadrants.png')).blob();
    const images = Array.from({ length: 20 }, (_, index) => {
      const assetId = editor.assets.register({
        src: `https://bench.invalid/${index}.png`,
        width: 64,
        height: 64,
      });
      return {
        type: 'core.image',
        x: index * 70,
        y: 0,
        w: 64,
        h: 64,
        props: { assetId, naturalWidth: 64, naturalHeight: 64 },
      };
    });
    editor.elements.createMany(images);
    const bundle20 = await time(() => editor.io.exportBundle({ fetchAsset: async () => sample }));
    editor.document.load(snapshot);
    return { copy1k, paste1k, import50k, png10k, svg1k, bundle20, jsonBytes: json.length };
  }, emptyDocument);

  runs.copy1k = { durationMs: ioRuns.copy1k };
  runs.paste1k = { durationMs: ioRuns.paste1k };
  runs.importJson50k = { durationMs: ioRuns.import50k, bytes: ioRuns.jsonBytes };
  runs.exportPng10k = { durationMs: ioRuns.png10k };
  runs.exportSvg1k = { durationMs: ioRuns.svg1k };
  runs.exportBundle20Images = { durationMs: ioRuns.bundle20 };

  const editorUrl = 'http://localhost:3002';
  let editorRunning = false;

  try {
    editorRunning = (await fetch(editorUrl)).ok;
  } catch (error) {
    if (!(error instanceof TypeError)) {
      throw error;
    }
  }

  if (!editorRunning) {
    editorServer = Bun.spawn([process.execPath, './server.ts'], {
      cwd: join(workspaceRoot, 'apps', 'editor'),
      stdout: 'ignore',
      stderr: 'inherit',
    });
    await waitForServer(editorUrl);
  }

  const uiPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await uiPage.goto(editorUrl);
  await uiPage.waitForFunction(() => Reflect.get(window, '__defaultEditor') !== undefined);
  await uiPage.waitForSelector('[data-testid="layers-panel"]');
  const uiRuns = await uiPage.evaluate(async () => {
    const editor = (
      window as unknown as {
        __defaultEditor: {
          editor: {
            document: { load(snapshot: unknown): void };
            elements: { createMany(inputs: readonly unknown[]): readonly string[] };
            selection: { set(ids: readonly string[]): void; clear(): void };
            viewport: { set(state: unknown): Promise<void>; panBy(x: number, y: number): void };
          };
        };
      }
    ).__defaultEditor.editor;
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const median = (values: number[]) =>
      [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
    const empty = {
      format: 'interactive-canvas-document',
      formatVersion: 1,
      id: 'bench-ui',
      records: [
        {
          kind: 'layer',
          id: 'layer',
          order: 'a0',
          name: 'Main',
          hidden: false,
          locked: false,
          opacity: 1,
        },
      ],
    };
    const shapes = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        type: index % 2 === 0 ? 'core.rectangle' : 'core.ellipse',
        x: (index % 100) * 40,
        y: Math.floor(index / 100) * 40,
        w: 30,
        h: 30,
      }));
    editor.document.load(empty);
    const ids = editor.elements.createMany(shapes(1_000));
    await editor.viewport.set({ x: 0, y: 0, zoom: 1 });
    await frame();
    const pan: number[] = [];

    for (let index = 0; index < 300; index += 1) {
      const start = performance.now();
      editor.viewport.panBy(index % 2 === 0 ? 3 : -3, 0);
      await frame();
      pan.push(performance.now() - start);
    }

    const overlay = document.querySelector('[data-testid="editor-a"] .nx-overlay');
    let overlayMutations = 0;
    const observer = new MutationObserver((records) => {
      overlayMutations += records.length;
    });
    const target = ids[0] as string;
    editor.selection.set([target]);
    await frame();
    await frame();

    if (overlay !== null) {
      observer.observe(overlay, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    }

    for (let index = 0; index < 60; index += 1) {
      editor.viewport.panBy(1, 0);
      await frame();
    }

    await frame();
    const mutationsDuringPan = overlayMutations;
    observer.disconnect();
    const selection: number[] = [];

    for (let index = 0; index < 20; index += 1) {
      const start = performance.now();
      editor.selection.set([ids[index * 10] as string]);
      await frame();
      selection.push(performance.now() - start);
    }

    editor.selection.clear();
    editor.document.load(empty);
    editor.elements.createMany(shapes(50_000));
    await frame();
    await frame();
    const tree = document.querySelector(
      '[data-testid="editor-a"] [data-testid="layers-tree"]',
    ) as HTMLElement | null;
    const scroll: number[] = [];

    for (let index = 1; index <= 30; index += 1) {
      const start = performance.now();

      if (tree !== null) {
        tree.scrollTop = (tree.scrollHeight * index) / 30;
        tree.dispatchEvent(new Event('scroll'));
      }

      await frame();
      scroll.push(performance.now() - start);
    }

    const rendered = tree?.querySelectorAll('[role="treeitem"]').length ?? 0;
    editor.document.load(empty);
    return {
      panMedian: median(pan),
      panP95: [...pan].sort((a, b) => a - b)[Math.floor(pan.length * 0.95)] ?? 0,
      mutationsDuringPan,
      selectionMedian: median(selection),
      scrollMedian: median(scroll),
      rendered,
    };
  });
  await uiPage.close();
  runs.defaultEditorPan300Frames = { medianMs: uiRuns.panMedian, p95Ms: uiRuns.panP95 };
  runs.defaultEditorOverlayMutationsDuring60FramePan = { count: uiRuns.mutationsDuringPan };
  runs.defaultEditorSelectionChange = { medianMs: uiRuns.selectionMedian };
  runs.layersPanelScroll50k = { medianMs: uiRuns.scrollMedian, renderedRows: uiRuns.rendered };

  const mountStart = performance.now();
  const remainingCanvasRoots = await page.evaluate(() => {
    const hooks = (window as BenchWindow).__canvasPlayground;
    if (hooks === undefined) throw new Error('Playground benchmark hooks were not installed.');
    return hooks.mountDisposeCycles(100);
  });

  if (remainingCanvasRoots !== 1) {
    throw new Error(
      `Expected one mounted canvas root after cycling; found ${remainingCanvasRoots}.`,
    );
  }

  runs.mountDispose100 = {
    durationMs: performance.now() - mountStart,
    remainingCanvasRoots,
  };

  Object.assign(runs, serverAuthorityBench());

  const hardwareConcurrency = await page.evaluate(() => navigator.hardwareConcurrency);
  const result = {
    createdAt: new Date().toISOString(),
    machine: {
      platform: process.platform,
      arch: process.arch,
      cpuCount: hardwareConcurrency,
      browser: await browser.version(),
    },
    viewport: await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio,
    })),
    runs,
  };
  const outputDirectory = join(workspaceRoot, 'bench-results');
  await mkdir(outputDirectory, { recursive: true });
  const filename = `m13-${new Date().toISOString().replaceAll(':', '-')}.json`;
  await writeFile(join(outputDirectory, filename), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ file: filename, runs }, null, 2));
} finally {
  await browser?.close();

  if (server !== undefined) {
    server.kill();
    await server.exited;
  }

  if (editorServer !== undefined) {
    editorServer.kill();
    await editorServer.exited;
  }
}
