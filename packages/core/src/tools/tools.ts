import {
  DuplicateIdError,
  NotFoundError,
  UnavailableToolError,
  ValidationError,
} from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { AnyEditor } from '../editor.js';
import type { CanvasKeyEvent, KeymapApi, ToolPointerEvent } from '../input/types.js';
import type { JsonObject, JsonValue } from '../model/types.js';

/** The part of the editor this module calls itself. */
type HostEditor = EditorSlice<{ selection: 'clear' }>;
/** Handed to extensions: tool contexts receive the full editor. */
type ExtensionEditor = AnyEditor;

export interface ToolContext {
  readonly editor: AnyEditor;
  readonly toolId: string;
  setCursor(cursor: string | undefined): void;
  createId(): string;
  finish(): void;
}

export type ToolPointerResult = 'consume' | 'pass' | void;

export interface ToolDefinition {
  readonly id: string;
  readonly label?: string;
  readonly shortcuts?: readonly string[];
  readonly cursor?: string;
  /** Works on the selection; activating any other tool clears it, as in Excalidraw. */
  readonly selection?: boolean;
  onActivate?(context: ToolContext): void;
  onDeactivate?(context: ToolContext): void;
  onPointerDown?(event: ToolPointerEvent, context: ToolContext): ToolPointerResult;
  onPointerMove?(event: ToolPointerEvent, context: ToolContext): void;
  onPointerUp?(event: ToolPointerEvent, context: ToolContext): void;
  onHover?(event: ToolPointerEvent, context: ToolContext): void;
  onDoubleClick?(event: ToolPointerEvent, context: ToolContext): void;
  onKeyDown?(event: CanvasKeyEvent, context: ToolContext): ToolPointerResult;
  onCancel?(context: ToolContext): void;
}

export interface ToolDefaults {
  readonly style?: JsonObject;
  readonly props?: JsonValue;
  /** Opacity (0–1) of the elements the tool creates. */
  readonly opacity?: number;
}

export interface ToolInfo {
  readonly id: string;
  readonly label?: string;
  readonly shortcuts: readonly string[];
  readonly available: boolean;
}

export interface ToolChangeEvent {
  readonly tool: string;
  readonly previous: string | undefined;
  readonly locked: boolean;
}

export interface ToolDefaultsChangeEvent {
  readonly tool: string;
  readonly defaults: ToolDefaults;
}

export interface ToolsApi {
  register(tool: ToolDefinition, options?: { readonly replace?: boolean }): () => void;
  unregister(id: string): boolean;
  activate(id: string): void;
  active(): string;
  activeDefinition(): ToolDefinition;
  cancel(): void;
  setLocked(locked: boolean): void;
  locked(): boolean;
  setAvailable(id: string, available: boolean): void;
  isAvailable(id: string): boolean;
  has(id: string): boolean;
  list(): readonly ToolInfo[];
  setDefaults(id: string, defaults: ToolDefaults): void;
  getDefaults(id: string): ToolDefaults;
}

const TOOL_ID_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-zA-Z0-9-]+)+$/;
export const SELECT_TOOL_ID = 'core.select';

export function defineTool(tool: ToolDefinition): ToolDefinition {
  if (!TOOL_ID_PATTERN.test(tool.id)) {
    throw new ValidationError(`Tool id "${tool.id}" must be namespaced, e.g. "app.tool".`);
  }

  return Object.freeze({ ...tool });
}

export class ToolController {
  readonly api: ToolsApi;
  readonly #tools = new Map<string, ToolDefinition>();
  readonly #unbinders = new Map<string, readonly (() => void)[]>();
  readonly #unavailable = new Set<string>();
  readonly #defaults = new Map<string, ToolDefaults>();
  #activeId = SELECT_TOOL_ID;
  #isLocked = false;
  #cursorOverride: string | undefined;

  readonly #host: EditingHost<HostEditor, ExtensionEditor>;
  readonly #keymap: KeymapApi;
  readonly #cancelInteraction: () => void;
  readonly #onCursorChange: () => void;

  constructor(
    host: EditingHost<HostEditor, ExtensionEditor>,
    keymap: KeymapApi,
    cancelInteraction: () => void,
    onCursorChange: () => void,
  ) {
    this.#host = host;
    this.#keymap = keymap;
    this.#cancelInteraction = cancelInteraction;
    this.#onCursorChange = onCursorChange;
    this.api = {
      register: (tool, options) => this.#register(tool, options?.replace ?? false),
      unregister: (id) => this.#unregister(id),
      activate: (id) => this.#activate(id),
      active: () => this.#activeId,
      activeDefinition: () => this.activeDefinition(),
      cancel: () => {
        this.#cancelInteraction();
        this.#callActive('onCancel');
      },
      setLocked: (locked) => {
        if (this.#isLocked !== locked) {
          this.#isLocked = locked;
          this.#host.emit('tool.change', {
            tool: this.#activeId,
            previous: this.#activeId,
            locked,
          });
        }
      },
      locked: () => this.#isLocked,
      setAvailable: (id, available) => this.#setAvailable(id, available),
      isAvailable: (id) => this.#tools.has(id) && !this.#unavailable.has(id),
      has: (id) => this.#tools.has(id),
      list: () =>
        [...this.#tools.values()].map((tool) =>
          Object.freeze({
            id: tool.id,
            shortcuts: tool.shortcuts ?? [],
            available: !this.#unavailable.has(tool.id),
            ...(tool.label === undefined ? {} : { label: tool.label }),
          }),
        ),
      setDefaults: (id, defaults) => {
        this.#require(id);
        const frozen = Object.freeze({ ...defaults });
        this.#defaults.set(id, frozen);
        this.#host.emit('tool.defaults.change', { tool: id, defaults: frozen });
      },
      getDefaults: (id) => this.#defaults.get(id) ?? {},
    };
  }

  context(): ToolContext {
    const toolId = this.#activeId;
    return {
      editor: this.#host.extensionEditor,
      toolId,
      setCursor: (cursor) => {
        if (this.#activeId === toolId && this.#cursorOverride !== cursor) {
          this.#cursorOverride = cursor;
          this.#onCursorChange();
        }
      },
      createId: () => this.#host.nextId(),
      finish: () => {
        if (!this.#isLocked && this.#activeId === toolId && toolId !== SELECT_TOOL_ID) {
          this.#activate(SELECT_TOOL_ID);
        }
      },
    };
  }

  cursor(): string {
    return this.#cursorOverride ?? this.activeDefinition().cursor ?? 'default';
  }

  activeDefinition(): ToolDefinition {
    return this.#tools.get(this.#activeId) ?? this.#require(SELECT_TOOL_ID);
  }

  #register(tool: ToolDefinition, replace: boolean): () => void {
    const defined = defineTool(tool);

    if (this.#tools.has(defined.id) && !replace) {
      throw new DuplicateIdError(`Tool "${defined.id}" is already registered.`);
    }

    this.#unbinders.get(defined.id)?.forEach((unbind) => unbind());
    this.#tools.set(defined.id, defined);
    this.#unbinders.set(
      defined.id,
      (defined.shortcuts ?? []).map((shortcut) =>
        this.#keymap.bind(shortcut, 'core.tool.activate', {
          args: { id: defined.id },
        }),
      ),
    );

    return () => {
      if (this.#tools.get(defined.id) === defined) {
        this.#unregister(defined.id);
      }
    };
  }

  #unregister(id: string): boolean {
    if (!this.#tools.has(id)) {
      return false;
    }

    if (id === SELECT_TOOL_ID) {
      throw new ValidationError('The selection tool cannot be unregistered; replace it instead.');
    }

    if (this.#activeId === id) {
      this.#activate(SELECT_TOOL_ID);
    }

    this.#unbinders.get(id)?.forEach((unbind) => unbind());
    this.#unbinders.delete(id);
    this.#tools.delete(id);
    return true;
  }

  #activate(id: string): void {
    const tool = this.#require(id);

    if (this.#unavailable.has(id)) {
      throw new UnavailableToolError(`Tool "${id}" is not available.`);
    }

    if (this.#activeId === id) {
      return;
    }

    const previous = this.#activeId;
    this.#cancelInteraction();
    this.#callActive('onDeactivate');

    if (tool.selection !== true) {
      this.#host.editor.selection.clear();
    }

    this.#activeId = tool.id;
    this.#cursorOverride = undefined;
    this.#callActive('onActivate');
    this.#host.emit('tool.change', {
      tool: tool.id,
      previous,
      locked: this.#isLocked,
    });
    this.#onCursorChange();
  }

  #setAvailable(id: string, available: boolean): void {
    this.#require(id);

    if (id === SELECT_TOOL_ID && !available) {
      throw new ValidationError('The selection tool cannot be made unavailable.');
    }

    if (available) {
      this.#unavailable.delete(id);
      return;
    }

    this.#unavailable.add(id);

    if (this.#activeId === id) {
      this.#activate(SELECT_TOOL_ID);
    }
  }

  #callActive(hook: 'onActivate' | 'onDeactivate' | 'onCancel'): void {
    const tool = this.#tools.get(this.#activeId);

    try {
      tool?.[hook]?.(this.context());
    } catch (error) {
      this.#host.report(error, `tool ${hook}:${this.#activeId}`);
    }
  }

  #require(id: string): ToolDefinition {
    const tool = this.#tools.get(id);

    if (tool === undefined) {
      throw new NotFoundError(`Tool "${id}" is not registered.`);
    }

    return tool;
  }
}
