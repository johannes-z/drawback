import { describe, expect, test } from 'bun:test';
import {
  asElementId,
  linearWorldPoints,
  type AnyEditor,
  type BindingChangeEvent,
  type ElementId,
} from '../src/index.js';
import { defined, setupEditor } from './helpers.js';

function scene(editor: AnyEditor) {
  const sharp = { cornerRadius: 0 };
  const a = editor.elements.create({
    type: 'core.rectangle',
    x: 0,
    y: 0,
    w: 40,
    h: 40,
    style: sharp,
  });
  const b = editor.elements.create({
    type: 'core.rectangle',
    x: 200,
    y: 0,
    w: 40,
    h: 40,
    style: sharp,
  });
  const arrow = editor.elements.create({
    type: 'core.arrow',
    x: 60,
    y: 20,
    w: 100,
    h: 0,
    props: {
      points: [
        [0, 0],
        [100, 0],
      ],
    },
  });
  return { a, b, arrow };
}

function ends(editor: AnyEditor, id: ElementId) {
  const points = linearWorldPoints(defined(editor.elements.get(id)));
  return { start: defined(points[0]), end: defined(points.at(-1)) };
}

describe('bindings', () => {
  test('binding snaps endpoints to the target outline and follows moves', () => {
    const { editor } = setupEditor();
    const { a, b, arrow } = scene(editor);

    editor.bindings.bind(arrow, 'start', { elementId: a, mode: 'element', gap: 4 });
    editor.bindings.bind(arrow, 'end', { elementId: b, mode: 'element', gap: 4 });

    expect(ends(editor, arrow).start.x).toBeCloseTo(44, 1);
    expect(ends(editor, arrow).end.x).toBeCloseTo(196, 1);
    expect(editor.bindings.connectorsOf(a)).toEqual([arrow]);
    expect(editor.bindings.isConnector(arrow)).toBe(true);

    editor.transform.move([b], { x: 0, y: 100 });
    const moved = ends(editor, arrow);
    expect(moved.end.y).toBeGreaterThan(90);
    expect(moved.start.x).toBeGreaterThan(40);

    editor.history.undo();
    expect(ends(editor, arrow).end.x).toBeCloseTo(196, 1);
  });

  test('anchor and boundary modes resolve fixed points', () => {
    const { editor } = setupEditor();
    const { a, b, arrow } = scene(editor);

    editor.bindings.bind(arrow, 'start', { elementId: a, mode: 'anchor', anchor: 's', gap: 0 });
    editor.bindings.bind(arrow, 'end', {
      elementId: b,
      mode: 'boundary',
      focus: { x: 0, y: 0.5 },
      gap: 10,
    });

    const resolved = editor.bindings.resolve(arrow);
    expect(resolved?.start.x).toBeCloseTo(20, 6);
    expect(resolved?.start.y).toBeCloseTo(40, 6);
    expect(resolved?.end.x).toBeCloseTo(190, 6);
    expect(resolved?.end.y).toBeCloseTo(20, 6);
    expect(editor.bindings.anchors(a).map((anchor) => anchor.id)).toContain('center');
  });

  test('moving the connector alone detaches it, moving both keeps bindings', () => {
    const { editor } = setupEditor();
    const { a, b, arrow } = scene(editor);
    editor.bindings.bind(arrow, 'start', { elementId: a, mode: 'element', gap: 4 });
    editor.bindings.bind(arrow, 'end', { elementId: b, mode: 'element', gap: 4 });

    editor.transform.move([a, b, arrow], { x: 10, y: 10 });
    expect(editor.bindings.get(arrow).start?.elementId).toBe(a);

    editor.transform.move([arrow], { x: 0, y: 50 });
    expect(editor.bindings.get(arrow)).toEqual({ start: null, end: null });
  });

  test('deleting a target unbinds and emits binding.change', () => {
    const { editor } = setupEditor();
    const { a, arrow } = scene(editor);
    const events: BindingChangeEvent[] = [];
    editor.events.on('binding.change', (event) => events.push(event));

    editor.bindings.bind(arrow, 'start', { elementId: a, mode: 'element', gap: 4 });
    editor.transform.delete([a]);

    expect(editor.bindings.get(arrow).start).toBeNull();
    expect(editor.bindings.connectorsOf(a)).toEqual([]);
    expect(events.map((event) => event.reason)).toEqual(['bind', 'target-deleted']);

    editor.history.undo();
    expect(editor.bindings.get(arrow).start?.elementId).toBe(a);
  });

  test('duplicate remaps bindings to copied targets only', () => {
    const { editor } = setupEditor();
    const { a, b, arrow } = scene(editor);
    editor.bindings.bind(arrow, 'start', { elementId: a, mode: 'element', gap: 4 });
    editor.bindings.bind(arrow, 'end', { elementId: b, mode: 'element', gap: 4 });

    const [copyA, copyArrow] = editor.transform.duplicate([a, arrow]);
    const copied = editor.bindings.get(defined(copyArrow));
    expect(copied.start?.elementId).toBe(copyA);
    expect(copied.end).toBeNull();
  });

  test('rejects invalid targets', () => {
    const { editor } = setupEditor();
    const { a, arrow } = scene(editor);
    const other = editor.elements.create({
      type: 'core.arrow',
      x: 0,
      y: 100,
      w: 10,
      h: 0,
      props: {
        points: [
          [0, 0],
          [10, 0],
        ],
      },
    });

    expect(() =>
      editor.bindings.bind(arrow, 'start', { elementId: arrow, mode: 'element', gap: 0 }),
    ).toThrow();
    expect(() =>
      editor.bindings.bind(arrow, 'start', { elementId: other, mode: 'element', gap: 0 }),
    ).toThrow();
    expect(() =>
      editor.bindings.bind(arrow, 'start', {
        elementId: asElementId('missing'),
        mode: 'element',
        gap: 0,
      }),
    ).toThrow();
    expect(editor.bindings.get(arrow).start).toBeNull();
    expect(editor.bindings.connectorsOf(a)).toEqual([]);
  });

  test('candidate finds bindable targets near the pointer and snaps to anchors', () => {
    const { editor } = setupEditor();
    const { a } = scene(editor);

    expect(editor.bindings.candidate({ x: 20, y: 20 })?.binding).toMatchObject({
      elementId: a,
      mode: 'anchor',
      anchor: 'center',
    });
    expect(editor.bindings.candidate({ x: 10, y: 30 })).toMatchObject({
      binding: { elementId: a, mode: 'boundary', focus: { x: 0.25, y: 0.75 }, gap: 0 },
      point: { x: 10, y: 30 },
    });
    expect(editor.bindings.candidate({ x: 10, y: 48 })?.binding).toMatchObject({
      elementId: a,
      mode: 'element',
    });
    expect(editor.bindings.candidate({ x: 22, y: 20 }, { exact: true })?.point).toEqual({
      x: 22,
      y: 20,
    });
    expect(editor.bindings.candidate({ x: 120, y: 300 })).toBeUndefined();

    editor.bindings.configure({ defaultMode: 'element' });
    expect(editor.bindings.candidate({ x: 10, y: 30 })?.binding.mode).toBe('element');

    editor.bindings.configure({ enabled: false });
    expect(editor.bindings.candidate({ x: 20, y: 20 })).toBeUndefined();
  });

  test('arrows snap to the corners of rectangles, also rounded and rotated ones', () => {
    const { editor } = setupEditor();
    const box = { type: 'core.rectangle', y: 0, w: 100, h: 100 } as const;
    const sharp = editor.elements.create({ ...box, x: 0, style: { cornerRadius: 0 } });
    const round = editor.elements.create({ ...box, x: 300, style: { cornerRadius: 20 } });
    const turned = editor.elements.create({
      ...box,
      x: 600,
      rotation: Math.PI / 2,
      style: { cornerRadius: 0 },
    });
    const { binding, point } = defined(editor.bindings.candidate({ x: 104, y: -3 }));
    expect(binding).toMatchObject({ elementId: sharp, mode: 'anchor', anchor: 'ne' });
    // The gap of 4 leads away from the corner diagonally.
    expect(point.x).toBeCloseTo(100 + 4 * Math.SQRT1_2);
    expect(point.y).toBeCloseTo(-4 * Math.SQRT1_2);

    const { point: corner } = defined(editor.bindings.anchors(round).find(({ id }) => id === 'se'));
    expect(Math.hypot(corner.x - 380, corner.y - 80)).toBeCloseTo(20);
    const { point: rotated } = defined(
      editor.bindings.anchors(turned).find(({ id }) => id === 'nw'),
    );
    expect(rotated.x).toBeCloseTo(700);
    expect(rotated.y).toBeCloseTo(0);
  });

  test('stale connectors are reported and repaired', () => {
    const { editor } = setupEditor();
    const { a, arrow } = scene(editor);
    editor.bindings.bind(arrow, 'start', { elementId: a, mode: 'element', gap: 4 });

    editor.document.load({
      ...editor.document.snapshot(),
      records: editor.document
        .snapshot()
        .records.map((record) => (record.id === a ? { ...record, x: -100 } : record)),
    });
    expect(editor.bindings.stale()).toEqual([arrow]);

    editor.bindings.repair();
    expect(editor.bindings.stale()).toEqual([]);
    expect(ends(editor, arrow).start.x).toBeCloseTo(-56, 1);
  });
});
