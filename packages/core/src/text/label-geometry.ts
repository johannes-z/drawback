import type { Point } from '../geometry/types.js';
import { TEXT_STYLE_KEYS } from '../model/style.js';
import type { ElementRecord, JsonObject } from '../model/types.js';

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function readLabel(element: ElementRecord): JsonObject | undefined {
  const label = element.label;
  return label !== null && typeof label === 'object' && !Array.isArray(label)
    ? (label as JsonObject)
    : undefined;
}

export function textStyleChanged(before: ElementRecord, after: ElementRecord): boolean {
  if (before.style === after.style) {
    return false;
  }

  return TEXT_STYLE_KEYS.some((key) => before.style?.[key] !== after.style?.[key]);
}

/** Point and unit normal at a length fraction of a polyline. */
export function pointAlong(
  points: readonly Point[],
  fraction: number,
): { point: Point; normal: Point } | undefined {
  if (points.length === 0) {
    return undefined;
  }

  const lengths: number[] = [];
  let total = 0;

  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1] as Point;
    const to = points[index] as Point;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    lengths.push(length);
    total += length;
  }

  if (total === 0) {
    return { point: points[0] as Point, normal: { x: 0, y: -1 } };
  }

  let remaining = clamp(fraction, 0, 1) * total;

  for (let index = 0; index < lengths.length; index += 1) {
    const length = lengths[index] ?? 0;

    if (remaining <= length || index === lengths.length - 1) {
      const from = points[index] as Point;
      const to = points[index + 1] as Point;
      const t = length === 0 ? 0 : clamp(remaining / length, 0, 1);
      const dx = (to.x - from.x) / (length || 1);
      const dy = (to.y - from.y) / (length || 1);
      return {
        point: {
          x: from.x + (to.x - from.x) * t,
          y: from.y + (to.y - from.y) * t,
        },
        normal: { x: -dy, y: dx },
      };
    }

    remaining -= length;
  }

  return undefined;
}
