import { shapeBounds, type ElementStyle, type Point, type Shape } from '@drawback/core';
import rough from 'roughjs';
import type { OpSet, Options } from 'roughjs/bin/core';

const ROUGH_FILLS = ['solid', 'hachure', 'cross-hatch'] as const;

export type RoughFill = (typeof ROUGH_FILLS)[number];

export function isRoughFill(value: string): value is RoughFill {
  return (ROUGH_FILLS as readonly string[]).includes(value);
}

/** Line width of hachure strokes. */
export function hatchWeight(style: ElementStyle): number {
  return style.fillWeight > 0 ? style.fillWeight : Math.max(0.5, style.strokeWidth / 2);
}

/** Distance between hachure lines. */
export function hatchGap(style: ElementStyle): number {
  return style.hachureGap > 0 ? style.hachureGap : Math.max(4, style.strokeWidth * 4);
}

export interface RoughPaths {
  readonly fill: Path2D | undefined;
  readonly sketch: Path2D | undefined;
  readonly stroke: Path2D | undefined;
}

interface CacheEntry {
  readonly key: string;
  readonly sets: readonly OpSet[];
  paths?: { readonly factory: unknown; readonly value: RoughPaths };
}

const generator = rough.generator();
const cache = new WeakMap<Shape, CacheEntry>();
const variantCache = new WeakMap<Shape, CacheEntry>();

/** Stable non-zero seed for an id; elements without a stored seed use it for rough strokes. */
export function seedFromId(id: string): number {
  let hash = 2166136261;

  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return ((hash >>> 0) % 2_147_483_646) + 1;
}

function effectiveRoughness(shape: Shape, style: ElementStyle, fillable: boolean): number {
  const bounds = shapeBounds(shape);
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  const max = Math.max(width, height);
  const min = Math.min(width, height);

  if (fillable ? (min >= 20 && max >= 50) || min >= 15 : max >= 50) {
    return style.roughness;
  }

  return Math.min(style.roughness / (max < 10 ? 3 : 2), 2.5);
}

function options(
  shape: Shape,
  style: ElementStyle,
  fill: RoughFill | undefined,
  fillable: boolean,
): Options {
  const roughness = effectiveRoughness(shape, style, fillable);
  return {
    seed: style.seed > 0 ? style.seed : 1,
    roughness,
    bowing: 1,
    stroke: style.strokeWidth > 0 ? '#000' : 'none',
    strokeWidth: style.strokeWidth,
    disableMultiStroke: style.strokeStyle !== 'solid',
    preserveVertices: roughness < 2,
    ...(fill === undefined
      ? {}
      : {
          fill: '#000',
          fillStyle: fill,
          fillWeight: hatchWeight(style),
          hachureGap: hatchGap(style),
          hachureAngle: style.hachureAngle,
        }),
  };
}

function pairs(points: readonly Point[]): [number, number][] {
  return points.map((point) => [point.x, point.y]);
}

function roundedRectPath(x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.min(radius, Math.abs(width) / 2, Math.abs(height) / 2);
  return (
    `M ${x + r} ${y} L ${x + width - r} ${y} Q ${x + width} ${y} ${x + width} ${y + r} ` +
    `L ${x + width} ${y + height - r} Q ${x + width} ${y + height} ${x + width - r} ${y + height} ` +
    `L ${x + r} ${y + height} Q ${x} ${y + height} ${x} ${y + height - r} ` +
    `L ${x} ${y + r} Q ${x} ${y} ${x + r} ${y} Z`
  );
}

function svgPath(shape: Extract<Shape, { kind: 'path' }>): string {
  return shape.segments
    .map((segment) => {
      switch (segment.kind) {
        case 'move':
          return `M ${segment.to.x} ${segment.to.y}`;
        case 'line':
          return `L ${segment.to.x} ${segment.to.y}`;
        case 'quadratic':
          return `Q ${segment.control.x} ${segment.control.y} ${segment.to.x} ${segment.to.y}`;
        case 'cubic':
          return `C ${segment.control1.x} ${segment.control1.y} ${segment.control2.x} ${segment.control2.y} ${segment.to.x} ${segment.to.y}`;
        case 'close':
          return 'Z';
      }
    })
    .join(' ');
}

function generate(shape: Shape, config: Options): readonly OpSet[] | undefined {
  switch (shape.kind) {
    case 'rect':
      return (shape.cornerRadius ?? 0) > 0
        ? generator.path(
            roundedRectPath(shape.x, shape.y, shape.width, shape.height, shape.cornerRadius ?? 0),
            config,
          ).sets
        : generator.rectangle(shape.x, shape.y, shape.width, shape.height, config).sets;
    case 'ellipse':
      return generator.ellipse(
        shape.cx,
        shape.cy,
        Math.abs(shape.rx) * 2,
        Math.abs(shape.ry) * 2,
        config,
      ).sets;
    case 'polygon':
      return generator.polygon(pairs(shape.points), config).sets;
    case 'polyline':
      return shape.closed === true
        ? generator.polygon(pairs(shape.points), config).sets
        : generator.linearPath(pairs(shape.points), config).sets;
    case 'path':
      return generator.path(svgPath(shape), config).sets;
    default:
      return undefined;
  }
}

/** One path of all sets of a type. */
function merge(sets: readonly OpSet[], type: OpSet['type']): Path2D | undefined {
  let path: Path2D | undefined;

  for (const set of sets) {
    if (set.type !== type) {
      continue;
    }

    path ??= new Path2D();

    for (const { op, data } of set.ops) {
      if (op === 'move') {
        path.moveTo(data[0] ?? 0, data[1] ?? 0);
      } else if (op === 'lineTo') {
        path.lineTo(data[0] ?? 0, data[1] ?? 0);
      } else {
        path.bezierCurveTo(
          data[0] ?? 0,
          data[1] ?? 0,
          data[2] ?? 0,
          data[3] ?? 0,
          data[4] ?? 0,
          data[5] ?? 0,
        );
      }
    }
  }

  return path;
}

/**
 * Lets `shape` use the paths of `from`, a smaller or larger version of it, stretched to its size.
 * Much cheaper than sketching it anew for every frame of a resize.
 */
export function stretchRoughPaths(from: Shape, shape: Shape): void {
  const entry = cache.get(from);

  if (entry?.paths === undefined || cache.has(shape)) {
    return;
  }

  const before = shapeBounds(from);
  const after = shapeBounds(shape);
  const x = (after.maxX - after.minX) / (before.maxX - before.minX);
  const y = (after.maxY - after.minY) / (before.maxY - before.minY);

  if (!(Math.min(x, y) > 0.5 && Math.max(x, y) < 2)) {
    return;
  }

  const matrix = { a: x, d: y, e: after.minX - before.minX * x, f: after.minY - before.minY * y };
  const stretch = (path: Path2D | undefined): Path2D | undefined => {
    if (path === undefined) {
      return undefined;
    }

    const stretched = new Path2D();
    stretched.addPath(path, matrix);
    return stretched;
  };
  const { fill, sketch, stroke } = entry.paths.value;
  cache.set(shape, {
    ...entry,
    paths: {
      factory: entry.paths.factory,
      value: { fill: stretch(fill), sketch: stretch(sketch), stroke: stretch(stroke) },
    },
  });
}

/** Cached hand-drawn paths per shape; `undefined` for shapes rough rendering doesn't cover. */
export function roughPaths(
  shape: Shape,
  style: ElementStyle,
  fill: RoughFill | undefined,
  fillable: boolean,
  cacheAs: { readonly shape: Shape; readonly variant: string } = { shape, variant: '' },
): RoughPaths | undefined {
  const key = `${cacheAs.variant}|${style.roughness},${style.seed},${style.strokeWidth},${style.strokeStyle},${fill},${style.fillWeight},${style.hachureGap},${style.hachureAngle}`;
  const caches = cacheAs.variant === '' ? cache : variantCache;
  let entry = caches.get(cacheAs.shape);

  if (entry?.key !== key) {
    const sets = generate(shape, options(shape, style, fill, fillable));

    if (sets === undefined) {
      return undefined;
    }

    entry = { key, sets };
    caches.set(cacheAs.shape, entry);
  }

  const factory = globalThis.Path2D;

  if (entry.paths?.factory !== factory) {
    entry.paths = {
      factory,
      value: {
        fill: merge(entry.sets, 'fillPath'),
        sketch: merge(entry.sets, 'fillSketch'),
        stroke: merge(entry.sets, 'path'),
      },
    };
  }

  return entry.paths.value;
}

const MAX_MARKS = 5_000;
const marks = new Map<string, RoughPaths>();
let marksFactory: unknown;

/** Arrowheads are drawn every frame from fresh points, so their paths are cached by value. */
function cachedMark(key: string, create: () => RoughPaths): RoughPaths {
  // SVG export swaps `Path2D` for a recorder.
  if (marksFactory !== globalThis.Path2D) {
    marksFactory = globalThis.Path2D;
    marks.clear();
  }

  let mark = marks.get(key);

  if (mark === undefined) {
    if (marks.size >= MAX_MARKS) {
      marks.clear();
    }

    mark = create();
    marks.set(key, mark);
  }

  return mark;
}

/** Hand-drawn outline (and optional solid fill) for small marks such as arrowheads. */
export function roughMark(
  points: readonly Point[],
  closed: boolean,
  style: ElementStyle,
  filled: boolean,
): RoughPaths {
  const config: Options = {
    seed: style.seed > 0 ? style.seed : 1,
    roughness: Math.min(style.roughness, 1.5),
    stroke: '#000',
    strokeWidth: Math.max(style.strokeWidth, 1),
    preserveVertices: true,
    ...(filled ? { fill: '#000', fillStyle: 'solid' } : {}),
  };
  const key = `${config.seed},${config.roughness},${config.strokeWidth},${closed},${filled},${points.map(({ x, y }) => `${x},${y}`).join()}`;
  return cachedMark(key, () => {
    const sets = closed
      ? generator.polygon(pairs(points), config).sets
      : generator.linearPath(pairs(points), config).sets;
    return {
      fill: merge(sets, 'fillPath'),
      sketch: undefined,
      stroke: merge(sets, 'path'),
    };
  });
}

/** Hand-drawn circle for round marks such as arrowheads; not cached. */
export function roughCircle(
  center: Point,
  diameter: number,
  style: ElementStyle,
  filled: boolean,
): RoughPaths {
  const sets = generator.circle(center.x, center.y, diameter, {
    seed: style.seed > 0 ? style.seed : 1,
    roughness: Math.min(style.roughness, 1.5),
    stroke: '#000',
    strokeWidth: Math.max(style.strokeWidth, 1),
    ...(filled ? { fill: '#000', fillStyle: 'solid' } : {}),
  }).sets;
  return {
    fill: merge(sets, 'fillPath'),
    sketch: undefined,
    stroke: merge(sets, 'path'),
  };
}
