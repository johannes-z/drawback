import { describe, expect, test } from 'bun:test';
import { CapabilityError, type LayerId } from '../src/index.js';
import { key, setupEditor } from './helpers.js';

function stack() {
  const { editor } = setupEditor();
  const ids = [0, 1, 2, 3].map((index) =>
    editor.elements.create({ type: 'core.rectangle', x: index, y: 0, w: 10, h: 10 }),
  );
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

    editor.order.bringForward([a!]);
    expect(order()).toEqual([1, 0, 2, 3]);
    editor.order.bringToFront([a!, b!]);
    expect(order()).toEqual([2, 3, 1, 0]);
    editor.order.sendBackward([d!]);
    expect(order()).toEqual([3, 2, 1, 0]);
    editor.order.sendToBack([a!]);
    expect(order()).toEqual([0, 3, 2, 1]);
    editor.order.place(a!, { after: b! });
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

    editor.selection.set([ids[0]!, elsewhere]);
    key(editor, ']', { ctrl: true, shift: true }, 'BracketRight');
    expect(order()).toEqual([1, 2, 3, 0]);
    expect(
      editor.elements.inRenderOrder({ layerId: other as LayerId }).map((element) => element.id),
    ).toEqual([next, elsewhere]);
    key(editor, '[', { ctrl: true }, 'BracketLeft');
    expect(order()).toEqual([1, 2, 0, 3]);
  });

  test('requires reorder permission', () => {
    const { editor, ids } = stack();
    editor.elements.update(ids[0]!, { permissions: { deny: ['core.reorder'] } });
    expect(() => editor.order.bringToFront([ids[0]!])).toThrow(CapabilityError);
  });
});
