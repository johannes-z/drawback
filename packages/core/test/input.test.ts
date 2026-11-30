import { describe, expect, test } from 'bun:test';
import { object } from 'valibot';
import { defineElement, defineTool, type CursorChangeEvent } from '../src/index.js';
import { Pointer, key, setupEditor } from './helpers.js';

const knobElement = defineElement({
  type: 'test.knob',
  version: 1,
  schema: object({}),
  defaults: () => ({}),
  capabilities: () => ({ resize: 'uniform' }),
  handles: (element) => [
    {
      id: 'grow',
      position: { x: element.w, y: element.h / 2 },
      cursor: 'ew-resize',
      drag: (context) => ({
        w: Math.max(1, context.element.w + context.current.x - context.start.x),
      }),
    },
  ],
});

const toggleClicks: string[] = [];

const toggleElement = defineElement({
  type: 'test.toggle',
  version: 1,
  schema: object({}),
  defaults: () => ({}),
  interactions: {
    onPointerDown: (element) => {
      toggleClicks.push(`down:${element.id}`);
      return {
        onPointerUp: () => toggleClicks.push('up'),
      };
    },
    onDoubleClick: (element) => {
      toggleClicks.push(`double:${element.id}`);
    },
  },
});

describe('input router', () => {
  test('applies the drag threshold and synthesizes double clicks', () => {
    const { editor } = setupEditor();
    const log: string[] = [];
    editor.tools.register(
      defineTool({
        id: 'example.log',
        onPointerMove: (event) => log.push(event.dragging ? 'drag' : 'still'),
        onDoubleClick: () => log.push('double'),
      }),
    );
    editor.tools.activate('example.log');
    const pointer = new Pointer(editor);

    pointer.down(10, 10);
    pointer.move(12, 11);
    pointer.move(20, 10);
    pointer.up(20, 10);
    pointer.wait(1_000);
    pointer.click(50, 50);
    pointer.click(51, 50);

    expect(log).toEqual(['still', 'drag', 'double']);
  });

  test('cascades Escape: cancel gesture, then leave tool, then clear selection', () => {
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
    const revision = editor.document.revision;

    pointer.down(150, 150);
    pointer.move(250, 250);
    expect(editor.interactions.active()?.kind).toBe('translate');
    key(editor, 'Escape');
    pointer.move(300, 300);
    pointer.up(300, 300);
    expect(editor.document.revision).toBe(revision);
    expect(editor.elements.get(id)?.x).toBe(100);
    expect(editor.selection.get()).toEqual([id]);

    editor.tools.activate('core.rectangle');
    key(editor, 'Escape');
    expect(editor.tools.active()).toBe('core.select');
    key(editor, 'Escape');
    expect(editor.selection.get()).toEqual([]);
  });

  test('rolls back on pointercancel', () => {
    const { editor } = setupEditor();
    editor.tools.activate('core.rectangle');
    const pointer = new Pointer(editor);
    const revision = editor.document.revision;

    pointer.down(10, 10);
    pointer.move(100, 100);
    expect(editor.interactions.previewed()).toHaveLength(1);
    pointer.cancel(100, 100);

    expect(editor.interactions.active()).toBeUndefined();
    expect(editor.document.revision).toBe(revision);
  });

  test('routes navigation overrides before tools', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    const cursors: CursorChangeEvent[] = [];
    editor.events.on('cursor.change', (event) => cursors.push(event));

    pointer.down(100, 100, {}, 1);
    pointer.move(140, 100);
    pointer.up(140, 100, {}, 1);
    expect(editor.viewport.get().x).toBe(-40);

    editor.input.dispatch({ type: 'keydown', key: ' ', code: 'Space' });
    expect(editor.input.cursor()).toBe('grab');
    pointer.down(100, 100);
    expect(editor.input.cursor()).toBe('grabbing');
    pointer.move(100, 130);
    pointer.up(100, 130);
    editor.input.dispatch({ type: 'keyup', key: ' ', code: 'Space' });
    expect(editor.viewport.get().y).toBe(-30);
    expect(editor.input.cursor()).toBe('default');
    expect(cursors.length).toBeGreaterThan(2);
    expect(editor.elements.query()).toHaveLength(0);

    editor.input.dispatch({ type: 'wheel', screen: { x: 0, y: 0 }, deltaX: 0, deltaY: 50 });
    expect(editor.viewport.get().y).toBe(20);
    const before = editor.viewport.screenToWorld({ x: 300, y: 300 });
    editor.input.dispatch({
      type: 'wheel',
      screen: { x: 300, y: 300 },
      deltaX: 0,
      deltaY: -100,
      modifiers: { ctrl: true },
    });
    const after = editor.viewport.screenToWorld({ x: 300, y: 300 });
    expect(editor.viewport.get().zoom).toBeGreaterThan(1);
    expect(after.x).toBeCloseTo(before.x, 6);
  });

  test('pinches with two touch pointers and cancels the first touch gesture', () => {
    const { editor } = setupEditor();
    editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 500,
      h: 500,
      style: { fillStyle: 'solid' },
    });
    const first = new Pointer(editor, 'touch', 1);
    const second = new Pointer(editor, 'touch', 2);
    const revision = editor.document.revision;

    first.down(100, 100);
    first.move(120, 100);
    second.down(300, 100);
    second.move(500, 100);
    first.up(120, 100);
    second.up(500, 100);

    expect(editor.viewport.get().zoom).toBeGreaterThan(1.5);
    expect(editor.document.revision).toBe(revision);
  });

  test('drags custom handles and dispatches element interactions', () => {
    toggleClicks.length = 0;
    const { editor } = setupEditor({ elements: [knobElement, toggleElement] });
    const knob = editor.elements.create({ type: 'test.knob', x: 100, y: 100, w: 100, h: 50 });
    const toggle = editor.elements.create({
      type: 'test.toggle',
      x: 400,
      y: 100,
      w: 50,
      h: 50,
      style: { fillStyle: 'solid' },
    });
    editor.selection.set([knob]);
    expect(editor.selection.handles().map((handle) => handle.id)).toEqual([
      'nw',
      'ne',
      'se',
      'sw',
      'rotate',
      'grow',
    ]);

    new Pointer(editor).drag([200, 125], [260, 125]);
    expect(editor.elements.get(knob)?.w).toBe(160);
    expect(editor.history.entries().at(-1)?.label).toBe('Edit handle');

    const pointer = new Pointer(editor);
    pointer.wait(1_000);
    pointer.click(420, 120);
    pointer.click(421, 120);
    expect(toggleClicks).toEqual([
      `down:${toggle}`,
      'up',
      `down:${toggle}`,
      'up',
      `double:${toggle}`,
    ]);
    expect(editor.selection.get()).toEqual([knob]);
  });

  test('resizes and rotates through selection handles with modifiers', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 100, y: 100, w: 100, h: 50 });
    editor.selection.set([id]);
    const pointer = new Pointer(editor);

    pointer.drag([200, 150], [300, 175], { shift: true });
    expect(editor.elements.get(id)).toMatchObject({ x: 100, y: 100, w: 200, h: 100 });

    const rotate = editor.selection.handles().find((handle) => handle.id === 'rotate');
    const center = { x: 200, y: 150 };
    pointer.wait(1_000);
    pointer.drag(
      [rotate?.position.x ?? 0, rotate?.position.y ?? 0],
      [center.x + 100, center.y + 3],
      { shift: true },
    );
    expect(editor.elements.get(id)?.rotation).toBeCloseTo(Math.PI / 2, 9);
    expect(editor.history.entries()).toHaveLength(3);
  });

  test('duplicates with Alt-drag and constrains movement with Shift', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 100,
      y: 100,
      w: 50,
      h: 50,
      style: { fillStyle: 'solid' },
    });
    const pointer = new Pointer(editor);

    pointer.drag([120, 120], [220, 130], { alt: true });
    const copies = editor.elements.query().filter((element) => element.id !== id);
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ x: 200, y: 110 });
    expect(editor.elements.get(id)?.x).toBe(100);
    expect(editor.selection.get()).toEqual(copies.map((copy) => copy.id));

    pointer.wait(1_000);
    pointer.drag([220, 130], [320, 150], { shift: true });
    expect(editor.elements.get(copies[0]?.id ?? id)).toMatchObject({ x: 300, y: 110 });
  });
});
