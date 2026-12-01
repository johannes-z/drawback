import type { ElementId } from '@drawback/core';
import {
  useEditor,
  useEditorValue,
  useElement,
  usePermission,
  useSelection,
} from '@drawback/react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { LINK_COMMAND } from '../../lib/commands.js';
import { useUi } from '../../stores/ui-context.js';
import { IconButton, cx } from '../../components/primitives.js';

/** Opens the link editor for the single selected element (Mod+K, context menu, properties). */

/** Screen gap between the element and the popover; clears the rotation handle. */
const POPOVER_GAP = 44;
/** Approximate popover height, used to decide whether it fits above the element. */
const POPOVER_HEIGHT = 44;
const VIEW_MARGIN = 8;

function LinkInput({
  id,
  onDone,
}: {
  readonly id: ElementId;
  readonly onDone: () => void;
}): ReactNode {
  const editor = useEditor();
  const { t } = useUi();
  const current = editor.links.get(id);
  const [draft, setDraft] = useState(current ?? '');
  const [error, setError] = useState(false);
  const finished = useRef(false);

  /** Saves the draft (empty removes the link); false when the link is rejected. */
  const commit = (): boolean => {
    const trimmed = draft.trim();
    const next = trimmed === '' ? undefined : trimmed;

    if (next === current) {
      return true;
    }

    try {
      editor.links.set(id, next);
      return true;
    } catch {
      setError(true);
      return false;
    }
  };
  const finish = (): void => {
    finished.current = true;
    onDone();
  };

  return (
    <>
      <input
        type="text"
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- the editor opens on an explicit request.
        autoFocus
        className={cx('db-link-input', error && 'db-invalid')}
        value={draft}
        placeholder={t('link.placeholder')}
        aria-label={t('link.label')}
        aria-invalid={error}
        data-testid="link-input"
        onChange={(event) => {
          setDraft(event.target.value);
          setError(false);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();

            if (commit()) {
              finish();
            }
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            finish();
          }
        }}
        onBlur={() => {
          // Clicking elsewhere saves like Excalidraw; a rejected link is dropped, not kept open.
          if (!finished.current) {
            commit();
            finish();
          }
        }}
      />
      {error && (
        <p
          className="db-link-error"
          role="alert"
        >
          {t('link.invalid')}
        </p>
      )}
    </>
  );
}

/**
 * Excalidraw-style link editor: a popover above the single selected element. It shows the
 * element's link (click to open) with edit and remove buttons, or an input while editing
 * (Mod+K, "Edit link…" in the context menu, the properties action). Enter or clicking away
 * saves, Escape cancels, an empty link removes it.
 */
export function LinkEditor(): ReactNode {
  const editor = useEditor();
  const { t, isOpen, setOpen } = useUi();
  const selection = useSelection();
  const id = selection.length === 1 ? selection[0] : undefined;
  const element = useElement(id);
  const canEdit = usePermission('core.edit.content', id);
  const busy = useEditorValue(
    (current) =>
      current.interactions.active() !== undefined || current.text.editing() !== undefined,
    {
      events: ['interaction.start', 'interaction.commit', 'interaction.cancel', 'text.editing'],
    },
  );
  const ref = useRef<HTMLDivElement>(null);
  const editing = isOpen('link') && id !== undefined && canEdit;
  const url = typeof element?.link === 'string' ? element.link : undefined;
  const shown =
    id !== undefined && element !== undefined && !busy && (editing || url !== undefined);
  // Follow the viewport only while the popover shows, so panning doesn't re-render it otherwise.
  const viewport =
    useEditorValue((current) => (shown ? current.viewport.get() : undefined), {
      events: ['viewport.change'],
    }) ?? editor.viewport.get();

  useEffect(() => {
    const offCommand = editor.commands.register(
      {
        id: LINK_COMMAND,
        label: t('link.edit'),
        canRun: () => {
          const selected = editor.selection.get();
          return (
            selected.length === 1 &&
            selected[0] !== undefined &&
            editor.permissions.can('core.edit.content', selected[0])
          );
        },
        run: () => setOpen('link', true),
      },
      { replace: true },
    );
    const offKey = editor.input.keymap.bind('Mod+K', LINK_COMMAND);
    return () => {
      offKey();
      offCommand();
    };
  }, [editor, setOpen, t]);

  // Selecting something else ends an edit (and so does unmounting the editor).
  useEffect(() => {
    const off = editor.events.on('selection.change', () => setOpen('link', false));
    return () => {
      off();
      setOpen('link', false);
    };
  }, [editor, setOpen]);

  const bounds = element === undefined ? undefined : editor.elements.boundsFor(element, 'visual');
  const centerX =
    bounds === undefined ? 0 : ((bounds.minX + bounds.maxX) / 2 - viewport.x) * viewport.zoom;
  const top = bounds === undefined ? 0 : (bounds.minY - viewport.y) * viewport.zoom;
  const bottom = bounds === undefined ? 0 : (bounds.maxY - viewport.y) * viewport.zoom;
  const above = top - POPOVER_GAP - POPOVER_HEIGHT >= VIEW_MARGIN;

  // Keep the popover inside the view horizontally once its width is known.
  useLayoutEffect(() => {
    const node = ref.current;
    const parent = node?.offsetParent;

    if (node === null || !(parent instanceof HTMLElement)) {
      return;
    }

    const half = node.offsetWidth / 2;
    const left = Math.max(
      half + VIEW_MARGIN,
      Math.min(centerX, parent.clientWidth - half - VIEW_MARGIN),
    );
    node.style.left = `${left}px`;
  });

  if (!shown) {
    return null;
  }

  const openable = url !== undefined && editor.links.canOpen(url, { elementId: id });

  return (
    <div
      ref={ref}
      className="db-link-popover db-island"
      role="group"
      aria-label={t('link.label')}
      data-testid="link-editor"
      style={{
        left: centerX,
        top: above ? top - POPOVER_GAP : bottom + POPOVER_GAP,
        transform: above ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
      }}
    >
      {editing ? (
        <LinkInput
          key={id}
          id={id}
          onDone={() => setOpen('link', false)}
        />
      ) : (
        <>
          {openable ? (
            <a
              className="db-link-url"
              href={url}
              title={url}
              data-testid="link-url"
              onClick={(event) => {
                event.preventDefault();
                editor.links.open(id, { source: 'pointer' });
              }}
            >
              {url}
            </a>
          ) : (
            <span
              className="db-link-url db-inert"
              title={url}
              data-testid="link-url"
            >
              {url}
            </span>
          )}
          {canEdit && (
            <>
              <IconButton
                icon="edit"
                label={t('link.change')}
                onClick={() => setOpen('link', true)}
                testId="link-edit"
              />
              <IconButton
                icon="delete"
                label={t('link.remove')}
                danger
                onClick={() => editor.links.set(id, undefined)}
                testId="link-remove"
              />
            </>
          )}
        </>
      )}
    </div>
  );
}

/** @deprecated Renamed to {@link LinkEditor}; links are edited in a popover now. */
export const LinkDialog = LinkEditor;
