import { toError } from '@drawback/core';
import type { AnyEditor, ElementId, LayerId } from '@drawback/core';
import { useRef, useState, type DragEvent, type RefObject } from 'react';
import { ROW_HEIGHT, ROW_STRIDE, TREE_PADDING, type TreeRow } from './layers-tree.js';
import { dropElements, dropLayer, type DropZone } from './row-actions.js';

/** Drop key for the space below the last row. */
export const END_KEY = 'end';

interface DropTarget {
  readonly key: string;
  readonly row: TreeRow;
  readonly zone: DropZone;
}

type DragState =
  | { readonly kind: 'layer'; readonly id: LayerId }
  | { readonly kind: 'elements'; readonly ids: readonly ElementId[] };

/** A small label next to the cursor instead of the browser's snapshot of the whole row. */
function setDragBadge(event: DragEvent<HTMLElement>, label: string): void {
  const host = event.currentTarget.closest('.db-layers') ?? event.currentTarget.ownerDocument.body;
  const badge = event.currentTarget.ownerDocument.createElement('div');
  badge.className = 'db-drag-badge';
  badge.textContent = label;
  host.appendChild(badge);
  event.dataTransfer.setDragImage(badge, -12, -8);
  setTimeout(() => badge.remove(), 0);
}

export interface RowDragOptions {
  readonly editor: AnyEditor;
  readonly rows: readonly TreeRow[];
  /** Rows pinned to the top of the scrolled list. */
  readonly sticky: readonly { readonly index: number; readonly top: number }[];
  readonly listRef: RefObject<HTMLDivElement | null>;
  readonly contentRef: RefObject<HTMLDivElement | null>;
}

export type RowDrag = ReturnType<typeof useRowDrag>;

/** Reorders layers and elements by dragging rows of the tree. */
export function useRowDrag({ editor, rows, sticky, listRef, contentRef }: RowDragOptions) {
  const [drop, setDrop] = useState<{ readonly key: string; readonly zone: DropZone } | undefined>(
    undefined,
  );
  const drag = useRef<DragState | undefined>(undefined);
  const zoneOf = (row: TreeRow, ratio: number): DropZone => {
    if (row.kind === 'layer' && drag.current?.kind === 'layer') {
      return ratio < 0.25 ? 'above' : ratio > 0.75 ? 'below' : 'inside';
    }

    if (row.kind === 'layer') {
      return 'inside';
    }

    return ratio < 0.5 ? 'above' : 'below';
  };

  const canDrop = (row: TreeRow): boolean =>
    drag.current !== undefined && (drag.current.kind === 'elements' || row.kind === 'layer');

  /** Drop target at a list offset; gaps count as the row above so the indicator never clears. */
  const dropTargetAt = (event: DragEvent<HTMLDivElement>): DropTarget | undefined => {
    const list = listRef.current;
    const content = contentRef.current;

    if (drag.current === undefined || list === null || content === null || rows.length === 0) {
      return undefined;
    }

    const viewportY = event.clientY - list.getBoundingClientRect().top;
    const pinned = sticky.find(
      (entry) => viewportY >= entry.top && viewportY < entry.top + ROW_STRIDE,
    );
    const pinnedRow = pinned === undefined ? undefined : rows[pinned.index];

    if (pinned !== undefined && pinnedRow !== undefined) {
      return canDrop(pinnedRow)
        ? {
            key: pinnedRow.key,
            row: pinnedRow,
            zone: zoneOf(pinnedRow, (viewportY - pinned.top) / ROW_HEIGHT),
          }
        : undefined;
    }

    const offset = event.clientY - content.getBoundingClientRect().top - TREE_PADDING;
    const index = Math.max(0, Math.floor(offset / ROW_STRIDE));
    const row = rows[index];

    if (row !== undefined) {
      const ratio = offset < 0 ? 0 : (offset % ROW_STRIDE) / ROW_HEIGHT;
      return canDrop(row) ? { key: row.key, row, zone: zoneOf(row, ratio) } : undefined;
    }

    if (drag.current.kind === 'layer') {
      const root = [...rows].reverse().find((entry) => entry.kind === 'layer' && entry.depth === 0);
      return root === undefined ? undefined : { key: END_KEY, row: root, zone: 'below' };
    }

    const last = rows[rows.length - 1];
    return last === undefined || !canDrop(last)
      ? undefined
      : { key: last.key, row: last, zone: zoneOf(last, 1) };
  };

  const showDrop = (target: DropTarget | undefined) =>
    setDrop((current) =>
      target === undefined
        ? undefined
        : current?.key === target.key && current.zone === target.zone
          ? current
          : { key: target.key, zone: target.zone },
    );

  return {
    drop,
    start: (event: DragEvent<HTMLElement>, dragging: DragState, label: string): void => {
      drag.current = dragging;
      event.dataTransfer.effectAllowed = 'move';
      setDragBadge(event, label);
      event.dataTransfer.setData(
        'application/x-drawback-layers',
        dragging.kind === 'layer' ? dragging.id : dragging.ids.join(','),
      );
    },
    end: (): void => {
      drag.current = undefined;
      setDrop(undefined);
    },
    /** Handlers of the scrolled list. */
    listHandlers: {
      onDragOver: (event: DragEvent<HTMLDivElement>) => {
        const target = dropTargetAt(event);
        showDrop(target);

        if (target !== undefined) {
          event.preventDefault();
        }
      },
      onDragLeave: (event: DragEvent<HTMLDivElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const inside =
          event.clientX > rect.left &&
          event.clientX < rect.right &&
          event.clientY > rect.top &&
          event.clientY < rect.bottom;

        if (!inside) {
          showDrop(undefined);
        }
      },
      onDrop: (event: DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        const dragging = drag.current;
        const target = dropTargetAt(event);
        drag.current = undefined;
        showDrop(undefined);

        if (dragging === undefined || target === undefined) {
          return;
        }

        try {
          if (dragging.kind === 'layer') {
            dropLayer(editor, dragging.id, target.row, target.zone);
          } else {
            dropElements(editor, dragging.ids, target.row, target.zone);
          }
        } catch (error) {
          editor.events.reportError(toError(error), 'layers panel drop');
        }
      },
    },
  };
}
