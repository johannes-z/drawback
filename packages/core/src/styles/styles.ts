import type { EditingHost, EditorSlice } from '../editing-host.js';
import { NotFoundError, ValidationError } from '../errors.js';
import type { ElementDefinition } from '../model/elements.js';
import type { ElementId } from '../model/ids.js';
import { cloneJson, deepEqualJson } from '../model/json.js';
import {
  LEGACY_STYLE_KEYS,
  STYLE_KEYS,
  isNamespacedStyleKey,
  isStyleKey,
  isValidStyleValue,
  mergeStyleDefaults,
  randomStyleSeed,
  validateStyleDefaults,
  type ElementStyle,
  type ElementStyleDefaults,
  type StyleKey,
} from '../model/style.js';
import type { ElementRecord, JsonObject, JsonValue } from '../model/types.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  elements: 'get' | 'isLocked';
  events: 'on';
  permissions: 'can';
  selection: 'get';
  tools: true;
  transact: true;
}>;

export interface StyleScope {
  /** Element type defaults (e.g. `core.arrow`). */
  readonly type?: string;
  /** Tool defaults; delegates to `editor.tools.setDefaults`. */
  readonly tool?: string;
}

export type StyleValueSummary =
  | {
      readonly state: 'uniform';
      readonly value: JsonValue;
      readonly supportedBy: number;
    }
  | {
      readonly state: 'mixed';
      readonly values: readonly JsonValue[];
      readonly supportedBy: number;
    }
  | { readonly state: 'unsupported'; readonly supportedBy: 0 };

export interface StyleSummary {
  readonly total: number;
  readonly keys: Readonly<Record<StyleKey, StyleValueSummary>>;
}

/**
 * Known keys take a valid value or `null` (reset to the defaults chain); namespaced
 * extension keys take any JSON value or `null` (delete).
 */
export type StyleApplyPatch = { readonly [key: string]: JsonValue | null };

export interface StyleApplyOptions {
  readonly label?: string;
  /** Merge repeated applies (e.g. slider drags) into one history entry. */
  readonly mergeKey?: string;
}

export type StyleSkipReason = 'unsupported' | 'permission' | 'locked' | 'missing';

export interface StyleApplyResult {
  readonly applied: readonly ElementId[];
  readonly skipped: readonly {
    readonly id: ElementId;
    readonly reason: StyleSkipReason;
  }[];
}

export interface StyleClipboard {
  readonly style: JsonObject;
  readonly opacity: number;
}

export interface StyleDefaultsChangeEvent {
  readonly scope: StyleScope;
  readonly defaults: ElementStyle;
}

export interface StylesApi {
  setDefaults(partial: ElementStyleDefaults, scope?: StyleScope): void;
  defaults(scope?: StyleScope): ElementStyle;
  resetDefaults(scope?: StyleScope): void;
  /** Style keys an element type supports; undeclared custom types use the legacy M2 keys. */
  supportedKeys(type: string): readonly StyleKey[];
  get(ids?: readonly ElementId[]): StyleSummary;
  apply(
    ids: readonly ElementId[],
    patch: StyleApplyPatch,
    options?: StyleApplyOptions,
  ): StyleApplyResult;
  /** Copies an element's style; the result is also kept as the editor's style clipboard. */
  copy(id: ElementId): StyleClipboard;
  /** Pastes `clipboard`, or the last copied style when omitted. */
  paste(
    ids: readonly ElementId[],
    clipboard?: StyleClipboard,
    options?: StyleApplyOptions,
  ): StyleApplyResult;
  clipboard(): StyleClipboard | undefined;
  subscribe(listener: (event: StyleDefaultsChangeEvent) => void): () => void;
}

export interface StylesDependencies {
  readonly definitionOf: (type: string) => ElementDefinition | undefined;
  readonly onDefaultsChange: () => void;
}

export class StylesController {
  readonly api: StylesApi;

  #global: ElementStyleDefaults;
  #lastCopied: StyleClipboard | undefined;
  readonly #byType = new Map<string, ElementStyleDefaults>();
  readonly #chains = new Map<string, ElementStyle>();

  readonly #host: EditingHost<HostEditor>;
  readonly #dependencies: StylesDependencies;

  constructor(
    host: EditingHost<HostEditor>,
    dependencies: StylesDependencies,
    initial: ElementStyleDefaults | undefined,
  ) {
    this.#host = host;
    this.#dependencies = dependencies;
    this.#global =
      initial === undefined ? Object.freeze({}) : validateStyleDefaults(initial, 'styleDefaults');
    this.api = {
      setDefaults: (partial, scope) => this.#setDefaults(partial, scope),
      defaults: (scope) => this.#defaults(scope),
      resetDefaults: (scope) => this.#resetDefaults(scope),
      supportedKeys: (type) => this.supportedKeys(type),
      get: (ids) => this.#summary(ids ?? this.#host.editor.selection.get()),
      apply: (ids, patch, options) => this.#apply(ids, validatePatch(patch), undefined, options),
      copy: (id) => this.#copy(id),
      paste: (ids, clipboard, options) => {
        const source = clipboard ?? this.#lastCopied;

        if (source === undefined) {
          throw new ValidationError('No style has been copied.');
        }

        return this.#paste(ids, source, options);
      },
      clipboard: () => this.#lastCopied,
      subscribe: (listener) => this.#host.editor.events.on('style.defaults.change', listener),
    };
  }

  /** Resolved defaults chain for a type: built-in < definition < global < type. */
  chain(type: string): ElementStyle {
    let chain = this.#chains.get(type);

    if (chain === undefined) {
      chain = mergeStyleDefaults(
        this.#dependencies.definitionOf(type)?.style?.defaults,
        this.#global,
        this.#byType.get(type),
      );
      this.#chains.set(type, chain);
    }

    return chain;
  }

  /** Writes the resolved chain for declared keys under `style` and assigns a seed when missing. */
  materialize(type: string, style: JsonObject | undefined): JsonObject | undefined {
    const declaration = this.#dependencies.definitionOf(type)?.style;

    if (declaration === undefined) {
      return style;
    }

    const chain = this.chain(type);
    const result: Record<string, JsonValue> = {};

    for (const key of declaration.keys) {
      if (key !== 'seed') {
        result[key] = chain[key];
      }
    }

    if (style !== undefined) {
      Object.assign(result, style);
    }

    if (declaration.keys.includes('seed') && result.seed === undefined) {
      result.seed = randomStyleSeed();
    }

    return result;
  }

  invalidate(): void {
    this.#chains.clear();
  }

  supportedKeys(type: string): readonly StyleKey[] {
    const definition = this.#dependencies.definitionOf(type);

    if (definition === undefined) {
      return [];
    }

    return definition.style?.keys ?? LEGACY_STYLE_KEYS;
  }

  #setDefaults(partial: ElementStyleDefaults, scope: StyleScope = {}): void {
    const validated = validateStyleDefaults(partial, 'style defaults');

    if (scope.tool !== undefined) {
      const tools = this.#host.editor.tools;
      const current = tools.getDefaults(scope.tool);
      tools.setDefaults(scope.tool, {
        ...current,
        style: { ...current.style, ...(validated as JsonObject) },
      });
    } else if (scope.type !== undefined) {
      this.#byType.set(
        scope.type,
        Object.freeze({ ...this.#byType.get(scope.type), ...validated }),
      );
    } else {
      this.#global = Object.freeze({ ...this.#global, ...validated });
    }

    this.#changed(scope);
  }

  #resetDefaults(scope: StyleScope = {}): void {
    if (scope.tool !== undefined) {
      const tools = this.#host.editor.tools;
      const { style: _style, ...rest } = tools.getDefaults(scope.tool);
      tools.setDefaults(scope.tool, rest);
    } else if (scope.type !== undefined) {
      this.#byType.delete(scope.type);
    } else {
      this.#global = Object.freeze({});
    }

    this.#changed(scope);
  }

  #defaults(scope: StyleScope = {}): ElementStyle {
    const base =
      scope.type === undefined ? mergeStyleDefaults(this.#global) : this.chain(scope.type);

    if (scope.tool === undefined) {
      return base;
    }

    return mergeStyleDefaults(
      base,
      this.#host.editor.tools.getDefaults(scope.tool).style as ElementStyleDefaults | undefined,
    );
  }

  #changed(scope: StyleScope): void {
    this.#chains.clear();
    this.#dependencies.onDefaultsChange();
    this.#host.emit('style.defaults.change', {
      scope: Object.freeze({ ...scope }),
      defaults: this.#defaults(scope),
    });
  }

  #summary(ids: readonly ElementId[]): StyleSummary {
    const elements = [...new Set(ids)]
      .map((id) => this.#host.editor.elements.get(id))
      .filter((element): element is ElementRecord => element !== undefined);
    const keys = {} as Record<StyleKey, StyleValueSummary>;

    for (const key of STYLE_KEYS) {
      const values: JsonValue[] = [];
      let supportedBy = 0;

      for (const element of elements) {
        if (!this.supportedKeys(element.type).includes(key)) {
          continue;
        }

        supportedBy += 1;
        const value = this.#valueOf(element, key);

        if (!values.some((existing) => deepEqualJson(existing, value))) {
          values.push(value);
        }
      }

      const [first] = values;
      keys[key] =
        supportedBy === 0
          ? { state: 'unsupported', supportedBy: 0 }
          : values.length === 1 && first !== undefined
            ? { state: 'uniform', value: first, supportedBy }
            : { state: 'mixed', values: Object.freeze(values), supportedBy };
    }

    return Object.freeze({ total: elements.length, keys: Object.freeze(keys) });
  }

  #valueOf(element: ElementRecord, key: StyleKey): JsonValue {
    const value: unknown = element.style?.[key];
    return isValidStyleValue(key, value) ? value : this.chain(element.type)[key];
  }

  #copy(id: ElementId): StyleClipboard {
    const element = this.#host.editor.elements.get(id);

    if (element === undefined) {
      throw new NotFoundError(`Element "${id}" does not exist.`);
    }

    const style: Record<string, JsonValue> = {};

    for (const key of this.supportedKeys(element.type)) {
      if (key !== 'seed') {
        style[key] = this.#valueOf(element, key);
      }
    }

    for (const [key, value] of Object.entries(element.style ?? {})) {
      if (isNamespacedStyleKey(key)) {
        style[key] = cloneJson(value);
      }
    }

    this.#lastCopied = Object.freeze({
      style: Object.freeze(style),
      opacity: element.opacity,
    });
    return this.#lastCopied;
  }

  #paste(
    ids: readonly ElementId[],
    clipboard: StyleClipboard,
    options?: StyleApplyOptions,
  ): StyleApplyResult {
    const patch = validatePatch(clipboard.style);
    const opacity = clipboard.opacity;

    if (typeof opacity !== 'number' || !Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
      throw new ValidationError('Style clipboard opacity must be between 0 and 1.');
    }

    return this.#apply(ids, patch, opacity, { label: 'Paste style', ...options }, true);
  }

  #apply(
    ids: readonly ElementId[],
    patch: StyleApplyPatch,
    opacity: number | undefined,
    options: StyleApplyOptions = {},
    intersect = false,
  ): StyleApplyResult {
    const editor = this.#host.editor;
    const applied: ElementId[] = [];
    const skipped: { id: ElementId; reason: StyleSkipReason }[] = [];
    const updates: { id: ElementId; style: JsonObject; opacity?: number }[] = [];

    for (const id of new Set(ids)) {
      const element = editor.elements.get(id);

      if (element === undefined) {
        skipped.push({ id, reason: 'missing' });
        continue;
      }

      if (editor.elements.isLocked(id)) {
        skipped.push({ id, reason: 'locked' });
        continue;
      }

      if (!editor.permissions.can('core.edit.style', id)) {
        skipped.push({ id, reason: 'permission' });
        continue;
      }

      const supported = this.supportedKeys(element.type);
      const next: Record<string, JsonValue> = { ...element.style };
      let touched = opacity !== undefined && opacity !== element.opacity;
      let supportsAny = Object.keys(patch).length === 0;

      for (const [key, value] of Object.entries(patch)) {
        if (isStyleKey(key)) {
          if (!supported.includes(key)) {
            continue;
          }

          supportsAny = true;
          const resolved = value ?? this.chain(element.type)[key];

          if (!deepEqualJson(next[key], resolved)) {
            next[key] = resolved;
            touched = true;
          }

          continue;
        }

        supportsAny = true;

        if (value === null) {
          if (key in next) {
            delete next[key];
            touched = true;
          }
        } else if (!deepEqualJson(next[key], value)) {
          next[key] = value;
          touched = true;
        }
      }

      if (!supportsAny && !intersect) {
        skipped.push({ id, reason: 'unsupported' });
        continue;
      }

      if (touched) {
        updates.push({
          id,
          style: next,
          ...(opacity === undefined ? {} : { opacity }),
        });
      }

      applied.push(id);
    }

    if (updates.length > 0) {
      editor.transact(
        (transaction) => {
          for (const update of updates) {
            transaction.elements.update(update.id, {
              style: update.style,
              ...(update.opacity === undefined ? {} : { opacity: update.opacity }),
            });
          }
        },
        {
          label: options.label ?? 'Change style',
          ...(options.mergeKey === undefined
            ? {}
            : { history: 'merge' as const, mergeKey: options.mergeKey }),
        },
      );
    }

    return Object.freeze({
      applied: Object.freeze(applied),
      skipped: Object.freeze(skipped),
    });
  }
}

function validatePatch(patch: unknown): StyleApplyPatch {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new ValidationError('Style patch must be an object.');
  }

  const result: Record<string, JsonValue | null> = {};

  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      continue;
    }

    if (isStyleKey(key)) {
      if (value !== null && !isValidStyleValue(key, value)) {
        throw new ValidationError(`Style patch value for "${key}" is invalid.`);
      }
    } else if (!isNamespacedStyleKey(key)) {
      throw new ValidationError(
        `Style patch key "${key}" is not a known style key; extension keys must be namespaced.`,
      );
    }

    result[key] = value === null ? null : cloneJson(value as JsonValue);
  }

  return Object.freeze(result);
}
