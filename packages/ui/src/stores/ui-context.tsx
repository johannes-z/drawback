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
import type { ElementId, Point } from '@drawback/core';
import {
  builtinMessages,
  createTranslator,
  loadMessages,
  needsMessages,
  type Messages,
  type Translate,
} from '../lib/i18n.js';
import { createUiRegistry, type UiRegistry } from '../lib/registry.js';

export type ThemeSetting = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export type PanelId =
  'layers' | 'canvas' | 'shortcuts' | 'export' | 'mainMenu' | 'link' | 'minimap';

export interface ContextMenuRequest {
  readonly clientX: number;
  readonly clientY: number;
  /** Element the menu is about; it is selected when the menu opens. */
  readonly elementId?: ElementId;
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

/**
 * Strings, registrations, hidden controls, theme and panel state for UI components.
 * `<DefaultEditor>` renders one; hosts placing components themselves can render their own.
 */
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
  children,
}: UiProviderProps): ReactNode {
  const [ownTheme, setOwnTheme] = useState<ThemeSetting>(theme ?? 'system');
  const themeSetting = onThemeChange === undefined ? (theme ?? ownTheme) : (theme ?? 'system');
  const resolved = useResolvedTheme(themeSetting);
  const [open, setOpenState] = useState<ReadonlySet<PanelId>>(() => new Set(initialOpen));
  const [contextMenu, openContextMenu] = useState<ContextMenuRequest | undefined>(undefined);
  useSyncExternalStore(registry.subscribe, registry.version, registry.version);
  const registryVersion = registry.version();
  const [ownLocale, setOwnLocale] = useState(locale ?? 'en');
  const currentLocale = onLocaleChange === undefined ? (locale ?? ownLocale) : (locale ?? 'en');
  // The last catalog that was ready. While a newly picked language loads, it stays on screen,
  // so the UI never flashes English; loaded catalogs are cached and apply immediately.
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
  const setOpen = useCallback((panel: PanelId, value: boolean) => {
    setOpenState((current) => {
      if (current.has(panel) === value) {
        return current;
      }

      const next = new Set(current);

      if (value) {
        next.add(panel);
      } else {
        next.delete(panel);
      }

      return next;
    });
  }, []);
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
      open,
      setOpen,
      contextMenu,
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
