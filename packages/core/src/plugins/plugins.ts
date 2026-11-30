import { DuplicateIdError, ValidationError } from '../errors.js';
import type { EditingHost } from '../editing-host.js';
import type { AnyEditor, CommitHook, CommitHookOptions } from '../editor.js';
import type { BeforePasteHandler } from '../clipboard/clipboard.js';
import type { CommandDefinition } from '../commands/commands.js';
import type { FontDescriptor } from '../fonts/fonts.js';
import type { KeyBindingOptions } from '../input/types.js';
import type { LinkSchemeHandler } from '../links/links.js';
import type { ElementDefinition } from '../model/elements.js';
import type { CapabilityRegistration } from '../permissions/capabilities.js';
import type { ToolDefinition } from '../tools/tools.js';

/**
 * Parts of a plugin that other packages install: `@drawback/canvas` adds `canvas`
 * (renderers, overlays) and `@drawback/ui` adds `ui` (toolbar, menus, property editors,
 * icons) through declaration merging. A view or UI mounted on an editor installs the facets
 * of the editor's plugins.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface PluginFacets {}

/** A feature packaged as one unit: everything it registers is installed and removed together. */
export interface EditorPlugin extends Partial<PluginFacets> {
  /** Namespaced id, e.g. `fumble.tokens`. */
  readonly id: string;
  readonly elements?: readonly ElementDefinition[];
  readonly capabilities?: readonly {
    readonly id: string;
    readonly options?: CapabilityRegistration;
  }[];
  readonly fonts?: readonly FontDescriptor[];
  readonly tools?: readonly ToolDefinition[];
  // Commands take any argument type; the registry stores them untyped.
  // oxlint-disable-next-line no-explicit-any
  readonly commands?: readonly CommandDefinition<any>[];
  readonly keymap?: readonly {
    readonly shortcut: string;
    readonly command: string;
    readonly options?: KeyBindingOptions;
  }[];
  readonly linkSchemes?: Readonly<Record<string, LinkSchemeHandler>>;
  readonly commitHooks?: readonly (
    CommitHook | { readonly hook: CommitHook; readonly options?: CommitHookOptions }
  )[];
  readonly pasteHooks?: readonly BeforePasteHandler[];
  /** Runs last; may return a cleanup that runs first on uninstall. */
  setup?(editor: AnyEditor): void | (() => void);
}

export interface PluginChangeEvent {
  readonly id: string;
  readonly change: 'install' | 'uninstall';
}

export interface PluginsApi {
  /** Installs a plugin; returns a function that uninstalls it. */
  install(plugin: EditorPlugin): () => void;
  uninstall(id: string): boolean;
  has(id: string): boolean;
  /** Installed plugins, in install order. */
  list(): readonly EditorPlugin[];
}

const PLUGIN_ID = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/;

/** Validates and freezes a plugin definition. */
export function definePlugin<const Plugin extends EditorPlugin>(plugin: Plugin): Plugin {
  if (!PLUGIN_ID.test(plugin.id)) {
    throw new ValidationError(`Plugin id "${plugin.id}" must be namespaced, e.g. "app.feature".`);
  }

  return Object.freeze({ ...plugin });
}

export class PluginController {
  readonly api: PluginsApi;
  readonly #host: EditingHost;
  readonly #installed = new Map<
    string,
    { readonly plugin: EditorPlugin; readonly undo: () => void }
  >();

  constructor(host: EditingHost) {
    this.#host = host;
    this.api = {
      install: (plugin) => this.#install(plugin),
      uninstall: (id) => this.#uninstall(id),
      has: (id) => this.#installed.has(id),
      list: () => Object.freeze([...this.#installed.values()].map((entry) => entry.plugin)),
    };
  }

  dispose(): void {
    for (const id of [...this.#installed.keys()].reverse()) {
      this.#uninstall(id);
    }
  }

  #install(input: EditorPlugin): () => void {
    const plugin = definePlugin(input);

    if (this.#installed.has(plugin.id)) {
      throw new DuplicateIdError(`Plugin "${plugin.id}" is already installed.`);
    }

    const editor = this.#host.editor;
    const undo: (() => void)[] = [];
    const rollback = (): void => {
      for (const step of undo.reverse()) {
        try {
          step();
        } catch (error) {
          this.#host.report(error, `plugin uninstall:${plugin.id}`);
        }
      }
    };

    try {
      for (const definition of plugin.elements ?? []) {
        editor.elements.registerType(definition);
        undo.push(() => editor.elements.unregisterType(definition.type));
      }

      for (const capability of plugin.capabilities ?? []) {
        // Capabilities stay registered: permissions stored in documents may refer to them.
        editor.permissions.registerCapability(capability.id, capability.options);
      }

      for (const font of plugin.fonts ?? []) {
        editor.fonts.register(font, { replace: true });
        undo.push(() => editor.fonts.unregister(font.id));
      }

      for (const tool of plugin.tools ?? []) {
        undo.push(editor.tools.register(tool));
      }

      for (const command of plugin.commands ?? []) {
        undo.push(editor.commands.register(command));
      }

      for (const binding of plugin.keymap ?? []) {
        undo.push(editor.input.keymap.bind(binding.shortcut, binding.command, binding.options));
      }

      for (const [scheme, handler] of Object.entries(plugin.linkSchemes ?? {})) {
        undo.push(editor.links.registerScheme(scheme, handler));
      }

      for (const entry of plugin.commitHooks ?? []) {
        undo.push(
          typeof entry === 'function'
            ? editor.transactions.onBeforeCommit(entry)
            : editor.transactions.onBeforeCommit(entry.hook, entry.options),
        );
      }

      for (const handler of plugin.pasteHooks ?? []) {
        undo.push(editor.clipboard.onBeforePaste(handler));
      }

      const cleanup = plugin.setup?.(editor);

      if (typeof cleanup === 'function') {
        undo.push(cleanup);
      }
    } catch (error) {
      rollback();
      throw error;
    }

    this.#installed.set(plugin.id, { plugin, undo: rollback });
    this.#host.emit('plugin.change', Object.freeze({ id: plugin.id, change: 'install' }));
    return () => {
      if (this.#installed.get(plugin.id)?.plugin === plugin) {
        this.#uninstall(plugin.id);
      }
    };
  }

  #uninstall(id: string): boolean {
    const entry = this.#installed.get(id);

    if (entry === undefined) {
      return false;
    }

    this.#installed.delete(id);
    entry.undo();
    this.#host.emit('plugin.change', Object.freeze({ id, change: 'uninstall' }));
    return true;
  }
}
