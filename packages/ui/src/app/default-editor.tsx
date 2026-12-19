import type { CanvasRenderer, CanvasView, MountCanvasOptions } from '@drawback/canvas';
import type { AnyEditor } from '@drawback/core';
import {
  EditorProvider,
  EditorView,
  useActiveTool,
  useEditorValue,
  useMode,
  usePresentation,
  useSelection,
} from '@drawback/react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { UiProvider, useUi, type PanelId, type ThemeSetting } from '../stores/ui-context.js';
import { LinkEditor } from '../features/links/links.js';
import {
  ExitZenButton,
  GridControls,
  ScrollToContent,
  UndoRedo,
  ZoomControls,
  type ZoomControlsProps,
} from '../features/controls/controls.js';
import type { Messages } from '../lib/i18n.js';
import { LayersPanel } from '../features/layers/layers.js';
import { CanvasCommands } from '../features/canvas-commands/canvas-commands.js';
import { ContextMenu, useContextMenuForCanvas } from '../features/context-menu/context-menu.js';
import { ExportDialog } from '../features/export/export-dialog.js';
import { MainMenu } from '../features/main-menu/main-menu.js';
import type { GridPlacementOption } from '../features/main-menu/canvas-properties.js';
import { ShortcutsDialog } from '../features/shortcuts/shortcuts-dialog.js';
import { Minimap } from '../features/minimap/minimap.js';
import { IconButton, Island, cx } from '../components/primitives.js';
import { PropertiesPanel } from '../features/properties/properties.js';
import type { UiRegistry } from '../lib/registry.js';
import { UiPlugins } from '../lib/plugins.js';
import { Toolbar } from '../features/toolbar/toolbar.js';
import { useCompactLayout } from '../hooks/use-compact-layout.js';

export interface DefaultEditorComponents {
  readonly Toolbar?: ComponentType;
  readonly PropertiesPanel?: ComponentType;
  readonly LayersPanel?: ComponentType<{ readonly onClose?: () => void }>;
  readonly MainMenu?: ComponentType;
  readonly ZoomControls?: ComponentType<ZoomControlsProps>;
  readonly UndoRedo?: ComponentType;
  readonly Minimap?: ComponentType;
  readonly ContextMenu?: ComponentType;
}

export interface DefaultEditorSlots {
  readonly topLeft?: ReactNode;
  readonly topRight?: ReactNode;
  readonly bottomLeft?: ReactNode;
  readonly bottomRight?: ReactNode;
  readonly toolbarStart?: ReactNode;
  readonly toolbarEnd?: ReactNode;
  readonly mainMenuItems?: ReactNode;
}

export interface DefaultEditorProps {
  readonly editor: AnyEditor;
  /** `light`, `dark` or `system` (default). Controlled when `onThemeChange` is set. */
  readonly theme?: ThemeSetting;
  readonly onThemeChange?: (theme: ThemeSetting) => void;
  readonly messages?: Messages;
  /** UI language (`en`, `de`). Controlled when `onLocaleChange` is set. */
  readonly locale?: string;
  readonly onLocaleChange?: (locale: string) => void;
  readonly dir?: 'ltr' | 'rtl';
  /** Control ids to hide (`toolbar`, `tool:<id>`, `properties`, `layers`, `minimap`, …). */
  readonly hidden?: readonly string[];
  readonly components?: DefaultEditorComponents;
  readonly registry?: UiRegistry;
  readonly slots?: DefaultEditorSlots;
  /** Canvas mount options (renderers, fonts, images, …). */
  readonly canvas?: MountCanvasOptions;
  /** Renderers whose `minimap` hook the minimap uses (default: `canvas.renderers`). */
  readonly minimapRenderers?: readonly CanvasRenderer[];
  /** Panels open on first render (e.g. `['layers']`). */
  readonly initialOpen?: readonly PanelId[];
  /** Base name for saved and exported files. */
  readonly fileName?: string;
  /** Opens a file the user picked in the main menu, instead of `openFile`. Errors show in a toast. */
  readonly onOpenFile?: (file: File) => Promise<void>;
  /** Grid placements the main menu offers instead of Below/Above content, e.g. above a layer. */
  readonly gridPlacements?: readonly GridPlacementOption[];
  readonly className?: string;
  /** Called once the canvas view is mounted and sized. */
  readonly onMount?: (view: CanvasView) => void;
}

function Layout({
  components = {},
  slots = {},
  canvas,
  minimapRenderers,
  fileName,
  onOpenFile,
  gridPlacements,
  onMount,
  onRegularMinWidth,
}: Pick<
  DefaultEditorProps,
  | 'components'
  | 'slots'
  | 'canvas'
  | 'minimapRenderers'
  | 'fileName'
  | 'onOpenFile'
  | 'gridPlacements'
  | 'onMount'
> & { readonly onRegularMinWidth: (width: number) => void }): ReactNode {
  const { t, isHidden, isOpen, setOpen, theme, compact, portalContainer: root } = useUi();
  const presentation = usePresentation();
  const mode = useMode();
  const selection = useSelection();
  const tool = useActiveTool();
  // A drawing tool with style options (the frame tool has none, so it shows no empty panel).
  const drawingTool = useEditorValue(
    (editor) => {
      const active = editor.tools.active();
      return (
        editor.elements.definitionOf(active) !== undefined &&
        editor.styles.supportedKeys(active).length > 0
      );
    },
    {
      events: ['tool.change'],
    },
  );
  const onContextMenu = useContextMenuForCanvas();
  const zen = presentation.zen;
  const viewing = mode === 'view';
  const show = (id: string): boolean => !isHidden(id);
  const ToolbarComponent = components.Toolbar ?? Toolbar;
  const Properties = components.PropertiesPanel ?? PropertiesPanel;
  const Layers = components.LayersPanel ?? LayersPanel;
  const Menu = components.MainMenu ?? MainMenu;
  const Zoom = components.ZoomControls ?? ZoomControls;
  const History = components.UndoRedo ?? UndoRedo;
  const MinimapComponent = components.Minimap ?? Minimap;
  const ContextMenuComponent = components.ContextMenu ?? ContextMenu;
  const propertiesAvailable =
    show('properties') &&
    !zen &&
    !viewing &&
    (selection.length > 0 || drawingTool) &&
    tool !== 'core.eraser';
  // Compact: the panel would cover the canvas, so it opens from a toggle instead of on selection.
  const propertiesOpen = isOpen('properties');
  const showProperties = propertiesAvailable && (!compact || propertiesOpen);
  const layersOpen = isOpen('layers') && show('layers') && !zen;

  // Ahead of the canvas, where Escape cancels: like a popover, an open layers panel is dismissed first.
  useEffect(() => {
    if (!layersOpen || root === null) {
      return undefined;
    }

    const onKey = (event: globalThis.KeyboardEvent): void => {
      const target = event.target;

      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        root.querySelector('.db-dialog') !== null ||
        (target instanceof HTMLElement &&
          (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)))
      ) {
        return;
      }

      event.stopPropagation();
      setOpen('layers', false);
      root.querySelector<HTMLElement>('.drawback-canvas')?.focus({ preventScroll: true });
    };
    root.addEventListener('keydown', onKey, true);
    return () => root.removeEventListener('keydown', onKey, true);
  }, [layersOpen, root, setOpen]);
  const contextMenuEnabled = show('contextMenu');
  const linkEditorShown = show('linkEditor');
  const history = !zen && !viewing && show('undoRedo') && <History />;
  // The toolbar gets what the top row leaves between its sides, so it stays centered without wrapping.
  const [top, setTop] = useState<HTMLDivElement | null>(null);
  const [toolbarMax, setToolbarMax] = useState<number>();
  useLayoutEffect(() => {
    if (top === null || compact) {
      return undefined;
    }

    const sides = [...top.querySelectorAll(':scope > .db-top-left, :scope > .db-top-right')];
    const measure = (): void => {
      const gap = Number.parseFloat(getComputedStyle(top).columnGap) || 0;
      const side = Math.max(0, ...sides.map((element) => element.getBoundingClientRect().width));
      setToolbarMax(top.clientWidth - 2 * side - 2 * gap);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(top);
    sides.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [top, compact]);
  const onShortfall = useCallback(
    (shortfall: number): void =>
      onRegularMinWidth(
        shortfall > 0 && root !== null ? root.getBoundingClientRect().width + shortfall : 0,
      ),
    [onRegularMinWidth, root],
  );
  const toolbar = show('toolbar') && !viewing && (
    <ToolbarComponent
      {...{ start: slots.toolbarStart, end: slots.toolbarEnd }}
      {...(compact || toolbarMax === undefined ? {} : { maxWidth: toolbarMax, onShortfall })}
    />
  );
  const canvasOptions = useMemo<MountCanvasOptions>(
    () => ({
      ...canvas,
      // The link editor popover stands in for the badge on the selected element.
      linkBadges: canvas?.linkBadges ?? (linkEditorShown ? 'unselected' : true),
      // Dark mode inverts the scene canvases, so the white default background shows as #121212.
      theme: canvas?.theme ?? theme,
      ...(contextMenuEnabled ? { onContextMenu } : {}),
    }),
    [canvas, theme, onContextMenu, contextMenuEnabled, linkEditorShown],
  );

  return (
    <EditorView
      options={canvasOptions}
      className="db-canvas"
      {...(onMount === undefined ? {} : { onMount })}
    >
      <div className={cx('db-overlay', zen && 'db-zen')}>
        <div
          ref={setTop}
          className="db-top"
        >
          <div className="db-top-left">
            {show('mainMenu') && !zen && (
              <Menu
                {...(slots.mainMenuItems === undefined ? {} : { items: slots.mainMenuItems })}
                {...(fileName === undefined ? {} : { fileName })}
                {...(onOpenFile === undefined ? {} : { onOpenFile })}
                {...(gridPlacements === undefined ? {} : { gridPlacements })}
              />
            )}
            {slots.topLeft}
          </div>
          {!compact && toolbar}
          <div className="db-top-right">
            {slots.topRight}
            {compact && propertiesAvailable && (
              <Island className="db-bar">
                <IconButton
                  icon="style"
                  label={t('properties.toggle')}
                  pressed={propertiesOpen}
                  onClick={() => setOpen('properties', !propertiesOpen)}
                  testId="properties-toggle"
                />
              </Island>
            )}
            {show('layers') && !zen && (
              <Island className="db-bar">
                <IconButton
                  icon="layers"
                  label={t('layers.toggle')}
                  pressed={layersOpen}
                  onClick={() => setOpen('layers', !layersOpen)}
                  testId="layers-toggle"
                />
              </Island>
            )}
          </div>
        </div>
        <div className="db-middle">
          <div className="db-side db-side-start">{showProperties && <Properties />}</div>
          <div className="db-side db-side-end">
            {layersOpen && <Layers onClose={() => setOpen('layers', false)} />}
          </div>
        </div>
        {/* Compact: the toolbar docks under the bottom controls, which line up with its edges. */}
        <div className={cx('db-bottom', compact && 'db-dock')}>
          <div className="db-bottom-left">
            {/* Phones: pinch zooms, and space is short, so only undo/redo stay at the bottom. */}
            {!compact && show('zoom') && (
              <Zoom
                {...(show('minimap') && !zen
                  ? {
                      minimap: (
                        <MinimapComponent
                          {...(minimapRenderers === undefined && canvas?.renderers === undefined
                            ? {}
                            : {
                                renderers: minimapRenderers ?? canvas?.renderers,
                              })}
                        />
                      ),
                    }
                  : {})}
              />
            )}
            {!compact && history}
            {!zen && !compact && show('grid') && (
              <Island className="db-bar">
                <GridControls />
              </Island>
            )}
            {slots.bottomLeft}
          </div>
          <div className="db-bottom-center">{show('scrollToContent') && <ScrollToContent />}</div>
          <div className="db-bottom-right">
            {slots.bottomRight}
            {zen && <ExitZenButton />}
            {/* Phones: undo/redo line up with the toolbar's right edge. */}
            {compact && history}
            {!zen && !compact && show('help') && (
              <Island className="db-bar">
                <IconButton
                  icon="help"
                  label={t('menu.shortcuts')}
                  shortcut="?"
                  pressed={isOpen('shortcuts')}
                  onClick={() => setOpen('shortcuts', true)}
                  testId="help"
                />
              </Island>
            )}
          </div>
          {compact && toolbar}
        </div>
      </div>
      <ContextMenuComponent />
      <CanvasCommands />
      <ExportDialog {...(fileName === undefined ? {} : { fileName })} />
      <ShortcutsDialog />
      {linkEditorShown && <LinkEditor />}
    </EditorView>
  );
}

/** Complete editor: canvas plus default controls, each of which can be hidden or replaced. */
export function DefaultEditor({
  editor,
  theme,
  onThemeChange,
  messages,
  locale,
  onLocaleChange,
  dir = 'ltr',
  hidden,
  components,
  registry,
  slots,
  canvas,
  minimapRenderers,
  initialOpen,
  fileName,
  onOpenFile,
  gridPlacements,
  className,
  onMount,
}: DefaultEditorProps): ReactNode {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  // Wider than the compact limit, the regular layout may still not fit its fewest tools.
  const [regularMinWidth, setRegularMinWidth] = useState(0);
  const compact = useCompactLayout(root, regularMinWidth);
  const [ownTheme, setOwnTheme] = useState<ThemeSetting>(theme ?? 'system');
  const themeSetting = onThemeChange === undefined ? ownTheme : (theme ?? 'system');
  const changeTheme = useCallback(
    (next: ThemeSetting) => (onThemeChange === undefined ? setOwnTheme(next) : onThemeChange(next)),
    [onThemeChange],
  );

  return (
    <EditorProvider editor={editor}>
      <UiProvider
        theme={themeSetting}
        onThemeChange={changeTheme}
        portalContainer={root}
        dir={dir}
        {...(messages === undefined ? {} : { messages })}
        {...(locale === undefined ? {} : { locale })}
        {...(onLocaleChange === undefined ? {} : { onLocaleChange })}
        {...(registry === undefined ? {} : { registry })}
        {...(hidden === undefined ? {} : { hidden })}
        {...(initialOpen === undefined ? {} : { initialOpen })}
        compact={compact}
      >
        <UiPlugins />
        <EditorRoot
          ref={setRoot}
          className={className}
          dir={dir}
        >
          <Layout
            onRegularMinWidth={setRegularMinWidth}
            {...(components === undefined ? {} : { components })}
            {...(slots === undefined ? {} : { slots })}
            {...(canvas === undefined ? {} : { canvas })}
            {...(minimapRenderers === undefined ? {} : { minimapRenderers })}
            {...(fileName === undefined ? {} : { fileName })}
            {...(onOpenFile === undefined ? {} : { onOpenFile })}
            {...(gridPlacements === undefined ? {} : { gridPlacements })}
            {...(onMount === undefined ? {} : { onMount })}
          />
        </EditorRoot>
      </UiProvider>
    </EditorProvider>
  );
}

/** Scoped root for UI components: theme, direction and `.db-editor`; `?` opens shortcuts. */
export function EditorRoot({
  ref,
  className,
  dir,
  children,
}: {
  readonly ref?: (element: HTMLDivElement | null) => void;
  readonly className?: string | undefined;
  readonly dir?: 'ltr' | 'rtl';
  readonly children?: ReactNode;
}): ReactNode {
  const { theme, setOpen, compact } = useUi();
  return (
    <div
      ref={ref}
      className={cx('db-editor', className)}
      data-theme={theme}
      data-layout={compact ? 'compact' : 'regular'}
      dir={dir}
      data-testid="db-editor"
      onKeyDown={(event) => {
        const target = event.target;

        if (
          event.key === '?' &&
          target instanceof HTMLElement &&
          !target.isContentEditable &&
          !['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
        ) {
          event.preventDefault();
          setOpen('shortcuts', true);
        }
      }}
      onClick={(event) => {
        const focused = document.activeElement;

        // Clicked buttons would keep the focus, and with it every shortcut, from the canvas.
        // Keyboard clicks have no `detail`, so tabbing through the buttons keeps its place.
        if (
          event.detail > 0 &&
          (focused === document.body ||
            (focused instanceof HTMLButtonElement &&
              focused.closest('.db-popover, .db-dialog, [role="tree"]') === null))
        ) {
          event.currentTarget
            .querySelector<HTMLElement>('.drawback-canvas')
            ?.focus({ preventScroll: true });
        }
      }}
    >
      {children}
    </div>
  );
}
