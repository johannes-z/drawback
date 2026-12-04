import type { AnyEditor, EditorPlugin } from '@drawback/core';
import type { OverlayRenderer } from '../overlays/overlay-renderers.js';
import type { CanvasRenderer } from '../renderer.js';

/** Sets `key`; the returned function restores the previous value unless it changed since. */
function override<Value>(map: Map<string, Value>, key: string, value: Value): () => void {
  const previous = map.get(key);
  map.set(key, value);
  return () => {
    if (map.get(key) !== value) {
      return;
    }

    if (previous === undefined) {
      map.delete(key);
    } else {
      map.set(key, previous);
    }
  };
}

/**
 * Adds the renderers of the editor's plugins (`plugin.canvas`), following installs and uninstalls;
 * returns a function that stops.
 */
export function followPluginRenderers(
  editor: AnyEditor,
  renderers: Map<string, CanvasRenderer>,
  overlayRenderers: Map<string, OverlayRenderer>,
  onChange: () => void,
): () => void {
  const installed = new Map<string, () => void>();
  const install = (plugin: EditorPlugin): void => {
    const facet = plugin.canvas;

    if (facet === undefined || installed.has(plugin.id)) {
      return;
    }

    const undo = [
      ...(facet.renderers ?? []).map((renderer) => override(renderers, renderer.type, renderer)),
      ...(facet.overlayRenderers ?? []).map((renderer) =>
        override(overlayRenderers, renderer.kind, renderer),
      ),
    ];
    installed.set(plugin.id, () => undo.forEach((step) => step()));
  };

  for (const plugin of editor.plugins.list()) {
    install(plugin);
  }

  return editor.events.on('plugin.change', (event) => {
    if (event.change === 'install') {
      const plugin = editor.plugins.list().find((entry) => entry.id === event.id);

      if (plugin !== undefined) {
        install(plugin);
      }
    } else {
      installed.get(event.id)?.();
      installed.delete(event.id);
    }

    onChange();
  });
}
