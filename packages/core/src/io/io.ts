import { NotFoundError, PermissionDeniedError, ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { AnyEditor } from '../editor.js';
import type { ElementDefinition } from '../model/elements.js';
import type { AssetId, LayerId } from '../model/ids.js';
import type {
  AssetRecord,
  DocumentRecord,
  DocumentSnapshot,
  ElementRecord,
  GroupRecord,
  JsonObject,
  LayerRecord,
} from '../model/types.js';
import type { AssetBlob, PreparedFile } from '../assets/assets.js';
import { insertRecords, type ClipboardElementHooks } from '../clipboard/insert.js';
import { validateStyleDefaults, type ElementStyleDefaults } from '../model/style.js';

/** The part of the editor this module calls itself. */
type HostEditor = EditorSlice<{
  assets: 'get' | 'prepareFile' | 'settings';
  document: 'load' | 'serialize';
  layers: 'active' | 'get';
  permissions: 'can';
  snapping: 'configure' | 'settings';
  styles: 'defaults' | 'setDefaults';
  transact: true;
  viewport: 'get' | 'set';
}>;
/** Handed to extensions: imports run element paste hooks, which receive the full editor. */
type ExtensionEditor = AnyEditor;

export const FILE_FORMAT = 'drawback/file';
export const FILE_FORMAT_VERSION = 1;
export const BUNDLE_FORMAT = 'drawback/bundle';
export const BUNDLE_FORMAT_VERSION = 1;
const MAX_FILE_CHARACTERS = 200 * 1024 * 1024;
const MAX_EXTRA_BYTES = 1024 * 1024;
const DEFAULT_BUNDLE_BYTES = 200 * 1024 * 1024;
const NAMESPACED_KEY = /^[a-zA-Z][a-zA-Z0-9-]*(?:\.[a-zA-Z0-9-]+)+$/;

/** Optional editor preferences; never applied unless asked. */
export interface FilePreferences {
  readonly styleDefaults?: ElementStyleDefaults;
  readonly snapping?: JsonObject;
}

/** Optional view state; loaders may ignore it. */
export interface FileView {
  readonly viewport: {
    readonly x: number;
    readonly y: number;
    readonly zoom: number;
  };
}

export interface DocumentFile {
  readonly format: typeof FILE_FORMAT;
  readonly formatVersion: typeof FILE_FORMAT_VERSION;
  readonly document: DocumentSnapshot;
  readonly preferences?: FilePreferences;
  readonly view?: FileView;
  readonly meta?: JsonObject;
}

export interface BundleAsset {
  readonly mime: string;
  readonly bytes: number;
  /** Base64 encoded bytes. */
  readonly data: string;
  readonly hash?: string;
}

export interface DocumentBundle {
  readonly format: typeof BUNDLE_FORMAT;
  readonly formatVersion: typeof BUNDLE_FORMAT_VERSION;
  readonly file: DocumentFile;
  readonly assets: Readonly<Record<string, BundleAsset>>;
}

export interface ExportDocumentOptions {
  readonly preferences?: boolean;
  readonly view?: boolean;
  readonly pendingAssets?: 'error' | 'omit' | 'keep';
  readonly meta?: JsonObject;
}

export interface ImportOptions {
  readonly mode?: 'replace' | 'merge';
  readonly applyPreferences?: boolean;
  readonly applyView?: boolean;
  /** Merge only: also take the file's grid. */
  readonly mergeSettings?: boolean;
  /**
   * Merge only: the layer that takes the file. Its top-level layers nest inside it and elements
   * on no imported layer go there (default: the active layer, with the file's layers on top).
   */
  readonly into?: LayerId;
  /**
   * Merge only: file layers whose id the document already has are not added again; what is on and
   * in them goes into the document's layer of that id.
   */
  readonly reuseLayers?: boolean;
  /** Replace only: keep local history (default cleared). */
  readonly keepHistory?: boolean;
}

export interface ImportReport {
  readonly mode: 'replace' | 'merge';
  readonly elements: number;
  readonly layers: number;
  readonly groups: number;
  readonly assets: number;
  readonly unknownTypes: readonly string[];
  readonly skipped: readonly string[];
  readonly pendingAssets: readonly string[];
  readonly preferencesApplied: boolean;
  readonly viewApplied: boolean;
}

export interface BundleExportOptions {
  readonly maxBytes?: number;
  /** Fetches an asset's bytes; defaults to the resolver and `fetch`. */
  readonly fetchAsset?: (asset: AssetRecord) => Promise<AssetBlob>;
}

export interface BundleExportResult {
  readonly bundle: DocumentBundle;
  /** Assets that could not be embedded and stay URL-only. */
  readonly unembedded: readonly {
    readonly id: string;
    readonly reason: string;
  }[];
}

export type DocumentMigration = (file: JsonObject) => JsonObject;

export interface IoApi {
  exportDocument(options?: ExportDocumentOptions): DocumentFile;
  stringify(file: DocumentFile | DocumentBundle, options?: { readonly space?: number }): string;
  /** Validates and migrates a file without changing the editor. */
  parse(input: unknown): DocumentFile;
  importDocument(input: unknown, options?: ImportOptions): ImportReport;
  exportBundle(options?: BundleExportOptions): Promise<BundleExportResult>;
  parseBundle(input: unknown): DocumentBundle;
  importBundle(input: unknown, options?: ImportOptions): Promise<ImportReport>;
  registerDocumentMigration(fromVersion: number, migrate: DocumentMigration): () => void;
}

export interface IoImportEvent {
  readonly mode: 'replace' | 'merge';
  readonly report: ImportReport;
}

export interface IoExportEvent {
  readonly kind: 'document' | 'bundle';
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseJson(input: unknown, what: string): unknown {
  if (typeof input !== 'string') {
    return input;
  }

  if (input.length > MAX_FILE_CHARACTERS) {
    throw new ValidationError(`${what} exceeds ${MAX_FILE_CHARACTERS} characters.`);
  }

  try {
    return JSON.parse(input);
  } catch (error) {
    throw new ValidationError(`${what} is not valid JSON.`, error);
  }
}

function base64Encode(bytes: Uint8Array): string {
  const encode = (globalThis as { btoa?: (data: string) => string }).btoa;

  if (encode === undefined) {
    throw new ValidationError('Base64 encoding is unavailable in this environment.');
  }

  let binary = '';
  const chunk = 0x8000;

  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }

  return encode(binary);
}

/**
 * Decodes a bundle's embedded assets into prepared files, keyed by the bundle's asset ids, and
 * returns the document records with those assets turned pending with the files' details.
 */
export async function prepareBundle(
  bundle: DocumentBundle,
  prepareFile: (file: AssetBlob) => Promise<PreparedFile>,
): Promise<{ records: DocumentRecord[]; files: Map<string, PreparedFile> }> {
  const BlobConstructor = (
    globalThis as {
      Blob?: new (parts: unknown[], options?: { type?: string }) => AssetBlob;
    }
  ).Blob;

  if (BlobConstructor === undefined) {
    throw new ValidationError('Blob is unavailable in this environment.');
  }

  const files = new Map<string, PreparedFile>();

  for (const [id, entry] of Object.entries(bundle.assets)) {
    const bytes = base64Decode(entry.data);
    files.set(id, await prepareFile(new BlobConstructor([bytes], { type: entry.mime })));
  }

  const records = bundle.file.document.records.map((record): DocumentRecord => {
    const file = record.kind === 'asset' ? files.get(record.id) : undefined;

    if (record.kind !== 'asset' || file === undefined) {
      return record;
    }

    const { src: _src, hash: _hash, ...rest } = record;
    void _src;
    void _hash;
    return {
      ...rest,
      status: 'pending',
      mime: file.mime,
      bytes: file.bytes,
      ...(file.width === undefined ? {} : { width: file.width }),
      ...(file.height === undefined ? {} : { height: file.height }),
    } as AssetRecord;
  });
  return { records, files };
}

function base64Decode(data: string): Uint8Array {
  const decode = (globalThis as { atob?: (data: string) => string }).atob;

  if (decode === undefined) {
    throw new ValidationError('Base64 decoding is unavailable in this environment.');
  }

  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
    throw new ValidationError('Bundle asset data is not valid base64.');
  }

  const binary = decode(data);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

export class IoController {
  readonly api: IoApi;
  readonly #migrations = new Map<number, DocumentMigration>();

  readonly #host: EditingHost<HostEditor, ExtensionEditor>;
  readonly #dependencies: {
    readonly definitionOf: (type: string) => ElementDefinition | undefined;
    readonly migrateSnapshot: (snapshot: unknown) => DocumentSnapshot;
    readonly localFile: (id: AssetId) => PreparedFile | undefined;
    readonly attachFile: (id: AssetId, prepared: PreparedFile) => void;
  };

  constructor(
    host: EditingHost<HostEditor, ExtensionEditor>,
    dependencies: {
      readonly definitionOf: (type: string) => ElementDefinition | undefined;
      readonly migrateSnapshot: (snapshot: unknown) => DocumentSnapshot;
      readonly localFile: (id: AssetId) => PreparedFile | undefined;
      readonly attachFile: (id: AssetId, prepared: PreparedFile) => void;
    },
  ) {
    this.#host = host;
    this.#dependencies = dependencies;
    this.api = {
      exportDocument: (options) => this.#exportDocument(options),
      stringify: (file, options) => JSON.stringify(file, null, options?.space),
      parse: (input) => this.#parse(input),
      importDocument: (input, options) =>
        this.#importFile(this.#parse(input, (options?.mode ?? 'replace') !== 'replace'), options),
      exportBundle: (options) => this.#exportBundle(options),
      parseBundle: (input) => this.#parseBundle(input),
      importBundle: (input, options) => this.#importBundle(input, options),
      registerDocumentMigration: (fromVersion, migrate) => {
        if (!Number.isInteger(fromVersion) || fromVersion >= FILE_FORMAT_VERSION) {
          throw new ValidationError(
            `Migrations must start below the current format version ${FILE_FORMAT_VERSION}.`,
          );
        }

        this.#migrations.set(fromVersion, migrate);
        return () => {
          if (this.#migrations.get(fromVersion) === migrate) {
            this.#migrations.delete(fromVersion);
          }
        };
      },
    };
  }

  #exportDocument(options: ExportDocumentOptions = {}): DocumentFile {
    const editor = this.#host.editor;
    const document = editor.document.serialize(
      options.pendingAssets === undefined ? {} : { pendingAssets: options.pendingAssets },
    );
    const file: Record<string, unknown> = {
      format: FILE_FORMAT,
      formatVersion: FILE_FORMAT_VERSION,
      document,
    };

    if (options.preferences === true) {
      const snapping = editor.snapping.settings();
      file.preferences = {
        styleDefaults: { ...editor.styles.defaults() },
        snapping: { ...snapping } as unknown as JsonObject,
      };
    }

    if (options.view === true) {
      const viewport = editor.viewport.get();
      file.view = {
        viewport: { x: viewport.x, y: viewport.y, zoom: viewport.zoom },
      };
    }

    if (options.meta !== undefined) {
      file.meta = this.#validateMeta(options.meta);
    }

    this.#host.emit('io.export', { kind: 'document' });
    return Object.freeze(file) as unknown as DocumentFile;
  }

  #validateMeta(meta: unknown): JsonObject {
    if (!isObject(meta)) {
      throw new ValidationError('File meta must be an object.');
    }

    for (const key of Object.keys(meta)) {
      if (key !== 'app' && key !== 'exportedAt' && !NAMESPACED_KEY.test(key)) {
        throw new ValidationError(`File meta key "${key}" must be namespaced.`);
      }
    }

    if (JSON.stringify(meta).length > MAX_EXTRA_BYTES) {
      throw new ValidationError('File meta is too large.');
    }

    return meta as JsonObject;
  }

  #migrate(file: Record<string, unknown>): Record<string, unknown> {
    let current = file;
    let version = current.formatVersion;

    if (typeof version !== 'number' || !Number.isInteger(version)) {
      throw new ValidationError('File formatVersion must be an integer.');
    }

    if (version > FILE_FORMAT_VERSION) {
      throw new ValidationError(
        `File format version ${version} is newer than supported version ${FILE_FORMAT_VERSION}.`,
      );
    }

    while (version < FILE_FORMAT_VERSION) {
      const migration = this.#migrations.get(version);

      if (migration === undefined) {
        throw new ValidationError(`No migration from file format version ${version}.`);
      }

      current = {
        ...migration(current as JsonObject),
        formatVersion: version + 1,
      };
      version += 1;
    }

    return current;
  }

  /** `normalizeDocument: false` leaves record validation to `document.load` (replace imports). */
  #parse(input: unknown, normalizeDocument = true): DocumentFile {
    const value = parseJson(input, 'Document file');

    if (!isObject(value) || value.format !== FILE_FORMAT) {
      throw new ValidationError('Not a canvas document file.');
    }

    const migrated = this.#migrate(value);

    for (const key of Object.keys(migrated)) {
      if (!['format', 'formatVersion', 'document', 'preferences', 'view', 'meta'].includes(key)) {
        throw new ValidationError(`Unknown document file field "${key}".`);
      }
    }

    const document = normalizeDocument
      ? this.#dependencies.migrateSnapshot(migrated.document)
      : migrated.document;
    const file: Record<string, unknown> = {
      format: FILE_FORMAT,
      formatVersion: FILE_FORMAT_VERSION,
      document,
    };

    if (migrated.preferences !== undefined) {
      file.preferences = this.#validatePreferences(migrated.preferences);
    }

    if (migrated.view !== undefined) {
      file.view = this.#validateView(migrated.view);
    }

    if (migrated.meta !== undefined) {
      file.meta = this.#validateMeta(migrated.meta);
    }

    return Object.freeze(file) as unknown as DocumentFile;
  }

  #validatePreferences(value: unknown): FilePreferences {
    if (!isObject(value) || JSON.stringify(value).length > MAX_EXTRA_BYTES) {
      throw new ValidationError('File preferences must be a small object.');
    }

    return {
      ...(value.styleDefaults === undefined
        ? {}
        : {
            styleDefaults: validateStyleDefaults(value.styleDefaults, 'preferences.styleDefaults'),
          }),
      ...(isObject(value.snapping) ? { snapping: value.snapping as JsonObject } : {}),
    };
  }

  #validateView(value: unknown): FileView {
    const viewport = isObject(value) && isObject(value.viewport) ? value.viewport : undefined;
    const finite = (entry: unknown) => typeof entry === 'number' && Number.isFinite(entry);

    if (
      viewport === undefined ||
      !finite(viewport.x) ||
      !finite(viewport.y) ||
      !finite(viewport.zoom) ||
      (viewport.zoom as number) <= 0
    ) {
      throw new ValidationError('File view must have a finite viewport.');
    }

    return {
      viewport: {
        x: viewport.x as number,
        y: viewport.y as number,
        zoom: viewport.zoom as number,
      },
    };
  }

  #importFile(file: DocumentFile, options: ImportOptions = {}): ImportReport {
    const editor = this.#host.editor;
    const mode = options.mode ?? 'replace';
    let skipped: string[] = [];

    if (mode === 'replace') {
      if (!editor.permissions.can('core.manage-layers')) {
        throw new PermissionDeniedError('core.manage-layers', 'the editor');
      }

      editor.document.load(
        file.document,
        options.keepHistory === true ? { keepHistory: true } : {},
      );
    } else {
      const result = this.#mergeRecords(file.document.records, options);
      skipped = result.skipped;
    }

    const records = file.document.records;
    const elements = records.filter((record): record is ElementRecord => record.kind === 'element');
    const unknownTypes = [
      ...new Set(
        elements
          .filter((element) => this.#dependencies.definitionOf(element.type) === undefined)
          .map((element) => element.type),
      ),
    ];

    const preferencesApplied = options.applyPreferences === true && file.preferences !== undefined;

    if (preferencesApplied && file.preferences !== undefined) {
      if (file.preferences.styleDefaults !== undefined) {
        editor.styles.setDefaults(file.preferences.styleDefaults);
      }

      if (file.preferences.snapping !== undefined) {
        try {
          editor.snapping.configure(file.preferences.snapping as never);
        } catch (error) {
          this.#host.report(error, 'import preferences');
        }
      }
    }

    const viewApplied = options.applyView === true && file.view !== undefined;

    if (viewApplied && file.view !== undefined) {
      void editor.viewport.set(file.view.viewport);
    }

    const report: ImportReport = Object.freeze({
      mode,
      elements: elements.length - skipped.length,
      layers: records.filter((record) => record.kind === 'layer').length,
      groups: records.filter((record) => record.kind === 'group').length,
      assets: records.filter((record) => record.kind === 'asset').length,
      unknownTypes,
      skipped,
      pendingAssets: records
        .filter(
          (record): record is AssetRecord => record.kind === 'asset' && record.status === 'pending',
        )
        .map((record) => record.id),
      preferencesApplied,
      viewApplied,
    });
    this.#host.emit('io.import', { mode, report });
    return report;
  }

  #mergeRecords(
    records: readonly DocumentRecord[],
    options: ImportOptions,
    beforeCommit?: (assetMap: ReadonlyMap<string, AssetId>) => void,
  ): { skipped: string[] } {
    const editor = this.#host.editor;
    const elements = records.filter((record): record is ElementRecord => record.kind === 'element');
    const exists = (id: LayerId): boolean =>
      options.reuseLayers === true && editor.layers.get(id) !== undefined;
    const layers = records.filter(
      (record): record is LayerRecord => record.kind === 'layer' && !exists(record.id),
    );
    const groups = records.filter((record): record is GroupRecord => record.kind === 'group');
    const assets = records.filter((record): record is AssetRecord => record.kind === 'asset');
    const target = options.into ?? editor.layers.active();

    if (options.into !== undefined && editor.layers.get(options.into) === undefined) {
      throw new NotFoundError(`Layer "${options.into}" does not exist.`);
    }

    const result = insertRecords(
      this.#host.extensionEditor,
      (type) => this.#dependencies.definitionOf(type),
      (type): ClipboardElementHooks | undefined => this.#dependencies.definitionOf(type)?.clipboard,
      { elements, groups, assets, layers },
      {
        offset: { x: 0, y: 0 },
        sameDocument: false,
        label: 'Import',
        layerFor: (element) => {
          if (exists(element.layerId)) {
            return element.layerId;
          }

          if (target === undefined) {
            throw new ValidationError('There is no layer to import into.');
          }

          return target;
        },
        parentFor: (layer) =>
          layer.parentId !== undefined && exists(layer.parentId) ? layer.parentId : options.into,
        ...(beforeCommit === undefined
          ? {}
          : { beforeCommit: (maps) => beforeCommit(maps.assets) }),
      },
      () => this.#host.nextId(),
    );
    const settings = records.find((record) => record.kind === 'settings');

    if (
      options.mergeSettings === true &&
      settings?.kind === 'settings' &&
      settings.grid !== undefined
    ) {
      editor.transact((transaction) => transaction.settings.update({ grid: settings.grid }), {
        label: 'Import grid',
      });
    }

    return { skipped: result.skipped.map((entry) => entry.id) };
  }

  async #fetchBytes(asset: AssetRecord, options: BundleExportOptions): Promise<AssetBlob> {
    if (options.fetchAsset !== undefined) {
      return options.fetchAsset(asset);
    }

    const local = this.#dependencies.localFile(asset.id);

    if (local !== undefined) {
      return local.file;
    }

    const fetcher = (
      globalThis as {
        fetch?: (url: string) => Promise<{ ok: boolean; status: number; blob(): Promise<unknown> }>;
      }
    ).fetch;

    if (fetcher === undefined || asset.src === undefined) {
      throw new ValidationError('The asset has no fetchable source.');
    }

    let url = asset.src;
    const resolver = this.#host.editor.assets.settings().resolver;

    if (resolver !== undefined) {
      const controller = new (
        globalThis as unknown as {
          AbortController: new () => { signal: never };
        }
      ).AbortController();
      const resolved = await resolver.resolve(asset, {
        signal: controller.signal,
        purpose: 'export',
      });

      if (isObject(resolved) && typeof resolved.url === 'string') {
        url = resolved.url;
      } else {
        return resolved as AssetBlob;
      }
    }

    const response = await fetcher(url);

    if (!response.ok) {
      throw new ValidationError(`HTTP ${response.status}`);
    }

    return (await response.blob()) as AssetBlob;
  }

  async #exportBundle(options: BundleExportOptions = {}): Promise<BundleExportResult> {
    const file = this.#exportDocument({ pendingAssets: 'keep' });
    const maxBytes = options.maxBytes ?? DEFAULT_BUNDLE_BYTES;
    const maxFile = this.#host.editor.assets.settings().maxFileBytes;
    const assets: Record<string, BundleAsset> = {};
    const unembedded: { id: string; reason: string }[] = [];
    let total = 0;

    for (const record of file.document.records) {
      if (record.kind !== 'asset') {
        continue;
      }

      try {
        const blob = await this.#fetchBytes(record, options);

        if (blob.size > maxFile) {
          throw new ValidationError(`larger than ${maxFile} bytes`);
        }

        if (total + blob.size > maxBytes) {
          throw new ValidationError(`bundle limit of ${maxBytes} bytes reached`);
        }

        // Opening the bundle rejects unusable images, so they must not get into it.
        await this.#host.editor.assets.prepareFile(blob);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        total += bytes.length;
        assets[record.id] = {
          mime: record.mime ?? blob.type ?? 'application/octet-stream',
          bytes: bytes.length,
          data: base64Encode(bytes),
          ...(record.hash === undefined ? {} : { hash: record.hash }),
        };
      } catch (error) {
        unembedded.push({
          id: record.id,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }

    this.#host.emit('io.export', { kind: 'bundle' });
    return {
      bundle: Object.freeze({
        format: BUNDLE_FORMAT,
        formatVersion: BUNDLE_FORMAT_VERSION,
        file,
        assets,
      }),
      unembedded,
    };
  }

  #parseBundle(input: unknown): DocumentBundle {
    const value = parseJson(input, 'Bundle');

    if (!isObject(value) || value.format !== BUNDLE_FORMAT) {
      throw new ValidationError('Not a canvas bundle.');
    }

    if (value.formatVersion !== BUNDLE_FORMAT_VERSION) {
      throw new ValidationError(
        `Unsupported bundle format version ${String(value.formatVersion)}.`,
      );
    }

    const file = this.#parse(value.file);
    const rawAssets = isObject(value.assets) ? value.assets : {};
    const assets: Record<string, BundleAsset> = {};

    for (const [id, entry] of Object.entries(rawAssets)) {
      if (!isObject(entry) || typeof entry.data !== 'string' || typeof entry.mime !== 'string') {
        throw new ValidationError(`Bundle asset "${id}" is malformed.`);
      }

      assets[id] = {
        mime: entry.mime,
        bytes: typeof entry.bytes === 'number' ? entry.bytes : 0,
        data: entry.data,
        ...(typeof entry.hash === 'string' ? { hash: entry.hash } : {}),
      };
    }

    return Object.freeze({
      format: BUNDLE_FORMAT,
      formatVersion: BUNDLE_FORMAT_VERSION,
      file,
      assets,
    });
  }

  async #importBundle(input: unknown, options: ImportOptions = {}): Promise<ImportReport> {
    const bundle = this.#parseBundle(input);
    const { records, files: prepared } = await prepareBundle(bundle, (file) =>
      this.#host.editor.assets.prepareFile(file),
    );
    const mode = options.mode ?? 'replace';
    const document: DocumentSnapshot = { ...bundle.file.document, records };

    if (mode === 'replace') {
      for (const [id, file] of prepared) {
        this.#dependencies.attachFile(id as AssetId, file);
      }

      return this.#importFile({ ...bundle.file, document }, options);
    }

    const editor = this.#host.editor;
    const skipped = this.#mergeRecords(records, options, (assetMap) => {
      for (const [id, file] of prepared) {
        const target = assetMap.get(id);

        if (target !== undefined && editor.assets.get(target) === undefined) {
          this.#dependencies.attachFile(target, file);
        }
      }
    }).skipped;
    const report: ImportReport = Object.freeze({
      mode: 'merge',
      elements: records.filter((record) => record.kind === 'element').length - skipped.length,
      layers: records.filter((record) => record.kind === 'layer').length,
      groups: records.filter((record) => record.kind === 'group').length,
      assets: records.filter((record) => record.kind === 'asset').length,
      unknownTypes: [],
      skipped,
      pendingAssets: [...prepared.keys()],
      preferencesApplied: false,
      viewApplied: false,
    });
    this.#host.emit('io.import', { mode: 'merge', report });
    return report;
  }
}
