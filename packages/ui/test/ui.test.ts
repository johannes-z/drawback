import { describe, expect, test } from 'bun:test';
import { createEditor, type ElementId } from '@drawback/core';
import { defined } from './defined.js';
import { createTranslator } from '../src/lib/i18n.js';
import { resetCanvas } from '../src/lib/layers.js';
import {
  activeGuide,
  buildLayerRows,
  editorTreeSource,
  stickyRows,
  visibleRange,
} from '../src/features/layers/layers-tree.js';
import { byOrder, createUiRegistry } from '../src/lib/registry.js';

function setup() {
  const editor = createEditor();
  const base = defined(editor.layers.list()[0], 'base layer').id;
  const top = editor.layers.create({ name: 'Tokens' });
  const a = editor.elements.create({
    type: 'core.rectangle',
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    layerId: base,
  });
  const b = editor.elements.create({
    type: 'core.ellipse',
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    layerId: base,
    name: 'Moon',
  });
  const c = editor.elements.create({
    type: 'core.rectangle',
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    layerId: top,
  });
  const group = editor.groups.group([a, b]);
  return { editor, base, top, a, b, c, group };
}

describe('layers tree', () => {
  test('top layer first, groups collapsed by default, elements topmost first', () => {
    const { editor, base, top, a, b, c, group } = setup();
    const collapsed = buildLayerRows(editorTreeSource(editor), {
      expanded: new Set(),
      collapsed: new Set(),
    });
    expect(collapsed.map((row) => `${row.kind}:${row.record.id}`)).toEqual([
      `layer:${top}`,
      `element:${c}`,
      `layer:${base}`,
      `group:${group}`,
    ]);
    const expanded = buildLayerRows(editorTreeSource(editor), {
      expanded: new Set([`group:${base}:${group}`]),
      collapsed: new Set([`layer:${top}`]),
    });
    expect(expanded.map((row) => row.record.id)).toEqual([top, base, group, b, a]);
    expect(expanded.find((row) => row.record.id === b)).toMatchObject({ depth: 2, label: 'Moon' });
    const groupRow = expanded.find((row) => row.kind === 'group');
    expect(groupRow?.kind === 'group' ? [...groupRow.members].sort() : []).toEqual([a, b].sort());
  });

  test('collapsed layers stay expandable without describing their elements', () => {
    const { editor, top } = setup();
    const source = editorTreeSource(editor);
    const described: ElementId[] = [];
    const counting = {
      ...source,
      describe: (element: Parameters<typeof source.describe>[0]) => {
        described.push(element.id);
        return source.describe(element);
      },
    };
    const rows = buildLayerRows(counting, {
      expanded: new Set(),
      collapsed: new Set([`layer:${top}`]),
    });
    const topRow = rows.find((row) => row.record.id === top);
    expect(topRow).toMatchObject({ expandable: true, expanded: false });
    expect(described.some((id) => editor.elements.get(id)?.layerId === top)).toBe(false);
  });

  test('search keeps matches and their parents, expanded', () => {
    const { editor, base, group, b } = setup();
    const rows = buildLayerRows(editorTreeSource(editor), {
      expanded: new Set(),
      collapsed: new Set(),
      query: 'moon',
    });
    expect(rows.map((row) => row.record.id)).toEqual([base, group, b]);
    expect(
      buildLayerRows(editorTreeSource(editor), {
        expanded: new Set(),
        collapsed: new Set(),
        query: 'zzz',
      }),
    ).toEqual([]);
  });

  test('the active guide spans the siblings of the anchor, or the children of an expanded one', () => {
    const { editor, base, top } = setup();
    const rows = buildLayerRows(editorTreeSource(editor), {
      expanded: new Set(),
      collapsed: new Set(),
    });
    const topIndex = rows.findIndex((row) => row.record.id === top);
    const baseIndex = rows.findIndex((row) => row.record.id === base);
    expect(activeGuide(rows, topIndex)).toEqual({ level: 0, start: topIndex + 1, end: baseIndex });
    expect(activeGuide(rows, topIndex + 1)).toEqual({
      level: 0,
      start: topIndex + 1,
      end: baseIndex,
    });
    expect(activeGuide(rows, -1)).toBeUndefined();
    const collapsedTop = buildLayerRows(editorTreeSource(editor), {
      expanded: new Set(),
      collapsed: new Set([`layer:${top}`]),
    });
    expect(activeGuide(collapsedTop, 0)).toBeUndefined();
  });

  test('expanded layers stay pinned while their contents scroll past', () => {
    const editor = createEditor();
    const outer = defined(editor.layers.list()[0], 'base layer').id;
    const inner = editor.layers.create({ name: 'Inner', parentId: outer });
    for (let index = 0; index < 5; index += 1) {
      editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 1, h: 1, layerId: inner });
    }
    editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 1, h: 1, layerId: outer });
    const rows = buildLayerRows(editorTreeSource(editor), {
      expanded: new Set(),
      collapsed: new Set(),
    });
    expect(rows.map((row) => row.depth)).toEqual([0, 1, 2, 2, 2, 2, 2, 1]);

    expect(stickyRows(rows, 0, 10)).toEqual([]);
    expect(stickyRows(rows, 5, 10)).toEqual([
      { index: 0, top: 0 },
      { index: 1, top: 10 },
    ]);
    expect(stickyRows(rows, 25, 10)).toEqual([
      { index: 0, top: 0 },
      { index: 1, top: 10 },
    ]);
    expect(stickyRows(rows, 45, 10)).toEqual([
      { index: 0, top: 0 },
      { index: 1, top: 5 },
    ]);
    expect(stickyRows(rows, 52, 10)).toEqual([{ index: 0, top: 0 }]);
    expect(stickyRows(rows, 64, 10)).toEqual([{ index: 0, top: -4 }]);
    expect(stickyRows(rows, 75, 10)).toEqual([]);
    expect(stickyRows(rows, 4, 10, 6)).toEqual([]);
  });

  test('visible range windows rows with overscan', () => {
    expect(visibleRange(0, 300, 30, 10_000)).toEqual({ start: 0, end: 16 });
    expect(visibleRange(2_500, 300, 25, 10_000)).toEqual({ start: 94, end: 118 });
    expect(visibleRange(299_000, 300, 30, 10_000)).toEqual({ start: 9960, end: 9983 });
  });
});

describe('registry', () => {
  test('orders items, replaces by id and notifies', () => {
    const registry = createUiRegistry();
    let notified = 0;
    registry.subscribe(() => {
      notified += 1;
    });
    registry.toolbar.register({ id: 'b', order: 200, render: () => null });
    const stop = registry.toolbar.register({ id: 'a', order: 200, render: () => null });
    registry.toolbar.register({ id: 'c', order: 100, render: () => null });
    expect(byOrder(registry.toolbar.list()).map((item) => item.id)).toEqual(['c', 'a', 'b']);
    stop();
    expect(registry.toolbar.list().map((item) => item.id)).toEqual(['b', 'c']);
    expect(notified).toBe(4);
    const editor = () => null;
    registry.propertyEditors.register('example.token', editor);
    expect(registry.propertyEditors.get('example.token')).toBe(editor);
    expect(registry.propertyEditors.placement('example.token')).toBe('end');
    expect(registry.version()).toBe(5);
    const stopTop = registry.propertyEditors.register('example.card', editor, {
      placement: 'start',
    });
    expect(registry.propertyEditors.placement('example.card')).toBe('start');
    stopTop();
    expect(registry.propertyEditors.get('example.card')).toBeUndefined();
    expect(registry.propertyEditors.placement('example.card')).toBe('end');
  });
});

describe('resetCanvas', () => {
  test('leaves one new layer, also after locked, hidden and nested content', () => {
    const { editor, base, top, a, c, group } = setup();
    const nested = editor.layers.create({ name: 'Nested', parentId: top });
    editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 9, h: 9, layerId: nested });
    editor.elements.update(a, { locked: true });
    editor.elements.update(c, { hidden: true });
    editor.layers.setLocked(nested, true);
    editor.layers.setVisible(base, false);
    const before = editor.document.serialize();

    resetCanvas(editor);
    expect(editor.elements.query({ includeHidden: true })).toEqual([]);
    expect(editor.groups.get(group)).toBeUndefined();
    expect(editor.layers.list()).toMatchObject([{ name: 'Layer 1', hidden: false, locked: false }]);
    expect([base, top, nested]).not.toContain(editor.layers.active());
    editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 9, h: 9 });

    editor.history.undo();
    editor.history.undo();
    expect(editor.document.serialize().records).toEqual(before.records);
  });

  test('keeps protected layers and elements, with the layers around them', () => {
    const { editor, base, top, a, b, c } = setup();
    const nested = editor.layers.create({ name: 'Nested', parentId: top });
    const other = editor.layers.create({ name: 'Other', parentId: base });
    editor.layers.moveElements([c], nested);
    editor.permissions.setResolver((target, computed) =>
      target.record?.id === base || target.record?.id === c
        ? computed.without('core.delete')
        : computed,
    );

    resetCanvas(editor);
    expect(editor.elements.query({ includeHidden: true }).map(({ id }) => id)).toEqual([c]);
    expect(new Set(editor.layers.list().map(({ id }) => id))).toEqual(new Set([base, top, nested]));
    expect([a, b].map((id) => editor.elements.get(id))).toEqual([undefined, undefined]);
    expect(editor.layers.get(other)).toBeUndefined();
  });

  test('keeps a layer when new ones are not allowed', () => {
    const { editor, base } = setup();
    editor.permissions.setResolver((_target, computed) => computed.without('core.manage-layers'));
    resetCanvas(editor);
    expect(editor.layers.list().map(({ id }) => id)).toEqual([base]);
    expect(editor.elements.query({ includeHidden: true })).toEqual([]);
  });
});

describe('i18n', () => {
  test('interpolation, plurals, catalogs and fallbacks', () => {
    const t = createTranslator();
    expect(t('zoom.level', { percent: 150 })).toBe('150%');
    expect(t('properties.selected', { count: 1 })).toBe('1 element selected');
    expect(t('properties.selected', { count: 3 })).toBe('3 elements selected');
    expect(t('unknown.key')).toBe('unknown.key');
    const de = createTranslator(
      { 'properties.selected': '{count, plural, one {# Element} other {# Elemente}} ausgewählt' },
      'de',
    );
    expect(de('properties.selected', { count: 1200 })).toBe('1.200 Elemente ausgewählt');
    expect(de('history.undo')).toBe('Undo');
  });
});
