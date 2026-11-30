import { describe, expect, test } from 'bun:test';
import { createEditor } from '@drawback/core';
import { createTranslator } from '../src/lib/i18n.js';
import {
  buildLayerRows,
  editorTreeSource,
  visibleRange,
} from '../src/features/layers/layers-tree.js';
import { byOrder, createUiRegistry } from '../src/lib/registry.js';

function setup() {
  const editor = createEditor();
  const base = editor.layers.list()[0]!.id;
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
    const described: string[] = [];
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
    expect(described.some((id) => editor.elements.get(id as never)?.layerId === top)).toBe(false);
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
    expect(registry.version()).toBe(5);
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
