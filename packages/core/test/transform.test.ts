import { describe, expect, test } from 'bun:test';
import { object } from 'valibot';
import {
  CapabilityError,
  asElementId,
  defineElement,
  type ElementId,
  type ElementRecord,
  type ResizeHandle,
} from '../src/index.js';
import { elementOrientedBox, handlePosition, resizeElement } from '../src/transform/math.js';
import { setupEditor } from './helpers.js';

const pinElement = defineElement({
  type: 'test.pin',
  version: 1,
  schema: object({}),
  defaults: () => ({}),
  capabilities: () => ({ rotate: false, resize: 'none' }),
});

function record(overrides: Partial<ElementRecord> = {}): ElementRecord {
  return {
    kind: 'element',
    id: asElementId('a'),
    type: 'core.rectangle',
    typeVersion: 1,
    layerId: 'layer' as ElementRecord['layerId'],
    order: 'a0' as ElementRecord['order'],
    x: 10,
    y: 20,
    w: 100,
    h: 50,
    rotation: 0,
    flipX: false,
    flipY: false,
    hidden: false,
    locked: false,
    opacity: 1,
    props: {},
    ...overrides,
  };
}

function opposite(handle: ResizeHandle): ResizeHandle {
  const map: Record<ResizeHandle, ResizeHandle> = {
    n: 's',
    s: 'n',
    e: 'w',
    w: 'e',
    ne: 'sw',
    sw: 'ne',
    nw: 'se',
    se: 'nw',
  };
  return map[handle];
}

describe('resize math', () => {
  const handles: ResizeHandle[] = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];

  for (const rotation of [0, Math.PI / 6, Math.PI / 2, 2.5]) {
    for (const handle of handles) {
      test(`keeps the opposite anchor fixed for ${handle} at rotation ${rotation.toFixed(2)}`, () => {
        const element = record({ rotation });
        const box = elementOrientedBox(element);
        const anchor = handlePosition(box, opposite(handle));
        const target = handlePosition(box, handle);
        const pointer = { x: target.x + 13, y: target.y - 7 };
        const patch = resizeElement(element, handle, pointer);
        const resized: ElementRecord = {
          ...element,
          x: patch.x ?? element.x,
          y: patch.y ?? element.y,
          w: patch.w ?? element.w,
          h: patch.h ?? element.h,
          flipX: patch.flipX ?? element.flipX,
          flipY: patch.flipY ?? element.flipY,
        };
        const nextAnchor = handlePosition(elementOrientedBox(resized), opposite(handle));

        expect(nextAnchor.x).toBeCloseTo(anchor.x, 6);
        expect(nextAnchor.y).toBeCloseTo(anchor.y, 6);
      });
    }
  }

  test('keeps the aspect ratio, resizes from the center and flips past the anchor', () => {
    const element = record();
    const aspect = resizeElement(element, 'se', { x: 310, y: 80 }, { keepAspect: true });
    expect((aspect.w ?? 0) / (aspect.h ?? 1)).toBeCloseTo(2, 6);

    const centered = resizeElement(element, 'e', { x: 160 + 20, y: 45 }, { fromCenter: true });
    expect(centered.w).toBeCloseTo(240, 6);
    expect((centered.x ?? 0) + (centered.w ?? 0) / 2).toBeCloseTo(60, 6);

    const flipped = resizeElement(element, 'e', { x: -40, y: 45 });
    expect(flipped.flipX).toBe(true);
    expect(flipped.w).toBeCloseTo(50, 6);
    expect(flipped.x).toBeCloseTo(-40, 6);
  });
});

describe('editor.transform', () => {
  test('moves, rotates, flips, aligns and distributes with one transaction each', () => {
    const { editor } = setupEditor();
    const a = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    const b = editor.elements.create({ type: 'core.rectangle', x: 50, y: 30, w: 10, h: 20 });
    const c = editor.elements.create({ type: 'core.rectangle', x: 70, y: 60, w: 10, h: 10 });
    const before = editor.document.revision;

    editor.transform.move([a, b], { x: 5, y: -5 });
    expect(editor.document.revision).toBe(before + 1);
    expect(editor.elements.get(a)?.x).toBe(5);

    editor.transform.align([a, b, c], 'left');
    expect([a, b, c].map((id) => editor.elements.get(id)?.x)).toEqual([5, 5, 5]);

    editor.transform.distribute([a, b, c], 'vertical');
    const ys = [a, b, c].map((id) => editor.elements.bounds(id));
    const gap1 = (ys[1]?.minY ?? 0) - (ys[0]?.maxY ?? 0);
    const gap2 = (ys[2]?.minY ?? 0) - (ys[1]?.maxY ?? 0);
    expect(gap1).toBeCloseTo(gap2, 6);

    editor.transform.rotate([a], Math.PI / 2);
    expect(editor.elements.get(a)?.rotation).toBeCloseTo(Math.PI / 2, 9);

    editor.transform.flip([a], 'horizontal');
    expect(editor.elements.get(a)?.flipX).toBe(true);
    expect(editor.elements.get(a)?.rotation).toBeCloseTo((3 * Math.PI) / 2, 9);
  });

  test('resizes multiple elements proportionally', () => {
    const { editor } = setupEditor();
    const a = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    const b = editor.elements.create({ type: 'core.rectangle', x: 90, y: 40, w: 10, h: 10 });

    editor.transform.resize([a, b], { handle: 'se', to: { x: 200, y: 100 } });

    expect(editor.elements.get(b)).toMatchObject({ x: 180, y: 80, w: 20, h: 20 });
    expect(editor.elements.get(a)).toMatchObject({ x: 0, y: 0, w: 20, h: 20 });
  });

  test('duplicates above the source and remaps internal references', () => {
    const { editor } = setupEditor();
    const a = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    const b = editor.elements.create({
      type: 'core.rectangle',
      x: 20,
      y: 0,
      w: 10,
      h: 10,
      refs: [{ elementId: a }, 'external'],
    });
    const top = editor.elements.create({ type: 'core.rectangle', x: 40, y: 0, w: 10, h: 10 });

    const [copyA, copyB] = editor.transform.duplicate([a, b]);

    expect(editor.elements.get(copyB ?? asElementId('x'))?.refs).toEqual([
      { elementId: copyA ?? '' },
      'external',
    ]);
    expect(editor.elements.get(copyA ?? asElementId('x'))?.x).toBe(10);
    const order = editor.elements.inRenderOrder().map((element) => element.id);
    const expected = [a, copyA, b, copyB, top].filter((id): id is ElementId => id !== undefined);
    expect(expected).toHaveLength(5);
    expect(order).toEqual(expected);
  });

  test('enforces capabilities and locks', () => {
    const { editor } = setupEditor({ elements: [pinElement] });
    const pin = editor.elements.create({ type: 'test.pin', x: 0, y: 0, w: 10, h: 10 });
    const locked = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      locked: true,
    });
    const free = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });

    expect(() => editor.transform.rotate([pin], 1)).toThrow(CapabilityError);
    expect(() => editor.transform.move([locked], { x: 1, y: 1 })).toThrow(CapabilityError);
    expect(() => editor.transform.move([locked, free], { x: 1, y: 1 }, { partial: false })).toThrow(
      CapabilityError,
    );

    editor.transform.move([pin, locked, free], { x: 1, y: 1 });
    expect(editor.elements.get(locked)?.x).toBe(0);
    expect(editor.elements.get(free)?.x).toBe(1);
    expect(editor.elements.capabilities(pin)).toMatchObject({ rotate: false, resize: 'none' });
  });
});
