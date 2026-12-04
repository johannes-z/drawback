export type LevelSource = ImageBitmap | HTMLCanvasElement;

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
/** Copied at once without a visible hitch. A power of two, so shrunk tiles meet on whole pixels. */
const TILE_SIZE = 1024;
/** Images up to this size are drawn as decoded. */
const MAX_UNTILED_PIXELS = 2 * TILE_SIZE * TILE_SIZE;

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

/**
 * Decodes and shrinks images without blocking the page. Browsers decode in the background; large
 * results are then copied tile by tile, as handling one at once takes about 100 ms. Firefox decodes
 * bitmaps on the main thread, but image elements in the background. WebKit may decode either on the
 * main thread, so it gets one image at a time.
 */
export function createImageDecoder(document: Document): ImageDecoder {
  const userAgent = document.defaultView?.navigator.userAgent ?? '';
  const chromium = userAgent.includes('Chrome/');
  const webkit = !chromium && userAgent.includes('AppleWebKit/');
  let disposed = false;
  /** Copies run one after another; several at once would add up to long frames. */
  let copying: Promise<unknown> = Promise.resolve();

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const result = copying.then(task);
    copying = result.catch(() => undefined);
    return result;
  };

  const assertActive = (): void => {
    if (disposed) {
      throw new Error('The image decoder is disposed.');
    }
  };

  const canvasFor = (
    width: number,
    height: number,
    settings?: CanvasRenderingContext2DSettings,
  ): { readonly canvas: HTMLCanvasElement; readonly context: CanvasRenderingContext2D } => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', settings);

    if (context === null) {
      throw new Error('Canvas 2D contexts are unavailable.');
    }

    context.imageSmoothingQuality = 'high';
    return { canvas, context };
  };

  const copyTiles = async (
    source: ImageBitmap | HTMLImageElement,
    width: number,
    height: number,
    factor: number,
  ): Promise<HTMLCanvasElement> => {
    const { canvas, context } = canvasFor(
      Math.ceil(width / factor),
      Math.ceil(height / factor),
      // Shrinking in memory spares the GPU the full-size tiles. WebKit stalls on large GPU canvases.
      { willReadFrequently: factor > 1 || webkit },
    );

    if (factor === 1) {
      // Nothing is scaled, yet WebKit takes ten times as long with high quality.
      context.imageSmoothingQuality = 'low';
    }

    for (let y = 0; y < height; y += TILE_SIZE) {
      for (let x = 0; x < width; x += TILE_SIZE) {
        const size = [Math.min(TILE_SIZE, width - x), Math.min(TILE_SIZE, height - y)] as const;
        const target = [x / factor, y / factor, size[0] / factor, size[1] / factor] as const;

        if (webkit) {
          context.drawImage(source, x, y, ...size, ...target);
        } else {
          const tile = await createImageBitmap(source, x, y, ...size);
          context.drawImage(tile, ...target);
          tile.close();
        }

        await new Promise((resolve) => setTimeout(resolve, 4));
        assertActive();
      }
    }

    return canvas;
  };

  const decodeBitmap = async (blob: Blob, request: LevelRequest): Promise<DecodedLevel> => {
    const bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    const factor = levelFactor(width, height, request);

    if (factor === 1 && width * height <= MAX_UNTILED_PIXELS) {
      return { source: bitmap, factor, width, height };
    }

    try {
      const source = await enqueue(async () => {
        assertActive();
        return copyTiles(bitmap, width, height, factor);
      });
      return { source, factor, width, height };
    } finally {
      bitmap.close();
    }
  };

  const decodeElement = async (blob: Blob, request: LevelRequest): Promise<DecodedLevel> => {
    const url = URL.createObjectURL(blob);

    try {
      const image = document.createElement('img');
      image.src = url;
      await image.decode();
      const { naturalWidth: width, naturalHeight: height } = image;
      const factor = levelFactor(width, height, request);

      if (webkit && (factor > 1 || width * height > MAX_UNTILED_PIXELS)) {
        return { source: await copyTiles(image, width, height, factor), factor, width, height };
      }

      // At full size, Firefox hands over a bitmap faster than a canvas.
      if (factor === 1) {
        return { source: await createImageBitmap(image), factor, width, height };
      }

      const { canvas, context } = canvasFor(Math.ceil(width / factor), Math.ceil(height / factor));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return { source: canvas, factor, width, height };
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  return {
    async decode(blob, request) {
      assertActive();

      if (chromium) {
        return decodeBitmap(blob, request);
      }

      return webkit
        ? enqueue(async () => {
            assertActive();
            return decodeElement(blob, request);
          })
        : decodeElement(blob, request);
    },
    dispose() {
      disposed = true;
    },
  };
}
