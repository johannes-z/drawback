import type { AnyEditor, JsonObject, ToolDefaults } from '@drawback/core';
import { LOCAL_SCHEME, localResolver, localUploader, storage } from './storage.js';

// Only for values parsed from JSON, whose nested values are JSON too.
function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Restores the styles, opacity and options last picked for each tool; bad entries are skipped. */
function restoreToolDefaults(editor: AnyEditor, saved: unknown): void {
  if (!isObject(saved)) {
    return;
  }

  for (const [id, entry] of Object.entries(saved)) {
    if (!editor.tools.has(id) || !isObject(entry)) {
      continue;
    }

    const { style, props, opacity } = entry;

    try {
      editor.tools.setDefaults(id, {
        ...(isObject(props) ? { props } : {}),
        ...(typeof opacity === 'number' && opacity >= 0 && opacity <= 1 ? { opacity } : {}),
      });

      if (isObject(style)) {
        editor.styles.setDefaults(style, { tool: id });
      }
    } catch (error) {
      console.error(`Could not restore the defaults of tool "${id}".`, error);
      editor.tools.setDefaults(id, {});
    }
  }
}

function saveToolDefaults(editor: AnyEditor): void {
  const defaults: Record<string, ToolDefaults> = {};

  for (const { id } of editor.tools.list()) {
    const entry = editor.tools.getDefaults(id);

    if (Object.keys(entry).length > 0) {
      defaults[id] = entry;
    }
  }

  storage.saveToolDefaults(defaults);
}

/** Keeps the drawing and the picked tool options in the browser: restores and saves them. */
export function attachPersistence(editor: AnyEditor): void {
  editor.assets.configure({
    schemes: [LOCAL_SCHEME],
    uploader: localUploader,
    resolver: localResolver,
  });

  const saved = storage.loadDocument();

  if (saved !== undefined) {
    try {
      editor.document.load(saved);
    } catch (error) {
      console.error('Could not restore the saved drawing; starting empty.', error);
    }
  }

  // Uploads wait until done; finishing one is a change that triggers another save.
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const saveDocument = (): void => {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    storage.saveDocument(editor.document.serialize({ pendingAssets: 'omit' }));
  };
  editor.document.onChange(() => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDocument, 300);
  });

  restoreToolDefaults(editor, storage.loadToolDefaults());
  let toolDefaultsTimer: ReturnType<typeof setTimeout> | undefined;
  const saveTools = (): void => {
    clearTimeout(toolDefaultsTimer);
    toolDefaultsTimer = undefined;
    saveToolDefaults(editor);
  };
  editor.events.on('tool.defaults.change', () => {
    clearTimeout(toolDefaultsTimer);
    toolDefaultsTimer = setTimeout(saveTools, 300);
  });

  let viewportTimer: ReturnType<typeof setTimeout> | undefined;
  editor.viewport.subscribe(() => {
    clearTimeout(viewportTimer);
    viewportTimer = setTimeout(() => {
      const { x, y, zoom } = editor.viewport.get();
      storage.saveViewport({ x, y, zoom });
    }, 300);
  });

  window.addEventListener('pagehide', () => {
    if (saveTimer !== undefined) {
      saveDocument();
    }

    if (toolDefaultsTimer !== undefined) {
      saveTools();
    }
  });
}
