import {
  freedrawFillShape,
  freedrawLocalPoints,
  freedrawSize,
  freedrawVariability,
  type ElementRecord,
  type FreedrawOptions,
  type Shape,
} from '@drawback/core';
import { getStroke } from 'perfect-freehand';
import { paintShape, type PaintContext } from '../style/paint.js';

interface StrokeCacheEntry {
  readonly key: string;
  readonly path: Path2D;
}

// Keyed by the props object: it is replaced on every points/options edit, while moves keep it.
const strokeCache = new WeakMap<object, StrokeCacheEntry>();
// The same shape object each frame lets the rough fill reuse its cached sketch.
const fillCache = new WeakMap<object, { readonly shape: Shape; readonly path: Path2D } | null>();

function propsOf(element: ElementRecord): object {
  return element.props !== null && typeof element.props === 'object' ? element.props : {};
}

function optionsOf(element: ElementRecord): FreedrawOptions {
  const options: unknown = Reflect.get(propsOf(element), 'options');
  return options !== null && typeof options === 'object' ? (options as FreedrawOptions) : {};
}

/** Builds the filled outline path of a freedraw stroke with perfect-freehand. */
export function freedrawOutline(element: ElementRecord, strokeWidth: number): Path2D {
  const options = optionsOf(element);
  const variability = freedrawVariability(element);
  const points = freedrawLocalPoints(element).map(({ x, y, pressure }) => [x, y, pressure]);
  const outline = getStroke(points, {
    size: freedrawSize(strokeWidth, variability),
    // No thinning keeps the width at `size` whatever the pressure.
    thinning: variability === 'constant' ? 0 : (options.thinning ?? 0.6),
    smoothing: options.smoothing ?? 0.5,
    streamline: options.streamline ?? 0.5,
    simulatePressure: Reflect.get(propsOf(element), 'simulatePressure') !== false,
    // Excalidraw's ease-out sine: mid pressure renders fuller than linear.
    easing: (t) => Math.sin((t * Math.PI) / 2),
    start: { cap: true, taper: options.taperStart ?? 0 },
    end: { cap: true, taper: options.taperEnd ?? 0 },
    last: true,
  });
  const path = new Path2D();
  const count = outline.length;

  if (count < 2) {
    return path;
  }

  // Quadratic curves through segment midpoints, as Excalidraw does, so the outline has no corners.
  const at = (index: number): [number, number] => {
    const point = outline[index % count];
    return [point?.[0] ?? 0, point?.[1] ?? 0];
  };
  const midpoint = (index: number): [number, number] => {
    const [ax, ay] = at(index);
    const [bx, by] = at(index + 1);
    return [(ax + bx) / 2, (ay + by) / 2];
  };

  path.moveTo(...midpoint(0));

  for (let index = 1; index <= count; index += 1) {
    path.quadraticCurveTo(...at(index), ...midpoint(index));
  }

  path.closePath();
  return path;
}

function fillGeometry(
  element: ElementRecord,
): { readonly shape: Shape; readonly path: Path2D } | null {
  const props = propsOf(element);
  const cached = fillCache.get(props);

  if (cached !== undefined) {
    return cached;
  }

  const shape = freedrawFillShape(element);
  let geometry: { readonly shape: Shape; readonly path: Path2D } | null = null;

  if (shape?.kind === 'polyline') {
    const path = new Path2D();
    shape.points.forEach((point, index) =>
      index === 0 ? path.moveTo(point.x, point.y) : path.lineTo(point.x, point.y),
    );
    path.closePath();
    geometry = { shape, path };
  }

  fillCache.set(props, geometry);
  return geometry;
}

/**
 * Draws `core.freedraw` as a pressure-sensitive filled outline in the stroke color, over the
 * background of a closed stroke.
 */
export function drawFreedraw(
  context: CanvasRenderingContext2D,
  element: ElementRecord,
  renderContext: PaintContext,
): void {
  const style = renderContext.style;
  const fill = style.fillStyle === 'none' ? null : fillGeometry(element);

  if (fill !== null) {
    paintShape(context, {
      ...renderContext,
      geometry: fill,
      // Excalidraw's hachure for its freedraw widths, which are half of these.
      style: {
        ...style,
        strokeWidth: 0,
        fillWeight: style.fillWeight > 0 ? style.fillWeight : style.strokeWidth / 4,
        hachureGap: style.hachureGap > 0 ? style.hachureGap : style.strokeWidth * 2,
      },
    });
  }

  if (style.strokeWidth <= 0) {
    return;
  }

  const key = `${element.w},${element.h},${style.strokeWidth}`;
  let entry = strokeCache.get(propsOf(element));

  if (entry?.key !== key) {
    entry = { key, path: freedrawOutline(element, style.strokeWidth) };
    strokeCache.set(propsOf(element), entry);
  }

  context.fillStyle = style.strokeColor;
  context.fill(entry.path, 'nonzero');
}
