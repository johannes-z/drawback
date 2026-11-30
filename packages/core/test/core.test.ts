import { describe, expect, test } from 'bun:test';
import { number, object, string } from 'valibot';
import { createEditor as createPublicEditor } from '@drawback/core';
import {
  asLayerId,
  asOrderKey,
  asElementId,
  createChangeSet,
  createEditor,
  defineElement,
  DOCUMENT_FORMAT,
  DOCUMENT_FORMAT_VERSION,
  type ElementProps,
  type ElementRecord,
} from '../src/index.js';

declare module '../src/index.js' {
  interface ElementTypes {
    'test.augmented': { readonly value: string };
  }
}

const augmentedProps: ElementProps<'test.augmented'> = { value: 'typed' };
void augmentedProps;

function createIdGenerator(prefix: string): () => string {
  let next = 0;
  return () => `${prefix}-${++next}`;
}

const tokenElement = defineElement({
  type: 'test.token',
  version: 1,
  schema: object({
    characterId: string(),
    health: number(),
  }),
  defaults: () => ({ characterId: 'unknown', health: 10 }),
});

describe('headless document engine', () => {
  test('exposes a headless public package entry point', () => {
    const editor = createPublicEditor({ idGenerator: createIdGenerator('public') });

    expect(editor.document.snapshot().records).toHaveLength(1);
    editor.dispose();
  });

  test('replicates create, update, and delete changes between editors', () => {
    const sender = createEditor({
      elements: [tokenElement],
      idGenerator: createIdGenerator('sender'),
    });
    const receiver = createEditor({
      elements: [tokenElement],
      document: sender.document.serialize(),
      idGenerator: createIdGenerator('receiver'),
    });
    const stopSync = sender.document.onChange((changeSet) => {
      expect(receiver.sync.applyChanges(changeSet).status).toBe('applied');
    });

    const id = sender.elements.create({
      type: 'test.token',
      x: -40,
      y: 12,
      w: 32,
      h: 32,
      props: { characterId: 'character-1', health: 12 },
    });

    sender.elements.update(id, {
      x: 80,
      props: { characterId: 'character-1', health: 9 },
    });
    sender.elements.delete(id);

    expect(sender.document.snapshot()).toEqual(receiver.document.snapshot());
    expect(receiver.elements.get(id)).toBeUndefined();
    stopSync();
    sender.dispose();
    receiver.dispose();
  });

  test('rejects invalid change sets atomically', () => {
    const editor = createEditor({ idGenerator: createIdGenerator('atomic') });
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 1,
      y: 2,
      w: 30,
      h: 20,
    });
    const before = editor.elements.get(id);
    const revision = editor.document.revision;
    const changeSet = createChangeSet('atomic-failure', { kind: 'local-api' }, [
      {
        op: 'patch',
        kind: 'element',
        id,
        set: { x: 999 },
      },
      {
        op: 'delete',
        kind: 'element',
        id: 'missing-element',
      },
    ]);

    const result = editor.sync.applyChanges(changeSet);

    expect(result.status).toBe('rejected');
    expect(editor.document.revision).toBe(revision);
    expect(editor.elements.get(id)).toEqual(before);
    editor.dispose();
  });

  test('rejects reused local transaction identifiers', () => {
    const editor = createEditor({ idGenerator: createIdGenerator('duplicate-tx') });
    const id = editor.transact(
      (transaction) =>
        transaction.elements.create({
          type: 'core.rectangle',
          x: 0,
          y: 0,
          w: 10,
          h: 10,
        }),
      { id: 'same-transaction' },
    );

    expect(() =>
      editor.transact((transaction) => transaction.elements.update(id, { x: 50 }), {
        id: 'same-transaction',
      }),
    ).toThrow('has already been used');
    expect(editor.document.revision).toBe(1);
    expect(editor.elements.get(id)?.x).toBe(0);
    editor.dispose();
  });

  test('preserves unknown element data and revives it after registration', () => {
    const unknownRecord = {
      kind: 'element',
      id: 'future-1',
      type: 'future.widget',
      typeVersion: 2,
      layerId: 'layer-1',
      order: 'a0',
      x: -12,
      y: 8,
      w: 120,
      h: 64,
      rotation: 0,
      flipX: false,
      flipY: false,
      hidden: false,
      locked: false,
      opacity: 1,
      props: { payload: 'opaque' },
      futureField: { keep: true },
    };
    const sourceSnapshot = {
      format: DOCUMENT_FORMAT,
      formatVersion: DOCUMENT_FORMAT_VERSION,
      id: 'document-1',
      meta: { host: 'test' },
      records: [
        {
          kind: 'layer',
          id: 'layer-1',
          order: 'a0',
          name: 'Layer 1',
          hidden: false,
          locked: false,
          opacity: 1,
        },
        unknownRecord,
      ],
    };
    const editor = createEditor({
      document: sourceSnapshot,
      idGenerator: createIdGenerator('unknown'),
    });

    expect(editor.elements.unknown()).toHaveLength(1);
    expect(editor.elements.unknown()[0]?.record).toMatchObject(unknownRecord);
    const serialized = editor.document.serialize();
    const reopened = createEditor({
      document: serialized,
      idGenerator: createIdGenerator('reopened'),
    });

    expect(reopened.document.serialize()).toEqual(serialized);
    expect(reopened.elements.unknown()[0]?.record).toMatchObject(unknownRecord);
    reopened.dispose();

    editor.elements.registerType(
      defineElement({
        type: 'future.widget',
        version: 2,
        schema: object({ payload: string() }),
        defaults: () => ({ payload: '' }),
      }),
    );

    expect(editor.elements.unknown()).toHaveLength(0);
    expect(editor.elements.get(asElementId('future-1'))).toMatchObject(unknownRecord);
    expect(editor.document.snapshot().meta).toEqual({ host: 'test' });
    editor.dispose();
  });

  test('replays migrations when an older custom element type is registered', () => {
    const oldRecord: ElementRecord = {
      kind: 'element',
      id: asElementId('legacy-1'),
      type: 'test.legacy',
      typeVersion: 1,
      layerId: asLayerId('layer-1'),
      order: asOrderKey('a0'),
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      rotation: 0,
      flipX: false,
      flipY: false,
      hidden: false,
      locked: false,
      opacity: 1,
      props: { text: 'migrated' },
    };
    const editor = createEditor({
      document: {
        format: DOCUMENT_FORMAT,
        formatVersion: DOCUMENT_FORMAT_VERSION,
        id: 'document-legacy',
        records: [
          {
            kind: 'layer',
            id: 'layer-1',
            order: 'a0',
            name: 'Layer 1',
            hidden: false,
            locked: false,
            opacity: 1,
          },
          oldRecord,
        ],
      },
      idGenerator: createIdGenerator('migration'),
    });
    const migratedElement = defineElement({
      type: 'test.legacy',
      version: 2,
      schema: object({ text: string(), color: string() }),
      defaults: () => ({ text: '', color: 'black' }),
      migrations: {
        2: (props) => {
          if (props === null || typeof props !== 'object' || Array.isArray(props)) {
            throw new TypeError('Expected object props.');
          }

          return { ...props, color: 'blue' };
        },
      },
    });

    editor.elements.registerType(migratedElement);

    expect(editor.elements.get(asElementId('legacy-1'))).toMatchObject({
      typeVersion: 2,
      props: { text: 'migrated', color: 'blue' },
    });
    expect(editor.document.revision).toBe(1);
    expect(editor.sync.changesSince(0)[0]?.origin.kind).toBe('migration');
    editor.dispose();
  });

  test('defers mutations made during event dispatch until the current batch finishes', () => {
    const editor = createEditor({ idGenerator: createIdGenerator('reentrant') });
    const observed: number[] = [];

    editor.events.on('element.create', (event) => {
      editor.elements.update(event.element.id, { x: 40 });
    });
    editor.events.on('element.create', (event) => {
      observed.push(editor.elements.get(event.element.id)?.x ?? -1);
    });

    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
    });

    expect(observed).toEqual([0]);
    expect(editor.elements.get(id)?.x).toBe(40);
    editor.dispose();
  });

  test('emits subscribed element updates', () => {
    const editor = createEditor({ idGenerator: createIdGenerator('element-update') });
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
    });
    const updates: Array<[number, number]> = [];
    editor.events.on('element.update', (event) => {
      updates.push([event.previous.x, event.element.x]);
    });
    const changeSet = createChangeSet('element-update', { kind: 'remote' }, [
      { op: 'patch', kind: 'element', id, set: { x: 12 } },
    ]);

    expect(editor.sync.applyChanges(changeSet).status).toBe('applied');
    expect(updates).toEqual([[0, 12]]);
    editor.dispose();
  });

  test('rejects unsafe property paths without changing the document', () => {
    const editor = createEditor({ idGenerator: createIdGenerator('unsafe') });
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
    });
    const before = editor.document.snapshot();
    const untrustedChangeSet: unknown = JSON.parse(
      JSON.stringify({
        format: 'interactive-canvas-changes',
        formatVersion: 1,
        id: 'unsafe-path',
        origin: { kind: 'remote' },
        ops: [
          {
            op: 'patch',
            kind: 'element',
            id,
            set: { 'props.__proto__.polluted': true },
          },
        ],
      }),
    );

    expect(editor.sync.applyChanges(untrustedChangeSet).status).toBe('rejected');
    expect(editor.document.snapshot()).toEqual(before);
    expect(Object.hasOwn({}, 'polluted')).toBe(false);
    editor.dispose();
  });

  test('rejects sparse change-set operation arrays', () => {
    const editor = createEditor({ idGenerator: createIdGenerator('sparse') });
    const before = editor.document.snapshot();
    const operations = new Array<unknown>(1);
    const invalidChangeSet: unknown = {
      format: 'interactive-canvas-changes',
      formatVersion: 1,
      id: 'sparse-operations',
      origin: { kind: 'remote' },
      ops: operations,
    };

    expect(editor.sync.applyChanges(invalidChangeSet).status).toBe('rejected');
    expect(editor.document.snapshot()).toEqual(before);
    editor.dispose();
  });

  test('applies undefined change-set values as property removal', () => {
    const editor = createEditor({ idGenerator: createIdGenerator('remove') });
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      data: { note: 'remove-me' },
    });
    const changeSet = createChangeSet('remove-note', { kind: 'remote' }, [
      {
        op: 'patch',
        kind: 'element',
        id,
        set: { 'data.note': undefined },
      },
    ]);

    expect(editor.sync.applyChanges(changeSet).status).toBe('applied');
    expect(editor.elements.get(id)?.data).toEqual({});
    editor.dispose();
  });

  test('rejects element changes that reference a missing layer', () => {
    const editor = createEditor({ idGenerator: createIdGenerator('missing-layer') });
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
    });
    const before = editor.document.snapshot();
    const changeSet = createChangeSet('missing-layer-reference', { kind: 'remote' }, [
      {
        op: 'patch',
        kind: 'element',
        id,
        set: { layerId: 'missing-layer' },
      },
    ]);

    expect(editor.sync.applyChanges(changeSet).status).toBe('rejected');
    expect(editor.document.snapshot()).toEqual(before);
    editor.dispose();
  });

  test('rejects negative dimensions in geometry patches', () => {
    const editor = createEditor({ idGenerator: createIdGenerator('negative-dimension') });
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
    });
    const before = editor.document.snapshot();
    const changeSet = createChangeSet('negative-dimension-patch', { kind: 'remote' }, [
      { op: 'patch', kind: 'element', id, set: { w: -1 } },
    ]);

    expect(editor.sync.applyChanges(changeSet).status).toBe('rejected');
    expect(editor.document.snapshot()).toEqual(before);
    editor.dispose();
  });
});
