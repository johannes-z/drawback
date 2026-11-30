import type { EditorPlugin } from '@drawback/core';
import { useEditor } from '@drawback/react';
import { useEffect, type ComponentType } from 'react';
import { useUi } from '../stores/ui-context.js';
import type {
  ContextMenuItem,
  IconComponent,
  PropertyEditorProps,
  ToolbarItem,
  UiRegistry,
} from './registry.js';

/** What a plugin adds to the default UI. */
export interface UiPluginFacet {
  readonly toolbar?: readonly ToolbarItem[];
  readonly contextMenu?: readonly ContextMenuItem[];
  /** Property editors by element type. */
  readonly propertyEditors?: Readonly<Record<string, ComponentType<PropertyEditorProps>>>;
  /** Icons by id (tool ids, `describe` icons). */
  readonly icons?: Readonly<Record<string, IconComponent>>;
}

declare module '@drawback/core' {
  interface PluginFacets {
    /** Installed by the default UI of an editor with this plugin. */
    readonly ui: UiPluginFacet;
  }
}

function install(registry: UiRegistry, plugin: EditorPlugin): () => void {
  const facet = plugin.ui;
  const undo: (() => void)[] = [];

  for (const item of facet?.toolbar ?? []) {
    undo.push(registry.toolbar.register(item));
  }

  for (const item of facet?.contextMenu ?? []) {
    undo.push(registry.contextMenu.register(item));
  }

  for (const [type, component] of Object.entries(facet?.propertyEditors ?? {})) {
    undo.push(registry.propertyEditors.register(type, component));
  }

  for (const [id, component] of Object.entries(facet?.icons ?? {})) {
    undo.push(registry.icons.register(id, component));
  }

  return () => undo.forEach((step) => step());
}

/**
 * Installs the `ui` facets of the editor's plugins into the UI registry and follows later
 * installs and uninstalls. `<DefaultEditor>` renders it; custom layouts can render it too.
 */
export function UiPlugins(): null {
  const editor = useEditor();
  const { registry } = useUi();

  // Syncs the registry with an external system (the editor's plugin list).
  useEffect(() => {
    const installed = new Map<string, () => void>();

    for (const plugin of editor.plugins.list()) {
      installed.set(plugin.id, install(registry, plugin));
    }

    const off = editor.events.on('plugin.change', (event) => {
      installed.get(event.id)?.();
      installed.delete(event.id);
      const plugin =
        event.change === 'install'
          ? editor.plugins.list().find((entry) => entry.id === event.id)
          : undefined;

      if (plugin !== undefined) {
        installed.set(plugin.id, install(registry, plugin));
      }
    });

    return () => {
      off();

      for (const undo of installed.values()) {
        undo();
      }
    };
  }, [editor, registry]);

  return null;
}
