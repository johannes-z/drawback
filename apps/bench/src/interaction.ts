/**
 * Interaction benchmark: drives the default editor with DOM pointer and wheel events, one per frame,
 * with the frame rate uncapped. Reports the time per frame, so headroom below 16.7 ms is visible.
 *
 *   bun run bench:interaction                      # this checkout
 *   bun run bench:interaction -- ../old .          # compares checkouts, runs interleaved
 *
 * Options: `--runs=5`, `--only=pan`, `--profile` (writes a CPU profile per scenario).
 */
import { chromium, type Browser } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const workspaceRoot = fileURLToPath(new URL('../../../', import.meta.url));
const args = process.argv.slice(2);
const option = (name: string): string | undefined =>
  args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const roots = args.filter((arg) => !arg.startsWith('--')).map((path) => resolve(path));
const checkouts = roots.length === 0 ? [workspaceRoot] : roots;
const runs = Number(option('runs') ?? 5);
const only = option('only');
const profile = args.includes('--profile');

interface Scenario {
  readonly name: string;
  readonly count: number;
  readonly zoom: number;
  readonly action: 'pan' | 'zoom' | 'move-one' | 'move-many' | 'resize' | 'marquee' | 'draw';
}

const scenarios: readonly Scenario[] = [
  { name: 'pan, 1k on screen', count: 10_000, zoom: 0.5, action: 'pan' },
  { name: 'pan, 10k on screen', count: 10_000, zoom: 0.14, action: 'pan' },
  { name: 'zoom, 1k on screen', count: 10_000, zoom: 0.5, action: 'zoom' },
  { name: 'zoom, 10k on screen', count: 10_000, zoom: 0.14, action: 'zoom' },
  { name: 'move 1 element', count: 10_000, zoom: 0.5, action: 'move-one' },
  { name: 'move 500 elements', count: 10_000, zoom: 0.5, action: 'move-many' },
  { name: 'resize 500 elements', count: 10_000, zoom: 0.5, action: 'resize' },
  { name: 'marquee select', count: 10_000, zoom: 0.5, action: 'marquee' },
  { name: 'draw freehand', count: 10_000, zoom: 0.5, action: 'draw' },
];

async function serve(root: string): Promise<ReturnType<typeof Bun.serve>> {
  const build = await Bun.build({
    entrypoints: [join(root, 'apps/editor/index.html')],
    target: 'browser',
    minify: { whitespace: true, syntax: true, identifiers: false },
    conditions: ['source'],
    define: { 'process.env.NODE_ENV': '"production"' },
  });

  if (!build.success) {
    throw new AggregateError(build.logs, `Building ${root} failed.`);
  }

  const files = new Map(build.outputs.map((file) => [file.path.replace(/^\.?\/?/, '/'), file]));
  return Bun.serve({
    port: 0,
    fetch: (request) => {
      const path = new URL(request.url).pathname;
      const file = files.get(path === '/' ? '/index.html' : path);
      return file === undefined
        ? new Response('Not found', { status: 404 })
        : new Response(file, { headers: { 'Content-Type': file.type } });
    },
  });
}

/** Runs in the page: builds the scene, performs the gesture and returns the time per frame. */
async function runScenario(scenario: Scenario): Promise<{ frames: number[]; end: number }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const editor = (window as any).__defaultEditor.editor;
  const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
  const root = document.querySelector('[data-testid="canvas-root"]') as HTMLElement;
  const rect = root.getBoundingClientRect();
  const { count, zoom, action } = scenario;
  editor.selection.clear();
  editor.tools.activate('core.select');
  editor.document.load({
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
  const colors = ['#a5d8ff', '#ffec99', '#b2f2bb', '#ffc9c9'];
  const ids = editor.elements.createMany(
    Array.from({ length: count }, (_, index) => {
      const x = (index % 125) * 80;
      const y = Math.floor(index / 125) * 80;
      const kind = index % 10;

      if (kind === 7) {
        return { type: 'core.text', x, y, w: 60, h: 25, props: { text: 'Label' } };
      }

      if (kind === 8) {
        return {
          type: 'core.arrow',
          x,
          y,
          w: 60,
          h: 40,
          props: {
            points: [
              [0, 0],
              [60, 40],
            ],
          },
        };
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
        style: { fillStyle: kind < 5 ? 'solid' : 'hachure', fillColor: colors[index % 4] },
      };
    }),
  ) as string[];
  await editor.viewport.set({ x: -40, y: -40, zoom });

  // Fonts load after the first paint; then one commit fills the document caches.
  await document.fonts.ready;

  for (let index = 0; index < 20; index += 1) {
    await frame();
  }

  editor.transform.move([ids[0]], { x: 1, y: 0 });

  for (let index = 0; index < 20; index += 1) {
    await frame();
  }

  const pointer = (type: string, x: number, y: number, buttons: number): void => {
    root.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        isPrimary: true,
        pointerType: 'mouse',
        button: type === 'pointermove' ? -1 : 0,
        buttons,
        clientX: rect.left + x,
        clientY: rect.top + y,
      }),
    );
  };
  const wheel = (init: WheelEventInit): void => {
    root.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
        ...init,
      }),
    );
  };
  /** Screen position of a world point. */
  const at = (x: number, y: number) => ({ x: (x + 40) * zoom, y: (y + 40) * zoom });
  // Row 5, column 12: right of the toolbar panels' usual area, a filled rectangle.
  const target = editor.elements.get(ids[125 * 5 + 10]);
  const start = at(target.x + target.w / 2, target.y + target.h / 2);
  let origin = start;
  const pressed = action !== 'pan' && action !== 'zoom';

  if (action === 'move-many' || action === 'resize') {
    const chosen = ids.filter((_, index) => index % 125 < 25 && index < 125 * 20);
    editor.selection.set(chosen);
    await frame();

    if (action === 'resize') {
      const handle = editor.selection.handles().find((entry: { id: string }) => entry.id === 'se');
      const screen = editor.viewport.worldToScreen(handle.position);
      origin = { x: screen.x, y: screen.y };
    }
  } else if (action === 'draw') {
    editor.tools.activate('core.freedraw');
  } else if (action === 'marquee') {
    origin = at(125 * 0 - 10, -10);
  }

  if (pressed) {
    pointer('pointerdown', origin.x, origin.y, 1);
  }

  const frames: number[] = [];
  let last = performance.now();

  for (let index = 0; index < 140; index += 1) {
    if (action === 'pan') {
      wheel({ deltaX: index % 80 < 40 ? 7 : -7, deltaY: index % 80 < 40 ? 4 : -4 });
    } else if (action === 'zoom') {
      // Sweeps over a 4x zoom range, so the redraws a long zoom needs are included.
      wheel({ deltaY: index % 60 < 30 ? -23 : 23, ctrlKey: true });
    } else {
      const step = index + 1;
      pointer(
        'pointermove',
        origin.x + step * (action === 'marquee' ? 4 : 1),
        origin.y + (action === 'draw' ? Math.sin(step / 5) * 40 : step * 0.7),
        pressed ? 1 : 0,
      );
    }

    await frame();
    const now = performance.now();

    if (index >= 20) {
      frames.push(now - last);
    }

    last = now;
  }

  const active = editor.interactions.active() !== undefined || editor.interactions.marquee?.();

  if (pressed && !active) {
    throw new Error(`"${scenario.name}" did not start a gesture.`);
  }

  if (!pressed) {
    return { frames, end: 0 };
  }

  // Work caused by the release: the event itself, then everything in the next frame. Waiting for
  // that frame is not counted.
  const release = performance.now();
  const nextFrame = new Promise<number>((done) => {
    requestAnimationFrame(() => {
      const began = performance.now();
      const channel = new MessageChannel();
      channel.port1.onmessage = () => done(performance.now() - began);
      channel.port2.postMessage(undefined);
    });
  });
  pointer('pointerup', origin.x + 140, origin.y + 98, 0);
  await Promise.resolve();
  const event = performance.now() - release;
  return { frames, end: event + (await nextFrame) };
}

/** Not the median: that would hide frames that redraw everything. */
function mean(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0) / Math.max(1, values.length);
}

async function measure(
  browser: Browser,
  url: string,
  scenario: Scenario,
  profileName: string | undefined,
): Promise<{ readonly frameMs: number; readonly endMs: number }> {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });

  try {
    await page.goto(url);
    await page.waitForFunction(() => Reflect.get(window, '__defaultEditor') !== undefined);
    await page.waitForSelector('[data-testid="canvas-root"]');
    const session =
      profileName === undefined ? undefined : await page.context().newCDPSession(page);
    await session?.send('Profiler.enable');
    await session?.send('Profiler.start');
    const result = await page.evaluate(runScenario, scenario);

    if (session !== undefined && profileName !== undefined) {
      const { profile: data } = await session.send('Profiler.stop');
      await writeFile(profileName, JSON.stringify(data));
    }

    return { frameMs: mean(result.frames), endMs: result.end };
  } finally {
    await page.close();
  }
}

const servers = await Promise.all(checkouts.map(serve));
const browser = await chromium.launch({
  channel: 'chromium',
  args: [
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--use-angle=gl',
    '--disable-frame-rate-limit',
    '--disable-gpu-vsync',
  ],
});

try {
  const outputDirectory = join(workspaceRoot, 'bench-results');
  await mkdir(outputDirectory, { recursive: true });
  const results: Record<string, { frameMs: number; endMs: number }[]> = {};

  for (const scenario of scenarios) {
    if (only !== undefined && !scenario.name.includes(only)) {
      continue;
    }

    const samples = servers.map(() => [] as { frameMs: number; endMs: number }[]);

    for (let run = 0; run < runs; run += 1) {
      for (const [index, server] of servers.entries()) {
        const file = join(
          outputDirectory,
          `${scenario.name.replaceAll(/\W+/g, '-')}-${index}.cpuprofile`,
        );
        samples[index]?.push(
          await measure(browser, server.url.href, scenario, profile ? file : undefined),
        );
      }
    }

    // The fastest run is the least disturbed by other processes.
    const best = samples.map((list) => ({
      frameMs: Math.min(...list.map((sample) => sample.frameMs)),
      endMs: Math.min(...list.map((sample) => sample.endMs)),
    }));
    results[scenario.name] = best;
    const first = best[0];
    const last = best.at(-1);
    const row = (key: 'frameMs' | 'endMs'): string =>
      best.map((entry) => `${entry[key].toFixed(2).padStart(7)} ms`).join(' ') +
      (best.length > 1 && first && last ? ` ${(first[key] / last[key]).toFixed(1)}x` : '');
    console.log(
      scenario.name.padEnd(22),
      'frame',
      row('frameMs'),
      ...(first !== undefined && first.endMs > 0 ? ['| release', row('endMs')] : []),
    );
  }

  await writeFile(
    join(outputDirectory, `interaction-${new Date().toISOString().replaceAll(':', '-')}.json`),
    JSON.stringify({ checkouts, results }, null, 2),
  );
} finally {
  await browser.close();
  await Promise.all(servers.map((server) => server.stop(true)));
}
