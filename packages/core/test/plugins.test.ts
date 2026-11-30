import { describe, expect, test } from 'bun:test';
import { object, string } from 'valibot';
import { createEditor, defineElement, definePlugin, defineTool } from '../src/index.js';

const note = defineElement({
  type: 'example.note',
  version: 1,
  schema: object({ text: string() }),
  defaults: () => ({ text: '' }),
});

const plugin = definePlugin({
  id: 'example.notes',
  elements: [note],
  tools: [defineTool({ id: 'example.note-tool', label: 'Note' })],
  commands: [{ id: 'example.clear-notes', run: () => undefined }],
  keymap: [{ shortcut: 'Shift+N', command: 'example.clear-notes' }],
  capabilities: [{ id: 'example.notes.edit' }],
  setup: (editor) => {
    editor.overlays.add({ id: 'example.badge', kind: 'example.badge', space: 'screen', data: {} });
    return () => editor.overlays.remove('example.badge');
  },
});

describe('plugins', () => {
  test('installs every part and removes it again as a unit', () => {
    const editor = createEditor();
    const events: string[] = [];
    editor.events.on('plugin.change', (event) => events.push(`${event.change}:${event.id}`));
    const uninstall = editor.plugins.install(plugin);

    expect(editor.plugins.has('example.notes')).toBe(true);
    expect(editor.elements.definitionOf('example.note')).toBeDefined();
    expect(editor.tools.has('example.note-tool')).toBe(true);
    expect(editor.commands.has('example.clear-notes')).toBe(true);
    expect(editor.commands.shortcutsFor('example.clear-notes')).toEqual(['Shift+N']);
    expect(editor.overlays.get('example.badge')).toBeDefined();

    uninstall();
    expect(editor.plugins.list()).toEqual([]);
    expect(editor.elements.definitionOf('example.note')).toBeUndefined();
    expect(editor.tools.has('example.note-tool')).toBe(false);
    expect(editor.commands.has('example.clear-notes')).toBe(false);
    expect(editor.commands.shortcutsFor('example.clear-notes')).toEqual([]);
    expect(editor.overlays.get('example.badge')).toBeUndefined();
    expect(events).toEqual(['install:example.notes', 'uninstall:example.notes']);
  });

  test('rolls back a failed install and rejects duplicate ids', () => {
    const editor = createEditor({ plugins: [plugin] });
    expect(() => editor.plugins.install(plugin)).toThrow();
    const broken = definePlugin({
      id: 'example.broken',
      tools: [defineTool({ id: 'example.broken-tool', label: 'Broken' })],
      setup: () => {
        throw new Error('boom');
      },
    });
    expect(() => editor.plugins.install(broken)).toThrow('boom');
    expect(editor.tools.has('example.broken-tool')).toBe(false);
    expect(editor.plugins.has('example.broken')).toBe(false);
  });

  test('plugin ids are namespaced', () => {
    expect(() => definePlugin({ id: 'notes' })).toThrow();
  });
});
