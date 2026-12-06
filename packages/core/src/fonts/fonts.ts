import { ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import { isFontId, type FontId, type FontStyle } from '../model/style.js';
import { TEXT_TYPE } from '../model/text.js';
import type { DocumentRecord } from '../model/types.js';
import type { FontMetrics } from '../text/measure.js';

/** This module uses no editor API. */
type HostEditor = EditorSlice<{}>;

export type FontStatus = 'unloaded' | 'loading' | 'loaded' | 'failed';

export interface FontSource {
  readonly url: string;
  /** CSS `font-weight` descriptor, e.g. `400` or `100 900`. */
  readonly weight?: string;
  readonly style?: FontStyle;
  readonly unicodeRange?: string;
}

/** Kind of typeface, used by font pickers for icons and grouping. */
export type FontCategory = 'sans' | 'serif' | 'mono' | 'hand' | 'display';

export interface FontDescriptor {
  readonly id: FontId;
  /** CSS family name used when loading and drawing. */
  readonly family: string;
  /** Display name for font pickers; defaults to `family`. */
  readonly label?: string;
  readonly category?: FontCategory;
  readonly sources?: readonly FontSource[];
  /** CSS fallback families, e.g. `['system-ui', 'sans-serif']`. */
  readonly fallback?: readonly string[];
  readonly metrics?: FontMetrics;
}

export interface FontRegisterOptions {
  readonly replace?: boolean;
  /** Accept `data:` source URLs. */
  readonly allowDataUrls?: boolean;
}

/** Cancellation token passed to loaders; `aborted` turns true when the loader is replaced. */
export interface FontLoadSignal {
  readonly aborted: boolean;
}

/** Loads font descriptors in the current environment (installed by a view package). */
export interface FontLoader {
  load(font: FontDescriptor, signal: FontLoadSignal): Promise<void>;
}

export interface FontStatusEvent {
  readonly id: FontId;
  readonly status: FontStatus;
}

export interface FontsApi {
  register(font: FontDescriptor, options?: FontRegisterOptions): void;
  unregister(id: FontId): boolean;
  get(id: FontId): FontDescriptor | undefined;
  /** Registered descriptor or the `core.sans` fallback for unknown ids. */
  resolve(id: FontId): FontDescriptor;
  list(): readonly FontDescriptor[];
  status(id: FontId): FontStatus;
  load(ids: FontId | readonly FontId[]): Promise<void>;
  /** Resolves when every font used by the document has settled (loaded or failed). */
  ready(): Promise<void>;
  /** Font ids used by the document's text and labels, registered or not. */
  used(): readonly FontId[];
  /** Bumps on every status or registry change; caches key on it. */
  version(): number;
  /** Installs the environment loader; returns a function that restores the previous one. */
  setLoader(loader: FontLoader | undefined): () => void;
  /** CSS `font` shorthand for drawing or a textarea. */
  css(font: { family: FontId; size: number; weight: number; style: FontStyle }): string;
}

export const BUILTIN_FONT_DESCRIPTORS: readonly FontDescriptor[] = Object.freeze([
  Object.freeze({
    id: 'core.sans',
    category: 'sans',
    family: 'system-ui',
    fallback: Object.freeze([
      '-apple-system',
      'Segoe UI',
      'Roboto',
      'Helvetica',
      'Arial',
      'sans-serif',
    ]),
  }),
  Object.freeze({
    id: 'core.hand',
    category: 'hand',
    family: 'cursive',
    fallback: Object.freeze(['Comic Sans MS', 'sans-serif']),
  }),
  Object.freeze({
    id: 'core.mono',
    category: 'mono',
    family: 'ui-monospace',
    fallback: Object.freeze(['SFMono-Regular', 'Menlo', 'Consolas', 'monospace']),
  }),
]);

const MAX_FONTS = 256;
const MAX_SOURCES = 32;
const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'emoji',
  'math',
  '-apple-system',
]);
const FAMILY_NAME = /^[\p{L}\p{N} _-]{1,128}$/u;
const FONT_CATEGORIES: readonly FontCategory[] = ['sans', 'serif', 'mono', 'hand', 'display'];
const CSS_DESCRIPTOR = /^[a-zA-Z0-9 ,+?-]{1,1024}$/;

function quoteFamily(family: string): string {
  return GENERIC_FAMILIES.has(family) ? family : `"${family}"`;
}

function validateUrl(url: unknown, allowData: boolean, context: string): string {
  if (typeof url !== 'string' || url.length === 0 || url.length > 4096) {
    throw new ValidationError(`${context}.url must be a non-empty string.`);
  }

  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(url)?.[1]?.toLowerCase();

  if (scheme === undefined) {
    return url;
  }

  if (scheme === 'https' || scheme === 'http' || (scheme === 'data' && allowData)) {
    return url;
  }

  throw new ValidationError(`${context}.url uses an unsupported scheme "${scheme}".`);
}

function validateMetrics(metrics: unknown, context: string): FontMetrics | undefined {
  if (metrics === undefined) {
    return undefined;
  }

  if (metrics === null || typeof metrics !== 'object') {
    throw new ValidationError(`${context}.metrics must be an object.`);
  }

  const read = (key: string, min: number, max: number, optional: boolean): number | undefined => {
    const value: unknown = Reflect.get(metrics, key);

    if (value === undefined && optional) {
      return undefined;
    }

    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      throw new ValidationError(`${context}.metrics.${key} is invalid.`);
    }

    return value;
  };
  const ascent = read('ascent', 0, 4, false) ?? 0;
  const descent = read('descent', 0, 4, false) ?? 0;
  const avgAdvance = read('avgAdvance', 0.05, 4, true);
  return Object.freeze({
    ascent,
    descent,
    ...(avgAdvance === undefined ? {} : { avgAdvance }),
  });
}

export function validateFontDescriptor(
  font: unknown,
  options: FontRegisterOptions = {},
): FontDescriptor {
  if (font === null || typeof font !== 'object') {
    throw new ValidationError('Font descriptor must be an object.');
  }

  const id: unknown = Reflect.get(font, 'id');
  const family: unknown = Reflect.get(font, 'family');

  if (!isFontId(id)) {
    throw new ValidationError('Font id must be namespaced, e.g. "example.serif".');
  }

  const context = `font "${id}"`;

  if (typeof family !== 'string' || !FAMILY_NAME.test(family)) {
    throw new ValidationError(`${context}.family must be a plain family name.`);
  }

  const rawSources: unknown = Reflect.get(font, 'sources') ?? [];
  const rawFallback: unknown = Reflect.get(font, 'fallback') ?? [];

  if (!Array.isArray(rawSources) || rawSources.length > MAX_SOURCES) {
    throw new ValidationError(`${context}.sources must be an array of at most ${MAX_SOURCES}.`);
  }

  if (!Array.isArray(rawFallback) || rawFallback.length > 16) {
    throw new ValidationError(`${context}.fallback must be an array of at most 16 names.`);
  }

  const sources = rawSources.map((source: unknown, index): FontSource => {
    const sourceContext = `${context}.sources[${index}]`;

    if (source === null || typeof source !== 'object') {
      throw new ValidationError(`${sourceContext} must be an object.`);
    }

    const url = validateUrl(
      Reflect.get(source, 'url'),
      options.allowDataUrls === true,
      sourceContext,
    );
    const result: {
      url: string;
      weight?: string;
      style?: FontStyle;
      unicodeRange?: string;
    } = {
      url,
    };

    for (const key of ['weight', 'unicodeRange'] as const) {
      const value: unknown = Reflect.get(source, key);

      if (value !== undefined) {
        if (typeof value !== 'string' || !CSS_DESCRIPTOR.test(value)) {
          throw new ValidationError(`${sourceContext}.${key} is invalid.`);
        }

        result[key] = value;
      }
    }

    const style: unknown = Reflect.get(source, 'style');

    if (style !== undefined) {
      if (style !== 'normal' && style !== 'italic') {
        throw new ValidationError(`${sourceContext}.style must be "normal" or "italic".`);
      }

      result.style = style;
    }

    return Object.freeze(result);
  });
  const fallback = rawFallback.map((name: unknown) => {
    if (typeof name !== 'string' || !FAMILY_NAME.test(name)) {
      throw new ValidationError(`${context}.fallback contains an invalid family name.`);
    }

    return name;
  });
  const metrics = validateMetrics(Reflect.get(font, 'metrics'), context);
  const label: unknown = Reflect.get(font, 'label');
  const category: unknown = Reflect.get(font, 'category');

  if (
    label !== undefined &&
    (typeof label !== 'string' || label.length === 0 || label.length > 128)
  ) {
    throw new ValidationError(
      `${context}.label must be a non-empty string of at most 128 characters.`,
    );
  }

  if (category !== undefined && !FONT_CATEGORIES.includes(category as FontCategory)) {
    throw new ValidationError(`${context}.category must be one of ${FONT_CATEGORIES.join(', ')}.`);
  }

  return Object.freeze({
    id,
    family,
    ...(label === undefined ? {} : { label: label as string }),
    ...(category === undefined ? {} : { category: category as FontCategory }),
    sources: Object.freeze(sources),
    fallback: Object.freeze(fallback),
    ...(metrics === undefined ? {} : { metrics }),
  });
}

export class FontController {
  readonly api: FontsApi;
  readonly #fonts = new Map<FontId, FontDescriptor>();
  readonly #statuses = new Map<FontId, FontStatus>();
  readonly #pending = new Map<FontId, Promise<void>>();
  readonly #reportedUnknown = new Set<string>();
  #loader: FontLoader | undefined;
  #abort = { aborted: false };
  #revision = 0;

  readonly #host: EditingHost<HostEditor>;
  readonly #usedFonts: () => Iterable<FontId>;

  constructor(host: EditingHost<HostEditor>, usedFonts: () => Iterable<FontId>) {
    this.#host = host;
    this.#usedFonts = usedFonts;
    for (const font of BUILTIN_FONT_DESCRIPTORS) {
      this.#fonts.set(font.id, font);
    }

    this.api = {
      register: (font, options) => this.#register(font, options),
      unregister: (id) => this.#unregister(id),
      get: (id) => this.#fonts.get(id),
      resolve: (id) => this.#resolve(id),
      list: () => Object.freeze([...this.#fonts.values()]),
      status: (id) => this.#status(id),
      load: (ids) => this.#load(typeof ids === 'string' ? [ids] : ids),
      ready: () => this.#load([...new Set(['core.sans', ...this.#usedFonts()])]),
      used: () => Object.freeze([...new Set(this.#usedFonts())]),
      version: () => this.#revision,
      setLoader: (loader) => this.#setLoader(loader),
      css: (font) => this.#css(font),
    };
  }

  dispose(): void {
    this.#abort.aborted = true;
    this.#pending.clear();
  }

  #bump(): void {
    this.#revision += 1;
  }

  #register(input: FontDescriptor, options: FontRegisterOptions = {}): void {
    const font = validateFontDescriptor(input, options);
    const builtin = BUILTIN_FONT_DESCRIPTORS.some((entry) => entry.id === font.id);

    if (this.#fonts.has(font.id) && !builtin && options.replace !== true) {
      throw new ValidationError(`Font "${font.id}" is already registered.`);
    }

    if (!this.#fonts.has(font.id) && this.#fonts.size >= MAX_FONTS) {
      throw new ValidationError(`At most ${MAX_FONTS} fonts can be registered.`);
    }

    this.#fonts.set(font.id, font);
    this.#statuses.delete(font.id);
    this.#pending.delete(font.id);
    this.#bump();
    this.#host.emit('font.status', { id: font.id, status: 'unloaded' });
  }

  #unregister(id: FontId): boolean {
    if (BUILTIN_FONT_DESCRIPTORS.some((entry) => entry.id === id)) {
      const builtin = BUILTIN_FONT_DESCRIPTORS.find((entry) => entry.id === id);

      if (builtin !== undefined && this.#fonts.get(id) !== builtin) {
        this.#fonts.set(id, builtin);
        this.#statuses.delete(id);
        this.#bump();
        this.#host.emit('font.status', { id, status: 'unloaded' });
        return true;
      }

      return false;
    }

    const removed = this.#fonts.delete(id);

    if (removed) {
      this.#statuses.delete(id);
      this.#pending.delete(id);
      this.#bump();
      this.#host.emit('font.status', { id, status: 'unloaded' });
    }

    return removed;
  }

  #resolve(id: FontId): FontDescriptor {
    const font = this.#fonts.get(id);

    if (font !== undefined) {
      return font;
    }

    if (!this.#reportedUnknown.has(id)) {
      this.#reportedUnknown.add(id);
      this.#host.report(
        new ValidationError(`Font "${id}" is not registered; using the core.sans fallback.`),
        'fonts',
      );
    }

    return this.#fonts.get('core.sans') ?? (BUILTIN_FONT_DESCRIPTORS[0] as FontDescriptor);
  }

  #status(id: FontId): FontStatus {
    const font = this.#fonts.get(id);

    if (font === undefined) {
      return 'failed';
    }

    if ((font.sources?.length ?? 0) === 0) {
      return 'loaded';
    }

    return this.#statuses.get(id) ?? 'unloaded';
  }

  #setStatus(id: FontId, status: FontStatus): void {
    if (this.#statuses.get(id) === status) {
      return;
    }

    this.#statuses.set(id, status);
    this.#bump();
    this.#host.emit('font.status', { id, status });
  }

  #load(ids: readonly FontId[]): Promise<void> {
    const tasks: Promise<void>[] = [];

    for (const id of ids) {
      const font = this.#fonts.get(id);

      if (font === undefined || (font.sources?.length ?? 0) === 0) {
        continue;
      }

      const status = this.#status(id);

      if (status === 'loaded' || status === 'failed') {
        continue;
      }

      const existing = this.#pending.get(id);

      if (existing !== undefined) {
        tasks.push(existing);
        continue;
      }

      const loader = this.#loader;

      if (loader === undefined) {
        continue;
      }

      const signal = this.#abort;
      this.#setStatus(id, 'loading');
      const task = loader.load(font, signal).then(
        () => {
          if (!signal.aborted && this.#fonts.get(id) === font) {
            this.#setStatus(id, 'loaded');
          }
        },
        (error: unknown) => {
          if (!signal.aborted && this.#fonts.get(id) === font) {
            this.#host.report(error, `font load:${id}`);
            this.#setStatus(id, 'failed');
          }
        },
      );
      const tracked = task.finally(() => {
        if (this.#pending.get(id) === tracked) {
          this.#pending.delete(id);
        }
      });
      this.#pending.set(id, tracked);
      tasks.push(tracked);
    }

    return Promise.all(tasks).then(() => undefined);
  }

  #setLoader(loader: FontLoader | undefined): () => void {
    const previous = this.#loader;
    this.#loader = loader;
    this.#abort.aborted = true;
    this.#abort = { aborted: false };

    for (const [id, status] of this.#statuses) {
      if (status === 'loading') {
        this.#statuses.delete(id);
      }
    }

    this.#pending.clear();
    this.#bump();
    return () => {
      if (this.#loader === loader) {
        this.#setLoader(previous);
      }
    };
  }

  #css(font: { family: FontId; size: number; weight: number; style: FontStyle }): string {
    const descriptor = this.#resolve(font.family);
    const families = [descriptor.family, ...(descriptor.fallback ?? [])]
      .map(quoteFamily)
      .join(', ');
    return `${font.style === 'italic' ? 'italic ' : ''}${font.weight} ${font.size}px ${families}`;
  }
}

/** Font ids of the text and labels in `records` (without the implicit `core.sans`). */
export function usedFonts(records: Iterable<DocumentRecord>): Set<string> {
  const fonts = new Set<string>();

  for (const record of records) {
    if (record.kind !== 'element') {
      continue;
    }

    const family: unknown = record.style?.fontFamily;

    if (typeof family === 'string' && (record.type === TEXT_TYPE || record.label !== undefined)) {
      fonts.add(family);
    }
  }

  return fonts;
}
