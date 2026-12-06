import type {
  AnyEditor,
  DocumentChangeEvent,
  EditorEventMap,
  EditorEventName,
  ElementId,
  LayerId,
} from '@drawback/core';
import { useEditor, useEditorValue, useSelection } from '@drawback/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Icon } from '../../components/icons.js';
import { IconButton, Island, cx } from '../../components/primitives.js';
import { layerMenuItems, runLayerShortcut } from '../../lib/layers.js';
import { useUi } from '../../stores/ui-context.js';
import { LayerTreeRow, ROW_PADDING } from './layer-row.js';
import {
  activeGuide,
  buildLayerRows,
  editorTreeSource,
  layerKey,
  ROW_GAP,
  ROW_STRIDE,
  stickyRows,
  TREE_PADDING,
  visibleRange,
  type TreeRow,
} from './layers-tree.js';
import { canRename, dropLayer, rowIds } from './row-actions.js';
import { END_KEY, useRowDrag } from './use-row-drag.js';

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

export interface LayersPanelProps {
  /** Draw small element previews (default false). */
  readonly thumbnails?: boolean;
  readonly onClose?: () => void;
}

/** Virtualized layers tree with rename, toggles, search and drag-and-drop. */
export function LayersPanel({ thumbnails = false, onClose }: LayersPanelProps): ReactNode {
  const editor = useEditor();
  const { t, isHidden, registry } = useUi();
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
  const drag = useRowDrag({ editor, rows, sticky, listRef, contentRef });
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
    const setToggled = row.kind === 'layer' ? setCollapsed : setExpanded;
    setToggled((current) => {
      const next = new Set(current);

      if (!next.delete(row.key)) {
        next.add(row.key);
      }

      return next;
    });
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
        editor.selection.set(elementRows.slice(low, high + 1).map((entry) => entry.record.id));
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

  const renderRow = (row: TreeRow, index: number, top: number, pinned = false): ReactNode => {
    const ids = rowIds(row);
    return (
      <LayerTreeRow
        key={row.key}
        row={row}
        index={index}
        top={top}
        pinned={pinned}
        selected={
          row.kind === 'layer' ? row.active : ids.length > 0 && ids.every((id) => selected.has(id))
        }
        editing={editing === row.key}
        thumbnails={thumbnails}
        guide={guide}
        dropZone={drag.drop?.key === row.key ? drag.drop.zone : undefined}
        drag={drag}
        onSelect={(event) => {
          select(row, event);

          if (pinned && listRef.current !== null) {
            listRef.current.scrollTop = TREE_PADDING + (index - row.depth) * ROW_STRIDE;
          }
        }}
        onToggle={() => toggleExpanded(row)}
        onEditing={(next) => setEditing(next ? row.key : undefined)}
        onKeyDown={(event) => onRowKeyDown(row, event)}
        onAddLayer={addLayer}
      />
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
        {...drag.listHandlers}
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
          {drag.drop?.key === END_KEY && (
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
