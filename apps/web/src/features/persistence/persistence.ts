import type { AnyEditor } from '@drawback/core';
import { LOCAL_SCHEME, localResolver, localUploader, storage } from './storage.js';

/**
 * Keeps the drawing in the browser: images are stored locally, the saved drawing is restored,
 * and the drawing and viewport are saved (debounced) whenever they change and once more when
 * the page is hidden.
 */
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

  // Debounced save, like excalidraw.com. Pending uploads are left out until they finish
  // (finishing an upload is itself a document change, so it triggers another save).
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
  });
}
