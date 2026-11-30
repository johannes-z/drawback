import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const workspaceRoots = ['packages', 'apps'];
const allowedLicenses = new Set([
  '0BSD',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC0-1.0',
  'ISC',
  'MIT',
  'Unlicense',
]);
// Font assets are OFL-1.1; only the fonts package may ship them.
const assetLicenses = new Map([['@drawback/fonts', 'MIT AND OFL-1.1']]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function readManifest(path: string): Promise<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));

  if (!isRecord(parsed)) {
    throw new Error(`Expected a package manifest at ${path}.`);
  }

  return parsed;
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

async function readDependencyManifest(
  dependency: string,
  storeEntries: readonly string[],
): Promise<Record<string, unknown>> {
  const packagePath = join(...dependency.split('/'), 'package.json');
  const candidates = [
    join(projectRoot, 'node_modules', packagePath),
    ...storeEntries.map((entry) =>
      join(projectRoot, 'node_modules', '.bun', entry, 'node_modules', packagePath),
    ),
  ];

  for (const candidate of candidates) {
    try {
      const manifest = await readManifest(candidate);

      if (manifest.name === dependency) {
        return manifest;
      }
    } catch (error) {
      if (!isMissingFile(error)) {
        throw error;
      }
    }
  }

  throw new Error(`Unable to find the package manifest for "${dependency}".`);
}

function directDependencyNames(manifest: Record<string, unknown>): string[] {
  const dependencies = new Set<string>();

  for (const section of ['dependencies', 'devDependencies']) {
    const value = manifest[section];

    if (isRecord(value)) {
      for (const name of Object.keys(value)) {
        dependencies.add(name);
      }
    }
  }

  return [...dependencies];
}

async function findWorkspaceManifests(): Promise<string[]> {
  const manifests = [join(projectRoot, 'package.json')];

  for (const rootName of workspaceRoots) {
    const root = join(projectRoot, rootName);
    let entries;

    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch (error) {
      if (isMissingFile(error)) {
        continue;
      }

      throw error;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }

      const manifestPath = join(root, entry.name, 'package.json');

      try {
        await readFile(manifestPath, 'utf8');
        manifests.push(manifestPath);
      } catch (error) {
        if (!isMissingFile(error)) {
          throw error;
        }
      }
    }
  }

  return manifests;
}

const workspaceEntries = await Promise.all(
  (await findWorkspaceManifests()).map(async (path) => ({
    path,
    manifest: await readManifest(path),
  })),
);
const workspacePackages = new Map<string, Record<string, unknown>>();

for (const { manifest } of workspaceEntries) {
  if (typeof manifest.name === 'string') {
    workspacePackages.set(manifest.name, manifest);
  }
}

const storeEntries = (
  await readdir(join(projectRoot, 'node_modules', '.bun'), {
    withFileTypes: true,
  })
)
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

for (const { manifest } of workspaceEntries) {
  const dependencies = directDependencyNames(manifest);

  for (const dependency of dependencies) {
    const dependencyManifest =
      workspacePackages.get(dependency) ?? (await readDependencyManifest(dependency, storeEntries));
    const license = dependencyManifest.license;

    if (
      typeof license !== 'string' ||
      (!allowedLicenses.has(license) && assetLicenses.get(dependency) !== license)
    ) {
      throw new Error(
        `Dependency "${dependency}" declares a missing or unapproved license: ${String(license)}.`,
      );
    }
  }
}

console.log('Direct dependency licenses are on the allowlist.');
