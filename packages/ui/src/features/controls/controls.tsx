import {
  useActiveTool,
  useCommand,
  useEditor,
  useEditorValue,
  useGrid,
  usePresentation,
} from '@drawback/react';
import type { AnyEditor } from '@drawback/core';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useUi } from '../../stores/ui-context.js';
import {
  IconButton,
  Island,
  MenuItems,
  Popover,
  type MenuEntry,
} from '../../components/primitives.js';

export function UndoRedo(): ReactNode {
  const { t } = useUi();
  const undo = useCommand('core.undo');
  const redo = useCommand('core.redo');
  return (
    <Island
      className="db-row"
      testId="undo-redo"
    >
      <IconButton
        icon="undo"
        label={t('history.undo')}
        shortcut={undo.shortcuts}
        disabled={!undo.enabled}
        onClick={() => undo.run()}
        testId="undo"
      />
      <IconButton
        icon="redo"
        label={t('history.redo')}
        shortcut={redo.shortcuts}
        disabled={!redo.enabled}
        onClick={() => redo.run()}
        testId="redo"
      />
    </Island>
  );
}

export interface ZoomControlsProps {
  /** Shown above the controls while the minimap toggle is pressed; without it there is no toggle. */
  readonly minimap?: ReactNode;
}

export function ZoomControls({ minimap }: ZoomControlsProps = {}): ReactNode {
  const { t, isOpen, setOpen } = useUi();
  // Zoom only: panning must not re-render the controls.
  const zoom = useEditorValue((current) => current.viewport.get().zoom, {
    events: ['viewport.change'],
  });
  const zoomIn = useCommand('core.zoomIn');
  const zoomOut = useCommand('core.zoomOut');
  const reset = useCommand('core.resetZoom');
  const fit = useCommand('core.zoomToFit');
  const toSelection = useCommand('core.zoomToSelection');
  const [menuOpen, setMenuOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const percent = Math.round(zoom * 100);
  const minimapOpen = minimap !== undefined && isOpen('minimap');
  const entries: readonly MenuEntry[] = [
    {
      id: 'zoom-in',
      label: t('zoom.in'),
      icon: 'add',
      shortcut: zoomIn.shortcuts[0],
      onSelect: () => zoomIn.run(),
    },
    {
      id: 'zoom-out',
      label: t('zoom.out'),
      icon: 'minus',
      shortcut: zoomOut.shortcuts[0],
      onSelect: () => zoomOut.run(),
    },
    {
      id: 'zoom-fit',
      label: t('zoom.fit'),
      icon: 'zoomFit',
      shortcut: fit.shortcuts[0],
      separatorBefore: true,
      onSelect: () => fit.run(),
    },
    {
      id: 'zoom-selection',
      label: t('zoom.toSelection'),
      icon: 'zoomFit',
      shortcut: toSelection.shortcuts[0],
      disabled: !toSelection.enabled,
      onSelect: () => toSelection.run(),
    },
    {
      id: 'zoom-reset',
      label: t('zoom.reset'),
      icon: 'zoomReset',
      shortcut: reset.shortcuts[0],
      onSelect: () => reset.run(),
    },
  ];
  return (
    <div className="db-zoom">
      {minimapOpen && <div className="db-minimap-card">{minimap}</div>}
      <Island
        className="db-row"
        testId="zoom-controls"
      >
        <button
          ref={anchor}
          type="button"
          className="db-zoom-level"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={`${t('zoom.menu')} (${t('zoom.level', { percent })})`}
          title={t('zoom.menu')}
          onClick={() => setMenuOpen(!menuOpen)}
          data-testid="zoom-menu"
        >
          {t('zoom.level', { percent })}
        </button>
        {minimap !== undefined && (
          <IconButton
            icon="map"
            label={t('minimap.toggle')}
            pressed={minimapOpen}
            onClick={() => setOpen('minimap', !minimapOpen)}
            className="db-minimap-toggle"
            testId="minimap-toggle"
          />
        )}
      </Island>
      <Popover
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        anchor={anchor}
        placement="top-start"
        role="menu"
        label={t('zoom.menu')}
        testId="zoom-menu-popover"
      >
        <MenuItems
          entries={entries}
          onDone={() => setMenuOpen(false)}
        />
      </Popover>
    </div>
  );
}

/** Shown when content exists but none of it is in view. */
/** Centers the content at 100% zoom, like returning to the drawing where it was made. */
export function scrollToContent(editor: AnyEditor): Promise<void> {
  const content = editor.elements.contentBounds();

  if (content === undefined) {
    return Promise.resolve();
  }

  const { zoom } = editor.viewport.get();
  const visible = editor.viewport.visibleBounds();
  const width = (visible.maxX - visible.minX) * zoom;
  const height = (visible.maxY - visible.minY) * zoom;
  return editor.viewport.set(
    {
      zoom: 1,
      x: (content.minX + content.maxX) / 2 - width / 2,
      y: (content.minY + content.maxY) / 2 - height / 2,
    },
    { animate: { duration: 300 } },
  );
}

export function ScrollToContent(): ReactNode {
  const editor = useEditor();
  const { t } = useUi();
  const revision = useEditorValue((current) => current.document.revision, {
    events: ['document.change', 'document.load', 'permissions.change', 'layer.change'],
  });
  // Selectors run on every event; compute O(n) bounds at most once per render instead.
  const content = useMemo(
    () => (revision >= 0 ? editor.elements.contentBounds() : undefined),
    [editor, revision],
  );
  const lost = useEditorValue(
    (current) => {
      if (content === undefined) {
        return false;
      }

      const visible = current.viewport.visibleBounds();
      return (
        content.maxX < visible.minX ||
        content.minX > visible.maxX ||
        content.maxY < visible.minY ||
        content.minY > visible.maxY
      );
    },
    { events: ['viewport.change'] },
  );

  if (!lost) {
    return null;
  }

  return (
    <button
      type="button"
      className="db-pill"
      onClick={() => void scrollToContent(editor)}
      data-testid="scroll-to-content"
    >
      {t('scroll.toContent')}
    </button>
  );
}

export function LaserButton(): ReactNode {
  const editor = useEditor();
  const active = useActiveTool();
  const { t } = useUi();
  const available = useEditorValue(
    (current) => current.tools.has('core.laser') && current.tools.isAvailable('core.laser'),
    {
      events: ['mode.change', 'permissions.change', 'tool.change'],
    },
  );

  if (!available) {
    return null;
  }

  return (
    <IconButton
      icon="laser"
      label={t('laser.label')}
      shortcut="K"
      pressed={active === 'core.laser'}
      onClick={() => editor.tools.activate(active === 'core.laser' ? 'core.select' : 'core.laser')}
      testId="laser-button"
    />
  );
}

export function ZenToggle(): ReactNode {
  const { t } = useUi();
  const presentation = usePresentation();
  const zen = useCommand('core.zen.toggle');
  return (
    <IconButton
      icon="focus"
      label={presentation.zen ? t('zen.exit') : t('zen.enter')}
      shortcut={zen.shortcuts}
      pressed={presentation.zen}
      onClick={() => zen.run()}
      testId="zen-toggle"
    />
  );
}

export function ExitZenButton(): ReactNode {
  const { t } = useUi();
  const zen = useCommand('core.zen.toggle');
  return (
    <button
      type="button"
      className="db-pill"
      onClick={() => zen.run()}
      data-testid="zen-exit"
    >
      {t('zen.exit')}
    </button>
  );
}

export function GridControls(): ReactNode {
  const { t } = useUi();
  const grid = useGrid();
  const toggle = useCommand('core.grid.toggle');
  return (
    <IconButton
      icon="grid"
      label={t('grid.toggle')}
      shortcut={toggle.shortcuts}
      pressed={grid.visible}
      disabled={!toggle.enabled}
      onClick={() => toggle.run()}
      testId="grid-toggle"
    />
  );
}
