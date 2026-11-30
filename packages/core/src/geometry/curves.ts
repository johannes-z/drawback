import { DEFAULT_CURVE_TOLERANCE, distance, pointLineDistance, shapeSubpaths } from './shapes.js';

import type { PathSegment, Point, Shape } from './types.js';

/**
 * Converts a Catmull-Rom spline through `points` (uniform, tension 0.5) into cubic Bézier
 * segments. The curve passes through every point.
 */
export function catmullRomSegments(points: readonly Point[], closed = false): PathSegment[] {
  const first = points[0];

  if (first === undefined) {
    return [];
  }

  const segments: PathSegment[] = [{ kind: 'move', to: first }];
  const count = points.length;

  if (count < 3) {
    for (const point of points.slice(1)) {
      segments.push({ kind: 'line', to: point });
    }

    if (closed && count > 1) {
      segments.push({ kind: 'close' });
    }

    return segments;
  }

  const at = (index: number): Point => {
    if (closed) {
      return points[((index % count) + count) % count] ?? first;
    }

    return points[Math.max(0, Math.min(count - 1, index))] ?? first;
  };
  const last = closed ? count : count - 1;

  for (let index = 0; index < last; index += 1) {
    const p0 = at(index - 1);
    const p1 = at(index);
    const p2 = at(index + 1);
    const p3 = at(index + 2);
    segments.push({
      kind: 'cubic',
      control1: { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 },
      control2: { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 },
      to: p2,
    });
  }

  if (closed) {
    segments.push({ kind: 'close' });
  }

  return segments;
}

export function polylineSegments(points: readonly Point[], closed = false): PathSegment[] {
  const [first, ...rest] = points;

  if (first === undefined) {
    return [];
  }

  const segments: PathSegment[] = [{ kind: 'move', to: first }];

  for (const point of rest) {
    segments.push({ kind: 'line', to: point });
  }

  if (closed) {
    segments.push({ kind: 'close' });
  }

  return segments;
}

/** Path segments for a polygon with rounded corners (quadratic corners). */
export function roundedPolygonSegments(points: readonly Point[], radius: number): PathSegment[] {
  const count = points.length;

  if (count < 3 || !(radius > 0)) {
    return polylineSegments(points, true);
  }

  const corners = points.map((point, index) => {
    const previous = points[(index - 1 + count) % count] ?? point;
    const next = points[(index + 1) % count] ?? point;
    const inLength = distance(previous, point);
    const outLength = distance(point, next);
    const clamped = Math.min(radius, inLength / 2, outLength / 2);
    return {
      point,
      before:
        inLength === 0
          ? point
          : {
              x: point.x + ((previous.x - point.x) * clamped) / inLength,
              y: point.y + ((previous.y - point.y) * clamped) / inLength,
            },
      after:
        outLength === 0
          ? point
          : {
              x: point.x + ((next.x - point.x) * clamped) / outLength,
              y: point.y + ((next.y - point.y) * clamped) / outLength,
            },
    };
  });
  const [firstCorner] = corners;

  if (firstCorner === undefined) {
    return [];
  }

  const segments: PathSegment[] = [{ kind: 'move', to: firstCorner.after }];

  for (let index = 1; index <= count; index += 1) {
    const corner = corners[index % count] ?? firstCorner;
    segments.push({ kind: 'line', to: corner.before });
    segments.push({ kind: 'quadratic', control: corner.point, to: corner.after });
  }

  segments.push({ kind: 'close' });
  return segments;
}

export interface Projection {
  readonly point: Point;
  /** Index of the segment start in the polyline. */
  readonly index: number;
  /** Parameter along the segment (0–1). */
  readonly t: number;
  readonly distance: number;
}

export function projectOnSegment(
  point: Point,
  start: Point,
  end: Point,
): { readonly point: Point; readonly t: number } {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared),
        );
  return { point: { x: start.x + dx * t, y: start.y + dy * t }, t };
}

/** Closest point on an open or closed polyline. */
export function projectOnPolyline(
  points: readonly Point[],
  point: Point,
  closed = false,
): Projection | undefined {
  let best: Projection | undefined;
  const count = closed ? points.length : points.length - 1;

  if (points.length === 1) {
    const only = points[0];
    return only === undefined
      ? undefined
      : { point: only, index: 0, t: 0, distance: distance(only, point) };
  }

  for (let index = 0; index < count; index += 1) {
    const start = points[index];
    const end = points[(index + 1) % points.length];

    if (start === undefined || end === undefined) {
      continue;
    }

    const projected = projectOnSegment(point, start, end);
    const d = distance(projected.point, point);

    if (best === undefined || d < best.distance) {
      best = { point: projected.point, index, t: projected.t, distance: d };
    }
  }

  return best;
}

export function distanceToPolyline(points: readonly Point[], point: Point, closed = false): number {
  return projectOnPolyline(points, point, closed)?.distance ?? Number.POSITIVE_INFINITY;
}

/** Closest point on a shape outline with an outward-ish unit normal. */
export function closestPointOnOutline(
  shape: Shape,
  point: Point,
  tolerance = DEFAULT_CURVE_TOLERANCE,
): { readonly point: Point; readonly normal: Point; readonly distance: number } | undefined {
  let best:
    { readonly point: Point; readonly normal: Point; readonly distance: number } | undefined;

  for (const subpath of shapeSubpaths(shape, tolerance)) {
    const projection = projectOnPolyline(subpath.points, point, subpath.closed);

    if (projection === undefined || (best !== undefined && projection.distance >= best.distance)) {
      continue;
    }

    const start = subpath.points[projection.index] ?? projection.point;
    const end = subpath.points[(projection.index + 1) % subpath.points.length] ?? start;
    const length = distance(start, end);
    const normal =
      length === 0
        ? { x: 0, y: 0 }
        : { x: (end.y - start.y) / length, y: -(end.x - start.x) / length };
    best = { point: projection.point, normal, distance: projection.distance };
  }

  return best;
}

function raySegment(origin: Point, direction: Point, start: Point, end: Point): number | undefined {
  const sx = end.x - start.x;
  const sy = end.y - start.y;
  const denominator = direction.x * sy - direction.y * sx;

  if (Math.abs(denominator) < 1e-12) {
    return undefined;
  }

  const ox = start.x - origin.x;
  const oy = start.y - origin.y;
  const t = (ox * sy - oy * sx) / denominator;
  const u = (ox * direction.y - oy * direction.x) / denominator;
  return t >= 0 && u >= -1e-9 && u <= 1 + 1e-9 ? t : undefined;
}

/** Ray parameters (t ≥ 0, in units of `direction`) where a ray crosses a shape outline. */
export function rayOutlineIntersections(
  shape: Shape,
  origin: Point,
  direction: Point,
  tolerance = DEFAULT_CURVE_TOLERANCE,
): number[] {
  const hits: number[] = [];

  for (const subpath of shapeSubpaths(shape, tolerance)) {
    const points = subpath.points;
    const count = subpath.closed ? points.length : points.length - 1;

    for (let index = 0; index < count; index += 1) {
      const start = points[index];
      const end = points[(index + 1) % points.length];

      if (start === undefined || end === undefined) {
        continue;
      }

      const t = raySegment(origin, direction, start, end);

      if (t !== undefined) {
        hits.push(t);
      }
    }
  }

  return hits.sort((left, right) => left - right);
}

function segmentSegmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  const denominator = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);

  if (denominator !== 0) {
    const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / denominator;
    const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / denominator;

    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
      return 0;
    }
  }

  return Math.min(
    pointLineDistance(a, c, d),
    pointLineDistance(b, c, d),
    pointLineDistance(c, a, b),
    pointLineDistance(d, a, b),
  );
}

/** Minimum distance between a segment and a shape outline (0 when they cross). */
export function segmentDistanceToOutline(
  shape: Shape,
  start: Point,
  end: Point,
  tolerance = DEFAULT_CURVE_TOLERANCE,
): number {
  let minimum = Number.POSITIVE_INFINITY;

  for (const subpath of shapeSubpaths(shape, tolerance)) {
    const points = subpath.points;

    if (points.length === 1) {
      const only = points[0];

      if (only !== undefined) {
        minimum = Math.min(minimum, pointLineDistance(only, start, end));
      }
    }

    const count = subpath.closed ? points.length : points.length - 1;

    for (let index = 0; index < count; index += 1) {
      const a = points[index];
      const b = points[(index + 1) % points.length];

      if (a === undefined || b === undefined) {
        continue;
      }

      minimum = Math.min(minimum, segmentSegmentDistance(start, end, a, b));

      if (minimum === 0) {
        return 0;
      }
    }
  }

  return minimum;
}
