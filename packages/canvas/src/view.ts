import {
  boxIntersects,
  expandBox,
  type Box,
  type Editor,
  type ElementDefinition,
  type ElementId,
  type AssetId,
  type EditorPlugin,
  type ElementRecord,
  type Shape,
  type Point,
  type ViewportState,
  toError,
} from '@drawback/core';
import { ValidationError } from '@drawback/core';
import {
  builtinRenderers,
  createPath2D,
  DARK_MODE_FILTER,
  DARK_MODE_IMAGE_FILTER,
  makeRenderContext,
  type CanvasRenderer,
  type CanvasStats,
  type CanvasView,
  type HtmlRenderer,
  type MountCanvasOptions,
  type RenderAssets,
  type RenderContext,
  type RendererRegistryApi,
} from './renderer.js';
import { attachInput } from './input/dom-input.js';
import { planHtmlBands, SINGLE_BAND, type BandPlan } from './view/bands.js';
import { createHtmlLayer } from './view/html-layer.js';
import { drawLinkBadge, drawLinkTooltip, LINK_BADGE_SIZE } from './view/link-badges.js';
import { createTextEditor } from './text/editor.js';
import { createFrameNameEditor } from './text/frame-name-editor.js';
import { createFontFaceLoader } from './text/font-loader.js';
import { createCanvasMeasurer } from './text/measurer.js';
import { createImageCache } from './assets/image-cache.js';
import { drawGrid } from './grid/grid-renderer.js';
import { createRenderEditor, drawElement, frameOfElement } from './export/render-scene.js';
import { exportImage } from './export/export-image.js';
import { createFilePicker } from './input/transfer.js';
import { attachClipboard } from './clipboard/system-clipboard.js';
import { createPaintResources } from './style/paint.js';
import { defaultSelectionRenderer } from './selection-renderer.js';
import {
  builtinOverlayRenderers,
  type OverlayRenderContext,
  type OverlayRenderer,
} from './overlays/overlay-renderers.js';

const OVERLAY_BANDS = ['below-selection', 'selection', 'above', 'top'] as const;

interface CachedPath {
  readonly path: Path2D;
  readonly shape: Shape;
}

interface SceneBand {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
}

interface ViewState {
  sceneDirty: boolean;
  htmlDirty: boolean;
  overlayDirty: boolean;
}

/** Opacity multiplier for elements marked by a gesture (e.g. pending eraser deletes). */
const MARKED_OPACITY = 0.3;
const SAFE_CANVAS_AREA = 16_777_216;
const DEFAULT_HTML_BANDS = 8;
/** Screen pixels below which an element is drawn as a box (level of detail). */
const DEFAULT_DETAIL_THRESHOLD = 2;
/** Above every band canvas and HTML view; the text editor's textarea sits at 1,000,000. */
const OVERLAY_Z_INDEX = 2_000_000;
const CULL_MARGIN_SCREEN = 100;

function setCanvasStyle(canvas: HTMLCanvasElement, zIndex: number): void {
  canvas.style.position = 'absolute';
  canvas.style.left = '0';
  canvas.style.top = '0';
  canvas.style.display = 'block';
  canvas.style.zIndex = String(zIndex);
  canvas.style.pointerEvents = 'none';
}

export function mountCanvas<Definitions extends readonly ElementDefinition[]>(
  editor: Editor<Definitions>,
  container: HTMLElement,
  options: MountCanvasOptions = {},
): CanvasView {
  const maximumPixelRatio = options.maxPixelRatio ?? 3;
  const maximumBands = options.htmlBands ?? DEFAULT_HTML_BANDS;
  const detailThreshold = options.detailThreshold ?? DEFAULT_DETAIL_THRESHOLD;
  const live: {
    background: string | undefined;
    defaultBackground: string | undefined;
    grid: boolean | undefined;
    theme: 'light' | 'dark' | undefined;
    onContextMenu: MountCanvasOptions['onContextMenu'];
  } = {
    background: options.background,
    defaultBackground: options.defaultBackground,
    grid: options.grid,
    theme: options.theme,
    onContextMenu: options.onContextMenu,
  };

  if (!Number.isFinite(maximumPixelRatio) || maximumPixelRatio <= 0) {
    throw new ValidationError('maxPixelRatio must be a positive finite number.');
  }

  if (!Number.isInteger(maximumBands) || maximumBands < 1 || maximumBands > 64) {
    throw new ValidationError('htmlBands must be an integer from 1 to 64.');
  }

  const document = container.ownerDocument;
  const window = document.defaultView;

  if (window === null) {
    throw new ValidationError('The canvas container must belong to a live document.');
  }

  if (typeof ResizeObserver !== 'function') {
    throw new ValidationError('ResizeObserver is required to mount a canvas view.');
  }

  const root = document.createElement('div');
  const sceneCanvas = document.createElement('canvas');
  const htmlLayer = document.createElement('div');
  const overlayCanvas = document.createElement('canvas');
  root.className = 'drawback-canvas';
  root.tabIndex = 0;
  root.dataset.testid = 'canvas-root';
  root.style.position = 'relative';
  root.style.display = 'block';
  root.style.width = '100%';
  root.style.height = '100%';
  root.style.overflow = 'hidden';
  root.style.touchAction = 'none';
  // Band canvases, HTML views and the overlay share one stacking context.
  root.style.isolation = 'isolate';
  sceneCanvas.dataset.testid = 'canvas-scene';
  overlayCanvas.dataset.testid = 'canvas-overlay';
  setCanvasStyle(sceneCanvas, 1);
  setCanvasStyle(overlayCanvas, OVERLAY_Z_INDEX);
  htmlLayer.dataset.testid = 'canvas-html-layer';
  htmlLayer.style.position = 'absolute';
  htmlLayer.style.inset = '0';
  // No z-index: views take their place between the band canvases in the root's stacking context.
  htmlLayer.style.zIndex = 'auto';
  htmlLayer.style.overflow = 'hidden';
  htmlLayer.style.pointerEvents = 'none';
  root.append(sceneCanvas, htmlLayer, overlayCanvas);
  container.append(root);

  const transparentView =
    options.background === 'transparent' || options.defaultBackground === 'transparent';
  const sceneContext = sceneCanvas.getContext('2d', { alpha: transparentView });
  const overlayContext = overlayCanvas.getContext('2d', { alpha: true });

  if (sceneContext === null || overlayContext === null) {
    root.remove();
    throw new ValidationError('Canvas 2D contexts are unavailable.');
  }

  const bands: SceneBand[] = [{ canvas: sceneCanvas, context: sceneContext }];
  const sceneFilter = (): string => (live.theme === 'dark' ? DARK_MODE_FILTER : '');
  sceneCanvas.style.filter = sceneFilter();

  const renderEditor = createRenderEditor(editor);
  const imageCache = createImageCache(
    document,
    options.images?.memoryBudget === undefined ? {} : { memoryBudget: options.images.memoryBudget },
  );
  const renderAssets: RenderAssets = {
    image: (assetId, size) => {
      const id = assetId as AssetId;
      const info = editor.assets.info(id);

      if (
        (info.state === 'idle' || (info.state === 'pending' && info.local && !info.decoded)) &&
        !disposed
      ) {
        void editor.assets.load(id);
      }

      const drawable = imageCache.drawable(id, size?.width ?? 0, size?.height ?? 0);
      return {
        state: info.state,
        ...(drawable === undefined ? {} : { source: drawable.source }),
        scale: drawable?.scale ?? 1,
        width: drawable?.width ?? editor.assets.get(id)?.width ?? 0,
        height: drawable?.height ?? editor.assets.get(id)?.height ?? 0,
      };
    },
  };
  const renderers = new Map<string, CanvasRenderer>();

  for (const renderer of [...builtinRenderers, ...(options.renderers ?? [])]) {
    if (renderers.has(renderer.type)) {
      throw new ValidationError(`Renderer "${renderer.type}" is already registered.`);
    }

    renderers.set(renderer.type, renderer);
  }

  let pathCache = new WeakMap<ElementRecord, CachedPath>();
  const state: ViewState = { sceneDirty: true, htmlDirty: true, overlayDirty: true };
  let animationFrame: number | undefined;
  let disposed = false;
  let cssWidth = 0;
  let cssHeight = 0;
  let pixelRatio = 1;
  let totalElements = editor.elements.query({ includeHidden: true }).length;
  let lastStats: CanvasStats = {
    frameTimeMs: 0,
    drawn: 0,
    culled: 0,
    htmlViews: 0,
    sceneBands: 1,
    images: { images: 0, bytes: 0, levels: 0 },
    pixelRatio,
  };

  const reportError = (error: unknown, context: string): void => {
    const normalized = toError(error);
    editor.events.reportError(normalized, context);
  };
  const paint = createPaintResources(
    options.fillPatterns ?? [],
    options.arrowheads ?? [],
    (error) => reportError(error, 'render:paint'),
  );

  const invalidate = (dirty: Partial<ViewState> = {}): void => {
    if (disposed) {
      return;
    }

    state.sceneDirty ||= dirty.sceneDirty ?? true;
    state.htmlDirty ||= dirty.htmlDirty ?? true;
    state.overlayDirty ||= dirty.overlayDirty ?? true;

    if (animationFrame === undefined) {
      animationFrame = window.requestAnimationFrame(renderFrame);
    }
  };

  const clientToScreen = (clientX: number, clientY: number): { x: number; y: number } => {
    const bounds = root.getBoundingClientRect();
    return { x: clientX - bounds.left, y: clientY - bounds.top };
  };

  const requestedFonts = new Set<string>();
  const requestFont = (family: string): void => {
    if (requestedFonts.has(family) || editor.fonts.status(family) !== 'unloaded') {
      return;
    }

    requestedFonts.add(family);
    void editor.fonts.load(family).finally(() => requestedFonts.delete(family));
  };

  const getRenderContext = (
    element: ElementRecord,
    geometry = editor.elements.geometry(element.id),
  ): RenderContext | undefined => {
    if (geometry === undefined) {
      return undefined;
    }

    let cached = pathCache.get(element);

    if (cached === undefined) {
      cached = { path: createPath2D(geometry.shape), shape: geometry.shape };
      pathCache.set(element, cached);
    }

    const viewport = editor.viewport.get();
    return makeRenderContext(
      renderEditor,
      element,
      cached.shape,
      cached.path,
      viewport.zoom,
      pixelRatio,
      paint,
      renderAssets,
      live.theme === 'dark' ? DARK_MODE_IMAGE_FILTER : 'none',
    );
  };

  const effectiveElements = (worldBounds: Box): readonly ElementRecord[] => {
    const previewed = editor.interactions.rendered();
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

  /** The HTML renderer an element mounts at the current zoom, if any. */
  const htmlRendererFor = (element: ElementRecord, zoom: number): HtmlRenderer | undefined => {
    const html = renderers.get(element.type)?.html;
    return html !== undefined && (zoom >= (html.minZoom ?? 0) || html.keepMounted === true)
      ? html
      : undefined;
  };

  const htmlViews = createHtmlLayer({
    editor,
    layer: htmlLayer,
    renderers,
    htmlRendererFor,
    renderContext: (element) => getRenderContext(element),
    reportError,
  });

  const planBands = (elements: readonly ElementRecord[]): BandPlan => {
    const zoom = editor.viewport.get().zoom;
    return planHtmlBands(elements, {
      isHtml: (element) => htmlRendererFor(element, zoom) !== undefined,
      boundsOf: (element) => editor.elements.boundsFor(element, 'visual'),
      maximumBands,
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
    canvas.style.filter = sceneFilter();
    canvas.width = sceneCanvas.width;
    canvas.height = sceneCanvas.height;
    canvas.style.width = sceneCanvas.style.width;
    canvas.style.height = sceneCanvas.style.height;
    root.insertBefore(canvas, overlayCanvas);
    const created = { canvas, context };
    bands.push(created);
    return created;
  };

  let plan: BandPlan = SINGLE_BAND;

  const overlayRenderers = new Map<string, OverlayRenderer>();

  for (const renderer of [...builtinOverlayRenderers, ...(options.overlayRenderers ?? [])]) {
    overlayRenderers.set(renderer.kind, renderer);
  }

  // Renderers from the editor's plugins (`plugin.canvas`), following installs and uninstalls.
  const pluginRenderers = new Map<string, () => void>();
  const installPluginRenderers = (plugin: EditorPlugin): void => {
    const facet = plugin.canvas;

    if (facet === undefined || pluginRenderers.has(plugin.id)) {
      return;
    }

    const undo: (() => void)[] = [];

    for (const renderer of facet.renderers ?? []) {
      const previous = renderers.get(renderer.type);
      renderers.set(renderer.type, renderer);
      undo.push(() => {
        if (renderers.get(renderer.type) === renderer) {
          if (previous === undefined) {
            renderers.delete(renderer.type);
          } else {
            renderers.set(renderer.type, previous);
          }
        }
      });
    }

    for (const renderer of facet.overlayRenderers ?? []) {
      const previous = overlayRenderers.get(renderer.kind);
      overlayRenderers.set(renderer.kind, renderer);
      undo.push(() => {
        if (overlayRenderers.get(renderer.kind) === renderer) {
          if (previous === undefined) {
            overlayRenderers.delete(renderer.kind);
          } else {
            overlayRenderers.set(renderer.kind, previous);
          }
        }
      });
    }

    pluginRenderers.set(plugin.id, () => undo.forEach((step) => step()));
  };

  for (const plugin of editor.plugins.list()) {
    installPluginRenderers(plugin);
  }

  const reportedOverlayKinds = new Set<string>();

  const renderSelection = (camera: ViewportState): void => {
    const selectionRenderer =
      options.selectionRenderer === null
        ? undefined
        : (options.selectionRenderer ?? defaultSelectionRenderer);

    if (selectionRenderer === undefined) {
      return;
    }

    const showSelection = editor.tools.activeDefinition().selection === true;

    try {
      selectionRenderer.draw(overlayContext, {
        outline: editor.selection.outline(),
        outlines: editor.selection.outlines(),
        handles: showSelection ? editor.selection.handles() : [],
        marquee: editor.interactions.marquee(),
        handleSize: editor.selection.options().handleSize,
        padding: editor.selection.options().padding,
        interacting: editor.interactions.active() !== undefined,
        viewport: camera,
      });
    } catch (error) {
      reportError(error, 'render:selection');
    }
  };

  let linkBadges: { readonly id: ElementId; readonly url: string; readonly box: Box }[] = [];
  let linkedElements: readonly ElementRecord[] | undefined;
  let hoveredBadge: ElementId | undefined;

  const renderLinkBadges = (camera: ViewportState): void => {
    linkBadges = [];

    if (options.linkBadges === false || editor.interactions.active() !== undefined) {
      return;
    }

    const selection = editor.selection.get();
    const skip =
      options.linkBadges === 'unselected' && selection.length === 1 ? selection[0] : undefined;

    linkedElements ??= editor.elements
      .query()
      .filter((element) => typeof element.link === 'string');

    if (linkedElements.length === 0) {
      return;
    }

    const size = LINK_BADGE_SIZE;
    const visible = editor.viewport.visibleBounds();

    for (const committed of linkedElements) {
      // Follow remote drag previews so the badge moves with the shape a peer is dragging.
      const element = editor.interactions.effective(committed.id) ?? committed;
      const url = typeof element.link === 'string' ? element.link : undefined;

      if (
        url === undefined ||
        element.id === skip ||
        editor.layers.effective(element.layerId).hidden ||
        !editor.links.canOpen(url, { elementId: element.id })
      ) {
        continue;
      }

      const bounds = editor.elements.boundsFor(element, 'visual');

      if (!boxIntersects(bounds, visible)) {
        continue;
      }

      const x = (bounds.maxX - camera.x) * camera.zoom + 4;
      const y = (bounds.minY - camera.y) * camera.zoom - size - 4;
      linkBadges.push({
        id: element.id,
        url,
        box: { minX: x, minY: y, maxX: x + size, maxY: y + size },
      });
      drawLinkBadge(overlayContext, x, y, size);
    }
  };

  /** The hovered badge's URL in a dark tooltip above it, drawn last so nothing covers it. */
  const renderLinkTooltip = (): void => {
    const badge =
      hoveredBadge === undefined
        ? undefined
        : linkBadges.find((entry) => entry.id === hoveredBadge);

    if (badge !== undefined) {
      drawLinkTooltip(overlayContext, badge.url, badge.box, cssWidth);
    }
  };

  const badgeAt = (screen: Point): (typeof linkBadges)[number] | undefined =>
    linkBadges.find(
      (entry) =>
        screen.x >= entry.box.minX &&
        screen.x <= entry.box.maxX &&
        screen.y >= entry.box.minY &&
        screen.y <= entry.box.maxY,
    );

  const renderOverlay = (): void => {
    overlayContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    overlayContext.clearRect(0, 0, cssWidth, cssHeight);
    const camera = editor.viewport.get();
    const renderContext: OverlayRenderContext = {
      editor,
      viewport: camera,
      pixelRatio,
      now: editor.overlays.now(),
    };
    const overlays = [...editor.overlays.list()].sort(
      (left, right) => left.sequence - right.sequence,
    );
    let animated = false;

    for (const band of OVERLAY_BANDS) {
      overlayContext.save();
      overlayContext.transform(
        camera.zoom,
        0,
        0,
        camera.zoom,
        -camera.x * camera.zoom,
        -camera.y * camera.zoom,
      );

      if (band === 'selection') {
        renderSelection(camera);
      }

      overlayContext.restore();

      // Badges sit with the selection chrome, below presence cursors and lasers ('above'/'top').
      if (band === 'selection') {
        renderLinkBadges(camera);
      }

      for (const overlay of overlays) {
        if (overlay.band !== band) {
          continue;
        }

        const renderer = overlayRenderers.get(overlay.kind);

        if (renderer === undefined) {
          if (!reportedOverlayKinds.has(overlay.kind)) {
            reportedOverlayKinds.add(overlay.kind);
            reportError(
              new Error(`No overlay renderer for "${overlay.kind}".`),
              `render:overlay:${overlay.kind}`,
            );
          }

          continue;
        }

        overlayContext.save();

        if (overlay.space === 'world') {
          overlayContext.transform(
            camera.zoom,
            0,
            0,
            camera.zoom,
            -camera.x * camera.zoom,
            -camera.y * camera.zoom,
          );
        }

        try {
          renderer.draw(overlayContext, overlay, renderContext);
          animated ||= renderer.animated?.(overlay, renderContext) === true;
        } catch (error) {
          reportError(error, `render:overlay:${overlay.kind}`);
        } finally {
          overlayContext.restore();
        }
      }
    }

    renderLinkTooltip();

    if (animated) {
      invalidate({ sceneDirty: false, htmlDirty: false, overlayDirty: true });
    }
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

  const renderScene = (
    elements: readonly ElementRecord[],
  ): { readonly drawn: number; readonly culled: number } => {
    const camera = editor.viewport.get();
    const used = plan.canvasZ.length;

    for (let index = 0; index < Math.max(used, bands.length); index += 1) {
      const band = index < used ? bandAt(index) : bands[index];

      if (band === undefined) {
        continue;
      }

      band.context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      band.context.clearRect(0, 0, cssWidth, cssHeight);
      band.canvas.style.display = index < used ? 'block' : 'none';
      band.canvas.style.zIndex = String(plan.canvasZ[index] ?? 1);
    }

    const context = sceneContext;
    const background =
      live.background ?? editor.document.background() ?? live.defaultBackground ?? '#ffffff';

    if (background !== 'transparent' || !transparentView) {
      context.fillStyle = background === 'transparent' ? '#ffffff' : background;
      context.fillRect(0, 0, cssWidth, cssHeight);
    }

    for (let index = 0; index < used; index += 1) {
      const band = bandAt(index).context;
      band.save();
      band.transform(
        camera.zoom,
        0,
        0,
        camera.zoom,
        -camera.x * camera.zoom,
        -camera.y * camera.zoom,
      );
    }

    if (live.grid !== false && editor.grid.visible()) {
      try {
        drawGrid(context, editor.grid.get(), editor.viewport.visibleBounds(), camera.zoom);
      } catch (error) {
        reportError(error, 'render:grid');
      }
    }

    let drawn = 0;
    imageCache.beginFrame();
    const marked = new Set(editor.interactions.marked());

    for (const element of elements) {
      const target = bandAt(plan.canvasBand.get(element.id) ?? 0).context;

      if (detailThreshold > 0 && drawAsBox(target, element, camera.zoom)) {
        drawn += 1;
        continue;
      }

      if (
        drawElement(target, element, {
          editor,
          renderers,
          renderContext: (record, geometry) => getRenderContext(record, geometry),
          fallbackRenderer: options.fallbackRenderer,
          reportError,
          requestFont,
          opacity: (record) => (marked.has(record.id) ? MARKED_OPACITY : 1),
          // Clip to the frame as previewed, so children stay clipped while it is dragged.
          frameOf: (record) =>
            frameOfElement(editor, record, (id) => editor.interactions.effective(id)),
        })
      ) {
        drawn += 1;
      }
    }

    for (let index = 0; index < used; index += 1) {
      bandAt(index).context.restore();
    }

    return { drawn, culled: Math.max(0, totalElements - drawn) };
  };

  const renderFrame = (): void => {
    animationFrame = undefined;

    if (disposed) {
      return;
    }

    const started = window.performance.now();
    let drawn = lastStats.drawn;
    let culled = lastStats.culled;

    const hasHtml = [...renderers.values()].some((renderer) => renderer.html !== undefined);

    if (state.sceneDirty || (state.htmlDirty && hasHtml)) {
      const camera = editor.viewport.get();
      const elements = effectiveElements(
        expandBox(editor.viewport.visibleBounds(), CULL_MARGIN_SCREEN / camera.zoom),
      );
      const next = hasHtml ? planBands(elements) : SINGLE_BAND;

      // Canvas bands and HTML z-indexes must change together.
      if (next.key !== plan.key) {
        state.sceneDirty = true;
        state.htmlDirty = true;
      }

      plan = next;

      if (state.sceneDirty) {
        state.sceneDirty = false;
        const sceneStats = renderScene(elements);
        drawn = sceneStats.drawn;
        culled = sceneStats.culled;
      }

      if (state.htmlDirty) {
        state.htmlDirty = false;
        htmlViews.render(elements, plan);
      }
    } else if (state.htmlDirty) {
      // No HTML renderers: unmount views left by an unregistered renderer.
      state.htmlDirty = false;
      htmlViews.render([], plan);
    }

    if (state.overlayDirty) {
      state.overlayDirty = false;
      renderOverlay();
    }

    lastStats = {
      frameTimeMs: window.performance.now() - started,
      drawn,
      culled,
      htmlViews: htmlViews.size(),
      sceneBands: plan.canvasZ.length,
      pixelRatio,
      images: imageCache.stats(),
    };
  };

  const syncCanvasSize = (): void => {
    const bounds = root.getBoundingClientRect();
    cssWidth = Math.max(0, bounds.width);
    cssHeight = Math.max(0, bounds.height);
    editor.viewport.setSize({ width: cssWidth, height: cssHeight });
    const devicePixelRatio = Math.max(1, window.devicePixelRatio || 1);
    const areaRatio =
      cssWidth * cssHeight === 0
        ? maximumPixelRatio
        : Math.sqrt(SAFE_CANVAS_AREA / (cssWidth * cssHeight));
    pixelRatio = Math.max(0.1, Math.min(devicePixelRatio, maximumPixelRatio, areaRatio));
    const width = Math.max(0, Math.round(cssWidth * pixelRatio));
    const height = Math.max(0, Math.round(cssHeight * pixelRatio));

    for (const canvas of [...bands.map((band) => band.canvas), overlayCanvas]) {
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${cssHeight}px`;
    }

    if (!mounted) {
      invalidate();
      return;
    }

    state.sceneDirty = true;
    state.htmlDirty = true;
    state.overlayDirty = true;

    if (animationFrame !== undefined) {
      window.cancelAnimationFrame(animationFrame);
    }

    renderFrame();
  };

  let mounted = false;
  const resizeObserver = new ResizeObserver(syncCanvasSize);
  resizeObserver.observe(root);
  syncCanvasSize();
  mounted = true;

  let resolutionQuery: MediaQueryList | undefined;
  const watchResolution = (): void => {
    resolutionQuery?.removeEventListener('change', onResolutionChange);
    resolutionQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    resolutionQuery.addEventListener('change', onResolutionChange);
  };
  const onResolutionChange = (): void => {
    watchResolution();
    syncCanvasSize();
  };
  watchResolution();

  const hitTestClient = (clientX: number, clientY: number): ElementId | undefined => {
    const world = editor.viewport.screenToWorld(clientToScreen(clientX, clientY));
    return editor.elements.hitTest(world)[0];
  };
  const onContextMenu = (event: MouseEvent): void => {
    const handler = live.onContextMenu;

    if (handler === undefined) {
      return;
    }

    event.preventDefault();
    const screen = clientToScreen(event.clientX, event.clientY);
    const elementId = hitTestClient(event.clientX, event.clientY);

    try {
      handler({
        clientX: event.clientX,
        clientY: event.clientY,
        screen,
        world: editor.viewport.screenToWorld(screen),
        ...(elementId === undefined ? {} : { elementId }),
      });
    } catch (error) {
      reportError(error, 'contextmenu');
    }
  };
  root.addEventListener('contextmenu', onContextMenu);
  const onBadgePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || linkBadges.length === 0) {
      return;
    }

    const badge = badgeAt(clientToScreen(event.clientX, event.clientY));

    if (badge !== undefined && editor.links.open(badge.id, { source: 'badge' })) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  root.addEventListener('pointerdown', onBadgePointerDown, { capture: true });
  const setHoveredBadge = (id: ElementId | undefined): void => {
    if (id === hoveredBadge) {
      return;
    }

    hoveredBadge = id;
    root.style.cursor = id === undefined ? editor.input.cursor() : 'pointer';
    invalidate({ sceneDirty: false, htmlDirty: false, overlayDirty: true });
  };
  const onBadgeHover = (event: PointerEvent): void => {
    setHoveredBadge(
      event.buttons === 0 ? badgeAt(clientToScreen(event.clientX, event.clientY))?.id : undefined,
    );
  };
  const onBadgeLeave = (): void => setHoveredBadge(undefined);
  root.addEventListener('pointermove', onBadgeHover);
  root.addEventListener('pointerleave', onBadgeLeave);
  const removeInput = attachInput(editor, root, clientToScreen);
  const measurer = createCanvasMeasurer(editor.fonts, document);
  const restoreMeasurer = measurer === undefined ? undefined : editor.text.setMeasurer(measurer);
  const restoreLoader = editor.fonts.setLoader(createFontFaceLoader(document));
  imageCache.setEvictionHandler((assetId) => editor.assets.release(assetId));
  const restoreAssetLoader = editor.assets.setLoader(imageCache);
  const removeTransfer =
    options.clipboard === false || options.imageTransfer === false
      ? () => undefined
      : attachClipboard(editor, root, clientToScreen);
  const picker =
    editor.assets.settings().pickFiles === undefined ? createFilePicker(document) : undefined;

  if (picker !== undefined) {
    editor.assets.configure({ pickFiles: picker });
  }
  const textEditor = createTextEditor(editor, htmlLayer, root, sceneFilter);
  const frameNameEditor = createFrameNameEditor(editor, htmlLayer, root);
  void editor.fonts.load(options.fonts?.preload ?? []);
  const unsubscribe = [
    editor.events.on('plugin.change', (event) => {
      if (event.change === 'install') {
        const plugin = editor.plugins.list().find((entry) => entry.id === event.id);

        if (plugin !== undefined) {
          installPluginRenderers(plugin);
        }
      } else {
        pluginRenderers.get(event.id)?.();
        pluginRenderers.delete(event.id);
      }

      invalidate();
    }),
    editor.events.on('document.change', () => {
      linkedElements = undefined;
      invalidate();
    }),
    editor.events.on('document.load', () => {
      linkedElements = undefined;
      pathCache = new WeakMap();
      totalElements = editor.elements.query({ includeHidden: true }).length;
      invalidate();
    }),
    editor.events.on('element.create', () => {
      totalElements += 1;
      invalidate();
    }),
    editor.events.on('element.delete', () => {
      totalElements = Math.max(0, totalElements - 1);
      invalidate();
    }),
    editor.events.on('element.runtime', () => invalidate()),
    editor.events.on('element.type', () => {
      pathCache = new WeakMap();
      invalidate();
    }),
    editor.events.on('layer.change', () => invalidate()),
    editor.events.on('viewport.change', () => invalidate()),
    editor.events.on('selection.change', () =>
      invalidate({ sceneDirty: false, htmlDirty: true, overlayDirty: true }),
    ),
    editor.events.on('tool.change', () =>
      invalidate({ sceneDirty: false, htmlDirty: false, overlayDirty: true }),
    ),
    editor.events.on('permissions.change', () => invalidate()),
    editor.events.on('overlay.change', () =>
      invalidate({ sceneDirty: false, htmlDirty: false, overlayDirty: true }),
    ),
    editor.events.on('presence.change', (event) => {
      if (!event.local) {
        invalidate({ sceneDirty: false, htmlDirty: false, overlayDirty: true });
      }
    }),
    editor.events.on('laser.change', () =>
      invalidate({ sceneDirty: false, htmlDirty: false, overlayDirty: true }),
    ),
    editor.events.on('interaction.remote', () => invalidate()),
    editor.events.on('mode.change', () => invalidate()),
    editor.events.on('interaction.start', () => invalidate()),
    editor.events.on('interaction.update', () => invalidate()),
    editor.events.on('interaction.commit', () => invalidate()),
    editor.events.on('interaction.cancel', () => invalidate()),
    editor.events.on('text.editing', () => {
      textEditor.sync();
      invalidate();
    }),
    editor.events.on('font.status', () => {
      textEditor.sync();
      invalidate();
    }),
    editor.events.on('viewport.change', () => textEditor.sync()),
    editor.events.on('viewport.change', () => frameNameEditor.sync()),
    editor.events.on('frame.editing', () => {
      frameNameEditor.sync();
      invalidate({ sceneDirty: true, htmlDirty: false, overlayDirty: false });
    }),
    editor.events.on('interaction.update', () => frameNameEditor.sync()),
    editor.events.on('asset.state', () =>
      invalidate({ sceneDirty: true, htmlDirty: false, overlayDirty: false }),
    ),
    editor.events.on('image.crop', () => invalidate()),
    editor.events.on('grid.change', () =>
      invalidate({ sceneDirty: true, htmlDirty: false, overlayDirty: false }),
    ),
    editor.events.on('interaction.update', () => textEditor.sync()),
    editor.events.on('document.change', () => textEditor.sync()),
  ];

  const registry: RendererRegistryApi = {
    register(renderer, registerOptions = {}) {
      if (renderers.has(renderer.type) && !registerOptions.replace) {
        throw new ValidationError(`Renderer "${renderer.type}" is already registered.`);
      }

      renderers.set(renderer.type, renderer);
      invalidate();
    },
    unregister(type) {
      const removed = renderers.delete(type);

      if (removed) {
        invalidate();
      }

      return removed;
    },
  };

  return {
    renderers: registry,
    root,
    setOptions: (next) => {
      if ('background' in next) {
        live.background = next.background;
      }

      if ('defaultBackground' in next) {
        live.defaultBackground = next.defaultBackground;
      }

      if ('grid' in next) {
        live.grid = next.grid;
      }

      if ('theme' in next) {
        live.theme = next.theme;

        for (const band of bands) {
          band.canvas.style.filter = sceneFilter();
        }

        textEditor.sync();
      }

      if ('onContextMenu' in next) {
        live.onContextMenu = next.onContextMenu;
      }

      invalidate({ sceneDirty: true, htmlDirty: false, overlayDirty: false });
    },
    hitTestClient,
    exportImage: (exportOptions = {}) =>
      exportImage(editor, {
        ...(options.fallbackRenderer === undefined
          ? {}
          : { fallbackRenderer: options.fallbackRenderer }),
        ...(options.fillPatterns === undefined ? {} : { fillPatterns: options.fillPatterns }),
        ...(options.arrowheads === undefined ? {} : { arrowheads: options.arrowheads }),
        ...exportOptions,
        renderers: [...renderers.values(), ...(exportOptions.renderers ?? [])],
      }),
    invalidate: () => invalidate(),
    clientToScreen,
    stats: () => Object.freeze({ ...lastStats, images: imageCache.stats() }),
    dispose: () => {
      if (disposed) {
        return;
      }

      disposed = true;

      if (animationFrame !== undefined) {
        window.cancelAnimationFrame(animationFrame);
      }

      for (const dispose of unsubscribe) {
        dispose();
      }

      textEditor.dispose();
      frameNameEditor.dispose();
      removeTransfer();
      restoreAssetLoader();
      imageCache.dispose();

      if (picker !== undefined && editor.assets.settings().pickFiles === picker) {
        editor.assets.configure({ pickFiles: undefined });
      }

      root.removeEventListener('contextmenu', onContextMenu);
      root.removeEventListener('pointerdown', onBadgePointerDown, { capture: true });
      root.removeEventListener('pointermove', onBadgeHover);
      root.removeEventListener('pointerleave', onBadgeLeave);
      removeInput();
      restoreMeasurer?.();
      restoreLoader();
      resizeObserver.disconnect();
      resolutionQuery?.removeEventListener('change', onResolutionChange);

      htmlViews.dispose();

      root.remove();
    },
  };
}
