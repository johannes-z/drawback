import type { Box, Point } from '../geometry/types.js';
import { axialRound, HEX_DIRECTIONS } from './hex.js';

export type GridType = 'none' | 'square' | 'dot' | 'hex-pointy' | 'hex-flat';

/** Logical grid: what cells are and where they sit in world space. */
export interface GridGeometry {
  readonly type: Exclude<GridType, 'none'>;
  /** Square/dot: cell edge. Hex: outer radius (center to vertex). */
  readonly size: number;
  readonly origin: Point;
  /** Radians, counter-clockwise in screen terms of the y-down world. */
  readonly rotation: number;
}

/** Square/dot: column and row. Hex: axial coordinates. */
export interface Cell {
  readonly q: number;
  readonly r: number;
}

export type GridSnapMode = 'center' | 'intersection' | 'nearest';

const SQRT3 = Math.sqrt(3);

export function isHexGrid(grid: Pick<GridGeometry, 'type'>): boolean {
  return grid.type === 'hex-pointy' || grid.type === 'hex-flat';
}

function toLocal(grid: GridGeometry, point: Point): Point {
  const dx = point.x - grid.origin.x;
  const dy = point.y - grid.origin.y;
  const cos = Math.cos(grid.rotation);
  const sin = Math.sin(grid.rotation);
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
}

function toWorld(grid: GridGeometry, local: Point): Point {
  const cos = Math.cos(grid.rotation);
  const sin = Math.sin(grid.rotation);
  return {
    x: grid.origin.x + local.x * cos - local.y * sin,
    y: grid.origin.y + local.x * sin + local.y * cos,
  };
}

function hexLocal(grid: GridGeometry, q: number, r: number): Point {
  const size = grid.size;
  return grid.type === 'hex-pointy'
    ? { x: size * (SQRT3 * q + (SQRT3 / 2) * r), y: size * 1.5 * r }
    : { x: size * 1.5 * q, y: size * ((SQRT3 / 2) * q + SQRT3 * r) };
}

/**
 * Fractional grid coordinates of a world point. Square/dot: cell units with (0, 0) at
 * the origin corner. Hex: fractional axial coordinates with hex (0, 0) centered on the origin.
 */
export function worldToGrid(grid: GridGeometry, point: Point): Point {
  const local = toLocal(grid, point);

  if (!isHexGrid(grid)) {
    return { x: local.x / grid.size, y: local.y / grid.size };
  }

  return grid.type === 'hex-pointy'
    ? {
        x: ((SQRT3 / 3) * local.x - local.y / 3) / grid.size,
        y: ((2 / 3) * local.y) / grid.size,
      }
    : {
        x: ((2 / 3) * local.x) / grid.size,
        y: (-local.x / 3 + (SQRT3 / 3) * local.y) / grid.size,
      };
}

/** World point of fractional grid coordinates (inverse of {@link worldToGrid}). */
export function gridToWorld(grid: GridGeometry, coordinates: Point): Point {
  if (!isHexGrid(grid)) {
    return toWorld(grid, { x: coordinates.x * grid.size, y: coordinates.y * grid.size });
  }

  return toWorld(grid, hexLocal(grid, coordinates.x, coordinates.y));
}

function clean(value: number): number {
  return value === 0 ? 0 : value;
}

export function cellAt(grid: GridGeometry, point: Point): Cell {
  const coordinates = worldToGrid(grid, point);

  if (!isHexGrid(grid)) {
    return { q: clean(Math.floor(coordinates.x)), r: clean(Math.floor(coordinates.y)) };
  }

  return axialRound({ q: coordinates.x, r: coordinates.y });
}

export function cellCenter(grid: GridGeometry, cell: Cell): Point {
  return isHexGrid(grid)
    ? toWorld(grid, hexLocal(grid, cell.q, cell.r))
    : toWorld(grid, { x: (cell.q + 0.5) * grid.size, y: (cell.r + 0.5) * grid.size });
}

/** Cell corners in world space: 4 for square/dot, 6 for hex (clockwise on screen). */
export function cellVertices(grid: GridGeometry, cell: Cell): Point[] {
  if (!isHexGrid(grid)) {
    const x = cell.q * grid.size;
    const y = cell.r * grid.size;
    return [
      { x, y },
      { x: x + grid.size, y },
      { x: x + grid.size, y: y + grid.size },
      { x, y: y + grid.size },
    ].map((point) => toWorld(grid, point));
  }

  const center = hexLocal(grid, cell.q, cell.r);
  const offset = grid.type === 'hex-pointy' ? -Math.PI / 6 : 0;
  return Array.from({ length: 6 }, (_, index) => {
    const angle = offset + (Math.PI / 3) * index;
    return toWorld(grid, {
      x: center.x + grid.size * Math.cos(angle),
      y: center.y + grid.size * Math.sin(angle),
    });
  });
}

export function cellBounds(grid: GridGeometry, cell: Cell): Box {
  const vertices = cellVertices(grid, cell);
  return {
    minX: Math.min(...vertices.map((point) => point.x)),
    minY: Math.min(...vertices.map((point) => point.y)),
    maxX: Math.max(...vertices.map((point) => point.x)),
    maxY: Math.max(...vertices.map((point) => point.y)),
  };
}

export function neighbors(
  grid: GridGeometry,
  cell: Cell,
  options: { readonly diagonal?: boolean } = {},
): Cell[] {
  if (isHexGrid(grid)) {
    return HEX_DIRECTIONS.map((direction) => ({
      q: cell.q + direction.q,
      r: cell.r + direction.r,
    }));
  }

  const steps =
    options.diagonal === true
      ? [
          [1, 0],
          [1, -1],
          [0, -1],
          [-1, -1],
          [-1, 0],
          [-1, 1],
          [0, 1],
          [1, 1],
        ]
      : [
          [1, 0],
          [0, -1],
          [-1, 0],
          [0, 1],
        ];
  return steps.map(([dq, dr]) => ({ q: cell.q + (dq as number), r: cell.r + (dr as number) }));
}

/** Grid intersections around a point: the nearest square vertex, or the containing hex's corners. */
export function intersectionsNear(grid: GridGeometry, point: Point): Point[] {
  if (isHexGrid(grid)) {
    return cellVertices(grid, cellAt(grid, point));
  }

  const coordinates = worldToGrid(grid, point);
  return [gridToWorld(grid, { x: Math.round(coordinates.x), y: Math.round(coordinates.y) })];
}

function nearest(point: Point, candidates: readonly Point[]): Point {
  let best = candidates[0] as Point;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const candidate of candidates) {
    const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);

    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }

  return best;
}

export function snapPoint(grid: GridGeometry, point: Point, mode: GridSnapMode): Point {
  const center = cellCenter(grid, cellAt(grid, point));

  if (mode === 'center') {
    return center;
  }

  const intersection = nearest(point, intersectionsNear(grid, point));
  return mode === 'intersection' ? intersection : nearest(point, [intersection, center]);
}

/** Cells overlapping a world box (a small superset at the edges), at most `limit` cells. */
export function cellsInBox(grid: GridGeometry, box: Box, limit = 100_000): Cell[] {
  const corners = [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ].map((corner) => toLocal(grid, corner));
  const minX = Math.min(...corners.map((point) => point.x));
  const maxX = Math.max(...corners.map((point) => point.x));
  const minY = Math.min(...corners.map((point) => point.y));
  const maxY = Math.max(...corners.map((point) => point.y));
  const cells: Cell[] = [];
  const size = grid.size;

  if (!isHexGrid(grid)) {
    for (let r = Math.floor(minY / size); r <= Math.floor(maxY / size); r += 1) {
      for (let q = Math.floor(minX / size); q <= Math.floor(maxX / size); q += 1) {
        if (cells.length >= limit) {
          return cells;
        }

        cells.push({ q, r });
      }
    }

    return cells;
  }

  if (grid.type === 'hex-pointy') {
    const rowHeight = size * 1.5;
    const width = SQRT3 * size;

    for (let r = Math.floor(minY / rowHeight) - 1; r <= Math.ceil(maxY / rowHeight) + 1; r += 1) {
      const shift = r / 2;

      for (
        let q = Math.floor(minX / width - shift) - 1;
        q <= Math.ceil(maxX / width - shift) + 1;
        q += 1
      ) {
        if (cells.length >= limit) {
          return cells;
        }

        cells.push({ q, r });
      }
    }

    return cells;
  }

  const columnWidth = size * 1.5;
  const height = SQRT3 * size;

  for (let q = Math.floor(minX / columnWidth) - 1; q <= Math.ceil(maxX / columnWidth) + 1; q += 1) {
    const shift = q / 2;

    for (
      let r = Math.floor(minY / height - shift) - 1;
      r <= Math.ceil(maxY / height - shift) + 1;
      r += 1
    ) {
      if (cells.length >= limit) {
        return cells;
      }

      cells.push({ q, r });
    }
  }

  return cells;
}

/** Spacing between neighboring cell centers in world units (used for adaptive rendering). */
export function cellSpacing(grid: GridGeometry): number {
  return isHexGrid(grid) ? SQRT3 * grid.size : grid.size;
}
