/**
 * Fails when a published package's JavaScript grows past its budget: the brotli size of every
 * `.mjs` file in `dist/`, so run it after `bun run build`. Raise a budget deliberately, in the
 * same change that explains the growth.
 *
 * `--output=size.json` also writes the sizes for the benchmark history (github-action-benchmark's
 * `customSmallerIsBetter` format).
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { brotliCompressSync } from 'node:zlib';

const ROOT = resolve(import.meta.dir, '..');

/** Brotli kB per package, about 5% above the size when the budget was set. */
const BUDGETS: Readonly<Record<string, number>> = {
  core: 143,
  canvas: 49,
  ui: 52,
  react: 4,
  fonts: 2,
};

function moduleFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? moduleFiles(path) : entry.name.endsWith('.mjs') ? [path] : [];
  });
}

const problems: string[] = [];
const sizes: { name: string; unit: string; value: number }[] = [];

for (const [name, budget] of Object.entries(BUDGETS)) {
  const files = moduleFiles(join(ROOT, 'packages', name, 'dist'));

  if (files.length === 0) {
    problems.push(`@drawback/${name}: no build output; run \`bun run build\` first.`);
    continue;
  }

  const size =
    files.reduce((total, file) => total + brotliCompressSync(readFileSync(file)).byteLength, 0) /
    1000;
  const line = `@drawback/${name}`.padEnd(18) + `${size.toFixed(1)} / ${budget} kB brotli`;
  console.log(line);
  sizes.push({ name: `@drawback/${name}`, unit: 'kB brotli', value: Number(size.toFixed(2)) });

  if (size > budget) {
    problems.push(`${line}: over budget.`);
  }
}

const output = process.argv.find((arg) => arg.startsWith('--output='))?.slice('--output='.length);

if (output !== undefined) {
  writeFileSync(output, JSON.stringify(sizes, null, 2));
}

if (problems.length > 0) {
  console.error(`\n${problems.join('\n')}`);
  process.exit(1);
}
