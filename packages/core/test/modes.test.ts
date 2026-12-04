import { describe, expect, test } from 'bun:test';
import { PermissionDeniedError, type ModeChangeEvent } from '../src/index.js';
import { key, setupEditor } from './helpers.js';

describe('modes', () => {
  test('view mode blocks local mutations and creation tools but not authoritative changes', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    const events: ModeChangeEvent[] = [];
    editor.modes.subscribe((event) => events.push(event));
    editor.tools.activate('core.rectangle');

    editor.modes.set('view');

    expect(editor.tools.active()).toBe('core.hand');
    expect(editor.tools.isAvailable('core.rectangle')).toBe(false);
    expect(editor.tools.isAvailable('core.hand')).toBe(true);
    expect(() => editor.elements.update(id, { x: 5 })).toThrow(PermissionDeniedError);
    expect(editor.permissions.explain('core.move', id).reason).toBe('restricted-by-mode');
    editor.selection.set([id]);
    expect(editor.selection.get()).toEqual([id]);
    key(editor, 'Delete');
    expect(editor.elements.get(id)).toBeDefined();
    expect(editor.selection.handles()).toEqual([]);

    expect(
      editor.sync.applyChanges({
        format: 'interactive-canvas-changes',
        formatVersion: 1,
        id: 'gm',
        origin: { kind: 'remote' },
        ops: [{ op: 'patch', kind: 'element', id, set: { x: 50 } }],
      }).status,
    ).toBe('applied');

    editor.tools.activate('core.laser');
    editor.modes.set('edit');
    expect(editor.tools.active()).toBe('core.rectangle');
    editor.elements.update(id, { x: 5 });
    expect(events.map((event) => event.mode)).toEqual(['view', 'edit']);
  });

  test('view mode keeps canvas settings available to those who may change them', () => {
    const { editor } = setupEditor();
    editor.modes.set('view');

    editor.commands.execute('core.grid.toggle');
    editor.document.setBackground('#f8f9fa');
    expect(editor.grid.visible()).toBe(true);
    expect(editor.document.background()).toBe('#f8f9fa');

    editor.permissions.setDefaults(['core.view']);
    expect(() => editor.document.setBackground('#000000')).toThrow(PermissionDeniedError);
    expect(() => editor.grid.clear()).toThrow(PermissionDeniedError);
  });

  test('supports custom modes, composable restrictions and presentation state', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    editor.modes.register('annotate', { restrict: ['core.delete'] });
    editor.modes.set('annotate');
    expect(() => editor.elements.delete(id)).toThrow(PermissionDeniedError);
    editor.elements.update(id, { x: 1 });

    editor.modes.set('edit');
    const release = editor.modes.restrictions.add('host.cutscene', ['core.move']);
    expect(editor.permissions.can('core.move', id)).toBe(false);
    expect(editor.modes.restricted()).toEqual(['core.move']);
    release();
    expect(editor.permissions.can('core.move', id)).toBe(true);

    editor.modes.setPresentation({ zen: true });
    expect(editor.modes.presentation()).toEqual({ zen: true });
    expect(editor.permissions.can('core.move', id)).toBe(true);
  });
});
