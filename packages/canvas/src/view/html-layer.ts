import {
  applyMatrix,
  invertMatrix,
  multiplyMatrix,
  type AnyEditor,
  type ElementId,
  type ElementRecord,
  type Matrix2D,
} from '@drawback/core';
import { frameOfElement } from '../export/render-scene.js';
import type { CanvasRenderer, HtmlRenderer, HtmlViewHandle, RenderContext } from '../renderer.js';
import type { BandPlan } from './bands.js';

export interface MountedView {
  readonly wrapper: HTMLElement;
  readonly renderer: HtmlRenderer;
  handle: HtmlViewHandle;
  element: ElementRecord;
}

export interface HtmlLayerDependencies {
  readonly editor: AnyEditor;
  /** The container HTML views mount into. */
  readonly layer: HTMLElement;
  readonly renderers: ReadonlyMap<string, CanvasRenderer>;
  htmlRendererFor(element: ElementRecord, zoom: number): HtmlRenderer | undefined;
  renderContext(element: ElementRecord): RenderContext | undefined;
  reportError(error: unknown, context: string): void;
}

export interface HtmlLayer {
  /** Mounts, updates, positions and stacks the HTML views of `elements` per `plan`. */
  render(elements: readonly ElementRecord[], plan: BandPlan): void;
  /** Mounted views. */
  size(): number;
  dispose(): void;
}

function matrixCss(matrix: Matrix2D): string {
  return `matrix(${matrix.a},${matrix.b},${matrix.c},${matrix.d},${matrix.e},${matrix.f})`;
}

/** The HTML views of custom elements, positioned over the canvas and stacked between bands. */
export function createHtmlLayer(deps: HtmlLayerDependencies): HtmlLayer {
  const editor = deps.editor;
  const mountedViews = new Map<ElementId, MountedView>();

  const updateHtmlViewTransform = (
    mounted: MountedView,
    element: ElementRecord,
    zIndex: number,
  ): void => {
    const geometry = editor.elements.geometryFor(element);
    const camera = editor.viewport.get();
    const viewportTransform: Matrix2D = {
      a: camera.zoom,
      b: 0,
      c: 0,
      d: camera.zoom,
      e: -camera.x * camera.zoom,
      f: -camera.y * camera.zoom,
    };
    const transform = multiplyMatrix(viewportTransform, geometry.matrix);
    mounted.wrapper.style.position = 'absolute';
    mounted.wrapper.style.left = '0';
    mounted.wrapper.style.top = '0';
    mounted.wrapper.style.width = `${element.w}px`;
    mounted.wrapper.style.height = `${element.h}px`;
    mounted.wrapper.style.transformOrigin = '0 0';
    mounted.wrapper.style.transform = matrixCss(transform);
    mounted.wrapper.style.zIndex = String(zIndex);
    // Frames clip their children's HTML views like their canvas drawing.
    const frame = frameOfElement(editor, element, (id) => editor.interactions.effective(id));

    if (frame === undefined) {
      mounted.wrapper.style.clipPath = '';
    } else {
      const toLocal = invertMatrix(geometry.matrix);
      const corners = [
        { x: frame.x, y: frame.y },
        { x: frame.x + frame.w, y: frame.y },
        { x: frame.x + frame.w, y: frame.y + frame.h },
        { x: frame.x, y: frame.y + frame.h },
      ].map((corner) => applyMatrix(toLocal, corner));
      mounted.wrapper.style.clipPath = `polygon(${corners.map((point) => `${point.x}px ${point.y}px`).join(', ')})`;
    }

    const interactive =
      mounted.renderer.interactive === 'always' ||
      (mounted.renderer.interactive === 'when-selected' && editor.selection.has(element.id));
    mounted.wrapper.style.pointerEvents = interactive ? 'auto' : 'none';
    const layerState = editor.layers.effective(element.layerId);
    mounted.wrapper.style.opacity = String(layerState.opacity * element.opacity);
    mounted.wrapper.dataset.canvasInteractive = interactive ? 'true' : 'false';
  };

  const unmountHtmlView = (id: ElementId, mounted: MountedView): void => {
    try {
      mounted.handle.unmount();
    } catch (error) {
      deps.reportError(error, `html-unmount:${mounted.element.type}`);
    }

    mounted.wrapper.remove();
    mountedViews.delete(id);
  };

  const render = (elements: readonly ElementRecord[], plan: BandPlan): void => {
    const camera = editor.viewport.get();
    const desired = new Map<ElementId, { element: ElementRecord; renderer: HtmlRenderer }>();
    const htmlRenderers = [...deps.renderers.values()].filter(
      (renderer) => renderer.html !== undefined,
    );

    if (htmlRenderers.length > 0) {
      for (const element of elements) {
        const html = deps.htmlRendererFor(element, camera.zoom);

        if (html !== undefined) {
          desired.set(element.id, { element, renderer: html });
        }
      }

      for (const renderer of htmlRenderers) {
        const html = renderer.html;

        if (html?.keepMounted !== true) {
          continue;
        }

        for (const element of editor.elements.inRenderOrder({ type: renderer.type })) {
          if (!desired.has(element.id)) {
            desired.set(element.id, { element, renderer: html });
          }
        }
      }
    }

    for (const [id, mounted] of mountedViews) {
      const next = desired.get(id);

      if (next === undefined || next.renderer !== mounted.renderer) {
        unmountHtmlView(id, mounted);
      }
    }

    let offscreenZ = plan.nextZ;

    for (const { element, renderer } of desired.values()) {
      let mounted = mountedViews.get(element.id);

      if (mounted === undefined) {
        const wrapper = deps.layer.ownerDocument.createElement('div');
        wrapper.dataset.canvasElementId = element.id;
        const renderContext = deps.renderContext(element);

        if (renderContext === undefined) {
          continue;
        }

        try {
          const handle = renderer.mount(wrapper, element, renderContext);
          mounted = { wrapper, renderer, handle, element };
          mountedViews.set(element.id, mounted);
        } catch (error) {
          deps.reportError(error, `html-mount:${element.type}`);
          continue;
        }
      } else {
        const renderContext = deps.renderContext(element);

        if (renderContext === undefined) {
          unmountHtmlView(element.id, mounted);
          continue;
        }

        try {
          mounted.handle.update(element, renderContext);
          mounted.element = element;
        } catch (error) {
          deps.reportError(error, `html-update:${element.type}`);
          unmountHtmlView(element.id, mounted);
          continue;
        }
      }

      const zIndex = plan.htmlZ.get(element.id) ?? offscreenZ++;
      updateHtmlViewTransform(mounted, element, zIndex);

      // Re-appending would reload iframes and blur inputs; z-index does the stacking.
      if (mounted.wrapper.parentNode !== deps.layer) {
        deps.layer.append(mounted.wrapper);
      }
    }
  };

  return {
    render,
    size: () => mountedViews.size,
    dispose: () => {
      for (const [id, mounted] of mountedViews) {
        unmountHtmlView(id, mounted);
      }
    },
  };
}
