import { boxContains, boxContainsPoint, boxIntersects, boxUnion } from './boxes.js';
import { applyMatrix, invertMatrix } from './matrix.js';
import type { Box, Matrix2D, PathSegment, PathSubpath, Point, Shape } from './types.js';

export const DEFAULT_CURVE_TOLERANCE = 0.25;
const MAX_CURVE_DEPTH = 12;

export function distance(left: Point, right: Point): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function pointLineDistance(point: Point, start: Point, end: Point): number {
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  const lengthSquared = deltaX * deltaX + deltaY * deltaY;

  if (lengthSquared === 0) {
    return distance(point, start);
  }

  const projection = clamp(
    ((point.x - start.x) * deltaX + (point.y - start.y) * deltaY) / lengthSquared,
    0,
    1,
  );
  return Math.hypot(
    point.x - (start.x + projection * deltaX),
    point.y - (start.y + projection * deltaY),
  );
}

function midpoint(left: Point, right: Point): Point {
  return { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
}

function appendQuadratic(
  output: Point[],
  start: Point,
  control: Point,
  end: Point,
  tolerance: number,
  depth: number,
): void {
  if (depth >= MAX_CURVE_DEPTH || pointLineDistance(control, start, end) <= tolerance) {
    output.push(end);
    return;
  }

  const startControl = midpoint(start, control);
  const controlEnd = midpoint(control, end);
  const center = midpoint(startControl, controlEnd);
  appendQuadratic(output, start, startControl, center, tolerance, depth + 1);
  appendQuadratic(output, center, controlEnd, end, tolerance, depth + 1);
}

function appendCubic(
  output: Point[],
  start: Point,
  control1: Point,
  control2: Point,
  end: Point,
  tolerance: number,
  depth: number,
): void {
  const flatness = Math.max(
    pointLineDistance(control1, start, end),
    pointLineDistance(control2, start, end),
  );

  if (depth >= MAX_CURVE_DEPTH || flatness <= tolerance) {
    output.push(end);
    return;
  }

  const startControl1 = midpoint(start, control1);
  const control1Control2 = midpoint(control1, control2);
  const control2End = midpoint(control2, end);
  const leftControl2 = midpoint(startControl1, control1Control2);
  const rightControl1 = midpoint(control1Control2, control2End);
  const center = midpoint(leftControl2, rightControl1);
  appendCubic(output, start, startControl1, leftControl2, center, tolerance, depth + 1);
  appendCubic(output, center, rightControl1, control2End, end, tolerance, depth + 1);
}

function samePoint(left: Point, right: Point): boolean {
  return left.x === right.x && left.y === right.y;
}

export function flattenPath(
  segments: readonly PathSegment[],
  tolerance = DEFAULT_CURVE_TOLERANCE,
): readonly PathSubpath[] {
  const safeTolerance = Math.max(Number.EPSILON, tolerance);
  const result: PathSubpath[] = [];
  let points: Point[] | undefined;
  let current: Point | undefined;
  let start: Point | undefined;
  let closed = false;

  const finish = (): void => {
    if (points !== undefined && points.length > 0) {
      result.push({ points, closed });
    }

    points = undefined;
    current = undefined;
    start = undefined;
    closed = false;
  };

  for (const segment of segments) {
    if (segment.kind === 'move') {
      finish();
      points = [segment.to];
      current = segment.to;
      start = segment.to;
      continue;
    }

    if (segment.kind === 'close') {
      if (points !== undefined && start !== undefined) {
        if (!samePoint(points[points.length - 1] ?? start, start)) {
          points.push(start);
        }

        closed = true;
        finish();
      }

      continue;
    }

    if (points === undefined || current === undefined) {
      points = [segment.to];
      current = segment.to;
      start = segment.to;
      continue;
    }

    if (segment.kind === 'line') {
      points.push(segment.to);
    } else if (segment.kind === 'quadratic') {
      appendQuadratic(points, current, segment.control, segment.to, safeTolerance, 0);
    } else {
      appendCubic(
        points,
        current,
        segment.control1,
        segment.control2,
        segment.to,
        safeTolerance,
        0,
      );
    }

    current = segment.to;
  }

  finish();
  return result;
}

function roundedRectPoints(
  shape: Extract<Shape, { readonly kind: 'rect' }>,
  tolerance: number,
): readonly Point[] {
  const left = Math.min(shape.x, shape.x + shape.width);
  const right = Math.max(shape.x, shape.x + shape.width);
  const top = Math.min(shape.y, shape.y + shape.height);
  const bottom = Math.max(shape.y, shape.y + shape.height);
  const radius = clamp(
    shape.cornerRadius ?? 0,
    0,
    Math.min((right - left) / 2, (bottom - top) / 2),
  );

  if (radius === 0) {
    return [
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
      { x: left, y: top },
    ];
  }

  const steps = clamp(2, 32, Math.ceil(radius / Math.max(tolerance, 0.1)));
  const corners = [
    { x: right - radius, y: top + radius, start: -Math.PI / 2 },
    { x: right - radius, y: bottom - radius, start: 0 },
    { x: left + radius, y: bottom - radius, start: Math.PI / 2 },
    { x: left + radius, y: top + radius, start: Math.PI },
  ];
  const points: Point[] = [];

  for (const corner of corners) {
    for (let step = 0; step <= steps; step += 1) {
      const angle = corner.start + (Math.PI / 2) * (step / steps);
      points.push({
        x: corner.x + Math.cos(angle) * radius,
        y: corner.y + Math.sin(angle) * radius,
      });
    }
  }

  points.push(points[0] ?? { x: left, y: top });
  return points;
}

function ellipsePoints(
  shape: Extract<Shape, { readonly kind: 'ellipse' }>,
  tolerance: number,
): Point[] {
  const radius = Math.max(Math.abs(shape.rx), Math.abs(shape.ry));
  const steps = clamp(
    16,
    512,
    Math.ceil(Math.PI * 2 * Math.sqrt(radius / Math.max(tolerance, 0.25))),
  );
  const points: Point[] = [];

  for (let step = 0; step < steps; step += 1) {
    const angle = (step / steps) * Math.PI * 2;
    points.push({
      x: shape.cx + Math.cos(angle) * shape.rx,
      y: shape.cy + Math.sin(angle) * shape.ry,
    });
  }

  points.push(points[0] ?? { x: shape.cx, y: shape.cy });
  return points;
}

export function shapeSubpaths(
  shape: Shape,
  tolerance = DEFAULT_CURVE_TOLERANCE,
): readonly PathSubpath[] {
  switch (shape.kind) {
    case 'rect':
      return [{ points: roundedRectPoints(shape, tolerance), closed: true }];
    case 'ellipse':
      return [{ points: ellipsePoints(shape, tolerance), closed: true }];
    case 'polygon':
      if (shape.points.length === 0) {
        return [];
      }

      {
        const first = shape.points[0];
        const last = shape.points.at(-1);

        if (first === undefined || last === undefined) {
          return [];
        }

        return [
          {
            points: samePoint(first, last) ? shape.points : [...shape.points, first],
            closed: true,
          },
        ];
      }
    case 'polyline':
      if (shape.points.length === 0) {
        return [];
      }

      {
        const first = shape.points[0];
        const last = shape.points.at(-1);

        if (first === undefined || last === undefined) {
          return [];
        }

        return [
          {
            points:
              shape.closed && !samePoint(first, last) ? [...shape.points, first] : shape.points,
            closed: shape.closed ?? false,
          },
        ];
      }
    case 'path':
      return flattenPath(shape.segments, tolerance);
    case 'compound':
      return shape.shapes.flatMap((child) => shapeSubpaths(child, tolerance));
  }
}

function transformedPoints(
  subpaths: readonly PathSubpath[],
  matrix: Matrix2D,
): readonly PathSubpath[] {
  return subpaths.map((subpath) => ({
    points: subpath.points.map((point) => applyMatrix(matrix, point)),
    closed: subpath.closed,
  }));
}

function pointsBounds(subpaths: readonly PathSubpath[]): Box {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let count = 0;

  for (const subpath of subpaths) {
    for (const point of subpath.points) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
      count += 1;
    }
  }

  return count === 0 ? { minX: 0, minY: 0, maxX: 0, maxY: 0 } : { minX, minY, maxX, maxY };
}

export function shapeBounds(
  shape: Shape,
  matrix?: Matrix2D,
  tolerance = DEFAULT_CURVE_TOLERANCE,
): Box {
  const transform = matrix;

  if (shape.kind === 'ellipse' && transform !== undefined) {
    const center = applyMatrix(transform, { x: shape.cx, y: shape.cy });
    const radiusX = Math.hypot(transform.a * shape.rx, transform.c * shape.ry);
    const radiusY = Math.hypot(transform.b * shape.rx, transform.d * shape.ry);
    return {
      minX: center.x - radiusX,
      minY: center.y - radiusY,
      maxX: center.x + radiusX,
      maxY: center.y + radiusY,
    };
  }

  if (transform === undefined) {
    if (shape.kind === 'ellipse') {
      const radiusX = Math.abs(shape.rx);
      const radiusY = Math.abs(shape.ry);
      return {
        minX: shape.cx - radiusX,
        minY: shape.cy - radiusY,
        maxX: shape.cx + radiusX,
        maxY: shape.cy + radiusY,
      };
    }

    if (shape.kind === 'rect') {
      return {
        minX: Math.min(shape.x, shape.x + shape.width),
        minY: Math.min(shape.y, shape.y + shape.height),
        maxX: Math.max(shape.x, shape.x + shape.width),
        maxY: Math.max(shape.y, shape.y + shape.height),
      };
    }
  }

  if (shape.kind === 'compound') {
    let bounds: Box | undefined;

    for (const child of shape.shapes) {
      bounds = boxUnion(bounds, shapeBounds(child, matrix, tolerance));
    }

    return bounds ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }

  const subpaths = shapeSubpaths(shape, tolerance);
  return pointsBounds(transform === undefined ? subpaths : transformedPoints(subpaths, transform));
}

function pointInPolygon(point: Point, points: readonly Point[]): boolean {
  let inside = false;

  for (
    let currentIndex = 0, previousIndex = points.length - 1;
    currentIndex < points.length;
    previousIndex = currentIndex++
  ) {
    const current = points[currentIndex];
    const previous = points[previousIndex];

    if (current === undefined || previous === undefined) {
      continue;
    }

    if (pointLineDistance(point, previous, current) <= 1e-10) {
      return true;
    }

    const crosses = current.y > point.y !== previous.y > point.y;

    if (
      crosses &&
      point.x <
        ((previous.x - current.x) * (point.y - current.y)) / (previous.y - current.y) + current.x
    ) {
      inside = !inside;
    }
  }

  return inside;
}

function windingNumber(point: Point, points: readonly Point[]): number {
  let winding = 0;

  for (let index = 0; index + 1 < points.length; index += 1) {
    const start = points[index];
    const end = points[index + 1];

    if (start === undefined || end === undefined) {
      continue;
    }

    if (start.y <= point.y) {
      if (
        end.y > point.y &&
        (end.x - start.x) * (point.y - start.y) - (point.x - start.x) * (end.y - start.y) > 0
      ) {
        winding += 1;
      }
    } else if (
      end.y <= point.y &&
      (end.x - start.x) * (point.y - start.y) - (point.x - start.x) * (end.y - start.y) < 0
    ) {
      winding -= 1;
    }
  }

  return winding;
}

function ellipseContains(
  point: Point,
  shape: Extract<Shape, { readonly kind: 'ellipse' }>,
): boolean {
  const rx = Math.abs(shape.rx);
  const ry = Math.abs(shape.ry);

  if (rx === 0 || ry === 0) {
    return distanceToOutline(shape, point) <= 1e-10;
  }

  const deltaX = (point.x - shape.cx) / rx;
  const deltaY = (point.y - shape.cy) / ry;
  return deltaX * deltaX + deltaY * deltaY <= 1;
}

export function containsPoint(shape: Shape, point: Point): boolean {
  switch (shape.kind) {
    case 'rect': {
      const left = Math.min(shape.x, shape.x + shape.width);
      const right = Math.max(shape.x, shape.x + shape.width);
      const top = Math.min(shape.y, shape.y + shape.height);
      const bottom = Math.max(shape.y, shape.y + shape.height);

      if (point.x < left || point.x > right || point.y < top || point.y > bottom) {
        return false;
      }

      const radius = clamp(
        shape.cornerRadius ?? 0,
        0,
        Math.min((right - left) / 2, (bottom - top) / 2),
      );

      if (radius === 0) {
        return true;
      }

      const centerX = clamp(point.x, left + radius, right - radius);
      const centerY = clamp(point.y, top + radius, bottom - radius);
      return (point.x - centerX) ** 2 + (point.y - centerY) ** 2 <= radius ** 2;
    }
    case 'ellipse':
      return ellipseContains(point, shape);
    case 'polygon':
      return pointInPolygon(point, shape.points);
    case 'polyline':
      return shape.closed === true && pointInPolygon(point, shape.points);
    case 'path': {
      const closed = flattenPath(shape.segments).filter((subpath) => subpath.closed);

      if (shape.fillRule === 'evenodd') {
        return closed.reduce(
          (inside, subpath) => pointInPolygon(point, subpath.points) !== inside,
          false,
        );
      }

      return (
        closed.reduce((winding, subpath) => winding + windingNumber(point, subpath.points), 0) !== 0
      );
    }
    case 'compound':
      return shape.shapes.some((child) => containsPoint(child, point));
  }
}

function pointSegmentDistance(point: Point, start: Point, end: Point): number {
  return pointLineDistance(point, start, end);
}

function distanceToEllipse(
  point: Point,
  shape: Extract<Shape, { readonly kind: 'ellipse' }>,
): number {
  const rx = Math.abs(shape.rx);
  const ry = Math.abs(shape.ry);

  if (rx === 0 || ry === 0) {
    const start = rx === 0 ? { x: shape.cx, y: shape.cy - ry } : { x: shape.cx - rx, y: shape.cy };
    const end = rx === 0 ? { x: shape.cx, y: shape.cy + ry } : { x: shape.cx + rx, y: shape.cy };
    return pointSegmentDistance(point, start, end);
  }

  let minimum = Number.POSITIVE_INFINITY;
  const seedCount = 24;

  for (let seed = 0; seed < seedCount; seed += 1) {
    let angle = (seed / seedCount) * Math.PI * 2;

    for (let iteration = 0; iteration < 10; iteration += 1) {
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);
      const x = shape.cx + rx * cosine - point.x;
      const y = shape.cy + ry * sine - point.y;
      const firstX = -rx * sine;
      const firstY = ry * cosine;
      const secondX = -rx * cosine;
      const secondY = -ry * sine;
      const value = x * firstX + y * firstY;
      const derivative = firstX * firstX + firstY * firstY + x * secondX + y * secondY;

      if (Math.abs(derivative) < 1e-14) {
        break;
      }

      angle -= clamp(value / derivative, -0.5, 0.5);
    }

    const nearest = {
      x: shape.cx + rx * Math.cos(angle),
      y: shape.cy + ry * Math.sin(angle),
    };
    minimum = Math.min(minimum, distance(point, nearest));
  }

  return minimum;
}

export function distanceToOutline(
  shape: Shape,
  point: Point,
  tolerance = DEFAULT_CURVE_TOLERANCE,
): number {
  if (shape.kind === 'ellipse') {
    return distanceToEllipse(point, shape);
  }

  if (shape.kind === 'compound') {
    return shape.shapes.reduce(
      (minimum, child) => Math.min(minimum, distanceToOutline(child, point, tolerance)),
      Number.POSITIVE_INFINITY,
    );
  }

  let minimum = Number.POSITIVE_INFINITY;

  for (const subpath of shapeSubpaths(shape, tolerance)) {
    for (let index = 0; index + 1 < subpath.points.length; index += 1) {
      const start = subpath.points[index];
      const end = subpath.points[index + 1];

      if (start !== undefined && end !== undefined) {
        minimum = Math.min(minimum, pointSegmentDistance(point, start, end));
      }
    }

    if (subpath.closed && subpath.points.length > 2) {
      const start = subpath.points[0];
      const end = subpath.points.at(-1);

      if (start !== undefined && end !== undefined && !samePoint(start, end)) {
        minimum = Math.min(minimum, pointSegmentDistance(point, end, start));
      }
    }
  }

  return minimum;
}

function orientation(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const first = orientation(a, b, c);
  const second = orientation(a, b, d);
  const third = orientation(c, d, a);
  const fourth = orientation(c, d, b);
  const epsilon = 1e-10;

  if (Math.abs(first) <= epsilon && pointSegmentDistance(c, a, b) <= epsilon) {
    return true;
  }

  if (Math.abs(second) <= epsilon && pointSegmentDistance(d, a, b) <= epsilon) {
    return true;
  }

  if (Math.abs(third) <= epsilon && pointSegmentDistance(a, c, d) <= epsilon) {
    return true;
  }

  if (Math.abs(fourth) <= epsilon && pointSegmentDistance(b, c, d) <= epsilon) {
    return true;
  }

  return first > 0 !== second > 0 && third > 0 !== fourth > 0;
}

export function intersectsBox(
  shape: Shape,
  matrix: Matrix2D,
  worldBox: Box,
  tolerance = DEFAULT_CURVE_TOLERANCE,
): boolean {
  if (!boxIntersects(shapeBounds(shape, matrix, tolerance), worldBox)) {
    return false;
  }

  const inverse = invertMatrix(matrix);
  const corners = [
    { x: worldBox.minX, y: worldBox.minY },
    { x: worldBox.maxX, y: worldBox.minY },
    { x: worldBox.maxX, y: worldBox.maxY },
    { x: worldBox.minX, y: worldBox.maxY },
  ];

  if (corners.some((corner) => containsPoint(shape, applyMatrix(inverse, corner)))) {
    return true;
  }

  const rectangleEdges = corners.map(
    (corner, index) => [corner, corners[(index + 1) % corners.length] ?? corner] as const,
  );

  for (const subpath of transformedPoints(shapeSubpaths(shape, tolerance), matrix)) {
    for (const point of subpath.points) {
      if (boxContainsPoint(worldBox, point)) {
        return true;
      }
    }

    for (let index = 0; index + 1 < subpath.points.length; index += 1) {
      const start = subpath.points[index];
      const end = subpath.points[index + 1];

      if (start === undefined || end === undefined) {
        continue;
      }

      if (
        rectangleEdges.some(([edgeStart, edgeEnd]) =>
          segmentsIntersect(start, end, edgeStart, edgeEnd),
        )
      ) {
        return true;
      }
    }
  }

  return false;
}

export function containedInBox(
  shape: Shape,
  matrix: Matrix2D,
  worldBox: Box,
  tolerance = DEFAULT_CURVE_TOLERANCE,
): boolean {
  return boxContains(worldBox, shapeBounds(shape, matrix, tolerance));
}
