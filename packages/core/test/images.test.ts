import { describe, expect, test } from 'bun:test';
import {
  ValidationError,
  defineMask,
  readImageProps,
  type AnyEditor,
  type AssetId,
  type ElementId,
  type ElementRecord,
} from '../src/index.js';
import { Pointer, key, setupEditor } from './helpers.js';

function element(editor: AnyEditor, id: ElementId): ElementRecord {
  const record = editor.elements.get(id);

  if (record === undefined) {
    throw new Error(`Missing ${id}`);
  }

  return record;
}

async function placeImage(editor: AnyEditor, options: { x?: number; y?: number; w?: number } = {}) {
  const assetId = editor.assets.register({ src: '/photo.png', width: 400, height: 200 });
  const id = await editor.images.insert({ assetId, x: 300, y: 200, w: 200, ...options });
  return { id, assetId };
}

describe('image element', () => {
  test('inserts with natural size, aspect lock and placement', async () => {
    const { editor } = setupEditor();
    const { id } = await placeImage(editor);
    expect(element(editor, id)).toMatchObject({
      x: 200,
      y: 150,
      w: 200,
      h: 100,
      aspectLocked: true,
    });
    expect(readImageProps(element(editor, id))).toMatchObject({
      naturalWidth: 400,
      naturalHeight: 200,
    });
    expect(editor.elements.capabilities(id).resize).toBe('uniform');
    await expect(editor.images.insert({ url: '/x.png', assetId: 'a' as AssetId })).rejects.toThrow(
      ValidationError,
    );
  });

  test('host can veto insertions', async () => {
    const { editor } = setupEditor();
    editor.assets.configure({ beforeInsert: (request) => request.source !== 'url' });
    await expect(editor.images.insert({ url: 'https://example.com/a.png' })).rejects.toThrow(
      ValidationError,
    );
  });

  test('crop handles shrink the frame in source space and merge into one entry', async () => {
    const { editor } = setupEditor();
    const { id } = await placeImage(editor);
    const pointer = new Pointer(editor);
    editor.selection.set([id]);
    editor.images.startCrop(id);
    expect(editor.images.cropping()).toEqual({ id });
    const handles = editor.selection.handles();
    expect(handles.map((handle) => handle.id)).toContain('crop:e');
    const east = handles.find((handle) => handle.id === 'crop:e');
    pointer.drag([east!.position.x, east!.position.y], [east!.position.x - 50, east!.position.y]);
    let record = element(editor, id);
    expect(record).toMatchObject({ x: 200, w: 150, h: 100 });
    expect(readImageProps(record).crop).toEqual({ x: 0, y: 0, width: 300, height: 200 });

    const west = editor.selection.handles().find((handle) => handle.id === 'crop:w');
    pointer.drag([west!.position.x, west!.position.y], [west!.position.x + 50, west!.position.y]);
    record = element(editor, id);
    expect(record).toMatchObject({ x: 250, w: 100 });
    expect(readImageProps(record).crop).toEqual({ x: 100, y: 0, width: 200, height: 200 });

    pointer.drag([300, 200], [340, 200]);
    expect(readImageProps(element(editor, id)).crop?.x).toBe(20);
    expect(element(editor, id).x).toBe(250);
    expect(editor.history.entries().map((entry) => entry.label)).toEqual([
      'Add asset',
      'Insert image',
      'Crop image',
    ]);

    key(editor, 'Escape');
    expect(editor.images.cropping()).toBeUndefined();

    editor.images.resetCrop([id]);
    record = element(editor, id);
    expect(readImageProps(record).crop).toBeUndefined();
    expect(record).toMatchObject({ w: 200, h: 100 });
    expect(record.x).toBeCloseTo(240);
  });

  test('crop handles clamp to the source image', async () => {
    const { editor } = setupEditor();
    const { id } = await placeImage(editor);
    editor.selection.set([id]);
    editor.images.startCrop(id);
    const east = editor.selection.handles().find((handle) => handle.id === 'crop:e');
    new Pointer(editor).drag(
      [east!.position.x, east!.position.y],
      [east!.position.x + 200, east!.position.y],
    );
    expect(element(editor, id).w).toBe(200);
    expect(readImageProps(element(editor, id)).crop).toBeUndefined();
  });

  test('masks drive geometry and hit testing', async () => {
    const hexagon = defineMask('example.hexagon', {
      shape: (w, h) => ({
        kind: 'polygon',
        points: [
          { x: w / 4, y: 0 },
          { x: (3 * w) / 4, y: 0 },
          { x: w, y: h / 2 },
          { x: (3 * w) / 4, y: h },
          { x: w / 4, y: h },
          { x: 0, y: h / 2 },
        ],
      }),
    });
    const { editor } = setupEditor({ masks: [hexagon] });
    const { id } = await placeImage(editor);
    expect(editor.elements.hitTest({ x: 203, y: 153 })).toContain(id);
    editor.images.setMask([id], 'ellipse');
    expect(readImageProps(element(editor, id)).mask).toBe('ellipse');
    expect(editor.elements.hitTest({ x: 203, y: 153 })).not.toContain(id);
    expect(editor.elements.hitTest({ x: 300, y: 200 })).toContain(id);
    editor.images.setMask([id], 'example.hexagon');
    expect(editor.elements.geometry(id)?.shape.kind).toBe('polygon');
    editor.images.setMask([id], 'rect');
    expect(readImageProps(element(editor, id)).mask).toBeUndefined();
    expect(() => editor.images.setMask([id], 'example.unknown')).toThrow(ValidationError);
  });

  test('asset replacement updates natural size and clamps crops', async () => {
    const { editor } = setupEditor();
    const { id, assetId } = await placeImage(editor);
    editor.images.setCrop(id, { x: 200, y: 100, width: 200, height: 100 });
    await editor.assets.replace(assetId, '/smaller.png');
    editor.transact((transaction) =>
      transaction.assets.update(assetId, { width: 250, height: 120 }),
    );
    const props = readImageProps(element(editor, id));
    expect(props).toMatchObject({ naturalWidth: 250, naturalHeight: 120 });
    expect(props.crop).toEqual({ x: 200, y: 100, width: 50, height: 20 });
  });

  test('images.replace points one element at a new asset', async () => {
    const { editor } = setupEditor();
    const { id, assetId } = await placeImage(editor);
    const other = await editor.images.insert({ assetId, x: 0, y: 0 });
    await editor.images.replace(id, 'https://example.com/new.png');
    const replaced = readImageProps(element(editor, id));
    expect(replaced.assetId).not.toBe(assetId);
    expect(readImageProps(element(editor, other)).assetId).toBe(assetId);
    expect(element(editor, id).id).toBe(id);
    expect(editor.assets.get(replaced.assetId as AssetId)?.src).toBe('https://example.com/new.png');
  });

  test('image assets sync between editors', async () => {
    const { editor: a } = setupEditor();
    const { editor: b } = setupEditor();
    b.document.load(a.document.serialize());
    a.events.on('document.change', (event) =>
      b.sync.applyChanges(JSON.parse(JSON.stringify(event.changeSet)), {
        origin: { kind: 'remote', peerId: 'a' },
      }),
    );
    const { id, assetId } = await placeImage(a);
    a.images.setCrop(id, { x: 10, y: 10, width: 100, height: 50 });
    expect(b.assets.get(assetId)).toEqual(a.assets.get(assetId));
    expect(b.elements.get(id)).toEqual(a.elements.get(id));
    expect(b.assets.references(assetId)).toEqual([id]);
  });
});

describe('image permissions', () => {
  test('crop needs resize rights, masks need style rights, sources need content rights', async () => {
    const { editor } = setupEditor();
    const { id } = await placeImage(editor);
    editor.permissions.setResolver((target, computed) =>
      target.kind === 'element'
        ? computed.without('core.resize').without('core.edit.style')
        : computed,
    );
    expect(() => editor.images.setCrop(id, { x: 0, y: 0, width: 100, height: 100 })).toThrow();
    expect(() => editor.images.setMask([id], 'ellipse')).toThrow();
    expect(editor.images.canCrop(id)).toBe(false);
    await editor.images.replace(id, '/other.png');
    expect(readImageProps(element(editor, id)).naturalWidth).toBe(0);
  });
});
