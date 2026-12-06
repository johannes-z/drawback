import { describe, expect, test } from 'bun:test';
import {
  UnavailableToolError,
  defineTool,
  type ToolChangeEvent,
  type ToolDefaultsChangeEvent,
} from '../src/index.js';
import { Pointer, key, setupEditor } from './helpers.js';

describe('tools', () => {
  test('setDefaults emits tool.defaults.change with the stored defaults', () => {
    const { editor } = setupEditor();
    const events: ToolDefaultsChangeEvent[] = [];
    editor.events.on('tool.defaults.change', (event) => events.push(event));
    editor.tools.setDefaults('core.line', { props: { curved: false } });
    expect(events).toEqual([{ tool: 'core.line', defaults: { props: { curved: false } } }]);
    expect(events[0]?.defaults).toBe(editor.tools.getDefaults('core.line'));
  });

  test('tool default opacity applies to shapes, lines, strokes and text', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    const draw = (tool: string, from: [number, number], to: [number, number]) => {
      editor.tools.setDefaults(tool, { opacity: 0.4 });
      editor.tools.activate(tool);
      pointer.drag(from, to);
      editor.tools.activate('core.select');
    };
    draw('core.rectangle', [0, 0], [40, 40]);
    draw('core.line', [100, 0], [160, 40]);
    draw('core.freedraw', [200, 0], [260, 40]);
    editor.tools.setDefaults('core.text', { opacity: 0.4 });
    editor.tools.activate('core.text');
    pointer.click(300, 0);
    editor.text.update('Hi');
    editor.text.stopEditing();
    expect(editor.elements.query().map((element) => [element.type, element.opacity])).toEqual([
      ['core.rectangle', 0.4],
      ['core.line', 0.4],
      ['core.freedraw', 0.4],
      ['core.text', 0.4],
    ]);
  });

  test('switching away from a selection tool clears the selection', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    editor.selection.set([id]);
    editor.tools.activate('core.select');
    expect(editor.selection.get()).toEqual([id]);
    editor.tools.activate('core.freedraw');
    expect(editor.selection.get()).toEqual([]);
    editor.tools.activate('core.select');
    editor.selection.set([id]);
    editor.tools.activate('core.hand');
    expect(editor.selection.get()).toEqual([]);
  });

  test('freedraw strokes take a background and fill but no sloppiness', () => {
    const { editor } = setupEditor();
    const keys = editor.styles.supportedKeys('core.freedraw');
    expect(keys).toEqual(
      expect.arrayContaining(['strokeColor', 'strokeWidth', 'fillColor', 'fillStyle']),
    );
    expect(keys).not.toContain('roughness');
  });

  test('creates shapes, returns to selection and honours tool lock', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    editor.tools.setDefaults('core.ellipse', {
      style: { fillStyle: 'solid', fillColor: '#ff0000' },
    });

    key(editor, 'o');
    pointer.drag([100, 100], [160, 140], { shift: true });
    const [ellipse] = editor.elements.query();
    expect(ellipse).toMatchObject({ type: 'core.ellipse', x: 100, y: 100, w: 60, h: 60 });
    expect(ellipse?.style).toMatchObject({ fillStyle: 'solid', fillColor: '#ff0000' });
    expect(editor.tools.active()).toBe('core.select');
    expect(editor.selection.get()).toEqual(ellipse === undefined ? [] : [ellipse.id]);

    key(editor, 'q');
    key(editor, 'r');
    pointer.wait(1_000);
    pointer.drag([300, 300], [320, 330], { alt: true });
    expect(editor.tools.active()).toBe('core.rectangle');
    expect(editor.elements.query({ type: 'core.rectangle' })[0]).toMatchObject({
      x: 280,
      y: 270,
      w: 40,
      h: 60,
    });

    pointer.wait(1_000);
    pointer.click(500, 500);
    expect(editor.elements.query()).toHaveLength(2);
  });

  test('supports activation, availability, replacement and events', () => {
    const { editor } = setupEditor();
    const events: ToolChangeEvent[] = [];
    editor.events.on('tool.change', (event) => events.push(event));

    editor.tools.activate('core.hand');
    editor.tools.setAvailable('core.hand', false);
    expect(editor.tools.active()).toBe('core.select');
    expect(() => editor.tools.activate('core.hand')).toThrow(UnavailableToolError);
    expect(key(editor, 'h').handled).toBe(false);

    const calls: string[] = [];
    editor.tools.register(
      defineTool({
        id: 'core.rectangle',
        shortcuts: ['R'],
        onActivate: () => calls.push('activate'),
        onDeactivate: () => calls.push('deactivate'),
      }),
      { replace: true },
    );
    key(editor, 'r');
    key(editor, 'Escape');

    expect(calls).toEqual(['activate', 'deactivate']);
    expect(events.map((event) => event.tool)).toEqual([
      'core.hand',
      'core.select',
      'core.rectangle',
      'core.select',
    ]);
  });

  test('runs custom tools through the same pointer lifecycle', () => {
    const { editor } = setupEditor();
    const log: string[] = [];
    editor.tools.register(
      defineTool({
        id: 'example.stamp',
        cursor: 'copy',
        onPointerDown: () => {
          log.push('down');
        },
        onPointerMove: (event) => log.push(event.dragging ? 'drag' : 'move'),
        onPointerUp: (event, context) => {
          log.push('up');
          context.editor.elements.create({
            type: 'core.rectangle',
            x: event.world.x,
            y: event.world.y,
            w: 10,
            h: 10,
          });
          context.finish();
        },
      }),
    );

    editor.tools.activate('example.stamp');
    expect(editor.input.cursor()).toBe('copy');
    const pointer = new Pointer(editor);
    pointer.down(10, 10);
    pointer.move(11, 11);
    pointer.move(40, 40);
    pointer.up(40, 40);

    expect(log).toEqual(['down', 'move', 'drag', 'up']);
    expect(editor.elements.query()).toHaveLength(1);
    expect(editor.tools.active()).toBe('core.select');
  });

  test('pans with the hand tool and with tools that pass the pointer', () => {
    const { editor } = setupEditor();
    editor.tools.activate('core.hand');
    new Pointer(editor).drag([100, 100], [150, 120]);
    expect(editor.viewport.get()).toMatchObject({ x: -50, y: -20 });

    editor.tools.register(defineTool({ id: 'example.passive', onPointerDown: () => 'pass' }));
    editor.tools.activate('example.passive');
    new Pointer(editor).drag([100, 100], [110, 100]);
    expect(editor.viewport.get().x).toBe(-60);
  });
});
