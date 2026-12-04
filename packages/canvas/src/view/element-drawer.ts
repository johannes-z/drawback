import type { AnyEditor, ElementRecord, Shape, ViewportState } from '@drawback/core';
import {
  createRenderEditor,
  drawElement,
  frameOfElement,
  type DrawElementDependencies,
} from '../export/render-scene.js';
import {
  createPath2D,
  makeRenderContext,
  type CanvasRenderer,
  type RenderAssets,
  type RenderContext,
} from '../renderer.js';
import type { PaintResources } from '../style/paint.js';
import { stretchRoughPaths } from '../style/rough.js';
import type { Display } from './display.js';

/** Opacity multiplier for elements marked by a gesture (e.g. pending eraser deletes). */
const MARKED_OPACITY = 0.3;

export interface ElementDrawerDependencies {
  readonly editor: AnyEditor;
  readonly display: Display;
  readonly renderers: ReadonlyMap<string, CanvasRenderer>;
  readonly fallbackRenderer: DrawElementDependencies['fallbackRenderer'];
  readonly paint: PaintResources;
  readonly assets: RenderAssets;
  /** Screen pixels below which an element is drawn as a box; 0 disables it. */
  readonly detailThreshold: number;
  /** CSS filter for images, which keep their colors in dark mode. */
  imageFilter(): string;
  reportError(error: unknown, context: string): void;
}

export interface ElementDrawer {
  renderContext(
    element: ElementRecord,
    geometry?: ReturnType<AnyEditor['elements']['geometry']>,
  ): RenderContext | undefined;
  /** A function drawing elements as of now; its result says whether anything was drawn. */
  forFrame(
    camera: ViewportState,
  ): (target: CanvasRenderingContext2D, element: ElementRecord) => boolean;
  /** Whether previewed elements stretch their committed sketchy outlines. */
  stretchPreviews(stretch: boolean): void;
  /** Forgets cached paths (after a load or an element type change). */
  clearPaths(): void;
}

/** Draws single elements of the live view with their registered renderers. */
export function createElementDrawer(deps: ElementDrawerDependencies): ElementDrawer {
  const { editor, display, renderers, detailThreshold, reportError } = deps;
  const renderEditor = createRenderEditor(editor);
  /** Keyed by shape: moved elements keep theirs. */
  let pathCache = new WeakMap<Shape, Path2D>();
  const requestedFonts = new Set<string>();
  const requestFont = (family: string): void => {
    if (requestedFonts.has(family) || editor.fonts.status(family) !== 'unloaded') {
      return;
    }

    requestedFonts.add(family);
    void editor.fonts.load(family).finally(() => requestedFonts.delete(family));
  };

  let stretchPreviews = false;
  const getRenderContext = (
    element: ElementRecord,
    geometry = editor.elements.geometry(element.id),
  ): RenderContext | undefined => {
    if (geometry === undefined) {
      return undefined;
    }

    if (stretchPreviews) {
      const committed = editor.elements.geometry(element.id)?.shape;

      if (committed !== undefined && committed !== geometry.shape) {
        stretchRoughPaths(committed, geometry.shape);
      }
    }

    let path = pathCache.get(geometry.shape);

    if (path === undefined) {
      path = createPath2D(geometry.shape);
      pathCache.set(geometry.shape, path);
    }

    const viewport = editor.viewport.get();
    return makeRenderContext(
      renderEditor,
      element,
      geometry.shape,
      path,
      viewport.zoom,
      display.pixelRatio,
      deps.paint,
      deps.assets,
      deps.imageFilter(),
    );
  };

  /** Level of detail: a tiny element is a box in its stroke color. Returns whether it drew. */
  const drawAsBox = (
    context: CanvasRenderingContext2D,
    element: ElementRecord,
    zoom: number,
  ): boolean => {
    const bounds = editor.elements.boundsFor(element, 'visual');
    const size = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) * zoom;

    if (size >= detailThreshold || editor.layers.effective(element.layerId).hidden) {
      return false;
    }

    const color = element.style?.strokeColor;
    context.save();
    context.globalAlpha *= editor.layers.effective(element.layerId).opacity * element.opacity;
    context.fillStyle = typeof color === 'string' ? color : '#868e96';
    context.fillRect(
      bounds.minX,
      bounds.minY,
      Math.max(bounds.maxX - bounds.minX, 1 / zoom),
      Math.max(bounds.maxY - bounds.minY, 1 / zoom),
    );
    context.restore();
    return true;
  };

  /** Draws single elements, as boxes when tiny; the result says whether anything was drawn. */
  const forFrame = (
    camera: ViewportState,
  ): ((target: CanvasRenderingContext2D, element: ElementRecord) => boolean) => {
    const marked = new Set(editor.interactions.marked());
    const dependencies: DrawElementDependencies = {
      editor,
      renderers,
      renderContext: (record, geometry) => getRenderContext(record, geometry),
      fallbackRenderer: deps.fallbackRenderer,
      reportError,
      requestFont,
      opacity: (record) => (marked.has(record.id) ? MARKED_OPACITY : 1),
      // Clip to the frame as previewed, so children stay clipped while it is dragged.
      frameOf: (record) =>
        frameOfElement(editor, record, (id) => editor.interactions.effective(id)),
    };
    return (target, element) =>
      (detailThreshold > 0 && drawAsBox(target, element, camera.zoom)) ||
      drawElement(target, element, dependencies);
  };

  return {
    renderContext: getRenderContext,
    forFrame,
    stretchPreviews: (stretch) => {
      stretchPreviews = stretch;
    },
    clearPaths: () => {
      pathCache = new WeakMap();
    },
  };
}
