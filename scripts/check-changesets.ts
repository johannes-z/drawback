/**
 * Rejects `major` changesets while the packages are on 0.x. Changesets turns a major bump of
 * 0.y.z into 1.0.0, so on 0.x breaking changes are `minor` and everything else is `patch`.
 * Going to 1.0.0 is a deliberate release: run the release workflow with version 1.0.0.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');
const CHANGESETS = join(ROOT, '.changeset');
const version = (
  JSON.parse(readFileSync(join(ROOT, 'packages', 'core', 'package.json'), 'utf8')) as {
    readonly version: string;
  }
).version;

if (!version.startsWith('0.')) {
  console.log(`Packages are on ${version}: major changesets are allowed.`);
  process.exit(0);
}

const offending = readdirSync(CHANGESETS)
  .filter((file) => file.endsWith('.md') && file !== 'README.md')
  .filter((file) => {
    const frontmatter = /^---\n([\s\S]*?)\n---/.exec(readFileSync(join(CHANGESETS, file), 'utf8'));
    return /:\s*['"]?major['"]?\s*$/m.test(frontmatter?.[1] ?? '');
  });

if (offending.length > 0) {
  console.error(
    `Packages are on ${version}: use "minor" for breaking changes and "patch" otherwise.\n` +
      `A "major" changeset would release 1.0.0. Change the bump in:\n` +
      offending.map((file) => `  .changeset/${file}`).join('\n'),
  );
  process.exit(1);
}

console.log(`Changesets fit ${version} (no major bumps on 0.x).`);
