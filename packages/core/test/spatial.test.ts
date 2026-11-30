import { describe, expect, test } from 'bun:test';
import { asLayerId, createEditor } from '../src/index.js';

function createIdGenerator(): () => string {
  let next = 0;
  return () => `spatial-${++next}`;
}

describe('spatial queries', () => {
  test('uses shape geometry and returns hit results in reverse render order', () => {
    const editor = createEditor({ idGenerator: createIdGenerator() });
    const rectangle = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      style: { fillStyle: 'solid' },
    });
    const ellipse = editor.elements.create({
      type: 'core.ellipse',
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      style: { fillStyle: 'solid' },
    });
    const diamond = editor.elements.create({
      type: 'core.diamond',
      x: 120,
      y: 0,
      w: 100,
      h: 100,
      style: { fillStyle: 'solid' },
    });

    expect(editor.elements.hitTest({ x: 5, y: 5 }, { tolerance: 0, limit: 10 })).toEqual([
      rectangle,
    ]);
    expect(editor.elements.hitTest({ x: 50, y: 50 }, { tolerance: 0, limit: 10 })).toEqual([
      ellipse,
      rectangle,
    ]);
    expect(editor.elements.hitTest({ x: 121, y: 1 }, { tolerance: 0, limit: 10 })).toEqual([]);
    expect(editor.elements.hitTest({ x: 170, y: 50 }, { tolerance: 0, limit: 10 })).toEqual([
      diamond,
    ]);

    expect(
      editor.elements
        .intersecting(
          { minX: 40, minY: 40, maxX: 60, maxY: 60 },
          { mode: 'intersect', order: 'render' },
        )
        .map((element) => element.id),
    ).toEqual([rectangle, ellipse]);
    expect(
      editor.elements.intersecting({ minX: 40, minY: 40, maxX: 60, maxY: 60 }, { mode: 'contain' }),
    ).toHaveLength(0);

    editor.dispose();
  });

  test('updates index bounds after commits, remote changes, loads, and unknown revival', () => {
    const editor = createEditor({ idGenerator: createIdGenerator() });
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 20,
      h: 20,
      style: { fillStyle: 'solid' },
    });

    editor.elements.update(id, { x: 200 });
    expect(editor.elements.hitTest({ x: 10, y: 10 }, { tolerance: 0 })).toEqual([]);
    expect(editor.elements.hitTest({ x: 210, y: 10 }, { tolerance: 0 })).toEqual([id]);

    const update = {
      format: 'interactive-canvas-changes',
      formatVersion: 1,
      id: 'remote-move',
      origin: { kind: 'remote' },
      ops: [{ op: 'patch', kind: 'element', id, set: { x: 400 } }],
    };

    expect(editor.sync.applyChanges(update).status).toBe('applied');
    expect(editor.elements.hitTest({ x: 410, y: 10 }, { tolerance: 0 })).toEqual([id]);

    editor.document.load({
      ...editor.document.serialize(),
      records: editor.document
        .serialize()
        .records.map((record) =>
          record.kind === 'element' && record.id === id ? { ...record, x: -300 } : record,
        ),
    });
    expect(editor.elements.hitTest({ x: -290, y: 10 }, { tolerance: 0 })).toEqual([id]);
    editor.dispose();
  });

  test('uses effective layer visibility and stable layer render ranks', () => {
    const snapshot: unknown = {
      format: 'interactive-canvas-document',
      formatVersion: 1,
      id: 'layer-scene',
      records: [
        {
          kind: 'layer',
          id: 'root-back',
          order: 'a0',
          name: 'Back',
          hidden: false,
          locked: false,
          opacity: 0.5,
        },
        {
          kind: 'layer',
          id: 'child-hidden',
          parentId: 'root-back',
          order: 'a0',
          name: 'Hidden child',
          hidden: true,
          locked: true,
          opacity: 0.5,
        },
        {
          kind: 'layer',
          id: 'root-front',
          order: 'a1',
          name: 'Front',
          hidden: false,
          locked: false,
          opacity: 1,
        },
      ],
    };
    const editor = createEditor({ document: snapshot, idGenerator: createIdGenerator() });
    const hiddenId = editor.elements.create({
      type: 'core.rectangle',
      layerId: asLayerId('child-hidden'),
      x: 0,
      y: 0,
      w: 40,
      h: 40,
      style: { fillStyle: 'solid' },
    });
    const visibleId = editor.elements.create({
      type: 'core.rectangle',
      layerId: asLayerId('root-front'),
      x: 0,
      y: 0,
      w: 40,
      h: 40,
      style: { fillStyle: 'solid' },
    });

    expect(editor.layers.tree()).toHaveLength(2);
    expect(editor.layers.tree()[0]?.children).toHaveLength(1);
    const hiddenLayer = editor.layers.get(asLayerId('child-hidden'));

    if (hiddenLayer === undefined) {
      throw new Error('Expected the hidden layer to be present.');
    }

    expect(editor.layers.effective(hiddenLayer.id)).toEqual({
      hidden: true,
      locked: true,
      opacity: 0.25,
    });
    expect(editor.elements.query().map((element) => element.id)).toEqual([visibleId]);
    expect(
      editor.elements.inRenderOrder({ includeHidden: true }).map((element) => element.id),
    ).toHaveLength(2);
    expect(editor.elements.bounds(hiddenId)).toBeDefined();
    expect(
      editor.elements
        .intersecting({ minX: 0, minY: 0, maxX: 40, maxY: 40 }, { includeHidden: true })
        .map((element) => element.id),
    ).toContain(hiddenId);
    expect(editor.elements.hitTest({ x: 10, y: 10 }, { tolerance: 0 })).toEqual([visibleId]);
    expect(
      editor.elements.hitTest({ x: 10, y: 10 }, { tolerance: 0, includeHidden: true, limit: 10 }),
    ).toEqual([visibleId, hiddenId]);
    expect(editor.elements.inRenderOrder().map((element) => element.id)).toEqual([visibleId]);

    editor.dispose();
  });
});
