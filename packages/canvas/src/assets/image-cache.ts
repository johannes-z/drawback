import type {
  AbortSignalLike,
  AssetBlob,
  AssetDimensions,
  AssetId,
  AssetLoadSource,
  AssetLoader,
} from '@drawback/core';

type Decoded = ImageBitmap | HTMLImageElement;
type Level = ImageBitmap | HTMLCanvasElement | OffscreenCanvas;

interface CacheEntry {
  readonly source: Decoded;
  readonly width: number;
  readonly height: number;
  readonly objectUrl?: string;
  readonly tainted: boolean;
  readonly levels: Map<number, Level>;
  bytes: number;
  lastUsed: number;
}

export interface ImageCacheOptions {
  /** Estimated RGBA bytes kept decoded before least-recently drawn images are evicted. */
  readonly memoryBudget?: number;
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

const MIN_LEVEL_SIZE = 256;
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

async function decodeImageElement(
  document: Document,
  url: string,
  crossOrigin: string | undefined,
  signal: AbortSignalLike,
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
    image.src = url;
    await image.decode();
  } finally {
    stop();
  }

  if (signal.aborted) {
    throw abortError();
  }

  return image;
}

/**
 * Browser asset loader: decodes into `ImageBitmap`s (or `<img>` for SVG and non-CORS
 * sources), keeps downscaled copies for zoomed-out drawing and evicts within a budget.
 */
export function createImageCache(document: Document, options: ImageCacheOptions = {}): ImageCache {
  const budget = options.memoryBudget ?? DEFAULT_BUDGET;
  const entries = new Map<AssetId, CacheEntry>();
  let frame = 0;
  let totalBytes = 0;
  let evicted: (assetId: AssetId) => void = () => undefined;
  let disposed = false;

  const closeLevel = (level: Level): void => {
    if ('close' in level && typeof level.close === 'function') {
      level.close();
    }
  };

  const drop = (assetId: AssetId): void => {
    const entry = entries.get(assetId);

    if (entry === undefined) {
      return;
    }

    entries.delete(assetId);
    totalBytes -= entry.bytes;

    if ('close' in entry.source) {
      entry.source.close();
    }

    for (const level of entry.levels.values()) {
      closeLevel(level);
    }

    if (entry.objectUrl !== undefined) {
      URL.revokeObjectURL(entry.objectUrl);
    }
  };

  const enforceBudget = (): void => {
    if (totalBytes <= budget) {
      return;
    }

    const candidates = [...entries.entries()]
      .filter(([, entry]) => entry.lastUsed < frame)
      .sort((left, right) => left[1].lastUsed - right[1].lastUsed);

    for (const [, entry] of candidates) {
      if (totalBytes <= budget) {
        return;
      }

      for (const [factor, level] of entry.levels) {
        entry.levels.delete(factor);
        closeLevel(level);
        const levelBytes = Math.ceil(entry.width / factor) * Math.ceil(entry.height / factor) * 4;
        entry.bytes -= levelBytes;
        totalBytes -= levelBytes;
      }
    }

    for (const [assetId] of candidates) {
      if (totalBytes <= budget) {
        return;
      }

      drop(assetId);
      evicted(assetId);
    }
  };

  const decodeBlob = async (
    blob: AssetBlob,
    signal: AbortSignalLike,
  ): Promise<{ source: Decoded; objectUrl?: string }> => {
    if (blob.type !== 'image/svg+xml' && typeof createImageBitmap === 'function') {
      try {
        return { source: await createImageBitmap(toBlob(blob)) };
      } catch {
        if (signal.aborted) {
          throw abortError();
        }
      }
    }

    const objectUrl = URL.createObjectURL(toBlob(blob));

    try {
      return {
        source: await decodeImageElement(document, objectUrl, undefined, signal),
        objectUrl,
      };
    } catch (error) {
      URL.revokeObjectURL(objectUrl);
      throw error;
    }
  };

  const decode = async (
    source: AssetLoadSource,
    signal: AbortSignalLike,
  ): Promise<{ source: Decoded; objectUrl?: string; tainted: boolean }> => {
    if (source.kind === 'blob') {
      return { ...(await decodeBlob(source.blob, signal)), tainted: false };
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

      const blob = await response.blob();
      return { ...(await decodeBlob(blob as unknown as AssetBlob, signal)), tainted: false };
    } catch (error) {
      if (signal.aborted) {
        throw abortError();
      }

      if (error instanceof Error && error.message.startsWith('HTTP ')) {
        throw error;
      }

      const image = await decodeImageElement(document, url.href, source.crossOrigin, signal);
      return { source: image, tainted: source.crossOrigin === undefined && !sameOrigin };
    } finally {
      stop();
    }
  };

  const dimensionsOf = (source: Decoded): AssetDimensions =>
    'naturalWidth' in source
      ? {
          width: source.naturalWidth || source.width,
          height: source.naturalHeight || source.height,
        }
      : { width: source.width, height: source.height };

  const createLevel = (entry: CacheEntry, factor: number): Level | undefined => {
    const width = Math.max(1, Math.ceil(entry.width / factor));
    const height = Math.max(1, Math.ceil(entry.height / factor));
    const canvas =
      typeof OffscreenCanvas === 'function'
        ? new OffscreenCanvas(width, height)
        : Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d') as
      CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;

    if (context === null) {
      return undefined;
    }

    context.imageSmoothingQuality = 'high';
    context.drawImage(entry.source, 0, 0, width, height);
    return canvas;
  };

  return {
    async load(request) {
      const decoded = await decode(request.source, request.signal);

      if (request.signal.aborted || disposed) {
        if ('close' in decoded.source) {
          decoded.source.close();
        }

        if (decoded.objectUrl !== undefined) {
          URL.revokeObjectURL(decoded.objectUrl);
        }

        throw abortError();
      }

      const dimensions = dimensionsOf(decoded.source);
      drop(request.assetId);
      const bytes = dimensions.width * dimensions.height * 4;
      entries.set(request.assetId, {
        source: decoded.source,
        width: dimensions.width,
        height: dimensions.height,
        ...(decoded.objectUrl === undefined ? {} : { objectUrl: decoded.objectUrl }),
        tainted: decoded.tainted,
        levels: new Map(),
        bytes,
        lastUsed: frame,
      });
      totalBytes += bytes;
      enforceBudget();
      return dimensions;
    },
    async probe(source, signal) {
      if (source.kind === 'url') {
        const image = await decodeImageElement(
          document,
          new URL(source.url, document.baseURI).href,
          undefined,
          signal,
        );
        return dimensionsOf(image);
      }

      const decoded = await decodeBlob(source.blob, signal);
      const dimensions = dimensionsOf(decoded.source);

      if ('close' in decoded.source) {
        decoded.source.close();
      }

      if (decoded.objectUrl !== undefined) {
        URL.revokeObjectURL(decoded.objectUrl);
      }

      return dimensions;
    },
    release(assetId) {
      drop(assetId);
    },
    drawable(assetId, targetWidth, targetHeight) {
      const entry = entries.get(assetId);

      if (entry === undefined) {
        return undefined;
      }

      entry.lastUsed = frame;
      let factor = 1;

      while (
        entry.width / (factor * 2) >= Math.max(targetWidth, MIN_LEVEL_SIZE) &&
        entry.height / (factor * 2) >= Math.max(targetHeight, MIN_LEVEL_SIZE)
      ) {
        factor *= 2;
      }

      if (factor === 1) {
        return {
          source: entry.source,
          scale: 1,
          width: entry.width,
          height: entry.height,
          tainted: entry.tainted,
        };
      }

      let level = entry.levels.get(factor);

      if (level === undefined) {
        level = createLevel(entry, factor);

        if (level === undefined) {
          return {
            source: entry.source,
            scale: 1,
            width: entry.width,
            height: entry.height,
            tainted: entry.tainted,
          };
        }

        entry.levels.set(factor, level);
        const levelBytes = level.width * level.height * 4;
        entry.bytes += levelBytes;
        totalBytes += levelBytes;
        enforceBudget();
      }

      return {
        source: level,
        scale: level.width / entry.width,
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

      for (const assetId of [...entries.keys()]) {
        drop(assetId);
      }
    },
  };
}
