import {
  DEFAULT_ELEMENT_STYLE,
  resolveStyle,
  type Box,
  type ElementId,
  type ElementRecord,
  type ElementRuntimeApi,
  type ElementStyle,
  type AssetState,
  type ElementTextLayout,
  type FontsApi,
  type ImagesApi,
  type LayerApi,
  type TextApi,
  type Shape,
  type ViewportApi,
  type ViewportState,
  type ViewportSize,
} from '@drawback/core';
import type { SelectionRenderer } from './selection-renderer.js';
import type { ExportImageOptions, ExportImageResult } from './export/export-image.js';
import type { OverlayRenderer } from './overlays/overlay-renderers.js';
import { drawFreedraw } from './renderers/freedraw.js';
import { drawLinear } from './renderers/linear.js';
import { drawFrame, drawFrameMinimap } from './renderers/frame.js';
import { drawText } from './renderers/text.js';
import { drawImageElement } from './renderers/image.js';
import {
  paintShape,
  type ArrowheadRenderer,
  type FillPattern,
  type PaintResources,
} from './style/paint.js';
import { seedFromId } from './style/rough.js';

export interface RenderEditor {
  readonly document: { readonly revision: number };
  readonly elements: {
    get(id: ElementId): ElementRecord | undefined;
    bounds(
      id: ElementId,
      kind?: 'geometric' | 'visual' | 'interaction' | 'selection',
    ): Box | undefined;
    readonly runtime: ElementRuntimeApi;
  };
  readonly layers: LayerApi;
  readonly viewport: ViewportApi;
  readonly text: Pick<TextApi, 'layoutOf' | 'editing'>;
  readonly fonts: Pick<FontsApi, 'css' | 'version'>;
  readonly images: Pick<ImagesApi, 'cropping'>;
  /** Frame name display: hidden in exports and while a name is edited. */
  readonly frames?: {
    readonly showNames: boolean;
    editingName(): ElementId | undefined;
  };
}

/** Image access for renderers; starts loading on first use. */
export interface RenderAssets {
  image(
    assetId: string,
    options?: { readonly width?: number; readonly height?: number },
  ): RenderImage;
}

export interface RenderImage {
  readonly state: AssetState;
  /** Drawable pixels when decoded (also while a pending upload or a reload runs). */
  readonly source?: CanvasImageSource;
  /** Scale from natural pixels to `source` pixels. */
  readonly scale: number;
  /** Natural size in pixels (0 when unknown). */
  readonly width: number;
  readonly height: number;
}

export interface RenderContext {
  readonly zoom: number;
  readonly pixelRatio: number;
  /** Fully resolved style (every key present). */
  readonly style: ElementStyle;
  readonly runtime: unknown;
  readonly geometry: {
    readonly shape: Shape;
    readonly path: Path2D;
  };
  readonly editor: RenderEditor;
  /** Registered fill patterns and arrowheads. */
  readonly paint: PaintResources;
  /** Builds a `Path2D` for a shape (e.g. a derived stroke path). */
  createPath(shape: Shape): Path2D;
  /** Layout of the element's text or label, when it has one. */
  readonly text: ElementTextLayout | undefined;
  /** The local user is editing this element's text; renderers should not draw it. */
  readonly editingText: boolean;
  readonly assets: RenderAssets;
  /**
   * Canvas `filter` to draw images with so they keep their colors under the view's theme
   * (`'none'` in light mode and exports).
   */
  readonly imageFilter: string;
}

export interface HtmlViewHandle<Record extends ElementRecord = ElementRecord> {
  update(element: Record, context: RenderContext): void;
  unmount(): void;
}

export interface HtmlRenderer<Record extends ElementRecord = ElementRecord> {
  mount(host: HTMLElement, element: Record, context: RenderContext): HtmlViewHandle<Record>;
  readonly interactive?: 'never' | 'always' | 'when-selected';
  readonly minZoom?: number;
  readonly keepMounted?: boolean;
}

export interface RendererDefinition<Record extends ElementRecord = ElementRecord> {
  draw(context: CanvasRenderingContext2D, element: Record, renderContext: RenderContext): void;
  readonly html?: HtmlRenderer<Record>;
  /** SVG markup in element-local coordinates for SVG export; without it, `draw` is rasterized. */
  exportSvg?(element: Record, renderContext: RenderContext): string;
  /** Simplified drawing for the minimap, in element-local space (default: a filled box). */
  minimap?(context: CanvasRenderingContext2D, element: Record, info: MinimapRenderInfo): void;
}

export interface MinimapRenderInfo {
  /** Minimap pixels per world unit. */
  readonly scale: number;
  /** The element's geometry, in element-local space. */
  readonly shape: Shape;
}

export interface CanvasRenderer {
  readonly type: string;
  draw(
    context: CanvasRenderingContext2D,
    element: ElementRecord,
    renderContext: RenderContext,
  ): void;
  readonly html?: HtmlRenderer<ElementRecord>;
  exportSvg?(element: ElementRecord, renderContext: RenderContext): string;
  minimap?(
    context: CanvasRenderingContext2D,
    element: ElementRecord,
    info: MinimapRenderInfo,
  ): void;
}

export interface FallbackRenderer {
  draw(
    context: CanvasRenderingContext2D,
    element: ElementRecord,
    renderContext: RenderContext,
  ): void;
}

export interface RendererRegistryApi {
  register(renderer: CanvasRenderer, options?: { readonly replace?: boolean }): void;
  unregister(type: string): boolean;
}

export interface CanvasStats {
  readonly frameTimeMs: number;
  readonly drawn: number;
  readonly culled: number;
  readonly htmlViews: number;
  /** Scene canvases in use; more than one when canvas elements are stacked above HTML views. */
  readonly sceneBands: number;
  /** Decoded images, their estimated bytes and downscaled copies held by this view. */
  readonly images: { readonly images: number; readonly bytes: number; readonly levels: number };
  readonly pixelRatio: number;
}

export interface CanvasContextMenuInfo {
  readonly clientX: number;
  readonly clientY: number;
  readonly screen: { readonly x: number; readonly y: number };
  readonly world: { readonly x: number; readonly y: number };
  /** Topmost element under the pointer. */
  readonly elementId?: ElementId;
}

/** CSS filter on the scene canvases in dark mode: inverts lightness, keeps hues. */
export const DARK_MODE_FILTER = 'invert(93%) hue-rotate(180deg)';
/**
 * Canvas filter that cancels {@link DARK_MODE_FILTER}, for pixels that must keep their colors
 * (images, photos): `contrast(1/0.86)` undoes the 93% inversion's compression.
 */
export const DARK_MODE_IMAGE_FILTER = 'invert(100%) contrast(1.1628) hue-rotate(180deg)';

/** View options that can change after mounting. */
export interface CanvasLiveOptions {
  /** Forced background; `'transparent'` needs a transparent view, else it shows white. */
  readonly background?: string | 'transparent' | undefined;
  /** Background used when neither `background` nor the document sets one (default white). */
  readonly defaultBackground?: string | undefined;
  readonly grid?: boolean | undefined;
  /**
   * `'dark'` shows the scene through `invert(93%) hue-rotate(180deg)` (like Excalidraw), so documents
   * keep their colors and only the view is inverted. Default `'light'`.
   */
  readonly theme?: 'light' | 'dark' | undefined;
  /** Called on right-click/long-press menus; the native menu is suppressed while set. */
  readonly onContextMenu?: ((info: CanvasContextMenuInfo) => void) | undefined;
}

export interface CanvasView {
  readonly renderers: RendererRegistryApi;
  /** The view's root element (focusable, receives input). */
  readonly root: HTMLElement;
  setOptions(options: CanvasLiveOptions): void;
  /** Topmost element at a client (viewport) position. */
  hitTestClient(clientX: number, clientY: number): ElementId | undefined;
  /** {@link exportImage} with this view's renderers, fill patterns and arrowheads. */
  exportImage(options?: ExportImageOptions): Promise<ExportImageResult>;
  invalidate(): void;
  clientToScreen(clientX: number, clientY: number): { readonly x: number; readonly y: number };
  stats(): CanvasStats;
  dispose(): void;
}

export interface MountCanvasOptions extends CanvasLiveOptions {
  readonly renderers?: readonly CanvasRenderer[];
  readonly selectionRenderer?: SelectionRenderer | null;
  readonly overlayRenderers?: readonly OverlayRenderer[];
  readonly maxPixelRatio?: number;
  readonly fallbackRenderer?: FallbackRenderer;
  /** Custom fill patterns, addressed by `style.fillStyle`. */
  readonly fillPatterns?: readonly FillPattern[];
  /** Custom arrowheads, addressed by `style.startArrowhead` / `style.endArrowhead`. */
  readonly arrowheads?: readonly ArrowheadRenderer[];
  /** Font ids to load on mount; other fonts load on first use. */
  readonly fonts?: { readonly preload?: readonly string[] };
  /** Decoded image memory budget in bytes (default 256 MB). */
  readonly images?: { readonly memoryBudget?: number };
  /** Native copy, cut, paste and drop handling on the canvas (default true). */
  readonly clipboard?: boolean;
  /** Paste and drop of image files and URLs onto the canvas (default true; `false` also disables `clipboard`). */
  readonly imageTransfer?: boolean;
  /** Link icon on openable elements (default true); `'unselected'` skips the selected one. */
  readonly linkBadges?: boolean | 'unselected';
  /** Max canvases interleaved with HTML views (default 8); `1` puts all HTML views on top. */
  readonly htmlBands?: number;
  /** Elements below this screen size draw as a stroke-colored box (default 2; `0` off). */
  readonly detailThreshold?: number;
}

export interface MountedHtmlView {
  readonly wrapper: HTMLElement;
  readonly handle: HtmlViewHandle;
  readonly renderer: HtmlRenderer;
}

export const DEFAULT_RENDER_STYLE = DEFAULT_ELEMENT_STYLE;

export function defineRenderer<Record extends ElementRecord = ElementRecord>(
  type: string,
  definition: RendererDefinition<Record>,
): CanvasRenderer {
  if (type.length === 0 || type.length > 256) {
    throw new TypeError('Renderer type must be a non-empty string of at most 256 characters.');
  }

  const htmlDefinition = definition.html;
  const html: HtmlRenderer<ElementRecord> | undefined =
    htmlDefinition === undefined
      ? undefined
      : {
          mount: (host, element, renderContext) => {
            const handle = htmlDefinition.mount(host, element as Record, renderContext);
            return {
              update: (nextElement, nextContext) =>
                handle.update(nextElement as Record, nextContext),
              unmount: () => handle.unmount(),
            };
          },
          ...(htmlDefinition.interactive === undefined
            ? {}
            : { interactive: htmlDefinition.interactive }),
          ...(htmlDefinition.minZoom === undefined ? {} : { minZoom: htmlDefinition.minZoom }),
          ...(htmlDefinition.keepMounted === undefined
            ? {}
            : { keepMounted: htmlDefinition.keepMounted }),
        };
  const renderer: CanvasRenderer = {
    type,
    draw: (context, element, renderContext) =>
      definition.draw(context, element as Record, renderContext),
    ...(html === undefined ? {} : { html }),
    ...(definition.minimap === undefined
      ? {}
      : {
          minimap: (
            context: CanvasRenderingContext2D,
            element: ElementRecord,
            info: MinimapRenderInfo,
          ) =>
            (definition.minimap as NonNullable<typeof definition.minimap>)(
              context,
              element as Record,
              info,
            ),
        }),
    ...(definition.exportSvg === undefined
      ? {}
      : {
          exportSvg: (element: ElementRecord, renderContext: RenderContext) =>
            (definition.exportSvg as NonNullable<typeof definition.exportSvg>)(
              element as Record,
              renderContext,
            ),
        }),
  };

  return Object.freeze(renderer);
}

export function createPath2D(shape: Shape): Path2D {
  const path = new Path2D();

  switch (shape.kind) {
    case 'rect':
      if ((shape.cornerRadius ?? 0) > 0) {
        path.roundRect(shape.x, shape.y, shape.width, shape.height, shape.cornerRadius);
      } else {
        path.rect(shape.x, shape.y, shape.width, shape.height);
      }

      break;
    case 'ellipse':
      path.ellipse(shape.cx, shape.cy, Math.abs(shape.rx), Math.abs(shape.ry), 0, 0, Math.PI * 2);
      break;
    case 'polygon':
      appendPointPath(path, shape.points, true);
      break;
    case 'polyline':
      appendPointPath(path, shape.points, shape.closed ?? false);
      break;
    case 'path':
      for (const segment of shape.segments) {
        switch (segment.kind) {
          case 'move':
            path.moveTo(segment.to.x, segment.to.y);
            break;
          case 'line':
            path.lineTo(segment.to.x, segment.to.y);
            break;
          case 'quadratic':
            path.quadraticCurveTo(segment.control.x, segment.control.y, segment.to.x, segment.to.y);
            break;
          case 'cubic':
            path.bezierCurveTo(
              segment.control1.x,
              segment.control1.y,
              segment.control2.x,
              segment.control2.y,
              segment.to.x,
              segment.to.y,
            );
            break;
          case 'close':
            path.closePath();
            break;
        }
      }

      break;
    case 'compound':
      for (const child of shape.shapes) {
        path.addPath(createPath2D(child));
      }

      break;
  }

  return path;
}

function appendPointPath(
  path: Path2D,
  points: readonly { readonly x: number; readonly y: number }[],
  close: boolean,
): void {
  const first = points[0];

  if (first === undefined) {
    return;
  }

  path.moveTo(first.x, first.y);

  for (let index = 1; index < points.length; index += 1) {
    const point = points[index];

    if (point !== undefined) {
      path.lineTo(point.x, point.y);
    }
  }

  if (close) {
    path.closePath();
  }
}

/** Fills (closed shapes) and strokes the element's geometry path with its full resolved style. */
export function drawStyledPath(
  context: CanvasRenderingContext2D,
  _element: ElementRecord,
  renderContext: RenderContext,
): void {
  paintShape(context, renderContext);
}

export function drawFallback(context: CanvasRenderingContext2D, element: ElementRecord): void {
  context.save();
  context.strokeStyle = '#d34545';
  context.fillStyle = '#d34545';
  context.lineWidth = 1;
  context.setLineDash([6, 4]);
  context.strokeRect(0, 0, element.w, element.h);
  context.setLineDash([]);
  context.font = '12px sans-serif';
  context.fillText(element.type, 2, Math.min(14, Math.max(12, element.h - 2)));
  context.restore();
}

/** Minimap hook for open strokes (lines, arrows, freehand): a thin line along the geometry. */
export function drawStrokeMinimap(
  context: CanvasRenderingContext2D,
  _element: ElementRecord,
  info: MinimapRenderInfo,
): void {
  context.save();
  context.lineWidth = 1.5 / Math.max(info.scale, 1e-6);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.stroke(createPath2D(info.shape));
  context.restore();
}

export const builtinRenderers: readonly CanvasRenderer[] = Object.freeze([
  ...['core.rectangle', 'core.ellipse', 'core.diamond'].map((type) =>
    defineRenderer(type, { draw: drawStyledPath }),
  ),
  defineRenderer('core.line', { draw: drawLinear, minimap: drawStrokeMinimap }),
  defineRenderer('core.arrow', { draw: drawLinear, minimap: drawStrokeMinimap }),
  defineRenderer('core.freedraw', { draw: drawFreedraw, minimap: drawStrokeMinimap }),
  defineRenderer('core.text', { draw: drawText }),
  defineRenderer('core.image', { draw: drawImageElement }),
  defineRenderer('core.frame', { draw: drawFrame, minimap: drawFrameMinimap }),
]);

export function makeRenderContext(
  editor: RenderEditor,
  element: ElementRecord,
  shape: Shape,
  path: Path2D,
  zoom: number,
  pixelRatio: number,
  paint: PaintResources,
  assets: RenderAssets = NO_ASSETS,
  imageFilter = 'none',
): RenderContext {
  return {
    zoom,
    pixelRatio,
    style: withSeed(resolveStyle(element), element.id),
    runtime: editor.elements.runtime.get(element.id),
    geometry: { shape, path },
    editor,
    paint,
    createPath: createPath2D,
    text: editor.text.layoutOf(element),
    editingText: editor.text.editing()?.elementId === element.id,
    assets,
    imageFilter,
  };
}

function withSeed(style: ElementStyle, id: string): ElementStyle {
  return style.seed !== 0 || style.roughness <= 0 ? style : { ...style, seed: seedFromId(id) };
}

const NO_ASSETS: RenderAssets = {
  image: () => ({ state: 'idle', scale: 1, width: 0, height: 0 }),
};

export function viewportStateToSize(
  viewport: ViewportState,
  size: ViewportSize,
): { readonly width: number; readonly height: number } {
  return {
    width: size.width / viewport.zoom,
    height: size.height / viewport.zoom,
  };
}
