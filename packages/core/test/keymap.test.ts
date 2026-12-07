import { describe, expect, test } from 'bun:test';
import { createEditor, defineCommand } from '../src/index.js';
import { key, setupEditor } from './helpers.js';

describe('keymap and commands', () => {
  test('maps Mod to Meta on macOS and Ctrl elsewhere', () => {
    const mac = createEditor({ platform: 'mac' });
    const linux = createEditor({ platform: 'linux' });
    const calls: string[] = [];

    for (const [name, editor] of [
      ['mac', mac],
      ['linux', linux],
    ] as const) {
      editor.commands.register(defineCommand({ id: 'test.save', run: () => calls.push(name) }));
      editor.input.keymap.bind('Mod+S', 'test.save');
    }

    key(mac, 's', { ctrl: true });
    key(mac, 's', { meta: true });
    key(linux, 's', { meta: true });
    key(linux, 's', { ctrl: true });

    expect(calls).toEqual(['mac', 'linux']);
  });

  test('falls back to the physical key for non-Latin layouts and shifted digits', () => {
    const { editor } = setupEditor();

    expect(key(editor, 'к', {}, 'KeyR').handled).toBe(true);
    expect(editor.tools.active()).toBe('core.rectangle');
    expect(key(editor, '!', { shift: true }, 'Digit1').handled).toBe(true);
  });

  test('reaches punctuation shortcuts by physical key where the character needs Shift', () => {
    const { editor } = setupEditor();
    const calls: string[] = [];
    editor.commands.register({ id: 'test.slash', run: () => calls.push('slash') });
    editor.input.keymap.bind('Alt+/', 'test.slash');

    // German keyboards have "-" on the key that is "/" on US ones.
    key(editor, '-', { alt: true }, 'Slash');

    expect(calls).toEqual(['slash']);
  });

  test('zooms with Mod++ and restacks with arrows where "+" is on the "]" key', () => {
    const { editor } = setupEditor();
    const bottom = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    const top = editor.elements.create({ type: 'core.rectangle', x: 1, y: 0, w: 10, h: 10 });
    const order = () => editor.elements.inRenderOrder().map((element) => element.id);
    editor.selection.set([bottom]);

    const zoom = editor.viewport.get().zoom;
    key(editor, '+', { ctrl: true }, 'BracketRight');
    expect(editor.viewport.get().zoom).toBeGreaterThan(zoom);
    expect(order()).toEqual([bottom, top]);

    key(editor, 'ArrowUp', { ctrl: true }, 'ArrowUp');
    expect(order()).toEqual([top, bottom]);
    key(editor, 'ArrowDown', { ctrl: true }, 'ArrowDown');
    expect(order()).toEqual([bottom, top]);
  });

  test('prefers the produced character over the physical key', () => {
    const { editor } = setupEditor();

    key(editor, 'o', {}, 'KeyR');

    expect(editor.tools.active()).toBe('core.ellipse');
  });

  test('supports rebinding, unbinding, when predicates, disabling and conflicts', () => {
    const { editor } = setupEditor();
    const calls: string[] = [];
    editor.commands.register({ id: 'test.one', run: () => calls.push('one') });
    editor.commands.register({ id: 'test.two', run: () => calls.push('two') });
    editor.input.keymap.bind('Alt+K', 'test.one');
    editor.input.keymap.bind('Alt+K', 'test.two');
    expect(editor.input.keymap.conflicts()).toEqual([
      { shortcut: 'Alt+K', commandIds: ['test.one', 'test.two'] },
    ]);

    editor.input.keymap.unbind('test.one');
    editor.input.keymap.bind('Alt+J', 'test.one', { when: () => false });
    key(editor, 'k', { alt: true });
    key(editor, 'j', { alt: true });
    editor.input.setEnabled({ shortcuts: false });
    key(editor, 'k', { alt: true });

    expect(calls).toEqual(['two']);
    expect(editor.input.keymap.conflicts()).toEqual([]);
  });

  test('ignores repeated keys unless the binding allows repeat', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    editor.selection.set([id]);

    editor.input.dispatch({ type: 'keydown', key: 'ArrowRight', repeat: true });
    editor.input.dispatch({ type: 'keydown', key: 'd', modifiers: { ctrl: true }, repeat: true });

    expect(editor.elements.get(id)?.x).toBe(1);
    expect(editor.elements.query()).toHaveLength(1);
  });

  test('runs the default editing shortcuts', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });

    key(editor, 'a', { ctrl: true });
    key(editor, 'ArrowRight', { shift: true });
    key(editor, 'H', { shift: true });
    expect(editor.elements.get(id)).toMatchObject({ x: 5, flipX: true });

    key(editor, 'd', { ctrl: true });
    expect(editor.elements.query()).toHaveLength(2);
    key(editor, 'Delete');
    expect(editor.elements.query()).toHaveLength(1);
    key(editor, 'z', { ctrl: true });
    expect(editor.elements.query()).toHaveLength(2);
    key(editor, 'y', { ctrl: true });
    expect(editor.elements.query()).toHaveLength(1);
    expect(editor.commands.list().some((command) => command.id === 'core.zoomToSelection')).toBe(
      true,
    );
  });
});
