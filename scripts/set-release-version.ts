/**
 * Sets the version of a release that `changeset version` prepared: every public package gets
 * `<version>`, and the heading and dependency lines changesets just wrote to each changelog
 * follow. Used by the manual release workflow when a version is given explicitly.
 *
 * Usage: bun scripts/set-release-version.ts 0.3.0
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');
const target = process.argv[2] ?? '';

if (!/^\d+\.\d+\.\d+$/.test(target)) {
  console.error(`Expected a stable version such as 0.3.0, got "${target}".`);
  process.exit(1);
}

for (const name of readdirSync(join(ROOT, 'packages'))) {
  const directory = join(ROOT, 'packages', name);
  const manifestPath = join(directory, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    readonly name: string;
    readonly version: string;
    readonly private?: boolean;
  };

  if (manifest.private === true) {
    continue;
  }

  const prepared = manifest.version;
  writeFileSync(
    manifestPath,
    readFileSync(manifestPath, 'utf8').replace(
      `"version": "${prepared}"`,
      `"version": "${target}"`,
    ),
  );

  const changelogPath = join(directory, 'CHANGELOG.md');
  const changelog = readFileSync(changelogPath, 'utf8');
  const next = changelog.indexOf('\n## ', changelog.indexOf(`## ${prepared}`) + 1);
  const end = next < 0 ? changelog.length : next;
  const start = changelog.indexOf(`## ${prepared}`);

  if (start >= 0) {
    const section = changelog
      .slice(start, end)
      .replace(`## ${prepared}`, `## ${target}`)
      .replaceAll(`@${prepared}`, `@${target}`);
    writeFileSync(changelogPath, changelog.slice(0, start) + section + changelog.slice(end));
  }

  console.log(`${manifest.name}: ${prepared} -> ${target}`);
}
