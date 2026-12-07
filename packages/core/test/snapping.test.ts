import { describe, expect, test } from 'bun:test';
import {
  PermissionDeniedError,
  SNAP_GUIDE_OVERLAY,
  ValidationError,
  defineElement,
  type AnyEditor,
  type ChangeSet,
  type ElementId,
  type GridChangeEvent,
} from '../src/index.js';
import { object } from 'valibot';
import { Pointer, defined, idGenerator, key, setupEditor } from './helpers.js';

/** Object snapping (edges, centers, corners, alignment) is opt-in; these tests exercise it. */
function setupObjectSnapping(): ReturnType<typeof setupEditor> {
  const setup = setupEditor();
  setup.editor.snapping.configure({ objects: true });
  return setup;
}

function rect(
  editor: AnyEditor,
  x: number,
  y: number,
  w = 100,
  h = 100,
  extra: object = {},
): ElementId {
  return editor.elements.create({ type: 'core.rectangle', x, y, w, h, ...extra });
}

describe('document grid', () => {
  test('lives in the settings record, syncs, undoes and needs core.manage-grid', () => {
    const { editor } = setupEditor();
    const remote = setupEditor({ idGenerator: idGenerator('remote') }).editor;
    remote.document.load(editor.document.serialize());
    editor.events.on('document.change', (event) =>
      remote.sync.applyChanges(JSON.parse(JSON.stringify(event.changeSet)), {
        origin: { kind: 'remote', peerId: 'a' },
      }),
    );
    const changes: GridChangeEvent[] = [];
    remote.events.on('grid.change', (event) => changes.push(event));
    expect(editor.grid.get().type).toBe('none');
    editor.grid.set({ type: 'hex-pointy', size: 30 });
    expect(editor.grid.get()).toMatchObject({ type: 'hex-pointy', size: 30, visible: true });
    expect(remote.grid.get()).toMatchObject({ type: 'hex-pointy', size: 30 });
    expect(changes.at(-1)?.previous.type).toBe('none');
    expect(editor.document.get('settings', 'document')).toBeDefined();

    editor.history.undo();
    expect(editor.grid.get().type).toBe('none');
    expect(remote.grid.get().type).toBe('none');
    editor.history.redo();

    expect(() => editor.grid.set({ size: 0 })).toThrow(ValidationError);
    editor.modes.restrictions.add('test.no-grid', ['core.manage-grid']);
    expect(() => editor.grid.set({ size: 40 })).toThrow(PermissionDeniedError);
  });

  test('settings records are validated as a singleton', () => {
    const { editor } = setupEditor();
    const base = editor.document.serialize();
    expect(() =>
      editor.document.load({
        ...base,
        records: [...base.records, { kind: 'settings', id: 'other' }],
      }),
    ).toThrow(ValidationError);
    expect(() =>
      editor.document.load({
        ...base,
        records: [...base.records, { kind: 'settings', id: 'document', grid: { type: 'square' } }],
      }),
    ).toThrow(ValidationError);
  });

  test('grid commands toggle the grid and snapping', () => {
    const { editor } = setupEditor();
    key(editor, "'", { ctrl: true }, 'Quote');
    expect(editor.grid.get()).toMatchObject({ type: 'square', visible: true });
    expect(editor.snapping.gridActive()).toBe(true);
    key(editor, "'", { ctrl: true }, 'Quote');
    expect(editor.grid.visible()).toBe(false);
    key(editor, '"', { ctrl: true, shift: true }, 'Quote');
    expect(editor.snapping.settings().enabled).toBe(false);
    expect(editor.snapping.gridActive()).toBe(false);
  });
});

describe('snapping engine', () => {
  test('snaps points to grid intersections and hex centers', () => {
    const { editor } = setupEditor();
    editor.grid.set({ type: 'square', size: 20 });
    expect(editor.snapping.snapPoint({ x: 33, y: 47 }).point).toEqual({ x: 40, y: 40 });
    editor.grid.set({ type: 'hex-flat', size: 20 });
    const center = editor.snapping.snapPoint({ x: 3, y: 2 }).point;
    expect(center.x).toBeCloseTo(0);
    expect(center.y).toBeCloseTo(0);
    expect(editor.snapping.snapPoint({ x: 33, y: 47 }, { modifiers: { mod: true } }).snapped).toBe(
      false,
    );
    editor.snapping.configure({ grid: false });
    expect(editor.snapping.snapPoint({ x: 333, y: 347 }).snapped).toBe(false);
  });

  test('configure validates every setting and keeps only known keys', () => {
    const { editor } = setupEditor();
    const before = editor.snapping.settings();
    expect(() => editor.snapping.configure({ objects: 'yes' } as never)).toThrow(ValidationError);
    expect(() => editor.snapping.configure({ gridTarget: 'corner' } as never)).toThrow(
      ValidationError,
    );
    expect(() => editor.snapping.configure({ tolerance: null } as never)).toThrow(ValidationError);
    expect(editor.snapping.settings()).toEqual(before);
    const next = editor.snapping.configure({ guides: false, extra: 1 } as never);
    expect(next).toEqual({ ...before, guides: false });
  });

  test('object snapping is off by default; grid and anchor snapping stay on', () => {
    const { editor } = setupEditor();
    rect(editor, 0, 0);
    expect(editor.snapping.settings()).toMatchObject({
      enabled: true,
      objects: false,
      connectionPoints: true,
    });
    expect(editor.snapping.snapPoint({ x: 102, y: 3 }).snapped).toBe(false);

    void editor.commands.execute('core.snapping.objects.toggle');
    expect(editor.snapping.snapPoint({ x: 102, y: 3 }).point).toEqual({ x: 100, y: 0 });
  });

  test('prefers closer element points and breaks ties deterministically', () => {
    const results: boolean[] = [];

    for (const order of [0, 1]) {
      const { editor } = setupObjectSnapping();
      const ids =
        order === 0
          ? [rect(editor, 0, 0), rect(editor, 100, 0)]
          : [rect(editor, 100, 0), rect(editor, 0, 0)];
      const result = editor.snapping.snapPoint({ x: 102, y: 3 });
      expect(result.point).toEqual({ x: 100, y: 0 });
      expect(result.matches[0]?.kind).toBe('corner');
      results.push(result.matches[0]?.elementId === ids[1]);
    }

    expect(results).toEqual([true, true]);
  });

  test('tolerance is in screen pixels', () => {
    const { editor } = setupObjectSnapping();
    rect(editor, 0, 0);
    expect(editor.snapping.snapPoint({ x: 106, y: 300 }).point.x).toBe(100);
    void editor.viewport.set({ x: 0, y: 0, zoom: 4 });
    expect(editor.snapping.snapPoint({ x: 106, y: 300 }).snapped).toBe(false);
    expect(editor.snapping.snapPoint({ x: 101, y: 300 }).point.x).toBe(100);
  });

  test('aligns boxes on both axes and excludes moving, hidden and locked elements', () => {
    const { editor } = setupObjectSnapping();
    const anchor = rect(editor, 0, 0);
    const moving = rect(editor, 300, 300);
    rect(editor, 500, 0, 100, 100, { hidden: true });
    rect(editor, 0, 500, 100, 100, { locked: true });
    const result = editor.snapping.snapBox(
      { minX: 104, minY: 3, maxX: 204, maxY: 103 },
      { exclude: [moving] },
    );
    expect(result.delta).toEqual({ x: -4, y: -3 });
    expect(result.matches.map((match) => match.axis).sort()).toEqual(['x', 'y']);
    expect(result.guides).toHaveLength(2);
    expect(
      editor.snapping.snapBox({ minX: 503, minY: 600, maxX: 553, maxY: 650 }, { exclude: [moving] })
        .snapped,
    ).toBe(false);
    expect(
      editor.snapping.snapBox({ minX: 2, minY: 503, maxX: 52, maxY: 553 }, { exclude: [anchor] })
        .snapped,
    ).toBe(false);
  });

  test('custom strategies, providers and the snapTargets hook', () => {
    const pin = defineElement({
      type: 'example.pin',
      version: 1,
      schema: object({}),
      defaults: () => ({}),
      snapTargets: () => [{ point: { x: 5, y: 5 }, kind: 'connection', label: 'tip' }],
    });
    const { editor } = setupEditor({ elements: [pin] });
    editor.elements.create({ type: 'example.pin', x: 200, y: 200, w: 40, h: 40 });
    const hook = editor.snapping.snapPoint({ x: 207, y: 203 });
    expect(hook.point).toEqual({ x: 205, y: 205 });
    expect(hook.matches[0]?.kind).toBe('connection');

    const stop = editor.snapping.registerTargetProvider(() => [
      { point: { x: 500, y: 500 }, kind: 'example.marker' },
    ]);
    expect(editor.snapping.snapPoint({ x: 503, y: 498 }).point).toEqual({ x: 500, y: 500 });
    stop();
    expect(editor.snapping.snapPoint({ x: 503, y: 498 }).snapped).toBe(false);

    const unregister = editor.snapping.registerStrategy({
      id: 'example.origin',
      priority: 1,
      points: () => [{ point: { x: 0, y: 0 }, kind: 'example.origin', priority: 1 }],
    });
    expect(editor.snapping.snapPoint({ x: 4, y: 4 }).point).toEqual({ x: 0, y: 0 });
    unregister();
    expect(editor.snapping.snapPoint({ x: 4, y: 4 }).snapped).toBe(false);
  });
});

describe('tool integration', () => {
  test('moving snaps to the grid and shows guides that clear on release', () => {
    const { editor } = setupEditor();
    editor.grid.set({ type: 'square', size: 20 });
    const id = rect(editor, 0, 0, 40, 40);
    editor.selection.set([id]);
    const pointer = new Pointer(editor);
    pointer.down(20, 20);
    pointer.move(40, 40);
    pointer.move(73, 49);
    expect(editor.overlays.get(SNAP_GUIDE_OVERLAY)).toBeDefined();
    pointer.up(73, 49);
    expect(editor.elements.get(id)).toMatchObject({ x: 60, y: 20 });
    expect(editor.overlays.get(SNAP_GUIDE_OVERLAY)).toBeUndefined();

    pointer.drag([80, 40], [93, 55], { mod: true });
    expect(editor.elements.get(id)).toMatchObject({ x: 73, y: 35 });
  });

  test('moving lands hex tokens on cell centers', () => {
    const { editor } = setupEditor();
    editor.grid.set({ type: 'hex-pointy', size: 30, origin: { x: 0, y: 0 } });
    const id = rect(editor, -20, -20, 40, 40);
    editor.selection.set([id]);
    new Pointer(editor).drag([0, 0], [55, 10]);
    const element = defined(editor.elements.get(id));
    const center = { x: element.x + 20, y: element.y + 20 };
    const snapped = editor.grid.snapPoint(center, 'center');
    expect(center.x).toBeCloseTo(snapped.x);
    expect(center.y).toBeCloseTo(snapped.y);
    expect(Math.hypot(center.x, center.y)).toBeGreaterThan(1);
  });

  test('edges align with neighbors while dragging', () => {
    const { editor } = setupObjectSnapping();
    rect(editor, 0, 0);
    const id = rect(editor, 300, 300);
    editor.selection.set([id]);
    new Pointer(editor).drag([350, 350], [153, 352]);
    expect(editor.elements.get(id)).toMatchObject({ x: 100, y: 302 });
    new Pointer(editor).drag([150, 352], [150, 53]);
    expect(editor.elements.get(id)).toMatchObject({ x: 100, y: 0 });
  });

  test('shape creation, resize handles and line points snap', () => {
    const { editor } = setupEditor();
    editor.grid.set({ type: 'square', size: 10 });
    const pointer = new Pointer(editor);
    key(editor, 'r');
    pointer.drag([12, 13], [57, 44]);
    const created = defined(editor.elements.query({ type: 'core.rectangle' })[0]);
    expect(created).toMatchObject({ x: 10, y: 10, w: 50, h: 30 });

    editor.selection.set([created.id]);
    const east = defined(editor.selection.handles().find((handle) => handle.id === 'e'));
    pointer.drag([east.position.x, east.position.y], [east.position.x + 23, east.position.y]);
    expect(editor.elements.get(created.id)?.w).toBe(70);

    key(editor, 'l');
    pointer.drag([102, 103], [147, 103]);
    const line = defined(editor.elements.query({ type: 'core.line' })[0]);
    expect(line).toMatchObject({ x: 100, y: 100, w: 50 });
  });

  test('nudge moves one grid cell', () => {
    const { editor } = setupEditor();
    const id = rect(editor, 0, 0, 20, 20);
    editor.selection.set([id]);
    key(editor, 'ArrowRight');
    expect(editor.elements.get(id)?.x).toBe(1);
    editor.grid.set({ type: 'square', size: 25 });
    key(editor, 'ArrowRight');
    expect(editor.elements.get(id)?.x).toBe(26);
    key(editor, 'ArrowDown', { shift: true });
    expect(editor.elements.get(id)?.y).toBe(125);
  });

  test('grid change is one history entry with a settings op', () => {
    const { editor } = setupEditor();
    const commits: ChangeSet[] = [];
    editor.events.on('transaction.commit', (event) => commits.push(event.changeSet));
    editor.grid.set({ type: 'dot', majorEvery: 5 });
    expect(commits[0]?.ops.map((op) => (op.op === 'put' ? op.record.kind : op.kind))).toEqual([
      'settings',
    ]);
    expect(editor.history.entries()).toHaveLength(1);
  });
});

describe('auto grid snapping', () => {
  test('follows whether the grid is shown, not only whether it exists', () => {
    const { editor } = setupEditor();
    editor.grid.set({ type: 'square', size: 50, visible: false });
    expect(editor.snapping.gridActive()).toBe(false);
    editor.grid.set({ visible: true });
    expect(editor.snapping.gridActive()).toBe(true);
    editor.snapping.configure({ grid: true });
    editor.grid.set({ visible: false });
    expect(editor.snapping.gridActive()).toBe(true);
  });
});
