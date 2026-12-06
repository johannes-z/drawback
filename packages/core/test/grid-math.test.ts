import { describe, expect, test } from 'bun:test';
import {
  axialToCube,
  axialToOffset,
  cellAt,
  cellCenter,
  cellsInBox,
  cellVertices,
  cubeRound,
  cubeSteps,
  gridToWorld,
  neighbors,
  offsetToAxial,
  snapPoint,
  worldToGrid,
  type GridGeometry,
  type OffsetLayout,
} from '../src/grid/index.js';
import { defined } from './helpers.js';

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

const TYPES = ['square', 'dot', 'hex-pointy', 'hex-flat'] as const;

function grids(next: () => number): GridGeometry[] {
  return TYPES.map((type) => ({
    type,
    size: 5 + next() * 60,
    origin: { x: (next() - 0.5) * 500, y: (next() - 0.5) * 500 },
    rotation: (next() - 0.5) * Math.PI,
  }));
}

function insidePolygon(
  point: { x: number; y: number },
  polygon: readonly { x: number; y: number }[],
): boolean {
  let inside = false;

  for (
    let index = 0, previous = polygon.length - 1;
    index < polygon.length;
    previous = index, index += 1
  ) {
    const a = defined(polygon[index]);
    const b = defined(polygon[previous]);

    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    ) {
      inside = !inside;
    }
  }

  return inside;
}

describe('grid math properties', () => {
  test('cells contain their points and centers map back to their cell', () => {
    const next = random(42);

    for (let round = 0; round < 1_000; round += 1) {
      for (const grid of grids(next)) {
        const point = { x: (next() - 0.5) * 4_000, y: (next() - 0.5) * 4_000 };
        const cell = cellAt(grid, point);
        const vertices = cellVertices(grid, cell);
        const center = cellCenter(grid, cell);
        expect(insidePolygon(center, vertices)).toBe(true);
        expect(cellAt(grid, center)).toEqual(cell);
        const near = vertices.some(
          (vertex) => Math.hypot(vertex.x - point.x, vertex.y - point.y) < grid.size * 1e-6,
        );
        expect(insidePolygon(point, vertices) || near).toBe(true);
      }
    }
  });

  test('world and grid coordinates round-trip', () => {
    const next = random(7);

    for (let round = 0; round < 1_000; round += 1) {
      for (const grid of grids(next)) {
        const point = { x: (next() - 0.5) * 10_000, y: (next() - 0.5) * 10_000 };
        const back = gridToWorld(grid, worldToGrid(grid, point));
        expect(back.x).toBeCloseTo(point.x, 6);
        expect(back.y).toBeCloseTo(point.y, 6);
      }
    }
  });

  test('cube rounding keeps q + r + s = 0 and neighbors are one step away', () => {
    const next = random(99);

    for (let round = 0; round < 1_000; round += 1) {
      const cube = cubeRound(axialToCube({ q: (next() - 0.5) * 100, r: (next() - 0.5) * 100 }));
      expect(cube.q + cube.r + cube.s).toBe(0);
      const grid: GridGeometry = {
        type: 'hex-pointy',
        size: 10,
        origin: { x: 0, y: 0 },
        rotation: 0,
      };
      const cell = { q: cube.q, r: cube.r };

      for (const neighbor of neighbors(grid, cell)) {
        expect(cubeSteps(cell, neighbor)).toBe(1);
        expect(neighbors(grid, neighbor)).toContainEqual(cell);
      }
    }
  });

  test('offset layouts round-trip', () => {
    const layouts: OffsetLayout[] = ['odd-r', 'even-r', 'odd-q', 'even-q'];

    for (let q = -6; q <= 6; q += 1) {
      for (let r = -6; r <= 6; r += 1) {
        for (const layout of layouts) {
          expect(offsetToAxial(axialToOffset({ q, r }, layout), layout)).toEqual({ q, r });
        }
      }
    }

    expect(axialToOffset({ q: 0, r: 1 }, 'odd-r')).toEqual({ col: 0, row: 1 });
    expect(axialToOffset({ q: -1, r: 2 }, 'odd-r')).toEqual({ col: 0, row: 2 });
  });

  test('adjacent cells share vertices', () => {
    for (const type of TYPES) {
      const grid: GridGeometry = { type, size: 20, origin: { x: 3, y: -7 }, rotation: 0.3 };
      const cell = { q: 2, r: -1 };
      const own = cellVertices(grid, cell);

      for (const neighbor of neighbors(grid, cell)) {
        const shared = cellVertices(grid, neighbor).filter((vertex) =>
          own.some((point) => Math.hypot(point.x - vertex.x, point.y - vertex.y) < 1e-9),
        );
        expect(shared.length).toBe(2);
      }
    }
  });

  test('snapping modes and box queries', () => {
    const square: GridGeometry = { type: 'square', size: 10, origin: { x: 0, y: 0 }, rotation: 0 };
    expect(snapPoint(square, { x: 13, y: 18 }, 'intersection')).toEqual({ x: 10, y: 20 });
    expect(snapPoint(square, { x: 13, y: 18 }, 'center')).toEqual({ x: 15, y: 15 });
    expect(snapPoint(square, { x: 11, y: 11 }, 'nearest')).toEqual({ x: 10, y: 10 });
    expect(cellsInBox(square, { minX: 0, minY: 0, maxX: 29, maxY: 19 })).toHaveLength(6);
    const hex: GridGeometry = { type: 'hex-flat', size: 10, origin: { x: 0, y: 0 }, rotation: 0 };
    const box = { minX: -50, minY: -50, maxX: 50, maxY: 50 };
    const cells = cellsInBox(hex, box);

    for (let x = -50; x <= 50; x += 7) {
      for (let y = -50; y <= 50; y += 7) {
        expect(cells).toContainEqual(cellAt(hex, { x, y }));
      }
    }

    expect(cellsInBox(hex, box, 5)).toHaveLength(5);
  });
});
