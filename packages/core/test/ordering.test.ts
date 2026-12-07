import { describe, expect, test } from 'bun:test';
import { CapabilityError } from '../src/index.js';
import { baseLayer, key, setupEditor } from './helpers.js';

function stack() {
  const { editor } = setupEditor();
  const create = (index: number) =>
    editor.elements.create({ type: 'core.rectangle', x: index, y: 0, w: 10, h: 10 });
  const ids = [create(0), create(1), create(2), create(3)] as const;
  const order = () =>
    editor.elements
      .inRenderOrder()
      .map((element) => ids.indexOf(element.id))
      .filter((index) => index >= 0);
  return { editor, ids, order };
}

describe('ordering', () => {
  test('moves forward, backward, to front and to back within a layer', () => {
    const { editor, ids, order } = stack();
    const [a, b, , d] = ids;

    editor.order.bringForward([a]);
    expect(order()).toEqual([1, 0, 2, 3]);
    editor.order.bringToFront([a, b]);
    expect(order()).toEqual([2, 3, 1, 0]);
    editor.order.sendBackward([d]);
    expect(order()).toEqual([3, 2, 1, 0]);
    editor.order.sendToBack([a]);
    expect(order()).toEqual([0, 3, 2, 1]);
    editor.order.place(a, { after: b });
    expect(order()).toEqual([3, 2, 1, 0]);
  });

  test('orders group members per layer and runs from shortcuts', () => {
    const { editor, ids, order } = stack();
    const other = editor.layers.create({ name: 'Other' });
    const elsewhere = editor.elements.create({
      type: 'core.rectangle',
      layerId: other,
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });
    const next = editor.elements.create({
      type: 'core.rectangle',
      layerId: other,
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });

    editor.selection.set([ids[0], elsewhere]);
    key(editor, ']', { ctrl: true, shift: true }, 'BracketRight');
    expect(order()).toEqual([1, 2, 3, 0]);
    expect(editor.elements.inRenderOrder({ layerId: other }).map((element) => element.id)).toEqual([
      next,
      elsewhere,
    ]);
    key(editor, '[', { ctrl: true }, 'BracketLeft');
    expect(order()).toEqual([1, 2, 0, 3]);
  });

  test('requires reorder permission', () => {
    const { editor, ids } = stack();
    editor.elements.update(ids[0], { permissions: { deny: ['core.reorder'] } });
    expect(() => editor.order.bringToFront([ids[0]])).toThrow(CapabilityError);
  });

  test('render order stays sorted through random creates, deletes, restacks and layer moves', () => {
    const { editor } = setupEditor();
    const base = baseLayer(editor);
    const other = editor.layers.create({ name: 'Other' });
    let seed = 7;
    const random = (): number => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const pick = () => {
      const all = editor.elements.query();
      return all[Math.floor(random() * all.length)]?.id;
    };
    const expected = () => {
      const ranks = new Map(editor.layers.list().map((layer, index) => [layer.id, index]));
      return [...editor.elements.query()]
        .sort(
          (left, right) =>
            (ranks.get(left.layerId) ?? 0) - (ranks.get(right.layerId) ?? 0) ||
            (left.order < right.order ? -1 : left.order > right.order ? 1 : 0) ||
            (left.id < right.id ? -1 : 1),
        )
        .map((element) => element.id);
    };

    for (let step = 0; step < 300; step += 1) {
      editor.elements.inRenderOrder();
      const roll = random();
      const id = pick();

      if (roll < 0.35 || id === undefined) {
        editor.elements.create({ type: 'core.rectangle', x: step, y: 0, w: 5, h: 5 });
      } else if (roll < 0.5) {
        editor.elements.delete(id);
      } else if (roll < 0.6) {
        editor.order.bringToFront([id]);
      } else if (roll < 0.7) {
        editor.order.sendToBack([id]);
      } else if (roll < 0.8) {
        editor.order.bringForward([id]);
      } else if (roll < 0.9) {
        editor.elements.update(id, { layerId: random() < 0.5 ? base : other });
      } else {
        editor.elements.update(id, { x: random() * 100 });
      }

      expect(editor.elements.inRenderOrder().map((element) => element.id)).toEqual(expected());
    }
  });
});
