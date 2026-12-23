import { describe, expect, test } from 'bun:test';
import { object } from 'valibot';
import {
  DEFAULT_GRID,
  PermissionDeniedError,
  ValidationError,
  asElementId,
  asLayerId,
  defineElement,
  validateGrid,
} from '../src/index.js';
import { idGenerator, setupEditor } from './helpers.js';

describe('events.onAny', () => {
  test('receives every event after specific listeners and stops on unsubscribe', () => {
    const { editor } = setupEditor();
    const order: string[] = [];
    editor.events.on('selection.change', () => order.push('specific'));
    const stop = editor.events.onAny((name) => order.push(`any:${name}`));
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    editor.selection.set([id]);
    expect(order).toContain('any:document.change');
    expect(order.indexOf('specific')).toBeLessThan(order.indexOf('any:selection.change'));
    expect(order).not.toContain('any:element.create');
    stop();
    const count = order.length;
    editor.selection.clear();
    expect(order.length).toBe(count + 1);
  });

  test('a throwing any-listener is reported, not propagated', () => {
    const { editor } = setupEditor();
    const errors: string[] = [];
    editor.events.onError((event) => errors.push(event.context));
    editor.events.onAny(() => {
      throw new Error('boom');
    });
    editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    expect(errors).toContain('any-event listener');
  });
});

describe('elements.describe', () => {
  test('uses name, definition hint, text and built-in labels', () => {
    const token = defineElement({
      type: 'example.token-piece',
      version: 1,
      schema: object({}),
      defaults: () => ({}),
      describe: () => ({ label: 'Token', icon: 'token' }),
    });
    const plain = defineElement({
      type: 'example.counter-card',
      version: 1,
      schema: object({}),
      defaults: () => ({}),
    });
    const { editor } = setupEditor({ elements: [token, plain] });
    const rect = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    const named = editor.elements.create({
      type: 'core.ellipse',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      name: 'Moon',
    });
    const text = editor.text.create({ text: 'Hello\nworld', x: 0, y: 0 });
    const custom = editor.elements.create({ type: 'example.token-piece', x: 0, y: 0, w: 1, h: 1 });
    const derived = editor.elements.create({
      type: 'example.counter-card',
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });
    expect(editor.elements.describe(rect)).toEqual({ label: 'Rectangle', icon: 'rectangle' });
    expect(editor.elements.describe(named)?.label).toBe('Moon');
    expect(editor.elements.describe(text)).toEqual({ label: 'Hello', icon: 'text' });
    expect(editor.elements.describe(custom)).toEqual({ label: 'Token', icon: 'token' });
    expect(editor.elements.describe(derived)).toEqual({ label: 'Counter card', icon: 'element' });
    expect(editor.elements.describe(asElementId('missing'))).toBeUndefined();
  });

  test('a throwing describe hook is reported and falls back to the type label', () => {
    const broken = defineElement({
      type: 'example.broken-card',
      version: 1,
      schema: object({}),
      defaults: () => ({}),
      describe: () => {
        throw new Error('boom');
      },
    });
    const { editor } = setupEditor({ elements: [broken] });
    const errors: string[] = [];
    editor.events.onError((event) => errors.push(event.context));
    const id = editor.elements.create({ type: 'example.broken-card', x: 0, y: 0, w: 1, h: 1 });
    expect(editor.elements.describe(id)).toEqual({ label: 'Broken card', icon: 'element' });
    expect(errors).toEqual(['describe:example.broken-card']);
  });
});

describe('UI commands', () => {
  test('execute returns a promise that settles when an async command finishes', async () => {
    const { editor } = setupEditor();
    const order: string[] = [];
    editor.commands.register({
      id: 'example.slow',
      run: async () => {
        await Promise.resolve();
        order.push('done');
      },
    });
    editor.commands.register({ id: 'example.sync', run: () => order.push('sync') });
    expect(editor.commands.execute('example.sync')).toBe(true);
    const pending = editor.commands.execute('example.slow');
    expect(order).toEqual(['sync']);
    expect(await pending).toBe(true);
    expect(order).toEqual(['sync', 'done']);
  });

  test('core.paste resolves after the paste is applied', async () => {
    const { editor } = setupEditor();
    editor.selection.set([
      editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 }),
    ]);
    editor.clipboard.copy();
    await editor.commands.execute('core.paste');
    expect(editor.elements.query()).toHaveLength(2);
  });

  test('lock toggle locks and unlocks the selection in one undo step each', () => {
    const { editor } = setupEditor();
    const a = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    const b = editor.elements.create({ type: 'core.rectangle', x: 20, y: 0, w: 10, h: 10 });
    editor.selection.set([a, b]);
    expect(editor.commands.execute('core.lock.toggle')).toBe(true);
    expect(editor.elements.get(a)?.locked && editor.elements.get(b)?.locked).toBe(true);
    expect(editor.history.entries().at(-1)?.label).toBe('Lock');
    editor.selection.set([a, b]);
    editor.commands.execute('core.lock.toggle');
    expect(editor.elements.get(a)?.locked).toBe(false);
    editor.history.undo();
    expect(editor.elements.get(a)?.locked).toBe(true);
  });

  test('zen toggle, labels and shortcuts', () => {
    const { editor } = setupEditor();
    editor.commands.execute('core.zen.toggle');
    expect(editor.modes.presentation().zen).toBe(true);
    editor.commands.execute('core.zen.toggle');
    expect(editor.modes.presentation().zen).toBe(false);
    expect(editor.commands.label('core.undo')).toBe('Undo');
    expect(editor.commands.shortcutsFor('core.redo')).toEqual(['Mod+Shift+Z', 'Ctrl+Y']);
    expect(editor.commands.shortcutsFor('core.zen.toggle')).toEqual(['Alt+Z']);
    expect(editor.commands.shortcutsFor('example.none')).toEqual([]);
  });

  test('pressing Escape twice leaves zen mode', () => {
    const { editor } = setupEditor();
    editor.modes.setPresentation({ zen: true });
    editor.commands.execute('core.cancel');
    expect(editor.modes.presentation().zen).toBe(true);
    editor.commands.execute('core.cancel');
    expect(editor.modes.presentation().zen).toBe(false);
  });
});

describe('document background', () => {
  test('is validated, undoable, synced and needs core.manage-canvas', () => {
    const { editor } = setupEditor();
    const { editor: remote } = setupEditor({ idGenerator: idGenerator('remote') });
    remote.document.load(editor.document.serialize());
    editor.document.onChange((changeSet) => remote.sync.applyChanges(changeSet));
    expect(editor.document.background()).toBeUndefined();
    editor.document.setBackground('#123456');
    expect(editor.document.background()).toBe('#123456');
    expect(remote.document.background()).toBe('#123456');
    expect(() => editor.document.setBackground('not a color')).toThrow(ValidationError);
    editor.history.undo();
    expect(editor.document.background()).toBeUndefined();

    editor.grid.set({ type: 'square', size: 10 });
    const stop = editor.modes.restrictions.add('test.no-canvas', ['core.manage-canvas']);
    expect(() => editor.document.setBackground('#ffffff')).toThrow(PermissionDeniedError);
    editor.grid.set({ size: 20 });
    expect(editor.grid.get().size).toBe(20);
    stop();
    editor.document.setBackground('#ffffff');
    expect(editor.document.background()).toBe('#ffffff');
  });
});

describe('grid placement', () => {
  test('defaults to the background, is validated, undoable and synced', () => {
    const { editor } = setupEditor();
    const { editor: remote } = setupEditor({ idGenerator: idGenerator('remote') });
    remote.document.load(editor.document.serialize());
    editor.document.onChange((changeSet) => remote.sync.applyChanges(changeSet));
    editor.grid.set({ type: 'square', size: 10 });
    expect(editor.grid.get().placement).toBeUndefined();

    editor.grid.set({ placement: 'overlay' });
    expect(editor.grid.get().placement).toBe('overlay');
    expect(remote.grid.get().placement).toBe('overlay');
    expect(() => validateGrid({ ...DEFAULT_GRID, placement: 'sideways' }, 'settings.grid')).toThrow(
      ValidationError,
    );
    editor.history.undo();
    expect(editor.grid.get().placement).toBeUndefined();
  });

  test('layersBelow lists the layers under the grid, a layer with its sublayers', () => {
    const { editor } = setupEditor();
    const base = editor.layers.list()[0]?.id;

    if (base === undefined) {
      throw new Error('The editor has no layer.');
    }

    const map = editor.layers.create({ name: 'Map' });
    const walls = editor.layers.create({ name: 'Walls', parentId: map });
    const tokens = editor.layers.create({ name: 'Tokens' });
    editor.grid.set({ type: 'square' });
    expect([...editor.grid.layersBelow()]).toEqual([]);

    editor.grid.set({ placement: { aboveLayer: map } });
    expect([...editor.grid.layersBelow()]).toEqual([base, map, walls]);
    expect(editor.grid.layersBelow().has(tokens)).toBe(false);

    editor.grid.set({ placement: 'overlay' });
    expect([...editor.grid.layersBelow()]).toEqual([base, map, walls, tokens]);

    editor.layers.delete(walls);
    editor.layers.delete(map);
    editor.grid.set({ placement: { aboveLayer: map } });
    expect([...editor.grid.layersBelow()]).toEqual([]);
  });

  test('a layer placement holds exactly one layer id', () => {
    for (const placement of [
      {},
      { aboveLayer: '' },
      { aboveLayer: 3 },
      { aboveLayer: 'a', x: 1 },
    ]) {
      expect(() => validateGrid({ ...DEFAULT_GRID, placement }, 'settings.grid')).toThrow(
        ValidationError,
      );
    }
    expect(
      validateGrid({ ...DEFAULT_GRID, placement: { aboveLayer: 'map' } }, 'grid').placement,
    ).toEqual({ aboveLayer: asLayerId('map') });
  });
});
