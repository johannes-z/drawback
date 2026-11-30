import { describe, expect, test } from 'bun:test';
import {
  linearWorldPoints,
  type AnyEditor,
  type BindingChangeEvent,
  type ElementId,
  type ElementRecord,
} from '../src/index.js';
import { setupEditor } from './helpers.js';

function scene(editor: AnyEditor) {
  const a = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 40, h: 40 });
  const b = editor.elements.create({ type: 'core.rectangle', x: 200, y: 0, w: 40, h: 40 });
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
  const points = linearWorldPoints(editor.elements.get(id) as ElementRecord);
  return { start: points[0]!, end: points.at(-1)! };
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
    const copied = editor.bindings.get(copyArrow!);
    expect(copied.start?.elementId).toBe(copyA!);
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
        elementId: 'missing' as ElementId,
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
    expect(editor.bindings.candidate({ x: 10, y: 30 })?.binding).toMatchObject({
      elementId: a,
      mode: 'element',
    });
    expect(editor.bindings.candidate({ x: 120, y: 300 })).toBeUndefined();

    editor.bindings.configure({ enabled: false });
    expect(editor.bindings.candidate({ x: 20, y: 20 })).toBeUndefined();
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
