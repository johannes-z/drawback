import {
  ValidationError,
  boxUnion,
  expandBox,
  type AbortSignalLike,
  type AnyEditor,
  type AssetId,
  type Box,
  type ElementGeometryResult,
  type ElementId,
  type ElementRecord,
  type Shape,
  type LayerId,
  toError,
} from '@drawback/core';
import { createImageCache } from '../assets/image-cache.js';
import { layerGrid } from '../grid/grid-layering.js';
import { drawGrid } from '../grid/grid-renderer.js';
import {
  builtinRenderers,
  createPath2D,
  DARK_MODE_FILTER,
  DARK_MODE_IMAGE_FILTER,
  makeRenderContext,
  type CanvasRenderer,
  type FallbackRenderer,
  type RenderAssets,
  type RenderContext,
  type RenderImage,
} from '../renderer.js';
import {
  createPaintResources,
  type ArrowheadRenderer,
  type FillPattern,
  type PaintResources,
} from '../style/paint.js';
import { clipToFrame, createRenderEditor, drawElement, frameOfElement } from './render-scene.js';
import {
  SvgRecordingContext,
  UnsupportedSvgOperation,
  escapeXml,
  withRecordingPaths,
  type SvgImageSource,
} from './svg-context.js';

export const MAX_EXPORT_SIDE = 16_384;
export const MAX_EXPORT_PIXELS = 268_435_456;
const DEFAULT_PADDING = 16;
const MAX_FALLBACK_SIDE = 4_096;

export type ExportWarningReason =
  'svg-raster-fallback' | 'html-view' | 'tainted-image' | 'missing-asset' | 'unknown-type';

export interface ExportWarning {
  readonly elementId: ElementId;
  readonly reason: ExportWarningReason;
  readonly message?: string;
}

export interface ExportImageOptions {
  readonly format?: 'png' | 'svg';
  /** Elements to export (default: every exportable element). */
  readonly ids?: readonly ElementId[];
  readonly layerIds?: readonly LayerId[];
  /** `'selection'` also limits the export to the selection when `ids` is not given. */
  readonly bounds?: 'content' | 'selection' | Box;
  /** World units around content or selection bounds (default 16). */
  readonly padding?: number;
  /** Output pixels per world unit, 0.01–8 (default 1). */
  readonly scale?: number;
  /** CSS color or `'transparent'` (default white). */
  readonly background?: string;
  readonly grid?: boolean;
  /**
   * `'dark'` renders like a dark view: everything inverted through the dark-mode filter, background
   * included, while images keep their colors. Default `'light'`.
   */
  readonly theme?: 'light' | 'dark';
  /** SVG: embed images as data URLs instead of referencing their URLs. */
  readonly embedAssets?: boolean;
  readonly signal?: AbortSignalLike;
  /** Renderers for custom element types (built-ins are always included). */
  readonly renderers?: readonly CanvasRenderer[];
  readonly fallbackRenderer?: FallbackRenderer;
  readonly fillPatterns?: readonly FillPattern[];
  readonly arrowheads?: readonly ArrowheadRenderer[];
}

export interface ExportImageResult {
  readonly blob?: Blob;
  readonly svg?: string;
  readonly width: number;
  readonly height: number;
  /** World-space area that was exported. */
  readonly bounds: Box;
  readonly warnings: readonly ExportWarning[];
}

interface Prepared {
  readonly elements: readonly ElementRecord[];
  readonly bounds: Box;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly renderers: ReadonlyMap<string, CanvasRenderer>;
  readonly paint: PaintResources;
}

function aborted(signal: AbortSignalLike | undefined): void {
  if (signal?.aborted === true) {
    throw new ValidationError('The export was aborted.');
  }
}

function exportable(editor: AnyEditor, element: ElementRecord): boolean {
  return (
    !element.hidden &&
    !editor.layers.effective(element.layerId).hidden &&
    editor.permissions.can('core.view', element.id) &&
    editor.permissions.can('core.export', element.id) &&
    editor.permissions.can('core.export', { layer: element.layerId })
  );
}

function prepare(
  editor: AnyEditor,
  options: ExportImageOptions,
  reportError: (error: unknown) => void,
): Prepared {
  const scale = options.scale ?? 1;

  if (!Number.isFinite(scale) || scale < 0.01 || scale > 8) {
    throw new ValidationError('Export scale must be between 0.01 and 8.');
  }

  const padding = options.padding ?? DEFAULT_PADDING;

  if (!Number.isFinite(padding) || padding < 0) {
    throw new ValidationError('Export padding must be a non-negative number.');
  }

  const requested =
    options.ids ?? (options.bounds === 'selection' ? editor.selection.get() : undefined);
  const wanted = requested === undefined ? undefined : new Set<string>(requested);

  // A frame is exported with its children.
  for (const id of requested ?? []) {
    for (const child of editor.frames.children(id)) {
      wanted?.add(child);
    }
  }

  const layers = options.layerIds === undefined ? undefined : new Set<string>(options.layerIds);
  const elements = editor.elements
    .inRenderOrder()
    .filter(
      (element) =>
        (wanted === undefined || wanted.has(element.id)) &&
        (layers === undefined || layers.has(element.layerId)) &&
        exportable(editor, element),
    );
  let bounds: Box | undefined;

  if (typeof options.bounds === 'object') {
    bounds = options.bounds;
  } else {
    for (const element of elements) {
      let box = editor.elements.boundsFor(element, 'visual');
      const frame = frameOfElement(editor, element);

      if (frame !== undefined) {
        // Children are clipped: only the part inside the frame counts.
        const clip = editor.elements.boundsFor(frame, 'geometric');
        box = {
          minX: Math.max(box.minX, clip.minX),
          minY: Math.max(box.minY, clip.minY),
          maxX: Math.min(box.maxX, clip.maxX),
          maxY: Math.min(box.maxY, clip.maxY),
        };

        if (box.minX >= box.maxX || box.minY >= box.maxY) {
          continue;
        }
      }

      bounds = boxUnion(bounds, box);
    }

    bounds = expandBox(bounds ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }, padding);
  }

  const worldWidth = bounds.maxX - bounds.minX;
  const worldHeight = bounds.maxY - bounds.minY;

  if (!(worldWidth > 0) || !(worldHeight > 0) || !Number.isFinite(worldWidth + worldHeight)) {
    throw new ValidationError('Export bounds must have a positive finite size.');
  }

  const width = Math.max(1, Math.ceil(worldWidth * scale));
  const height = Math.max(1, Math.ceil(worldHeight * scale));

  if (width > MAX_EXPORT_SIDE || height > MAX_EXPORT_SIDE || width * height > MAX_EXPORT_PIXELS) {
    throw new ValidationError(
      `Export of ${width}×${height} px exceeds the limit of ${MAX_EXPORT_SIDE} px per side and ${MAX_EXPORT_PIXELS} pixels.`,
    );
  }

  const renderers = new Map<string, CanvasRenderer>();

  for (const renderer of [...builtinRenderers, ...(options.renderers ?? [])]) {
    renderers.set(renderer.type, renderer);
  }

  const paint = createPaintResources(
    options.fillPatterns ?? [],
    options.arrowheads ?? [],
    reportError,
  );
  return { elements, bounds, width, height, scale, renderers, paint };
}

function reporter(editor: AnyEditor): (error: unknown, context?: string) => void {
  return (error, context = 'export') => editor.events.reportError(toError(error), context);
}

async function loadFonts(editor: AnyEditor, elements: readonly ElementRecord[]): Promise<void> {
  const families = new Set<string>();

  for (const element of elements) {
    const layout = editor.text.layoutOf(element);

    if (layout !== undefined) {
      families.add(layout.font.family);
    }
  }

  if (families.size > 0) {
    await editor.fonts.load([...families]);
  }
}

/** Longest time an export draws before it lets the page respond. */
const MAX_DRAWING_MS = 12;

function createCanvas(
  width: number,
  height: number,
): {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
} {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d', { willReadFrequently: true });

  if (context === null) {
    throw new ValidationError('A 2D canvas context is unavailable for export.');
  }

  return { canvas, context };
}

/**
 * Applies `DARK_MODE_FILTER` (invert(93%), then hue-rotate(180deg) as the Filter Effects color
 * matrix) to the pixels: canvas `filter` is missing in WebKit. Images were drawn counter-filtered
 * where the canvas supports it.
 */
function darken(context: CanvasRenderingContext2D, width: number, height: number): void {
  const image = context.getImageData(0, 0, width, height);
  const data = image.data;
  const channel = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 255);

  for (let index = 0; index < data.length; index += 4) {
    const r = 0.93 - (0.86 * (data[index] ?? 0)) / 255;
    const g = 0.93 - (0.86 * (data[index + 1] ?? 0)) / 255;
    const b = 0.93 - (0.86 * (data[index + 2] ?? 0)) / 255;
    data[index] = channel(-0.574 * r + 1.43 * g + 0.144 * b);
    data[index + 1] = channel(0.426 * r + 0.43 * g + 0.144 * b);
    data[index + 2] = channel(0.426 * r + 1.43 * g - 0.856 * b);
  }

  context.putImageData(image, 0, 0);
}

/** `toBlob` encodes in the background; `OffscreenCanvas.convertToBlob` blocks the page. */
async function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob === null ? reject(new ValidationError('PNG encoding failed.')) : resolve(blob),
      'image/png',
    ),
  );
}

function isTainted(image: CanvasImageSource): boolean {
  try {
    const { context } = createCanvas(1, 1);
    context.drawImage(image, 0, 0, 1, 1);
    context.getImageData(0, 0, 1, 1);
    return false;
  } catch {
    return true;
  }
}

const NO_IMAGES: RenderAssets = {
  image: () => ({ state: 'missing', scale: 1, width: 0, height: 0 }),
};

const exportShapes = new WeakMap<ElementRecord, Shape>();

function stableShape(element: ElementRecord, shape: Shape): Shape {
  const cached = exportShapes.get(element);

  if (cached !== undefined) {
    return cached;
  }

  exportShapes.set(element, shape);
  return shape;
}

function renderContextFor(
  editor: AnyEditor,
  prepared: Prepared,
  assets: RenderAssets,
  cloneShapes: boolean,
  theme: ExportImageOptions['theme'],
): (element: ElementRecord, geometry: ElementGeometryResult) => RenderContext {
  const renderEditor = createRenderEditor(editor, true);
  const imageFilter = theme === 'dark' ? DARK_MODE_IMAGE_FILTER : 'none';
  return (element, geometry) => {
    const shape = cloneShapes
      ? structuredClone(geometry.shape)
      : stableShape(element, geometry.shape);
    return {
      ...makeRenderContext(
        renderEditor,
        element,
        shape,
        createPath2D(shape),
        prepared.scale,
        1,
        prepared.paint,
        assets,
        imageFilter,
      ),
      editingText: false,
    };
  };
}

async function exportPng(
  editor: AnyEditor,
  options: ExportImageOptions,
  prepared: Prepared,
  warnings: ExportWarning[],
): Promise<ExportImageResult> {
  const reportError = reporter(editor);
  const cache = createImageCache(document, { immediate: true });
  const unavailable = new Set<AssetId>();

  try {
    const assetIds = new Set<AssetId>();

    for (const element of prepared.elements) {
      for (const id of editor.assets.assetsOf(element)) {
        assetIds.add(id);
      }
    }

    const controller = new AbortController();
    const stop = (): void => controller.abort();
    options.signal?.addEventListener('abort', stop);

    try {
      await Promise.all([
        loadFonts(editor, prepared.elements),
        ...[...assetIds].map(async (assetId) => {
          try {
            const source = await editor.assets.source(assetId, {
              signal: controller.signal,
              purpose: 'export',
            });

            if (source === undefined) {
              unavailable.add(assetId);
              return;
            }

            await cache.load({ assetId, source, signal: controller.signal });
          } catch {
            unavailable.add(assetId);
          }
        }),
      ]);
    } finally {
      options.signal?.removeEventListener('abort', stop);
    }

    aborted(options.signal);
    const tainted = new Set<AssetId>();

    for (const assetId of assetIds) {
      const drawable = unavailable.has(assetId) ? undefined : cache.drawable(assetId, 0, 0);

      if (drawable === undefined) {
        unavailable.add(assetId);
      } else if (drawable.tainted || isTainted(drawable.source)) {
        tainted.add(assetId);
      }
    }

    const assets: RenderAssets = {
      image: (assetId, size): RenderImage => {
        const id = assetId as AssetId;
        const drawable =
          tainted.has(id) || unavailable.has(id)
            ? undefined
            : cache.drawable(id, size?.width ?? 0, size?.height ?? 0);
        return drawable === undefined
          ? { state: 'missing', scale: 1, width: 0, height: 0 }
          : {
              state: 'ready',
              source: drawable.source,
              scale: drawable.scale,
              width: drawable.width,
              height: drawable.height,
            };
      },
    };
    const { canvas, context } = createCanvas(prepared.width, prepared.height);

    if (options.background !== 'transparent') {
      context.fillStyle = options.background ?? '#ffffff';
      context.fillRect(0, 0, prepared.width, prepared.height);
    }

    context.scale(prepared.scale, prepared.scale);
    context.translate(-prepared.bounds.minX, -prepared.bounds.minY);

    const grid = layerGrid(exportedGridLayersBelow(editor, options), () =>
      drawGrid(context, editor.grid.get(), prepared.bounds, prepared.scale),
    );
    const renderContext = renderContextFor(editor, prepared, assets, false, options.theme);
    let resumed = performance.now();

    for (const element of prepared.elements) {
      if (performance.now() - resumed > MAX_DRAWING_MS) {
        await new Promise((resolve) => setTimeout(resolve));
        aborted(options.signal);
        resumed = performance.now();
      }

      grid.before(element);

      const ids = editor.assets.assetsOf(element);
      const blocked = ids.find((id) => tainted.has(id) || unavailable.has(id));

      if (blocked !== undefined) {
        warnings.push({
          elementId: element.id,
          reason: tainted.has(blocked) ? 'tainted-image' : 'missing-asset',
          message: `Asset "${blocked}" could not be drawn.`,
        });
        continue;
      }

      if (!prepared.renderers.has(element.type) && options.fallbackRenderer === undefined) {
        warnings.push({ elementId: element.id, reason: 'unknown-type' });
      }

      drawElement(context, element, {
        editor,
        renderers: prepared.renderers,
        renderContext,
        fallbackRenderer: options.fallbackRenderer,
        reportError,
      });
    }

    grid.end();

    if (options.theme === 'dark') {
      darken(context, prepared.width, prepared.height);
    }

    const blob = await canvasBlob(canvas);
    return {
      blob,
      width: prepared.width,
      height: prepared.height,
      bounds: prepared.bounds,
      warnings,
    };
  } finally {
    cache.dispose();
  }
}

/** Layers under the grid when the export asked for a grid and the document has one. */
function exportedGridLayersBelow(
  editor: AnyEditor,
  options: { readonly grid?: boolean },
): ReadonlySet<LayerId> | undefined {
  return options.grid === true && editor.grid.get().type !== 'none'
    ? editor.grid.layersBelow()
    : undefined;
}

async function blobDataUrl(
  blob: { arrayBuffer(): Promise<ArrayBuffer>; type?: string },
  mime?: string,
): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';

  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }

  return `data:${mime ?? blob.type ?? 'application/octet-stream'};base64,${btoa(binary)}`;
}

async function svgHref(
  editor: AnyEditor,
  assetId: AssetId,
  embed: boolean,
  signal: AbortSignalLike | undefined,
): Promise<string | undefined> {
  const record = editor.assets.get(assetId);
  const source = await editor.assets.source(
    assetId,
    signal === undefined ? { purpose: 'export' } : { signal, purpose: 'export' },
  );

  if (source === undefined) {
    return undefined;
  }

  if (source.kind === 'blob') {
    return blobDataUrl(source.blob, record?.mime);
  }

  if (!embed) {
    return source.url;
  }

  const response = await fetch(
    source.url,
    source.crossOrigin === 'use-credentials' ? { credentials: 'include' } : {},
  );

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return blobDataUrl(await response.blob(), record?.mime);
}

function rasterize(
  editor: AnyEditor,
  element: ElementRecord,
  prepared: Prepared,
  options: ExportImageOptions,
): string | undefined {
  const box = editor.elements.boundsFor(element, 'visual');
  const worldWidth = box.maxX - box.minX;
  const worldHeight = box.maxY - box.minY;

  if (!(worldWidth > 0) || !(worldHeight > 0)) {
    return undefined;
  }

  const density = Math.min(
    Math.max(prepared.scale, 1) * 2,
    MAX_FALLBACK_SIDE / worldWidth,
    MAX_FALLBACK_SIDE / worldHeight,
  );
  const width = Math.max(1, Math.ceil(worldWidth * density));
  const height = Math.max(1, Math.ceil(worldHeight * density));
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d', { willReadFrequently: true });

  if (context === null) {
    return undefined;
  }

  context.scale(density, density);
  context.translate(-box.minX, -box.minY);
  drawElement(context, element, {
    editor,
    renderers: prepared.renderers,
    renderContext: renderContextFor(editor, prepared, NO_IMAGES, false, options.theme),
    fallbackRenderer: options.fallbackRenderer,
    reportError: reporter(editor),
  });
  return `<image x="${box.minX}" y="${box.minY}" width="${worldWidth}" height="${worldHeight}" href="${canvas.toDataURL('image/png')}"/>`;
}

const BUILTIN = new Set<CanvasRenderer>(builtinRenderers);

function cloneForExport(element: ElementRecord): ElementRecord {
  const props = element.props;
  return props !== null && typeof props === 'object' && !Array.isArray(props)
    ? { ...element, props: { ...props } }
    : element;
}

async function exportSvgImage(
  editor: AnyEditor,
  options: ExportImageOptions,
  prepared: Prepared,
  warnings: ExportWarning[],
): Promise<ExportImageResult> {
  const hrefs = new Map<AssetId, SvgImageSource>();
  const missing = new Set<AssetId>();
  const assetIds = new Set<AssetId>();

  for (const element of prepared.elements) {
    for (const id of editor.assets.assetsOf(element)) {
      assetIds.add(id);
    }
  }

  await Promise.all(
    [...assetIds].map(async (assetId) => {
      try {
        const href = await svgHref(editor, assetId, options.embedAssets === true, options.signal);
        const record = editor.assets.get(assetId);

        if (href === undefined) {
          missing.add(assetId);
        } else {
          hrefs.set(assetId, {
            svgHref: href,
            width: record?.width ?? 0,
            height: record?.height ?? 0,
          });
        }
      } catch {
        missing.add(assetId);
      }
    }),
  );
  aborted(options.signal);

  const assets: RenderAssets = {
    image: (assetId): RenderImage => {
      const source = hrefs.get(assetId as AssetId);
      return source === undefined
        ? { state: 'missing', scale: 1, width: 0, height: 0 }
        : {
            state: 'ready',
            source: source as unknown as CanvasImageSource,
            scale: 1,
            width: source.width,
            height: source.height,
          };
    },
  };
  const prefix = `ex${Math.random().toString(36).slice(2, 8)}`;
  const context = new SvgRecordingContext(prefix, () => undefined);
  const canvasContext = context as unknown as CanvasRenderingContext2D;
  const reportError = reporter(editor);
  const { bounds } = prepared;

  withRecordingPaths((native) => {
    let layerId: string | undefined;
    // The grid starts a new layer group, so it never sits inside one.
    const grid = layerGrid(exportedGridLayersBelow(editor, options), () => {
      if (layerId !== undefined) {
        context.raw('</g>');
        layerId = undefined;
      }

      context.raw('<g data-grid="">');
      drawGrid(canvasContext, editor.grid.get(), bounds, prepared.scale);
      context.raw('</g>');
    });
    const renderContext = renderContextFor(editor, prepared, assets, true, options.theme);

    for (const original of prepared.elements) {
      grid.before(original);

      if (original.layerId !== layerId) {
        if (layerId !== undefined) {
          context.raw('</g>');
        }

        layerId = original.layerId;
        context.raw(`<g data-layer-id="${escapeXml(layerId)}">`);
      }

      const element = cloneForExport(original);
      const renderer = prepared.renderers.get(element.type);

      for (const id of editor.assets.assetsOf(element)) {
        if (missing.has(id)) {
          warnings.push({
            elementId: element.id,
            reason: 'missing-asset',
            message: `Asset "${id}" is unavailable.`,
          });
        }
      }

      if (renderer?.html !== undefined) {
        warnings.push({ elementId: element.id, reason: 'html-view' });
      }

      if (renderer === undefined && options.fallbackRenderer === undefined) {
        warnings.push({ elementId: element.id, reason: 'unknown-type' });
      }

      const frame = frameOfElement(editor, original);

      if (frame !== undefined) {
        // Clips whatever the element turns into: drawn paths, exportSvg markup or a raster.
        context.save();
        clipToFrame(canvasContext, editor, frame);
      }

      context.raw(`<g data-element-id="${escapeXml(element.id)}">`);
      const mark = context.mark();
      const raster = (): void => {
        context.rollback(mark);
        const image = native(() => rasterize(editor, original, prepared, options));

        if (image !== undefined) {
          context.raw(image);
        }

        warnings.push({ elementId: element.id, reason: 'svg-raster-fallback' });
      };

      if (renderer !== undefined && !BUILTIN.has(renderer)) {
        if (renderer.exportSvg === undefined) {
          raster();
        } else {
          try {
            const geometry = editor.elements.geometryFor(element);
            const markup = renderer.exportSvg(element, renderContext(element, geometry));
            const m = geometry.matrix;
            const opacity = editor.layers.effective(element.layerId).opacity * element.opacity;
            context.raw(
              `<g transform="matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})"${opacity < 1 ? ` opacity="${opacity}"` : ''}>${markup}</g>`,
            );
          } catch (error) {
            reportError(error, `export-svg:${element.type}`);
            raster();
          }
        }
      } else if (renderer === undefined && options.fallbackRenderer !== undefined) {
        raster();
      } else {
        let unsupported = false;
        drawElement(canvasContext, element, {
          editor,
          renderers: prepared.renderers,
          renderContext,
          frameOf: null,
          reportError: (error, where) => {
            if (error instanceof UnsupportedSvgOperation) {
              unsupported = true;
            } else {
              reportError(error, where);
            }
          },
        });

        if (unsupported) {
          raster();
        }
      }

      context.raw('</g>');

      if (frame !== undefined) {
        context.restore();
      }
    }

    grid.end();

    if (layerId !== undefined) {
      context.raw('</g>');
    }
  });

  const { body, definitions } = context.markup();
  const worldWidth = bounds.maxX - bounds.minX;
  const worldHeight = bounds.maxY - bounds.minY;
  const background =
    options.background === 'transparent'
      ? ''
      : `<rect x="${bounds.minX}" y="${bounds.minY}" width="${worldWidth}" height="${worldHeight}" fill="${escapeXml(options.background ?? '#ffffff')}"/>`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${prepared.width}" height="${prepared.height}" viewBox="${bounds.minX} ${bounds.minY} ${worldWidth} ${worldHeight}"${options.theme === 'dark' ? ` style="filter: ${DARK_MODE_FILTER}"` : ''}>` +
    (definitions === '' ? '' : `<defs>${definitions}</defs>`) +
    background +
    body +
    '</svg>';
  return { svg, width: prepared.width, height: prepared.height, bounds, warnings };
}

/** Exports elements the actor may view and export as PNG (`Blob`) or SVG markup. */
export async function exportImage(
  editor: AnyEditor,
  options: ExportImageOptions = {},
): Promise<ExportImageResult> {
  aborted(options.signal);
  const reportError = reporter(editor);
  const prepared = prepare(editor, options, (error) => reportError(error, 'export:paint'));
  const warnings: ExportWarning[] = [];
  return options.format === 'svg'
    ? exportSvgImage(editor, options, prepared, warnings)
    : exportPng(editor, options, prepared, warnings);
}
