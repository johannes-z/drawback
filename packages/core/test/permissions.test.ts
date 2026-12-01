import { describe, expect, test } from 'bun:test';
import {
  PermissionDeniedError,
  type ElementId,
  type HistoryConflictEvent,
  type LayerId,
} from '../src/index.js';
import { Pointer, key, setupEditor } from './helpers.js';

function scene() {
  const { editor, scheduler } = setupEditor();
  const base = editor.layers.list()[0]?.id as LayerId;
  const gm = editor.layers.create({ name: 'GM', permissions: { deny: ['core.view'] } });
  const tokens = editor.layers.create({ name: 'Tokens' });
  const inner = editor.layers.create({
    name: 'Inner',
    parentId: tokens,
    permissions: { deny: ['core.delete'] },
  });
  const element = (layerId: LayerId, x: number, extra: Record<string, unknown> = {}) =>
    editor.elements.create({
      type: 'core.rectangle',
      layerId,
      x,
      y: 100,
      w: 80,
      h: 80,
      style: { fillStyle: 'solid' },
      ...extra,
    });
  return { editor, scheduler, base, gm, tokens, inner, element };
}

describe('permission resolution', () => {
  test('renaming a layer also needs core.rename', () => {
    const { editor, tokens } = scene();
    const target = { layer: tokens };
    editor.layers.update(tokens, { permissions: { deny: ['core.rename'] } });
    expect(editor.permissions.can('core.manage-layers', target)).toBe(true);
    expect(() => editor.layers.rename(tokens, 'Party')).toThrow(PermissionDeniedError);
    editor.layers.create({ name: 'Nested', parentId: tokens });
    expect(editor.layers.list().some((layer) => layer.parentId === tokens)).toBe(true);
  });

  test('applies deny-wins inheritance across layers, groups and elements', () => {
    const { editor, gm, inner, tokens, element } = scene();
    const secret = element(gm, 100);
    const token = element(inner, 300);
    const sibling = element(tokens, 500, {
      permissions: { deny: ['core.move'], allow: ['core.delete'] },
    });

    expect(editor.permissions.can('core.view', secret)).toBe(false);
    expect(editor.permissions.can('core.delete', token)).toBe(false);
    expect(editor.permissions.can('core.move', token)).toBe(true);
    expect(editor.permissions.can('core.move', sibling)).toBe(false);
    expect(editor.permissions.can('core.delete', sibling)).toBe(true);

    const group = editor.groups.group([token, sibling]);
    editor.groups.update(group, { permissions: { deny: ['core.rotate'] } });
    expect(editor.permissions.can('core.rotate', token)).toBe(false);
    expect(editor.permissions.explain('core.rotate', token)).toMatchObject({
      allowed: false,
      reason: 'denied-by-group',
      source: { kind: 'group', id: group },
    });
    expect(editor.permissions.explain('core.delete', token).reason).toBe('denied-by-layer');
    expect(editor.permissions.explain('core.move', sibling).reason).toBe('denied-by-element');
  });

  test('supports custom capabilities, defaults, actors and a host resolver', () => {
    const { editor, tokens, element } = scene();
    editor.permissions.registerCapability('example.token.hp', { targets: ['element'] });
    const mine = element(tokens, 100, {
      data: { 'example.owner': 'alice' },
      permissions: { allow: ['example.token.hp'] },
    });
    const theirs = element(tokens, 300, { data: { 'example.owner': 'bob' } });

    expect(editor.permissions.can('example.token.hp', mine)).toBe(true);
    expect(editor.permissions.can('example.token.hp', theirs)).toBe(false);

    const changes: unknown[] = [];
    editor.permissions.subscribe((event) => changes.push(event));
    editor.permissions.setResolver((target, computed, context) => {
      const actor = context.actor as { readonly user?: string } | undefined;
      const owner =
        target.record?.kind === 'element' ? target.record.data?.['example.owner'] : undefined;
      return target.kind === 'element' && owner !== actor?.user
        ? computed.without('core.move')
        : computed;
    });
    editor.permissions.setActor({ user: 'alice' });

    expect(editor.permissions.can('core.move', mine)).toBe(true);
    expect(editor.permissions.can('core.move', theirs)).toBe(false);
    expect(editor.permissions.explain('core.move', theirs).reason).toBe('denied-by-resolver');
    expect(changes.length).toBeGreaterThanOrEqual(2);

    editor.permissions.setDefaults(['core.view', 'core.select']);
    expect(editor.permissions.can('core.move', mine)).toBe(false);
    expect(editor.permissions.explain('core.move', mine).reason).toBe('not-granted');
  });

  test('rejects malformed permission data', () => {
    const { editor, tokens } = scene();
    expect(() =>
      editor.elements.create({
        type: 'core.rectangle',
        layerId: tokens,
        x: 0,
        y: 0,
        w: 1,
        h: 1,
        permissions: { deny: ['NOT VALID'] },
      }),
    ).toThrow();
    expect(() =>
      editor.elements.create({
        type: 'core.rectangle',
        layerId: tokens,
        x: 0,
        y: 0,
        w: 1,
        h: 1,
        permissions: { other: [] },
      }),
    ).toThrow();
  });
});

describe('permission enforcement', () => {
  test('rejects denied changes atomically on every local path', () => {
    const { editor, tokens, element } = scene();
    const free = element(tokens, 100);
    const pinned = element(tokens, 300, {
      permissions: { deny: ['core.move', 'core.delete', 'core.flip'] },
    });
    const revision = editor.document.revision;
    const rejected: unknown[] = [];
    editor.events.on('transaction.rejected', (event) => rejected.push(event));

    expect(() => editor.elements.update(pinned, { x: 1 })).toThrow(PermissionDeniedError);
    expect(() =>
      editor.transact((transaction) => {
        transaction.elements.update(free, { x: 1 });
        transaction.elements.update(pinned, { x: 1 });
      }),
    ).toThrow(PermissionDeniedError);
    expect(editor.elements.get(free)?.x).toBe(100);
    expect(editor.document.revision).toBe(revision);
    expect(rejected).toHaveLength(2);

    editor.selection.set([pinned]);
    key(editor, 'ArrowRight');
    key(editor, 'Delete');
    key(editor, 'H', { shift: true });
    expect(editor.elements.get(pinned)).toMatchObject({ x: 300, flipX: false });

    const pointer = new Pointer(editor);
    pointer.drag([340, 140], [440, 140]);
    expect(editor.elements.get(pinned)?.x).toBe(300);
    expect(editor.document.revision).toBe(revision);
  });

  test('cannot grant itself access and requires create permission on the target layer', () => {
    const { editor, tokens, element } = scene();
    const target = editor.layers.create({
      name: 'Locked target',
      permissions: { deny: ['core.create'] },
    });
    const id = element(tokens, 100, { permissions: { deny: ['core.manage-permissions'] } });

    expect(() => editor.elements.update(id, { permissions: undefined })).toThrow(
      PermissionDeniedError,
    );
    expect(() => editor.layers.moveElements([id], target)).toThrow(PermissionDeniedError);
    expect(() =>
      editor.elements.create({ type: 'core.rectangle', layerId: target, x: 0, y: 0, w: 1, h: 1 }),
    ).toThrow(PermissionDeniedError);
  });

  test('checks undo and redo and reports denied steps as conflicts', () => {
    const { editor, tokens, element } = scene();
    const id = element(tokens, 100);
    editor.elements.update(id, { x: 150 });
    const conflicts: HistoryConflictEvent[] = [];
    editor.events.on('history.conflict', (event) => conflicts.push(event));
    editor.sync.applyChanges(
      {
        format: 'interactive-canvas-changes',
        formatVersion: 1,
        id: 'deny-move',
        origin: { kind: 'remote' },
        ops: [{ op: 'patch', kind: 'element', id, set: { permissions: { deny: ['core.move'] } } }],
      },
      { origin: { kind: 'remote' } },
    );

    editor.history.undo();

    expect(editor.elements.get(id)?.x).toBe(150);
    expect(conflicts[0]?.error).toBeInstanceOf(PermissionDeniedError);
  });

  test('trusts authoritative changes by default and checks them on request', () => {
    const { editor, tokens, element } = scene();
    const id = element(tokens, 100, { permissions: { deny: ['core.move'] } });
    const change = (changeId: string) => ({
      format: 'interactive-canvas-changes',
      formatVersion: 1,
      id: changeId,
      origin: { kind: 'remote' },
      ops: [{ op: 'patch', kind: 'element', id, set: { x: 999 } }],
    });

    expect(editor.sync.applyChanges(change('checked'), { trust: 'checked' }).status).toBe(
      'rejected',
    );
    expect(editor.elements.get(id)?.x).toBe(100);
    editor.modes.set('view');
    expect(editor.sync.applyChanges(change('authoritative')).status).toBe('applied');
    expect(editor.elements.get(id)?.x).toBe(999);
  });
});

describe('view filtering', () => {
  test('hides non-viewable elements from rendering, hit testing and selection but keeps their data', () => {
    const { editor, gm, element } = scene();
    const secret = element(gm, 100);

    expect(editor.elements.hitTest({ x: 140, y: 140 })).toEqual([]);
    expect(editor.elements.intersecting({ minX: 0, minY: 0, maxX: 500, maxY: 500 })).toEqual([]);
    expect(editor.elements.inRenderOrder().map((record) => record.id)).not.toContain(secret);
    expect(editor.elements.contentBounds()).toBeUndefined();
    editor.selection.set([secret]);
    expect(editor.selection.get()).toEqual([]);
    expect(editor.elements.get(secret)).toBeDefined();
    expect(JSON.stringify(editor.document.serialize())).toContain(secret);
    expect(
      editor.elements.inRenderOrder({ includeRestricted: true }).map((record) => record.id),
    ).toContain(secret);
  });

  test('prunes the selection when permissions change', () => {
    const { editor, tokens, element } = scene();
    const id: ElementId = element(tokens, 100);
    editor.selection.set([id]);

    editor.permissions.setResolver((_target, computed) => computed.without('core.select'));

    expect(editor.selection.get()).toEqual([]);
  });
});
