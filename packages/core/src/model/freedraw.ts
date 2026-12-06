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
  picklist,
  pipe,
} from 'valibot';
import { containsPoint, distanceToOutline } from '../geometry/shapes.js';
import { simplifyPoints } from '../geometry/simplify.js';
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

const freedrawSchema = object({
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
  variability: optional(picklist(['constant', 'variable'])),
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

/** `constant` strokes keep one width; `variable` ones follow (simulated) pressure. */
export type FreedrawVariability = 'constant' | 'variable';

export interface FreedrawProps {
  /** Flat `[x, y, pressure, …]` triples in element-local space. */
  readonly points: readonly number[];
  readonly simulatePressure: boolean;
  /** Defaults to `variable`, which strokes drawn before constant width existed use. */
  readonly variability?: FreedrawVariability;
  readonly options?: FreedrawOptions;
}

export interface FreedrawPoint extends Point {
  readonly pressure: number;
}

export function freedrawVariability(element: ElementRecord): FreedrawVariability {
  const props = element.props;
  return props !== null &&
    typeof props === 'object' &&
    Reflect.get(props, 'variability') === 'constant'
    ? 'constant'
    : 'variable';
}

/** Pen diameter for a stroke width; the canvas renders strokes at this size. */
export function freedrawSize(
  strokeWidth: number,
  variability: FreedrawVariability = 'variable',
): number {
  // Excalidraw's factors on its freedraw widths, which are half the preset widths: a 4.25 pen
  // for pressure strokes and a 1.4 radius for constant ones.
  return Math.max(1, strokeWidth * (variability === 'constant' ? 1.4 : 2.125));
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

/** Excalidraw's `isPathALoop`: ends this close (in local units) close the stroke. */
const CLOSE_DISTANCE = 8;

/**
 * The area a closed stroke fills with its background, like Excalidraw: the simplified centerline
 * of a stroke whose ends meet; `undefined` for an open stroke.
 */
export function freedrawFillShape(element: ElementRecord): Shape | undefined {
  const points = freedrawLocalPoints(element).map(({ x, y }) => ({ x, y }));
  const first = points[0];
  const last = points.at(-1);

  if (
    points.length < 3 ||
    first === undefined ||
    last === undefined ||
    Math.hypot(last.x - first.x, last.y - first.y) > CLOSE_DISTANCE
  ) {
    return undefined;
  }

  return { kind: 'polyline', points: simplifyPoints(points, 0.75), closed: true };
}

export const freedrawElement = defineElement({
  type: FREEDRAW_TYPE,
  version: 1,
  schema: freedrawSchema,
  defaults: () => ({ points: [0, 0, 0.5], simulatePressure: true }),
  geometry: {
    shape: freedrawShape,
    hitTest: (element, local, context) => {
      const fill = context.filled ? freedrawFillShape(element) : undefined;
      return (
        (fill !== undefined && containsPoint(fill, local)) ||
        distanceToOutline(freedrawShape(element), local) <=
          context.tolerance +
            freedrawSize(resolveStyle(element).strokeWidth, freedrawVariability(element)) / 2
      );
    },
    visualPadding: (element) => {
      const width = resolveStyle(element).strokeWidth;
      return Math.max(0, freedrawSize(width, freedrawVariability(element)) / 2 - width / 2);
    },
  },
  capabilities: () => ({ bindable: false }),
  style: { keys: ['strokeColor', 'strokeWidth', 'fillColor', 'fillStyle', 'seed'] },
});
