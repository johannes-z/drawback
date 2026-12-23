import {
  boxIntersects,
  expandBox,
  ValidationError,
  type AnyEditor,
  type Box,
  type ElementId,
  type ElementRecord,
  type LayerId,
  type ViewportState,
} from '@drawback/core';
import { firstAboveGrid, layerGrid } from '../grid/grid-layering.js';
import { drawGrid } from '../grid/grid-renderer.js';
import type { HtmlRenderer } from '../renderer.js';
import { planHtmlBands, SINGLE_BAND, type BandPlan } from './bands.js';
import { setCanvasStyle, toWorld, type Display } from './display.js';
import type { ElementDrawer } from './element-drawer.js';
import {
  boxToPixels,
  exposedRects,
  inkMargin,
  mergeRects,
  pixelsToBox,
  rectArea,
  shiftFrame,
  type PixelRect,
} from './retained.js';

const CULL_MARGIN_SCREEN = 100;
/** With at least this many elements on screen, unchanged parts of the last frame are kept. */
const RETAIN_MIN_ELEMENTS = 200;
/** With at least this many, the last frame is scaled while zooming. */
const SCALE_MIN_ELEMENTS = 1_000;
/** Quiet time after which a partly kept frame is redrawn exactly. */
const SETTLE_MS = 250;
/** Changed areas tracked between two frames before the whole scene is redrawn instead. */
const MAX_DAMAGE = 10_000;
/** Share of the canvas above which redrawing everything is no more work. */
const MAX_REPAINT_SHARE = 0.7;

/** With at least this many, that redraw is spread over several frames. */
const SLICE_MIN_ELEMENTS = 1_000;
/** Drawing time per frame of a spread redraw. */
const SLICE_MS = 6;

/** What the scene canvas shows. */
interface PaintedFrame {
  readonly camera: ViewportState;
  /** Elements drawn when the whole scene was last painted. */
  readonly elements: number;
  readonly previews: ReadonlyMap<ElementId, ElementRecord>;
  readonly marked: ReadonlySet<ElementId>;
  /** Camera of the copied frame that zooming scales. */
  readonly scaledFrom?: ViewportState;
}

interface SceneBand {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
}

export interface ScenePainterDependencies {
  readonly editor: AnyEditor;
  readonly display: Display;
  /** The lowest scene canvas; its size, style and filter apply to the others. */
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  /** Whether the scene canvas has an alpha channel. */
  readonly transparent: boolean;
  readonly maximumBands: number;
  readonly drawElements: ElementDrawer['forFrame'];
  /** Adds another scene canvas above the previous ones. */
  insertCanvas(canvas: HTMLCanvasElement): void;
  htmlRendererFor(element: ElementRecord, zoom: number): HtmlRenderer | undefined;
  background(): string;
  gridVisible(): boolean;
  /** Called before elements are drawn for a whole frame. */
  beginFrame(): void;
  /** Whether a repaint of the scene is already scheduled. */
  isDirty(): boolean;
  /** Schedules a repaint of the whole scene. */
  repaint(): void;
  reportError(error: unknown, context: string): void;
}

export interface ScenePainter {
  /** Elements to paint, with gesture previews in place of their committed records. */
  visibleElements(previewed: readonly ElementRecord[]): readonly ElementRecord[];
  /** How canvases and HTML views are stacked. */
  plan(): BandPlan;
  /** Plans the stacking of `elements`; returns whether it changed. */
  updatePlan(elements: readonly ElementRecord[], hasHtml: boolean): boolean;
  /** Paints the whole scene; returns the number of elements drawn. */
  paint(elements: readonly ElementRecord[], previewed: readonly ElementRecord[]): number;
  /**
   * Paints only what changed since the last frame. Returns the number of elements drawn, or
   * `undefined` when the whole scene must be painted.
   */
  paintChanges(previewed: readonly ElementRecord[]): number | undefined;
  /** Marks the areas of `elements` as changed; `false` when the whole scene must be painted. */
  changed(elements: Iterable<ElementRecord | undefined>): boolean;
  /** Forgets the last frame, so the whole scene is painted next. */
  reset(): void;
  canvases(): readonly HTMLCanvasElement[];
  dispose(): void;
}

/** Paints the background and elements, keeping the unchanged parts of the last frame. */
export function createScenePainter(deps: ScenePainterDependencies): ScenePainter {
  const { editor, display, reportError } = deps;
  const { canvas: sceneCanvas, context: sceneContext, maximumBands } = deps;
  const document = sceneCanvas.ownerDocument;
  const window = document.defaultView;

  if (window === null) {
    throw new ValidationError('The canvas must belong to a live document.');
  }

  const bands: SceneBand[] = [{ canvas: sceneCanvas, context: sceneContext }];
  let plan: BandPlan = SINGLE_BAND;
  /** `undefined` when the whole scene must be painted. */
  let painted: PaintedFrame | undefined;
  /** World areas changed since the last frame. */
  let damage: Box[] = [];
  let zoomSource: HTMLCanvasElement | undefined;
  let settleTimer: number | undefined;
  let settleFrame: number | undefined;

  const effectiveElements = (
    worldBounds: Box,
    previewed: readonly ElementRecord[],
  ): readonly ElementRecord[] => {
    const committed = editor.elements.intersecting(worldBounds, {
      order: 'render',
      test: 'bounds',
    });

    if (previewed.length === 0) {
      return committed;
    }

    const previewIds = new Set(previewed.map((element) => element.id));
    const layerRanks = new Map(editor.layers.list().map((layer, index) => [layer.id, index]));
    const merged = [
      ...committed.filter((element) => !previewIds.has(element.id)),
      ...previewed.filter(
        (element) =>
          !element.hidden &&
          !editor.layers.effective(element.layerId).hidden &&
          boxIntersects(editor.elements.boundsFor(element, 'visual'), worldBounds),
      ),
    ];
    return merged.sort(
      (left, right) =>
        (layerRanks.get(left.layerId) ?? 0) - (layerRanks.get(right.layerId) ?? 0) ||
        (left.order < right.order ? -1 : left.order > right.order ? 1 : 0) ||
        (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
    );
  };

  /** Layers drawn under the grid, or `undefined` when no grid is drawn. */
  const layersBelowGrid = (): ReadonlySet<LayerId> | undefined =>
    deps.gridVisible() ? editor.grid.layersBelow() : undefined;

  const planBands = (elements: readonly ElementRecord[]): BandPlan => {
    const zoom = editor.viewport.get().zoom;
    return planHtmlBands(elements, {
      isHtml: (element) => deps.htmlRendererFor(element, zoom) !== undefined,
      boundsOf: (element) => editor.elements.boundsFor(element, 'visual'),
      maximumBands,
      aboveGrid: firstAboveGrid(elements, layersBelowGrid())?.id,
    });
  };

  /** Scene canvas `index`, created on first use above the previous ones. */
  const bandAt = (index: number): SceneBand => {
    const existing = bands[index];

    if (existing !== undefined) {
      return existing;
    }

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: true });

    if (context === null) {
      throw new ValidationError('Canvas 2D contexts are unavailable.');
    }

    canvas.dataset.testid = 'canvas-scene-band';
    setCanvasStyle(canvas, 1);
    canvas.style.filter = sceneCanvas.style.filter;
    canvas.width = sceneCanvas.width;
    canvas.height = sceneCanvas.height;
    canvas.style.width = sceneCanvas.style.width;
    canvas.style.height = sceneCanvas.style.height;
    deps.insertCanvas(canvas);
    const created = { canvas, context };
    bands.push(created);
    return created;
  };

  const paintGrid = (context: CanvasRenderingContext2D, camera: ViewportState): void => {
    context.save();
    context.setTransform(display.pixelRatio, 0, 0, display.pixelRatio, 0, 0);
    toWorld(context, camera);

    try {
      drawGrid(context, editor.grid.get(), editor.viewport.visibleBounds(), camera.zoom);
    } catch (error) {
      reportError(error, 'render:grid');
    }

    context.restore();
  };

  const paintBackground = (context: CanvasRenderingContext2D): void => {
    const background = deps.background();

    if (background !== 'transparent' || !deps.transparent) {
      context.fillStyle = background === 'transparent' ? '#ffffff' : background;
      context.fillRect(0, 0, display.width, display.height);
    }
  };

  const renderScene = (elements: readonly ElementRecord[], camera: ViewportState): number => {
    const used = plan.canvasZ.length;

    for (let index = 0; index < Math.max(used, bands.length); index += 1) {
      const band = index < used ? bandAt(index) : bands[index];

      if (band === undefined) {
        continue;
      }

      band.context.setTransform(display.pixelRatio, 0, 0, display.pixelRatio, 0, 0);
      band.context.clearRect(0, 0, display.width, display.height);
      band.canvas.style.display = index < used ? 'block' : 'none';
      band.canvas.style.zIndex = String(plan.canvasZ[index] ?? 1);
    }

    paintBackground(sceneContext);

    for (let index = 0; index < used; index += 1) {
      const band = bandAt(index).context;
      band.save();
      toWorld(band, camera);
    }

    const draw = deps.drawElements(camera);
    // Over every element it is on the topmost scene canvas, still under the overlay canvas and UI.
    const grid = layerGrid(layersBelowGrid(), (above) =>
      paintGrid(
        bandAt(above === undefined ? Math.max(used, 1) - 1 : (plan.canvasBand.get(above.id) ?? 0))
          .context,
        camera,
      ),
    );
    let drawn = 0;

    for (const element of elements) {
      grid.before(element);

      if (draw(bandAt(plan.canvasBand.get(element.id) ?? 0).context, element)) {
        drawn += 1;
      }
    }

    grid.end();

    for (let index = 0; index < used; index += 1) {
      bandAt(index).context.restore();
    }

    return drawn;
  };

  const elementsIn = (
    box: Box,
    camera: ViewportState,
    previewed: readonly ElementRecord[],
  ): readonly ElementRecord[] =>
    effectiveElements(expandBox(box, CULL_MARGIN_SCREEN / camera.zoom), previewed);

  /** Everything an element may have drawn, including ink outside its bounds. */
  const inkBounds = (element: ElementRecord, zoom: number): Box =>
    expandBox(
      editor.elements.boundsFor(element, 'visual'),
      inkMargin(element, zoom, CULL_MARGIN_SCREEN),
    );

  const changedArea = (element: ElementRecord | undefined): void => {
    if (element !== undefined) {
      damage.push(inkBounds(element, editor.viewport.get().zoom));
    }
  };

  /** Adds the areas of elements whose gesture previews or marks changed since `frame`. */
  const collectPreviewDamage = (
    frame: PaintedFrame,
    previews: PaintedFrame['previews'],
    marked: PaintedFrame['marked'],
  ): void => {
    for (const [id, record] of previews) {
      const before = frame.previews.get(id);

      if (before !== record) {
        changedArea(before ?? editor.elements.get(id));
        changedArea(record);
      }
    }

    for (const [id, record] of frame.previews) {
      if (!previews.has(id)) {
        changedArea(record);
        changedArea(editor.elements.get(id));
      }
    }

    for (const id of new Set([...marked, ...frame.marked])) {
      if (marked.has(id) !== frame.marked.has(id)) {
        changedArea(editor.interactions.effective(id));
      }
    }
  };

  const byId = (elements: readonly ElementRecord[]): PaintedFrame['previews'] =>
    new Map(elements.map((element) => [element.id, element]));

  /**
   * Redraws the whole scene beside the visible one over several frames, then swaps it in. Any
   * change in between drops it; the change schedules the next one.
   */
  const settleInSlices = (): void => {
    const camera = editor.viewport.get();
    const previewed = editor.interactions.rendered();
    const marked = new Set(editor.interactions.marked());
    const elements = elementsIn(editor.viewport.visibleBounds(), camera, previewed);
    const canvas = document.createElement('canvas');
    canvas.width = sceneCanvas.width;
    canvas.height = sceneCanvas.height;
    const context = canvas.getContext('2d');

    if (context === null) {
      return;
    }

    deps.beginFrame();
    context.setTransform(display.pixelRatio, 0, 0, display.pixelRatio, 0, 0);
    paintBackground(context);
    toWorld(context, camera);
    const draw = deps.drawElements(camera);
    const grid = layerGrid(layersBelowGrid(), () => paintGrid(context, camera));
    let next = 0;
    let drawn = 0;
    const slice = (): void => {
      settleFrame = undefined;

      if (deps.isDirty()) {
        return;
      }

      const end = window.performance.now() + SLICE_MS;

      while (next < elements.length && window.performance.now() < end) {
        const element = elements[next++];

        if (element === undefined) {
          continue;
        }

        grid.before(element);

        if (draw(context, element)) {
          drawn += 1;
        }
      }

      if (next < elements.length) {
        settleFrame = window.requestAnimationFrame(slice);
        return;
      }

      grid.end();
      copyFrame(sceneContext, canvas, { scale: 1, x: 0, y: 0 });
      // Frees the pixels without waiting for garbage collection.
      canvas.width = 0;
      painted = { camera, elements: drawn, previews: byId(previewed), marked };
    };
    slice();
  };

  const cancelSettling = (): void => {
    window.clearTimeout(settleTimer);

    if (settleFrame !== undefined) {
      window.cancelAnimationFrame(settleFrame);
      settleFrame = undefined;
    }
  };

  const settleLater = (): void => {
    cancelSettling();
    settleTimer = window.setTimeout(() => {
      if (painted !== undefined && painted.elements >= SLICE_MIN_ELEMENTS) {
        settleInSlices();
      } else {
        deps.repaint();
      }
    }, SETTLE_MS);
  };

  /** Copies `source` onto the scene canvas, moved and scaled. */
  const copyFrame = (
    target: CanvasRenderingContext2D,
    source: HTMLCanvasElement,
    shift: { readonly scale: number; readonly x: number; readonly y: number },
  ): void => {
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalCompositeOperation = 'copy';
    target.drawImage(
      source,
      shift.x,
      shift.y,
      source.width * shift.scale,
      source.height * shift.scale,
    );
    target.restore();
  };

  const paintChanges = (previewed: readonly ElementRecord[]): number | undefined => {
    const frame = painted;

    if (frame === undefined || frame.elements < RETAIN_MIN_ELEMENTS || plan !== SINGLE_BAND) {
      return undefined;
    }

    const camera = editor.viewport.get();
    const size = { width: sceneCanvas.width, height: sceneCanvas.height };
    const previews = byId(previewed);
    const marked = new Set(editor.interactions.marked());
    collectPreviewDamage(frame, previews, marked);
    const scaling = frame.scaledFrom !== undefined || camera.zoom !== frame.camera.zoom;

    if (scaling && (damage.length > 0 || frame.elements < SCALE_MIN_ELEMENTS)) {
      return undefined;
    }

    const source = frame.scaledFrom ?? frame.camera;
    const shift = shiftFrame(source, camera, display.pixelRatio, size);

    if (shift === undefined) {
      return undefined;
    }

    // The camera the kept pixels are drawn for, so repainted parts line up with them.
    const pixels = camera.zoom * display.pixelRatio;
    const aligned =
      shift.scale === 1
        ? { ...camera, x: source.x - shift.x / pixels, y: source.y - shift.y / pixels }
        : camera;
    const rects = [
      ...exposedRects(shift, size),
      ...mergeRects(
        damage
          .map((box) => boxToPixels(box, aligned, display.pixelRatio, size))
          .filter((rect): rect is PixelRect => rect !== undefined),
      ),
    ];
    const area = rects.reduce((total, rect) => total + rectArea(rect), 0);

    if (area > size.width * size.height * MAX_REPAINT_SHARE) {
      return undefined;
    }

    if (scaling) {
      zoomSource ??= document.createElement('canvas');

      if (frame.scaledFrom === undefined) {
        zoomSource.width = size.width;
        zoomSource.height = size.height;
        zoomSource.getContext('2d')?.drawImage(sceneCanvas, 0, 0);
      }

      copyFrame(sceneContext, zoomSource, shift);
    } else if (shift.x !== 0 || shift.y !== 0) {
      copyFrame(sceneContext, sceneCanvas, shift);
    }

    let drawn = 0;

    for (const rect of rects) {
      const box = pixelsToBox(rect, aligned, display.pixelRatio);
      const elements = elementsIn(box, aligned, previewed).filter((element) =>
        boxIntersects(inkBounds(element, aligned.zoom), box),
      );
      sceneContext.save();
      sceneContext.setTransform(1, 0, 0, 1, 0, 0);
      sceneContext.beginPath();
      sceneContext.rect(rect.x, rect.y, rect.width, rect.height);
      sceneContext.clip();
      drawn += renderScene(elements, aligned);
      sceneContext.restore();
    }

    painted = {
      camera: aligned,
      elements: frame.elements,
      previews,
      marked,
      ...(scaling ? { scaledFrom: source } : {}),
    };
    damage = [];
    settleLater();
    return drawn;
  };

  return {
    visibleElements: (previewed) =>
      elementsIn(editor.viewport.visibleBounds(), editor.viewport.get(), previewed),
    plan: () => plan,
    updatePlan: (elements, hasHtml) => {
      const next = hasHtml ? planBands(elements) : SINGLE_BAND;
      const changed = next.key !== plan.key;
      plan = next;
      return changed;
    },
    paint: (elements, previewed) => {
      const camera = editor.viewport.get();
      cancelSettling();
      deps.beginFrame();
      damage = [];
      const drawn = renderScene(elements, camera);
      painted = {
        camera,
        elements: drawn,
        previews: byId(previewed),
        marked: new Set(editor.interactions.marked()),
      };
      return drawn;
    },
    paintChanges,
    changed: (elements) => {
      // Changes pile up while the page is in the background.
      if (damage.length > MAX_DAMAGE) {
        return false;
      }

      if (painted !== undefined && painted.elements >= RETAIN_MIN_ELEMENTS) {
        for (const element of elements) {
          changedArea(element);
        }
      }

      return true;
    },
    reset: () => {
      painted = undefined;
      damage = [];
    },
    canvases: () => bands.map((band) => band.canvas),
    dispose: cancelSettling,
  };
}
