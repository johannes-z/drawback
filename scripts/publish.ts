/**
 * Publishes every public workspace package whose current version is not on npm yet, then lets
 * changesets create the git tags (`@drawback/core@1.2.0`, …).
 *
 * Packages are packed with `bun pm pack`, which rewrites `workspace:` ranges to real versions
 * (`changeset publish` would ship them verbatim), and the tarballs are published with
 * `npm publish`, which adds npm provenance in CI (GitHub Actions OIDC; also enables npm trusted
 * publishing). Already published versions are skipped, so the script is safe to re-run after a
 * partial failure. Pass `--dry-run` to pack and check without publishing.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');
const PACKS = join(ROOT, 'temp', 'packs');
const dryRun = process.argv.includes('--dry-run');
const provenance = process.env.GITHUB_ACTIONS === 'true';

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly private?: boolean;
}

async function published(name: string, version: string): Promise<boolean> {
  const response = await fetch(
    `https://registry.npmjs.org/${name.replace('/', '%2F')}/${encodeURIComponent(version)}`,
  );
  return response.ok;
}

async function run(command: readonly string[], cwd: string): Promise<string> {
  const child = Bun.spawn([...command], { cwd, stdout: 'pipe', stderr: 'inherit' });
  const output = await new Response(child.stdout).text();
  process.stdout.write(output);

  if ((await child.exited) !== 0) {
    throw new Error(`${command.join(' ')} failed in ${cwd}`);
  }

  return output;
}

rmSync(PACKS, { recursive: true, force: true });
mkdirSync(PACKS, { recursive: true });

const packages = readdirSync(join(ROOT, 'packages'))
  .map((name) => join(ROOT, 'packages', name))
  .map((directory) => ({
    directory,
    manifest: JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as Manifest,
  }))
  .filter(({ manifest }) => manifest.private !== true);

let count = 0;

for (const { directory, manifest } of packages) {
  const id = `${manifest.name}@${manifest.version}`;

  if (await published(manifest.name, manifest.version)) {
    console.log(`${id} is already published`);
    continue;
  }

  console.log(`Publishing ${id}`);
  const before = new Set(readdirSync(PACKS));
  await run(['bun', 'pm', 'pack', '--destination', PACKS, '--quiet'], directory);
  const tarball = readdirSync(PACKS).find((file) => !before.has(file));

  if (tarball === undefined) {
    throw new Error(`bun pm pack produced no tarball for ${id}`);
  }

  await run(
    [
      'npm',
      'publish',
      join(PACKS, tarball),
      '--access',
      'public',
      ...(provenance ? ['--provenance'] : []),
      ...(dryRun ? ['--dry-run'] : []),
    ],
    ROOT,
  );
  count += 1;
}

if (count > 0 && !dryRun) {
  // Prints "New tag: …" lines, which changesets/action turns into GitHub releases.
  await run(['bunx', 'changeset', 'tag'], ROOT);
}

console.log(
  dryRun ? `Dry run: ${count} package(s) would be published.` : `Published ${count} package(s).`,
);
