/**
 * Dev-server plugin: resolves `@drawback/*` imports to the packages' TypeScript sources
 * (the `source` export condition) instead of their built `dist/`, so the apps hot-reload on
 * edits anywhere in `packages/*` without a build step. Registered for `Bun.serve` HTML bundles
 * via `[serve.static] plugins` in bunfig.toml.
 */
import type { BunPlugin } from 'bun';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PACKAGES = resolve(import.meta.dir, '../packages');
const SPECIFIER = /^@drawback\/([^/]+)(\/.*)?$/;

type ExportEntry = string | { readonly source?: string } | null | undefined;
const exportsCache = new Map<string, Record<string, ExportEntry> | null>();

function exportsOf(name: string): Record<string, ExportEntry> | null {
  let cached = exportsCache.get(name);

  if (cached === undefined) {
    const manifest = join(PACKAGES, name, 'package.json');
    cached = existsSync(manifest)
      ? ((JSON.parse(readFileSync(manifest, 'utf8')) as { exports?: Record<string, ExportEntry> })
          .exports ?? null)
      : null;
    exportsCache.set(name, cached);
  }

  return cached;
}

const sourcePlugin: BunPlugin = {
  name: 'drawback-source',
  setup(build) {
    build.onResolve({ filter: SPECIFIER }, (args) => {
      const match = SPECIFIER.exec(args.path);
      const name = match?.[1];

      if (name === undefined) {
        return undefined;
      }

      const entry = exportsOf(name)?.[`.${match?.[2] ?? ''}`];
      const source = typeof entry === 'object' && entry !== null ? entry.source : undefined;

      // Subpaths without a `source` condition (styles.css, fonts/files/*) resolve normally.
      return source === undefined ? undefined : { path: join(PACKAGES, name, source) };
    });
  },
};

export default sourcePlugin;
