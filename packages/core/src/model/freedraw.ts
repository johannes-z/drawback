import {
  array,
  boolean,
  check,
  finite,
  maxLength,
  maxValue,
  minLength,
  minValue,
  number,
  object,
  optional,
  pipe,
} from 'valibot';
import { distanceToOutline } from '../geometry/shapes.js';
import type { Point, Shape } from '../geometry/types.js';
import { defineElement } from './elements.js';
import { mapPointsToBox } from './linear.js';
import { resolveStyle } from './style.js';
import type { ElementRecord } from './types.js';

export const FREEDRAW_TYPE = 'core.freedraw';
export const MAX_FREEDRAW_POINTS = 20_000;

const unit = pipe(number(), finite(), minValue(0), maxValue(1));
const signedUnit = pipe(number(), finite(), minValue(-1), maxValue(1));
const taper = pipe(number(), finite(), minValue(0), maxValue(10_000));

export const freedrawSchema = object({
  points: pipe(
    array(pipe(number(), finite(), minValue(-1e7), maxValue(1e7))),
    minLength(3),
    maxLength(MAX_FREEDRAW_POINTS * 3),
    check((values) => values.length % 3 === 0, 'Freedraw points must be [x, y, pressure] triples.'),
    check(
      (values) => values.every((value, index) => index % 3 !== 2 || (value >= 0 && value <= 1)),
      'Freedraw pressure must be between 0 and 1.',
    ),
  ),
  simulatePressure: optional(boolean(), true),
  options: optional(
    object({
      thinning: optional(signedUnit),
      smoothing: optional(unit),
      streamline: optional(unit),
      taperStart: optional(taper),
      taperEnd: optional(taper),
    }),
  ),
});

export interface FreedrawOptions {
  readonly thinning?: number;
  readonly smoothing?: number;
  readonly streamline?: number;
  readonly taperStart?: number;
  readonly taperEnd?: number;
}

export interface FreedrawProps {
  /** Flat `[x, y, pressure, …]` triples in element-local space. */
  readonly points: readonly number[];
  readonly simulatePressure: boolean;
  readonly options?: FreedrawOptions;
}

export interface FreedrawPoint extends Point {
  readonly pressure: number;
}

/** Pen diameter for a stroke width; the canvas renders strokes at this size. */
export function freedrawSize(strokeWidth: number): number {
  // Excalidraw's 4.25 on its freedraw widths, which are half the preset widths.
  return Math.max(1, strokeWidth * 2.125);
}

function readFlat(element: ElementRecord): readonly number[] {
  const points: unknown =
    element.props !== null && typeof element.props === 'object'
      ? Reflect.get(element.props, 'points')
      : undefined;
  return Array.isArray(points) ? (points as readonly number[]) : [];
}

export function freedrawLocalPoints(element: ElementRecord): FreedrawPoint[] {
  const flat = readFlat(element);
  const triples: Array<readonly [number, number]> = [];
  const pressures: number[] = [];

  for (let index = 0; index + 2 < flat.length; index += 3) {
    triples.push([flat[index] ?? 0, flat[index + 1] ?? 0]);
    pressures.push(flat[index + 2] ?? 0.5);
  }

  return mapPointsToBox(triples, element.w, element.h).map((point, index) => ({
    x: point.x,
    y: point.y,
    pressure: pressures[index] ?? 0.5,
  }));
}

export function freedrawShape(element: ElementRecord): Shape {
  const points = freedrawLocalPoints(element).map(({ x, y }) => ({ x, y }));
  const only = points[0];
  return {
    kind: 'polyline',
    points: points.length === 1 && only !== undefined ? [only, only] : points,
  };
}

export const freedrawElement = defineElement({
  type: FREEDRAW_TYPE,
  version: 1,
  schema: freedrawSchema,
  defaults: () => ({ points: [0, 0, 0.5], simulatePressure: true }),
  geometry: {
    shape: freedrawShape,
    hitTest: (element, local, context) =>
      distanceToOutline(freedrawShape(element), local) <=
      context.tolerance + freedrawSize(resolveStyle(element).strokeWidth) / 2,
    visualPadding: (element) => {
      const width = resolveStyle(element).strokeWidth;
      return Math.max(0, freedrawSize(width) / 2 - width / 2);
    },
    filled: () => false,
  },
  capabilities: () => ({ bindable: false }),
  style: { keys: ['strokeColor', 'strokeWidth', 'roughness', 'seed'] },
});
