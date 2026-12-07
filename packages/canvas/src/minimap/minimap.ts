import {
  boxContains,
  boxUnion,
  type AnyEditor,
  type Box,
  type ElementRecord,
  toError,
} from '@drawback/core';
import { builtinRenderers, type CanvasRenderer } from '../renderer.js';

const BOXES_ONLY_ABOVE = 20_000;
/** Space around the map's contents, as a share of its smaller side. */
const MARGIN = 0.06;

export interface MinimapColors {
  readonly background: string;
  readonly element: string;
  /** Outline of the visible area. */
  readonly viewport: string;
  readonly viewportFill: string;
}

export interface MinimapOptions {
  /** CSS pixels (default 200 × 140). */
  readonly width?: number;
  readonly height?: number;
  /** Elements to draw (default: every viewable, visible element). */
  readonly include?: (element: ElementRecord) => boolean;
  /** Only these layers (default: all). */
  readonly layers?: readonly string[];
  /**
   * Renderers whose `minimap` hook draws simplified representations; they add to (and, per type,
   * replace) the built-in ones, which draw lines, arrows and freehand as strokes.
   */
  readonly renderers?: readonly CanvasRenderer[];
  readonly colors?: Partial<MinimapColors>;
}

export interface MinimapView {
  readonly canvas: HTMLCanvasElement;
  setOptions(options: Partial<MinimapOptions>): void;
  /** World area the minimap currently shows. */
  extent(): Box;
  redraw(): void;
  dispose(): void;
}

const DEFAULT_COLORS: MinimapColors = {
  background: 'rgba(255, 255, 255, 0.92)',
  element: '#868e96',
  viewport: 'transparent',
  viewportFill: 'rgba(66, 99, 235, 0.2)',
};

function sameList<Value>(
  a: readonly Value[] | undefined,
  b: readonly Value[] | undefined,
): boolean {
  return (
    a === b ||
    (a !== undefined &&
      b !== undefined &&
      a.length === b.length &&
      a.every((value, index) => value === b[index]))
  );
}

function optionsChanged(current: MinimapOptions, next: Partial<MinimapOptions>): boolean {
  return (Object.keys(next) as (keyof MinimapOptions)[]).some((key) => {
    switch (key) {
      case 'renderers':
      case 'layers':
        return !sameList<unknown>(current[key], next[key]);
      case 'colors': {
        const a: Partial<MinimapColors> = current.colors ?? {};
        const b: Partial<MinimapColors> = next.colors ?? {};
        const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof MinimapColors)[]);
        return [...keys].some((name) => a[name] !== b[name]);
      }
      default:
        return current[key] !== next[key];
    }
  });
}

/** Document overview: click centers the viewport, dragging the visible area pans. */
export function mountMinimap(
  editor: AnyEditor,
  container: HTMLElement,
  initial: MinimapOptions = {},
): MinimapView {
  let options: MinimapOptions = { ...initial };
  const document = container.ownerDocument;
  const window = document.defaultView;
  const canvas = document.createElement('canvas');
  canvas.dataset.testid = 'minimap';
  canvas.style.display = 'block';
  canvas.style.touchAction = 'none';
  canvas.style.cursor = 'pointer';
  container.append(canvas);
  const context = canvas.getContext('2d');
  let frame: number | undefined;
  let disposed = false;
  let center = { x: 0, y: 0 };
  let scale = 1;
  let layoutKey = '';

  const size = (): { width: number; height: number } => ({
    width: options.width ?? 200,
    height: options.height ?? 140,
  });

  const colors = (): MinimapColors => ({ ...DEFAULT_COLORS, ...options.colors });

  const elements = (): readonly ElementRecord[] => {
    const layers = options.layers === undefined ? undefined : new Set(options.layers);
    const shown = (element: ElementRecord): boolean =>
      !editor.layers.effective(element.layerId).hidden &&
      (layers === undefined || layers.has(element.layerId)) &&
      (options.include?.(element) ?? true);
    const committed = editor.elements.inRenderOrder().filter(shown);
    const previewed = editor.interactions.rendered();

    if (previewed.length === 0) {
      return committed;
    }

    const previews = new Map(previewed.map((element) => [element.id, element]));
    const merged = committed.map((element) => previews.get(element.id) ?? element);

    for (const element of merged) {
      previews.delete(element.id);
    }

    for (const element of previews.values()) {
      if (!element.hidden && shown(element)) {
        merged.push(element);
      }
    }

    return merged.filter((element) => !element.hidden);
  };

  const toMinimap = (x: number, y: number) => ({
    x: (x - center.x) * scale + size().width / 2,
    y: (y - center.y) * scale + size().height / 2,
  });

  const toWorld = (x: number, y: number) => ({
    x: (x - size().width / 2) / scale + center.x,
    y: (y - size().height / 2) / scale + center.y,
  });

  const extent = (): Box => {
    const { width, height } = size();
    return {
      minX: center.x - width / 2 / scale,
      minY: center.y - height / 2 / scale,
      maxX: center.x + width / 2 / scale,
      maxY: center.y + height / 2 / scale,
    };
  };

  let sceneVersion = 0;
  let content:
    | {
        readonly version: number;
        readonly box: Box | undefined;
        readonly list: readonly ElementRecord[];
      }
    | undefined;
  let layer: { readonly key: string; readonly canvas: HTMLCanvasElement } | undefined;

  const drawElements = (
    target: CanvasRenderingContext2D,
    list: readonly ElementRecord[],
    palette: MinimapColors,
    origin: { readonly x: number; readonly y: number },
    drawScale: number,
  ): void => {
    const renderers = new Map(
      [...builtinRenderers, ...(options.renderers ?? [])].map((renderer) => [
        renderer.type,
        renderer,
      ]),
    );
    const boxesOnly = list.length > BOXES_ONLY_ABOVE;
    target.fillStyle = palette.element;
    target.strokeStyle = palette.element;
    target.globalAlpha = 0.6;

    for (const element of list) {
      const hook = boxesOnly ? undefined : renderers.get(element.type)?.minimap;

      if (hook !== undefined) {
        const { matrix, shape } = editor.elements.geometryFor(element);
        target.save();
        target.translate(-origin.x * drawScale, -origin.y * drawScale);
        target.scale(drawScale, drawScale);
        target.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);

        try {
          hook(target, element, { scale: drawScale, shape });
        } catch (error) {
          editor.events.reportError(toError(error), `minimap:${element.type}`);
        } finally {
          target.restore();
          target.fillStyle = palette.element;
          target.strokeStyle = palette.element;
        }

        continue;
      }

      const box = editor.elements.boundsFor(element, 'geometric');
      target.fillRect(
        (box.minX - origin.x) * drawScale,
        (box.minY - origin.y) * drawScale,
        Math.max(1, (box.maxX - box.minX) * drawScale),
        Math.max(1, (box.maxY - box.minY) * drawScale),
      );
    }

    target.globalAlpha = 1;
  };

  const draw = (): void => {
    frame = undefined;

    if (disposed || context === null) {
      return;
    }

    const { width, height } = size();
    const ratio = Math.max(1, window?.devicePixelRatio ?? 1);
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);

    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    if (content?.version !== sceneVersion) {
      const list = elements();
      let box: Box | undefined;

      for (const element of list) {
        box = boxUnion(box, editor.elements.boundsFor(element, 'geometric'));
      }

      content = { version: sceneVersion, box, list };
    }

    const visible = editor.viewport.visibleBounds();
    const area = boxUnion(content.box, visible) ?? visible;
    const sizeKey = `${width}x${height}`;
    // Gestures keep the layout while everything fits, so the map does not jitter.
    const frozen =
      layoutKey === sizeKey &&
      editor.interactions.active() !== undefined &&
      boxContains(extent(), area);

    if (!frozen) {
      const margin = 2 * MARGIN * Math.min(width, height);
      layoutKey = sizeKey;
      center = { x: (area.minX + area.maxX) / 2, y: (area.minY + area.maxY) / 2 };
      scale = Math.min(
        (width - margin) / Math.max(1, area.maxX - area.minX),
        (height - margin) / Math.max(1, area.maxY - area.minY),
      );
    }

    const palette = colors();
    const origin = { x: content.box?.minX ?? 0, y: content.box?.minY ?? 0 };
    const layerScale = 2 ** Math.ceil(Math.log2(scale));
    const layerWidth = Math.max(
      1,
      Math.ceil(((content.box?.maxX ?? 0) - origin.x) * layerScale * ratio) + 2,
    );
    const layerHeight = Math.max(
      1,
      Math.ceil(((content.box?.maxY ?? 0) - origin.y) * layerScale * ratio) + 2,
    );
    const key = `${sceneVersion}|${layerScale}|${ratio}`;

    if (layer?.key !== key) {
      const offscreen = layer?.canvas ?? document.createElement('canvas');

      if (offscreen.width !== layerWidth || offscreen.height !== layerHeight) {
        offscreen.width = layerWidth;
        offscreen.height = layerHeight;
      }

      const target = offscreen.getContext('2d');

      if (target !== null) {
        target.setTransform(1, 0, 0, 1, 0, 0);
        target.clearRect(0, 0, layerWidth, layerHeight);
        target.setTransform(ratio, 0, 0, ratio, 0, 0);
        drawElements(target, content.list, palette, origin, layerScale);
      }

      layer = { key, canvas: offscreen };
    }

    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, pixelWidth, pixelHeight);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.fillStyle = palette.background;
    context.fillRect(0, 0, width, height);
    const layerAt = toMinimap(origin.x, origin.y);
    context.drawImage(
      layer.canvas,
      layerAt.x,
      layerAt.y,
      (layer.canvas.width / ratio) * (scale / layerScale),
      (layer.canvas.height / ratio) * (scale / layerScale),
    );
    const view = toMinimap(visible.minX, visible.minY);
    const viewWidth = (visible.maxX - visible.minX) * scale;
    const viewHeight = (visible.maxY - visible.minY) * scale;
    context.fillStyle = palette.viewportFill;
    context.fillRect(view.x, view.y, viewWidth, viewHeight);
    context.strokeStyle = palette.viewport;
    context.lineWidth = 1.5;
    context.strokeRect(view.x, view.y, viewWidth, viewHeight);
  };

  const schedule = (): void => {
    if (disposed || frame !== undefined) {
      return;
    }

    if (window === null) {
      draw();
      return;
    }

    frame = window.requestAnimationFrame(draw);
  };

  let drag:
    | {
        readonly pointerId: number;
        readonly x: number;
        readonly y: number;
        readonly scale: number;
        readonly center: { readonly x: number; readonly y: number };
      }
    | undefined;

  const local = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const centerAt = (worldX: number, worldY: number): void => {
    void editor.viewport.centerOn({ x: worldX, y: worldY });
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) {
      return;
    }

    event.preventDefault();
    const at = local(event);
    const point = toWorld(at.x, at.y);
    const visible = editor.viewport.visibleBounds();
    const inside =
      point.x >= visible.minX &&
      point.x <= visible.maxX &&
      point.y >= visible.minY &&
      point.y <= visible.maxY;
    let target = { x: (visible.minX + visible.maxX) / 2, y: (visible.minY + visible.maxY) / 2 };

    if (!inside) {
      target = point;
      centerAt(point.x, point.y);
    }

    drag = { pointerId: event.pointerId, x: at.x, y: at.y, scale, center: target };
    canvas.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (drag === undefined || drag.pointerId !== event.pointerId) {
      return;
    }

    const at = local(event);
    centerAt(
      drag.center.x + (at.x - drag.x) / drag.scale,
      drag.center.y + (at.y - drag.y) / drag.scale,
    );
  };

  const onPointerUp = (event: PointerEvent): void => {
    if (drag?.pointerId === event.pointerId) {
      drag = undefined;
      canvas.releasePointerCapture?.(event.pointerId);
    }
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  const unsubscribe = (
    [
      'document.change',
      'document.load',
      'viewport.change',
      'layer.change',
      'permissions.change',
      'mode.change',
      'interaction.start',
      'interaction.update',
      'interaction.commit',
      'interaction.cancel',
    ] as const
  ).map((name) =>
    editor.events.on(name, () => {
      if (name !== 'viewport.change') {
        sceneVersion += 1;
      }

      schedule();
    }),
  );
  draw();

  return {
    canvas,
    setOptions: (next) => {
      if (!optionsChanged(options, next)) {
        return;
      }

      options = { ...options, ...next };
      sceneVersion += 1;
      schedule();
    },
    extent,
    redraw: () => {
      sceneVersion += 1;
      schedule();
    },
    dispose: () => {
      if (disposed) {
        return;
      }

      disposed = true;

      if (frame !== undefined) {
        window?.cancelAnimationFrame(frame);
      }

      for (const stop of unsubscribe) {
        stop();
      }

      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.remove();
    },
  };
}
