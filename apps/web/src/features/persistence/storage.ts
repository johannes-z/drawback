import type { AssetResolver, AssetUploader, ToolDefaults } from '@drawback/core';
import type { ThemeSetting } from '@drawback/ui';

const DOCUMENT_KEY = 'drawback.document';
const VIEWPORT_KEY = 'drawback.viewport';
const THEME_KEY = 'drawback.theme';
const TOOL_DEFAULTS_KEY = 'drawback.toolDefaults';

function read<Value>(key: string): Value | undefined {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? undefined : (JSON.parse(raw) as Value);
  } catch (error) {
    console.error(`Reading "${key}" from localStorage failed`, error);
    return undefined;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.error(`Saving "${key}" to localStorage failed`, error);
  }
}

export const storage = {
  loadDocument: () => read<unknown>(DOCUMENT_KEY),
  saveDocument: (snapshot: unknown) => write(DOCUMENT_KEY, snapshot),
  loadViewport: () => read<{ x: number; y: number; zoom: number }>(VIEWPORT_KEY),
  saveViewport: (viewport: { x: number; y: number; zoom: number }) => write(VIEWPORT_KEY, viewport),
  loadTheme: (): ThemeSetting | undefined => {
    const theme = read<unknown>(THEME_KEY);
    return theme === 'light' || theme === 'dark' || theme === 'system' ? theme : undefined;
  },
  saveTheme: (theme: ThemeSetting) => write(THEME_KEY, theme),
  loadToolDefaults: () => read<unknown>(TOOL_DEFAULTS_KEY),
  saveToolDefaults: (defaults: Readonly<Record<string, ToolDefaults>>) =>
    write(TOOL_DEFAULTS_KEY, defaults),
};

// Images are too large for localStorage: IndexedDB under `local:<assetId>`.
export const LOCAL_SCHEME = 'local';

let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('drawback', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function files<Result>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<Result>,
): Promise<Result> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = run(db.transaction('files', mode).objectStore('files'));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export const localUploader: AssetUploader = {
  async upload(file, context) {
    const blob = new Blob([await file.arrayBuffer()], { type: context.mime });
    await files('readwrite', (store) => store.put(blob, context.assetId));
    return { src: `${LOCAL_SCHEME}:${context.assetId}` };
  },
};

export const localResolver: AssetResolver = {
  async resolve(asset) {
    const src = asset.src ?? '';

    if (!src.startsWith(`${LOCAL_SCHEME}:`)) {
      return { url: src };
    }

    const blob = await files<Blob | undefined>('readonly', (store) =>
      store.get(src.slice(LOCAL_SCHEME.length + 1)),
    );

    if (blob === undefined) {
      throw new Error(`Image ${src} is missing from local storage.`);
    }

    return blob;
  },
};
