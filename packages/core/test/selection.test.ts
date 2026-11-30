import { describe, expect, test } from 'bun:test';
import { NotFoundError, asElementId, type SelectionChangeEvent } from '../src/index.js';
import { Pointer, setupEditor } from './helpers.js';

describe('selection', () => {
  test('supports set/add/remove/toggle/selectAll/clear and emits changes', () => {
    const { editor } = setupEditor();
    const a = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    const b = editor.elements.create({ type: 'core.rectangle', x: 20, y: 0, w: 10, h: 10 });
    const locked = editor.elements.create({
      type: 'core.rectangle',
      x: 40,
      y: 0,
      w: 10,
      h: 10,
      locked: true,
    });
    const events: SelectionChangeEvent[] = [];
    editor.selection.subscribe((event) => events.push(event));

    editor.selection.set([a]);
    editor.selection.add([b]);
    editor.selection.toggle([a]);
    expect(editor.selection.get()).toEqual([b]);
    editor.selection.selectAll();
    expect(editor.selection.get()).toEqual([a, b]);
    editor.selection.set([locked]);
    expect(editor.selection.get()).toEqual([locked]);
    editor.selection.clear();
    expect(events).toHaveLength(6);
    expect(() => editor.selection.set([asElementId('missing')])).toThrow(NotFoundError);
  });

  test('prunes deleted and hidden elements after commits', () => {
    const { editor } = setupEditor();
    const a = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    const b = editor.elements.create({ type: 'core.rectangle', x: 20, y: 0, w: 10, h: 10 });
    editor.selection.set([a, b]);
    const order: string[] = [];
    editor.events.on('document.change', () => order.push('document'));
    editor.events.on('selection.change', () => order.push('selection'));

    editor.elements.update(b, { hidden: true });
    editor.sync.applyChanges(
      {
        format: 'interactive-canvas-changes',
        formatVersion: 1,
        id: 'remote-delete',
        origin: { kind: 'remote' },
        ops: [{ op: 'delete', kind: 'element', id: a }],
      },
      { origin: { kind: 'remote' } },
    );

    expect(editor.selection.get()).toEqual([]);
    expect(order).toEqual(['document', 'selection', 'document', 'selection']);
  });

  test('exposes outlines and capability-aware handles', () => {
    const { editor } = setupEditor();
    const a = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 100, h: 50 });
    const b = editor.elements.create({ type: 'core.rectangle', x: 200, y: 0, w: 100, h: 50 });

    editor.selection.set([a]);
    expect(editor.selection.handles().map((handle) => handle.id)).toEqual([
      'nw',
      'n',
      'ne',
      'e',
      'se',
      's',
      'sw',
      'w',
      'rotate',
    ]);
    editor.selection.set([a, b]);
    expect(editor.selection.handles().map((handle) => handle.id)).toEqual([
      'nw',
      'ne',
      'se',
      'sw',
      'rotate',
    ]);
    expect(editor.selection.outline()).toMatchObject({ width: 300, height: 50, rotation: 0 });
  });

  test('handles sit on a padded outline; sides resize along their whole length', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 100, y: 100, w: 100, h: 50 });
    const pointer = new Pointer(editor);
    editor.selection.set([id]);
    const handles = editor.selection.handles();
    const byId = (key: string) => handles.find((handle) => handle.id === key);

    // 4 screen px of padding at zoom 1; the outline itself stays on the shape.
    expect(editor.selection.options().padding).toBe(4);
    expect(byId('nw')?.position).toEqual({ x: 96, y: 96 });
    expect(byId('nw')?.span).toBeUndefined();
    expect(byId('e')?.span).toEqual([
      { x: 204, y: 96 },
      { x: 204, y: 154 },
    ]);
    expect(editor.selection.outline()).toMatchObject({ width: 100, height: 50 });

    // Grabbing the padded corner knob does not make the shape jump by the padding.
    pointer.drag([96, 96], [86, 96]);
    expect(editor.elements.get(id)).toMatchObject({ x: 90, y: 100, w: 110, h: 50 });

    // The right side resizes from anywhere along it, not only from its midpoint.
    pointer.wait(1_000);
    pointer.drag([203, 140], [223, 120]);
    expect(editor.elements.get(id)).toMatchObject({ x: 90, y: 100, w: 130, h: 50 });

    // Inside the shape, away from the sides, a drag still moves it.
    pointer.wait(1_000);
    pointer.drag([150, 125], [160, 125]);
    expect(editor.elements.get(id)).toMatchObject({ x: 100, w: 130 });
  });

  test('selection tool: click, shift-click, empty click and marquee', () => {
    const { editor } = setupEditor();
    const filled = { fillStyle: 'solid' };
    const a = editor.elements.create({
      type: 'core.rectangle',
      x: 100,
      y: 100,
      w: 50,
      h: 50,
      style: filled,
    });
    const b = editor.elements.create({
      type: 'core.rectangle',
      x: 300,
      y: 100,
      w: 50,
      h: 50,
      style: filled,
    });
    const hollow = editor.elements.create({
      type: 'core.rectangle',
      x: 500,
      y: 100,
      w: 100,
      h: 100,
    });
    editor.elements.create({
      type: 'core.rectangle',
      x: 700,
      y: 100,
      w: 50,
      h: 50,
      style: filled,
      locked: true,
    });
    const pointer = new Pointer(editor);

    pointer.click(120, 120);
    expect(editor.selection.get()).toEqual([a]);
    pointer.wait(1_000);
    pointer.click(320, 120, { shift: true });
    expect(editor.selection.get()).toEqual([a, b]);
    pointer.wait(1_000);
    pointer.click(320, 120, { shift: true });
    expect(editor.selection.get()).toEqual([a]);
    pointer.wait(1_000);
    pointer.click(550, 150);
    expect(editor.selection.get()).toEqual([]);
    pointer.wait(1_000);
    pointer.click(501, 150);
    expect(editor.selection.get()).toEqual([hollow]);
    pointer.wait(1_000);
    pointer.click(720, 120);
    expect(editor.selection.get()).toEqual([]);
    pointer.wait(1_000);
    pointer.drag([50, 50], [400, 200]);
    expect(editor.selection.get()).toEqual([a, b]);
    expect(editor.interactions.marquee()).toBeUndefined();
  });
});
