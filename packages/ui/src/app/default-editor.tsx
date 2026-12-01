import type { CanvasRenderer, CanvasView, MountCanvasOptions } from '@drawback/canvas';
import type { AnyEditor } from '@drawback/core';
import {
  EditorProvider,
  EditorView,
  useActiveTool,
  useEditor,
  useEditorValue,
  useMode,
  usePresentation,
  useSelection,
} from '@drawback/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { UiProvider, useUi, type PanelId, type ThemeSetting } from '../stores/ui-context.js';
import { LinkEditor } from '../features/links/links.js';
import {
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
import { ShortcutsDialog } from '../features/shortcuts/shortcuts-dialog.js';
import { Minimap } from '../features/minimap/minimap.js';
import { IconButton, Island, cx } from '../components/primitives.js';
import { PropertiesPanel } from '../features/properties/properties.js';
import type { UiRegistry } from '../lib/registry.js';
import { UiPlugins } from '../lib/plugins.js';
import { Toolbar } from '../features/toolbar/toolbar.js';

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
  readonly className?: string;
  /** Called once the canvas view is mounted and sized. */
  readonly onMount?: (view: CanvasView) => void;
}

const THEME_BACKGROUND = { light: '#ffffff', dark: '#121212' } as const;

function Layout({
  components = {},
  slots = {},
  canvas,
  minimapRenderers,
  fileName,
  onMount,
}: Pick<
  DefaultEditorProps,
  'components' | 'slots' | 'canvas' | 'minimapRenderers' | 'fileName' | 'onMount'
>): ReactNode {
  const editor = useEditor();
  const { t, isHidden, isOpen, setOpen, theme } = useUi();
  const presentation = usePresentation();
  const mode = useMode();
  const selection = useSelection();
  const tool = useActiveTool();
  const drawingTool = useEditorValue(
    (editor) => editor.elements.definitionOf(editor.tools.active()) !== undefined,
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
  const showProperties =
    show('properties') &&
    !zen &&
    !viewing &&
    (selection.length > 0 || drawingTool) &&
    tool !== 'core.eraser';
  const layersOpen = isOpen('layers') && show('layers') && !zen;
  const contextMenuEnabled = show('contextMenu');
  const linkEditorShown = show('linkEditor');
  const canvasOptions = useMemo<MountCanvasOptions>(
    () => ({
      ...canvas,
      // The link editor popover stands in for the badge on the selected element.
      linkBadges: canvas?.linkBadges ?? (linkEditorShown ? 'unselected' : true),
      defaultBackground: canvas?.defaultBackground ?? THEME_BACKGROUND[theme],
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
      <div className="db-overlay">
        <div className="db-top">
          <div className="db-top-left">
            {show('mainMenu') && !zen && (
              <Menu
                {...(slots.mainMenuItems === undefined ? {} : { items: slots.mainMenuItems })}
              />
            )}
            {slots.topLeft}
          </div>
          {show('toolbar') && (
            <ToolbarComponent {...{ start: slots.toolbarStart, end: slots.toolbarEnd }} />
          )}
          <div className="db-top-right">
            {slots.topRight}
            {show('layers') && !zen && (
              <IconButton
                icon="layers"
                label={t('layers.toggle')}
                pressed={layersOpen}
                onClick={() => setOpen('layers', !layersOpen)}
                testId="layers-toggle"
              />
            )}
          </div>
        </div>
        <div className="db-middle">
          <div className="db-side db-side-start">{showProperties && <Properties />}</div>
          <div className="db-side db-side-end">
            {layersOpen && <Layers onClose={() => setOpen('layers', false)} />}
          </div>
        </div>
        <div className="db-bottom">
          <div className="db-bottom-left">
            {!zen && show('zoom') && (
              <Zoom
                {...(show('minimap')
                  ? {
                      minimap: (
                        <MinimapComponent
                          {...(minimapRenderers === undefined && canvas?.renderers === undefined
                            ? {}
                            : { renderers: minimapRenderers ?? canvas?.renderers })}
                        />
                      ),
                    }
                  : {})}
              />
            )}
            {!zen && !viewing && show('undoRedo') && <History />}
            {!zen && show('grid') && (
              <Island className="db-row">
                <GridControls />
              </Island>
            )}
            {slots.bottomLeft}
          </div>
          <div className="db-bottom-center">
            {show('scrollToContent') && <ScrollToContent />}
            {zen && (
              <button
                type="button"
                className="db-pill"
                data-testid="exit-zen"
                onClick={() => editor.modes.setPresentation({ zen: false })}
              >
                {t('zen.exit')}
              </button>
            )}
          </div>
          <div className="db-bottom-right">
            {slots.bottomRight}
            {!zen && show('help') && (
              <Island className="db-row">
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

/**
 * Complete editor: canvas plus the default controls inside the given container. Renders its own
 * `EditorProvider` and `UiProvider`; every control can be hidden, replaced or extended.
 */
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
  className,
  onMount,
}: DefaultEditorProps): ReactNode {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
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
      >
        <UiPlugins />
        <EditorRoot
          ref={setRoot}
          className={className}
          dir={dir}
        >
          <Layout
            {...(components === undefined ? {} : { components })}
            {...(slots === undefined ? {} : { slots })}
            {...(canvas === undefined ? {} : { canvas })}
            {...(minimapRenderers === undefined ? {} : { minimapRenderers })}
            {...(fileName === undefined ? {} : { fileName })}
            {...(onMount === undefined ? {} : { onMount })}
          />
        </EditorRoot>
      </UiProvider>
    </EditorProvider>
  );
}

/**
 * Scoped root element for UI components: carries the theme, direction and the `.db-editor`
 * class all styles are scoped to. Opens the shortcut reference on `?`.
 */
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
  const { theme, setOpen } = useUi();
  const [element, setElement] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (element === null) {
      return undefined;
    }

    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;

      if (
        event.key === '?' &&
        target !== null &&
        !target.isContentEditable &&
        !['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
      ) {
        event.preventDefault();
        setOpen('shortcuts', true);
      }
    };
    element.addEventListener('keydown', onKey);
    return () => element.removeEventListener('keydown', onKey);
  }, [element, setOpen]);

  return (
    <div
      ref={(node) => {
        setElement(node);
        ref?.(node);
      }}
      className={cx('db-editor', className)}
      data-theme={theme}
      dir={dir}
      data-testid="db-editor"
    >
      {children}
    </div>
  );
}
