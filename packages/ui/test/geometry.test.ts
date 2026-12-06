import { describe, expect, test } from 'bun:test';
import { createEditor, type ElementId } from '@drawback/core';
import { defined } from './defined.js';
import { applyGeometry, geometryOf } from '../src/features/properties/geometry.js';

function setup() {
  const editor = createEditor();
  const layerId = defined(editor.layers.list()[0], 'base layer').id;
  const rect = (x: number, y: number, w: number, h: number, rotation = 0) =>
    editor.elements.create({ type: 'core.rectangle', x, y, w, h, rotation, layerId });
  const records = (...ids: ElementId[]) =>
    ids.map((id) => defined(editor.elements.get(id), 'element'));
  return { editor, rect, records };
}

describe('geometry fields', () => {
  test('one element shows its own box and angle in degrees', () => {
    const { editor, rect, records } = setup();
    const a = rect(10, 20, 30, 40, -Math.PI / 2);
    const geometry = defined(geometryOf(editor, records(a)), 'geometry');
    expect(geometry).toMatchObject({ x: 10, y: 20, w: 30, h: 40 });
    expect(geometry.angle).toBeCloseTo(270);
    expect([...geometry.editable].sort()).toEqual(['angle', 'h', 'w', 'x', 'y']);
  });

  test('several elements show their union and no angle', () => {
    const { editor, rect, records } = setup();
    const geometry = defined(
      geometryOf(editor, records(rect(0, 0, 10, 10), rect(20, 30, 10, 10))),
      'geometry',
    );
    expect(geometry).toMatchObject({ x: 0, y: 0, w: 30, h: 40 });
    expect(geometry.angle).toBeUndefined();
  });

  test('x and y move, as one undo step each', () => {
    const { editor, rect, records } = setup();
    const a = rect(10, 20, 30, 40);
    applyGeometry(editor, records(a), 'x', 100);
    applyGeometry(editor, records(a), 'y', -5);
    expect(editor.elements.get(a)).toMatchObject({ x: 100, y: -5, w: 30, h: 40 });
    editor.history.undo();
    expect(editor.elements.get(a)).toMatchObject({ x: 100, y: 20 });
  });

  test('width keeps the left edge, also when rotated', () => {
    const { editor, rect, records } = setup();
    const a = rect(0, 0, 100, 50);
    applyGeometry(editor, records(a), 'w', 60);
    expect(editor.elements.get(a)).toMatchObject({ x: 0, y: 0, w: 60, h: 50 });

    const b = rect(0, 0, 100, 50, Math.PI / 2);
    applyGeometry(editor, records(b), 'h', 80);
    const after = defined(editor.elements.get(b), 'element');
    expect(after.w).toBeCloseTo(100);
    expect(after.h).toBeCloseTo(80);
    // The top edge (rotated to the right side) stays where it was.
    const before = { x: 50, y: 25 };
    const topEdge = (element: typeof after) => ({
      x: element.x + element.w / 2 + (element.h / 2) * Math.sin(element.rotation),
      y: element.y + element.h / 2 - (element.h / 2) * Math.cos(element.rotation),
    });
    expect(topEdge(after).x).toBeCloseTo(before.x + 25);
    expect(topEdge(after).y).toBeCloseTo(before.y);
  });

  test('several elements scale together from the top-left corner', () => {
    const { editor, rect, records } = setup();
    const a = rect(0, 0, 10, 10);
    const b = rect(10, 10, 10, 10);
    applyGeometry(editor, records(a, b), 'w', 40);
    expect(geometryOf(editor, records(a, b))).toMatchObject({ x: 0, y: 0, w: 40, h: 40 });
  });

  test('angle sets the absolute rotation', () => {
    const { editor, rect, records } = setup();
    const a = rect(0, 0, 10, 10, Math.PI / 4);
    applyGeometry(editor, records(a), 'angle', 90);
    expect(defined(editor.elements.get(a), 'element').rotation).toBeCloseTo(Math.PI / 2);
  });

  test('ignores invalid sizes and locked elements', () => {
    const { editor, rect, records } = setup();
    const a = rect(0, 0, 10, 10);
    applyGeometry(editor, records(a), 'w', 0);
    applyGeometry(editor, records(a), 'w', Number.NaN);
    expect(defined(editor.elements.get(a), 'element').w).toBe(10);

    editor.elements.update(a, { locked: true });
    expect(defined(geometryOf(editor, records(a)), 'geometry').editable.size).toBe(0);
    applyGeometry(editor, records(a), 'x', 50);
    expect(defined(editor.elements.get(a), 'element').x).toBe(0);
  });
});
