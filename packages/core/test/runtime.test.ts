import { describe, expect, test } from 'bun:test';
import { createEditor, type ElementId } from '../src/index.js';

describe('element runtime state', () => {
  test('invalidates views without creating document changes and clears deleted elements', () => {
    const editor = createEditor();
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
    });
    const revision = editor.document.revision;
    const changeCount = editor.sync.changesSince(0).length;
    const invalidations: ElementId[][] = [];
    editor.events.on('element.runtime', (event) => {
      invalidations.push([...event.ids]);
    });
    const runtimeValue = { counter: 1 };

    editor.elements.runtime.set(id, runtimeValue);
    expect(editor.elements.runtime.get(id)).toBe(runtimeValue);
    editor.elements.runtime.invalidate([id]);
    expect(invalidations).toEqual([[id], [id]]);
    expect(editor.document.revision).toBe(revision);
    expect(editor.sync.changesSince(0)).toHaveLength(changeCount);

    editor.elements.delete(id);
    expect(editor.elements.runtime.get(id)).toBeUndefined();
    expect(invalidations).toHaveLength(3);
    editor.dispose();
  });

  test('clears all runtime values when replacing a document', () => {
    const editor = createEditor();
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
    });
    editor.elements.runtime.set(id, { transient: true });

    editor.document.load({
      format: 'interactive-canvas-document',
      formatVersion: 1,
      id: 'replacement',
      records: [
        {
          kind: 'layer',
          id: 'replacement-layer',
          order: 'a0',
          name: 'Layer 1',
          hidden: false,
          locked: false,
          opacity: 1,
        },
      ],
    });

    expect(editor.elements.runtime.get(id)).toBeUndefined();
    editor.dispose();
  });
});
