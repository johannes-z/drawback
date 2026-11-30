import { describe, expect, test } from 'bun:test';
import type { GroupId, LayerId } from '../src/index.js';
import { Pointer, key, setupEditor } from './helpers.js';

function grouped() {
  const { editor } = setupEditor();
  const base = editor.layers.list()[0]?.id as LayerId;
  const other = editor.layers.create({ name: 'Other' });
  const create = (x: number, layerId: LayerId) =>
    editor.elements.create({
      type: 'core.rectangle',
      layerId,
      x,
      y: 100,
      w: 50,
      h: 50,
      style: { fillStyle: 'solid' },
    });
  const a = create(100, base);
  const b = create(200, other);
  const c = create(300, base);
  const d = create(500, base);
  return { editor, base, other, a, b, c, d };
}

describe('groups', () => {
  test('groups across layers, nests, ungroups and cleans up empty groups', () => {
    const { editor, a, b, c } = grouped();
    const inner = editor.groups.group([a, b]);
    expect(editor.elements.get(b)?.groupId).toBe(inner);
    const outer = editor.groups.group([a, c]);

    expect(editor.groups.get(inner)?.parentId).toBe(outer);
    expect(editor.groups.members(outer, { deep: true })).toEqual(expect.arrayContaining([a, b, c]));
    expect(editor.groups.ancestors(a)).toEqual([inner, outer]);
    expect(editor.groups.outermost(b)).toBe(outer);

    editor.groups.ungroup(outer);
    expect(editor.groups.get(outer)).toBeUndefined();
    expect(editor.groups.get(inner)?.parentId).toBeUndefined();

    editor.elements.delete(a);
    editor.elements.delete(b);
    expect(editor.groups.get(inner)).toBeUndefined();
  });

  test('locks members through group locks and duplicates groups with new ids', () => {
    const { editor, a, b } = grouped();
    const group = editor.groups.group([a, b]);
    editor.groups.setLocked(group, true);
    expect(editor.elements.isLocked(a)).toBe(true);
    expect(editor.transform.eligible([a, b], 'move')).toEqual([]);
    editor.groups.setLocked(group, false);

    const copies = editor.transform.duplicate([a, b]);
    const copyGroups = new Set(copies.map((id) => editor.elements.get(id)?.groupId));
    expect(copyGroups.size).toBe(1);
    expect([...copyGroups][0]).not.toBe(group);
    expect(editor.groups.list()).toHaveLength(2);
  });

  test('deletes groups with or without members', () => {
    const { editor, a, b, c } = grouped();
    const keep = editor.groups.group([a, b]);
    editor.groups.delete(keep);
    expect(editor.elements.get(a)?.groupId).toBeUndefined();

    const drop = editor.groups.group([a, c]);
    editor.groups.delete(drop, { members: 'delete' });
    expect(editor.elements.get(a)).toBeUndefined();
    expect(editor.elements.get(b)).toBeDefined();
  });

  test('selects outermost groups, enters with double click and exits with Escape', () => {
    const { editor, a, b, c, d } = grouped();
    const inner: GroupId = editor.groups.group([a, b]);
    const outer = editor.groups.group([a, c]);
    const pointer = new Pointer(editor);

    pointer.click(120, 120);
    expect([...editor.selection.get()].sort()).toEqual([a, b, c].sort());

    pointer.wait(1_000);
    pointer.click(120, 120);
    pointer.click(121, 120);
    expect(editor.selection.editingGroup()).toBe(outer);
    expect([...editor.selection.get()].sort()).toEqual([a, b].sort());

    pointer.wait(1_000);
    pointer.click(120, 120);
    pointer.click(121, 120);
    expect(editor.selection.editingGroup()).toBe(inner);
    expect(editor.selection.get()).toEqual([a]);

    key(editor, 'Escape');
    expect(editor.selection.editingGroup()).toBe(outer);
    key(editor, 'Escape');
    expect(editor.selection.editingGroup()).toBeUndefined();
    expect([...editor.selection.get()].sort()).toEqual([a, b, c].sort());

    pointer.wait(1_000);
    pointer.drag([80, 80], [270, 170]);
    expect(editor.selection.get()).toEqual([]);
    pointer.wait(1_000);
    pointer.drag([80, 80], [600, 170]);
    expect([...editor.selection.get()].sort()).toEqual([a, b, c, d].sort());
  });

  test('groups and ungroups with keyboard shortcuts', () => {
    const { editor, a, c } = grouped();
    editor.selection.set([a, c]);
    key(editor, 'g', { ctrl: true });
    const group = editor.elements.get(a)?.groupId;
    expect(group).toBeDefined();
    expect(editor.elements.get(c)?.groupId).toBe(group);

    key(editor, 'G', { ctrl: true, shift: true });
    expect(editor.elements.get(a)?.groupId).toBeUndefined();
    expect(editor.groups.list()).toHaveLength(0);
  });
});
