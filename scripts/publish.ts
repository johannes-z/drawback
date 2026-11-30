/**
 * Publishes every public workspace package whose current version is not on npm yet, then lets
 * changesets create the git tags (`@drawback/core@1.2.0`, …).
 *
 * Packages are packed with `bun pm pack`, which rewrites `workspace:` ranges to real versions
 * (`changeset publish` would ship them verbatim), and the tarballs are published with
 * `npm publish`, which adds npm provenance in CI (GitHub Actions OIDC; also enables npm trusted
 * publishing). Already published versions are skipped, so the script is safe to re-run after a
 * partial failure. Pass `--dry-run` to pack and check without publishing.
 *
 * Packages go out in dependency order (core before canvas, …). `npm publish` runs attached to
 * the terminal, so npm can ask for two-factor authentication (browser login or one-time
 * password). Pass `--otp=123456` to hand npm a code up front instead.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');
const PACKS = join(ROOT, 'temp', 'packs');
const dryRun = process.argv.includes('--dry-run');
const provenance = process.env.GITHUB_ACTIONS === 'true';
const otp = process.argv.find((argument) => argument.startsWith('--otp='));

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly private?: boolean;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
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

/** Runs a command attached to the terminal, so it can prompt (npm's 2FA). */
async function runInteractive(command: readonly string[], cwd: string): Promise<void> {
  const child = Bun.spawn([...command], { cwd, stdio: ['inherit', 'inherit', 'inherit'] });

  if ((await child.exited) !== 0) {
    throw new Error(`${command.join(' ')} failed in ${cwd}`);
  }
}

/** Orders packages so each comes after the workspace packages it depends on. */
function dependencyOrder<Entry extends { readonly manifest: Manifest }>(
  entries: readonly Entry[],
): Entry[] {
  const byName = new Map(entries.map((entry) => [entry.manifest.name, entry]));
  const ordered: Entry[] = [];
  const visiting = new Set<string>();
  const visit = (entry: Entry): void => {
    const name = entry.manifest.name;

    if (ordered.includes(entry) || visiting.has(name)) {
      return;
    }

    visiting.add(name);

    for (const dependency of Object.keys({
      ...entry.manifest.dependencies,
      ...entry.manifest.peerDependencies,
    })) {
      const target = byName.get(dependency);

      if (target !== undefined) {
        visit(target);
      }
    }

    ordered.push(entry);
  };

  for (const entry of entries) {
    visit(entry);
  }

  return ordered;
}

rmSync(PACKS, { recursive: true, force: true });
mkdirSync(PACKS, { recursive: true });

const packages = dependencyOrder(
  readdirSync(join(ROOT, 'packages'))
    .map((name) => join(ROOT, 'packages', name))
    .map((directory) => ({
      directory,
      manifest: JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as Manifest,
    }))
    .filter(({ manifest }) => manifest.private !== true),
);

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

  await runInteractive(
    [
      'npm',
      'publish',
      join(PACKS, tarball),
      '--access',
      'public',
      ...(provenance ? ['--provenance'] : []),
      ...(otp === undefined ? [] : [otp]),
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
