import { PendingAssetsError, ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { ElementDefinition } from '../model/elements.js';
import { asAssetId, type AssetId, type ElementId, type LayerId } from '../model/ids.js';
import type { AssetCreateInput } from '../model/record-inputs.js';
import type { AssetRecord, DocumentRecord, ElementRecord } from '../model/types.js';
import type { ChangeSet } from '../tx/change-set.js';
import { IMAGE_MIME_TYPES, MAX_ASSET_DIMENSION, isHostScheme, validateAssetSource } from './url.js';
import { createAbortController, type AbortControllerLike } from './abort.js';
import { AssetReferenceIndex } from './references.js';
import { sniffImageType } from './sniff.js';
import type {
  AbortSignalLike,
  AssetBlob,
  AssetDimensions,
  AssetInfo,
  AssetLoader,
  AssetLoadSource,
  AssetReferenceFilter,
  AssetResolvePurpose,
  AssetSettings,
  AssetSettingsPatch,
  AssetsApi,
  AssetState,
  PreparedFile,
  ResolvedAssetSource,
} from './types.js';

export * from './types.js';
export { sniffImageType } from './sniff.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  document: 'get';
  permissions: 'canAs';
  transact: true;
}>;

interface AssetEntry {
  state?: AssetState | undefined;
  error?: string | undefined;
  loading?: Promise<void> | undefined;
  controller?: AbortControllerLike | undefined;
  loadedSrc?: string | undefined;
  resolved?: ResolvedAssetSource | undefined;
  decoded: boolean;
  file?: PreparedFile | undefined;
  upload?:
    | {
        readonly controller: AbortControllerLike;
        readonly promise: Promise<void>;
      }
    | undefined;
  uploadError?: string | undefined;
}

const DEFAULT_SETTINGS: AssetSettings = Object.freeze({
  schemes: Object.freeze([]),
  maxFileBytes: 50 * 1024 * 1024,
  allowSvg: false,
  pendingAssets: 'error',
});

export interface AssetDependencies {
  readonly definitionOf: (type: string) => ElementDefinition | undefined;
  readonly records: () => Iterable<DocumentRecord>;
}

export class AssetController {
  readonly api: AssetsApi;
  #settingsValue: AssetSettings = DEFAULT_SETTINGS;
  #loader: AssetLoader | undefined;
  readonly #entries = new Map<AssetId, AssetEntry>();
  readonly #references = new AssetReferenceIndex();
  #disposed = false;

  readonly #host: EditingHost<HostEditor>;
  readonly #dependencies: AssetDependencies;

  constructor(host: EditingHost<HostEditor>, dependencies: AssetDependencies) {
    this.#host = host;
    this.#dependencies = dependencies;
    this.api = {
      configure: (settings) => this.#configure(settings),
      settings: () => this.#settingsValue,
      register: (input) => this.#register(input),
      addUrl: (url, options) => this.#addUrl(url, options),
      addFile: (file, options) => this.#addFile(file, options),
      prepareFile: (file) => this.#prepareFile(file),
      attachFile: (id, prepared) => {
        this.#entry(id).file = prepared;
      },
      replace: (id, source) => this.#replace(id, source),
      get: (id) => this.#record(id),
      list: (filter) =>
        [...this.#dependencies.records()].filter(
          (record): record is AssetRecord =>
            record.kind === 'asset' &&
            (filter?.status === undefined || record.status === filter.status),
        ),
      state: (id) => this.#state(id),
      info: (id) => this.#info(id),
      load: (id) => this.#load(id),
      release: (id) => this.#release(id),
      retry: (id) => this.#retry(id),
      flush: () => this.#flush(),
      references: (id) => this.#references.elementsOf(id),
      referencedBy: (filter) => this.#referencedBy(filter),
      unreferenced: () =>
        this.api
          .list()
          .filter((asset) => !this.#references.referenced(asset.id))
          .map((asset) => asset.id),
      assetsOf: (element) => this.assetsOf(element),
      source: (id, options) => this.#source(id, options?.signal, options?.purpose ?? 'display'),
      setLoader: (loader) => {
        const previous = this.#loader;
        this.#loader = loader;

        for (const [id, entry] of this.#entries) {
          entry.controller?.abort();
          entry.controller = undefined;
          entry.loading = undefined;
          entry.decoded = false;

          if (entry.state === 'loading' || entry.state === 'ready') {
            entry.state = undefined;
            this.#emitState(id);
          }
        }

        return () => {
          if (this.#loader === loader) {
            this.api.setLoader(previous);
          }
        };
      },
    };
    this.rebuildReferences();
  }

  dispose(): void {
    this.#disposed = true;

    for (const [id, entry] of this.#entries) {
      entry.controller?.abort();
      entry.upload?.controller.abort();
      this.#loader?.release(id);
    }

    this.#entries.clear();
  }

  #configure(settings: AssetSettingsPatch): AssetSettings {
    const merged: Record<string, unknown> = { ...this.#settingsValue };

    for (const [key, value] of Object.entries(settings)) {
      if (value === undefined) {
        delete merged[key];
      } else {
        merged[key] = value;
      }
    }

    const next = { ...DEFAULT_SETTINGS, ...merged } as AssetSettings;

    for (const scheme of next.schemes) {
      if (!isHostScheme(scheme)) {
        throw new ValidationError(`Asset scheme "${scheme}" is not allowed.`);
      }
    }

    if (!Number.isFinite(next.maxFileBytes) || next.maxFileBytes <= 0) {
      throw new ValidationError('maxFileBytes must be a positive number.');
    }

    if (!['error', 'omit', 'keep'].includes(next.pendingAssets)) {
      throw new ValidationError('pendingAssets must be "error", "omit" or "keep".');
    }

    this.#settingsValue = Object.freeze({
      ...next,
      schemes: Object.freeze([...next.schemes]),
    });

    if (settings.uploader !== undefined) {
      this.#startPendingUploads();
    }

    return this.#settingsValue;
  }

  #entry(id: AssetId): AssetEntry {
    let entry = this.#entries.get(id);

    if (entry === undefined) {
      entry = { decoded: false };
      this.#entries.set(id, entry);
    }

    return entry;
  }

  #record(id: AssetId): AssetRecord | undefined {
    const record = this.#host.editor.document.get('asset', id);
    return record?.kind === 'asset' ? record : undefined;
  }

  #state(id: AssetId): AssetState {
    const record = this.#record(id);

    if (record === undefined) {
      return 'missing';
    }

    const entry = this.#entries.get(id);

    if (record.status === 'pending') {
      return entry?.uploadError !== undefined ? 'error' : 'pending';
    }

    return entry?.state ?? 'idle';
  }

  #info(id: AssetId): AssetInfo {
    const entry = this.#entries.get(id);
    const error = entry?.uploadError ?? entry?.error;
    return Object.freeze({
      state: this.#state(id),
      local: entry?.file !== undefined,
      decoded: entry?.decoded ?? false,
      uploading: entry?.upload !== undefined,
      ...(error === undefined ? {} : { error }),
    });
  }

  #emitState(id: AssetId): void {
    const entry = this.#entries.get(id);
    const error = entry?.uploadError ?? entry?.error;
    this.#host.emit('asset.state', {
      id,
      state: this.#state(id),
      ...(error === undefined ? {} : { error }),
    });
  }

  #schemes(): ReadonlySet<string> {
    return new Set(this.#settingsValue.schemes);
  }

  #validateSource(src: string, context: string): string {
    return validateAssetSource(src, context, this.#schemes());
  }

  #register(input: AssetCreateInput): AssetId {
    if (input.src !== undefined) {
      this.#validateSource(input.src, 'asset');
    }

    return this.#host.editor.transact((transaction) => transaction.assets.create(input), {
      label: 'Add asset',
    });
  }

  async #probe(source: AssetLoadSource): Promise<AssetDimensions | undefined> {
    const probe = this.#loader?.probe;

    if (probe === undefined) {
      return undefined;
    }

    const controller = createAbortController();
    const dimensions = await probe.call(this.#loader, source, controller.signal);
    return dimensions.width > 0 &&
      dimensions.height > 0 &&
      dimensions.width <= MAX_ASSET_DIMENSION &&
      dimensions.height <= MAX_ASSET_DIMENSION
      ? {
          width: Math.round(dimensions.width),
          height: Math.round(dimensions.height),
        }
      : undefined;
  }

  async #addUrl(
    url: string,
    options: { readonly id?: AssetId; readonly mime?: string } = {},
  ): Promise<AssetId> {
    const prepared = await this.prepareUrl(url);
    return this.#register({
      type: 'image',
      status: 'ready',
      ...prepared,
      ...(options.id === undefined ? {} : { id: options.id }),
      ...(options.mime === undefined ? {} : { mime: options.mime }),
    });
  }

  /** Validates a URL and reads the image size through the installed loader. */
  async prepareUrl(url: string): Promise<{ src: string; width?: number; height?: number }> {
    const src = this.#validateSource(url, 'asset');
    let dimensions: AssetDimensions | undefined;

    try {
      dimensions = await this.#probe({ kind: 'url', url: src });
    } catch (error) {
      throw new ValidationError(`Image at "${src}" could not be loaded.`, error);
    }

    this.#assertActive();
    return { src, ...(dimensions === undefined ? {} : dimensions) };
  }

  #assertActive(): void {
    if (this.#disposed) {
      throw new ValidationError('The asset store has been disposed.');
    }
  }

  async #prepareFile(file: AssetBlob): Promise<PreparedFile> {
    if (file === null || typeof file !== 'object' || typeof file.size !== 'number') {
      throw new ValidationError('Expected a file or blob.');
    }

    if (file.size <= 0 || file.size > this.#settingsValue.maxFileBytes) {
      throw new ValidationError(
        `Image files must be between 1 byte and ${this.#settingsValue.maxFileBytes} bytes.`,
      );
    }

    const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
    const mime = sniffImageType(head);

    if (mime === undefined || !IMAGE_MIME_TYPES.includes(mime)) {
      throw new ValidationError('The file is not a supported image.');
    }

    if (mime === 'image/svg+xml' && !this.#settingsValue.allowSvg) {
      throw new ValidationError('SVG files are disabled; enable them with allowSvg.');
    }

    let dimensions: AssetDimensions | undefined;

    try {
      dimensions = await this.#probe({ kind: 'blob', blob: file });
    } catch (error) {
      throw new ValidationError('The image could not be decoded.', error);
    }

    return Object.freeze({
      file,
      mime,
      bytes: file.size,
      ...(dimensions === undefined ? {} : dimensions),
      ...(typeof file.name === 'string' && file.name !== '' ? { name: file.name } : {}),
    });
  }

  /** Record input for a pending asset backed by a prepared local file. */
  pendingInput(prepared: PreparedFile, id?: AssetId): AssetCreateInput {
    return {
      ...(id === undefined ? {} : { id }),
      type: 'image',
      status: 'pending',
      mime: prepared.mime,
      bytes: prepared.bytes,
      ...(prepared.width === undefined ? {} : { width: prepared.width }),
      ...(prepared.height === undefined ? {} : { height: prepared.height }),
    };
  }

  async #addFile(
    file: AssetBlob,
    options: { readonly id?: AssetId; readonly name?: string } = {},
  ): Promise<AssetId> {
    const prepared = await this.#prepareFile(file);
    this.#assertActive();
    const id = asAssetId(options.id ?? this.#host.nextId());
    this.#entry(id).file =
      options.name === undefined ? prepared : Object.freeze({ ...prepared, name: options.name });

    try {
      this.#host.editor.transact(
        (transaction) => transaction.assets.create(this.pendingInput(prepared, id)),
        { label: 'Add image file' },
      );
    } catch (error) {
      this.#entries.delete(id);
      throw error;
    }

    return id;
  }

  async #replace(id: AssetId, source: string | AssetBlob): Promise<void> {
    if (this.#record(id) === undefined) {
      throw new ValidationError(`Asset "${id}" does not exist.`);
    }

    if (typeof source === 'string') {
      const src = this.#validateSource(source, 'asset');
      const dimensions = await this.#probe({ kind: 'url', url: src }).catch(() => undefined);
      this.#assertActive();
      const entry = this.#entry(id);
      entry.file = undefined;
      entry.upload?.controller.abort();
      entry.upload = undefined;
      entry.uploadError = undefined;
      this.#host.editor.transact(
        (transaction) =>
          transaction.assets.update(id, {
            status: 'ready',
            src,
            width: dimensions?.width,
            height: dimensions?.height,
            bytes: undefined,
            hash: undefined,
          }),
        { label: 'Replace image' },
      );
      return;
    }

    const prepared = await this.#prepareFile(source);
    this.#assertActive();
    const entry = this.#entry(id);
    entry.upload?.controller.abort();
    entry.upload = undefined;
    entry.uploadError = undefined;
    entry.file = prepared;
    entry.decoded = false;
    this.#host.editor.transact(
      (transaction) =>
        transaction.assets.update(id, {
          status: 'pending',
          src: undefined,
          mime: prepared.mime,
          bytes: prepared.bytes,
          width: prepared.width,
          height: prepared.height,
          hash: undefined,
        }),
      { label: 'Replace image' },
    );
  }

  async #load(id: AssetId): Promise<void> {
    const record = this.#record(id);
    const entry = this.#entry(id);

    if (record === undefined) {
      if (entry.state !== 'missing') {
        entry.state = 'missing';
        this.#emitState(id);
      }

      return;
    }

    if (this.#loader === undefined) {
      return;
    }

    if (entry.loading !== undefined) {
      return entry.loading;
    }

    if (record.status === 'pending') {
      if (entry.file === undefined || entry.decoded) {
        return;
      }

      return this.#run(
        id,
        entry,
        async (signal) => {
          // The upload may finish first; the asset then waits for this load.
          const uploaded = (): boolean => !signal.aborted && entry.state === 'loading';

          try {
            await this.#loader?.load({
              assetId: id,
              source: { kind: 'blob', blob: (entry.file as PreparedFile).file },
              signal,
            });
          } catch (error) {
            if (uploaded()) {
              entry.state = undefined;
              entry.loadedSrc = undefined;
            }

            throw error;
          }

          entry.decoded = true;

          if (uploaded()) {
            entry.state = 'ready';
          }
        },
        false,
      );
    }

    const src = record.src;

    if (src === undefined) {
      return;
    }

    if (entry.state === 'ready' && entry.loadedSrc === src && entry.decoded) {
      return;
    }

    if (entry.state === 'error' && entry.loadedSrc === src) {
      return;
    }

    return this.#run(
      id,
      entry,
      async (signal) => {
        const loadOnce = async (fresh: boolean): Promise<void> => {
          const source = await this.#resolve(record, entry, signal, fresh, 'display');
          await this.#loader?.load({ assetId: id, source, signal });
        };

        try {
          await loadOnce(false);
        } catch (error) {
          if (signal.aborted || this.#settingsValue.resolver === undefined) {
            throw error;
          }

          await loadOnce(true);
        }

        entry.loadedSrc = src;
        entry.decoded = true;
      },
      true,
      src,
    );
  }

  async #resolve(
    record: AssetRecord,
    entry: AssetEntry,
    signal: AbortSignalLike,
    fresh: boolean,
    purpose: AssetResolvePurpose,
  ): Promise<AssetLoadSource> {
    const resolver = this.#settingsValue.resolver;
    const src = record.src as string;

    if (resolver === undefined) {
      return { kind: 'url', url: src };
    }

    const cached = purpose === 'display' ? entry.resolved : undefined;

    if (
      !fresh &&
      cached !== undefined &&
      entry.loadedSrc === src &&
      (cached.expiresAt === undefined || cached.expiresAt > Date.now() + 5_000)
    ) {
      return {
        kind: 'url',
        url: cached.url,
        ...(cached.crossOrigin === undefined ? {} : { crossOrigin: cached.crossOrigin }),
      };
    }

    const result = await resolver.resolve(record, { signal, purpose });

    if (signal.aborted) {
      throw new ValidationError('Asset load was aborted.');
    }

    if (
      result !== null &&
      typeof result === 'object' &&
      'url' in result &&
      typeof result.url === 'string'
    ) {
      if (purpose === 'display') {
        entry.resolved = result;
      }

      return {
        kind: 'url',
        url: result.url,
        ...(result.crossOrigin === undefined ? {} : { crossOrigin: result.crossOrigin }),
      };
    }

    if (purpose === 'display') {
      entry.resolved = undefined;
    }

    return { kind: 'blob', blob: result as AssetBlob };
  }

  #run(
    id: AssetId,
    entry: AssetEntry,
    task: (signal: AbortSignalLike) => Promise<void>,
    tracksState: boolean,
    src?: string,
  ): Promise<void> {
    const controller = createAbortController();
    entry.controller = controller;
    entry.error = undefined;

    if (tracksState) {
      entry.state = 'loading';
      this.#emitState(id);
    }

    const promise = task(controller.signal).then(
      () => {
        if (entry.controller !== controller || controller.signal.aborted) {
          return;
        }

        entry.controller = undefined;
        entry.loading = undefined;

        if (tracksState) {
          entry.state = 'ready';
        }

        this.#emitState(id);
      },
      (error: unknown) => {
        if (entry.controller !== controller || controller.signal.aborted) {
          return;
        }

        entry.controller = undefined;
        entry.loading = undefined;
        entry.error = error instanceof Error ? error.message : String(error);

        if (tracksState) {
          entry.state = 'error';
          entry.loadedSrc = src;
        }

        this.#emitState(id);
      },
    );
    entry.loading = promise;
    return promise;
  }

  #release(id: AssetId): void {
    const entry = this.#entries.get(id);

    if (entry === undefined) {
      return;
    }

    entry.controller?.abort();
    entry.controller = undefined;
    entry.loading = undefined;
    entry.decoded = false;
    this.#loader?.release(id);

    if (entry.state === 'ready' || entry.state === 'loading' || entry.state === 'error') {
      entry.state = undefined;
      entry.loadedSrc = undefined;
      this.#emitState(id);
    }
  }

  async #retry(id: AssetId): Promise<void> {
    const record = this.#record(id);
    const entry = this.#entries.get(id);

    if (record?.status === 'pending' && entry?.file !== undefined) {
      entry.uploadError = undefined;
      this.#startUpload(id);
      this.#emitState(id);
      return entry.upload?.promise;
    }

    this.#release(id);
    return this.#load(id);
  }

  #startPendingUploads(): void {
    for (const asset of this.api.list({ status: 'pending' })) {
      const entry = this.#entries.get(asset.id);

      if (
        entry?.file !== undefined &&
        entry.upload === undefined &&
        entry.uploadError === undefined
      ) {
        this.#startUpload(asset.id);
      }
    }
  }

  #startUpload(id: AssetId): void {
    const uploader = this.#settingsValue.uploader;
    const entry = this.#entries.get(id);
    const prepared = entry?.file;

    if (
      uploader === undefined ||
      entry === undefined ||
      prepared === undefined ||
      entry.upload !== undefined
    ) {
      return;
    }

    const controller = createAbortController();
    this.#host.emit('asset.upload', { id, phase: 'start' });
    const promise = Promise.resolve()
      .then(() =>
        uploader.upload(prepared.file, {
          assetId: id,
          mime: prepared.mime,
          signal: controller.signal,
          ...(prepared.name === undefined ? {} : { name: prepared.name }),
        }),
      )
      .then(
        (result) => {
          if (controller.signal.aborted || entry.upload?.controller !== controller) {
            return;
          }

          entry.upload = undefined;
          const record = this.#record(id);

          if (record === undefined || record.status !== 'pending') {
            return;
          }

          const src = this.#validateSource(result.src, 'upload result');
          const width = result.width ?? prepared.width;
          const height = result.height ?? prepared.height;

          const sameSize = width === prepared.width && height === prepared.height;

          if (sameSize) {
            // Nothing may have drawn the local file yet; decoding it beats downloading it.
            void this.#load(id).catch(() => undefined);
          }

          if (sameSize && (entry.decoded || entry.loading !== undefined)) {
            entry.state = entry.decoded ? 'ready' : 'loading';
            entry.loadedSrc = src;
          } else {
            entry.state = undefined;
          }

          this.#host.editor.transact(
            (transaction) =>
              transaction.assets.update(id, {
                status: 'ready',
                src,
                ...(width === undefined ? {} : { width }),
                ...(height === undefined ? {} : { height }),
                ...(result.hash === undefined ? {} : { hash: result.hash }),
                ...(result.data === undefined ? {} : { data: result.data }),
              }),
            {
              origin: { kind: 'local-api', source: 'asset-upload' },
              history: 'amend',
              label: 'Upload asset',
            },
          );
          this.#host.emit('asset.upload', { id, phase: 'done' });
        },
        (error: unknown) => {
          if (controller.signal.aborted || entry.upload?.controller !== controller) {
            return;
          }

          entry.upload = undefined;
          entry.uploadError = error instanceof Error ? error.message : String(error);
          this.#host.emit('asset.upload', {
            id,
            phase: 'error',
            error: entry.uploadError,
          });
          this.#emitState(id);
        },
      );
    entry.upload = { controller, promise };
  }

  async #flush(): Promise<void> {
    const uploads = [...this.#entries.values()]
      .map((entry) => entry.upload?.promise)
      .filter((promise): promise is Promise<void> => promise !== undefined);
    await Promise.all(uploads);
    const pending = this.api.list({ status: 'pending' }).map((asset) => asset.id);

    if (pending.length > 0) {
      throw new PendingAssetsError(pending);
    }
  }

  assetsOf(element: ElementRecord): AssetId[] {
    const hook = this.#dependencies.definitionOf(element.type)?.assets;

    if (hook === undefined) {
      return [];
    }

    try {
      return [...new Set(hook(element as never))]
        .filter((id) => typeof id === 'string' && id !== '')
        .map((id) => asAssetId(id));
    } catch (error) {
      this.#host.report(error, `assets:${element.type}`);
      return [];
    }
  }

  #setReferences(id: ElementId, assets: readonly AssetId[], notify: boolean): void {
    for (const released of this.#references.set(id, assets)) {
      if (notify && this.#record(released) !== undefined) {
        this.#host.emit('asset.unreferenced', { id: released });
      }
    }
  }

  rebuildReferences(): void {
    this.#references.clear();

    for (const record of this.#dependencies.records()) {
      if (record.kind === 'element') {
        this.#setReferences(record.id, this.assetsOf(record), false);
      }
    }
  }

  /** Keeps references, loads, uploads and runtime state in step with committed changes. */
  handleDocumentChange(changeSet: ChangeSet): void {
    for (const operation of changeSet.ops) {
      const kind = operation.op === 'put' ? operation.record.kind : operation.kind;
      const id = operation.op === 'put' ? operation.record.id : operation.id;

      if (kind === 'element') {
        const element = this.#host.editor.document.get('element', id);
        this.#setReferences(
          id as ElementId,
          element?.kind === 'element' ? this.assetsOf(element) : [],
          true,
        );
        continue;
      }

      if (kind !== 'asset') {
        continue;
      }

      const assetId = asAssetId(id);
      const record = this.#record(assetId);
      const entry = this.#entries.get(assetId);

      if (record === undefined) {
        if (entry !== undefined) {
          entry.controller?.abort();
          entry.upload?.controller.abort();
          entry.upload = undefined;
          entry.controller = undefined;
          entry.loading = undefined;
          entry.decoded = false;
          entry.state = undefined;
          this.#loader?.release(assetId);
        }

        this.#emitState(assetId);
        continue;
      }

      if (entry === undefined) {
        this.#emitState(assetId);
        continue;
      }

      if (record.status === 'pending') {
        if (
          entry.file !== undefined &&
          entry.upload === undefined &&
          entry.uploadError === undefined
        ) {
          this.#startUpload(assetId);
        }
      } else if (record.src !== entry.loadedSrc) {
        entry.controller?.abort();
        entry.controller = undefined;
        entry.loading = undefined;
        entry.state = undefined;
        entry.error = undefined;
        entry.resolved = undefined;
      }

      this.#emitState(assetId);
    }
  }

  /** Clears runtime state after a document load; local files of surviving pending assets stay. */
  handleLoad(): void {
    for (const [id, entry] of this.#entries) {
      entry.controller?.abort();
      this.#loader?.release(id);

      if (this.#record(id)?.status !== 'pending') {
        entry.upload?.controller.abort();
        this.#entries.delete(id);
      } else {
        entry.controller = undefined;
        entry.loading = undefined;
        entry.decoded = false;
      }
    }

    this.rebuildReferences();
  }

  #referencedBy(filter: AssetReferenceFilter = {}): readonly AssetId[] {
    const editor = this.#host.editor;
    const layerFilter =
      filter.layerIds === undefined ? undefined : new Set<string>(filter.layerIds);
    const result = new Set<AssetId>();

    const layerMatches = (layerId: LayerId): boolean => {
      let current: string | undefined = layerId;
      const seen = new Set<string>();

      while (current !== undefined && !seen.has(current)) {
        seen.add(current);

        if (layerFilter?.has(current) === true) {
          return true;
        }

        const layer = editor.document.get('layer', current);
        current = layer?.kind === 'layer' ? layer.parentId : undefined;
      }

      return false;
    };

    const layerHidden = (layerId: LayerId): boolean => {
      let current: string | undefined = layerId;
      const seen = new Set<string>();

      while (current !== undefined && !seen.has(current)) {
        seen.add(current);
        const layer = editor.document.get('layer', current);

        if (layer?.kind !== 'layer') {
          return false;
        }

        if (layer.hidden) {
          return true;
        }

        current = layer.parentId;
      }

      return false;
    };

    for (const [elementId, assets] of this.#references.entries()) {
      const element = editor.document.get('element', elementId);

      if (element?.kind !== 'element') {
        continue;
      }

      if (layerFilter !== undefined && !layerMatches(element.layerId)) {
        continue;
      }

      if (filter.includeHidden !== true && (element.hidden || layerHidden(element.layerId))) {
        continue;
      }

      if (
        filter.visibleTo !== undefined &&
        !editor.permissions.canAs(filter.visibleTo, 'core.view', element.id)
      ) {
        continue;
      }

      for (const assetId of assets) {
        result.add(assetId);
      }
    }

    return [...result];
  }

  async #source(
    id: AssetId,
    signal: AbortSignalLike | undefined,
    purpose: AssetResolvePurpose,
  ): Promise<AssetLoadSource | undefined> {
    const local = this.#entries.get(id)?.file;

    if (local !== undefined) {
      return { kind: 'blob', blob: local.file };
    }

    const record = this.api.get(id);

    if (record?.src === undefined) {
      return undefined;
    }

    return this.#resolve(
      record,
      this.#entry(id),
      signal ?? createAbortController().signal,
      false,
      purpose,
    );
  }

  /** Local file backing a pending asset on this client, if any. */
  localFile(id: AssetId): PreparedFile | undefined {
    return this.#entries.get(id)?.file;
  }

  /** Pending asset ids in the current document (serialization guard). */
  pendingIds(): AssetId[] {
    return this.api.list({ status: 'pending' }).map((asset) => asset.id);
  }
}
