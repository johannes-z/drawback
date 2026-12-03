import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserType, Page } from '@playwright/test';

export const workspaceRoot = fileURLToPath(new URL('../../../', import.meta.url));

const args = process.argv.slice(2);

export const option = (name: string): string | undefined =>
  args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

export const flag = (name: string): boolean => args.includes(`--${name}`);

const paths = args.filter((arg) => !arg.startsWith('--')).map((path) => resolve(path));

/** The checkouts to compare: the paths given, else this one. */
export const checkouts = paths.length === 0 ? [workspaceRoot] : paths;

export interface Checkout {
  readonly url: string;
  /** Files a browser loads for the default editor. */
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array<ArrayBuffer> }[];
  stop(): void;
}

/** Builds and serves the default editor of a checkout. */
export async function serve(root: string): Promise<Checkout> {
  const build = await Bun.build({
    entrypoints: [join(root, 'apps/editor/index.html')],
    target: 'browser',
    minify: { whitespace: true, syntax: true, identifiers: !flag('profile') },
    conditions: ['source'],
    define: { 'process.env.NODE_ENV': '"production"' },
  });

  if (!build.success) {
    throw new AggregateError(build.logs, `Building ${root} failed.`);
  }

  const served = new Map(build.outputs.map((file) => [file.path.replace(/^\.?\/?/, '/'), file]));
  const server = Bun.serve({
    port: 0,
    fetch: (request) => {
      const path = new URL(request.url).pathname;
      const file = served.get(path === '/' ? '/index.html' : path);
      return file === undefined
        ? new Response('Not found', { status: 404 })
        : new Response(file, { headers: { 'Content-Type': file.type } });
    },
  });
  return {
    url: server.url.href,
    files: await Promise.all(
      [...served].map(async ([path, file]) => ({
        path,
        bytes: new Uint8Array(await file.arrayBuffer()),
      })),
    ),
    stop: () => void server.stop(true),
  };
}

/** Frames as fast as the machine can draw them, so headroom below 16.7 ms is visible. */
export const uncapped: NonNullable<Parameters<BrowserType['launch']>[0]> = {
  channel: 'chromium',
  args: [
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--use-angle=gl',
    '--disable-frame-rate-limit',
    '--disable-gpu-vsync',
    '--js-flags=--expose-gc',
  ],
};

export async function openEditor(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => Reflect.get(window, '__defaultEditor') !== undefined);
  await page.waitForSelector('[data-testid="canvas-root"]');
}
