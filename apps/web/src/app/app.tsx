import { DefaultEditor, type ThemeSetting } from '@drawback/ui';
import { useState, type ReactNode } from 'react';
import { storage } from '../features/persistence/storage.js';
import { editor } from '../lib/editor.js';

/** The whole app: the default editor UI with the theme and viewport kept between visits. */
export function App(): ReactNode {
  const [theme, setTheme] = useState<ThemeSetting>(
    (storage.loadTheme() as ThemeSetting | undefined) ?? 'light',
  );
  return (
    <DefaultEditor
      editor={editor}
      theme={theme}
      onThemeChange={(next) => {
        setTheme(next);
        storage.saveTheme(next);
      }}
      hidden={['laser']}
      onMount={() => {
        const viewport = storage.loadViewport();

        if (viewport !== undefined) {
          void editor.viewport.set(viewport);
        }
      }}
    />
  );
}
