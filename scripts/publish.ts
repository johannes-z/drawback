/**
 * Publishes every public workspace package whose current version is not on npm yet, then creates
 * one git tag and GitHub release for the version (`v0.2.0`; `v0.3.0-rc.…` as a prerelease), with
 * the notes from the packages' changelogs. The packages share one version, so one tag covers all.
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
 *
 * `--tag=rc` publishes prereleases under that npm dist-tag instead of `latest`. It refuses stable
 * versions, so a stable version can never go out under a prerelease tag.
 *
 * The release needs the GitHub CLI (`gh`), signed in or with `GH_TOKEN` set, as in CI. It targets
 * `GITHUB_SHA` in CI and `HEAD` locally, and is skipped when it already exists, so re-runs are
 * safe.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');
const PACKS = join(ROOT, 'temp', 'packs');
const dryRun = process.argv.includes('--dry-run');
const provenance = process.env.GITHUB_ACTIONS === 'true';
const otp = process.argv.find((argument) => argument.startsWith('--otp='));
const tag = process.argv.find((argument) => argument.startsWith('--tag='))?.slice('--tag='.length);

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

  if (tag !== undefined && !manifest.version.includes('-')) {
    throw new Error(`${id} is not a prerelease and cannot be published under the "${tag}" tag`);
  }

  console.log(`Publishing ${id}${tag === undefined ? '' : ` (${tag})`}`);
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
      // Explicit, because npm refuses an implicit `latest` below a higher published version.
      '--tag',
      tag ?? 'latest',
      ...(otp === undefined ? [] : [otp]),
      ...(dryRun ? ['--dry-run'] : []),
    ],
    ROOT,
  );
  count += 1;
}

/** The changelog section of `version`, without the "Updated dependencies" lists. */
function changelogSection(directory: string, version: string): string {
  const changelog = readFileSync(join(directory, 'CHANGELOG.md'), 'utf8');
  const start = changelog.indexOf(`\n## ${version}\n`);

  if (start < 0) {
    return '';
  }

  const body = changelog.slice(start + `\n## ${version}\n`.length);
  const end = body.indexOf('\n## ');
  const lines = (end < 0 ? body : body.slice(0, end))
    .replace(/^- Updated dependencies.*\n(?: {2}- .*\n?)*/gm, '')
    // Release candidates list bumped dependencies as bare `- @scope/name@version` lines.
    .replace(/^ *- @[\w.-]+\/[\w.-]+@\S+\n?/gm, '')
    .split('\n');
  // Drop headings left without entries, e.g. "Patch Changes" that only updated dependencies.
  const kept: string[] = [];

  for (const [index, line] of lines.entries()) {
    const next = lines.slice(index + 1).find((candidate) => candidate.trim() !== '');

    if (line.startsWith('### ') && (next === undefined || next.startsWith('### '))) {
      continue;
    }

    kept.push(line);
  }

  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function releaseNotes(version: string): string {
  const notes = packages
    .map(({ directory, manifest }) => ({
      name: manifest.name,
      section: changelogSection(directory, version),
    }))
    .filter(({ section }) => section !== '')
    .map(({ name, section }) => `## ${name}\n\n${section.replace(/^### /gm, '#### ')}`)
    .join('\n\n');
  return notes === '' ? 'No changes besides dependency updates.' : notes;
}

async function createRelease(version: string): Promise<void> {
  const name = `v${version}`;
  const exists = Bun.spawnSync(['gh', 'release', 'view', name], { cwd: ROOT });

  if (exists.exitCode === 0) {
    console.log(`GitHub release ${name} already exists`);
    return;
  }

  const notesPath = join(PACKS, 'release-notes.md');
  writeFileSync(notesPath, releaseNotes(version));
  const target = process.env.GITHUB_SHA ?? (await run(['git', 'rev-parse', 'HEAD'], ROOT)).trim();
  await run(
    [
      'gh',
      'release',
      'create',
      name,
      '--target',
      target,
      '--title',
      name,
      '--notes-file',
      notesPath,
      ...(version.includes('-') ? ['--prerelease', '--latest=false'] : ['--latest']),
    ],
    ROOT,
  );
}

const versions = [...new Set(packages.map(({ manifest }) => manifest.version))];

if (versions.length !== 1) {
  throw new Error(`Expected one shared version, found ${versions.join(', ')}`);
}

const version = versions[0] as string;

if (dryRun) {
  console.log(`\nRelease notes for v${version}:\n\n${releaseNotes(version)}\n`);
} else if (count > 0) {
  await createRelease(version);
}

console.log(
  dryRun ? `Dry run: ${count} package(s) would be published.` : `Published ${count} package(s).`,
);
