import { describe, expect, test } from 'bun:test';
import { asLayerId, createChangeSet, createEditor } from '../src/index.js';

function layersSnapshot(): unknown {
  return {
    format: 'interactive-canvas-document',
    formatVersion: 1,
    id: 'layer-tests',
    records: [
      {
        kind: 'layer',
        id: 'root-layer',
        order: 'a0',
        name: 'Root',
        hidden: false,
        locked: false,
        opacity: 0.5,
      },
      {
        kind: 'layer',
        id: 'child-layer',
        parentId: 'root-layer',
        order: 'a0',
        name: 'Child',
        hidden: true,
        locked: true,
        opacity: 0.5,
      },
      {
        kind: 'layer',
        id: 'next-root',
        order: 'a1',
        name: 'Next root',
        hidden: false,
        locked: false,
        opacity: 1,
      },
    ],
  };
}

describe('read-only layers API', () => {
  test('builds a stable tree and resolves inherited state', () => {
    const editor = createEditor({ document: layersSnapshot() });
    const roots = editor.layers.tree();
    const child = roots[0]?.children[0];
    const backElement = editor.elements.create({
      type: 'core.rectangle',
      layerId: asLayerId('root-layer'),
      x: 0,
      y: 0,
      w: 40,
      h: 40,
      style: { fillStyle: 'solid' },
    });
    const frontElement = editor.elements.create({
      type: 'core.rectangle',
      layerId: asLayerId('next-root'),
      x: 0,
      y: 0,
      w: 40,
      h: 40,
      style: { fillStyle: 'solid' },
    });

    expect(roots.map((node) => String(node.layer.id))).toEqual(['root-layer', 'next-root']);
    expect(roots[0]?.children.map((node) => String(node.layer.id))).toEqual(['child-layer']);
    if (child === undefined) {
      throw new Error('Expected the child layer to be in the layer tree.');
    }

    expect(editor.layers.effective(child.layer.id)).toEqual({
      hidden: true,
      locked: true,
      opacity: 0.25,
    });
    expect(editor.elements.inRenderOrder().map((element) => element.id)).toEqual([
      backElement,
      frontElement,
    ]);
    expect(editor.elements.hitTest({ x: 20, y: 20 }, { tolerance: 0, limit: 2 })).toEqual([
      frontElement,
      backElement,
    ]);

    const changes: string[][] = [];
    editor.layers.subscribe((event) => {
      changes.push(event.ids.map((id) => String(id)));
    });
    const changeSet = createChangeSet('layer-change', { kind: 'remote' }, [
      {
        op: 'patch',
        kind: 'layer',
        id: 'child-layer',
        set: { hidden: false, opacity: 0.25 },
      },
    ]);

    expect(editor.sync.applyChanges(changeSet).status).toBe('applied');
    expect(changes).toEqual([['child-layer']]);
    expect(editor.layers.effective(child.layer.id)).toEqual({
      hidden: false,
      locked: true,
      opacity: 0.125,
    });
    editor.dispose();
  });

  test('rejects deleting a layer that is still referenced', () => {
    const editor = createEditor({ document: layersSnapshot() });
    const id = editor.elements.create({
      type: 'core.rectangle',
      layerId: asLayerId('child-layer'),
      x: 0,
      y: 0,
      w: 10,
      h: 10,
    });
    const before = editor.document.snapshot();
    const changeSet = createChangeSet('delete-referenced-layer', { kind: 'remote' }, [
      { op: 'delete', kind: 'layer', id: 'child-layer' },
    ]);

    expect(editor.sync.applyChanges(changeSet).status).toBe('rejected');
    expect(editor.document.snapshot()).toEqual(before);
    expect(editor.elements.get(id)?.layerId).toBe(asLayerId('child-layer'));
    editor.dispose();
  });
});
