import { ValidationError } from '../errors.js';
import type { ElementRecord, JsonObject, JsonValue } from './types.js';

export type StrokeStyle = 'solid' | 'dashed' | 'dotted';
export type LineCap = 'butt' | 'round' | 'square';
export type LineJoin = 'miter' | 'round' | 'bevel';
export type BuiltinFillStyle = 'none' | 'solid' | 'hachure' | 'cross-hatch';
/** Built-in fill style or a namespaced pattern id registered by the renderer. */
export type FillStyle = BuiltinFillStyle | (string & {});
export type BuiltinArrowhead =
  | 'none'
  | 'arrow'
  | 'triangle'
  | 'triangle-outline'
  | 'circle'
  | 'circle-outline'
  | 'diamond'
  | 'diamond-outline'
  | 'bar';
/** Built-in arrowhead or a namespaced arrowhead id registered by the renderer. */
export type Arrowhead = BuiltinArrowhead | (string & {});
/** Built-in font id or a namespaced font id registered with `editor.fonts`. */
export type FontId = 'core.sans' | 'core.hand' | 'core.mono' | (string & {});
export type FontStyle = 'normal' | 'italic';
export type TextAlign = 'left' | 'center' | 'right';
export type VerticalAlign = 'top' | 'middle' | 'bottom';

export interface ElementStyle {
  readonly strokeColor: string;
  readonly strokeWidth: number;
  readonly strokeStyle: StrokeStyle;
  readonly lineCap: LineCap;
  readonly lineJoin: LineJoin;
  readonly fillColor: string;
  readonly fillStyle: FillStyle;
  /** Hachure line width; `0` derives it from the stroke width. */
  readonly fillWeight: number;
  /** Distance between hachure lines; `0` derives it from the stroke width. */
  readonly hachureGap: number;
  /** Hachure angle in degrees. */
  readonly hachureAngle: number;
  readonly cornerRadius: number;
  readonly startArrowhead: Arrowhead;
  readonly endArrowhead: Arrowhead;
  /** Stored for hand-drawn rendering; M6 renders clean geometry. */
  readonly roughness: number;
  readonly seed: number;
  readonly fontFamily: FontId;
  /** Font size in world units. */
  readonly fontSize: number;
  readonly fontWeight: number;
  readonly fontStyle: FontStyle;
  readonly textColor: string;
  readonly textAlign: TextAlign;
  readonly verticalAlign: VerticalAlign;
  /** Line height as a multiple of the font size. */
  readonly lineHeight: number;
}

export type StyleKey = keyof ElementStyle;
export type ElementStyleDefaults = Partial<ElementStyle>;

/** A style patch: known keys, namespaced extension keys, `null` resets a key. */
export type StylePatch = {
  readonly [Key in StyleKey]?: ElementStyle[Key] | null;
} & {
  readonly [key: `${string}.${string}`]: JsonValue | null;
};

export const STYLE_KEYS: readonly StyleKey[] = Object.freeze([
  'strokeColor',
  'strokeWidth',
  'strokeStyle',
  'lineCap',
  'lineJoin',
  'fillColor',
  'fillStyle',
  'fillWeight',
  'hachureGap',
  'hachureAngle',
  'cornerRadius',
  'startArrowhead',
  'endArrowhead',
  'roughness',
  'seed',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'textColor',
  'textAlign',
  'verticalAlign',
  'lineHeight',
]);

export const TEXT_STYLE_KEYS: readonly StyleKey[] = Object.freeze([
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'textColor',
  'textAlign',
  'verticalAlign',
  'lineHeight',
]);

/** Keys honored by elements that do not declare `style` (M2 tolerant behavior). */
export const LEGACY_STYLE_KEYS: readonly StyleKey[] = Object.freeze([
  'strokeColor',
  'strokeWidth',
  'strokeStyle',
  'fillColor',
  'fillStyle',
]);

export const BUILTIN_ARROWHEADS: readonly BuiltinArrowhead[] = Object.freeze([
  'none',
  'arrow',
  'triangle',
  'triangle-outline',
  'circle',
  'circle-outline',
  'diamond',
  'diamond-outline',
  'bar',
]);

export const BUILTIN_FILL_STYLES: readonly BuiltinFillStyle[] = Object.freeze([
  'none',
  'solid',
  'hachure',
  'cross-hatch',
]);

export const DEFAULT_ELEMENT_STYLE: ElementStyle = Object.freeze({
  strokeColor: '#1b1b1f',
  strokeWidth: 2,
  strokeStyle: 'solid',
  lineCap: 'butt',
  lineJoin: 'miter',
  fillColor: '#ffffff',
  fillStyle: 'none',
  fillWeight: 0,
  hachureGap: 0,
  hachureAngle: -45,
  cornerRadius: 0,
  startArrowhead: 'none',
  endArrowhead: 'none',
  roughness: 1,
  seed: 0,
  fontFamily: 'core.sans',
  fontSize: 20,
  fontWeight: 400,
  fontStyle: 'normal',
  textColor: '#1e1e1e',
  textAlign: 'left',
  verticalAlign: 'top',
  lineHeight: 1.25,
});

/** `cornerRadius` of "round" edges: Excalidraw's adaptive radius stops growing at 32. */
export const ROUND_CORNER_RADIUS = 32;
/** Share of the shorter side a rounded corner may take, as in Excalidraw. */
const CORNER_RADIUS_SHARE = 0.25;

/**
 * The corner radius drawn for an element whose shorter side is `side`. `cornerRadius` is the
 * largest radius: smaller shapes get a quarter of `side`, like Excalidraw's rounded corners.
 */
export function cornerRadiusFor(element: Pick<ElementRecord, 'style'>, side: number): number {
  const value: unknown = element.style?.cornerRadius;
  const radius = typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
  return Math.min(radius, Math.max(0, side) * CORNER_RADIUS_SHARE);
}

export const MAX_STYLE_BYTES = 4096;
const MAX_COLOR_LENGTH = 64;
const NAMESPACED_ID = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/;
const NAMESPACED_KEY = /^[a-zA-Z][a-zA-Z0-9-]*(?:\.[a-zA-Z0-9-]+)+$/;
const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTION_COLOR = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^;{}()]*\)$/i;
const NAMED_COLOR = /^[a-z]+$/i;
const KNOWN_KEYS = new Set<string>(STYLE_KEYS);

export function isStyleKey(key: string): key is StyleKey {
  return KNOWN_KEYS.has(key);
}

export function isNamespacedStyleKey(key: string): boolean {
  return NAMESPACED_KEY.test(key);
}

export function isColor(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_COLOR_LENGTH &&
    (HEX_COLOR.test(value) || FUNCTION_COLOR.test(value) || NAMED_COLOR.test(value))
  );
}

function isNumberIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isOneOf<Value extends string>(values: readonly Value[], value: unknown): value is Value {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

const VALIDATORS: { readonly [Key in StyleKey]: (value: unknown) => boolean } = {
  strokeColor: isColor,
  strokeWidth: (value) => isNumberIn(value, 0, 256),
  strokeStyle: (value) => isOneOf(['solid', 'dashed', 'dotted'], value),
  lineCap: (value) => isOneOf(['butt', 'round', 'square'], value),
  lineJoin: (value) => isOneOf(['miter', 'round', 'bevel'], value),
  fillColor: isColor,
  fillStyle: (value) =>
    isOneOf(BUILTIN_FILL_STYLES, value) || (typeof value === 'string' && NAMESPACED_ID.test(value)),
  fillWeight: (value) => isNumberIn(value, 0, 64),
  hachureGap: (value) => isNumberIn(value, 0, 256),
  hachureAngle: (value) => isNumberIn(value, -360, 360),
  cornerRadius: (value) => isNumberIn(value, 0, 1_000_000),
  startArrowhead: isArrowhead,
  endArrowhead: isArrowhead,
  roughness: (value) => isNumberIn(value, 0, 4),
  seed: (value) => Number.isInteger(value) && isNumberIn(value, 0, 0xffff_ffff),
  fontFamily: isFontId,
  fontSize: (value) => isNumberIn(value, 1, 1000),
  fontWeight: (value) =>
    Number.isInteger(value) && isNumberIn(value, 100, 900) && (value as number) % 100 === 0,
  fontStyle: (value) => isOneOf(['normal', 'italic'], value),
  textColor: isColor,
  textAlign: (value) => isOneOf(['left', 'center', 'right'], value),
  verticalAlign: (value) => isOneOf(['top', 'middle', 'bottom'], value),
  lineHeight: (value) => isNumberIn(value, 0.5, 5),
};

/** Font ids are namespaced (`core.sans`, `example.serif`). */
export function isFontId(value: unknown): value is FontId {
  return typeof value === 'string' && value.length <= 128 && NAMESPACED_ID.test(value);
}

function isArrowhead(value: unknown): boolean {
  return (
    isOneOf(BUILTIN_ARROWHEADS, value) || (typeof value === 'string' && NAMESPACED_ID.test(value))
  );
}

export function isValidStyleValue<Key extends StyleKey>(
  key: Key,
  value: unknown,
): value is ElementStyle[Key] {
  return VALIDATORS[key](value);
}

export interface StyleValidationOptions {
  /** Preserve unknown non-namespaced keys instead of rejecting them (document load). */
  readonly allowUnknown?: boolean;
}

/** Strictly validates a stored element style. Returns unknown non-namespaced keys. */
export function validateStyle(
  style: JsonObject,
  context: string,
  options: StyleValidationOptions = {},
): readonly string[] {
  const unknown: string[] = [];

  for (const [key, value] of Object.entries(style)) {
    if (isStyleKey(key)) {
      if (!VALIDATORS[key](value)) {
        throw new ValidationError(`${context}.style.${key} has an invalid value.`);
      }

      continue;
    }

    if (isNamespacedStyleKey(key)) {
      continue;
    }

    if (options.allowUnknown !== true) {
      throw new ValidationError(
        `${context}.style.${key} is not a known style key; extension keys must be namespaced.`,
      );
    }

    unknown.push(key);
  }

  if (JSON.stringify(style).length > MAX_STYLE_BYTES) {
    throw new ValidationError(`${context}.style exceeds ${MAX_STYLE_BYTES} bytes.`);
  }

  return unknown;
}

/** Validates partial defaults; extension keys are not allowed in defaults. */
export function validateStyleDefaults(defaults: unknown, context: string): ElementStyleDefaults {
  if (defaults === null || typeof defaults !== 'object' || Array.isArray(defaults)) {
    throw new ValidationError(`${context} must be an object.`);
  }

  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(defaults)) {
    if (value === undefined) {
      continue;
    }

    if (!isStyleKey(key)) {
      throw new ValidationError(`${context}.${key} is not a known style key.`);
    }

    if (!VALIDATORS[key](value)) {
      throw new ValidationError(`${context}.${key} has an invalid value.`);
    }

    result[key] = value;
  }

  return Object.freeze(result) as ElementStyleDefaults;
}

function pickValid(source: unknown, key: StyleKey): unknown {
  if (source === null || typeof source !== 'object') {
    return undefined;
  }

  const value: unknown = Reflect.get(source, key);
  return VALIDATORS[key](value) ? value : undefined;
}

/** Merges a defaults chain (lowest precedence first) over the built-in defaults. */
export function mergeStyleDefaults(
  ...levels: readonly (ElementStyleDefaults | undefined)[]
): ElementStyle {
  const result: Record<string, unknown> = { ...DEFAULT_ELEMENT_STYLE };

  for (const level of levels) {
    for (const key of STYLE_KEYS) {
      const value = pickValid(level, key);

      if (value !== undefined) {
        result[key] = value;
      }
    }
  }

  return Object.freeze(result) as unknown as ElementStyle;
}

/** Valid stored values, then `defaults`, then {@link DEFAULT_ELEMENT_STYLE}. */
const NO_DEFAULTS: ElementStyleDefaults = Object.freeze({});
const NO_STYLE = Object.freeze({});
/** Resolved styles by defaults object, then style object; both are immutable in practice. */
const resolvedStyles = new WeakMap<
  object,
  { readonly base: ElementStyle; readonly byStyle: WeakMap<object, ElementStyle> }
>();

/** Full style over `defaults`, cached per (defaults, style) pair and frozen: never mutate. */
export function resolveStyle(
  element: Pick<ElementRecord, 'style'>,
  defaults: ElementStyleDefaults = NO_DEFAULTS,
): ElementStyle {
  const styleKey: object = element.style ?? NO_STYLE;
  let cache = resolvedStyles.get(defaults);

  if (cache === undefined) {
    cache = { base: mergeStyleDefaults(defaults), byStyle: new WeakMap() };
    resolvedStyles.set(defaults, cache);
  }

  let resolved = cache.byStyle.get(styleKey);

  if (resolved === undefined) {
    resolved = computeStyle(element.style, cache.base);
    cache.byStyle.set(styleKey, resolved);
  }

  return resolved;
}

function computeStyle(style: ElementRecord['style'], base: ElementStyle): ElementStyle {
  if (style === undefined) {
    return base;
  }

  const result: Record<string, unknown> = { ...base };

  for (const key of Object.keys(style)) {
    const value = isStyleKey(key) ? pickValid(style, key) : undefined;

    if (value !== undefined) {
      result[key] = value;
    }
  }

  return Object.freeze(result) as unknown as ElementStyle;
}

export function randomStyleSeed(): number {
  return Math.floor(Math.random() * 0x1_0000_0000) >>> 0;
}
