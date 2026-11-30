import { describe, expect, test } from 'bun:test';
import { createEditor, type HistoryConflictEvent } from '../src/index.js';
import { Pointer, ManualScheduler, idGenerator, setupEditor } from './helpers.js';

describe('history', () => {
  test('records local changes, skips remote ones and keeps remotely modified creations', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    editor.elements.update(id, { x: 5 });
    editor.sync.applyChanges(
      {
        format: 'interactive-canvas-changes',
        formatVersion: 1,
        id: 'remote-1',
        origin: { kind: 'remote' },
        ops: [{ op: 'patch', kind: 'element', id, set: { y: 7 } }],
      },
      { origin: { kind: 'remote' } },
    );

    expect(editor.history.entries()).toHaveLength(2);
    editor.history.undo();
    expect(editor.elements.get(id)).toMatchObject({ x: 0, y: 7 });
    editor.history.undo();
    expect(editor.elements.get(id)).toMatchObject({ x: 0, y: 7 });
    editor.history.redo();
    editor.history.redo();
    expect(editor.elements.get(id)).toMatchObject({ x: 5, y: 7 });
  });

  test('never overwrites fields changed remotely and reports conflicts', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    editor.elements.update(id, { x: 5, w: 20 });
    editor.sync.applyChanges(
      {
        format: 'interactive-canvas-changes',
        formatVersion: 1,
        id: 'remote-x',
        origin: { kind: 'remote' },
        ops: [{ op: 'patch', kind: 'element', id, set: { x: 99 } }],
      },
      { origin: { kind: 'remote' } },
    );
    const conflicts: HistoryConflictEvent[] = [];
    editor.history.subscribe(() => undefined);
    editor.events.on('history.conflict', (event) => conflicts.push(event));

    editor.history.undo();

    expect(editor.elements.get(id)).toMatchObject({ x: 99, w: 10 });
    expect(conflicts[0]?.skipped).toEqual([`element:${id}.x`]);
  });

  test('merges nudges with the same merge key inside the merge window', () => {
    const scheduler = new ManualScheduler();
    const editor = createEditor({ frameScheduler: scheduler, idGenerator: idGenerator('m') });
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    editor.selection.set([id]);

    for (let index = 0; index < 5; index += 1) {
      editor.commands.execute('core.nudge', { x: 1, y: 0 });
      scheduler.advance(100);
    }

    expect(editor.elements.get(id)?.x).toBe(5);
    expect(editor.history.entries()).toHaveLength(2);
    editor.history.undo();
    expect(editor.elements.get(id)?.x).toBe(0);

    scheduler.advance(5_000);
    editor.commands.execute('core.nudge', { x: 1, y: 0 });
    scheduler.advance(5_000);
    editor.commands.execute('core.nudge', { x: 1, y: 0 });
    expect(editor.history.entries()).toHaveLength(3);
  });

  test('records one entry per gesture and restores selection on undo', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 100,
      y: 100,
      w: 100,
      h: 100,
      style: { fillStyle: 'solid' },
    });
    const pointer = new Pointer(editor);
    pointer.drag([150, 150], [300, 300]);
    pointer.wait(1_000);

    expect(editor.history.entries()).toHaveLength(2);
    editor.selection.clear();
    editor.history.undo();
    expect(editor.elements.get(id)?.x).toBe(100);
    expect(editor.selection.get()).toEqual([id]);

    editor.commands.execute('core.selectAll');
    editor.commands.execute('core.delete');
    expect(editor.elements.get(id)).toBeUndefined();
    editor.history.undo();
    expect(editor.elements.get(id)).toBeDefined();
    expect(editor.selection.get()).toEqual([id]);
  });

  test('history change sets synchronize to another editor', () => {
    const source = setupEditor().editor;
    const target = createEditor({ idGenerator: idGenerator('target') });
    target.document.load(source.document.serialize());
    source.document.onChange((changeSet) => {
      target.sync.applyChanges(JSON.parse(JSON.stringify(changeSet)), {
        origin: { kind: 'remote' },
      });
    });

    const id = source.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 1, h: 1 });
    source.elements.update(id, { x: 3 });
    source.history.undo();

    expect(target.elements.get(id)?.x).toBe(0);
    expect(target.history.canUndo()).toBe(false);
  });

  test('respects limits, clears on load and supports explicit skip', () => {
    const { editor } = setupEditor();
    editor.history.setLimit(2);

    for (let index = 0; index < 4; index += 1) {
      editor.elements.create({ type: 'core.rectangle', x: index, y: 0, w: 1, h: 1 });
    }

    expect(editor.history.entries()).toHaveLength(2);
    editor.transact(
      (transaction) =>
        transaction.elements.create({ type: 'core.rectangle', x: 9, y: 9, w: 1, h: 1 }),
      { history: 'skip' },
    );
    expect(editor.history.entries()).toHaveLength(2);

    editor.document.load(editor.document.serialize(), { keepHistory: true });
    expect(editor.history.entries()).toHaveLength(2);
    editor.document.load(editor.document.serialize());
    expect(editor.history.canUndo()).toBe(false);
  });
});
