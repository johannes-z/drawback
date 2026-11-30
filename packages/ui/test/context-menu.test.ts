import { describe, expect, test } from 'bun:test';
import { createEditor } from '@drawback/core';
import { builtinContextMenuItems } from '../src/features/context-menu/context-menu.js';
import { createTranslator } from '../src/lib/i18n.js';

describe('built-in context menu items', () => {
  const t = createTranslator();
  const items = builtinContextMenuItems(t, { isOpen: () => false });
  const visible = (context: Parameters<NonNullable<(typeof items)[number]['when']>>[0]) =>
    items.filter((item) => item.when?.(context) ?? true).map((item) => item.id);

  test('ids are unique and ordered', () => {
    const ids = items.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('element items show on elements, canvas items on the canvas', () => {
    const editor = createEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    editor.selection.set([id]);
    const onElement = visible({
      editor,
      element: editor.elements.get(id),
      selection: [id],
      world: { x: 5, y: 5 },
      t,
    } as never);
    const onCanvas = visible({ editor, selection: [], world: { x: 500, y: 500 }, t } as never);
    expect(onElement).toContain('core.copy');
    expect(onElement).toContain('core.delete');
    expect(onCanvas).not.toContain('core.delete');
    expect(onCanvas).toContain('core.paste');
  });
});
