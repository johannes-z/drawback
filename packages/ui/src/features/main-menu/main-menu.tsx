import { convertExcalidraw, toError, type AnyEditor } from '@drawback/core';
import { useEditor } from '@drawback/react';
import { useRef, useState, type ReactNode } from 'react';
import { useUi, type ThemeSetting } from '../../stores/ui-context.js';

import { LANGUAGES } from '../../lib/i18n.js';
import { CanvasPropertiesPanel, type GridPlacementOption } from './canvas-properties.js';
import {
  Choice,
  IconButton,
  Island,
  MenuItems,
  Popover,
  Portal,
  type MenuEntry,
} from '../../components/primitives.js';
import { download } from '../../lib/download.js';
import { resetCanvas } from '../../lib/layers.js';

/** Opens a document file, bundle or Excalidraw file chosen by the user (replace import). */
export async function openFile(editor: AnyEditor, file: Blob): Promise<void> {
  const parsed = convertExcalidraw(JSON.parse(await file.text()));
  const bundle =
    parsed !== null &&
    typeof parsed === 'object' &&
    Reflect.get(parsed, 'format') === 'drawback/bundle';

  if (bundle) {
    await editor.io.importBundle(parsed);
  } else {
    editor.io.importDocument(parsed);
  }

  await editor.viewport.zoomToFit({ padding: 48 });
}

export interface MainMenuProps {
  readonly items?: ReactNode;
  readonly fileName?: string;
  /**
   * Opens the picked file instead of `openFile`, and asks before replacing anything. Errors show
   * in a toast.
   */
  readonly onOpenFile?: (file: File) => Promise<void>;
  /** Grid placements offered in the canvas settings, see `CanvasPropertiesPanelProps`. */
  readonly gridPlacements?: readonly GridPlacementOption[];
}

/** Hamburger menu: open and save files, export, shortcuts, reset, then theme and canvas settings inline. */
export function MainMenu({
  items,
  fileName = 'canvas',
  onOpenFile,
  gridPlacements,
}: MainMenuProps): ReactNode {
  const editor = useEditor();
  const { t, isOpen, setOpen, setTheme, themeSetting, locale, setLocale, isHidden } = useUi();
  const anchor = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | undefined>(undefined);
  const open = isOpen('mainMenu');
  const fail = (cause: unknown): void =>
    setError(t('error.import', { message: toError(cause).message }));
  const replaceWith = async (file: File): Promise<void> => {
    if (
      editor.elements.query({ includeHidden: true }).length === 0 ||
      typeof confirm !== 'function' ||
      confirm(t('menu.openConfirm', { name: file.name }))
    ) {
      await openFile(editor, file);
    }
  };
  const allEntries: MenuEntry[] = [
    { id: 'open', label: t('menu.open'), icon: 'open', onSelect: () => input.current?.click() },
    {
      id: 'save',
      label: t('menu.save'),
      icon: 'save',
      onSelect: () =>
        void editor.io
          .exportBundle()
          .then(({ bundle }) => download(`${fileName}.drawback`, editor.io.stringify(bundle)))
          .catch(fail),
    },
    {
      id: 'exportImage',
      label: t('menu.exportImage'),
      icon: 'download',
      onSelect: () => setOpen('export', true),
    },
    {
      id: 'shortcuts',
      label: t('menu.shortcuts'),
      icon: 'keyboard',
      separatorBefore: true,
      shortcut: '?',
      onSelect: () => setOpen('shortcuts', true),
    },
    {
      id: 'reset',
      label: t('menu.reset'),
      icon: 'reset',
      danger: true,
      separatorBefore: true,
      disabled: !editor.permissions.can('core.delete'),
      onSelect: () => {
        if (typeof confirm === 'function' && !confirm(t('menu.resetConfirm'))) {
          return;
        }

        resetCanvas(editor);
      },
    },
  ];
  const entries = allEntries.filter((entry) => !isHidden(`menu:${entry.id}`));

  return (
    <>
      <span
        ref={anchor}
        className="db-anchor"
      >
        <Island className="db-bar">
          <IconButton
            icon="menu"
            label={t('menu.label')}
            pressed={open}
            onClick={() => setOpen('mainMenu', !open)}
            testId="main-menu"
          />
        </Island>
      </span>
      <input
        ref={input}
        type="file"
        accept=".drawback,.excalidraw,.json,application/json"
        hidden
        data-testid="open-file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';

          if (file !== undefined) {
            setError(undefined);
            void (onOpenFile ?? replaceWith)(file).catch(fail);
          }
        }}
      />
      <Popover
        open={open}
        onClose={() => setOpen('mainMenu', false)}
        anchor={anchor}
        label={t('menu.label')}
        role="menu"
        testId="main-menu-popover"
      >
        <MenuItems
          entries={entries}
          onDone={() => setOpen('mainMenu', false)}
        />
        {items}
        {(!isHidden('menu:theme') || !isHidden('menu:language') || !isHidden('menu:canvas')) && (
          <div
            className="db-separator"
            role="separator"
          />
        )}
        <div className="db-menu-settings">
          {!isHidden('menu:theme') && (
            <div className="db-menu-row">
              <span>{t('theme.label')}</span>
              <Choice<ThemeSetting>
                label={t('theme.label')}
                value={themeSetting}
                options={[
                  { value: 'light', label: t('theme.light'), icon: 'light' },
                  { value: 'dark', label: t('theme.dark'), icon: 'dark' },
                  { value: 'system', label: t('theme.system'), icon: 'system' },
                ]}
                onChange={setTheme}
                testId="theme"
                segmented
              />
            </div>
          )}
          {!isHidden('menu:language') && (
            <label className="db-field">
              <span>{t('language.label')}</span>
              <select
                value={LANGUAGES.find((entry) => locale.startsWith(entry.locale))?.locale ?? locale}
                data-testid="language"
                onChange={(event) => setLocale(event.target.value)}
              >
                {LANGUAGES.map((entry) => (
                  <option
                    key={entry.locale}
                    value={entry.locale}
                    lang={entry.locale}
                  >
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!isHidden('menu:canvas') && (
            <CanvasPropertiesPanel {...(gridPlacements === undefined ? {} : { gridPlacements })} />
          )}
        </div>
      </Popover>
      {error !== undefined && (
        <Portal>
          <div
            className="db-toast"
            role="alert"
            data-testid="ui-error"
          >
            {error}
            <IconButton
              icon="close"
              label={t('dialog.close')}
              onClick={() => setError(undefined)}
            />
          </div>
        </Portal>
      )}
    </>
  );
}
