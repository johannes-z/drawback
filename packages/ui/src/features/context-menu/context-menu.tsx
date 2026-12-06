import type { AnyEditor, ElementId } from '@drawback/core';
import { useEditor } from '@drawback/react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useUi, type PanelId } from '../../stores/ui-context.js';

import {
  CANVAS_PROPERTIES_COMMAND,
  COPY_AS_PNG_COMMAND,
  COPY_AS_SVG_COMMAND,
  COPY_AS_TEXT_COMMAND,
  COPY_ELEMENT_LINK_COMMAND,
  LINK_COMMAND,
  MINIMAP_COMMAND,
} from '../../lib/commands.js';
import { type Translate } from '../../lib/i18n.js';

import {
  MenuItems,
  Portal,
  formatShortcut,
  handleRovingKeys,
  type MenuEntry,
} from '../../components/primitives.js';
import { isShownShortcut } from '../../lib/keyboard-layout.js';
import { layerMenuItems } from '../../lib/layers.js';
import { byOrder, type ContextMenuContext, type ContextMenuItem } from '../../lib/registry.js';

function command(
  id: string,
  commandId: string,
  label: ContextMenuItem['label'],
  order: number,
  group: string,
  options: {
    readonly args?: unknown;
    readonly when?: ContextMenuItem['when'];
    readonly danger?: boolean;
    readonly checked?: ContextMenuItem['checked'];
    /** For commands triggered by native events (clipboard) rather than the keymap. */
    readonly shortcut?: string;
  } = {},
): ContextMenuItem {
  return {
    id,
    order,
    group,
    label,
    ...(options.shortcut === undefined ? {} : { shortcut: options.shortcut }),
    ...(options.danger === undefined ? {} : { danger: options.danger }),
    ...(options.when === undefined ? {} : { when: options.when }),
    ...(options.checked === undefined ? {} : { checked: options.checked }),
    enabled: (context) =>
      context.editor.commands.has(commandId) &&
      context.editor.commands.canExecute(commandId, options.args),
    run: (context) => {
      void context.editor.commands.execute(commandId, options.args);
    },
  };
}

const onElement = (context: ContextMenuContext): boolean => context.selection.length > 0;
const onCanvas = (context: ContextMenuContext): boolean => context.selection.length === 0;
/** Shown only where it applies, like Excalidraw, rather than disabled. */
const whenRunnable =
  (commandId: string) =>
  (context: ContextMenuContext): boolean =>
    onElement(context) &&
    context.editor.commands.has(commandId) &&
    context.editor.commands.canExecute(commandId);

/** Exactly one frame is selected (Excalidraw shows its frame items only then). */
const onFrame = ({ editor, selection }: ContextMenuContext): boolean =>
  selection.length === 1 && selection[0] !== undefined && editor.frames.isFrame(selection[0]);

/** Mirrors `core.lock.toggle`: it unlocks only when every lockable element is locked. */
function allLocked({ editor, selection }: ContextMenuContext): boolean {
  const lockable = selection.filter((id) => editor.permissions.can('core.lock', id));
  return lockable.length > 0 && lockable.every((id) => editor.elements.get(id)?.locked === true);
}

/** UI state the built-in toggles reflect; optional so hosts can build the list without it. */
export interface BuiltinContextMenuState {
  isOpen(panel: PanelId): boolean;
  /** Compact (phone) layout, which has no minimap. */
  readonly compact?: boolean;
  /** Host-hidden control ids; `layers:delete` drops the layer menu's delete item. */
  isHidden?(id: string): boolean;
}

/** Built-in context menu entries in Excalidraw's order; `t` resolves labels at render time. */
export function builtinContextMenuItems(
  t: Translate,
  ui?: BuiltinContextMenuState,
): readonly ContextMenuItem[] {
  const snapping = (context: ContextMenuContext) => context.editor.snapping.settings();
  return [
    command('core.cut', 'core.cut', t('action.cut'), 100, 'clipboard', {
      when: onElement,
      shortcut: 'Mod+X',
    }),
    command('core.copy', 'core.copy', t('action.copy'), 110, 'clipboard', {
      when: onElement,
      shortcut: 'Mod+C',
    }),
    command('core.paste', 'core.paste', t('action.paste'), 120, 'clipboard', {
      shortcut: 'Mod+V',
    }),
    command(
      'core.frame.selectChildren',
      'core.frame.selectChildren',
      t('action.selectFrameChildren'),
      124,
      'frame',
      { when: onFrame },
    ),
    command(
      'core.frame.removeChildren',
      'core.frame.removeChildren',
      t('action.removeFrameChildren'),
      126,
      'frame',
      { when: onFrame },
    ),
    command('core.frame.wrap', 'core.frame.wrap', t('action.wrapInFrame'), 130, 'frame', {
      when: whenRunnable('core.frame.wrap'),
    }),
    command(COPY_AS_PNG_COMMAND, COPY_AS_PNG_COMMAND, t('action.copyAsPng'), 150, 'export'),
    command(COPY_AS_SVG_COMMAND, COPY_AS_SVG_COMMAND, t('action.copyAsSvg'), 160, 'export'),
    command(COPY_AS_TEXT_COMMAND, COPY_AS_TEXT_COMMAND, t('action.copyAsText'), 165, 'export', {
      when: whenRunnable(COPY_AS_TEXT_COMMAND),
    }),
    command('core.selectAll', 'core.selectAll', t('action.selectAll'), 170, 'select', {
      when: onCanvas,
    }),
    command('core.style.copy', 'core.style.copy', t('action.copyStyles'), 200, 'styles', {
      when: onElement,
    }),
    command('core.style.paste', 'core.style.paste', t('action.pasteStyles'), 210, 'styles', {
      when: onElement,
    }),
    command('core.text.unbind', 'core.text.unbind', t('action.unbindText'), 250, 'text', {
      when: whenRunnable('core.text.unbind'),
    }),
    command('core.group', 'core.group', t('action.group'), 300, 'group', { when: onElement }),
    command('core.ungroup', 'core.ungroup', t('action.ungroup'), 310, 'group', {
      when: onElement,
    }),
    command('core.sendBackward', 'core.sendBackward', t('action.sendBackward'), 400, 'order', {
      when: onElement,
    }),
    command('core.bringForward', 'core.bringForward', t('action.bringForward'), 410, 'order', {
      when: onElement,
    }),
    command('core.sendToBack', 'core.sendToBack', t('action.sendToBack'), 420, 'order', {
      when: onElement,
    }),
    command('core.bringToFront', 'core.bringToFront', t('action.bringToFront'), 430, 'order', {
      when: onElement,
    }),
    command(
      'core.flipHorizontal',
      'core.flipHorizontal',
      t('action.flipHorizontal'),
      500,
      'transform',
      { when: onElement },
    ),
    command('core.flipVertical', 'core.flipVertical', t('action.flipVertical'), 510, 'transform', {
      when: onElement,
    }),
    command(LINK_COMMAND, LINK_COMMAND, t('link.edit'), 600, 'link', {
      when: (context) => context.selection.length === 1,
    }),
    command(
      COPY_ELEMENT_LINK_COMMAND,
      COPY_ELEMENT_LINK_COMMAND,
      t('action.copyElementLink'),
      605,
      'link',
      { when: (context) => context.selection.length === 1 },
    ),
    command('core.duplicate', 'core.duplicate', t('action.duplicate'), 610, 'edit', {
      when: onElement,
    }),
    command(
      'core.lock.toggle',
      'core.lock.toggle',
      (context) => (allLocked(context) ? t('action.unlockSelection') : t('action.lockSelection')),
      620,
      'edit',
      { when: onElement },
    ),
    command('core.grid.toggle', 'core.grid.toggle', t('grid.toggle'), 700, 'view', {
      when: onCanvas,
      checked: (context) => context.editor.grid.visible(),
    }),
    command(
      'core.snapping.objects.toggle',
      'core.snapping.objects.toggle',
      t('snapping.enabled'),
      710,
      'view',
      {
        when: onCanvas,
        checked: (context) => snapping(context).enabled && snapping(context).objects,
      },
    ),
    command('core.bindings.toggle', 'core.bindings.toggle', t('bindings.toggle'), 720, 'view', {
      when: onCanvas,
      checked: (context) => context.editor.bindings.options().enabled,
    }),
    command(
      'core.snapping.midpoints.toggle',
      'core.snapping.midpoints.toggle',
      t('snapping.midpoints'),
      730,
      'view',
      {
        when: onCanvas,
        checked: (context) => snapping(context).enabled && snapping(context).connectionPoints,
      },
    ),
    command('core.zen.toggle', 'core.zen.toggle', t('zen.enter'), 740, 'view', {
      when: onCanvas,
      checked: (context) => context.editor.modes.presentation().zen,
    }),
    command('core.view.toggle', 'core.view.toggle', t('view.mode'), 750, 'view', {
      when: onCanvas,
      checked: (context) => context.editor.modes.current() === 'view',
    }),
    command(MINIMAP_COMMAND, MINIMAP_COMMAND, t('minimap.label'), 760, 'view', {
      when: (context) => onCanvas(context) && ui?.compact !== true,
      ...(ui === undefined ? {} : { checked: () => ui.isOpen('minimap') }),
    }),
    command(
      CANVAS_PROPERTIES_COMMAND,
      CANVAS_PROPERTIES_COMMAND,
      t('action.canvasProperties'),
      770,
      'view',
      {
        when: (context) =>
          onCanvas(context) && context.editor.commands.canExecute(CANVAS_PROPERTIES_COMMAND),
      },
    ),
    command('core.delete', 'core.delete', t('action.delete'), 900, 'danger', {
      when: onElement,
      danger: true,
    }),
    ...layerMenuItems(t, ui?.isHidden),
  ];
}

function shortcutFor(editor: AnyEditor, item: ContextMenuItem): string | undefined {
  return (
    item.shortcut ?? formatShortcut(editor.commands.shortcutsFor(item.id).find(isShownShortcut))
  );
}

/** Menu for the current context-menu request (right click on the canvas or a panel row). */
export function ContextMenu(): ReactNode {
  const editor = useEditor();
  const { t, registry, contextMenu, openContextMenu, portalContainer, isOpen, isHidden, compact } =
    useUi();
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const close = (): void => openContextMenu(undefined);

  const entries = useMemo((): MenuEntry[] => {
    if (contextMenu === undefined) {
      return [];
    }

    const element =
      contextMenu.elementId === undefined ? undefined : editor.elements.get(contextMenu.elementId);
    const layer =
      contextMenu.layerId === undefined ? undefined : editor.layers.get(contextMenu.layerId);
    const target = contextMenu.layerId === undefined ? 'canvas' : 'layer';
    const context: ContextMenuContext = {
      editor,
      ...(element === undefined ? {} : { element }),
      ...(layer === undefined ? {} : { layer }),
      selection: editor.selection.get(),
      world: contextMenu.world ?? editor.viewport.screenToWorld({ x: 0, y: 0 }),
      t,
    };
    const items = byOrder([
      ...builtinContextMenuItems(t, { isOpen, isHidden, compact }),
      ...registry.contextMenu.list(),
    ]).filter((item) => (item.target ?? 'canvas') === target && (item.when?.(context) ?? true));
    let previousGroup: string | undefined;
    return items.map((item, index) => {
      const separatorBefore = index > 0 && item.group !== previousGroup;
      previousGroup = item.group;
      return {
        id: item.id,
        label: typeof item.label === 'function' ? item.label(context) : item.label,
        shortcut: shortcutFor(editor, item),
        disabled: !(item.enabled?.(context) ?? true),
        ...(item.checked === undefined ? {} : { checked: item.checked(context) }),
        ...(item.danger === undefined ? {} : { danger: item.danger }),
        separatorBefore,
        onSelect: () => item.run(context),
      };
    });
  }, [contextMenu, editor, registry, t, isOpen, isHidden, compact]);

  useLayoutEffect(() => {
    if (contextMenu === undefined || portalContainer === null || ref.current === null) {
      return;
    }

    const container = portalContainer.getBoundingClientRect();
    const menu = ref.current.getBoundingClientRect();
    setPosition({
      left: Math.max(
        4,
        Math.min(contextMenu.clientX - container.left, container.width - menu.width - 4),
      ),
      top: Math.max(
        4,
        Math.min(contextMenu.clientY - container.top, container.height - menu.height - 4),
      ),
    });
    // Focus the menu, not an item, so nothing looks pre-selected.
    ref.current.focus({ preventScroll: true });
  }, [contextMenu, portalContainer, entries.length]);

  useEffect(() => {
    if (contextMenu === undefined) {
      return undefined;
    }

    const onPointer = (event: PointerEvent): void => {
      if (!ref.current?.contains(event.target as Node)) {
        openContextMenu(undefined);
      }
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        openContextMenu(undefined);
      }
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [contextMenu, openContextMenu]);

  if (contextMenu === undefined || entries.length === 0) {
    return null;
  }

  return (
    <Portal>
      <div
        ref={ref}
        className="db-popover db-island db-context-menu"
        role="menu"
        tabIndex={-1}
        aria-label={t('contextMenu.label')}
        data-testid="context-menu"
        style={position}
        onKeyDown={(event) => handleRovingKeys(event, 'vertical')}
      >
        <MenuItems
          entries={entries}
          onDone={close}
        />
      </div>
    </Portal>
  );
}

export function useContextMenuForCanvas(): (info: {
  readonly clientX: number;
  readonly clientY: number;
  readonly world: { readonly x: number; readonly y: number };
  readonly elementId?: ElementId;
}) => void {
  const editor = useEditor();
  const { openContextMenu } = useUi();
  return useCallback(
    (info) => {
      if (info.elementId !== undefined && !editor.selection.has(info.elementId)) {
        editor.selection.set([info.elementId]);
      } else if (info.elementId === undefined) {
        editor.selection.clear();
      }

      openContextMenu({
        clientX: info.clientX,
        clientY: info.clientY,
        world: info.world,
        ...(info.elementId === undefined ? {} : { elementId: info.elementId }),
      });
    },
    [editor, openContextMenu],
  );
}
