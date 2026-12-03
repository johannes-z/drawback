export type LevelSource = ImageBitmap | HTMLCanvasElement | OffscreenCanvas;

export interface LevelRequest {
  /** Screen pixels the image covers. */
  readonly width: number;
  readonly height: number;
}

export interface DecodedLevel {
  readonly source: LevelSource;
  /** Natural size divided by this (a power of two) gives the size of `source`. */
  readonly factor: number;
  /** Natural size. */
  readonly width: number;
  readonly height: number;
}

export interface ImageDecoder {
  /** Decodes `blob` at the smallest level that still covers `request`. */
  decode(blob: Blob, request: LevelRequest): Promise<DecodedLevel>;
  dispose(): void;
}

const MIN_LEVEL_SIZE = 256;
/** Pixels that can be handed to the GPU in one frame without a visible hitch. */
const TILE_SIZE = 1024;
const MAX_UNTILED_PIXELS = 8_000_000;
const TILES_PER_FRAME = 4;

/** Largest power of two by which the image can shrink and still cover `request`. */
export function levelFactor(width: number, height: number, request: LevelRequest): number {
  let factor = 1;

  while (
    width / (factor * 2) >= Math.max(request.width, MIN_LEVEL_SIZE) &&
    height / (factor * 2) >= Math.max(request.height, MIN_LEVEL_SIZE)
  ) {
    factor *= 2;
  }

  return factor;
}

interface Tile {
  readonly x: number;
  readonly y: number;
  readonly bitmap: ImageBitmap;
}

interface WorkerResult {
  readonly id: number;
  readonly error?: string;
  readonly factor: number;
  readonly width: number;
  readonly height: number;
  readonly size: readonly [number, number];
  readonly tiles: readonly Tile[];
}

/** Runs in the worker; self-contained, as only its source text gets there. */
const WORKER_SOURCE = `
const levelFactor = (width, height, request) => {
  let factor = 1;
  while (
    width / (factor * 2) >= Math.max(request.width, ${MIN_LEVEL_SIZE}) &&
    height / (factor * 2) >= Math.max(request.height, ${MIN_LEVEL_SIZE})
  ) factor *= 2;
  return factor;
};
onmessage = async ({ data: { id, blob, request, tiled } }) => {
  try {
    let bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    const factor = levelFactor(width, height, request);
    if (factor > 1) {
      const canvas = new OffscreenCanvas(Math.ceil(width / factor), Math.ceil(height / factor));
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      bitmap = canvas.transferToImageBitmap();
    }
    const size = [bitmap.width, bitmap.height];
    const tiles = [];
    if (tiled && size[0] * size[1] > ${MAX_UNTILED_PIXELS}) {
      for (let y = 0; y < size[1]; y += ${TILE_SIZE}) {
        for (let x = 0; x < size[0]; x += ${TILE_SIZE}) {
          tiles.push({ x, y, bitmap: await createImageBitmap(
            bitmap, x, y, Math.min(${TILE_SIZE}, size[0] - x), Math.min(${TILE_SIZE}, size[1] - y),
          ) });
        }
      }
      bitmap.close();
    } else {
      tiles.push({ x: 0, y: 0, bitmap });
    }
    postMessage({ id, factor, width, height, size, tiles }, tiles.map((tile) => tile.bitmap));
  } catch (error) {
    postMessage({ id, error: String(error) });
  }
};`;

/**
 * Decodes and shrinks images off the main thread: in a worker, or through an image element in
 * Firefox, which decodes bitmaps on the main thread even for workers. Without workers (for example
 * under a strict content security policy) the main thread does it.
 */
export function createImageDecoder(document: Document): ImageDecoder {
  const window = document.defaultView;
  const navigator = window?.navigator;
  const firefox = navigator?.userAgent.includes('Firefox/') === true;
  // Other browsers limit canvas sizes too tightly to assemble large images from tiles.
  const tiled = navigator !== undefined && 'userAgentData' in navigator;
  const waiting = new Map<
    number,
    { resolve(result: WorkerResult): void; reject(error: Error): void }
  >();
  let worker: Worker | undefined;
  let workerFailed =
    firefox || typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function';
  let disposed = false;
  let nextId = 0;

  const shrink = (source: CanvasImageSource, width: number, height: number): HTMLCanvasElement => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');

    if (context === null) {
      throw new Error('Canvas 2D contexts are unavailable.');
    }

    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, width, height);
    return canvas;
  };

  const onMainThread = async (blob: Blob, request: LevelRequest): Promise<DecodedLevel> => {
    if (!firefox && typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      const { width, height } = bitmap;
      const factor = levelFactor(width, height, request);

      if (factor === 1) {
        return { source: bitmap, factor, width, height };
      }

      const source = shrink(bitmap, Math.ceil(width / factor), Math.ceil(height / factor));
      bitmap.close();
      return { source, factor, width, height };
    }

    const url = URL.createObjectURL(blob);

    try {
      const image = document.createElement('img');
      image.src = url;
      await image.decode();
      const { naturalWidth: width, naturalHeight: height } = image;
      const factor = levelFactor(width, height, request);
      // At full size, Firefox hands over a bitmap faster than a canvas.
      const source =
        factor === 1
          ? await createImageBitmap(image)
          : shrink(image, Math.ceil(width / factor), Math.ceil(height / factor));
      return { source, factor, width, height };
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const stopWorker = (): void => {
    worker?.terminate();
    worker = undefined;
    workerFailed = true;

    for (const { reject } of waiting.values()) {
      reject(new Error('The image worker stopped.'));
    }

    waiting.clear();
  };

  const startWorker = (): Worker | undefined => {
    if (workerFailed || worker !== undefined) {
      return worker;
    }

    const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));

    try {
      worker = new Worker(url);
      worker.onerror = stopWorker;
      worker.onmessage = ({ data }: MessageEvent<WorkerResult>) => {
        const request = waiting.get(data.id);
        waiting.delete(data.id);

        if (data.error === undefined) {
          request?.resolve(data);
        } else {
          request?.reject(new Error(data.error));
        }
      };
    } catch {
      workerFailed = true;
    }

    // The worker has fetched its script by the time it answers or fails.
    window?.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return worker;
  };

  /** Uploads a large image over several frames. */
  const assemble = async (result: WorkerResult): Promise<LevelSource> => {
    const [first] = result.tiles;

    if (result.tiles.length === 1 && first !== undefined) {
      return first.bitmap;
    }

    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = result.size;
    const context = canvas.getContext('2d');

    for (const [index, tile] of result.tiles.entries()) {
      context?.drawImage(tile.bitmap, tile.x, tile.y);
      tile.bitmap.close();

      if (index % TILES_PER_FRAME === TILES_PER_FRAME - 1) {
        await new Promise((resolve) => setTimeout(resolve, 16));
      }
    }

    return canvas;
  };

  return {
    async decode(blob, request) {
      if (disposed) {
        throw new Error('The image decoder is disposed.');
      }

      const target = startWorker();

      if (target === undefined) {
        return onMainThread(blob, request);
      }

      nextId += 1;
      const id = nextId;
      let result: WorkerResult;

      try {
        result = await new Promise<WorkerResult>((resolve, reject) => {
          waiting.set(id, { resolve, reject });
          target.postMessage({ id, blob, request, tiled });
        });
      } catch (error) {
        if (workerFailed && !disposed) {
          return onMainThread(blob, request);
        }

        throw error;
      }

      const { factor, width, height } = result;
      return { source: await assemble(result), factor, width, height };
    },
    dispose() {
      disposed = true;
      stopWorker();
    },
  };
}
