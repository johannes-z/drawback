import { DuplicateIdError, NotFoundError, ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { CapabilitySet } from '../permissions/capabilities.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  events: 'on';
  tools: true;
}>;

export interface ModeDefinition {
  readonly restrict: readonly string[];
  readonly tools?: readonly string[];
  /** Activated with the mode; leaving it brings back the tool used before. */
  readonly tool?: string;
}

export interface ModeChangeEvent {
  readonly mode: string;
  readonly previous: string;
}

export interface Restriction {
  readonly id: string;
  readonly capabilities: readonly string[];
}

export interface PresentationState {
  readonly zen: boolean;
}

export interface ModesApi {
  set(mode: string): void;
  current(): string;
  register(
    name: string,
    definition: ModeDefinition,
    options?: { readonly replace?: boolean },
  ): void;
  list(): readonly string[];
  readonly restrictions: {
    add(id: string, capabilities: readonly string[]): () => void;
    remove(id: string): boolean;
    list(): readonly Restriction[];
  };
  restricted(): readonly string[];
  presentation(): PresentationState;
  setPresentation(state: Partial<PresentationState>): PresentationState;
  subscribe(listener: (event: ModeChangeEvent) => void): () => void;
}

/** Protects the drawing from accidental edits; canvas settings (grid, background) stay available. */
export const VIEW_MODE_RESTRICTIONS: readonly string[] = [
  'core.create',
  'core.move',
  'core.resize',
  'core.rotate',
  'core.flip',
  'core.edit.style',
  'core.edit.content',
  'core.edit.data',
  'core.delete',
  'core.duplicate',
  'core.reorder',
  'core.move-layer',
  'core.group',
  'core.lock',
  'core.manage-layers',
  'core.rename',
  'core.edit.assets',
  'core.manage-permissions',
  'core.bind',
];

export class ModeController {
  readonly api: ModesApi;
  readonly #modes = new Map<string, ModeDefinition>([
    ['edit', Object.freeze({ restrict: [] })],
    [
      'view',
      Object.freeze({
        restrict: VIEW_MODE_RESTRICTIONS,
        tools: ['core.select', 'core.hand', 'core.laser'],
        tool: 'core.hand',
      }),
    ],
  ]);
  readonly #extraRestrictions = new Map<string, readonly string[]>();
  #currentMode = 'edit';
  #disabledTools: readonly string[] = [];
  #toolBefore: string | undefined;
  #presentationState: PresentationState = Object.freeze({ zen: false });
  #cached: CapabilitySet | undefined;

  readonly #host: EditingHost<HostEditor>;
  readonly #createSet: (ids: Iterable<string>) => CapabilitySet;
  readonly #onRestrictionsChanged: () => void;

  constructor(
    host: EditingHost<HostEditor>,
    createSet: (ids: Iterable<string>) => CapabilitySet,
    onRestrictionsChanged: () => void,
  ) {
    this.#host = host;
    this.#createSet = createSet;
    this.#onRestrictionsChanged = onRestrictionsChanged;
    this.api = {
      set: (mode) => this.#set(mode),
      current: () => this.#currentMode,
      register: (name, definition, options) => {
        if (this.#modes.has(name) && options?.replace !== true) {
          throw new DuplicateIdError(`Mode "${name}" is already registered.`);
        }

        this.#modes.set(name, Object.freeze({ ...definition }));

        if (name === this.#currentMode) {
          this.#applyTools();
          this.#changed();
        }
      },
      list: () => [...this.#modes.keys()],
      restrictions: {
        add: (id, capabilities) => {
          this.#extraRestrictions.set(id, Object.freeze([...capabilities]));
          this.#changed();
          return () => {
            if (this.#extraRestrictions.delete(id)) {
              this.#changed();
            }
          };
        },
        remove: (id) => {
          const removed = this.#extraRestrictions.delete(id);

          if (removed) {
            this.#changed();
          }

          return removed;
        },
        list: () =>
          [...this.#extraRestrictions].map(([id, capabilities]) =>
            Object.freeze({ id, capabilities }),
          ),
      },
      restricted: () => this.restrictionSet().toArray(),
      presentation: () => this.#presentationState,
      setPresentation: (state) => {
        this.#presentationState = Object.freeze({
          ...this.#presentationState,
          ...state,
        });
        this.#host.emit('mode.change', {
          mode: this.#currentMode,
          previous: this.#currentMode,
        });
        return this.#presentationState;
      },
      subscribe: (listener) => this.#host.editor.events.on('mode.change', listener),
    };
  }

  restrictionSet(): CapabilitySet {
    if (this.#cached === undefined) {
      const mode = this.#modes.get(this.#currentMode);
      this.#cached = this.#createSet([
        ...(mode?.restrict ?? []),
        ...[...this.#extraRestrictions.values()].flat(),
      ]);
    }

    return this.#cached;
  }

  invalidate(): void {
    this.#cached = undefined;
  }

  #set(mode: string): void {
    if (!this.#modes.has(mode)) {
      throw new NotFoundError(`Mode "${mode}" is not registered.`);
    }

    if (mode === this.#currentMode) {
      return;
    }

    const tools = this.#host.editor.tools;
    const previous = this.#currentMode;
    const toolBefore = this.#toolBefore ?? tools.active();
    const ownTool = this.#modes.get(mode)?.tool;
    this.#currentMode = mode;
    this.#applyTools();
    const next = ownTool ?? this.#toolBefore;
    this.#toolBefore = ownTool === undefined ? undefined : toolBefore;

    if (next !== undefined && tools.isAvailable(next)) {
      tools.activate(next);
    }

    this.#cached = undefined;
    this.#host.emit('mode.change', { mode, previous });
    this.#onRestrictionsChanged();
  }

  #changed(): void {
    this.#cached = undefined;
    this.#onRestrictionsChanged();
  }

  #applyTools(): void {
    const tools = this.#host.editor.tools;

    for (const id of this.#disabledTools) {
      if (tools.has(id)) {
        tools.setAvailable(id, true);
      }
    }

    const allowed = this.#modes.get(this.#currentMode)?.tools;

    if (allowed === undefined) {
      this.#disabledTools = [];
      return;
    }

    if (!allowed.includes('core.select')) {
      throw new ValidationError('A mode must allow the selection tool.');
    }

    const disabled: string[] = [];

    for (const tool of tools.list()) {
      if (!allowed.includes(tool.id) && tool.available) {
        tools.setAvailable(tool.id, false);
        disabled.push(tool.id);
      }
    }

    this.#disabledTools = disabled;
  }
}
