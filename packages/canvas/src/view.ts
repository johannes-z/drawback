import {
  isFrame,
  type Editor,
  type ElementDefinition,
  type ElementId,
  type AssetId,
  type ElementRecord,
  toError,
  ValidationError,
} from '@drawback/core';
import {
  builtinRenderers,
  DARK_MODE_FILTER,
  DARK_MODE_IMAGE_FILTER,
  type CanvasRenderer,
  type CanvasStats,
  type CanvasView,
  type HtmlRenderer,
  type MountCanvasOptions,
  type RenderAssets,
  type RendererRegistryApi,
} from './renderer.js';
import { createElementDrawer } from './view/element-drawer.js';
import { setCanvasStyle } from './view/display.js';
import { createLinkBadges } from './view/link-badges.js';
import { createOverlayPainter } from './view/overlay-painter.js';
import { followPluginRenderers } from './view/plugin-renderers.js';
import { createScenePainter } from './view/scene-painter.js';
import { attachInput } from './input/dom-input.js';
import { createHtmlLayer } from './view/html-layer.js';
import { createTextEditor } from './text/editor.js';
import { createFrameNameEditor } from './text/frame-name-editor.js';
import { createFontFaceLoader } from './text/font-loader.js';
import { createCanvasMeasurer } from './text/measurer.js';
import { createImageCache } from './assets/image-cache.js';
import { exportImage } from './export/export-image.js';
import { createFilePicker } from './input/transfer.js';
import { attachClipboard } from './clipboard/system-clipboard.js';
import { createPaintResources } from './style/paint.js';
import { builtinOverlayRenderers, type OverlayRenderer } from './overlays/overlay-renderers.js';

/** With this many elements in a gesture, their sketchy outlines are stretched until it ends. */
const STRETCH_MIN_ELEMENTS = 200;

interface ViewState {
  sceneDirty: boolean;
  htmlDirty: boolean;
  overlayDirty: boolean;
}

const SAFE_CANVAS_AREA = 16_777_216;
const DEFAULT_HTML_BANDS = 8;
/** Screen pixels below which an element is drawn as a box (level of detail). */
const DEFAULT_DETAIL_THRESHOLD = 2;
/** Above every band canvas and HTML view; the text editor's textarea sits at 1,000,000. */
const OVERLAY_Z_INDEX = 2_000_000;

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

  const sceneFilter = (): string => (live.theme === 'dark' ? DARK_MODE_FILTER : '');
  sceneCanvas.style.filter = sceneFilter();

  const display = { width: 0, height: 0, pixelRatio: 1 };
  const imageCache = createImageCache(document, {
    onLevel: (assetId) => assetChanged(assetId),
    ...(options.images?.memoryBudget === undefined
      ? {}
      : { memoryBudget: options.images.memoryBudget }),
  });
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

  const state: ViewState = { sceneDirty: true, htmlDirty: true, overlayDirty: true };
  let animationFrame: number | undefined;
  let disposed = false;
  let totalElements = editor.elements.query({ includeHidden: true }).length;
  let lastStats: CanvasStats = {
    frameTimeMs: 0,
    drawn: 0,
    culled: 0,
    htmlViews: 0,
    sceneBands: 1,
    images: { images: 0, bytes: 0, levels: 0 },
    pixelRatio: display.pixelRatio,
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

    if (dirty.sceneDirty ?? true) {
      scene.reset();
    }

    refresh(dirty);
  };

  /** Like `invalidate`, but keeps the unchanged parts of the last frame. */
  const refresh = (dirty: Partial<ViewState> = {}): void => {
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

  const refreshOverlay = (): void =>
    refresh({ sceneDirty: false, htmlDirty: false, overlayDirty: true });
  const repaintScene = (): void =>
    invalidate({ sceneDirty: true, htmlDirty: false, overlayDirty: false });

  const drawing = createElementDrawer({
    editor,
    display,
    renderers,
    fallbackRenderer: options.fallbackRenderer,
    paint,
    assets: renderAssets,
    detailThreshold,
    imageFilter: () => (live.theme === 'dark' ? DARK_MODE_IMAGE_FILTER : 'none'),
    reportError,
  });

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
    renderContext: (element) => drawing.renderContext(element),
    reportError,
  });

  const scene = createScenePainter({
    editor,
    display,
    canvas: sceneCanvas,
    context: sceneContext,
    transparent: transparentView,
    maximumBands,
    drawElements: drawing.forFrame,
    insertCanvas: (canvas) => root.insertBefore(canvas, overlayCanvas),
    htmlRendererFor,
    background: () =>
      live.background ?? editor.document.background() ?? live.defaultBackground ?? '#ffffff',
    gridVisible: () => live.grid !== false && editor.grid.visible(),
    beginFrame: () => imageCache.beginFrame(),
    isDirty: () => state.sceneDirty,
    repaint: repaintScene,
    reportError,
  });

  const overlayRenderers = new Map<string, OverlayRenderer>();

  for (const renderer of [...builtinOverlayRenderers, ...(options.overlayRenderers ?? [])]) {
    overlayRenderers.set(renderer.kind, renderer);
  }

  const linkBadges = createLinkBadges({
    editor,
    root,
    mode: options.linkBadges,
    clientToScreen,
    repaint: refreshOverlay,
  });
  const paintOverlay = createOverlayPainter({
    editor,
    display,
    context: overlayContext,
    renderers: overlayRenderers,
    selectionRenderer: options.selectionRenderer,
    linkBadges,
    reportError,
  });

  /** Whether the document (or a gesture) has elements that mount HTML views. */
  const usesHtml = (previewed: readonly ElementRecord[]): boolean =>
    [...renderers.values()].some(
      (renderer) =>
        renderer.html !== undefined &&
        (editor.elements.inRenderOrder({ type: renderer.type }).length > 0 ||
          previewed.some((element) => element.type === renderer.type)),
    );

  const renderFrame = (): void => {
    animationFrame = undefined;

    if (disposed) {
      return;
    }

    const started = window.performance.now();
    let drawn = lastStats.drawn;
    let culled = lastStats.culled;

    const previewed = editor.interactions.rendered();
    drawing.stretchPreviews(previewed.length >= STRETCH_MIN_ELEMENTS);
    const hasHtml = usesHtml(previewed);
    const changes = state.sceneDirty && !hasHtml ? scene.paintChanges(previewed) : undefined;

    if (changes !== undefined) {
      state.sceneDirty = false;
      drawn = changes;
      culled = Math.max(0, totalElements - drawn);
    }

    if (state.sceneDirty || (state.htmlDirty && hasHtml)) {
      const elements = scene.visibleElements(previewed);

      // Canvas bands and HTML z-indexes must change together.
      if (scene.updatePlan(elements, hasHtml)) {
        state.sceneDirty = true;
        state.htmlDirty = true;
      }

      if (state.sceneDirty) {
        state.sceneDirty = false;
        drawn = scene.paint(elements, previewed);
        culled = Math.max(0, totalElements - drawn);
      }

      if (state.htmlDirty) {
        state.htmlDirty = false;
        htmlViews.render(elements, scene.plan());
      }
    } else if (state.htmlDirty) {
      // No HTML renderers: unmount views left by an unregistered renderer.
      state.htmlDirty = false;
      htmlViews.render([], scene.plan());
    }

    if (state.overlayDirty) {
      state.overlayDirty = false;

      if (paintOverlay()) {
        refreshOverlay();
      }
    }

    lastStats = {
      frameTimeMs: window.performance.now() - started,
      drawn,
      culled,
      htmlViews: htmlViews.size(),
      sceneBands: scene.plan().canvasZ.length,
      pixelRatio: display.pixelRatio,
      images: imageCache.stats(),
    };
  };

  const syncCanvasSize = (): void => {
    const bounds = root.getBoundingClientRect();
    display.width = Math.max(0, bounds.width);
    display.height = Math.max(0, bounds.height);
    editor.viewport.setSize({ width: display.width, height: display.height });
    const devicePixelRatio = Math.max(1, window.devicePixelRatio || 1);
    const areaRatio =
      display.width * display.height === 0
        ? maximumPixelRatio
        : Math.sqrt(SAFE_CANVAS_AREA / (display.width * display.height));
    display.pixelRatio = Math.max(0.1, Math.min(devicePixelRatio, maximumPixelRatio, areaRatio));
    const width = Math.max(0, Math.round(display.width * display.pixelRatio));
    const height = Math.max(0, Math.round(display.height * display.pixelRatio));

    for (const canvas of [...scene.canvases(), overlayCanvas]) {
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${display.width}px`;
      canvas.style.height = `${display.height}px`;
    }

    if (!mounted) {
      invalidate();
      return;
    }

    scene.reset();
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
  const elementChanged = (element: ElementRecord, previous?: ElementRecord): void => {
    if (element.link !== undefined || previous?.link !== undefined) {
      linkBadges.refresh();
    }

    // Frames also clip their children.
    if (!isFrame(element) && scene.changed([previous, element])) {
      refresh();
    } else {
      invalidate();
    }
  };
  /** Repaints just the areas of `ids` when the retained frame allows it, else everything. */
  const elementsChanged = (ids: readonly ElementId[], dirty?: Partial<ViewState>): void => {
    if (ids.length > 0 && scene.changed(ids.map((id) => editor.interactions.effective(id)))) {
      refresh(dirty);
    } else {
      invalidate(dirty);
    }
  };
  /** Repaints the elements showing an asset; types without an `assets` hook repaint everything. */
  const assetChanged = (id: AssetId): void =>
    elementsChanged(editor.assets.references(id), {
      sceneDirty: true,
      htmlDirty: false,
      overlayDirty: false,
    });
  const unsubscribe = [
    followPluginRenderers(editor, renderers, overlayRenderers, () => invalidate()),
    editor.events.on('document.change', ({ changeSet }) => {
      const elementsOnly = changeSet.ops.every(
        (operation) =>
          (operation.op === 'put' ? operation.record.kind : operation.kind) === 'element',
      );

      if (elementsOnly) {
        // The element events below add the changed areas.
        refresh();
      } else {
        linkBadges.refresh();
        invalidate();
      }
    }),
    editor.events.on('document.load', () => {
      linkBadges.refresh();
      drawing.clearPaths();
      totalElements = editor.elements.query({ includeHidden: true }).length;
      invalidate();
    }),
    editor.events.on('element.create', ({ element }) => {
      totalElements += 1;
      elementChanged(element);
    }),
    editor.events.on('element.update', ({ element, previous }) =>
      elementChanged(element, previous),
    ),
    editor.events.on('element.delete', ({ element }) => {
      totalElements = Math.max(0, totalElements - 1);
      elementChanged(element);
    }),
    editor.events.on('element.runtime', (event) => elementsChanged(event.ids)),
    editor.events.on('element.type', () => {
      drawing.clearPaths();
      invalidate();
    }),
    editor.events.on('layer.change', () => invalidate()),
    editor.events.on('viewport.change', () => refresh()),
    editor.events.on('selection.change', () =>
      invalidate({ sceneDirty: false, htmlDirty: true, overlayDirty: true }),
    ),
    editor.events.on('linear.edit', () => refreshOverlay()),
    editor.events.on('handle.hover', () => refreshOverlay()),
    editor.events.on('tool.change', () => refreshOverlay()),
    editor.events.on('permissions.change', () => invalidate()),
    editor.events.on('overlay.change', () => refreshOverlay()),
    editor.events.on('presence.change', (event) => {
      if (!event.local) {
        refreshOverlay();
      }
    }),
    editor.events.on('laser.change', () => refreshOverlay()),
    editor.events.on('interaction.remote', () => refresh()),
    editor.events.on('mode.change', () => invalidate()),
    editor.events.on('interaction.start', () => refresh()),
    editor.events.on('interaction.update', () => refresh()),
    editor.events.on('interaction.commit', () => refresh()),
    editor.events.on('interaction.cancel', () => refresh()),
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
      repaintScene();
    }),
    editor.events.on('interaction.update', () => frameNameEditor.sync()),
    editor.events.on('asset.state', ({ id }) => assetChanged(id)),
    editor.events.on('image.crop', () => invalidate()),
    editor.events.on('grid.change', () => repaintScene()),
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
      // Hosts re-send every option on each render: repaint only for a change that is drawn.
      let repaint = false;

      if ('background' in next && next.background !== live.background) {
        live.background = next.background;
        repaint = true;
      }

      if ('defaultBackground' in next && next.defaultBackground !== live.defaultBackground) {
        live.defaultBackground = next.defaultBackground;
        repaint = true;
      }

      if ('grid' in next && next.grid !== live.grid) {
        live.grid = next.grid;
        repaint = true;
      }

      if ('theme' in next && next.theme !== live.theme) {
        live.theme = next.theme;
        repaint = true;

        for (const canvas of scene.canvases()) {
          canvas.style.filter = sceneFilter();
        }

        textEditor.sync();
      }

      if ('onContextMenu' in next) {
        live.onContextMenu = next.onContextMenu;
      }

      if (repaint) {
        repaintScene();
      }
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
      scene.dispose();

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
      linkBadges.dispose();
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
