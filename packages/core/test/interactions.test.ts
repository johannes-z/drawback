import { describe, expect, test } from 'bun:test';
import type { InteractionPreviewEvent } from '../src/index.js';
import { Pointer, setupEditor } from './helpers.js';

describe('interactions', () => {
  test('previews never change the document and are throttled per frame', () => {
    const { editor, scheduler } = setupEditor();
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      style: { fillStyle: 'solid' },
    });
    const revision = editor.document.revision;
    const changes = editor.sync.changesSince(0).length;
    const snapshot = JSON.stringify(editor.document.serialize());
    const previews: InteractionPreviewEvent[] = [];
    editor.events.on('interaction.preview', (event) => previews.push(event));
    const pointer = new Pointer(editor);

    pointer.down(50, 50);

    for (let step = 1; step <= 10; step += 1) {
      pointer.move(50 + step * 10, 50);
    }

    expect(editor.interactions.preview(id)?.x).toBe(100);
    expect(editor.elements.get(id)?.x).toBe(0);
    expect(editor.document.revision).toBe(revision);
    expect(editor.sync.changesSince(0)).toHaveLength(changes);
    expect(JSON.stringify(editor.document.serialize())).toBe(snapshot);
    expect(previews).toHaveLength(0);
    scheduler.advance();
    expect(previews).toHaveLength(1);
    expect(previews[0]?.patches[id]).toEqual({ x: 100, y: 0 });

    pointer.up(150, 50);
    expect(previews.at(-1)?.done).toBe(true);
    expect(editor.elements.get(id)?.x).toBe(100);
    expect(editor.document.revision).toBe(revision + 1);
  });

  test('drops previews of elements deleted remotely during a drag', () => {
    const { editor } = setupEditor();
    const filled = { fillStyle: 'solid' };
    const a = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      style: filled,
    });
    const b = editor.elements.create({
      type: 'core.rectangle',
      x: 200,
      y: 0,
      w: 100,
      h: 100,
      style: filled,
    });
    editor.selection.set([a, b]);
    const pointer = new Pointer(editor);

    pointer.down(50, 50);
    pointer.move(80, 50);
    editor.sync.applyChanges(
      {
        format: 'interactive-canvas-changes',
        formatVersion: 1,
        id: 'remote-delete',
        origin: { kind: 'remote' },
        ops: [{ op: 'delete', kind: 'element', id: b }],
      },
      { origin: { kind: 'remote' } },
    );
    expect(editor.interactions.preview(b)).toBeUndefined();
    pointer.move(90, 50);
    pointer.up(90, 50);

    expect(editor.elements.get(a)?.x).toBe(40);
    expect(editor.elements.get(b)).toBeUndefined();
  });

  test('exposes the marquee while dragging and supports programmatic gestures', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    pointer.down(10, 10);
    pointer.move(100, 80);
    expect(editor.interactions.marquee()).toEqual({ minX: 10, minY: 10, maxX: 100, maxY: 80 });
    pointer.up(100, 80);

    const gesture = editor.interactions.begin({ kind: 'custom' });
    const created = gesture.previewCreate({
      id: 'manual' as Parameters<typeof editor.elements.get>[0],
      type: 'core.ellipse',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
    });
    expect(editor.interactions.previewed().map((record) => record.id)).toEqual([created.id]);
    gesture.commit({ label: 'Manual' });
    expect(editor.elements.get(created.id)?.type).toBe('core.ellipse');
    expect(editor.history.entries().at(-1)?.label).toBe('Manual');
  });
});
