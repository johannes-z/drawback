/**
 * Enforces the bulletproof-react layering in the React code
 * (https://github.com/alan2207/bulletproof-react/blob/master/docs/project-structure.md):
 *
 *   shared (components, hooks, lib, stores, types, utils) → features → app
 *
 * - shared folders never import `features/` or `app/`;
 * - a feature never imports another feature or `app/` (features are composed in `app/`).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');
const SOURCES = ['packages/ui/src', 'packages/react/src', 'apps/web/src'];
const SHARED = new Set(['components', 'hooks', 'lib', 'stores', 'types', 'utils']);
const IMPORT = /(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;

function files(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** `['features', 'layers']`, `['lib']`, `['app']` or `[]` for files at the source root. */
function area(source: string, path: string): readonly string[] {
  const parts = relative(source, path).split('/');
  return parts.length === 1 ? [] : parts[0] === 'features' ? parts.slice(0, 2) : parts.slice(0, 1);
}

const problems: string[] = [];

for (const sourceDirectory of SOURCES) {
  const source = resolve(ROOT, sourceDirectory);

  for (const file of files(source)) {
    const from = area(source, file);
    const text = readFileSync(file, 'utf8');

    for (const match of text.matchAll(IMPORT)) {
      const target = area(source, resolve(dirname(file), match[1] as string));
      const fromLayer = from[0];
      const toLayer = target[0];
      const where = `${relative(ROOT, file)} imports ${match[1]}`;

      if (
        fromLayer !== undefined &&
        SHARED.has(fromLayer) &&
        (toLayer === 'features' || toLayer === 'app')
      ) {
        problems.push(`${where}: shared code must not depend on ${toLayer}/`);
      } else if (fromLayer === 'features' && toLayer === 'app') {
        problems.push(`${where}: features must not depend on app/`);
      } else if (fromLayer === 'features' && toLayer === 'features' && from[1] !== target[1]) {
        problems.push(`${where}: features must not import other features; compose them in app/`);
      }
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}

console.log('Project structure check passed.');
