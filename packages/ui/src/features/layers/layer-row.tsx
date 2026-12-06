import { toError, type ElementId, type LayerId } from '@drawback/core';
import { useCanvasView, useEditor, useEditorValue } from '@drawback/react';
import { useEffect, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Icon } from '../../components/icons.js';
import { IconButton, cx } from '../../components/primitives.js';
import { canDeleteLayer, deleteLayer } from '../../lib/layers.js';
import { useUi } from '../../stores/ui-context.js';
import { ROW_HEIGHT, type ActiveGuide, type TreeRow } from './layers-tree.js';
import {
  canLock,
  canRename,
  isHiddenRow,
  rename,
  rowIds,
  rowName,
  toggleLocked,
  toggleVisible,
  type DropZone,
} from './row-actions.js';
import type { RowDrag } from './use-row-drag.js';

export const ROW_PADDING = 4;
const INDENT = 14;
const TOGGLE_SIZE = 16;

function Thumbnail({ id }: { readonly id: ElementId }): ReactNode {
  const editor = useEditor();
  const view = useCanvasView();
  const element = useEditorValue((editor) => editor.elements.get(id), {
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
      .catch((error: unknown) => {
        if (!cancelled) {
          editor.events.reportError(toError(error), 'layers thumbnail');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [editor, view, id, element]);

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

export interface LayerTreeRowProps {
  readonly row: TreeRow;
  readonly index: number;
  readonly top: number;
  /** A copy pinned to the top of the list, hidden from assistive technology. */
  readonly pinned?: boolean;
  readonly selected: boolean;
  readonly editing: boolean;
  readonly thumbnails: boolean;
  /** The highlighted indentation guide. */
  readonly guide: ActiveGuide | undefined;
  readonly dropZone: DropZone | undefined;
  readonly drag: RowDrag;
  readonly onSelect: (event: MouseEvent) => void;
  readonly onToggle: () => void;
  readonly onEditing: (editing: boolean) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  readonly onAddLayer: (parentId: LayerId) => void;
}

/** A layer, group or element in the layers tree. */
export function LayerTreeRow({
  row,
  index,
  top,
  pinned = false,
  selected,
  editing,
  thumbnails,
  guide,
  dropZone,
  drag,
  onSelect,
  onToggle,
  onEditing,
  onKeyDown,
  onAddLayer,
}: LayerTreeRowProps): ReactNode {
  const editor = useEditor();
  const { t, openContextMenu, isHidden } = useUi();
  const ids = rowIds(row);
  const lockable = canLock(editor, row);
  const reorderable =
    row.kind === 'layer'
      ? editor.permissions.can('core.manage-layers', { layer: row.record.id })
      : ids.every((id) => editor.permissions.can('core.reorder', id));
  const name = rowName(row, t);

  return (
    <div
      {...(pinned
        ? { 'aria-hidden': true, tabIndex: -1, 'data-testid': `layer-pinned-${row.record.id}` }
        : {
            role: 'treeitem',
            'aria-level': row.depth + 1,
            'aria-selected': selected,
            'aria-expanded': row.expandable ? row.expanded : undefined,
            tabIndex: index === 0 ? 0 : -1,
            'data-row-index': index,
            'data-testid': `layer-row-${row.kind}-${row.record.id}`,
          })}
      className={cx(
        'db-row-item',
        `db-row-${row.kind}`,
        selected && 'db-selected',
        isHiddenRow(row) && 'db-dimmed',
        dropZone !== undefined && `db-drop-${dropZone}`,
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
      draggable={reorderable && !editing}
      onClick={onSelect}
      onDoubleClick={() => {
        if (canRename(editor, row)) {
          onEditing(true);
        }
      }}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => {
        event.preventDefault();

        if (row.kind !== 'layer' && !selected) {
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
        if (row.kind === 'layer') {
          drag.start(event, { kind: 'layer', id: row.record.id }, name);
          return;
        }

        const dragged = selected ? editor.selection.get() : ids;
        // A selected row's elements are all dragged, so equal counts mean just this row.
        drag.start(
          event,
          { kind: 'elements', ids: dragged },
          dragged.length === ids.length ? name : t('layers.dragCount', { count: dragged.length }),
        );
      }}
      onDragEnd={drag.end}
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
            onToggle();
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
        <Icon name={row.kind === 'layer' ? 'layers' : row.kind === 'group' ? 'group' : row.icon} />
      )}
      {editing ? (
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
              onEditing(false);
            } else if (event.key === 'Escape') {
              event.stopPropagation();
              onEditing(false);
            }
          }}
          onBlur={(event) => {
            rename(editor, row, event.currentTarget.value);
            onEditing(false);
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
            onClick={() => onAddLayer(row.record.id)}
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
          icon={row.record.locked ? 'lock' : 'unlock'}
          label={row.record.locked ? t('layers.unlock') : t('layers.lock')}
          disabled={!lockable}
          onClick={() => toggleLocked(editor, row)}
          className={cx('db-row-action', row.record.locked && 'db-on')}
          tabIndex={-1}
          testId={`layer-lock-${row.record.id}`}
        />
      </span>
    </div>
  );
}
