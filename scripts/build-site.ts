/**
 * Builds the standalone web app (`apps/web`) into `apps/web/dist` as a static site for GitHub
 * Pages. Asset URLs are relative, so the site works under any base path (e.g. `/drawback/`).
 * The workspace packages are bundled from source through the `source` export condition.
 */
import { rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const outdir = resolve(root, 'apps/web/dist');

await rm(outdir, { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: [resolve(root, 'apps/web/index.html')],
  outdir,
  target: 'browser',
  minify: true,
  splitting: true,
  sourcemap: 'linked',
  // Workspace packages resolve to their TypeScript sources (the `source` export condition).
  conditions: ['source'],
  define: { 'process.env.NODE_ENV': '"production"' },
});

if (!result.success) {
  for (const message of result.logs) {
    console.error(message);
  }

  process.exit(1);
}

// Pages would run Jekyll otherwise, which drops files starting with "_".
await writeFile(resolve(outdir, '.nojekyll'), '');

const bytes = result.outputs.reduce((total, output) => total + output.size, 0);
console.log(
  `Built ${result.outputs.length} files (${(bytes / 1024).toFixed(0)} KiB) into ${outdir}`,
);
