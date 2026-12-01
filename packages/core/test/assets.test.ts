import { describe, expect, test } from 'bun:test';
import {
  PendingAssetsError,
  PermissionDeniedError,
  ValidationError,
  sniffImageType,
  type AnyEditor,
  type AssetId,
  type AssetLoader,
  type AssetStateEvent,
  type AssetUploader,
  type ChangeSet,
  type ElementId,
} from '../src/index.js';
import { setupEditor } from './helpers.js';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function png(size = 64): File {
  const bytes = new Uint8Array(size);
  bytes.set(PNG);
  return new File([bytes], 'picture.png', { type: 'image/png' });
}

interface FakeLoader extends AssetLoader {
  readonly loads: string[];
  readonly released: string[];
  fail: Set<string>;
  hold: boolean;
  resolveHeld(): void;
}

function fakeLoader(dimensions = { width: 400, height: 200 }): FakeLoader {
  const held: (() => void)[] = [];
  const loader: FakeLoader = {
    loads: [],
    released: [],
    fail: new Set(),
    hold: false,
    resolveHeld: () => {
      for (const release of held.splice(0)) {
        release();
      }
    },
    async load(request) {
      const key = request.source.kind === 'url' ? request.source.url : 'blob';
      loader.loads.push(key);

      if (loader.hold) {
        await new Promise<void>((resolve) => held.push(resolve));
      }

      if (request.signal.aborted) {
        throw new Error('aborted');
      }

      if (loader.fail.has(key)) {
        throw new Error(`failed ${key}`);
      }

      return dimensions;
    },
    async probe() {
      return dimensions;
    },
    release(id) {
      loader.released.push(id);
    },
  };
  return loader;
}

function fakeUploader(): AssetUploader & {
  calls: string[];
  fail: boolean;
  gate?: Promise<void> | undefined;
} {
  const uploader = {
    calls: [] as string[],
    fail: false,
    gate: undefined as Promise<void> | undefined,
    async upload(_file: unknown, context: { assetId: AssetId }) {
      uploader.calls.push(context.assetId);
      await uploader.gate;

      if (uploader.fail) {
        throw new Error('upload failed');
      }

      return { src: `https://cdn.example.com/${context.assetId}.png` };
    },
  };
  return uploader;
}

async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function changeLog(editor: AnyEditor): ChangeSet[] {
  const log: ChangeSet[] = [];
  editor.events.on('transaction.commit', (event) => log.push(event.changeSet));
  return log;
}

describe('asset validation', () => {
  test('rejects runtime-only and unsafe sources', () => {
    const { editor } = setupEditor();
    for (const src of ['blob:https://x/1', 'data:image/png;base64,AA', 'javascript:alert(1)']) {
      expect(() => editor.assets.register({ src })).toThrow(ValidationError);
    }

    expect(() => editor.assets.register({ src: 'fumble-asset:1' })).toThrow(ValidationError);
    editor.assets.configure({ schemes: ['fumble-asset'] });
    const id = editor.assets.register({ src: 'fumble-asset:1' });
    expect(editor.assets.get(id)).toMatchObject({ status: 'ready', src: 'fumble-asset:1' });
    const blob = editor.sync.applyChanges({
      format: 'interactive-canvas-changes',
      formatVersion: 1,
      id: 'blob',
      origin: { kind: 'remote' },
      ops: [
        {
          op: 'put',
          record: { kind: 'asset', id: 'x', type: 'image', status: 'ready', src: 'blob:abc' },
        },
      ],
    });
    expect(blob.status).toBe('rejected');
    expect(() => editor.assets.register({ src: '/a.png', mime: 'text/html' })).toThrow(
      ValidationError,
    );
  });

  test('sniffs image types from bytes', () => {
    expect(sniffImageType(new Uint8Array(PNG))).toBe('image/png');
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageType(new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="x">'))).toBe(
      'image/svg+xml',
    );
    expect(sniffImageType(new TextEncoder().encode('<html><script>'))).toBeUndefined();
  });

  test('file checks: type, size and SVG opt-in', async () => {
    const { editor } = setupEditor();
    await expect(editor.assets.addFile(new File(['hello'], 'a.png'))).rejects.toThrow(
      ValidationError,
    );
    const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], 'a.svg');
    await expect(editor.assets.addFile(svg)).rejects.toThrow(ValidationError);
    editor.assets.configure({ allowSvg: true, maxFileBytes: 60 });
    await expect(editor.assets.addFile(png(64))).rejects.toThrow(ValidationError);
    const id = await editor.assets.addFile(svg);
    expect(editor.assets.get(id)?.mime).toBe('image/svg+xml');
  });

  test('requires core.edit.assets for local asset changes', () => {
    const { editor } = setupEditor();
    editor.modes.set('view');
    expect(() => editor.assets.register({ src: '/a.png' })).toThrow(PermissionDeniedError);
    editor.modes.set('edit');
    editor.permissions.setResolver((target, computed) =>
      target.kind === 'editor' ? computed.without('core.edit.assets') : computed,
    );
    expect(() => editor.assets.register({ src: '/a.png' })).toThrow(PermissionDeniedError);
    const checked = editor.sync.applyChanges(
      {
        format: 'interactive-canvas-changes',
        formatVersion: 1,
        id: 'remote-asset',
        origin: { kind: 'remote' },
        ops: [
          {
            op: 'put',
            record: { kind: 'asset', id: 'r', type: 'image', status: 'ready', src: '/r.png' },
          },
        ],
      },
      { origin: { kind: 'remote', peerId: 'p' }, trust: 'checked' },
    );
    expect(checked.status).toBe('rejected');
  });
});

describe('asset loading', () => {
  test('deduplicates loads, reports states and releases', async () => {
    const { editor } = setupEditor();
    const loader = fakeLoader();
    loader.hold = true;
    editor.assets.setLoader(loader);
    const states: AssetStateEvent[] = [];
    editor.events.on('asset.state', (event) => states.push(event));
    const id = editor.assets.register({ src: 'https://example.com/a.png' });
    expect(editor.assets.state(id)).toBe('idle');
    const first = editor.assets.load(id);
    const second = editor.assets.load(id);
    expect(editor.assets.state(id)).toBe('loading');
    await settle();
    loader.resolveHeld();
    await Promise.all([first, second]);
    expect(loader.loads).toEqual(['https://example.com/a.png']);
    expect(editor.assets.state(id)).toBe('ready');
    await editor.assets.load(id);
    expect(loader.loads).toHaveLength(1);
    editor.assets.release(id);
    expect(loader.released).toEqual([id]);
    expect(editor.assets.state(id)).toBe('idle');
    expect(states.map((event) => event.state)).toEqual(['idle', 'loading', 'ready', 'idle']);
    expect(editor.assets.state('nope' as AssetId)).toBe('missing');
  });

  test('errors, retries and re-resolves through the resolver', async () => {
    const { editor } = setupEditor();
    editor.events.on('error', () => undefined);
    const loader = fakeLoader();
    editor.assets.setLoader(loader);
    let version = 0;
    editor.assets.configure({
      schemes: ['host'],
      resolver: {
        resolve: (asset) => {
          version += 1;
          return {
            url: `https://signed.example.com/${asset.id}?v=${version}`,
            expiresAt: Date.now() + 60_000,
          };
        },
      },
    });
    const id = editor.assets.register({ src: 'host:1' });
    loader.fail.add(`https://signed.example.com/${id}?v=1`);
    await editor.assets.load(id);
    expect(loader.loads).toEqual([
      `https://signed.example.com/${id}?v=1`,
      `https://signed.example.com/${id}?v=2`,
    ]);
    expect(editor.assets.state(id)).toBe('ready');

    const broken = editor.assets.register({ src: 'host:2' });
    loader.fail.add(`https://signed.example.com/${broken}?v=3`);
    loader.fail.add(`https://signed.example.com/${broken}?v=4`);
    await editor.assets.load(broken);
    expect(editor.assets.state(broken)).toBe('error');
    await editor.assets.retry(broken);
    expect(editor.assets.state(broken)).toBe('ready');
  });

  test('tells the resolver whether it resolves for display or export', async () => {
    const { editor } = setupEditor();
    const loader = fakeLoader();
    editor.assets.setLoader(loader);
    editor.assets.configure({
      resolver: {
        resolve: (asset, { purpose }) => ({
          url: purpose === 'display' ? `${asset.src}.webp` : (asset.src ?? ''),
        }),
      },
    });
    const id = editor.assets.register({ src: '/map.png' });
    await editor.assets.load(id);
    expect(loader.loads).toEqual(['/map.png.webp']);
    expect(await editor.assets.source(id, { purpose: 'export' })).toEqual({
      kind: 'url',
      url: '/map.png',
    });
    expect(await editor.assets.source(id)).toEqual({ kind: 'url', url: '/map.png.webp' });
  });

  test('aborts in-flight loads on document load and dispose', async () => {
    const { editor } = setupEditor();
    const loader = fakeLoader();
    loader.hold = true;
    editor.assets.setLoader(loader);
    const id = editor.assets.register({ src: '/slow.png' });
    const pending = editor.assets.load(id);
    await settle();
    editor.dispose();
    loader.resolveHeld();
    await pending;
    expect(loader.released).toContain(id);
  });
});

describe('pending flow', () => {
  test('local files stay runtime-only until the uploader makes them durable', async () => {
    const { editor } = setupEditor();
    const loader = fakeLoader();
    const uploader = fakeUploader();
    let open: () => void = () => undefined;
    uploader.gate = new Promise((resolve) => {
      open = resolve;
    });
    editor.assets.setLoader(loader);
    editor.assets.configure({ uploader });
    const log = changeLog(editor);
    const id = await editor.images.insert({ file: png(), x: 0, y: 0 });
    const image = editor.elements.get(id);
    const assetId = (image?.props as { assetId?: AssetId } | undefined)?.assetId as AssetId;
    expect(editor.assets.get(assetId)).toMatchObject({
      status: 'pending',
      width: 400,
      height: 200,
    });
    expect(image).toMatchObject({ w: 400, h: 200, aspectLocked: true });
    expect(editor.assets.state(assetId)).toBe('pending');
    expect(() => editor.document.serialize()).toThrow(PendingAssetsError);
    expect(
      editor.document.serialize({ pendingAssets: 'omit' }).records.some((r) => r.kind === 'asset'),
    ).toBe(false);
    expect(
      editor.document.serialize({ pendingAssets: 'keep' }).records.some((r) => r.kind === 'asset'),
    ).toBe(true);
    await editor.assets.load(assetId);
    expect(editor.assets.info(assetId)).toMatchObject({
      state: 'pending',
      decoded: true,
      local: true,
    });

    open();
    await editor.assets.flush();
    expect(editor.assets.get(assetId)).toMatchObject({
      status: 'ready',
      src: `https://cdn.example.com/${assetId}.png`,
    });
    expect(editor.history.entries()).toHaveLength(1);
    expect(JSON.stringify(log)).not.toContain('blob:');
    expect(JSON.stringify(editor.document.serialize())).not.toContain('blob:');

    editor.history.undo();
    expect(editor.assets.get(assetId)).toBeUndefined();
    expect(editor.elements.get(id)).toBeUndefined();
  });

  test('upload failure, retry and flush without an uploader', async () => {
    const { editor } = setupEditor();
    editor.events.on('error', () => undefined);
    const uploader = fakeUploader();
    uploader.fail = true;
    const id = await editor.assets.addFile(png());
    await expect(editor.assets.flush()).rejects.toThrow(PendingAssetsError);
    editor.assets.configure({ uploader });
    await settle();
    expect(editor.assets.state(id)).toBe('error');
    uploader.fail = false;
    await editor.assets.retry(id);
    expect(editor.assets.get(id)?.status).toBe('ready');
    expect(uploader.calls).toEqual([id, id]);
  });
});

describe('references', () => {
  function image(editor: AnyEditor, assetId: AssetId, layerId?: string): ElementId {
    return editor.elements.create({
      type: 'core.image',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      ...(layerId === undefined ? {} : { layerId: layerId as never }),
      props: { assetId, naturalWidth: 10, naturalHeight: 10 },
    } as never);
  }

  test('tracks shared references and never deletes assets', () => {
    const { editor } = setupEditor();
    const unreferenced: string[] = [];
    editor.events.on('asset.unreferenced', (event) => unreferenced.push(event.id));
    const asset = editor.assets.register({ src: '/a.png' });
    const a = image(editor, asset);
    const b = image(editor, asset);
    expect([...editor.assets.references(asset)].sort()).toEqual([a, b].sort());
    expect(editor.assets.unreferenced()).toEqual([]);
    editor.elements.delete(a);
    expect(unreferenced).toEqual([]);
    editor.elements.delete(b);
    expect(unreferenced).toEqual([asset]);
    expect(editor.assets.get(asset)).toBeDefined();
    expect(editor.assets.unreferenced()).toEqual([asset]);
  });

  test('referencedBy filters by layer, hidden state and actor visibility', () => {
    const { editor } = setupEditor();
    const gm = editor.layers.create({ name: 'GM', data: { 'example.gmOnly': true } });
    const map = editor.layers.create({ name: 'Map' });
    const secret = editor.assets.register({ src: '/secret.png' });
    const open = editor.assets.register({ src: '/open.png' });
    const hidden = editor.assets.register({ src: '/hidden.png' });
    image(editor, secret, gm);
    image(editor, open, map);
    const hiddenElement = image(editor, hidden, map);
    editor.elements.update(hiddenElement, { hidden: true });
    editor.permissions.setResolver((target, computed, context) => {
      const role = (context.actor as { role?: string } | undefined)?.role;
      const layer =
        target.kind === 'element' && target.record?.kind === 'element'
          ? context.editor.layers.get(target.record.layerId)
          : undefined;
      return role === 'player' && layer?.data?.['example.gmOnly'] === true
        ? computed.without('core.view')
        : computed;
    });

    expect([...editor.assets.referencedBy()].sort()).toEqual([open, secret].sort());
    expect(editor.assets.referencedBy({ visibleTo: { role: 'player' } })).toEqual([open]);
    expect(editor.assets.referencedBy({ layerIds: [gm] })).toEqual([secret]);
    expect([...editor.assets.referencedBy({ includeHidden: true })].sort()).toEqual(
      [hidden, open, secret].sort(),
    );
    expect(editor.permissions.can('core.view', editor.elements.query()[0]?.id)).toBe(true);
  });
});
