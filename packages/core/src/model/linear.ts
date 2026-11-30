import {
  array,
  boolean,
  finite,
  maxLength,
  maxValue,
  minLength,
  minValue,
  number,
  object,
  optional,
  pipe,
  tuple,
} from 'valibot';
import { catmullRomSegments } from '../geometry/curves.js';
import { applyMatrix, elementMatrix, invertMatrix, rotationMatrix } from '../geometry/matrix.js';
import { containsPoint, distanceToOutline } from '../geometry/shapes.js';
import type { Box, Point, Shape } from '../geometry/types.js';
import {
  headingFromBox,
  headingToward,
  routeElbow,
  type ElbowEnd,
  type ElbowSegment,
} from '../linear/elbow.js';
import { connectorEndSchema, type Binding, type ConnectorBindings } from '../bindings/types.js';
import type { ElementUpdate } from '../editor.js';
import { defineElement, LABEL_STYLE_DEFAULTS, type ElementInteractions } from './elements.js';
import { labelText } from './label.js';
import { resolveStyle, TEXT_STYLE_KEYS, type StyleKey } from './style.js';
import type { ElementRecord, JsonObject } from './types.js';

export type LocalPoint = readonly [x: number, y: number];

export const MAX_LINEAR_POINTS = 4096;
export const LINE_TYPE = 'core.line';
export const ARROW_TYPE = 'core.arrow';

const coordinate = pipe(number(), finite(), minValue(-1e7), maxValue(1e7));
const pointsSchema = pipe(
  array(tuple([coordinate, coordinate])),
  minLength(2),
  maxLength(MAX_LINEAR_POINTS),
);

export const lineSchema = object({
  points: pointsSchema,
  curved: optional(boolean(), false),
  closed: optional(boolean(), false),
});

const fixedSegmentSchema = object({
  start: tuple([coordinate, coordinate]),
  end: tuple([coordinate, coordinate]),
});

export const arrowSchema = object({
  points: pointsSchema,
  curved: optional(boolean(), false),
  elbowed: optional(boolean(), false),
  fixedSegments: optional(pipe(array(fixedSegmentSchema), maxLength(MAX_LINEAR_POINTS)), []),
  start: optional(connectorEndSchema, { binding: null }),
  end: optional(connectorEndSchema, { binding: null }),
});

export interface LineProps {
  readonly points: readonly LocalPoint[];
  readonly curved: boolean;
  readonly closed: boolean;
}

/** A segment of an elbow arrow the user pinned, in the same space as `points`. */
export interface ElbowFixedSegment {
  readonly start: LocalPoint;
  readonly end: LocalPoint;
}

export interface ArrowProps {
  readonly points: readonly LocalPoint[];
  readonly curved: boolean;
  /** Routed with right angles around its bound targets; `curved` is ignored. */
  readonly elbowed: boolean;
  readonly fixedSegments: readonly ElbowFixedSegment[];
  readonly start: { readonly binding: Binding | null };
  readonly end: { readonly binding: Binding | null };
}

const STROKE_KEYS: readonly StyleKey[] = [
  'strokeColor',
  'strokeWidth',
  'strokeStyle',
  'lineCap',
  'lineJoin',
  'roughness',
  'seed',
];
const FILL_KEYS: readonly StyleKey[] = [
  'fillColor',
  'fillStyle',
  'fillWeight',
  'hachureGap',
  'hachureAngle',
];
const HEAD_KEYS: readonly StyleKey[] = ['startArrowhead', 'endArrowhead'];

/** Arrowhead length for a stroke width; bounded so core can compute visual bounds. */
export function arrowheadSize(strokeWidth: number): number {
  return Math.min(48, Math.max(8, 8 + strokeWidth * 4));
}

function readPoints(props: unknown): readonly LocalPoint[] {
  const points: unknown =
    props !== null && typeof props === 'object' ? Reflect.get(props, 'points') : undefined;
  return Array.isArray(points) ? (points as readonly LocalPoint[]) : [];
}

function readFlag(props: unknown, key: string): boolean {
  return props !== null && typeof props === 'object' && Reflect.get(props, key) === true;
}

/** Maps stored points onto the element box: resize changes `w`/`h`, never the stored points. */
export function mapPointsToBox(
  points: readonly (readonly [number, number, ...number[]])[],
  width: number,
  height: number,
): Point[] {
  const map = pointsToBoxMapping(points, width, height);
  return points.map(([x, y]) => map(x, y));
}

function pointsToBoxMapping(
  points: readonly (readonly [number, number, ...number[]])[],
  width: number,
  height: number,
): (x: number, y: number) => Point {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }

  const extentX = maxX - minX;
  const extentY = maxY - minY;
  const scaleX = extentX === 0 ? 0 : width / extentX;
  const scaleY = extentY === 0 ? 0 : height / extentY;

  return (x, y) => ({
    x: extentX === 0 ? width / 2 : (x - minX) * scaleX,
    y: extentY === 0 ? height / 2 : (y - minY) * scaleY,
  });
}

/** Element-local points of a line or arrow, mapped onto its current box. */
export function linearLocalPoints(element: ElementRecord): Point[] {
  return mapPointsToBox(readPoints(element.props), element.w, element.h);
}

export function linearWorldPoints(element: ElementRecord): Point[] {
  const matrix = elementMatrix(element);
  return linearLocalPoints(element).map((point) => applyMatrix(matrix, point));
}

export function isLinearClosed(element: ElementRecord): boolean {
  return element.type === LINE_TYPE && readFlag(element.props, 'closed');
}

export function isLinearCurved(element: ElementRecord): boolean {
  return readFlag(element.props, 'curved') && !isArrowElbowed(element);
}

export function isArrowElbowed(element: ElementRecord): boolean {
  return element.type === ARROW_TYPE && readFlag(element.props, 'elbowed');
}

function readFixedSegments(props: unknown): readonly ElbowFixedSegment[] {
  const value: unknown =
    props !== null && typeof props === 'object' ? Reflect.get(props, 'fixedSegments') : undefined;
  return Array.isArray(value) ? (value as readonly ElbowFixedSegment[]) : [];
}

/** Pinned segments of an elbow arrow in world space. */
export function elbowFixedSegmentsWorld(element: ElementRecord): ElbowSegment[] {
  const segments = readFixedSegments(element.props);

  if (segments.length === 0) {
    return [];
  }

  const map = pointsToBoxMapping(readPoints(element.props), element.w, element.h);
  const matrix = elementMatrix(element);
  return segments.map((segment) => ({
    start: applyMatrix(matrix, map(segment.start[0], segment.start[1])),
    end: applyMatrix(matrix, map(segment.end[0], segment.end[1])),
  }));
}

function elbowEnd(point: Point, box: Box | undefined, other: Point): ElbowEnd {
  return box === undefined
    ? { point, heading: headingToward(point, other) }
    : { point, heading: headingFromBox(point, box), box };
}

/**
 * Re-routes an elbow arrow between world end points, keeping its pinned segments. `targets` are
 * the world bounds of bound targets.
 */
export function elbowArrowUpdate(
  element: ElementRecord,
  ends: { readonly start: Point; readonly end: Point },
  targets: { readonly start?: Box | undefined; readonly end?: Box | undefined } = {},
  fixed: readonly ElbowSegment[] = elbowFixedSegmentsWorld(element),
): ElementUpdate {
  const route = routeElbow(
    elbowEnd(ends.start, targets.start, ends.end),
    elbowEnd(ends.end, targets.end, ends.start),
    { fixed },
  );
  const placement = linearFromWorldPoints(
    element,
    route.length >= 2 ? route : [ends.start, ends.end],
    0.01,
  );
  const inverse = invertMatrix(
    elementMatrix({ ...element, x: placement.x, y: placement.y, w: placement.w, h: placement.h }),
  );
  const local = (point: Point): LocalPoint => {
    const mapped = applyMatrix(inverse, point);
    return [Math.round(mapped.x * 100) / 100, Math.round(mapped.y * 100) / 100];
  };
  const props = (element.props ?? {}) as JsonObject;
  return {
    x: placement.x,
    y: placement.y,
    w: placement.w,
    h: placement.h,
    props: {
      ...props,
      points: placement.points.map(([x, y]) => [x, y]),
      fixedSegments: fixed.map((segment) => ({
        start: local(segment.start),
        end: local(segment.end),
      })) as unknown as JsonObject[],
    },
  };
}

export function linearShapeFromPoints(points: readonly Point[], curved: boolean, closed: boolean) {
  return curved && points.length > 2
    ? ({ kind: 'path', segments: catmullRomSegments(points, closed) } satisfies Shape)
    : ({ kind: 'polyline', points, closed } satisfies Shape);
}

export function linearShape(element: ElementRecord): Shape {
  return linearShapeFromPoints(
    linearLocalPoints(element),
    isLinearCurved(element),
    isLinearClosed(element),
  );
}

function round(value: number, quantum: number | undefined): number {
  return quantum === undefined ? value : Math.round(value / quantum) * quantum;
}

export interface LinearPlacement {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly points: readonly LocalPoint[];
}

/**
 * Computes box and normalized local points for world-space points, keeping the element's
 * rotation and flips. `quantum` rounds local points (e.g. `0.01`).
 */
export function linearFromWorldPoints(
  element: Pick<ElementRecord, 'rotation' | 'flipX' | 'flipY'>,
  world: readonly Point[],
  quantum?: number,
): LinearPlacement {
  const unrotate = rotationMatrix(-element.rotation);
  const rotate = rotationMatrix(element.rotation);
  const unrotated = world.map((point) => applyMatrix(unrotate, point));
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const point of unrotated) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }

  const w = maxX - minX;
  const h = maxY - minY;
  const center = applyMatrix(rotate, { x: (minX + maxX) / 2, y: (minY + maxY) / 2 });
  const points = unrotated.map((point): LocalPoint => {
    const localX = point.x - minX;
    const localY = point.y - minY;
    return [
      round(element.flipX ? w - localX : localX, quantum),
      round(element.flipY ? h - localY : localY, quantum),
    ];
  });

  return { x: center.x - w / 2, y: center.y - h / 2, w, h, points };
}

/** Builds an update that moves a linear element's points to the given world positions. */
export function linearUpdateFromWorld(
  element: ElementRecord,
  world: readonly Point[],
  quantum?: number,
): ElementUpdate {
  const placement = linearFromWorldPoints(element, world, quantum);
  const props = (element.props ?? {}) as JsonObject;
  return {
    x: placement.x,
    y: placement.y,
    w: placement.w,
    h: placement.h,
    props: { ...props, points: placement.points.map(([x, y]) => [x, y]) },
  };
}

function linearHitTest(
  element: ElementRecord,
  local: Point,
  context: { readonly tolerance: number; readonly filled: boolean },
): boolean {
  const shape = linearShape(element);
  const strokeWidth = resolveStyle(element).strokeWidth;

  if (context.filled && isLinearClosed(element) && containsPoint(shape, local)) {
    return true;
  }

  return distanceToOutline(shape, local) <= context.tolerance + strokeWidth / 2;
}

function linearPadding(element: ElementRecord): number {
  const style = resolveStyle(element);
  const hasHead =
    (element.type === ARROW_TYPE || element.type === LINE_TYPE) &&
    (style.startArrowhead !== 'none' || style.endArrowhead !== 'none');
  return (hasHead ? arrowheadSize(style.strokeWidth) : 0) + style.strokeWidth / 2;
}

const LINEAR_CAPABILITIES = { bindable: false } as const;

const LINEAR_INTERACTIONS: ElementInteractions = {
  onDoubleClick: (element, event, { editor }) => {
    const onLabel =
      labelText(element.label) !== undefined && editor.text.labelHit(element.id, event.world);
    const wantsLabel = onLabel || (element.type === ARROW_TYPE && !event.modifiers.mod);

    if (wantsLabel && editor.text.canEdit(element.id)) {
      editor.text.startEditing(element.id, { target: 'label', selection: 'all' });
      return 'consume';
    }

    if (
      editor.elements.isLocked(element.id) ||
      !editor.permissions.can('core.resize', element.id)
    ) {
      return 'pass';
    }

    editor.linear.edit(element.id);
    return 'consume';
  },
};

export const lineElement = defineElement({
  type: LINE_TYPE,
  version: 1,
  schema: lineSchema,
  defaults: () => ({
    points: [
      [0, 0],
      [1, 0],
    ] as Array<[number, number]>,
    curved: false,
    closed: false,
  }),
  geometry: {
    shape: linearShape,
    hitTest: linearHitTest,
    visualPadding: linearPadding,
    filled: (element) => isLinearClosed(element) && resolveStyle(element).fillStyle !== 'none',
  },
  capabilities: () => LINEAR_CAPABILITIES,
  interactions: LINEAR_INTERACTIONS,
  style: {
    keys: [...STROKE_KEYS, ...FILL_KEYS, ...HEAD_KEYS, ...TEXT_STYLE_KEYS],
    defaults: { lineCap: 'round', lineJoin: 'round', ...LABEL_STYLE_DEFAULTS },
  },
  label: { textBox: () => 'path' },
});

function readEnd(props: unknown, end: 'start' | 'end'): Binding | null {
  const value: unknown =
    props !== null && typeof props === 'object' ? Reflect.get(props, end) : undefined;
  const binding: unknown =
    value !== null && typeof value === 'object' ? Reflect.get(value, 'binding') : undefined;
  return binding === null || binding === undefined || typeof binding !== 'object'
    ? null
    : (binding as Binding);
}

export function arrowBindings(element: ElementRecord): ConnectorBindings {
  return { start: readEnd(element.props, 'start'), end: readEnd(element.props, 'end') };
}

export const arrowElement = defineElement({
  type: ARROW_TYPE,
  version: 1,
  schema: arrowSchema,
  defaults: () => ({
    points: [
      [0, 0],
      [1, 0],
    ] as Array<[number, number]>,
    curved: false,
    elbowed: false,
    fixedSegments: [],
    start: { binding: null },
    end: { binding: null },
  }),
  geometry: {
    shape: linearShape,
    hitTest: linearHitTest,
    visualPadding: linearPadding,
    filled: () => false,
  },
  capabilities: () => LINEAR_CAPABILITIES,
  interactions: LINEAR_INTERACTIONS,
  style: {
    keys: [...STROKE_KEYS, ...HEAD_KEYS, ...TEXT_STYLE_KEYS],
    defaults: {
      lineCap: 'round',
      lineJoin: 'round',
      endArrowhead: 'arrow',
      ...LABEL_STYLE_DEFAULTS,
    },
  },
  label: { textBox: () => 'path' },
  connector: {
    endpoints: arrowBindings,
    path: linearLocalPoints,
    routed: isArrowElbowed,
    withEndpoints: (element, resolved) => {
      const world = linearWorldPoints(element);
      const last = world.length - 1;

      if (isArrowElbowed(element) && last > 0) {
        return elbowArrowUpdate(
          element,
          {
            start: resolved.start ?? (world[0] as Point),
            end: resolved.end ?? (world[last] as Point),
          },
          { start: resolved.startTarget, end: resolved.endTarget },
        );
      }

      if (resolved.start !== undefined) {
        world[0] = resolved.start;
      }

      if (resolved.end !== undefined && last > 0) {
        world[last] = resolved.end;
      }

      return linearUpdateFromWorld(element, world, 0.01);
    },
    withBindings: (element, bindings) => {
      const props = element.props as unknown as JsonObject;
      return {
        props: {
          ...props,
          ...(bindings.start === undefined ? {} : { start: { binding: bindings.start } }),
          ...(bindings.end === undefined ? {} : { end: { binding: bindings.end } }),
        } as JsonObject,
      };
    },
  },
});

export function isLinearElement(element: Pick<ElementRecord, 'type'>): boolean {
  return element.type === LINE_TYPE || element.type === ARROW_TYPE;
}
