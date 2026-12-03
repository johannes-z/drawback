import { orderKeysBetween, toError } from '@drawback/core';
import type {
  AnyEditor,
  DocumentChangeEvent,
  EditorEventMap,
  EditorEventName,
  ElementId,
  LayerId,
} from '@drawback/core';
import { useCanvasView, useEditor, useEditorValue, useSelection } from '@drawback/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { useUi } from '../../stores/ui-context.js';
import { Icon } from '../../components/icons.js';
import {
  activeGuide,
  buildLayerRows,
  editorTreeSource,
  layerKey,
  stickyRows,
  visibleRange,
  type TreeRow,
} from './layers-tree.js';
import { IconButton, Island, cx } from '../../components/primitives.js';
import { canDeleteLayer, deleteLayer, layerMenuItems, runLayerShortcut } from '../../lib/layers.js';

const ROW_HEIGHT = 30;
const ROW_GAP = 1;
const ROW_STRIDE = ROW_HEIGHT + ROW_GAP;
const ROW_PADDING = 4;
const INDENT = 14;
const TOGGLE_SIZE = 16;
const TREE_PADDING = 6;
const END_KEY = 'end';
const TREE_EVENTS = ['document.load', 'layer.active', 'mode.change'] as const;

/** Element fields the rows do not show; moving and recoloring elements keeps the tree. */
const FIELDS_OUTSIDE_TREE: ReadonlySet<string> = new Set([
  'x',
  'y',
  'w',
  'h',
  'rotation',
  'flipX',
  'flipY',
  'opacity',
  'style',
]);

const changesTree = ({ changeSet }: DocumentChangeEvent): boolean =>
  changeSet.ops.some(
    (operation) =>
      operation.op !== 'patch' ||
      operation.kind !== 'element' ||
      Object.keys(operation.set).some(
        (path) => !FIELDS_OUTSIDE_TREE.has(path.split('.', 1)[0] ?? path),
      ),
  );

type DropZone = 'above' | 'below' | 'inside';

interface DropTarget {
  readonly key: string;
  readonly row: TreeRow;
  readonly zone: DropZone;
}

interface DragState {
  readonly kind: 'layer' | 'elements';
  readonly ids: readonly string[];
}

function rowIds(row: TreeRow): readonly ElementId[] {
  return row.kind === 'element' ? [row.record.id] : row.kind === 'group' ? row.members : [];
}

function isLocked(row: TreeRow): boolean {
  return row.record.locked;
}

function isHiddenRow(row: TreeRow): boolean {
  return row.kind === 'group' ? false : row.record.hidden;
}

function rowName(row: TreeRow, t: ReturnType<typeof useUi>['t']): string {
  if (row.kind === 'layer') {
    return row.record.name;
  }

  if (row.kind === 'group') {
    return row.record.name ?? t('layers.group');
  }

  return row.label;
}

function rename(editor: AnyEditor, row: TreeRow, name: string): void {
  const trimmed = name.trim();

  if (row.kind === 'layer') {
    if (trimmed !== '') {
      editor.layers.rename(row.record.id, trimmed);
    }
  } else if (row.kind === 'group') {
    editor.groups.rename(row.record.id, trimmed);
  } else {
    editor.elements.update(row.record.id, { name: trimmed === '' ? undefined : trimmed } as never);
  }
}

/**
 * Counts an editor event that passes `filter` (a constant); components that read it re-render each
 * time.
 */
function useEventCount<Name extends EditorEventName>(
  editor: AnyEditor,
  name: Name,
  filter?: (event: EditorEventMap[Name]) => boolean,
): number {
  const count = useRef(0);
  const subscribe = useCallback(
    (notify: () => void) =>
      editor.events.on(name, (event) => {
        if (filter === undefined || filter(event)) {
          count.current += 1;
          notify();
        }
      }),
    [editor, name, filter],
  );
  const read = useCallback(() => count.current, []);
  return useSyncExternalStore(subscribe, read, read);
}

/** Hiding and locking need `core.lock` on the row's layer, group or element. */
function canLock(editor: AnyEditor, row: TreeRow): boolean {
  return editor.permissions.can(
    'core.lock',
    row.kind === 'layer'
      ? { layer: row.record.id }
      : row.kind === 'group'
        ? { group: row.record.id }
        : row.record.id,
  );
}

function canRename(editor: AnyEditor, row: TreeRow): boolean {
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

function toggleVisible(editor: AnyEditor, row: TreeRow): void {
  if (row.kind === 'layer') {
    editor.layers.setVisible(row.record.id, row.record.hidden);
  } else if (row.kind === 'element') {
    editor.elements.update(row.record.id, { hidden: !row.record.hidden });
  }
}

function toggleLocked(editor: AnyEditor, row: TreeRow): void {
  if (row.kind === 'layer') {
    editor.layers.setLocked(row.record.id, !row.record.locked);
  } else if (row.kind === 'group') {
    editor.groups.setLocked(row.record.id, !row.record.locked);
  } else {
    editor.elements.update(row.record.id, { locked: !row.record.locked });
  }
}

function dropElements(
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

function dropLayer(editor: AnyEditor, id: LayerId, target: TreeRow, zone: DropZone): void {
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

function Thumbnail({ id }: { readonly id: ElementId }): ReactNode {
  const view = useCanvasView();
  const revision = useEditorValue((editor) => editor.elements.get(id), {
    events: ['document.change'],
    equals: Object.is,
  });
  const [url, setUrl] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (view === undefined) {
      return undefined;
    }

    let cancelled = false;
    void view
      .exportImage({ ids: [id], padding: 2, scale: 0.25, background: 'transparent' })
      .then((result) => {
        if (!cancelled && result.blob !== undefined) {
          setUrl(URL.createObjectURL(result.blob));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [view, id, revision]);

  // Revoke a URL only once its replacement shows (or on unmount), so the image never breaks.
  useEffect(() => (url === undefined ? undefined : () => URL.revokeObjectURL(url)), [url]);

  return url === undefined ? (
    <span className="db-thumb" />
  ) : (
    <img
      className="db-thumb"
      src={url}
      alt=""
    />
  );
}

export interface LayersPanelProps {
  /** Draw small element previews (default false). */
  readonly thumbnails?: boolean;
  readonly onClose?: () => void;
}

/** Virtualized layers tree with rename, toggles, search and drag-and-drop. */
export function LayersPanel({ thumbnails = false, onClose }: LayersPanelProps): ReactNode {
  const editor = useEditor();
  const { t, openContextMenu, isHidden, registry } = useUi();
  const selection = useSelection();
  const selected = useMemo(() => new Set<string>(selection), [selection]);
  // Permission changes (a new resolver or actor) re-render rows: hide and lock depend on them.
  const permissionGeneration = useEventCount(editor, 'permissions.change');
  const treeGeneration = useEventCount(editor, 'document.change', changesTree);
  const loadGeneration = useEventCount(editor, 'document.load');
  const revision = `${useEditorValue(
    (current) => `${current.modes.current()}:${current.layers.active()}`,
    { events: TREE_EVENTS },
  )}:${treeGeneration}:${loadGeneration}:${permissionGeneration}`;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const [scroll, setScroll] = useState({ top: 0, height: 400 });
  const [drop, setDrop] = useState<{ readonly key: string; readonly zone: DropZone } | undefined>(
    undefined,
  );
  const drag = useRef<DragState | undefined>(undefined);
  const anchor = useRef<ElementId | undefined>(undefined);
  const listRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(
    () => buildLayerRows(editorTreeSource(editor), { expanded, collapsed, query }),
    [editor, revision, expanded, collapsed, query],
  );
  const range = visibleRange(scroll.top, scroll.height, ROW_STRIDE, rows.length);
  const sticky = useMemo(
    () => stickyRows(rows, scroll.top, ROW_STRIDE, TREE_PADDING),
    [rows, scroll.top],
  );
  const guide = useMemo(() => {
    const anchorIndex = rows.findIndex((row) => {
      const ids = rowIds(row);
      return row.kind !== 'layer' && ids.length > 0 && ids.every((id) => selected.has(id));
    });
    return activeGuide(
      rows,
      anchorIndex >= 0 ? anchorIndex : rows.findIndex((row) => row.kind === 'layer' && row.active),
    );
  }, [rows, selected]);

  useEffect(() => {
    const list = listRef.current;

    if (list === null) {
      return undefined;
    }

    const measure = (): void =>
      setScroll({ top: list.scrollTop, height: list.clientHeight || 400 });
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined;
    observer?.observe(list);
    return () => observer?.disconnect();
  }, []);

  const toggleExpanded = (row: TreeRow): void => {
    if (row.kind === 'layer') {
      setCollapsed((current) => {
        const next = new Set(current);

        if (next.has(row.key)) {
          next.delete(row.key);
        } else {
          next.add(row.key);
        }

        return next;
      });
    } else {
      setExpanded((current) => {
        const next = new Set(current);

        if (next.has(row.key)) {
          next.delete(row.key);
        } else {
          next.add(row.key);
        }

        return next;
      });
    }
  };

  const select = (row: TreeRow, event: MouseEvent | KeyboardEvent): void => {
    if (row.kind === 'layer') {
      editor.layers.setActive(row.record.id);
      return;
    }

    const ids = rowIds(row);

    if (event.shiftKey && anchor.current !== undefined && row.kind === 'element') {
      const elementRows = rows.filter((entry) => entry.kind === 'element');
      const from = elementRows.findIndex((entry) => entry.record.id === anchor.current);
      const to = elementRows.findIndex((entry) => entry.record.id === row.record.id);

      if (from >= 0 && to >= 0) {
        const [low, high] = from < to ? [from, to] : [to, from];
        editor.selection.set(
          elementRows.slice(low, high + 1).map((entry) => entry.record.id as ElementId),
        );
        return;
      }
    }

    if (event.metaKey || event.ctrlKey) {
      const current = new Set(editor.selection.get());
      const all = ids.every((id) => current.has(id));

      for (const id of ids) {
        if (all) {
          current.delete(id);
        } else {
          current.add(id);
        }
      }

      editor.selection.set([...current]);
    } else {
      editor.selection.set(ids);
    }

    anchor.current = ids[0];
  };

  const onRowKeyDown = (row: TreeRow, event: KeyboardEvent<HTMLDivElement>): void => {
    if (editing !== undefined) {
      return;
    }

    // The layer menu's shortcuts act on the focused layer row.
    if (
      row.kind === 'layer' &&
      runLayerShortcut(event, [...layerMenuItems(t, isHidden), ...registry.contextMenu.list()], {
        editor,
        layer: row.record,
        selection: editor.selection.get(),
        world: editor.viewport.screenToWorld({ x: 0, y: 0 }),
        t,
      })
    ) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (event.key === 'F2') {
      event.preventDefault();

      if (canRename(editor, row)) {
        setEditing(row.key);
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      select(row, event);
    } else if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      const up = event.key === 'ArrowUp';

      if (row.kind === 'layer') {
        const index = rows.indexOf(row);
        const sibling = rows
          .slice(0, index)
          .reverse()
          .concat(rows.slice(index + 1))
          .find(
            (entry) =>
              entry.kind === 'layer' &&
              entry.depth === row.depth &&
              (up ? rows.indexOf(entry) < index : rows.indexOf(entry) > index),
          );

        if (sibling !== undefined) {
          dropLayer(editor, row.record.id, sibling, up ? 'above' : 'below');
        }
      } else if (row.kind === 'element') {
        if (up) {
          editor.order.bringForward([row.record.id]);
        } else {
          editor.order.sendBackward([row.record.id]);
        }
      }
    } else if (event.key === 'ArrowRight' && row.expandable && !row.expanded) {
      toggleExpanded(row);
    } else if (event.key === 'ArrowLeft' && row.expanded) {
      toggleExpanded(row);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = (event.currentTarget.parentElement?.querySelector(
        `[data-row-index="${rows.indexOf(row) + (event.key === 'ArrowDown' ? 1 : -1)}"]`,
      ) ?? null) as HTMLElement | null;
      next?.focus();
    }
  };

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

  const renderRow = (row: TreeRow, index: number, top: number, pinned = false): ReactNode => {
    const ids = rowIds(row);
    const lockable = canLock(editor, row);
    const isSelected =
      row.kind === 'layer' ? row.active : ids.length > 0 && ids.every((id) => selected.has(id));
    const reorderable =
      row.kind === 'layer'
        ? editor.permissions.can('core.manage-layers', { layer: row.record.id })
        : ids.every((id) => editor.permissions.can('core.reorder', id));
    const name = rowName(row, t);
    return (
      <div
        key={row.key}
        {...(pinned
          ? { 'aria-hidden': true, tabIndex: -1, 'data-testid': `layer-pinned-${row.record.id}` }
          : {
              role: 'treeitem',
              'aria-level': row.depth + 1,
              'aria-selected': isSelected,
              'aria-expanded': row.expandable ? row.expanded : undefined,
              tabIndex: index === 0 ? 0 : -1,
              'data-row-index': index,
              'data-testid': `layer-row-${row.kind}-${row.record.id}`,
            })}
        className={cx(
          'db-row-item',
          `db-row-${row.kind}`,
          isSelected && 'db-selected',
          isHiddenRow(row) && 'db-dimmed',
          drop?.key === row.key && `db-drop-${drop.zone}`,
        )}
        style={{
          position: 'absolute',
          top,
          height: ROW_HEIGHT,
          left: 0,
          right: 0,
          paddingInlineStart: ROW_PADDING + row.depth * INDENT,
          ['--db-row-indent' as string]: `${ROW_PADDING + row.depth * INDENT}px`,
        }}
        title={name}
        draggable={reorderable && editing !== row.key}
        onClick={(event) => {
          select(row, event);

          if (pinned && listRef.current !== null) {
            listRef.current.scrollTop = TREE_PADDING + (index - row.depth) * ROW_STRIDE;
          }
        }}
        onDoubleClick={() => {
          if (canRename(editor, row)) {
            setEditing(row.key);
          }
        }}
        onKeyDown={(event) => onRowKeyDown(row, event)}
        onContextMenu={(event) => {
          event.preventDefault();

          if (row.kind !== 'layer' && !isSelected) {
            editor.selection.set(ids);
          }

          openContextMenu({
            clientX: event.clientX,
            clientY: event.clientY,
            ...(row.kind === 'element' ? { elementId: row.record.id } : {}),
            ...(row.kind === 'layer' ? { layerId: row.record.id } : {}),
          });
        }}
        onDragStart={(event) => {
          const dragging =
            row.kind === 'layer'
              ? { kind: 'layer' as const, ids: [row.record.id] }
              : {
                  kind: 'elements' as const,
                  ids: isSelected ? editor.selection.get() : ids,
                };
          drag.current = dragging;
          event.dataTransfer.effectAllowed = 'move';
          const own: readonly string[] = row.kind === 'layer' ? [row.record.id] : ids;
          setDragBadge(
            event,
            dragging.ids.length === own.length && dragging.ids.every((id) => own.includes(id))
              ? name
              : t('layers.dragCount', { count: dragging.ids.length }),
          );
          event.dataTransfer.setData('application/x-drawback-layers', dragging.ids.join(','));
        }}
        onDragEnd={() => {
          drag.current = undefined;
          setDrop(undefined);
        }}
      >
        {Array.from({ length: row.depth }, (_, level) => (
          <span
            key={level}
            aria-hidden="true"
            className={cx(
              'db-tree-guide',
              guide !== undefined &&
                guide.level === level &&
                index >= guide.start &&
                index < guide.end &&
                'db-active',
            )}
            style={{ insetInlineStart: ROW_PADDING + level * INDENT + TOGGLE_SIZE / 2 }}
          />
        ))}
        {row.expandable ? (
          <button
            type="button"
            className="db-tree-toggle"
            tabIndex={-1}
            aria-label={row.expanded ? t('layers.collapse') : t('layers.expand')}
            onClick={(event) => {
              event.stopPropagation();
              toggleExpanded(row);
            }}
          >
            <Icon name={row.expanded ? 'collapse' : 'expand'} />
          </button>
        ) : (
          <span className="db-tree-toggle" />
        )}
        {row.kind === 'element' && thumbnails ? (
          <Thumbnail id={row.record.id} />
        ) : (
          <Icon
            name={row.kind === 'layer' ? 'layers' : row.kind === 'group' ? 'group' : row.icon}
          />
        )}
        {editing === row.key ? (
          <input
            className="db-rename"
            defaultValue={name}
            aria-label={t('layers.rename')}
            autoFocus
            data-testid="layer-rename"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                rename(editor, row, event.currentTarget.value);
                setEditing(undefined);
              } else if (event.key === 'Escape') {
                event.stopPropagation();
                setEditing(undefined);
              }
            }}
            onBlur={(event) => {
              rename(editor, row, event.currentTarget.value);
              setEditing(undefined);
            }}
          />
        ) : (
          <span className="db-row-name">{name}</span>
        )}
        <span
          className="db-row-actions"
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {row.kind === 'layer' && !isHidden('layers:add') && (
            <IconButton
              icon="add"
              label={t('layers.addChild')}
              disabled={!editor.permissions.can('core.manage-layers', { layer: row.record.id })}
              onClick={() => addLayer(row.record.id)}
              className="db-row-action"
              tabIndex={-1}
              testId={`layer-add-${row.record.id}`}
            />
          )}
          {row.kind !== 'group' && (
            <IconButton
              icon={isHiddenRow(row) ? 'eyeOff' : 'eye'}
              label={isHiddenRow(row) ? t('layers.show') : t('layers.hide')}
              disabled={!lockable}
              onClick={() => toggleVisible(editor, row)}
              className="db-row-action"
              tabIndex={-1}
              testId={`layer-visibility-${row.record.id}`}
            />
          )}
          {row.kind === 'layer' &&
            !isHidden('layers:delete') &&
            canDeleteLayer(editor, row.record.id) && (
              <IconButton
                icon="delete"
                label={t('layers.delete')}
                onClick={() =>
                  deleteLayer(
                    editor,
                    row.record.id,
                    t('layers.deleteConfirm', { name: row.record.name }),
                  )
                }
                className="db-row-action"
                tabIndex={-1}
                testId={`layer-delete-${row.record.id}`}
              />
            )}
          <IconButton
            icon={isLocked(row) ? 'lock' : 'unlock'}
            label={isLocked(row) ? t('layers.unlock') : t('layers.lock')}
            disabled={!lockable}
            onClick={() => toggleLocked(editor, row)}
            className={cx('db-row-action', isLocked(row) && 'db-on')}
            tabIndex={-1}
            testId={`layer-lock-${row.record.id}`}
          />
        </span>
      </div>
    );
  };

  const addLayer = (parentId?: LayerId): void => {
    const id = editor.layers.create({
      name: t('layers.newName', { number: editor.layers.list().length + 1 }),
      ...(parentId === undefined ? {} : { parentId }),
    });
    editor.layers.setActive(id);

    if (parentId !== undefined) {
      setCollapsed((current) => {
        const next = new Set(current);
        next.delete(layerKey(parentId));
        return next;
      });
    }
  };

  return (
    <Island
      className="db-layers"
      label={t('layers.label')}
      testId="layers-panel"
    >
      <header className="db-panel-header">
        <h2>{t('layers.label')}</h2>
        {!isHidden('layers:add') && (
          <IconButton
            icon="add"
            label={t('layers.add')}
            onClick={() => addLayer()}
            testId="layers-add"
            disabled={!editor.permissions.can('core.manage-layers')}
          />
        )}
        {onClose !== undefined && (
          <IconButton
            icon="close"
            label={t('dialog.close')}
            onClick={onClose}
            testId="layers-close"
          />
        )}
      </header>
      <label className="db-search">
        <Icon name="search" />
        <input
          type="search"
          placeholder={t('layers.search')}
          aria-label={t('layers.search')}
          value={query}
          data-testid="layers-search"
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div
        ref={listRef}
        className="db-tree"
        role="tree"
        aria-label={t('layers.label')}
        aria-multiselectable="true"
        data-testid="layers-tree"
        onScroll={(event) =>
          setScroll({
            top: event.currentTarget.scrollTop,
            height: event.currentTarget.clientHeight,
          })
        }
        onDragOver={(event) => {
          const target = dropTargetAt(event);
          showDrop(target);

          if (target !== undefined) {
            event.preventDefault();
          }
        }}
        onDragLeave={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const inside =
            event.clientX > rect.left &&
            event.clientX < rect.right &&
            event.clientY > rect.top &&
            event.clientY < rect.bottom;

          if (!inside) {
            showDrop(undefined);
          }
        }}
        onDrop={(event) => {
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
              dropLayer(editor, dragging.ids[0] as LayerId, target.row, target.zone);
            } else {
              dropElements(editor, dragging.ids as ElementId[], target.row, target.zone);
            }
          } catch (error) {
            editor.events.reportError(toError(error), 'layers panel drop');
          }
        }}
      >
        {rows.length === 0 && (
          <p className="db-caption">{query === '' ? t('layers.empty') : t('layers.noMatches')}</p>
        )}
        {sticky.length > 0 && (
          <div className="db-tree-pinned">
            {sticky.map((entry, position) => {
              const row = rows[entry.index];
              return row === undefined ? null : (
                <div
                  key={row.key}
                  className={cx(
                    'db-pinned-row',
                    position === sticky.length - 1 && 'db-pinned-last',
                  )}
                  style={{ top: entry.top, height: ROW_STRIDE, zIndex: sticky.length - position }}
                >
                  {renderRow(row, entry.index, 0, true)}
                </div>
              );
            })}
          </div>
        )}
        <div
          ref={contentRef}
          style={{
            height: rows.length === 0 ? 0 : rows.length * ROW_STRIDE - ROW_GAP + 2 * TREE_PADDING,
            position: 'relative',
          }}
        >
          {rows
            .slice(range.start, range.end)
            .map((row, offset) =>
              renderRow(
                row,
                range.start + offset,
                TREE_PADDING + (range.start + offset) * ROW_STRIDE,
              ),
            )}
          {drop?.key === END_KEY && (
            <div
              className="db-drop-end db-drop-below"
              style={{
                top: TREE_PADDING + rows.length * ROW_STRIDE - ROW_GAP,
                ['--db-row-indent' as string]: `${ROW_PADDING}px`,
              }}
            />
          )}
        </div>
      </div>
    </Island>
  );
}
