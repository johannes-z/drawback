import { orderKeysBetween } from '@drawback/core';
import type { AnyEditor, ElementId, LayerId } from '@drawback/core';
import type { Translate } from '../../lib/i18n.js';
import type { TreeRow } from './layers-tree.js';

export type DropZone = 'above' | 'below' | 'inside';

export function rowIds(row: TreeRow): readonly ElementId[] {
  return row.kind === 'element' ? [row.record.id] : row.kind === 'group' ? row.members : [];
}

export function isHiddenRow(row: TreeRow): boolean {
  return row.kind === 'group' ? false : row.record.hidden;
}

export function rowName(row: TreeRow, t: Translate): string {
  if (row.kind === 'layer') {
    return row.record.name;
  }

  if (row.kind === 'group') {
    return row.record.name ?? t('layers.group');
  }

  return row.label;
}

export function rename(editor: AnyEditor, row: TreeRow, name: string): void {
  const trimmed = name.trim();

  if (row.kind === 'layer') {
    if (trimmed !== '') {
      editor.layers.rename(row.record.id, trimmed);
    }
  } else if (row.kind === 'group') {
    editor.groups.rename(row.record.id, trimmed);
  } else {
    editor.elements.update(row.record.id, { name: trimmed === '' ? undefined : trimmed });
  }
}

/** Hiding and locking need `core.lock` on the row's layer, group or element. */
export function canLock(editor: AnyEditor, row: TreeRow): boolean {
  return editor.permissions.can(
    'core.lock',
    row.kind === 'layer'
      ? { layer: row.record.id }
      : row.kind === 'group'
        ? { group: row.record.id }
        : row.record.id,
  );
}

export function canRename(editor: AnyEditor, row: TreeRow): boolean {
  if (row.kind === 'layer') {
    const target = { layer: row.record.id };
    return (
      editor.permissions.can('core.manage-layers', target) &&
      editor.permissions.can('core.rename', target)
    );
  }

  return row.kind === 'group'
    ? editor.permissions.can('core.group', { group: row.record.id })
    : editor.permissions.can('core.edit.content', row.record.id);
}

export function toggleVisible(editor: AnyEditor, row: TreeRow): void {
  if (row.kind === 'layer') {
    editor.layers.setVisible(row.record.id, row.record.hidden);
  } else if (row.kind === 'element') {
    editor.elements.update(row.record.id, { hidden: !row.record.hidden });
  }
}

export function toggleLocked(editor: AnyEditor, row: TreeRow): void {
  if (row.kind === 'layer') {
    editor.layers.setLocked(row.record.id, !row.record.locked);
  } else if (row.kind === 'group') {
    editor.groups.setLocked(row.record.id, !row.record.locked);
  } else {
    editor.elements.update(row.record.id, { locked: !row.record.locked });
  }
}

export function dropElements(
  editor: AnyEditor,
  ids: readonly ElementId[],
  target: TreeRow,
  zone: DropZone,
): void {
  if (target.kind === 'layer') {
    editor.layers.moveElements(ids, target.record.id, { position: 'top' });
    return;
  }

  const anchor = target.kind === 'element' ? target.record.id : target.members[0];
  const anchorRecord = anchor === undefined ? undefined : editor.elements.get(anchor);

  if (anchor === undefined || anchorRecord === undefined || ids.includes(anchor)) {
    return;
  }

  // Reads inside a transaction see the committed document, so compute everything first.
  const wanted = new Set<ElementId>(ids);
  const all = { includeHidden: true, includeRestricted: true } as const;
  const moving = editor.elements.inRenderOrder(all).filter((element) => wanted.has(element.id));
  const siblings = editor.elements
    .inRenderOrder({ ...all, layerId: anchorRecord.layerId })
    .filter((element) => !wanted.has(element.id));
  const index = siblings.findIndex((element) => element.id === anchor);
  const lower = zone === 'below' ? siblings[index - 1] : siblings[index];
  const upper = zone === 'below' ? siblings[index] : siblings[index + 1];
  const keys = orderKeysBetween(lower?.order ?? null, upper?.order ?? null, moving.length);

  editor.transact(
    (transaction) => {
      moving.forEach((element, position) => {
        const order = keys[position];

        if (order !== undefined) {
          transaction.elements.update(element.id, { layerId: anchorRecord.layerId, order });
        }
      });
    },
    { label: 'Reorder' },
  );
}

export function dropLayer(editor: AnyEditor, id: LayerId, target: TreeRow, zone: DropZone): void {
  if (target.kind !== 'layer' || target.record.id === id) {
    return;
  }

  if (zone === 'inside') {
    editor.layers.move(id, { parentId: target.record.id });
  } else if (zone === 'above') {
    editor.layers.move(id, { parentId: target.record.parentId ?? null, after: target.record.id });
  } else {
    editor.layers.move(id, { parentId: target.record.parentId ?? null, before: target.record.id });
  }
}
