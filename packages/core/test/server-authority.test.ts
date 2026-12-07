import { describe, expect, test } from 'bun:test';
import {
  CommitRejectedError,
  createChangeSet,
  type AnyEditor,
  type ChangeSet,
  type DocumentRecord,
  type ElementCreateInput,
  type ElementId,
  type JsonValue,
  type LayerId,
} from '../src/index.js';
import { baseLayer, defined, setupEditor } from './helpers.js';

type Actor = { readonly role: 'gm' | 'player'; readonly id: string };

const gm: Actor = { role: 'gm', id: 'gm' };
const player: Actor = { role: 'player', id: 'p1' };

function roleOf(actor: JsonValue | undefined): Actor | undefined {
  if (actor === null || typeof actor !== 'object' || !('role' in actor) || !('id' in actor)) {
    return undefined;
  }

  const { role, id } = actor;
  return (role === 'gm' || role === 'player') && typeof id === 'string' ? { role, id } : undefined;
}

function host() {
  const { editor } = setupEditor();
  const base = baseLayer(editor);
  const secret = editor.layers.create({ name: 'GM', data: { 'test.gm': true } });
  editor.permissions.setResolver((target, computed, context) => {
    const actor = roleOf(context.actor);

    if (actor?.role === 'gm') {
      return computed;
    }

    const record = target.record;
    const layerId =
      record?.kind === 'element'
        ? record.layerId
        : record?.kind === 'layer'
          ? record.id
          : undefined;
    const layer = layerId === undefined ? undefined : context.get('layer', layerId);

    if (layer?.kind === 'layer' && layer.data?.['test.gm'] === true) {
      return computed.without('core.view').without('core.create');
    }

    if (record?.kind === 'element' && record.data?.['test.owner'] !== actor?.id) {
      return computed.without('core.move').without('core.edit.style').without('core.delete');
    }

    return computed;
  });
  editor.permissions.setActor(gm);
  return { editor, base, secret };
}

function rect(
  editor: AnyEditor,
  layerId: LayerId,
  extra: Partial<Omit<ElementCreateInput, 'type' | 'layerId' | 'props'>> = {},
): ElementId {
  return editor.elements.create({
    type: 'core.rectangle',
    layerId,
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    ...extra,
  });
}

function client(snapshot: unknown): AnyEditor {
  const { editor } = setupEditor();
  editor.document.load(snapshot);
  return editor;
}

function ids(editor: AnyEditor): string[] {
  return editor.document
    .query()
    .map((record) => `${record.kind}:${record.id}`)
    .sort();
}

function patchFrom(editor: AnyEditor, id: ElementId, set: Record<string, JsonValue>): ChangeSet {
  const element = editor.elements.get(id);
  expect(element).toBeDefined();
  return createChangeSet(`cs-${Math.random()}`, { kind: 'remote', peerId: 'p1' }, [
    { op: 'patch', kind: 'element', id, set },
  ]);
}

describe('checked apply as an actor', () => {
  test('enforces the given actor instead of the local one', () => {
    const { editor, base } = host();
    const mine = rect(editor, base, { data: { 'test.owner': 'p1' } });
    const theirs = rect(editor, base, { data: { 'test.owner': 'p2' } });

    const allowed = editor.sync.applyChanges(patchFrom(editor, mine, { x: 5 }), {
      trust: 'checked',
      actor: player,
    });
    expect(allowed.status).toBe('applied');

    const denied = editor.sync.applyChanges(patchFrom(editor, theirs, { x: 5 }), {
      trust: 'checked',
      actor: player,
    });
    expect(denied.status).toBe('rejected');
    expect(editor.elements.get(theirs)?.x).toBe(0);

    const asGm = editor.sync.applyChanges(patchFrom(editor, theirs, { x: 7 }), {
      trust: 'checked',
    });
    expect(asGm.status).toBe('applied');
  });

  test('ignores local mode restrictions for remote actors', () => {
    const { editor, base } = host();
    const mine = rect(editor, base, { data: { 'test.owner': 'p1' } });
    editor.modes.set('view');
    const result = editor.sync.applyChanges(patchFrom(editor, mine, { x: 3 }), {
      trust: 'checked',
      actor: player,
    });
    expect(result.status).toBe('applied');
  });

  test('applied results carry the committed change set with previous values', () => {
    const { editor, base } = host();
    const mine = rect(editor, base, { data: { 'test.owner': 'p1' } });
    const result = editor.sync.applyChanges(patchFrom(editor, mine, { x: 9 }), {
      trust: 'checked',
      actor: player,
    });
    expect(result.status === 'applied' ? result.changeSet.ops : []).toMatchObject([
      { op: 'patch', id: mine, set: { x: 9 }, prev: { x: 0 } },
    ]);
  });
});

describe('projection', () => {
  test('snapshots drop records the actor cannot view', () => {
    const { editor, base, secret } = host();
    const open = rect(editor, base);
    const hidden = rect(editor, secret);
    const view = editor.document.snapshotFor(player);
    const recordIds = view.records.map((record) => record.id);
    expect(recordIds).toContain(open);
    expect(recordIds).not.toContain(hidden);
    expect(recordIds).not.toContain(secret);
    expect(editor.document.snapshotFor(gm).records.length).toBe(editor.document.query().length);
  });

  test('visibility changes become puts and deletes and keep snapshot parity', () => {
    const { editor, base, secret } = host();
    const asset = editor.assets.register({ src: '/token.png' });
    const element = editor.elements.create({
      type: 'core.image',
      layerId: secret,
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      props: { assetId: asset, naturalWidth: 10, naturalHeight: 10 },
    });
    const viewer = client(editor.document.snapshotFor(player));
    expect(ids(viewer)).not.toContain(`element:${element}`);
    expect(ids(viewer)).not.toContain(`asset:${asset}`);

    const projected: ChangeSet[] = [];
    editor.document.onChange((changeSet) => {
      projected.push(editor.sync.project(changeSet, player));
    });

    editor.elements.update(element, { layerId: base });
    expect(projected.at(-1)?.ops.map((op) => op.op)).toEqual(['put', 'put']);
    editor.elements.update(element, { x: 50 });
    expect(projected.at(-1)?.ops).toMatchObject([{ op: 'patch', set: { x: 50 } }]);
    editor.elements.update(element, { layerId: secret });
    expect(
      projected
        .at(-1)
        ?.ops.map((op) => op.op)
        .sort(),
    ).toEqual(['delete', 'delete']);
    editor.elements.update(element, { x: 70 });
    expect(projected.at(-1)?.ops).toEqual([]);
    editor.elements.update(element, { layerId: base });

    for (const changeSet of projected) {
      expect(viewer.sync.applyChanges(changeSet).status).toBe('applied');
    }

    expect(viewer.document.snapshot().records).toEqual(
      editor.document.snapshotFor(player).records as DocumentRecord[],
    );
  });

  test('layer permission changes re-project every element on it', () => {
    const { editor, secret } = host();
    const hidden = rect(editor, secret);
    const viewer = client(editor.document.snapshotFor(player));
    const projected: ChangeSet[] = [];
    editor.document.onChange((changeSet) => projected.push(editor.sync.project(changeSet, player)));
    editor.layers.update(secret, { data: {} });
    expect(projected.at(-1)?.ops.map((op) => (op.op === 'put' ? op.record.id : op.id))).toEqual([
      hidden,
      secret,
    ]);
    expect(viewer.sync.applyChanges(projected[0]).status).toBe('applied');
    expect(viewer.elements.get(hidden)).toBeDefined();
  });

  test('transforms rewrite records and patches are re-diffed', () => {
    const { editor, base } = host();
    editor.links.registerScheme('fumble', { open: () => undefined });
    const element = rect(editor, base, { link: 'fumble://note/1' });
    const hideLinks = (record: DocumentRecord): DocumentRecord => {
      if (record.kind !== 'element' || record.link === undefined) {
        return record;
      }

      const { link: _link, ...rest } = record;
      return rest as DocumentRecord;
    };
    const view = editor.document.snapshotFor(player, { transform: hideLinks });
    expect(view.records.find((record) => record.id === element)).not.toHaveProperty('link');

    const projected: ChangeSet[] = [];
    editor.document.onChange((changeSet) =>
      projected.push(editor.sync.project(changeSet, player, { transform: hideLinks })),
    );
    editor.links.set(element, 'fumble://note/2');
    expect(projected.at(-1)?.ops).toEqual([]);
    editor.elements.update(element, { x: 4 });
    expect(projected.at(-1)?.ops).toEqual([
      { op: 'patch', kind: 'element', id: element, set: { x: 4 } },
    ]);
  });

  test('previews drop elements the actor cannot view', () => {
    const { editor, base, secret } = host();
    const open = rect(editor, base);
    const hidden = rect(editor, secret);
    const preview = {
      previewId: 'p',
      kind: 'move' as const,
      patches: { [open]: { x: 1 }, [hidden]: { x: 1 } },
      creations: [],
      done: false,
    };
    expect(Object.keys(editor.interactions.project(preview, player)?.patches ?? {})).toEqual([
      open,
    ]);
    expect(
      editor.interactions.project({ ...preview, patches: { [hidden]: { x: 1 } } }, player),
    ).toBeUndefined();
    expect(Object.keys(editor.interactions.project(preview, gm)?.patches ?? {}).length).toBe(2);
  });
});

describe('commit hooks', () => {
  test('veto local transactions with a reason', () => {
    const { editor, base } = host();
    const rejected: string[] = [];
    editor.events.on('transaction.rejected', (event) => rejected.push(event.error.message));
    const off = editor.transactions.onBeforeCommit((changeSet) =>
      changeSet.ops.some(
        (op) => op.op === 'put' && op.record.kind === 'element' && op.record.w > 100,
      )
        ? { reject: 'Too big' }
        : undefined,
    );
    expect(() => rect(editor, base, { w: 200 })).toThrow(CommitRejectedError);
    expect(rejected).toEqual(['Too big']);
    expect(editor.elements.query()).toHaveLength(0);
    rect(editor, base);
    off();
    rect(editor, base, { w: 200 });
    expect(editor.elements.query()).toHaveLength(2);
  });

  test('run for checked remote changes only when trusted, with the remote actor', () => {
    const { editor, base } = host();
    const mine = rect(editor, base, { data: { 'test.owner': 'p1' } });
    const actors: unknown[] = [];
    editor.transactions.onBeforeCommit((_changeSet, context) => {
      actors.push(context.actor);
      return undefined;
    });
    editor.transactions.onBeforeCommit(
      (_changeSet, context) =>
        roleOf(context.actor)?.role === 'player' &&
        context.next('element', mine)?.kind === 'element'
          ? { reject: 'No moving today' }
          : undefined,
      { trusted: true },
    );
    const result = editor.sync.applyChanges(patchFrom(editor, mine, { x: 5 }), {
      trust: 'checked',
      actor: player,
    });
    expect(result.status).toBe('rejected');
    expect(result.status === 'rejected' ? result.error.message : '').toBe('No moving today');
    expect(actors).toEqual([]);
    const authoritative = editor.sync.applyChanges(patchFrom(editor, mine, { x: 5 }));
    expect(authoritative.status).toBe('applied');
  });
});

describe('links', () => {
  test('set, get, undo and safety rules', () => {
    const { editor, base } = host();
    const element = rect(editor, base);
    editor.links.set(element, 'https://example.com');
    expect(editor.links.get(element)).toBe('https://example.com');
    editor.history.undo();
    expect(editor.links.get(element)).toBeUndefined();
    expect(() => editor.links.set(element, 'javascript:alert(1)')).toThrow();
    expect(() => editor.links.set(element, ' JavaScript:alert(1)')).toThrow();
    expect(() => editor.links.set(element, 'fumble://scene/1')).toThrow();
    expect(() => editor.links.set(element, '/room/1')).toThrow();
    expect(editor.links.isAllowed('data:text/html,hi')).toBe(false);
    expect(() => editor.links.registerScheme('javascript', { open: () => undefined })).toThrow();
  });

  test('scheme handlers open links and emit link.open', () => {
    const { editor, base } = host();
    const opened: string[] = [];
    const events: string[] = [];
    editor.events.on('link.open', (event) => events.push(`${event.scheme}|${event.source}`));
    editor.links.registerScheme('fumble', {
      open: (url, context) => opened.push(`${url}@${context.elementId ?? ''}`),
      canOpen: (url) => !url.includes('secret'),
    });
    editor.links.registerScheme('', { open: (url) => opened.push(url) });
    const element = rect(editor, base);
    editor.links.set(element, 'fumble://note/1');
    expect(editor.links.open(element, { source: 'pointer' })).toBe(true);
    expect(editor.links.open({ url: 'fumble://secret' })).toBe(false);
    expect(editor.links.open({ url: '/room/1?element=a' })).toBe(true);
    expect(editor.links.open({ url: 'ftp://x' })).toBe(false);
    expect(opened).toEqual([`fumble://note/1@${element}`, '/room/1?element=a']);
    expect(events).toEqual(['fumble|pointer', '|api']);
  });

  test('element links: page URL format, in-canvas navigation and custom formats', async () => {
    const { editor, scheduler } = setupEditor();
    const target = editor.elements.create({ type: 'core.rectangle', x: 900, y: 700, w: 40, h: 40 });
    const source = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 40, h: 40 });

    // Headless (no page URL): no element links.
    expect(editor.links.elementUrl(target)).toBeUndefined();

    const previous: unknown = Reflect.get(globalThis, 'location');
    Reflect.set(globalThis, 'location', { href: 'https://app.test/board?room=1#scene' });

    try {
      const url = editor.links.elementUrl(target);
      expect(url).toBe(`https://app.test/board?room=1&element=${target}#scene`);
      expect(editor.links.elementOf(url ?? '')).toBe(target);
      expect(editor.links.elementOf(`https://other.test/board?element=${target}`)).toBeUndefined();
      expect(editor.links.elementOf(`https://app.test/board?element=missing`)).toBeUndefined();

      // Opening a link to an element centers the view on it (no new tab, selection unchanged).
      const opened: string[] = [];
      editor.links.registerScheme('https', { open: (value) => opened.push(value) });
      editor.links.set(source, url);
      editor.selection.set([source]);
      expect(editor.links.open(source, { source: 'badge' })).toBe(true);
      expect(opened).toEqual([]);
      expect(editor.selection.get()).toEqual([source]);
      scheduler.advance(1_000);
      await Promise.resolve();
      const center = editor.viewport.screenToWorld({ x: 500, y: 400 });
      expect(Math.round(center.x)).toBe(920);
      expect(Math.round(center.y)).toBe(720);

      // A link whose element is gone falls back to the scheme handler.
      editor.transform.delete([target]);
      expect(editor.links.open(source)).toBe(true);
      expect(opened).toEqual([url ?? '']);
    } finally {
      Reflect.set(globalThis, 'location', previous);
    }

    // Hosts can bring their own format, even with a scheme that is not on the allowlist.
    const other = editor.elements.create({ type: 'core.rectangle', x: 10, y: 10, w: 10, h: 10 });
    editor.links.setElementLinks({
      toUrl: (id) => `vtt-element:${id}`,
      parse: (value) => (value.startsWith('vtt-element:') ? value.slice(12) : undefined),
    });
    expect(editor.links.elementUrl(other)).toBe(`vtt-element:${other}`);
    editor.links.set(source, `vtt-element:${other}`);
    expect(editor.links.open(source)).toBe(true);
    scheduler.advance(1_000);
    await Promise.resolve();
    expect(Math.round(editor.viewport.screenToWorld({ x: 500, y: 400 }).x)).toBe(15);
    editor.links.setElementLinks(undefined);
    expect(editor.links.elementOf(`vtt-element:${other}`)).toBeUndefined();
  });
});

describe('create data', () => {
  test('stamps every element this editor creates until cleared', () => {
    const { editor, base } = host();
    editor.elements.setCreateData({ 'test.owner': 'p1' });
    const stamped = rect(editor, base, { data: { keep: true, 'test.owner': 'p2' } });
    expect(editor.elements.get(stamped)?.data).toEqual({ keep: true, 'test.owner': 'p1' });
    editor.selection.set([stamped]);
    editor.commands.execute('core.duplicate');
    const copy = editor.selection.get()[0];
    expect(copy).not.toBe(stamped);
    expect(editor.elements.get(defined(copy))?.data?.['test.owner']).toBe('p1');
    editor.elements.setCreateData(undefined);
    expect(editor.elements.get(rect(editor, base))?.data).toBeUndefined();
  });
});
