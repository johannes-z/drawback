import { describe, expect, test } from 'bun:test';
import { ValidationError, type LayerActiveEvent, type LayerId } from '../src/index.js';
import { Pointer, setupEditor } from './helpers.js';

describe('layer write API', () => {
  test('creates, renames, reorders, reparents and toggles layers', () => {
    const { editor } = setupEditor();
    const base = editor.layers.list()[0]?.id as LayerId;
    const top = editor.layers.create({ name: 'Top' });
    const bottom = editor.layers.create({ name: 'Bottom', before: base });
    const child = editor.layers.create({ name: 'Child', parentId: top });

    expect(editor.layers.list().map((layer) => layer.name)).toEqual([
      'Bottom',
      'Layer 1',
      'Top',
      'Child',
    ]);
    editor.layers.rename(top, 'Renamed');
    editor.layers.setVisible(top, false);
    editor.layers.setLocked(base, true);
    editor.layers.setOpacity(bottom, 0.5);
    expect(editor.layers.get(top)).toMatchObject({ name: 'Renamed', hidden: true });
    expect(editor.layers.effective(child).hidden).toBe(true);

    editor.layers.move(top, { index: 0 });
    expect(editor.layers.list()[0]?.id).toBe(top);
    expect(() => editor.layers.move(top, { parentId: child })).toThrow(ValidationError);
    editor.layers.move(child, { parentId: null });
    expect(editor.layers.get(child)?.parentId).toBeUndefined();
  });

  test('deletes with explicit strategies and protects the last layer', () => {
    const { editor } = setupEditor();
    const base = editor.layers.list()[0]?.id as LayerId;
    const other = editor.layers.create({ name: 'Other' });
    const sub = editor.layers.create({ name: 'Sub', parentId: other });
    const a = editor.elements.create({
      type: 'core.rectangle',
      layerId: sub,
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });

    expect(() => editor.layers.delete(other)).toThrow(ValidationError);
    editor.layers.delete(other, { elements: 'move', to: base });
    expect(editor.elements.get(a)?.layerId).toBe(base);
    expect(editor.layers.get(sub)).toBeUndefined();
    expect(() => editor.layers.delete(base, { elements: 'delete' })).toThrow(ValidationError);

    const extra = editor.layers.create({ name: 'Extra' });
    editor.elements.create({ type: 'core.rectangle', layerId: extra, x: 0, y: 0, w: 1, h: 1 });
    editor.layers.delete(extra, { elements: 'delete' });
    expect(editor.elements.query()).toHaveLength(1);
  });

  test('duplicates layers with elements and groups', () => {
    const { editor } = setupEditor();
    const source = editor.layers.create({ name: 'Map' });
    const a = editor.elements.create({
      type: 'core.rectangle',
      layerId: source,
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });
    const b = editor.elements.create({
      type: 'core.rectangle',
      layerId: source,
      x: 5,
      y: 0,
      w: 1,
      h: 1,
      refs: [{ elementId: a }],
    });
    const group = editor.groups.group([a, b]);

    const copy = editor.layers.duplicate(source, { withElements: true });
    const copies = editor.elements.query({ layerId: copy });

    expect(editor.layers.get(copy)?.name).toBe('Map copy');
    expect(copies).toHaveLength(2);
    expect(
      copies.every((element) => element.groupId !== undefined && element.groupId !== group),
    ).toBe(true);
    expect(copies.find((element) => element.x === 5)?.refs).toEqual([
      { elementId: copies.find((element) => element.x === 0)?.id ?? '' },
    ]);
  });

  test('duplicating a layer rebinds copied arrows to the copies and keeps aspect locks', () => {
    const { editor } = setupEditor();
    const source = editor.layers.create({ name: 'Map' });
    const target = editor.elements.create({
      type: 'core.rectangle',
      layerId: source,
      x: 0,
      y: 0,
      w: 50,
      h: 50,
      aspectLocked: true,
    });
    const arrow = editor.elements.create({
      type: 'core.arrow',
      layerId: source,
      x: 100,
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
    editor.bindings.bind(arrow, 'start', { elementId: target, mode: 'element', gap: 4 });

    const copy = editor.layers.duplicate(source, { withElements: true });
    const copies = editor.elements.query({ layerId: copy });
    const copiedTarget = copies.find((element) => element.type === 'core.rectangle');
    const copiedArrow = copies.find((element) => element.type === 'core.arrow');

    expect(copiedTarget?.aspectLocked).toBe(true);
    expect(editor.bindings.get(copiedArrow?.id ?? arrow).start?.elementId).toBe(copiedTarget?.id);
    expect(editor.bindings.get(arrow).start?.elementId).toBe(target);
  });

  test('tracks the active layer for new elements and falls back when it becomes ineligible', () => {
    const { editor } = setupEditor();
    const base = editor.layers.list()[0]?.id as LayerId;
    const target = editor.layers.create({ name: 'Target' });
    const events: LayerActiveEvent[] = [];
    editor.events.on('layer.active', (event) => events.push(event));

    editor.layers.setActive(target);
    editor.tools.activate('core.rectangle');
    new Pointer(editor).drag([10, 10], [60, 60]);
    expect(editor.elements.query()[0]?.layerId).toBe(target);

    editor.layers.setLocked(target, true);
    expect(editor.layers.active()).toBe(base);
    editor.layers.setLocked(target, false);
    expect(editor.layers.active()).toBe(target);
    expect(events.map((event) => event.layerId)).toEqual([target, base, target]);
  });

  test('combines layer and element changes in one transaction', () => {
    const { editor } = setupEditor();
    const revision = editor.document.revision;

    editor.transact((transaction) => {
      const layer = transaction.layers.create({ name: 'Batch' });
      transaction.elements.create({
        type: 'core.rectangle',
        layerId: layer,
        x: 0,
        y: 0,
        w: 1,
        h: 1,
      });
    });

    expect(editor.document.revision).toBe(revision + 1);
    expect(editor.history.entries()).toHaveLength(1);
    expect(() =>
      editor.transact((transaction) => {
        const layer = transaction.layers.create({ name: 'Broken' });
        transaction.elements.create({
          type: 'core.rectangle',
          layerId: layer,
          x: 0,
          y: 0,
          w: 1,
          h: 1,
        });
        transaction.layers.delete(layer);
      }),
    ).toThrow();
    expect(editor.layers.list().map((layer) => layer.name)).not.toContain('Broken');
  });
});
