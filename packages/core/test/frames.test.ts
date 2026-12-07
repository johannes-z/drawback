import { describe, expect, test } from 'bun:test';
import { FramesController } from '../src/frames/frames.js';
import {
  asElementId,
  asLayerId,
  asOrderKey,
  createEditor,
  type AnyEditor,
  type ElementId,
  type ElementRecord,
} from '../src/index.js';
import { Pointer, defined, idGenerator, setupEditor } from './helpers.js';

function rect(editor: AnyEditor, x: number, y: number, w = 40, h = 40): ElementId {
  return editor.elements.create({ type: 'core.rectangle', x, y, w, h });
}

function frame(editor: AnyEditor, x = 100, y = 100, w = 300, h = 200): ElementId {
  return editor.elements.create({ type: 'core.frame', x, y, w, h });
}

describe('frames', () => {
  test('a new frame adopts the elements it fully contains', () => {
    const { editor } = setupEditor();
    const inside = rect(editor, 150, 150);
    const partly = rect(editor, 380, 150);
    const outside = rect(editor, 600, 600);
    const id = frame(editor);

    expect(editor.elements.get(inside)?.frameId).toBe(id);
    expect(editor.elements.get(partly)?.frameId).toBeUndefined();
    expect(editor.elements.get(outside)?.frameId).toBeUndefined();
    expect(editor.frames.children(id)).toEqual([inside]);
    expect(editor.frames.frameOf(inside)).toBe(id);
    expect(editor.frames.list()).toEqual([id]);
  });

  test('elements join when moved in and leave only when fully outside', () => {
    const { editor } = setupEditor();
    const id = frame(editor);
    const child = rect(editor, 600, 150);
    expect(editor.elements.get(child)?.frameId).toBeUndefined();

    editor.elements.update(child, { x: 200 });
    expect(editor.elements.get(child)?.frameId).toBe(id);

    // Partly outside: stays in the frame (clipped).
    editor.elements.update(child, { x: 380 });
    expect(editor.elements.get(child)?.frameId).toBe(id);

    editor.elements.update(child, { x: 500 });
    expect(editor.elements.get(child)?.frameId).toBeUndefined();
  });

  test('moving a frame moves its children in the same change set; resizing does not', () => {
    const { editor } = setupEditor();
    const id = frame(editor);
    const child = rect(editor, 150, 150);
    const changes: number[] = [];
    editor.events.on('document.change', (event) => changes.push(event.changeSet.ops.length));

    editor.elements.update(id, { x: 150, y: 120 });
    expect(editor.elements.get(child)).toMatchObject({ x: 200, y: 170 });
    expect(changes).toEqual([2]);

    editor.history.undo();
    expect(editor.elements.get(child)).toMatchObject({ x: 150, y: 150 });

    editor.elements.update(id, { w: 400 });
    expect(editor.elements.get(child)).toMatchObject({ x: 150, y: 150 });
  });

  test('a child moved together with its frame is not moved twice', () => {
    const { editor } = setupEditor();
    const id = frame(editor);
    const child = rect(editor, 150, 150);
    editor.transform.move([id, child], { x: 10, y: 0 });
    expect(editor.elements.get(child)?.x).toBe(160);
    expect(editor.elements.get(id)?.x).toBe(110);
  });

  test('shrinking a frame releases children it no longer overlaps', () => {
    const { editor } = setupEditor();
    const id = frame(editor);
    const near = rect(editor, 120, 120);
    const far = rect(editor, 340, 240);
    editor.elements.update(id, { w: 100, h: 100 });
    expect(editor.elements.get(near)?.frameId).toBe(id);
    expect(editor.elements.get(far)?.frameId).toBeUndefined();
  });

  test('deleting a frame deletes its children; undo restores them', () => {
    const { editor } = setupEditor();
    const id = frame(editor);
    const child = rect(editor, 150, 150);
    const other = rect(editor, 600, 600);
    editor.elements.delete(id);
    expect(editor.elements.get(child)).toBeUndefined();
    expect(editor.elements.get(other)).toBeDefined();

    editor.history.undo();
    expect(editor.elements.get(child)?.frameId).toBe(id);
    expect(editor.frames.children(id)).toEqual([child]);
  });

  test('duplicating a frame duplicates its children into the copy', () => {
    const { editor } = setupEditor();
    const id = frame(editor);
    const child = rect(editor, 150, 150);
    const copies = editor.transform.duplicate([id], {
      offset: { x: 400, y: 0 },
    });
    expect(copies).toHaveLength(2);
    const copyFrame = copies.find((copy) => editor.elements.get(copy)?.type === 'core.frame');
    const copyChild = copies.find((copy) => copy !== copyFrame);
    expect(copyFrame).toBeDefined();
    expect(editor.elements.get(defined(copyChild))?.frameId).toBe(copyFrame);
    expect(editor.elements.get(child)?.frameId).toBe(id);
  });

  test('copy and paste keeps children in the pasted frame', () => {
    const { editor } = setupEditor();
    const id = frame(editor);
    rect(editor, 150, 150);
    const payload = editor.clipboard.copy([id]);
    expect(payload.elements).toHaveLength(2);
    const result = editor.clipboard.paste(payload, { at: { x: 900, y: 900 } });
    const pastedFrame = result.elementIds.find(
      (pasted) => editor.elements.get(pasted)?.type === 'core.frame',
    );
    const pastedChild = result.elementIds.find((pasted) => pasted !== pastedFrame);
    expect(editor.elements.get(defined(pastedChild))?.frameId).toBe(pastedFrame);
  });

  test('children outside the frame cannot be hit there', () => {
    const { editor } = setupEditor();
    const id = frame(editor);
    const child = rect(editor, 350, 150, 100, 40);
    editor.frames.assign([child], id);
    expect(editor.elements.get(child)?.frameId).toBe(id);
    // Left edge inside the frame hits; right edge (outside the frame) does not.
    expect(editor.elements.hitTest({ x: 350, y: 170 })[0]).toBe(child);
    expect(editor.elements.hitTest({ x: 450, y: 170 })).toEqual([]);
  });

  test('frames are hit on their border and label, not inside', () => {
    const { editor } = setupEditor();
    const id = frame(editor);
    expect(editor.elements.hitTest({ x: 250, y: 200 })).toEqual([]);
    expect(editor.elements.hitTest({ x: 100, y: 200 })).toEqual([id]);
    expect(editor.elements.hitTest({ x: 110, y: 88 })).toEqual([id]);
  });

  test('dragging a frame with the selection tool previews and commits child moves', () => {
    const { editor } = setupEditor();
    const id = frame(editor);
    const child = rect(editor, 150, 150);
    const pointer = new Pointer(editor);
    pointer.down(100, 200);
    pointer.move(130, 200);
    pointer.move(150, 200);
    expect(editor.interactions.effective(child)?.x).toBe(200);
    expect(editor.elements.get(child)?.x).toBe(150);
    pointer.up(150, 200);
    expect(editor.elements.get(id)?.x).toBe(150);
    expect(editor.elements.get(child)?.x).toBe(200);
  });

  test('the frame tool draws a frame around existing elements', () => {
    const { editor } = setupEditor();
    const child = rect(editor, 150, 150);
    editor.tools.activate('core.frame');
    new Pointer(editor).drag([100, 100], [400, 300]);
    const created = editor.elements.query({ type: 'core.frame' })[0];
    expect(created).toBeDefined();
    expect(editor.elements.get(child)?.frameId).toBe(created?.id);
  });

  test('frames do not nest and remote changes are not adjusted', () => {
    const { editor } = setupEditor();
    const outer = frame(editor, 0, 0, 1000, 1000);
    const inner = frame(editor, 100, 100, 100, 100);
    expect(editor.elements.get(inner)?.frameId).toBeUndefined();

    const remote = createEditor({ idGenerator: idGenerator('remote') });
    remote.document.load(editor.document.serialize());
    const changes: unknown[] = [];
    remote.events.on('document.change', (event) => changes.push(event.changeSet));
    editor.events.on('document.change', (event) => {
      if (event.changeSet.origin.kind !== 'remote') {
        remote.sync.applyChanges(event.changeSet, { trust: 'authoritative' });
      }
    });
    const child = rect(editor, 20, 20);
    expect(remote.elements.get(child)?.frameId).toBe(outer);
    editor.elements.update(outer, { x: 10 });
    expect(remote.elements.get(child)?.x).toBe(30);
    expect(changes).toHaveLength(2);
  });

  test('autoAssign can be turned off; assign sets membership explicitly', () => {
    const { editor } = setupEditor();
    editor.frames.configure({ autoAssign: false });
    const id = frame(editor);
    const child = rect(editor, 150, 150);
    expect(editor.elements.get(child)?.frameId).toBeUndefined();
    editor.frames.assign([child], id);
    expect(editor.elements.get(child)?.frameId).toBe(id);
    expect(() => editor.frames.assign([child], child)).toThrow();
  });

  test('renames through the name editing state', () => {
    const { editor } = setupEditor();
    const id = frame(editor);
    const events: string[] = [];
    editor.events.on('frame.editing', (event) => events.push(event.state));
    editor.frames.startEditingName(id);
    expect(editor.frames.editingName()).toBe(id);
    editor.frames.stopEditingName('  Map  ');
    expect(editor.elements.get(id)?.name).toBe('Map');
    expect(editor.elements.describe(id)?.label).toBe('Map');
    editor.frames.startEditingName(id);
    editor.frames.stopEditingName('');
    expect(editor.elements.get(id)?.name).toBeUndefined();
    expect(events).toEqual(['start', 'end', 'start', 'end']);
  });

  test('serializes frameId and survives a round trip', () => {
    const { editor } = setupEditor();
    const id = frame(editor);
    const child = rect(editor, 150, 150);
    const copy = createEditor();
    copy.document.load(editor.document.serialize());
    expect(copy.elements.get(child)?.frameId).toBe(id);
    expect(copy.frames.children(id)).toEqual([child]);
  });

  test('wrap puts the elements in a new padded frame just below them', () => {
    const { editor } = setupEditor();
    const below = rect(editor, 0, 0);
    const first = rect(editor, 100, 100);
    const second = rect(editor, 200, 150);
    const id = editor.frames.wrap([second, first]);

    expect(editor.elements.get(id)).toMatchObject({ x: 84, y: 84, w: 172, h: 122 });
    expect(new Set(editor.frames.children(id))).toEqual(new Set([first, second]));
    expect(editor.elements.inRenderOrder().map((element) => element.id)).toEqual([
      below,
      id,
      first,
      second,
    ]);

    editor.history.undo();
    expect(editor.elements.get(id)).toBeUndefined();
    expect(editor.elements.get(first)?.frameId).toBeUndefined();
  });

  test('wrap takes elements out of their previous frame and the command skips frames', () => {
    const { editor } = setupEditor();
    const outer = frame(editor);
    const child = rect(editor, 150, 150);
    expect(editor.elements.get(child)?.frameId).toBe(outer);

    editor.selection.set([child]);
    expect(editor.commands.canExecute('core.frame.wrap')).toBe(true);
    void editor.commands.execute('core.frame.wrap');
    const [wrapper] = editor.selection.get();
    expect(wrapper).not.toBe(outer);
    expect(editor.elements.get(child)?.frameId).toBe(wrapper);

    editor.selection.set([outer]);
    expect(editor.commands.canExecute('core.frame.wrap')).toBe(false);
  });

  test('a selected frame can select or release all its elements', () => {
    const { editor } = setupEditor();
    const id = frame(editor);
    const first = rect(editor, 150, 150);
    const second = rect(editor, 250, 150);
    const locked = rect(editor, 200, 220);
    editor.elements.update(locked, { locked: true });

    editor.selection.set([first]);
    expect(editor.commands.canExecute('core.frame.selectChildren')).toBe(false);
    expect(editor.commands.canExecute('core.frame.removeChildren')).toBe(false);

    editor.selection.set([id]);
    void editor.commands.execute('core.frame.selectChildren');
    expect(new Set(editor.selection.get())).toEqual(new Set([first, second]));

    editor.selection.set([id]);
    void editor.commands.execute('core.frame.removeChildren');
    expect(editor.frames.children(id)).toEqual([]);
    expect(editor.elements.get(first)?.frameId).toBeUndefined();
    expect(editor.elements.get(locked)?.frameId).toBeUndefined();
    expect(editor.commands.canExecute('core.frame.selectChildren')).toBe(false);

    editor.history.undo();
    expect(new Set(editor.frames.children(id))).toEqual(new Set([first, second, locked]));
  });
});

describe('frames controller in isolation', () => {
  test('runs against a stub editor slice, without a full editor', () => {
    const records = new Map<string, ElementRecord>();
    const record = (id: string, x: number, frameId?: ElementId): ElementRecord => ({
      kind: 'element',
      id: asElementId(id),
      type: frameId === undefined && id.startsWith('frame') ? 'core.frame' : 'core.rectangle',
      typeVersion: 1,
      layerId: asLayerId('layer'),
      order: asOrderKey('a0'),
      x,
      y: 0,
      w: 10,
      h: 10,
      rotation: 0,
      flipX: false,
      flipY: false,
      hidden: false,
      locked: false,
      opacity: 1,
      props: {},
      ...(frameId === undefined ? {} : { frameId }),
    });
    records.set('frame', record('frame', 0));
    records.set('child', record('child', 2, asElementId('frame')));
    const events: string[] = [];
    const controller = new FramesController({
      editor: {
        elements: {
          get: (id: string) => records.get(id),
          boundsFor: () => ({ minX: 0, minY: 0, maxX: 0, maxY: 0 }),
          intersecting: () => [],
        },
        transact: () => undefined,
      } as never,
      extensionEditor: undefined,
      scheduler: { request: () => 0, cancel: () => undefined, now: () => 0 },
      platform: 'other',
      emit: (name) => events.push(name),
      nextId: () => 'id',
      report: () => undefined,
    });
    controller.rebuild(records.values());
    expect(controller.api.children(asElementId('frame'))).toEqual([asElementId('child')]);
    const moved = controller.derivePreviews(
      new Map<ElementId, ElementRecord>([
        [asElementId('frame'), { ...defined(records.get('frame')), x: 5 }],
      ]),
    );
    expect(moved.get(asElementId('child'))).toEqual({ x: 7, y: 0 });
  });
});
