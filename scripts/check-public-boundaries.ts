import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const consumerRoots = [
  join(projectRoot, 'apps'),
  join(projectRoot, 'packages', 'canvas'),
  join(projectRoot, 'packages', 'react'),
  join(projectRoot, 'packages', 'ui'),
];
const crossPackagePattern =
  /(?:\bfrom\s*|\bimport\s*\(\s*)['"](?:\.\.\/)+(?:packages\/)?(?:core|canvas|react|ui|fonts)\/src\//;
const sourceExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
const privateImportPattern =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"]@drawback\/[^'"]+\/(?:src|dist)\//;

async function sourceFiles(directory: string): Promise<string[]> {
  let entries;

  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return [];
    }

    throw error;
  }

  const files: string[] = [];

  for (const entry of entries) {
    const path = join(directory, entry.name);

    if (entry.isDirectory() && (entry.name === 'node_modules' || entry.name === 'dist')) {
      continue;
    }

    if (entry.isDirectory()) {
      files.push(...(await sourceFiles(path)));
    } else if (entry.isFile() && sourceExtensions.has(path.slice(path.lastIndexOf('.')))) {
      files.push(path);
    }
  }

  return files;
}

for (const root of consumerRoots) {
  for (const file of await sourceFiles(root)) {
    const source = await readFile(file, 'utf8');

    if (privateImportPattern.test(source) || crossPackagePattern.test(source)) {
      throw new Error(`Private package import found in ${file}. Import through package exports.`);
    }
  }
}

console.log('Public package boundary check passed.');
