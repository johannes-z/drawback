import type {
  AbortSignalLike,
  AssetBlob,
  AssetDimensions,
  AssetId,
  AssetLoadSource,
  AssetLoader,
} from '@drawback/core';
import { createImageDecoder, levelFactor, type LevelRequest, type LevelSource } from './decoder.js';

interface Level {
  readonly source: LevelSource | HTMLImageElement;
  readonly bytes: number;
  lastUsed: number;
}

/** One image, held as copies shrunk by powers of two (1 is full size). */
interface CacheEntry {
  readonly width: number;
  readonly height: number;
  readonly tainted: boolean;
  /** Encoded data further levels are decoded from; without it they are drawn from level 1. */
  readonly blob?: Blob;
  readonly objectUrl?: string;
  readonly levels: Map<number, Level>;
  /** Level being decoded. */
  pending?: number;
  failed?: boolean;
}

export interface ImageCacheOptions {
  /** A sharper or smaller copy of an image is ready to draw. */
  readonly onLevel?: (assetId: AssetId) => void;
  /** Estimated RGBA bytes kept decoded before least-recently drawn images are evicted. */
  readonly memoryBudget?: number;
  /** Loads images at full size and shrinks them when asked, so every size is there at once. */
  readonly immediate?: boolean;
}

export interface DrawableImage {
  readonly source: CanvasImageSource;
  /** Scale from natural pixels to `source` pixels (1 for full resolution). */
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly tainted: boolean;
}

export interface ImageCache extends AssetLoader {
  drawable(assetId: AssetId, targetWidth: number, targetHeight: number): DrawableImage | undefined;
  /** Marks the start of a frame; images drawn in it are never evicted during it. */
  beginFrame(): void;
  stats(): { readonly images: number; readonly bytes: number; readonly levels: number };
  setEvictionHandler(handler: (assetId: AssetId) => void): void;
  dispose(): void;
}

/** Assumed screen size of images loaded before they are drawn. */
const DEFAULT_REQUEST: LevelRequest = { width: 1024, height: 1024 };
const FULL_SIZE: LevelRequest = { width: Infinity, height: Infinity };
const DEFAULT_BUDGET = 256 * 1024 * 1024;

function abortError(): Error {
  return new Error('The asset load was aborted.');
}

function onAbort(signal: AbortSignalLike, listener: () => void): () => void {
  signal.addEventListener('abort', listener, { once: true });
  return () => signal.removeEventListener('abort', listener);
}

function toBlob(blob: AssetBlob): Blob {
  return blob as unknown as Blob;
}

/** Loads an image element; `pixels` also decodes it, else only its size is known. */
async function loadImageElement(
  document: Document,
  url: string,
  crossOrigin: string | undefined,
  signal: AbortSignalLike,
  pixels: boolean,
): Promise<HTMLImageElement> {
  const image = document.createElement('img');
  image.decoding = 'async';

  if (crossOrigin !== undefined) {
    image.crossOrigin = crossOrigin;
  }

  const stop = onAbort(signal, () => {
    image.src = '';
  });

  try {
    if (pixels) {
      image.src = url;
      await image.decode();
    } else {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('The image could not be loaded.'));
        image.src = url;
      });
    }
  } finally {
    stop();
  }

  if (signal.aborted) {
    throw abortError();
  }

  return image;
}

function dimensionsOf(image: HTMLImageElement): AssetDimensions {
  return {
    width: image.naturalWidth || image.width,
    height: image.naturalHeight || image.height,
  };
}

function bytesOf(size: AssetDimensions, factor: number): number {
  return Math.ceil(size.width / factor) * Math.ceil(size.height / factor) * 4;
}

function closeLevel(level: Level): void {
  if ('close' in level.source) {
    level.source.close();
  }
}

type Loaded =
  | { readonly kind: 'blob'; readonly blob: Blob }
  | {
      readonly kind: 'element';
      readonly image: HTMLImageElement;
      readonly objectUrl?: string;
      readonly tainted: boolean;
    };

/**
 * Browser asset loader. Keeps each image at about the size it is drawn, decoded off the main
 * thread, and evicts what is not on screen by budget.
 */
export function createImageCache(document: Document, options: ImageCacheOptions = {}): ImageCache {
  const budget = options.memoryBudget ?? DEFAULT_BUDGET;
  const decoder = createImageDecoder(document);
  const entries = new Map<AssetId, CacheEntry>();
  /** Last drawn size of images that are not loaded yet. */
  const requested = new Map<AssetId, LevelRequest>();
  let frame = 0;
  let totalBytes = 0;
  let evicted: (assetId: AssetId) => void = () => undefined;
  let disposed = false;

  const drop = (assetId: AssetId): void => {
    const entry = entries.get(assetId);

    if (entry === undefined) {
      return;
    }

    entries.delete(assetId);

    for (const level of entry.levels.values()) {
      totalBytes -= level.bytes;
      closeLevel(level);
    }

    if (entry.objectUrl !== undefined) {
      URL.revokeObjectURL(entry.objectUrl);
    }
  };

  /** Frees what the last frame did not draw, oldest first; visible images always stay. */
  const enforceBudget = (): void => {
    if (totalBytes <= budget) {
      return;
    }

    const stale = [...entries]
      .flatMap(([assetId, entry]) =>
        [...entry.levels].map(([factor, level]) => ({ assetId, entry, factor, level })),
      )
      .filter(({ level }) => level.lastUsed < frame - 1)
      .sort((left, right) => left.level.lastUsed - right.level.lastUsed);

    for (const { assetId, entry, factor, level } of stale) {
      if (totalBytes <= budget) {
        return;
      }

      if (entry.levels.size === 1) {
        drop(assetId);
        evicted(assetId);
      } else if (entry.blob !== undefined || factor !== 1) {
        entry.levels.delete(factor);
        totalBytes -= level.bytes;
        closeLevel(level);
      }
    }
  };

  const addLevel = (entry: CacheEntry, factor: number, source: Level['source']): Level => {
    const level = { source, bytes: bytesOf(entry, factor), lastUsed: frame };
    entry.levels.set(factor, level);
    totalBytes += level.bytes;
    return level;
  };

  const requestLevel = (assetId: AssetId, entry: CacheEntry, request: LevelRequest): void => {
    if (entry.blob === undefined || entry.pending !== undefined || entry.failed === true) {
      return;
    }

    entry.pending = levelFactor(entry.width, entry.height, request);
    decoder.decode(entry.blob, request).then(
      ({ source, factor }) => {
        delete entry.pending;

        if (entries.get(assetId) !== entry || entry.levels.has(factor)) {
          if ('close' in source) {
            source.close();
          }

          return;
        }

        addLevel(entry, factor, source);
        enforceBudget();
        options.onLevel?.(assetId);
      },
      () => {
        // The copy on screen stays; asking again would fail again.
        delete entry.pending;
        entry.failed = true;
      },
    );
  };

  const loadBlobElement = async (blob: AssetBlob, signal: AbortSignalLike): Promise<Loaded> => {
    const objectUrl = URL.createObjectURL(toBlob(blob));

    try {
      return {
        kind: 'element',
        image: await loadImageElement(document, objectUrl, undefined, signal, true),
        objectUrl,
        tainted: false,
      };
    } catch (error) {
      URL.revokeObjectURL(objectUrl);
      throw error;
    }
  };

  const loadBlob = async (blob: AssetBlob, signal: AbortSignalLike): Promise<Loaded> =>
    blob.type.startsWith('image/svg+xml')
      ? loadBlobElement(blob, signal)
      : { kind: 'blob', blob: toBlob(blob) };

  const loadSource = async (source: AssetLoadSource, signal: AbortSignalLike): Promise<Loaded> => {
    if (source.kind === 'blob') {
      return loadBlob(source.blob, signal);
    }

    const url = new URL(source.url, document.baseURI);
    const sameOrigin = url.origin === document.defaultView?.location.origin;
    const controller = new AbortController();
    const stop = onAbort(signal, () => controller.abort());

    try {
      const response = await fetch(url.href, {
        signal: controller.signal,
        mode: 'cors',
        credentials: source.crossOrigin === 'use-credentials' ? 'include' : 'same-origin',
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${url.href}`);
      }

      return await loadBlob((await response.blob()) as unknown as AssetBlob, signal);
    } catch (error) {
      if (signal.aborted) {
        throw abortError();
      }

      if (error instanceof Error && error.message.startsWith('HTTP ')) {
        throw error;
      }

      return {
        kind: 'element',
        image: await loadImageElement(document, url.href, source.crossOrigin, signal, true),
        tainted: source.crossOrigin === undefined && !sameOrigin,
      };
    } finally {
      stop();
    }
  };

  /** Adds a loaded image to the cache with its first level. */
  const store = async (
    assetId: AssetId,
    loaded: Loaded,
    signal: AbortSignalLike,
  ): Promise<AssetDimensions> => {
    const aborted = (): boolean => signal.aborted || disposed;

    if (loaded.kind === 'element') {
      if (aborted()) {
        if (loaded.objectUrl !== undefined) {
          URL.revokeObjectURL(loaded.objectUrl);
        }

        throw abortError();
      }

      drop(assetId);
      const entry: CacheEntry = {
        ...dimensionsOf(loaded.image),
        tainted: loaded.tainted,
        ...(loaded.objectUrl === undefined ? {} : { objectUrl: loaded.objectUrl }),
        levels: new Map(),
      };
      entries.set(assetId, entry);
      addLevel(entry, 1, loaded.image);
      return { width: entry.width, height: entry.height };
    }

    const decoded = await decoder.decode(
      loaded.blob,
      options.immediate === true ? FULL_SIZE : (requested.get(assetId) ?? DEFAULT_REQUEST),
    );

    if (aborted()) {
      if ('close' in decoded.source) {
        decoded.source.close();
      }

      throw abortError();
    }

    drop(assetId);
    const { width, height } = decoded;
    const entry: CacheEntry = {
      width,
      height,
      tainted: false,
      blob: loaded.blob,
      levels: new Map(),
    };
    entries.set(assetId, entry);
    addLevel(entry, decoded.factor, decoded.source);
    return { width, height };
  };

  /** A smaller copy, drawn at once: for elements (SVG, no CORS access) and exports. */
  const shrinkElement = (entry: CacheEntry, factor: number): Level | undefined => {
    const full = entry.levels.get(1);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(entry.width / factor));
    canvas.height = Math.max(1, Math.ceil(entry.height / factor));
    const context = canvas.getContext('2d');

    if (full === undefined || context === null) {
      return undefined;
    }

    context.imageSmoothingQuality = 'high';
    context.drawImage(full.source, 0, 0, canvas.width, canvas.height);
    return addLevel(entry, factor, canvas);
  };

  /** The best existing level: the next sharper one, else the sharpest. */
  const nearestLevel = (entry: CacheEntry, factor: number): Level | undefined => {
    const factors = [...entry.levels.keys()];
    const sharper = factors.filter((candidate) => candidate <= factor);
    return entry.levels.get(sharper.length > 0 ? Math.max(...sharper) : Math.min(...factors));
  };

  return {
    async load(request) {
      const loaded = await loadSource(request.source, request.signal);
      const dimensions = await store(request.assetId, loaded, request.signal).catch(
        async (error: unknown) => {
          if (loaded.kind === 'element' || request.signal.aborted || disposed) {
            throw error;
          }

          // Only image elements draw some formats, such as SVG served without its type.
          const element = await loadBlobElement(
            loaded.blob as unknown as AssetBlob,
            request.signal,
          );
          return store(request.assetId, element, request.signal);
        },
      );
      requested.delete(request.assetId);
      enforceBudget();
      return dimensions;
    },
    async probe(source, signal) {
      if (source.kind === 'url') {
        const url = new URL(source.url, document.baseURI).href;
        return dimensionsOf(await loadImageElement(document, url, undefined, signal, false));
      }

      const url = URL.createObjectURL(toBlob(source.blob));

      try {
        return dimensionsOf(await loadImageElement(document, url, undefined, signal, false));
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    release(assetId) {
      drop(assetId);
    },
    drawable(assetId, targetWidth, targetHeight) {
      const request = { width: targetWidth, height: targetHeight };
      const entry = entries.get(assetId);

      if (entry === undefined) {
        requested.set(assetId, request);
        return undefined;
      }

      const factor = levelFactor(entry.width, entry.height, request);
      let level = entry.levels.get(factor);

      if (level === undefined && (entry.blob === undefined || options.immediate === true)) {
        level = shrinkElement(entry, factor);
      } else if (level === undefined) {
        requestLevel(assetId, entry, request);
      }

      level ??= nearestLevel(entry, factor);

      if (level === undefined) {
        return undefined;
      }

      level.lastUsed = frame;
      return {
        source: level.source,
        scale: level.source.width / entry.width,
        width: entry.width,
        height: entry.height,
        tainted: entry.tainted,
      };
    },
    beginFrame() {
      frame += 1;
    },
    stats() {
      let levels = 0;

      for (const entry of entries.values()) {
        levels += entry.levels.size;
      }

      return { images: entries.size, bytes: totalBytes, levels };
    },
    setEvictionHandler(handler) {
      evicted = handler;
    },
    dispose() {
      disposed = true;
      decoder.dispose();

      for (const assetId of [...entries.keys()]) {
        drop(assetId);
      }
    },
  };
}
