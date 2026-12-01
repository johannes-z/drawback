import type { AssetId, ElementId, LayerId } from '../model/ids.js';
import type { AssetCreateInput } from '../model/record-inputs.js';
import type { AssetRecord, ElementRecord, JsonObject, JsonValue } from '../model/types.js';

/** Minimal `AbortSignal` shape so core stays DOM-free; real signals satisfy it. */
export interface AbortSignalLike {
  readonly aborted: boolean;
  addEventListener(
    type: 'abort',
    listener: () => void,
    options?: { readonly once?: boolean },
  ): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

/** Minimal `Blob`/`File` shape accepted for local files. */
export interface AssetBlob {
  readonly size: number;
  readonly type: string;
  readonly name?: string;
  slice(start?: number, end?: number, contentType?: string): AssetBlob;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface ResolvedAssetSource {
  readonly url: string;
  readonly crossOrigin?: 'anonymous' | 'use-credentials';
  /** Epoch milliseconds after which the URL must be resolved again. */
  readonly expiresAt?: number;
}

/** `display` loads pixels for the canvas; `export` reads them for image or bundle exports. */
export type AssetResolvePurpose = 'display' | 'export';

export interface AssetResolver {
  resolve(
    asset: AssetRecord,
    context: { readonly signal: AbortSignalLike; readonly purpose: AssetResolvePurpose },
  ): Promise<ResolvedAssetSource | AssetBlob> | ResolvedAssetSource | AssetBlob;
}

export interface AssetUploadResult {
  readonly src: string;
  readonly width?: number;
  readonly height?: number;
  readonly hash?: string;
  readonly data?: JsonObject;
}

export interface AssetUploader {
  upload(
    file: AssetBlob,
    context: {
      readonly assetId: AssetId;
      readonly name?: string;
      readonly mime: string;
      readonly signal: AbortSignalLike;
    },
  ): Promise<AssetUploadResult>;
}

export type AssetLoadSource =
  | {
      readonly kind: 'url';
      readonly url: string;
      readonly crossOrigin?: 'anonymous' | 'use-credentials';
    }
  | { readonly kind: 'blob'; readonly blob: AssetBlob };

export interface AssetDimensions {
  readonly width: number;
  readonly height: number;
}

/** Decodes and caches pixels for assets; installed by a view package (e.g. the canvas). */
export interface AssetLoader {
  load(request: {
    readonly assetId: AssetId;
    readonly source: AssetLoadSource;
    readonly signal: AbortSignalLike;
  }): Promise<AssetDimensions>;
  /** Reads dimensions without caching the decoded image. */
  probe?(source: AssetLoadSource, signal: AbortSignalLike): Promise<AssetDimensions>;
  release(assetId: AssetId): void;
}

export type AssetState = 'idle' | 'loading' | 'ready' | 'error' | 'missing' | 'pending';

export interface AssetInfo {
  readonly state: AssetState;
  /** A local file backs this asset on this client (pending flow). */
  readonly local: boolean;
  /** Pixels are decoded and drawable (also true for a pending local file). */
  readonly decoded: boolean;
  readonly uploading: boolean;
  readonly error?: string;
}

export type PendingAssetsPolicy = 'error' | 'omit' | 'keep';

export interface AssetSettings {
  readonly resolver?: AssetResolver;
  readonly uploader?: AssetUploader;
  /** Host URI schemes accepted in `src` besides http(s) and relative URLs. */
  readonly schemes: readonly string[];
  readonly maxFileBytes: number;
  readonly allowSvg: boolean;
  readonly pendingAssets: PendingAssetsPolicy;
  /** Opens a file picker; the canvas package installs a default `<input type="file">`. */
  readonly pickFiles?: (options: { readonly multiple: boolean }) => Promise<readonly AssetBlob[]>;
  /** Veto (`false`) or allow an insertion from paste, drop, picker or API. */
  readonly beforeInsert?: (insert: AssetInsertRequest) => boolean | Promise<boolean>;
}

/** Partial settings; `undefined` removes an optional hook (resolver, uploader, picker). */
export type AssetSettingsPatch = {
  readonly [Key in keyof AssetSettings]?: AssetSettings[Key] | undefined;
};

export interface AssetInsertRequest {
  readonly source: 'paste' | 'drop' | 'picker' | 'api' | 'url';
  readonly file?: AssetBlob;
  readonly url?: string;
}

export interface AssetReferenceFilter {
  readonly layerIds?: readonly LayerId[];
  /** Only elements this actor may view (`core.view` through the permission resolver). */
  readonly visibleTo?: JsonValue;
  readonly includeHidden?: boolean;
}

export interface PreparedFile {
  readonly file: AssetBlob;
  readonly mime: string;
  readonly bytes: number;
  readonly width?: number;
  readonly height?: number;
  readonly name?: string;
}

export interface AssetStateEvent {
  readonly id: AssetId;
  readonly state: AssetState;
  readonly error?: string;
}

export interface AssetUnreferencedEvent {
  readonly id: AssetId;
}

export interface AssetUploadEvent {
  readonly id: AssetId;
  readonly phase: 'start' | 'done' | 'error';
  readonly error?: string;
}

export interface AssetsApi {
  configure(settings: AssetSettingsPatch): AssetSettings;
  settings(): AssetSettings;
  register(input: AssetCreateInput): AssetId;
  addUrl(
    url: string,
    options?: { readonly id?: AssetId; readonly mime?: string },
  ): Promise<AssetId>;
  addFile(
    file: AssetBlob,
    options?: { readonly id?: AssetId; readonly name?: string },
  ): Promise<AssetId>;
  /** Validates a local file and reads its type and size (no record is created). */
  prepareFile(file: AssetBlob): Promise<PreparedFile>;
  /** Keeps a prepared file for an asset id so the pending record created next uploads it. */
  attachFile(id: AssetId, prepared: PreparedFile): void;
  replace(id: AssetId, source: string | AssetBlob): Promise<void>;
  get(id: AssetId): AssetRecord | undefined;
  list(filter?: { readonly status?: 'ready' | 'pending' }): readonly AssetRecord[];
  state(id: AssetId): AssetState;
  info(id: AssetId): AssetInfo;
  load(id: AssetId): Promise<void>;
  release(id: AssetId): void;
  retry(id: AssetId): Promise<void>;
  flush(): Promise<void>;
  references(id: AssetId): readonly ElementId[];
  referencedBy(filter?: AssetReferenceFilter): readonly AssetId[];
  unreferenced(): readonly AssetId[];
  /** Asset ids an element references through its definition's `assets` hook. */
  assetsOf(element: ElementRecord): readonly AssetId[];
  setLoader(loader: AssetLoader | undefined): () => void;
  /**
   * Where an asset's pixels can be read from on this client: its local file while pending,
   * otherwise the resolver's result or the record's `src`. `undefined` without a source.
   * `purpose` (default `display`) is passed to the resolver.
   */
  source(
    id: AssetId,
    options?: { readonly signal?: AbortSignalLike; readonly purpose?: AssetResolvePurpose },
  ): Promise<AssetLoadSource | undefined>;
}
