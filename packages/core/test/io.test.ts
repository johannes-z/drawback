import { describe, expect, test } from 'bun:test';
import {
  asLayerId,
  NotFoundError,
  PermissionDeniedError,
  ValidationError,
  type AnyEditor,
  type AssetRecord,
  type AssetUploader,
  type ElementId,
} from '../src/index.js';
import { idGenerator, setupEditor } from './helpers.js';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function pngBlob(size = 64): Blob {
  const bytes = new Uint8Array(size);
  bytes.set(PNG);
  return new Blob([bytes], { type: 'image/png' });
}

function scene(editor: AnyEditor) {
  const a = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 40, h: 40 });
  const b = editor.elements.create({ type: 'core.rectangle', x: 60, y: 0, w: 40, h: 40 });
  editor.groups.group([a, b]);
  editor.grid.set({ type: 'square', size: 25 });
  const asset = editor.assets.register({
    src: 'https://cdn.example.com/map.png',
    width: 64,
    height: 64,
  });
  editor.elements.create({
    type: 'core.image',
    x: 0,
    y: 100,
    w: 64,
    h: 64,
    props: { assetId: asset, naturalWidth: 64, naturalHeight: 64 },
  } as never);
  return { a, b, asset };
}

describe('document files', () => {
  test('export and replace-import round-trip and keep blocks separate', () => {
    const { editor } = setupEditor();
    scene(editor);
    void editor.viewport.set({ x: 10, y: 20, zoom: 2 });
    const file = editor.io.exportDocument({ preferences: true, view: true, meta: { app: 'test' } });
    expect(Object.keys(file).sort()).toEqual([
      'document',
      'format',
      'formatVersion',
      'meta',
      'preferences',
      'view',
    ]);
    expect(file.view).toEqual({ viewport: { x: 10, y: 20, zoom: 2 } });
    const json = editor.io.stringify(file);
    expect(json).not.toContain('selection');

    const { editor: other } = setupEditor({ idGenerator: idGenerator('other') });
    const report = other.io.importDocument(json);
    expect(report).toMatchObject({
      mode: 'replace',
      elements: 3,
      groups: 1,
      assets: 1,
      viewApplied: false,
    });
    expect(other.document.serialize()).toEqual(editor.document.serialize());
    expect(other.grid.get()).toMatchObject({ type: 'square', size: 25 });
    expect(other.viewport.get().zoom).toBe(1);

    other.io.importDocument(file, { applyView: true, applyPreferences: true });
    expect(other.viewport.get()).toMatchObject({ x: 10, y: 20, zoom: 2 });
    expect(other.grid.visible()).toBe(true);
  });

  test('failed imports leave the document unchanged', () => {
    const { editor } = setupEditor();
    scene(editor);
    const before = editor.document.serialize();
    const file = editor.io.exportDocument();
    const broken = {
      ...file,
      document: {
        ...file.document,
        records: [...file.document.records, { kind: 'element', id: 'bad', type: 'core.rectangle' }],
      },
    };
    expect(() => editor.io.importDocument(broken)).toThrow(ValidationError);
    expect(() => editor.io.importDocument(broken, { mode: 'merge' })).toThrow(ValidationError);
    expect(() => editor.io.importDocument('{not json')).toThrow(ValidationError);
    expect(() => editor.io.importDocument({ ...file, formatVersion: 2 })).toThrow(ValidationError);
    expect(editor.document.serialize()).toEqual(before);

    editor.modes.set('view');
    expect(() => editor.io.importDocument(file)).toThrow(PermissionDeniedError);
    expect(() => editor.io.importDocument(file, { mode: 'merge' })).toThrow();
    expect(editor.document.serialize()).toEqual(before);
  });

  test('merge import adds layers with new ids and reuses assets', () => {
    const { editor: source } = setupEditor();
    scene(source);
    const file = source.io.exportDocument();
    const { editor } = setupEditor({ idGenerator: idGenerator('merge') });
    editor.elements.create({ type: 'core.ellipse', x: 0, y: 0, w: 10, h: 10 });
    const layersBefore = editor.layers.list().length;
    const report = editor.io.importDocument(file, { mode: 'merge' });
    expect(report.mode).toBe('merge');
    expect(editor.layers.list().length).toBe(layersBefore + 1);
    expect(editor.elements.query()).toHaveLength(4);
    expect(editor.grid.get().type).toBe('none');
    editor.io.importDocument(file, { mode: 'merge', mergeSettings: true });
    expect(editor.assets.list()).toHaveLength(1);
    expect(editor.grid.get().type).toBe('square');
    expect(editor.history.entries().at(-2)?.label).toBe('Import');
    const ids = new Set(editor.elements.query().map((element) => element.id));
    expect(ids.size).toBe(7);
  });

  test('merge import nests the file inside a given layer', () => {
    const { editor: source } = setupEditor();
    source.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 40, h: 40 });
    const extra = source.layers.create({ name: 'Notes' });
    source.layers.create({ name: 'Inner', parentId: extra });
    source.layers.setActive(extra);
    source.elements.create({ type: 'core.ellipse', x: 0, y: 0, w: 10, h: 10 });
    const file = source.io.exportDocument();
    const { editor } = setupEditor({ idGenerator: idGenerator('into') });
    const host = editor.layers.create({ name: 'Imported' });
    const existing = editor.layers.create({ name: 'Existing', parentId: host });
    const topBefore = editor.layers.list().filter((layer) => layer.parentId === undefined);

    editor.io.importDocument(file, { mode: 'merge', into: host });

    expect(editor.layers.list().filter((layer) => layer.parentId === undefined)).toEqual(topBefore);
    const children = editor.layers.list().filter((layer) => layer.parentId === host);
    expect(children.map((layer) => layer.id)[0]).toBe(existing);
    expect(children.slice(1).map((layer) => layer.name)).toEqual(
      source.layers
        .list()
        .filter((layer) => layer.parentId === undefined)
        .map((layer) => layer.name),
    );
    const notes = children.find((layer) => layer.name === 'Notes');
    expect(editor.layers.list().find((layer) => layer.name === 'Inner')?.parentId).toBe(notes?.id);
    expect(editor.elements.query()).toHaveLength(2);
    expect(() =>
      editor.io.importDocument(file, { mode: 'merge', into: asLayerId('missing') }),
    ).toThrow(NotFoundError);
  });

  test('merge import can put content into the layers the document already has', () => {
    const { editor: source } = setupEditor();
    const base = source.layers.list()[0]!.id;
    const sub = source.layers.create({ name: 'Sub', parentId: base });
    source.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 40, h: 40 });
    source.layers.setActive(sub);
    source.elements.create({ type: 'core.ellipse', x: 0, y: 0, w: 10, h: 10 });
    const file = source.io.exportDocument();
    const { editor } = setupEditor({ idGenerator: idGenerator('reuse') });
    editor.transact((transaction) => transaction.layers.create({ id: base, name: 'Base' }));
    const layersBefore = editor.layers.list().length;

    editor.io.importDocument(file, { mode: 'merge', reuseLayers: true });

    expect(editor.layers.list()).toHaveLength(layersBefore + 1);
    const imported = editor.layers.list().find((layer) => layer.name === 'Sub');
    expect(imported?.parentId).toBe(base);
    expect(imported?.id).not.toBe(sub);
    expect(editor.elements.query({ layerId: base }).map((element) => element.type)).toEqual([
      'core.rectangle',
    ]);
    expect(editor.elements.query({ layerId: imported!.id }).map((element) => element.type)).toEqual(
      ['core.ellipse'],
    );
  });

  test('unknown element types survive and migrations upgrade old files', () => {
    const { editor } = setupEditor();
    const file = editor.io.exportDocument();
    const layerId = editor.layers.list()[0]!.id;
    const unknown = {
      kind: 'element',
      id: 'mystery',
      type: 'example.mystery',
      typeVersion: 1,
      layerId,
      order: 'a0',
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      rotation: 0,
      flipX: false,
      flipY: false,
      hidden: false,
      locked: false,
      opacity: 1,
      props: { anything: true },
    };
    const report = editor.io.importDocument({
      ...file,
      document: { ...file.document, records: [...file.document.records, unknown] },
    });
    expect(report.unknownTypes).toEqual(['example.mystery']);
    expect(editor.document.get('element', 'mystery')).toBeDefined();

    const legacy = { format: 'interactive-canvas-file', formatVersion: 0, doc: file.document };
    expect(() => editor.io.parse(legacy)).toThrow(ValidationError);
    const stop = editor.io.registerDocumentMigration(0, (old) => ({
      format: 'interactive-canvas-file',
      formatVersion: 0,
      document: old.doc ?? null,
    }));
    expect(editor.io.parse(legacy).document.id).toBe(file.document.id);
    stop();
    expect(() => editor.io.registerDocumentMigration(1, (old) => old)).toThrow(ValidationError);
  });
});

describe('bundles', () => {
  test('export embeds asset bytes and reports unfetchable assets', async () => {
    const { editor } = setupEditor();
    const { asset } = scene(editor);
    const missing = editor.assets.register({ src: 'https://cdn.example.com/missing.png' });
    const page = editor.assets.register({ src: 'https://cdn.example.com/login.png' });
    const { bundle, unembedded } = await editor.io.exportBundle({
      fetchAsset: async (record: AssetRecord) => {
        if (record.id === page) {
          return new Blob(['<!doctype html><p>Sign in']) as never;
        }

        if (record.id === missing) {
          throw new Error('HTTP 404');
        }

        return pngBlob() as never;
      },
    });
    expect(Object.keys(bundle.assets)).toEqual([asset]);
    expect(bundle.assets[asset]).toMatchObject({ bytes: 64 });
    expect(unembedded).toEqual([
      { id: missing, reason: 'HTTP 404' },
      { id: page, reason: 'The file is not a supported image.' },
    ]);
    expect(JSON.stringify(bundle.file)).not.toContain('data:');
  });

  test('import turns embedded assets into pending uploads', async () => {
    const { editor: source } = setupEditor();
    const { asset } = scene(source);
    const { bundle } = await source.io.exportBundle({ fetchAsset: async () => pngBlob() as never });
    const { editor } = setupEditor({ idGenerator: idGenerator('bundle') });
    const uploads: string[] = [];
    const uploader: AssetUploader = {
      upload: async (_file, context) => {
        uploads.push(context.assetId);
        return { src: `https://uploads.example.com/${context.assetId}.png` };
      },
    };
    editor.assets.configure({ uploader });
    const report = await editor.io.importBundle(editor.io.stringify(bundle));
    expect(report.pendingAssets).toEqual([asset]);
    await editor.assets.flush();
    expect(uploads).toEqual([asset]);
    expect(editor.assets.get(asset as never)?.src).toBe(`https://uploads.example.com/${asset}.png`);
    expect(JSON.stringify(editor.document.serialize())).not.toContain('data:');

    const merged = await editor.io.importBundle(bundle, { mode: 'merge' });
    expect(merged.mode).toBe('merge');
    expect(editor.elements.query().length).toBe(6);
  });

  test('bundle limits and validation', async () => {
    const { editor } = setupEditor();
    scene(editor);
    const { bundle, unembedded } = await editor.io.exportBundle({
      maxBytes: 10,
      fetchAsset: async () => pngBlob() as never,
    });
    expect(Object.keys(bundle.assets)).toHaveLength(0);
    expect(unembedded[0]?.reason).toContain('bundle limit');

    const forged = {
      ...bundle,
      assets: { x: { mime: 'image/png', bytes: 5, data: btoa('hello') } },
    };
    const { editor: target } = setupEditor({ idGenerator: idGenerator('t') });
    await expect(target.io.importBundle(forged)).rejects.toThrow(ValidationError);
    await expect(
      target.io.importBundle({ ...forged, assets: { x: { mime: 'image/png', data: '%%%' } } }),
    ).rejects.toThrow(ValidationError);
    expect(target.elements.query()).toHaveLength(0);
    void ([] as ElementId[]);
  });
});
