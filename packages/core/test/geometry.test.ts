import { describe, expect, test } from 'bun:test';
import {
  applyMatrix,
  boxContains,
  boxFromPoints,
  boxIntersects,
  containedInBox,
  containsPoint,
  distanceToOutline,
  elementMatrix,
  flattenPath,
  invertMatrix,
  intersectsBox,
  multiplyMatrix,
  shapeBounds,
  shapeSubpaths,
} from '../src/geometry/index.js';
import { asElementId, asLayerId, asOrderKey } from '../src/index.js';
import type { ElementRecord } from '../src/model/types.js';
import type { PathSegment, Point, Shape } from '../src/geometry/types.js';

function rectangleRecord(
  values: Partial<Pick<ElementRecord, 'x' | 'y' | 'w' | 'h' | 'rotation' | 'flipX' | 'flipY'>> = {},
): ElementRecord {
  return {
    kind: 'element',
    id: asElementId('geometry-element'),
    type: 'core.rectangle',
    typeVersion: 1,
    layerId: asLayerId('geometry-layer'),
    order: asOrderKey('a0'),
    x: values.x ?? -10,
    y: values.y ?? -5,
    w: values.w ?? 20,
    h: values.h ?? 10,
    rotation: values.rotation ?? 0,
    flipX: values.flipX ?? false,
    flipY: values.flipY ?? false,
    hidden: false,
    locked: false,
    opacity: 1,
    props: {},
  };
}

function expectPointClose(actual: Point, expected: Point, epsilon = 1e-8): void {
  expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(epsilon);
  expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(epsilon);
}

describe('geometry', () => {
  test('inverts and composes affine transforms', () => {
    const element = rectangleRecord({
      x: -1234.5,
      y: 987.25,
      w: 400,
      h: 160,
      rotation: Math.PI / 3,
      flipX: true,
      flipY: true,
    });
    const matrix = elementMatrix(element);
    const inverse = invertMatrix(matrix);
    const localPoint = { x: 42.125, y: 73.875 };
    const worldPoint = applyMatrix(matrix, localPoint);

    expectPointClose(applyMatrix(inverse, worldPoint), localPoint);
    expectPointClose(applyMatrix(multiplyMatrix(inverse, matrix), localPoint), localPoint);
  });

  test('keeps screen/world affine round trips stable across magnitudes', () => {
    for (const zoom of [0.1, 1, 30]) {
      for (const magnitude of [1e-4, 1, 1e7]) {
        const point = { x: -magnitude, y: magnitude * 0.37 };
        const viewport = { x: magnitude / 4, y: -magnitude / 8, zoom };
        const localToWorld = elementMatrix(rectangleRecord({ x: magnitude, y: -magnitude }));
        const world = applyMatrix(localToWorld, point);
        const screen = applyMatrix(
          { a: zoom, b: 0, c: 0, d: zoom, e: -viewport.x * zoom, f: -viewport.y * zoom },
          world,
        );
        const worldAgain = applyMatrix(
          {
            a: 1 / zoom,
            b: 0,
            c: 0,
            d: 1 / zoom,
            e: viewport.x,
            f: viewport.y,
          },
          screen,
        );

        expectPointClose(worldAgain, world, Math.max(1e-8, Math.abs(magnitude) * 1e-12));
      }
    }
  });

  test('computes transformed bounds for rotated and flipped elements', () => {
    const element = rectangleRecord({
      x: -20,
      y: 10,
      w: 80,
      h: 20,
      rotation: Math.PI / 2,
      flipX: true,
    });
    const bounds = shapeBounds(
      { kind: 'rect', x: 0, y: 0, width: element.w, height: element.h },
      elementMatrix(element),
    );

    expect(bounds.minX).toBeCloseTo(10);
    expect(bounds.maxX).toBeCloseTo(30);
    expect(bounds.minY).toBeCloseTo(-20);
    expect(bounds.maxY).toBeCloseTo(60);
  });

  test('supports rectangle, ellipse, polygon, and compound containment', () => {
    const rounded: Shape = {
      kind: 'rect',
      x: 0,
      y: 0,
      width: 100,
      height: 50,
      cornerRadius: 12,
    };
    const ellipse: Shape = { kind: 'ellipse', cx: -5, cy: 4, rx: 12, ry: 6 };
    const triangle: Shape = {
      kind: 'polygon',
      points: [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 10, y: 20 },
      ],
    };
    const compound: Shape = { kind: 'compound', shapes: [rounded, ellipse] };

    expect(containsPoint(rounded, { x: 50, y: 25 })).toBe(true);
    expect(containsPoint(rounded, { x: 1, y: 1 })).toBe(false);
    expect(containsPoint(ellipse, { x: -5, y: 4 })).toBe(true);
    expect(containsPoint(ellipse, { x: 8, y: 4 })).toBe(false);
    expect(containsPoint(triangle, { x: 10, y: 5 })).toBe(true);
    expect(containsPoint(triangle, { x: 19, y: 19 })).toBe(false);
    expect(containsPoint(compound, { x: -5, y: 4 })).toBe(true);
  });

  test('flattens curves and measures their outline', () => {
    const segments: readonly PathSegment[] = [
      { kind: 'move', to: { x: 0, y: 0 } },
      { kind: 'quadratic', control: { x: 10, y: 20 }, to: { x: 20, y: 0 } },
      { kind: 'line', to: { x: 0, y: 0 } },
      { kind: 'close' },
    ];
    const path: Shape = { kind: 'path', segments, fillRule: 'evenodd' };
    const subpaths = flattenPath(segments, 0.1);

    expect(subpaths).toHaveLength(1);
    expect(subpaths[0]?.closed).toBe(true);
    expect((subpaths[0]?.points.length ?? 0) > 4).toBe(true);
    expect(containsPoint(path, { x: 10, y: 5 })).toBe(true);
    expect(distanceToOutline(path, { x: 10, y: 5 })).toBeGreaterThan(0);
    expect(shapeBounds(path).maxY).toBeGreaterThan(9);
  });

  test('tests transformed intersections and containment', () => {
    const shape: Shape = { kind: 'ellipse', cx: 0, cy: 0, rx: 12, ry: 4 };
    const matrix = elementMatrix(
      rectangleRecord({ x: -10, y: -20, w: 24, h: 8, rotation: Math.PI / 4 }),
    );
    const bounds = shapeBounds(shape, matrix);
    const innerBox = {
      minX: bounds.minX + 1,
      minY: bounds.minY + 1,
      maxX: bounds.maxX - 1,
      maxY: bounds.maxY - 1,
    };
    const outerBox = {
      minX: bounds.minX - 1,
      minY: bounds.minY - 1,
      maxX: bounds.maxX + 1,
      maxY: bounds.maxY + 1,
    };

    expect(intersectsBox(shape, matrix, innerBox)).toBe(true);
    expect(containedInBox(shape, matrix, outerBox)).toBe(true);
    expect(boxIntersects(bounds, outerBox)).toBe(true);
    expect(boxContains(outerBox, bounds)).toBe(true);
    expect(
      boxFromPoints([
        { x: -3, y: -4 },
        { x: 7, y: 8 },
      ]),
    ).toEqual({
      minX: -3,
      minY: -4,
      maxX: 7,
      maxY: 8,
    });
  });
});

describe('shapeSubpaths', () => {
  test('small curves keep their minimum number of steps', () => {
    const ellipse = shapeSubpaths({ kind: 'ellipse', cx: 0, cy: 0, rx: 1, ry: 1 });
    const corners = shapeSubpaths({
      kind: 'rect',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      cornerRadius: 0.1,
    });
    // Sixteen steps plus the closing point; two steps (three points) per rounded corner.
    expect(ellipse[0]?.points.length).toBe(17);
    expect(corners[0]?.points.length).toBe(13);
  });
});
