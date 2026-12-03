/**
 * Workload benchmark for the default editor: bulk edits, large documents, export, multiplayer,
 * memory, slow devices and startup.
 *
 *   bun run bench:workload                      # this checkout
 *   bun run bench:workload -- ../old .          # compares checkouts, runs interleaved
 *
 * Options: `--runs=3`, `--only=memory`, `--browser=firefox` or `--browser=webkit` (both without memory
 * and slow devices) and `--profile` (writes a CPU profile per scenario, Chromium only).
 *
 * "total" is the time until the result is on screen, "block" the longest time the page could not
 * respond.
 */
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type CDPSession,
  type Page,
} from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import {
  checkouts,
  flag,
  openEditor,
  option,
  serve,
  uncapped,
  workspaceRoot,
  type Checkout,
} from './checkouts.js';

/** Measurement name (with unit) to value; lower is better. */
type Metrics = Record<string, number>;

interface Context {
  readonly page: Page;
  readonly checkout: Checkout;
  readonly session: CDPSession | undefined;
}

interface Scenario {
  readonly name: string;
  readonly viewport?: { readonly width: number; readonly height: number };
  readonly scale?: number;
  /** CPU slowdown factor; Chromium only. */
  readonly slowdown?: number;
  readonly chromiumOnly?: boolean;
  run(context: Context): Promise<Metrics>;
}

/** Helpers installed in the page before it loads. */
function installHelpers(): void {
  const canvases = new Set<WeakRef<HTMLCanvasElement | OffscreenCanvas>>();
  const createElement = Document.prototype.createElement;
  Document.prototype.createElement = function create(this: Document, ...args: [string]) {
    const element = createElement.apply(this, args);

    if (element instanceof HTMLCanvasElement) {
      canvases.add(new WeakRef(element));
    }

    return element;
  } as typeof createElement;

  const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
  const bench = {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    get editor(): any {
      return (Reflect.get(window, '__defaultEditor') as { editor: unknown }).editor;
    },
    frame,
    sleep: (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
    /** Megabytes of pixels held by canvases that are still alive. */
    canvasMegabytes: () =>
      [...canvases].reduce((total, reference) => {
        const canvas = reference.deref();
        return total + (canvas === undefined ? 0 : (canvas.width * canvas.height * 4) / 1e6);
      }, 0),
    /** Mixed shapes, text, arrows and drawings on an 80-unit grid. */
    shapes: (count: number, columns = 125) =>
      Array.from({ length: count }, (_, index) => {
        const x = (index % columns) * 80;
        const y = Math.floor(index / columns) * 80;
        const kind = index % 10;

        if (kind === 7) {
          return { type: 'core.text', x, y, w: 60, h: 25, props: { text: 'Label' } };
        }

        if (kind === 8) {
          const points = [
            [0, 0],
            [60, 40],
          ];
          return { type: 'core.arrow', x, y, w: 60, h: 40, props: { points } };
        }

        if (kind === 9) {
          const points = Array.from({ length: 60 }, (__, at) => [
            at,
            30 + Math.sin(at / 6) * 25,
            0.5,
          ]).flat();
          return { type: 'core.freedraw', x, y, w: 59, h: 55, props: { points } };
        }

        return {
          type: ['core.rectangle', 'core.ellipse', 'core.diamond'][index % 3],
          x,
          y,
          w: 60,
          h: 55,
          style: {
            fillStyle: kind < 5 ? 'solid' : 'hachure',
            fillColor: ['#a5d8ff', '#ffec99', '#b2f2bb', '#ffc9c9'][index % 4],
          },
        };
      }),
    empty: () => {
      bench.editor.selection.clear();
      bench.editor.document.load({
        format: 'interactive-canvas-document',
        formatVersion: 1,
        id: 'bench',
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
      });
    },
    /** Loads `count` shapes and waits until the view has settled. */
    scene: async (count: number, zoom: number): Promise<string[]> => {
      bench.empty();
      const ids = count === 0 ? [] : bench.editor.elements.createMany(bench.shapes(count));
      await bench.editor.viewport.set({ x: -40, y: -40, zoom });
      await document.fonts.ready;
      await bench.sleep(800);
      return ids;
    },
    /** Time of `action` until its result is painted, and the longest gap between tasks. */
    time: async (action: () => unknown): Promise<{ total: number; block: number }> => {
      let running = true;
      let last = performance.now();
      let block = 0;
      // A timer instead of a busy loop: browsers encode images in idle time.
      const tick = (): void => {
        const now = performance.now();
        block = Math.max(block, now - last);
        last = now;

        if (running) {
          setTimeout(tick, 4);
        }
      };
      const start = performance.now();
      last = start;
      setTimeout(tick, 4);
      await action();
      await frame();
      await new Promise((done) => setTimeout(done));
      const total = performance.now() - start;
      await frame();
      running = false;
      return { total, block };
    },
    /** Frame times of `step`, called once per frame. */
    frames: async (count: number, step: (index: number) => unknown): Promise<number[]> => {
      const times: number[] = [];
      let last = performance.now();

      for (let index = 0; index < count; index += 1) {
        step(index);
        await frame();
        const now = performance.now();
        times.push(now - last);
        last = now;
      }

      return times.slice(Math.ceil(count / 10));
    },
    pointer: (type: string, x: number, y: number, pointerType = 'mouse', pointerId = 1) => {
      const root = document.querySelector('[data-testid="canvas-root"]') as HTMLElement;
      const rect = root.getBoundingClientRect();
      root.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId,
          isPrimary: pointerId === 1,
          pointerType,
          button: type === 'pointermove' ? -1 : 0,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: rect.left + x,
          clientY: rect.top + y,
        }),
      );
    },
  };
  Reflect.set(window, '__bench', bench);
}

// The page functions below run in the browser and read the helpers from there.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const __bench: any;

const mean = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0) / Math.max(1, values.length);
const p95 = (values: readonly number[]): number =>
  [...values].sort((left, right) => left - right)[Math.floor(values.length * 0.95)] ?? 0;

interface Timing {
  readonly total: number;
  readonly block: number;
}

const timing = ({ total, block }: Timing): Metrics => ({ 'total ms': total, 'block ms': block });
const frames = (times: readonly number[]): Metrics => ({
  'frame ms': mean(times),
  'p95 ms': p95(times),
});

/** A phone or tablet: touch input, dense screen, slow processor. */
function device(
  name: string,
  width: number,
  height: number,
  scale: number,
  slowdown: number,
): Scenario[] {
  const common = { viewport: { width, height }, scale, slowdown, chromiumOnly: true };
  return [
    {
      ...common,
      name: `${name}: pan`,
      run: async ({ page }) =>
        frames(
          await page.evaluate(async () => {
            await __bench.scene(2_000, 0.5);
            return __bench.frames(80, (index: number) =>
              __bench.editor.viewport.panBy(index % 40 < 20 ? 6 : -6, 3),
            );
          }),
        ),
    },
    {
      ...common,
      name: `${name}: pinch zoom`,
      run: async ({ page }) =>
        frames(
          await page.evaluate(async () => {
            await __bench.scene(2_000, 0.5);
            return __bench.frames(80, (index: number) =>
              __bench.editor.viewport.set({
                x: 0,
                y: 0,
                zoom: 0.5 * 1.04 ** (index % 40 < 20 ? index % 20 : 20 - (index % 20)),
              }),
            );
          }),
        ),
    },
    {
      ...common,
      name: `${name}: draw`,
      run: async ({ page }) =>
        frames(
          await page.evaluate(async () => {
            await __bench.scene(2_000, 0.5);
            __bench.editor.tools.activate('core.freedraw');
            __bench.pointer('pointerdown', 80, 250, 'pen');
            const times = await __bench.frames(80, (index: number) =>
              __bench.pointer('pointermove', 80 + index * 2, 250 + Math.sin(index / 5) * 40, 'pen'),
            );
            __bench.pointer('pointerup', 240, 250, 'pen');
            return times;
          }),
        ),
    },
  ];
}

const scenarios: readonly Scenario[] = [
  {
    name: 'restyle 10k',
    run: async ({ page }) =>
      timing(
        await page.evaluate(async () => {
          const ids = await __bench.scene(10_000, 0.5);
          const change = { strokeColor: '#e03131', strokeWidth: 3 };
          return __bench.time(() => __bench.editor.styles.apply(ids, change));
        }),
      ),
  },
  {
    name: 'create 10k labelled',
    run: async ({ page }) =>
      timing(
        await page.evaluate(async () => {
          await __bench.scene(0, 0.5);
          const inputs = Array.from({ length: 10_000 }, (_, index) => ({
            type: 'core.rectangle',
            x: (index % 125) * 140,
            y: Math.floor(index / 125) * 90,
            w: 120,
            h: 60,
            label: { text: `Label ${index} with words` },
          }));
          return __bench.time(() => __bench.editor.elements.createMany(inputs));
        }),
      ),
  },
  {
    name: 'paste 1k',
    run: async ({ page }) =>
      timing(
        await page.evaluate(async () => {
          const ids = await __bench.scene(10_000, 0.5);
          const payload = __bench.editor.clipboard.serialize(ids.slice(0, 1_000));
          return __bench.time(() => __bench.editor.clipboard.paste(payload));
        }),
      ),
  },
  {
    name: 'move 1k, undo',
    run: async ({ page }) =>
      timing(
        await page.evaluate(async () => {
          const ids = await __bench.scene(10_000, 0.5);
          __bench.editor.transform.move(ids.slice(0, 1_000), { x: 7, y: 0 });
          await __bench.sleep(600);
          return __bench.time(() => __bench.editor.history.undo());
        }),
      ),
  },
  ...(['x', 'style.strokeWidth'] as const).map((path) => ({
    name: `remote change of 1k (${path})`,
    run: async ({ page }: Context) =>
      timing(
        await page.evaluate(async (field) => {
          const ids = await __bench.scene(50_000, 1);
          const json = JSON.stringify({
            format: 'interactive-canvas-changes',
            formatVersion: 1,
            id: 'bench-remote',
            origin: { kind: 'remote' },
            ops: ids.slice(0, 1_000).map((id: string, index: number) => ({
              op: 'patch',
              kind: 'element',
              id,
              set: { [field]: (index % 5) + 3 },
            })),
          });
          return __bench.time(() => {
            const result = __bench.editor.sync.applyChanges(JSON.parse(json));

            if (result.status !== 'applied') {
              throw new Error(JSON.stringify(result).slice(0, 300));
            }
          });
        }, path),
      ),
  })),
  {
    name: 'open 50k document',
    run: async ({ page }) =>
      timing(
        await page.evaluate(async () => {
          await __bench.scene(50_000, 1);
          const { io } = __bench.editor;
          const json = io.stringify(io.exportDocument());
          __bench.empty();
          await __bench.sleep(600);
          return __bench.time(() => io.importDocument(json));
        }),
      ),
  },
  {
    name: 'repaint after pan, 10k',
    run: async ({ page }) => ({
      'block ms': await page.evaluate(async () => {
        await __bench.scene(10_000, 0.14);
        await __bench.frames(30, () => __bench.editor.viewport.panBy(5, 2));
        return (await __bench.time(() => __bench.sleep(900))).block;
      }),
    }),
  },
  {
    name: 'export PNG of 10k',
    run: async ({ page }) =>
      timing(
        await page.evaluate(async () => {
          await __bench.scene(10_000, 0.5);
          let item: Promise<Blob> | undefined;
          Reflect.set(
            window,
            'ClipboardItem',
            class {
              constructor(data: Record<string, Promise<Blob>>) {
                item = Object.values(data)[0];
              }
            },
          );
          Object.defineProperty(navigator, 'clipboard', { value: { write: async () => item } });
          return __bench.time(async () => {
            __bench.editor.commands.execute('ui.copyAsPng');
            const blob = await item;

            if (blob === undefined || blob.size < 10_000) {
              throw new Error('The export produced no image.');
            }
          });
        }),
      ),
  },
  {
    name: 'multiplayer: 10 people move 50 each',
    run: async ({ page }) =>
      frames(
        await page.evaluate(async () => {
          const ids = await __bench.scene(10_000, 0.5);
          const { editor } = __bench;
          const elements = ids.slice(0, 500).map((id: string) => editor.elements.get(id));
          return __bench.frames(120, (index: number) => {
            for (let peer = 0; peer < 10; peer += 1) {
              const patches: Record<string, { x: number; y: number }> = {};

              for (const element of elements.slice(peer * 50, peer * 50 + 50)) {
                patches[element.id] = { x: element.x + index, y: element.y };
              }

              editor.interactions.applyRemotePreview(`bench-${peer}`, {
                previewId: `preview-${peer}`,
                kind: 'translate',
                patches,
                creations: [],
                done: false,
              });
            }
          });
        }),
      ),
  },
  {
    name: 'multiplayer: 10 people commit 5 each',
    run: async ({ page }) =>
      frames(
        await page.evaluate(async () => {
          const ids = await __bench.scene(10_000, 0.5);
          return __bench.frames(120, (index: number) => {
            for (let peer = 0; peer < 10; peer += 1) {
              __bench.editor.sync.applyChanges({
                format: 'interactive-canvas-changes',
                formatVersion: 1,
                id: `bench-${index}-${peer}`,
                origin: { kind: 'remote', peerId: `peer-${peer}` },
                ops: ids.slice(peer * 5, peer * 5 + 5).map((id: string) => ({
                  op: 'patch',
                  kind: 'element',
                  id,
                  set: { y: index },
                })),
              });
            }
          });
        }),
      ),
  },
  {
    name: 'memory: long session',
    chromiumOnly: true,
    run: async ({ page, session }) => {
      const work = (rounds: number) =>
        page.evaluate(async (count) => {
          for (let round = 0; round < count; round += 1) {
            const ids = await __bench.scene(3_000, 0.5);
            const { editor } = __bench;

            for (let index = 0; index < 40; index += 1) {
              editor.selection.set(ids.slice(index, index + 20));
              editor.transform.move(ids.slice(index, index + 20), { x: 3, y: 1 });
              editor.styles.apply(ids.slice(index, index + 5), { strokeWidth: (index % 4) + 1 });
              editor.viewport.panBy(4, 2);
              await __bench.frame();
            }

            for (let index = 0; index < 20; index += 1) {
              editor.history.undo();
            }
          }

          __bench.empty();
          await __bench.sleep(600);
        }, rounds);
      const usage = async () => {
        for (let pass = 0; pass < 3; pass += 1) {
          await session?.send('HeapProfiler.collectGarbage');
        }

        const heap = await session?.send('Runtime.getHeapUsage');
        const dom = await session?.send('Memory.getDOMCounters');
        return {
          heap: (heap?.usedSize ?? 0) / 1e6,
          nodes: dom?.nodes ?? 0,
          listeners: dom?.jsEventListeners ?? 0,
        };
      };
      await work(3);
      const before = await usage();
      await work(12);
      const after = await usage();
      return {
        'heap MB': after.heap,
        'heap growth MB': after.heap - before.heap,
        'DOM node growth': after.nodes - before.nodes,
        'listener growth': after.listeners - before.listeners,
      };
    },
  },
  ...([1, 2] as const).map((scale) => ({
    name: `memory: 10k on a 4K screen${scale === 2 ? ' (Retina)' : ''}`,
    chromiumOnly: true,
    viewport: { width: 3840 / scale, height: 2160 / scale },
    scale,
    run: async ({ page, session }: Context): Promise<Metrics> => {
      const canvas = await page.evaluate(async () => {
        await __bench.scene(10_000, 0.3);
        await __bench.frames(20, () => __bench.editor.viewport.panBy(4, 2));
        await __bench.sleep(600);
        return __bench.canvasMegabytes();
      });
      await session?.send('HeapProfiler.collectGarbage');
      const heap = await session?.send('Runtime.getHeapUsage');
      return { 'canvas MB': canvas, 'heap MB': (heap?.usedSize ?? 0) / 1e6 };
    },
  })),
  ...device('phone', 390, 844, 3, 4),
  ...device('tablet', 1024, 1366, 2, 4),
  {
    name: 'startup',
    slowdown: 4,
    run: async ({ page, checkout }) => {
      const size = (pattern: RegExp): number =>
        checkout.files
          .filter((file) => pattern.test(file.path))
          .reduce((total, file) => total + brotliCompressSync(file.bytes).length, 0) / 1000;
      const ready = await page.evaluate(() => Reflect.get(window, '__ready') as number);
      return {
        'JS kB (brotli)': size(/\.js$/),
        'CSS kB (brotli)': size(/\.css$/),
        'ready ms': ready,
      };
    },
  },
];

async function measure(
  browser: Browser,
  checkout: Checkout,
  scenario: Scenario,
  profileName: string | undefined,
): Promise<Metrics> {
  const page = await browser.newPage({
    viewport: scenario.viewport ?? { width: 1920, height: 1080 },
    deviceScaleFactor: scenario.scale ?? 1,
  });

  try {
    const session =
      browser.browserType().name() === 'chromium'
        ? await page.context().newCDPSession(page)
        : undefined;
    await session?.send('Emulation.setCPUThrottlingRate', { rate: scenario.slowdown ?? 1 });
    await page.addInitScript(installHelpers);
    // Ready: the canvas exists and the frame showing it has been drawn.
    await page.addInitScript(() => {
      const check = (): void => {
        if (document.querySelector('[data-testid="canvas-root"] canvas') === null) {
          requestAnimationFrame(check);
        } else {
          requestAnimationFrame(() =>
            setTimeout(() => Reflect.set(window, '__ready', performance.now())),
          );
        }
      };
      check();
    });
    await openEditor(page, checkout.url);
    await page.waitForFunction(() => Reflect.get(window, '__ready') !== undefined);

    if (profileName !== undefined) {
      await session?.send('Profiler.enable');
      await session?.send('Profiler.start');
    }

    const metrics = await scenario.run({ page, checkout, session });

    if (profileName !== undefined && session !== undefined) {
      const { profile } = await session.send('Profiler.stop');
      await writeFile(profileName, JSON.stringify(profile));
    }

    return metrics;
  } finally {
    await page.close();
  }
}

const runs = Number(option('runs') ?? 3);
const only = option('only');
const engines = { chromium, firefox, webkit };
const engineName = option('browser') ?? 'chromium';

if (!(engineName in engines)) {
  throw new Error(`Unknown browser "${engineName}".`);
}

const engine = engines[engineName as keyof typeof engines];
const selected = scenarios.filter(
  (scenario) =>
    (only === undefined || scenario.name.includes(only)) &&
    (engine === chromium || scenario.chromiumOnly !== true),
);
const served = await Promise.all(checkouts.map(serve));
// WebKit has no switch for its frame rate.
const launchOptions = {
  chromium: uncapped,
  firefox: { firefoxUserPrefs: { 'layout.frame_rate': 0 } },
  webkit: {},
};
const browser = await engine.launch(launchOptions[engineName as keyof typeof engines]);
const outputDirectory = join(workspaceRoot, 'bench-results');
const results: Record<string, Metrics[]> = {};

try {
  await mkdir(outputDirectory, { recursive: true });

  for (const scenario of selected) {
    const samples = served.map(() => [] as Metrics[]);

    for (let run = 0; run < runs; run += 1) {
      for (const [index, checkout] of served.entries()) {
        const file = join(
          outputDirectory,
          `${scenario.name.replaceAll(/\W+/g, '-')}-${index}.cpuprofile`,
        );
        samples[index]?.push(
          await measure(browser, checkout, scenario, flag('profile') ? file : undefined),
        );
      }
    }

    // The lowest run is the least disturbed by other processes.
    const best = samples.map((list) =>
      Object.fromEntries(
        Object.keys(list[0] ?? {}).map((key) => [
          key,
          Math.min(...list.map((sample) => sample[key] ?? Infinity)),
        ]),
      ),
    );
    results[scenario.name] = best;

    for (const key of Object.keys(best[0] ?? {})) {
      const values = best.map((metrics) => metrics[key] ?? 0);
      const first = values[0] ?? 0;
      const last = values.at(-1) ?? 0;
      console.log(
        scenario.name.padEnd(38),
        key.padEnd(17),
        values.map((value) => value.toFixed(1).padStart(9)).join(' '),
        values.length > 1 && first > 0 && last > 0 ? `${(first / last).toFixed(1)}x` : '',
      );
    }
  }

  await writeFile(
    join(outputDirectory, `workload-${new Date().toISOString().replaceAll(':', '-')}.json`),
    JSON.stringify({ checkouts, browser: engine.name(), results }, null, 2),
  );
} finally {
  await browser.close();
  served.forEach((checkout) => checkout.stop());
}
