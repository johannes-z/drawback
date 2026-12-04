import {
  ARROW_TYPE,
  arrowheadSize,
  isLinearClosed,
  type ElementRecord,
  type PathSegment,
  type Point,
  type Shape,
} from '@drawback/core';
import { paintShape, type PaintContext } from '../style/paint.js';

interface EndTangent {
  readonly tip: Point;
  /** Unit vector pointing out of the line at the tip. */
  readonly direction: Point;
}

function unit(from: Point, to: Point): Point | undefined {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return length < 1e-9 ? undefined : { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}

function polylineEnd(points: readonly Point[], atStart: boolean): EndTangent | undefined {
  const ordered = atStart ? [...points].reverse() : points;
  const tip = ordered.at(-1);

  if (tip === undefined) {
    return undefined;
  }

  for (let index = ordered.length - 2; index >= 0; index -= 1) {
    const previous = ordered[index];
    const direction = previous === undefined ? undefined : unit(previous, tip);

    if (direction !== undefined) {
      return { tip, direction };
    }
  }

  return undefined;
}

function lastDrawnIndex(segments: readonly PathSegment[]): number {
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    if (segments[index]?.kind !== 'close') {
      return index;
    }
  }

  return -1;
}

function segmentStart(segments: readonly PathSegment[], index: number): Point | undefined {
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const segment = segments[cursor];

    if (segment !== undefined && segment.kind !== 'close') {
      return segment.to;
    }
  }

  return undefined;
}

function pathEnd(segments: readonly PathSegment[], atStart: boolean): EndTangent | undefined {
  if (atStart) {
    const move = segments[0];
    const next = segments[1];

    if (move?.kind !== 'move' || next === undefined || next.kind === 'close') {
      return undefined;
    }

    const toward =
      next.kind === 'cubic' ? next.control1 : next.kind === 'quadratic' ? next.control : next.to;
    const direction = unit(toward, move.to) ?? unit(next.to, move.to);
    return direction === undefined ? undefined : { tip: move.to, direction };
  }

  const index = lastDrawnIndex(segments);
  const last = segments[index];
  const from = segmentStart(segments, index);

  if (last === undefined || last.kind === 'close' || last.kind === 'move' || from === undefined) {
    return undefined;
  }

  const control =
    last.kind === 'cubic' ? last.control2 : last.kind === 'quadratic' ? last.control : from;
  const direction = unit(control, last.to) ?? unit(from, last.to);
  return direction === undefined ? undefined : { tip: last.to, direction };
}

/** Tip position and outward tangent at a linear shape's start or end (curve-aware). */
export function endTangent(shape: Shape, atStart: boolean): EndTangent | undefined {
  switch (shape.kind) {
    case 'polyline':
      return polylineEnd(shape.points, atStart);
    case 'path':
      return pathEnd(shape.segments, atStart);
    default:
      return undefined;
  }
}

function moved(point: Point, direction: Point, distance: number): Point {
  return { x: point.x - direction.x * distance, y: point.y - direction.y * distance };
}

const shortenedStrokes = new WeakMap<
  Shape,
  {
    readonly factory: unknown;
    readonly startInset: number;
    readonly endInset: number;
    readonly shape: Shape;
    readonly path: Path2D;
  }
>();

/** Pulls the shape's open ends back along their tangents so strokes stop under filled heads. */
export function shortenShape(
  shape: Shape,
  start: { readonly direction: Point; readonly inset: number } | undefined,
  end: { readonly direction: Point; readonly inset: number } | undefined,
): Shape {
  if (shape.kind === 'polyline') {
    const points = [...shape.points];
    const first = points[0];
    const last = points.at(-1);

    if (start !== undefined && first !== undefined) {
      points[0] = moved(first, start.direction, start.inset);
    }

    if (end !== undefined && last !== undefined) {
      points[points.length - 1] = moved(last, end.direction, end.inset);
    }

    return { ...shape, points };
  }

  if (shape.kind !== 'path') {
    return shape;
  }

  const segments = [...shape.segments];
  const move = segments[0];
  const next = segments[1];

  if (start !== undefined && move?.kind === 'move') {
    segments[0] = { kind: 'move', to: moved(move.to, start.direction, start.inset) };

    if (next?.kind === 'cubic') {
      segments[1] = { ...next, control1: moved(next.control1, start.direction, start.inset) };
    }
  }

  const index = lastDrawnIndex(segments);
  const last = segments[index];

  if (end !== undefined && last !== undefined && last.kind !== 'close') {
    segments[index] =
      last.kind === 'cubic'
        ? {
            ...last,
            control2: moved(last.control2, end.direction, end.inset),
            to: moved(last.to, end.direction, end.inset),
          }
        : { ...last, to: moved(last.to, end.direction, end.inset) };
  }

  return { ...shape, segments };
}

function shapeLength(shape: Shape): number {
  const points =
    shape.kind === 'polyline'
      ? shape.points
      : shape.kind === 'path'
        ? shape.segments.flatMap((segment) => (segment.kind === 'close' ? [] : [segment.to]))
        : [];
  let length = 0;

  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const point = points[index];

    if (previous !== undefined && point !== undefined) {
      length += Math.hypot(point.x - previous.x, point.y - previous.y);
    }
  }

  return length;
}

/** Draws `core.line` / `core.arrow`: styled stroke (fill when closed) and oriented arrowheads. */
export function drawLinear(
  context: CanvasRenderingContext2D,
  element: ElementRecord,
  renderContext: PaintContext & { readonly createPath: (shape: Shape) => Path2D },
): void {
  const { shape } = renderContext.geometry;
  const style = renderContext.style;
  const closed = isLinearClosed(element);
  const heads = closed
    ? []
    : ([
        [true, element.type === ARROW_TYPE ? style.startArrowhead : 'none'],
        [false, style.endArrowhead],
      ] as const);
  const size = Math.min(arrowheadSize(style.strokeWidth), shapeLength(shape) * 0.45);
  const drawn: {
    tangent: EndTangent;
    head: NonNullable<ReturnType<PaintContext['paint']['arrowhead']>>;
  }[] = [];
  const insets: Partial<Record<'start' | 'end', { direction: Point; inset: number }>> = {};

  for (const [atStart, id] of heads) {
    if (id === 'none' || style.strokeWidth <= 0) {
      continue;
    }

    const head = renderContext.paint.arrowhead(id);
    const tangent = endTangent(shape, atStart);

    if (head === undefined) {
      renderContext.paint.missing('arrowhead', id);
      continue;
    }

    if (tangent === undefined) {
      continue;
    }

    drawn.push({ tangent, head });

    if ((head.inset ?? 0) > 0) {
      insets[atStart ? 'start' : 'end'] = {
        direction: tangent.direction,
        inset: (head.inset ?? 0) * size,
      };
    }
  }

  if (insets.start === undefined && insets.end === undefined) {
    paintShape(context, renderContext);
  } else {
    // Geometry shapes are cached per record, so the shortened stroke can be cached per shape.
    const startInset = insets.start?.inset ?? 0;
    const endInset = insets.end?.inset ?? 0;
    let stroke = shortenedStrokes.get(shape);

    if (
      stroke?.startInset !== startInset ||
      stroke.endInset !== endInset ||
      // SVG export swaps in a recording Path2D.
      stroke.factory !== globalThis.Path2D
    ) {
      const strokeShape = shortenShape(shape, insets.start, insets.end);
      stroke = {
        factory: globalThis.Path2D,
        startInset,
        endInset,
        shape: strokeShape,
        path: renderContext.createPath(strokeShape),
      };
      shortenedStrokes.set(shape, stroke);
    }

    paintShape(context, renderContext, stroke.path, stroke.shape);
  }

  for (const { tangent, head } of drawn) {
    context.save();
    head.draw(context, tangent.tip, tangent.direction, size, style);
    context.restore();
  }
}
