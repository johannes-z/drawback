import { pointLineDistance } from './shapes.js';
import type { Point } from './types.js';

/**
 * Ramer–Douglas–Peucker simplification. Keeps the first and last point; every removed point
 * lies within `tolerance` of the simplified polyline. Returns indices of kept points.
 */
export function simplifyIndices(points: readonly Point[], tolerance: number): number[] {
  const count = points.length;

  if (count <= 2) {
    return points.map((_, index) => index);
  }

  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;
  const stack: Array<readonly [number, number]> = [[0, count - 1]];

  while (stack.length > 0) {
    const range = stack.pop();

    if (range === undefined) {
      break;
    }

    const [first, last] = range;
    const start = points[first];
    const end = points[last];

    if (start === undefined || end === undefined) {
      continue;
    }

    let maxDistance = -1;
    let maxIndex = -1;

    for (let index = first + 1; index < last; index += 1) {
      const point = points[index];

      if (point === undefined) {
        continue;
      }

      const d = pointLineDistance(point, start, end);

      if (d > maxDistance) {
        maxDistance = d;
        maxIndex = index;
      }
    }

    if (maxIndex !== -1 && maxDistance > tolerance) {
      keep[maxIndex] = 1;
      stack.push([first, maxIndex], [maxIndex, last]);
    }
  }

  const result: number[] = [];

  for (let index = 0; index < count; index += 1) {
    if (keep[index] === 1) {
      result.push(index);
    }
  }

  return result;
}

export function simplifyPoints(points: readonly Point[], tolerance: number): Point[] {
  return simplifyIndices(points, tolerance).flatMap((index) => {
    const point = points[index];
    return point === undefined ? [] : [point];
  });
}
