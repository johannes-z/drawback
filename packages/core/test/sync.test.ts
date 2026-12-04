import { describe, expect, test } from 'bun:test';
import { number, object, string } from 'valibot';
import {
  RevisionUnavailableError,
  createEditor,
  defineElement,
  type AnyEditor,
  type ChangeSet,
  type InteractionConflictEvent,
  type LayerId,
} from '../src/index.js';
import { ManualScheduler, Pointer, idGenerator } from './helpers.js';

const tokenElement = defineElement({
  type: 'test.token',
  version: 1,
  schema: object({ name: string(), hp: number(), note: string() }),
  defaults: () => ({ name: 'token', hp: 10, note: '' }),
});

const LOCAL = new Set(['local-user', 'local-api', 'plugin', 'history']);

function connect(editors: readonly AnyEditor[], scheduler: ManualScheduler) {
  const log: { from: number; changeSet: ChangeSet }[] = [];
  editors.forEach((editor, index) => {
    editor.document.onChange((changeSet) => {
      if (!LOCAL.has(changeSet.origin.kind)) {
        return;
      }

      log.push({ from: index, changeSet });
      const wire = JSON.parse(JSON.stringify(changeSet));
      editors.forEach((other, otherIndex) => {
        if (otherIndex !== index) {
          other.sync.applyChanges(wire, { origin: { kind: 'remote', peerId: `peer-${index}` } });
        }
      });
    });
    editor.events.on('interaction.preview', (preview) => {
      const wire = JSON.parse(JSON.stringify(preview));
      editors.forEach((other, otherIndex) => {
        if (otherIndex !== index) {
          other.interactions.applyRemotePreview(`peer-${index}`, wire);
        }
      });
    });
    editor.presence.onLocalChange(({ state }) => {
      const wire = JSON.parse(JSON.stringify(state));
      editors.forEach((other, otherIndex) => {
        if (otherIndex !== index) {
          other.presence.update(`peer-${index}`, wire);
        }
      });
    });
  });
  return { log, flush: () => scheduler.advance(16) };
}

function pair() {
  const scheduler = new ManualScheduler();
  const a = createEditor({
    elements: [tokenElement],
    idGenerator: idGenerator('a'),
    frameScheduler: scheduler,
  });
  const b = createEditor({
    elements: [tokenElement],
    idGenerator: idGenerator('b'),
    frameScheduler: scheduler,
  });
  a.viewport.setSize({ width: 1000, height: 800 });
  b.viewport.setSize({ width: 1000, height: 800 });
  b.document.load(a.document.serialize());
  const link = connect([a, b], scheduler);
  return { a, b, scheduler, ...link };
}

function patchKeys(changeSet: ChangeSet | undefined): readonly string[] {
  const operation = changeSet?.ops[0];
  return operation?.op === 'patch' ? Object.keys(operation.set) : [];
}

function documentsEqual(a: AnyEditor, b: AnyEditor): boolean {
  return (
    JSON.stringify(a.document.serialize().records) ===
    JSON.stringify(b.document.serialize().records)
  );
}

describe('change-set precision', () => {
  test('emits leaf paths so concurrent edits to different keys merge', () => {
    const { a, b } = pair();
    const id = a.elements.create({
      type: 'test.token',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      props: { name: 'orc', hp: 10, note: '' },
    });
    const captured: ChangeSet[] = [];
    a.document.onChange((changeSet) => captured.push(changeSet));

    a.elements.update(id, { props: { name: 'orc', hp: 7, note: '' } });
    expect(patchKeys(captured[0])).toEqual(['props.hp']);

    const offline = createEditor({ elements: [tokenElement], idGenerator: idGenerator('c') });
    offline.document.load(a.document.serialize());
    const fromOffline: ChangeSet[] = [];
    offline.document.onChange((changeSet) => fromOffline.push(changeSet));
    offline.elements.update(id, { props: { name: 'orc', hp: 7, note: 'wounded' } });
    b.elements.update(id, { props: { name: 'goblin', hp: 7, note: '' } });
    a.sync.applyChanges(JSON.parse(JSON.stringify(fromOffline[0])), { origin: { kind: 'remote' } });
    b.sync.applyChanges(JSON.parse(JSON.stringify(fromOffline[0])), { origin: { kind: 'remote' } });

    expect(a.elements.get(id)?.props).toEqual({ name: 'goblin', hp: 7, note: 'wounded' });
    expect(documentsEqual(a, b)).toBe(true);
  });

  test('keeps namespaced data keys as whole-object replacements', () => {
    const { a } = pair();
    const id = a.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      data: { 'app.owner': 'x' },
    });
    const captured: ChangeSet[] = [];
    a.document.onChange((changeSet) => captured.push(changeSet));
    a.elements.update(id, { data: { 'app.owner': 'y' } });
    expect(patchKeys(captured[0])).toEqual(['data']);
  });

  test('undo reverts only its own leaves after a remote sibling edit', () => {
    const { a, b } = pair();
    const id = a.elements.create({
      type: 'test.token',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      props: { name: 'orc', hp: 10, note: '' },
    });
    a.elements.update(id, { props: { name: 'orc', hp: 3, note: '' } });
    b.elements.update(id, { props: { name: 'orc', hp: 3, note: 'remote' } });

    a.history.undo();

    expect(a.elements.get(id)?.props).toEqual({ name: 'orc', hp: 10, note: 'remote' });
    expect(documentsEqual(a, b)).toBe(true);
  });

  test('links gesture commits to previews and clears remote previews on commit', () => {
    const { a, b, flush } = pair();
    const id = a.elements.create({
      type: 'core.rectangle',
      x: 100,
      y: 100,
      w: 100,
      h: 100,
      style: { fillStyle: 'solid' },
    });
    const pointer = new Pointer(a);
    const commits: ChangeSet[] = [];
    a.document.onChange((changeSet) => commits.push(changeSet));

    pointer.down(150, 150);
    pointer.move(200, 150);
    pointer.move(250, 150);
    flush();
    expect(b.interactions.remotePreviews()).toHaveLength(1);
    expect(b.interactions.effective(id)?.x).toBe(200);
    expect(b.elements.get(id)?.x).toBe(100);
    expect(b.elements.hitTest({ x: 280, y: 150 })).toEqual([]);

    pointer.up(250, 150);
    expect(commits.at(-1)?.previewId).toBeDefined();
    expect(b.interactions.remotePreviews()).toHaveLength(0);
    expect(b.elements.get(id)?.x).toBe(200);
    expect(b.history.canUndo()).toBe(false);
  });

  test('runs commit hooks once for checked changes queued during dispatch', () => {
    const editor = createEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 1, h: 1 });
    let hookCalls = 0;
    editor.transactions.onBeforeCommit(
      (changeSet) => {
        if (changeSet.id === 'checked-during-dispatch') {
          hookCalls += 1;
        }

        return undefined;
      },
      { trusted: true },
    );
    let applied = false;
    editor.events.on('document.change', () => {
      if (!applied) {
        applied = true;
        editor.sync.applyChanges(
          {
            format: 'interactive-canvas-changes',
            formatVersion: 1,
            id: 'checked-during-dispatch',
            origin: { kind: 'remote' },
            ops: [{ op: 'patch', kind: 'element', id, set: { x: 9 } }],
          },
          { trust: 'checked' },
        );
      }
    });

    editor.elements.update(id, { x: 1 });

    expect(editor.elements.get(id)?.x).toBe(9);
    expect(hookCalls).toBe(1);
  });

  test('returns queued results for changes applied during dispatch', () => {
    const editor = createEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 1, h: 1 });
    const results: string[] = [];
    let applied = false;
    editor.events.on('document.change', () => {
      if (applied) {
        return;
      }

      applied = true;
      const change = {
        format: 'interactive-canvas-changes',
        formatVersion: 1,
        id: 'during-dispatch',
        origin: { kind: 'remote' },
        ops: [{ op: 'patch', kind: 'element', id, set: { x: 9 } }],
      };
      results.push(editor.sync.applyChanges(change).status);
      results.push(editor.sync.applyChanges({ ...change }).status);
    });

    editor.elements.update(id, { x: 1 });

    expect(results).toEqual(['queued', 'queued']);
    expect(editor.elements.get(id)?.x).toBe(9);
    expect(
      editor.sync.changesSince(0).filter((changeSet) => changeSet.id === 'during-dispatch'),
    ).toHaveLength(1);
  });

  test('loads documents larger than the change-set operation limit', () => {
    const editor = createEditor({ idGenerator: idGenerator('big') });
    const layer = editor.layers.list()[0]?.id as LayerId;
    const records = (prefix: string) =>
      Array.from({ length: 51_000 }, (_, index) => ({
        kind: 'element',
        id: `${prefix}-${index}`,
        type: 'core.rectangle',
        typeVersion: 1,
        layerId: layer,
        order: `a${index.toString(36).padStart(6, '0')}`,
        x: index,
        y: 0,
        w: 1,
        h: 1,
        rotation: 0,
        flipX: false,
        flipY: false,
        hidden: false,
        locked: false,
        opacity: 1,
        props: {},
      }));
    const layerRecord = editor.document.get('layer', layer);
    const snapshot = (prefix: string) => ({
      format: 'interactive-canvas-document',
      formatVersion: 1,
      id: prefix,
      records: [layerRecord, ...records(prefix)],
    });

    editor.document.load(snapshot('one'));
    const revision = editor.document.revision;
    editor.document.load(snapshot('two'));

    expect(editor.elements.query()).toHaveLength(51_000);
    expect(() => editor.sync.changesSince(revision - 1)).toThrow(RevisionUnavailableError);
    expect(editor.sync.changesSince(editor.document.revision)).toEqual([]);
  }, 60_000);
});

describe('concurrent gestures', () => {
  test('keeps the local gesture by default and supports cancel and rebase', () => {
    const { a, b } = pair();
    const id = a.elements.create({
      type: 'core.rectangle',
      x: 100,
      y: 100,
      w: 100,
      h: 100,
      style: { fillStyle: 'solid' },
    });
    const conflicts: InteractionConflictEvent[] = [];
    b.events.on('interaction.conflict', (event) => conflicts.push(event));
    const pointer = new Pointer(b);

    pointer.down(150, 150);
    pointer.move(200, 150);
    a.elements.update(id, { y: 300 });
    pointer.up(200, 150);
    expect(conflicts[0]?.resolution).toBe('keep');
    expect(a.elements.get(id)).toMatchObject({ x: 150, y: 100 });

    b.interactions.onConflict(() => 'cancel');
    pointer.wait(1_000);
    pointer.down(200, 150);
    pointer.move(260, 150);
    a.elements.update(id, { w: 120 });
    expect(b.interactions.active()).toBeUndefined();
    pointer.up(260, 150);
    expect(b.elements.get(id)?.x).toBe(150);

    b.interactions.onConflict(() => 'rebase');
    pointer.wait(1_000);
    pointer.down(200, 150);
    pointer.move(220, 150);
    a.elements.update(id, { x: 160, y: 120 });
    pointer.move(240, 150);
    pointer.up(240, 150);
    expect(b.elements.get(id)).toMatchObject({ x: 200, y: 120 });
    expect(documentsEqual(a, b)).toBe(true);
  });
});

describe('two-editor synchronization', () => {
  test('synchronizes elements, layers, groups and custom elements without feedback loops', () => {
    const { a, b, log } = pair();
    const layer = a.layers.create({ name: 'Tokens' });
    const token = a.elements.create({
      type: 'test.token',
      layerId: layer,
      x: 0,
      y: 0,
      w: 40,
      h: 40,
    });
    const rect = b.elements.create({ type: 'core.rectangle', x: 100, y: 0, w: 40, h: 40 });
    b.transform.move([token], { x: 5, y: 5 });
    a.groups.group([token, rect]);
    b.elements.update(token, { props: { name: 'hero', hp: 20, note: '' } });
    a.layers.rename(layer, 'Heroes');
    b.elements.delete(rect);

    expect(documentsEqual(a, b)).toBe(true);
    expect(log.every((entry) => LOCAL.has(entry.changeSet.origin.kind))).toBe(true);
    expect(log).toHaveLength(8);
    expect(b.history.entries().length).toBeGreaterThan(0);
    expect(a.history.entries().every((entry) => entry.origin.kind !== 'remote')).toBe(true);
  });

  test('restores from a snapshot and keeps working offline', () => {
    const { a } = pair();
    a.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 1, h: 1 });
    const fresh = createEditor({ elements: [tokenElement], idGenerator: idGenerator('fresh') });
    fresh.document.load(a.document.serialize());
    expect(documentsEqual(a, fresh)).toBe(true);
    fresh.elements.create({ type: 'core.rectangle', x: 5, y: 5, w: 1, h: 1 });
    expect(fresh.elements.query()).toHaveLength(2);
  });

  test('keeps changes made by load listeners available to changesSince', () => {
    const editor = createEditor({ idGenerator: idGenerator('load') });
    const snapshot = editor.document.snapshot();
    editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 1, h: 1 });
    let loaded = -1;
    editor.events.on('document.load', () => {
      loaded = editor.document.revision;
      editor.elements.create({ type: 'core.rectangle', x: 5, y: 5, w: 1, h: 1 });
    });
    editor.document.load(snapshot);

    expect(editor.sync.changesSince(loaded)).toHaveLength(1);
    expect(() => editor.sync.changesSince(loaded - 1)).toThrow(RevisionUnavailableError);
  });
});
