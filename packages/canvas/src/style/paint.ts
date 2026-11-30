import { shapeBounds, type Box, type ElementStyle, type Point, type Shape } from '@drawback/core';
import { roughCircle, roughMark, roughPaths, type RoughFill, type RoughPaths } from './rough.js';

/** Minimal render context needed by paint helpers; `RenderContext` satisfies it. */
export interface PaintContext {
  readonly zoom: number;
  readonly style: ElementStyle;
  readonly geometry: { readonly shape: Shape; readonly path: Path2D };
  readonly paint: PaintResources;
}

export interface FillPatternDefinition {
  /** Paints inside `path`; the context is clipped to it and in element-local space. */
  draw(
    context: CanvasRenderingContext2D,
    path: Path2D,
    bounds: Box,
    style: ElementStyle,
    renderContext: PaintContext,
  ): void;
}

export interface FillPattern extends FillPatternDefinition {
  readonly id: string;
}

export interface ArrowheadDefinition {
  /** Draws a head whose tip is at `tip`, pointing along the unit vector `direction`. */
  draw(
    context: CanvasRenderingContext2D,
    tip: Point,
    direction: Point,
    size: number,
    style: ElementStyle,
  ): void;
  /** Fraction of `size` by which the line is shortened under the head. */
  readonly inset?: number;
}

export interface ArrowheadRenderer extends ArrowheadDefinition {
  readonly id: string;
}

export interface PaintResources {
  fillPattern(id: string): FillPattern | undefined;
  arrowhead(id: string): ArrowheadRenderer | undefined;
  /** Reports an unknown fill pattern or arrowhead id; each id is reported once. */
  missing(kind: 'fill-pattern' | 'arrowhead', id: string): void;
}

const NAMESPACED_ID = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/;
const BUILTIN_FILL_PATTERN_IDS: readonly string[] = ['hachure', 'cross-hatch'];
const BUILTIN_ARROWHEAD_IDS: readonly string[] = [
  'arrow',
  'triangle',
  'triangle-outline',
  'circle',
  'circle-outline',
  'diamond',
  'diamond-outline',
  'bar',
];

function assertId(kind: string, id: string, builtin: readonly string[]): void {
  if (!builtin.includes(id) && !NAMESPACED_ID.test(id)) {
    throw new TypeError(`${kind} id "${id}" must be built-in or namespaced (e.g. "acme.dots").`);
  }
}

export function defineFillPattern(id: string, definition: FillPatternDefinition): FillPattern {
  assertId('Fill pattern', id, BUILTIN_FILL_PATTERN_IDS);
  return Object.freeze({ id, draw: definition.draw });
}

export function defineArrowhead(id: string, definition: ArrowheadDefinition): ArrowheadRenderer {
  assertId('Arrowhead', id, BUILTIN_ARROWHEAD_IDS);
  return Object.freeze({
    id,
    draw: definition.draw,
    ...(definition.inset === undefined ? {} : { inset: definition.inset }),
  });
}

/** Dash pattern for a stroke style, scaled with the stroke width. */
export function dashArray(strokeStyle: string, strokeWidth: number): number[] {
  const width = Math.max(strokeWidth, 0.5);

  switch (strokeStyle) {
    case 'dashed':
      return [Math.max(6, width * 4), Math.max(4, width * 3)];
    case 'dotted':
      return [0, Math.max(3, width * 2.5)];
    default:
      return [];
  }
}

/** Configures stroke width, color, dashes, caps and joins; dotted strokes need round caps to show. */
export function applyStroke(context: CanvasRenderingContext2D, style: ElementStyle): void {
  context.lineWidth = style.strokeWidth;
  context.strokeStyle = style.strokeColor;
  context.setLineDash(dashArray(style.strokeStyle, style.strokeWidth));
  context.lineCap = style.strokeStyle === 'dotted' ? 'round' : style.lineCap;
  context.lineJoin = style.lineJoin;
}

/** Whether a shape encloses an area (open polylines and open paths do not). */
export function isFillableShape(shape: Shape): boolean {
  switch (shape.kind) {
    case 'polyline':
      return shape.closed === true;
    case 'path':
      return shape.segments.some((segment) => segment.kind === 'close');
    case 'compound':
      return shape.shapes.some(isFillableShape);
    default:
      return true;
  }
}

function fillRuleOf(shape: Shape): CanvasFillRule {
  return shape.kind === 'path' ? (shape.fillRule ?? 'nonzero') : 'nonzero';
}

/** Parallel lines at `angle` degrees covering `bounds`; deterministic for the same inputs. */
export function hatchLines(bounds: Box, gap: number, angle: number): Path2D {
  const path = new Path2D();
  const radians = (angle * Math.PI) / 180;
  const direction = { x: Math.cos(radians), y: Math.sin(radians) };
  const normal = { x: -direction.y, y: direction.x };
  const center = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
  const step = Math.max(gap, 0.5);
  const radius = Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) / 2 + step;
  const count = Math.min(10_000, Math.ceil(radius / step));

  for (let index = -count; index <= count; index += 1) {
    const originX = center.x + normal.x * index * step;
    const originY = center.y + normal.y * index * step;
    path.moveTo(originX - direction.x * radius, originY - direction.y * radius);
    path.lineTo(originX + direction.x * radius, originY + direction.y * radius);
  }

  return path;
}

interface HatchCacheEntry {
  readonly key: string;
  readonly path: Path2D;
}

// Shapes are cached per element revision by the scene, so they key the hatch cache.
const hatchCache = new WeakMap<Shape, HatchCacheEntry>();

function drawHatch(
  context: CanvasRenderingContext2D,
  bounds: Box,
  style: ElementStyle,
  shape: Shape,
  cross: boolean,
): void {
  const gap = style.hachureGap > 0 ? style.hachureGap : Math.max(4, style.strokeWidth * 4);
  const key = `${bounds.minX},${bounds.minY},${bounds.maxX},${bounds.maxY},${gap},${style.hachureAngle},${cross}`;
  let entry = hatchCache.get(shape);

  if (entry?.key !== key) {
    const lines = hatchLines(bounds, gap, style.hachureAngle);

    if (cross) {
      lines.addPath(hatchLines(bounds, gap, style.hachureAngle + 90));
    }

    entry = { key, path: lines };
    hatchCache.set(shape, entry);
  }

  context.lineWidth =
    style.fillWeight > 0 ? style.fillWeight : Math.max(0.5, style.strokeWidth / 2);
  context.strokeStyle = style.fillColor;
  context.setLineDash([]);
  context.lineCap = 'butt';
  context.stroke(entry.path);
}

export const builtinFillPatterns: readonly FillPattern[] = Object.freeze([
  defineFillPattern('hachure', {
    draw: (context, _path, bounds, style, renderContext) =>
      drawHatch(context, bounds, style, renderContext.geometry.shape, false),
  }),
  defineFillPattern('cross-hatch', {
    draw: (context, _path, bounds, style, renderContext) =>
      drawHatch(context, bounds, style, renderContext.geometry.shape, true),
  }),
]);

/** Fills `path` per the style's `fillStyle`; unknown patterns are reported and fall back to solid. */
export function fillPath(
  context: CanvasRenderingContext2D,
  path: Path2D,
  shape: Shape,
  style: ElementStyle,
  renderContext: PaintContext,
): void {
  if (style.fillStyle === 'none') {
    return;
  }

  const rule = fillRuleOf(shape);
  const pattern =
    style.fillStyle === 'solid' ? undefined : renderContext.paint.fillPattern(style.fillStyle);

  if (pattern === undefined) {
    if (style.fillStyle !== 'solid') {
      renderContext.paint.missing('fill-pattern', style.fillStyle);
    }

    context.fillStyle = style.fillColor;
    context.fill(path, rule);
    return;
  }

  context.save();
  context.clip(path, rule);
  pattern.draw(context, path, shapeBounds(shape), style, renderContext);
  context.restore();
}

/** Fills (closed shapes only) and strokes the geometry path with the full resolved style. */
export function paintShape(
  context: CanvasRenderingContext2D,
  renderContext: PaintContext,
  strokePath: Path2D = renderContext.geometry.path,
  strokeShape: Shape = renderContext.geometry.shape,
): void {
  const { shape, path } = renderContext.geometry;
  const style = renderContext.style;

  if (style.roughness > 0 && paintRough(context, renderContext, strokeShape)) {
    return;
  }

  if (isFillableShape(shape)) {
    fillPath(context, path, shape, style, renderContext);
  }

  if (style.strokeWidth > 0) {
    applyStroke(context, style);
    context.stroke(strokePath);
  }
}

const ROUGH_FILLS: readonly string[] = ['solid', 'hachure', 'cross-hatch'];

function paintRough(
  context: CanvasRenderingContext2D,
  renderContext: PaintContext,
  strokeShape: Shape,
): boolean {
  const { shape, path } = renderContext.geometry;
  const style = renderContext.style;
  const fillable = isFillableShape(shape);
  const fill =
    fillable && ROUGH_FILLS.includes(style.fillStyle) ? (style.fillStyle as RoughFill) : undefined;
  const paths = roughPaths(
    strokeShape,
    style,
    fill,
    fillable,
    strokeShape === shape
      ? { shape, variant: '' }
      : { shape, variant: `${style.startArrowhead},${style.endArrowhead}` },
  );

  if (paths === undefined) {
    return false;
  }

  if (fillable && fill === undefined && style.fillStyle !== 'none') {
    fillPath(context, path, shape, style, renderContext);
  }

  if (paths.fill !== undefined) {
    context.fillStyle = style.fillColor;
    context.fill(paths.fill, fillRuleOf(shape));
  }

  if (paths.sketch !== undefined) {
    context.lineWidth =
      style.fillWeight > 0 ? style.fillWeight : Math.max(0.5, style.strokeWidth / 2);
    context.strokeStyle = style.fillColor;
    context.setLineDash([]);
    context.lineCap = 'round';
    context.stroke(paths.sketch);
  }

  if (style.strokeWidth > 0 && paths.stroke !== undefined) {
    applyStroke(context, style);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.stroke(paths.stroke);
  }

  return true;
}

function paintRoughMark(context: CanvasRenderingContext2D, paths: RoughPaths): void {
  if (paths.fill !== undefined) {
    context.fill(paths.fill);
  }

  if (paths.stroke !== undefined) {
    context.stroke(paths.stroke);
  }
}

function strokeMark(
  context: CanvasRenderingContext2D,
  points: readonly Point[],
  closed: boolean,
  style: ElementStyle,
  filled: boolean,
): void {
  if (style.roughness > 0) {
    paintRoughMark(context, roughMark(points, closed, style, filled));
    return;
  }

  context.beginPath();
  const [first, ...rest] = points;

  if (first !== undefined) {
    context.moveTo(first.x, first.y);
  }

  for (const point of rest) {
    context.lineTo(point.x, point.y);
  }

  if (closed) {
    context.closePath();
  }

  if (filled) {
    context.fill();
  }

  context.stroke();
}

function behind(tip: Point, direction: Point, back: number, side: number): Point {
  return {
    x: tip.x - direction.x * back - direction.y * side,
    y: tip.y - direction.y * back + direction.x * side,
  };
}

function headStyle(context: CanvasRenderingContext2D, style: ElementStyle): void {
  context.setLineDash([]);
  context.lineWidth = Math.max(style.strokeWidth, 1);
  context.strokeStyle = style.strokeColor;
  context.fillStyle = style.strokeColor;
  context.lineJoin = 'round';
  context.lineCap = 'round';
}

const SPREAD = Math.tan((25 * Math.PI) / 180);

function triangle(tip: Point, direction: Point, size: number): Point[] {
  return [
    tip,
    behind(tip, direction, size, size * SPREAD),
    behind(tip, direction, size, -size * SPREAD),
  ];
}

function diamond(tip: Point, direction: Point, size: number): Point[] {
  return [
    tip,
    behind(tip, direction, size / 2, size * 0.25),
    behind(tip, direction, size, 0),
    behind(tip, direction, size / 2, -size * 0.25),
  ];
}

function circleMark(
  context: CanvasRenderingContext2D,
  tip: Point,
  direction: Point,
  size: number,
  style: ElementStyle,
  filled: boolean,
): void {
  const radius = size * 0.3;
  const center = behind(tip, direction, radius, 0);

  if (style.roughness > 0) {
    paintRoughMark(context, roughCircle(center, radius * 2, style, filled));
    return;
  }

  context.beginPath();
  context.arc(center.x, center.y, radius, 0, Math.PI * 2);

  if (filled) {
    context.fill();
  }

  context.stroke();
}

export const builtinArrowheads: readonly ArrowheadRenderer[] = Object.freeze([
  defineArrowhead('arrow', {
    draw(context, tip, direction, size, style) {
      headStyle(context, style);
      const [, left, right] = triangle(tip, direction, size);
      strokeMark(context, [left ?? tip, tip, right ?? tip], false, style, false);
    },
  }),
  defineArrowhead('triangle', {
    inset: 0.8,
    draw(context, tip, direction, size, style) {
      headStyle(context, style);
      strokeMark(context, triangle(tip, direction, size), true, style, true);
    },
  }),
  defineArrowhead('triangle-outline', {
    inset: 1,
    draw(context, tip, direction, size, style) {
      headStyle(context, style);
      strokeMark(context, triangle(tip, direction, size), true, style, false);
    },
  }),
  defineArrowhead('circle', {
    inset: 0.4,
    draw(context, tip, direction, size, style) {
      headStyle(context, style);
      circleMark(context, tip, direction, size, style, true);
    },
  }),
  defineArrowhead('circle-outline', {
    inset: 0.6,
    draw(context, tip, direction, size, style) {
      headStyle(context, style);
      circleMark(context, tip, direction, size, style, false);
    },
  }),
  defineArrowhead('diamond', {
    inset: 0.6,
    draw(context, tip, direction, size, style) {
      headStyle(context, style);
      strokeMark(context, diamond(tip, direction, size), true, style, true);
    },
  }),
  defineArrowhead('diamond-outline', {
    inset: 1,
    draw(context, tip, direction, size, style) {
      headStyle(context, style);
      strokeMark(context, diamond(tip, direction, size), true, style, false);
    },
  }),
  defineArrowhead('bar', {
    draw(context, tip, direction, size, style) {
      headStyle(context, style);
      strokeMark(
        context,
        [behind(tip, direction, 0, size / 2), behind(tip, direction, 0, -size / 2)],
        false,
        style,
        false,
      );
    },
  }),
]);

/** Creates a paint registry over the built-ins; later entries replace earlier ones by id. */
export function createPaintResources(
  fillPatterns: readonly FillPattern[],
  arrowheads: readonly ArrowheadRenderer[],
  report: (error: Error) => void,
): PaintResources {
  const patterns = new Map(
    [...builtinFillPatterns, ...fillPatterns].map((pattern) => [pattern.id, pattern]),
  );
  const heads = new Map([...builtinArrowheads, ...arrowheads].map((head) => [head.id, head]));
  const reported = new Set<string>();
  return {
    fillPattern: (id) => patterns.get(id),
    arrowhead: (id) => heads.get(id),
    missing: (kind, id) => {
      const key = `${kind}:${id}`;

      if (!reported.has(key)) {
        reported.add(key);
        report(new Error(`Unknown ${kind} "${id}".`));
      }
    },
  };
}
