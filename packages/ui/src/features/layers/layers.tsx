import { toError } from '@drawback/core';
import type { AnyEditor, EditorEventName, ElementId, LayerId } from '@drawback/core';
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
import { buildLayerRows, editorTreeSource, visibleRange, type TreeRow } from './layers-tree.js';
import { IconButton, Island, cx } from '../../components/primitives.js';

const ROW_HEIGHT = 30;
const TREE_EVENTS = [
  'document.change',
  'document.load',
  'layer.change',
  'layer.active',
  'group.change',
  'permissions.change',
  'mode.change',
] as const;

type DropZone = 'above' | 'below' | 'inside';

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

/** Counts an editor event; components that read it re-render each time the event fires. */
function useEventCount(editor: AnyEditor, name: EditorEventName): number {
  const count = useRef(0);
  const subscribe = useCallback(
    (notify: () => void) =>
      editor.events.on(name, () => {
        count.current += 1;
        notify();
      }),
    [editor, name],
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

  editor.transact(
    () => {
      const moving = ids.filter((id) => editor.elements.get(id)?.layerId !== anchorRecord.layerId);

      if (moving.length > 0) {
        editor.layers.moveElements(moving, anchorRecord.layerId);
      }

      const ordered = zone === 'below' ? ids : [...ids].reverse();

      for (const id of ordered) {
        editor.order.place(id, zone === 'below' ? { before: anchor } : { after: anchor });
      }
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

    let objectUrl: string | undefined;
    let cancelled = false;
    void view
      .exportImage({ ids: [id], padding: 2, scale: 0.25, background: 'transparent' })
      .then((result) => {
        if (!cancelled && result.blob !== undefined) {
          objectUrl = URL.createObjectURL(result.blob);
          setUrl(objectUrl);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;

      if (objectUrl !== undefined) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [view, id, revision]);

  return url === undefined ? (
    <span className="nx-thumb" />
  ) : (
    <img
      className="nx-thumb"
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

/**
 * Layers, groups and elements as a virtualized tree: selection sync, rename, visibility and
 * lock toggles, search, drag-and-drop reordering and moving between layers.
 */
export function LayersPanel({ thumbnails = false, onClose }: LayersPanelProps): ReactNode {
  const editor = useEditor();
  const { t, openContextMenu, isHidden } = useUi();
  const selection = useSelection();
  const selected = useMemo(() => new Set<string>(selection), [selection]);
  // Permission changes (a new resolver or actor) re-render rows: hide and lock depend on them.
  const permissionGeneration = useEventCount(editor, 'permissions.change');
  const revision = `${useEditorValue(
    (current) =>
      `${current.document.revision}:${current.modes.current()}:${current.layers.active()}`,
    { events: TREE_EVENTS },
  )}:${permissionGeneration}`;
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
  const rows = useMemo(
    () => buildLayerRows(editorTreeSource(editor), { expanded, collapsed, query }),
    [editor, revision, expanded, collapsed, query],
  );
  const range = visibleRange(scroll.top, scroll.height, ROW_HEIGHT, rows.length);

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

    if (event.key === 'F2') {
      event.preventDefault();
      setEditing(row.key);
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

  const zoneOf = (event: DragEvent<HTMLDivElement>, row: TreeRow): DropZone => {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientY - rect.top) / rect.height;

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

  const addLayer = (): void => {
    const id = editor.layers.create({
      name: t('layers.newName', { number: editor.layers.list().length + 1 }),
    });
    editor.layers.setActive(id);
  };

  return (
    <Island
      className="nx-layers"
      label={t('layers.label')}
      testId="layers-panel"
    >
      <header className="nx-panel-header">
        <h2>{t('layers.label')}</h2>
        {!isHidden('layers:add') && (
          <IconButton
            icon="add"
            label={t('layers.add')}
            onClick={addLayer}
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
      <label className="nx-search">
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
        className="nx-tree"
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
      >
        {rows.length === 0 && (
          <p className="nx-caption">{query === '' ? t('layers.empty') : t('layers.noMatches')}</p>
        )}
        <div style={{ height: rows.length * ROW_HEIGHT, position: 'relative' }}>
          {rows.slice(range.start, range.end).map((row, offset) => {
            const index = range.start + offset;
            const ids = rowIds(row);
            const lockable = canLock(editor, row);
            const isSelected =
              row.kind === 'layer'
                ? row.active
                : ids.length > 0 && ids.every((id) => selected.has(id));
            const reorderable =
              row.kind === 'layer'
                ? editor.permissions.can('core.manage-layers', { layer: row.record.id })
                : ids.every((id) => editor.permissions.can('core.reorder', id));
            const name = rowName(row, t);
            return (
              <div
                key={row.key}
                role="treeitem"
                aria-level={row.depth + 1}
                aria-selected={isSelected}
                aria-expanded={row.expandable ? row.expanded : undefined}
                tabIndex={index === 0 ? 0 : -1}
                data-row-index={index}
                data-testid={`layer-row-${row.kind}-${row.record.id}`}
                className={cx(
                  'nx-row-item',
                  `nx-row-${row.kind}`,
                  isSelected && 'nx-selected',
                  isHiddenRow(row) && 'nx-dimmed',
                  drop?.key === row.key && `nx-drop-${drop.zone}`,
                )}
                style={{
                  position: 'absolute',
                  top: index * ROW_HEIGHT,
                  height: ROW_HEIGHT,
                  left: 0,
                  right: 0,
                  paddingInlineStart: 4 + row.depth * 14,
                }}
                title={
                  reorderable
                    ? undefined
                    : editor.permissions.explain(
                        row.kind === 'layer' ? 'core.manage-layers' : 'core.reorder',
                        row.kind === 'layer' ? { layer: row.record.id } : ids[0],
                      ).reason
                }
                draggable={reorderable && editing !== row.key}
                onClick={(event) => select(row, event)}
                onDoubleClick={() => setEditing(row.key)}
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
                  event.dataTransfer.setData(
                    'application/x-drawback-layers',
                    dragging.ids.join(','),
                  );
                }}
                onDragOver={(event) => {
                  if (!canDrop(row)) {
                    return;
                  }

                  event.preventDefault();
                  setDrop({ key: row.key, zone: zoneOf(event, row) });
                }}
                onDragLeave={() =>
                  setDrop((current) => (current?.key === row.key ? undefined : current))
                }
                onDrop={(event) => {
                  event.preventDefault();
                  const dragging = drag.current;
                  const zone = zoneOf(event, row);
                  drag.current = undefined;
                  setDrop(undefined);

                  if (dragging === undefined) {
                    return;
                  }

                  try {
                    if (dragging.kind === 'layer') {
                      dropLayer(editor, dragging.ids[0] as LayerId, row, zone);
                    } else {
                      dropElements(editor, dragging.ids as ElementId[], row, zone);
                    }
                  } catch (error) {
                    editor.events.reportError(toError(error), 'layers panel drop');
                  }
                }}
                onDragEnd={() => {
                  drag.current = undefined;
                  setDrop(undefined);
                }}
              >
                {row.expandable ? (
                  <button
                    type="button"
                    className="nx-tree-toggle"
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
                  <span className="nx-tree-toggle" />
                )}
                {row.kind === 'element' && thumbnails ? (
                  <Thumbnail id={row.record.id} />
                ) : (
                  <Icon
                    name={
                      row.kind === 'layer' ? 'layers' : row.kind === 'group' ? 'group' : row.icon
                    }
                  />
                )}
                {editing === row.key ? (
                  <input
                    className="nx-rename"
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
                  <span className="nx-row-name">{name}</span>
                )}
                <span
                  className="nx-row-actions"
                  onClick={(event) => event.stopPropagation()}
                  onDoubleClick={(event) => event.stopPropagation()}
                >
                  {row.kind !== 'group' && (
                    <IconButton
                      icon={isHiddenRow(row) ? 'eyeOff' : 'eye'}
                      label={isHiddenRow(row) ? t('layers.show') : t('layers.hide')}
                      disabled={!lockable}
                      onClick={() => toggleVisible(editor, row)}
                      className="nx-row-action"
                      tabIndex={-1}
                      testId={`layer-visibility-${row.record.id}`}
                    />
                  )}
                  <IconButton
                    icon={isLocked(row) ? 'lock' : 'unlock'}
                    label={isLocked(row) ? t('layers.unlock') : t('layers.lock')}
                    disabled={!lockable}
                    onClick={() => toggleLocked(editor, row)}
                    className={cx('nx-row-action', isLocked(row) && 'nx-on')}
                    tabIndex={-1}
                    testId={`layer-lock-${row.record.id}`}
                  />
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </Island>
  );
}
