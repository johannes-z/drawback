import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { ElementId, LayerId, Point } from '@drawback/core';
import {
  builtinMessages,
  createTranslator,
  loadMessages,
  needsMessages,
  type Messages,
  type Translate,
} from '../lib/i18n.js';
import { createUiRegistry, type UiRegistry } from '../lib/registry.js';
import { nextOpenPanels, withoutSheets } from '../lib/compact-layout.js';
import { keyboardLayout, subscribeKeyboardLayout } from '../lib/keyboard-layout.js';
import { useLatest } from '../hooks/use-latest.js';

export type ThemeSetting = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export type PanelId =
  'layers' | 'properties' | 'canvas' | 'shortcuts' | 'export' | 'mainMenu' | 'link' | 'minimap';

export interface ContextMenuRequest {
  readonly clientX: number;
  readonly clientY: number;
  /** Element the menu is about; it is selected when the menu opens. */
  readonly elementId?: ElementId;
  /** Layer the menu is about (a row in the layers panel); it shows only layer items. */
  readonly layerId?: LayerId;
  readonly world?: Point;
}

export interface UiContextValue {
  readonly t: Translate;
  readonly registry: UiRegistry;
  /** Changes whenever the registry changes, so consumers re-render. */
  readonly registryVersion: number;
  /** Whether a control id was hidden by the host. */
  isHidden(id: string): boolean;
  readonly theme: ResolvedTheme;
  readonly themeSetting: ThemeSetting;
  setTheme(theme: ThemeSetting): void;
  readonly locale: string;
  setLocale(locale: string): void;
  /** Element menus, tooltips and dialogs portal into. */
  readonly portalContainer: HTMLElement | null;
  readonly dir: 'ltr' | 'rtl';
  /**
   * Whether the editor uses the compact (phone) layout. There the properties and layers panels
   * share a bottom sheet: properties open from a toggle instead of on selection, and opening one
   * closes the other.
   */
  readonly compact: boolean;
  isOpen(panel: PanelId): boolean;
  setOpen(panel: PanelId, open: boolean): void;
  readonly contextMenu: ContextMenuRequest | undefined;
  openContextMenu(request: ContextMenuRequest | undefined): void;
}

const UiContext = createContext<UiContextValue | undefined>(undefined);
const fallbackRegistry = createUiRegistry();

export interface UiProviderProps {
  /** Overrides on top of the built-in catalog for `locale`. */
  readonly messages?: Messages;
  /** Controlled locale; without `onLocaleChange` the provider keeps its own state. */
  readonly locale?: string;
  readonly onLocaleChange?: (locale: string) => void;
  readonly dir?: 'ltr' | 'rtl';
  readonly registry?: UiRegistry;
  readonly hidden?: readonly string[];
  /** Controlled theme; without `onThemeChange` the provider keeps its own state. */
  readonly theme?: ThemeSetting;
  readonly onThemeChange?: (theme: ThemeSetting) => void;
  readonly portalContainer?: HTMLElement | null;
  readonly initialOpen?: readonly PanelId[];
  /** Compact (phone) layout; `DefaultEditor` measures it. Entering it closes the sheet panels. */
  readonly compact?: boolean;
  readonly children?: ReactNode;
}

function subscribeColorScheme(listener: () => void): () => void {
  if (typeof matchMedia !== 'function') {
    return () => undefined;
  }

  const query = matchMedia('(prefers-color-scheme: dark)');
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

function prefersDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Resolves `'system'` through `prefers-color-scheme`, following changes. */
export function useResolvedTheme(setting: ThemeSetting): ResolvedTheme {
  const dark = useSyncExternalStore(subscribeColorScheme, prefersDark, () => false);
  return setting === 'system' ? (dark ? 'dark' : 'light') : setting;
}

/** UI strings, registrations, hidden controls, theme and panel state. */
export function UiProvider({
  messages,
  locale,
  onLocaleChange,
  dir = 'ltr',
  registry = fallbackRegistry,
  hidden = [],
  theme,
  onThemeChange,
  portalContainer = null,
  initialOpen = [],
  compact = false,
  children,
}: UiProviderProps): ReactNode {
  const [ownTheme, setOwnTheme] = useState<ThemeSetting>(theme ?? 'system');
  const themeSetting = onThemeChange === undefined ? (theme ?? ownTheme) : (theme ?? 'system');
  const resolved = useResolvedTheme(themeSetting);
  const [open, setOpenState] = useState<ReadonlySet<PanelId>>(() => new Set(initialOpen));
  const [contextMenu, openContextMenu] = useState<ContextMenuRequest | undefined>(undefined);
  const registryVersion = useSyncExternalStore(
    registry.subscribe,
    registry.version,
    registry.version,
  );
  const [ownLocale, setOwnLocale] = useState(locale ?? 'en');
  const currentLocale = onLocaleChange === undefined ? (locale ?? ownLocale) : (locale ?? 'en');
  // Keep the last ready catalog while a new language loads, so English never flashes.
  const [shown, setShown] = useState<{ readonly locale: string; readonly messages?: Messages }>({
    locale: 'en',
  });
  const loading = needsMessages(currentLocale);
  const catalog = loading
    ? shown
    : { locale: currentLocale, messages: builtinMessages(currentLocale) };

  useEffect(() => {
    if (!loading) {
      return undefined;
    }

    let cancelled = false;
    loadMessages(currentLocale).then(
      (messages) => {
        if (!cancelled) {
          setShown({ locale: currentLocale, ...(messages === undefined ? {} : { messages }) });
        }
      },
      (error: unknown) => {
        console.error(`Could not load the "${currentLocale}" catalog.`, error);

        if (!cancelled) {
          setShown({ locale: currentLocale });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [currentLocale, loading]);

  const t = useMemo(
    () => createTranslator({ ...catalog.messages, ...messages }, catalog.locale),
    [messages, catalog.messages, catalog.locale],
  );
  const setLocale = useCallback(
    (next: string) => {
      if (onLocaleChange === undefined) {
        setOwnLocale(next);
      } else {
        onLocaleChange(next);
      }
    },
    [onLocaleChange],
  );
  const hiddenKey = hidden.join('|');
  const hiddenSet = useMemo(
    () => new Set(hiddenKey === '' ? [] : hiddenKey.split('|')),
    [hiddenKey],
  );
  const setTheme = useCallback(
    (next: ThemeSetting) => {
      if (onThemeChange === undefined) {
        setOwnTheme(next);
      } else {
        onThemeChange(next);
      }
    },
    [onThemeChange],
  );
  // Stable, so effects that close panels don't re-run (and close them) when the layout changes.
  const compactRef = useLatest(compact);
  const setOpen = useCallback(
    (panel: PanelId, value: boolean) => {
      setOpenState((current) => nextOpenPanels(current, panel, value, compactRef.current));
    },
    [compactRef],
  );

  // A side panel would cover most of a phone screen: start the compact layout with the sheet closed.
  const [wasCompact, setWasCompact] = useState(false);

  if (compact !== wasCompact) {
    setWasCompact(compact);

    if (compact) {
      setOpenState(withoutSheets);
    }
  }
  const keyboard = useSyncExternalStore(subscribeKeyboardLayout, keyboardLayout, () => undefined);
  const value = useMemo<UiContextValue>(
    () => ({
      t,
      registry,
      registryVersion,
      isHidden: (id) => hiddenSet.has(id),
      theme: resolved,
      themeSetting,
      setTheme,
      locale: currentLocale,
      setLocale,
      portalContainer,
      dir,
      compact,
      isOpen: (panel) => open.has(panel),
      setOpen,
      contextMenu,
      openContextMenu,
    }),
    [
      t,
      registry,
      registryVersion,
      hiddenSet,
      resolved,
      themeSetting,
      setTheme,
      currentLocale,
      setLocale,
      portalContainer,
      dir,
      compact,
      open,
      setOpen,
      contextMenu,
      // Shortcut labels depend on it: a new value re-renders everything that shows them.
      keyboard,
    ],
  );
  return <UiContext value={value}>{children}</UiContext>;
}

export function useUi(): UiContextValue {
  const context = useContext(UiContext);

  if (context === undefined) {
    throw new Error('UI components must be rendered inside <DefaultEditor> or <UiProvider>.');
  }

  return context;
}

export function useT(): Translate {
  return useUi().t;
}
