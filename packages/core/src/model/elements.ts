import { object } from 'valibot';
import { ValidationError } from '../errors.js';
import { roundedPolygonSegments } from '../geometry/curves.js';
import type { AnyStandardSchema, StandardSchemaOutput } from './schema.js';
import type { ElementRecord, JsonValue } from './types.js';
import type { BoundsKind, Box, Point, Shape } from '../geometry/types.js';
import type { AnyEditor, ElementUpdate } from '../editor.js';
import type { CanvasKeyEvent, Modifiers, ToolPointerEvent } from '../input/types.js';
import type { Binding, ConnectorBindings } from '../bindings/types.js';
import type { ClipboardElementHooks } from '../clipboard/insert.js';
import {
  ROUND_CORNER_RADIUS,
  TEXT_STYLE_KEYS,
  cornerRadiusFor,
  type ElementStyle,
  type StyleKey,
} from './style.js';

export type ResizeCapability = 'free' | 'uniform' | 'none';

export interface ElementCapabilities {
  readonly select: boolean;
  readonly move: boolean;
  readonly resize: ResizeCapability;
  readonly rotate: boolean;
  readonly flip: boolean;
  readonly duplicate: boolean;
  readonly delete: boolean;
  /** Whether connectors may bind to this element. */
  readonly bindable: boolean;
}

export interface CustomHandleDragContext<Record extends ElementRecord = ElementRecord> {
  readonly element: Record;
  readonly start: Point;
  readonly current: Point;
  readonly startLocal: Point;
  readonly currentLocal: Point;
  readonly modifiers: Modifiers;
}

export interface CustomHandle<Record extends ElementRecord = ElementRecord> {
  readonly id: string;
  readonly position: Point;
  readonly cursor?: string;
  drag(context: CustomHandleDragContext<Record>): ElementUpdate | undefined;
}

export interface PointerSession {
  onPointerMove?(event: ToolPointerEvent): void;
  onPointerUp?(event: ToolPointerEvent): void;
  onCancel?(): void;
}

export interface ElementInteractionContext {
  readonly editor: AnyEditor;
}

export type InteractionResult = 'consume' | 'pass' | PointerSession | void;

export interface ElementInteractions<Record extends ElementRecord = ElementRecord> {
  onPointerDown?(
    element: Record,
    event: ToolPointerEvent,
    context: ElementInteractionContext,
  ): InteractionResult;
  onDoubleClick?(
    element: Record,
    event: ToolPointerEvent,
    context: ElementInteractionContext,
  ): 'consume' | 'pass' | void;
  onKeyDown?(
    element: Record,
    event: CanvasKeyEvent,
    context: ElementInteractionContext,
  ): 'consume' | 'pass' | void;
}

/** A named connection point in element-local space. */
export interface ElementAnchor {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  /** Outward direction used to offset bound endpoints by the binding gap. */
  readonly direction?: Point;
  /** `false` keeps other elements from snapping to it; only connectors do. */
  readonly snap?: boolean;
}

/** Declares which style keys a type supports and its type-level style defaults. */
export interface ElementStyleDeclaration {
  readonly keys: readonly StyleKey[];
  readonly defaults?: Partial<ElementStyle>;
}

/** Hooks that turn an element type into a connector that can bind at both ends. */
export interface ConnectorHooks<Record extends ElementRecord = ElementRecord> {
  endpoints(element: Record): ConnectorBindings;
  /** Path points in element-local space (at least two). */
  path(element: Record): readonly Point[];
  /** Update moving the given endpoints to world positions; targets are world bounds. */
  withEndpoints(
    element: Record,
    resolved: {
      readonly start?: Point;
      readonly end?: Point;
      readonly startTarget?: Box;
      readonly endTarget?: Box;
    },
  ): ElementUpdate;
  /** Connectors whose path derives from ends and targets, re-derived when either changes. */
  routed?(element: Record): boolean;
  /** Returns an update that replaces the given bindings. */
  withBindings(
    element: Record,
    bindings: { readonly start?: Binding | null; readonly end?: Binding | null },
  ): ElementUpdate;
}

/** Makes an element type labelable; the label is stored in the element's `label` field. */
export interface ElementLabelHooks<Record extends ElementRecord = ElementRecord> {
  /** Local-space box the label wraps into, or `'path'` to place it along the connector path. */
  textBox(element: Record): Box | 'path';
  /** Element height needed for a label of the given height; enables growth. Omit to overflow. */
  fitHeight?(element: Record, labelHeight: number): number;
}

export interface HitTestContext {
  readonly tolerance: number;
  readonly filled: boolean;
  readonly zoom: number;
  readonly selected: boolean;
}

export interface ElementGeometry<Record extends ElementRecord = ElementRecord> {
  shape(element: Record): Shape;
  bounds?(element: Record, kind: BoundsKind): Box | undefined;
  hitTest?(element: Record, local: Point, context: HitTestContext): boolean;
  visualPadding?(element: Record): number;
  filled?(element: Record): boolean;
  anchors?(element: Record): readonly ElementAnchor[];
}

export type JsonSchemaOutput<Schema extends AnyStandardSchema> =
  StandardSchemaOutput<Schema> extends JsonValue ? StandardSchemaOutput<Schema> : JsonValue;

export interface ElementDefinition<
  Type extends string = string,
  Schema extends AnyStandardSchema = AnyStandardSchema,
> {
  readonly type: Type;
  readonly version: number;
  readonly schema: Schema;
  readonly defaults: () => StandardSchemaOutput<Schema>;
  readonly migrations?: Readonly<Record<number, (props: unknown) => unknown>>;
  readonly geometry?: ElementGeometry<ElementRecord<Type, JsonSchemaOutput<Schema>>>;
  capabilities?(
    element: ElementRecord<Type, JsonSchemaOutput<Schema>>,
  ): Partial<ElementCapabilities>;
  handles?(
    element: ElementRecord<Type, JsonSchemaOutput<Schema>>,
  ): readonly CustomHandle<ElementRecord<Type, JsonSchemaOutput<Schema>>>[];
  readonly interactions?: ElementInteractions<ElementRecord<Type, JsonSchemaOutput<Schema>>>;
  readonly style?: ElementStyleDeclaration;
  readonly connector?: ConnectorHooks<ElementRecord<Type, JsonSchemaOutput<Schema>>>;
  readonly label?: ElementLabelHooks<ElementRecord<Type, JsonSchemaOutput<Schema>>>;
  /** Extra snap points in element-local space (e.g. a token's footprint corners). */
  snapTargets?(
    element: ElementRecord<Type, JsonSchemaOutput<Schema>>,
  ): readonly { readonly point: Point; readonly kind: string; readonly label?: string }[];
  /** Clipboard participation: sanitize on copy, adjust or skip on paste. */
  readonly clipboard?: ClipboardElementHooks;
  /** Managed asset ids this element references (loading, reference tracking, export). */
  assets?(element: ElementRecord<Type, JsonSchemaOutput<Schema>>): readonly string[];
  /** Name and icon id for panels, menus and accessibility. */
  describe?(element: ElementRecord<Type, JsonSchemaOutput<Schema>>): ElementDescriptionHint;
}

export interface ElementDescriptionHint {
  readonly label?: string;
  /** Icon id resolved by the UI (e.g. `'rectangle'`, `'token'`). */
  readonly icon?: string;
}

export interface ElementDescription {
  readonly label: string;
  readonly icon: string;
}

const BUILTIN_DESCRIPTIONS: Readonly<Record<string, ElementDescription>> = {
  'core.rectangle': { label: 'Rectangle', icon: 'rectangle' },
  'core.ellipse': { label: 'Ellipse', icon: 'ellipse' },
  'core.diamond': { label: 'Diamond', icon: 'diamond' },
  'core.line': { label: 'Line', icon: 'line' },
  'core.arrow': { label: 'Arrow', icon: 'arrow' },
  'core.freedraw': { label: 'Drawing', icon: 'freedraw' },
  'core.text': { label: 'Text', icon: 'text' },
  'core.image': { label: 'Image', icon: 'image' },
  'core.frame': { label: 'Frame', icon: 'frame' },
};

function typeLabel(type: string): string {
  const last = type.split('.').at(-1) ?? type;
  const words = last.replace(/[-_]+/g, ' ').trim();
  return words.length === 0 ? type : words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Display name and icon: `name`, then `describe`, then a built-in label, then the type.
 * A throwing `describe` is passed to `report` and skipped.
 */
export function describeElement(
  element: ElementRecord,
  definition: ElementDefinition | undefined,
  report?: (error: unknown) => void,
): ElementDescription {
  let hint: ElementDescriptionHint = {};

  try {
    hint = definition?.describe?.(element) ?? {};
  } catch (error) {
    report?.(error);
  }

  const builtin = BUILTIN_DESCRIPTIONS[element.type];
  const text =
    element.type === 'core.text' && element.props !== null && typeof element.props === 'object'
      ? String(Reflect.get(element.props, 'text') ?? '')
          .split('\n')[0]
          ?.trim()
          .slice(0, 60)
      : undefined;
  const name =
    typeof element.name === 'string' && element.name.trim() !== '' ? element.name : undefined;
  return {
    label:
      name ??
      hint.label ??
      (text === undefined || text === '' ? undefined : text) ??
      builtin?.label ??
      typeLabel(element.type),
    icon: hint.icon ?? builtin?.icon ?? (definition === undefined ? 'unknown' : 'element'),
  };
}

export const DEFAULT_CAPABILITIES: ElementCapabilities = Object.freeze({
  select: true,
  move: true,
  resize: 'free',
  rotate: true,
  flip: true,
  duplicate: true,
  delete: true,
  bindable: true,
});

export const UNKNOWN_ELEMENT_CAPABILITIES: ElementCapabilities = Object.freeze({
  select: true,
  move: true,
  resize: 'none',
  rotate: false,
  flip: false,
  duplicate: true,
  delete: true,
  bindable: false,
});

export function defineElement<const Type extends string, Schema extends AnyStandardSchema>(
  definition: ElementDefinition<Type, Schema>,
): ElementDefinition<Type, Schema> {
  if (definition.type.length === 0 || definition.type.length > 256) {
    throw new ValidationError('Element type must be a non-empty string of at most 256 characters.');
  }

  if (!Number.isInteger(definition.version) || definition.version < 1) {
    throw new ValidationError(`Element type "${definition.type}" has an invalid version.`);
  }

  return Object.freeze({ ...definition });
}

const SHAPE_STYLE_KEYS: readonly StyleKey[] = [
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
  'roughness',
  'seed',
  ...TEXT_STYLE_KEYS,
];

/** Type-level defaults that center labels inside shapes and on connectors. */
export const LABEL_STYLE_DEFAULTS: Partial<ElementStyle> = Object.freeze({
  textAlign: 'center',
  verticalAlign: 'middle',
});

/** Rectangles and diamonds start with round edges, like in Excalidraw. */
const ROUNDED_SHAPE_DEFAULTS: Partial<ElementStyle> = Object.freeze({
  ...LABEL_STYLE_DEFAULTS,
  cornerRadius: ROUND_CORNER_RADIUS,
});

export const LABEL_PADDING = 8;

function insetBox(
  element: Pick<ElementRecord, 'w' | 'h'>,
  widthRatio: number,
  heightRatio: number,
): Box {
  const width = Math.max(0, element.w * widthRatio - LABEL_PADDING * 2);
  const height = Math.max(0, element.h * heightRatio - LABEL_PADDING * 2);
  const minX = (element.w - width) / 2;
  const minY = (element.h - height) / 2;
  return { minX, minY, maxX: minX + width, maxY: minY + height };
}

/** Label hooks for box-like shapes whose text box is a centered fraction of the element box. */
export function boxLabelHooks(widthRatio: number, heightRatio: number): ElementLabelHooks {
  return {
    textBox: (element) => insetBox(element, widthRatio, heightRatio),
    fitHeight: (_element, labelHeight) => (labelHeight + LABEL_PADDING * 2) / heightRatio,
  };
}

/** Compass anchors (`n`, `e`, `s`, `w`, `center`) of an element box in local space. */
export function compassAnchors(element: Pick<ElementRecord, 'w' | 'h'>): readonly ElementAnchor[] {
  const { w, h } = element;
  return [
    { id: 'n', x: w / 2, y: 0, direction: { x: 0, y: -1 } },
    { id: 'e', x: w, y: h / 2, direction: { x: 1, y: 0 } },
    { id: 's', x: w / 2, y: h, direction: { x: 0, y: 1 } },
    { id: 'w', x: 0, y: h / 2, direction: { x: -1, y: 0 } },
    { id: 'center', x: w / 2, y: h / 2 },
  ];
}

/** Compass anchors plus the corners (`nw`, `ne`, `se`, `sw`), which follow rounded outlines. */
function rectangleAnchors(element: ElementRecord): readonly ElementAnchor[] {
  const { w, h } = element;
  const inset = cornerRadiusFor(element, Math.min(w, h)) * (1 - Math.SQRT1_2);
  return [
    ...compassAnchors(element),
    { id: 'nw', x: inset, y: inset, direction: { x: -1, y: -1 }, snap: false },
    { id: 'ne', x: w - inset, y: inset, direction: { x: 1, y: -1 }, snap: false },
    { id: 'se', x: w - inset, y: h - inset, direction: { x: 1, y: 1 }, snap: false },
    { id: 'sw', x: inset, y: h - inset, direction: { x: -1, y: 1 }, snap: false },
  ];
}

export const rectangleElement = defineElement({
  type: 'core.rectangle',
  version: 1,
  schema: object({}),
  defaults: () => ({}),
  geometry: {
    shape: (element) => {
      const radius = cornerRadiusFor(element, Math.min(element.w, element.h));
      return {
        kind: 'rect',
        x: 0,
        y: 0,
        width: element.w,
        height: element.h,
        ...(radius > 0 ? { cornerRadius: radius } : {}),
      };
    },
    anchors: rectangleAnchors,
  },
  style: { keys: [...SHAPE_STYLE_KEYS, 'cornerRadius'], defaults: ROUNDED_SHAPE_DEFAULTS },
  label: boxLabelHooks(1, 1),
});

export const ellipseElement = defineElement({
  type: 'core.ellipse',
  version: 1,
  schema: object({}),
  defaults: () => ({}),
  geometry: {
    shape: (element) => ({
      kind: 'ellipse',
      cx: element.w / 2,
      cy: element.h / 2,
      rx: element.w / 2,
      ry: element.h / 2,
    }),
    anchors: compassAnchors,
  },
  style: { keys: SHAPE_STYLE_KEYS, defaults: LABEL_STYLE_DEFAULTS },
  label: boxLabelHooks(Math.SQRT1_2, Math.SQRT1_2),
});

export const diamondElement = defineElement({
  type: 'core.diamond',
  version: 1,
  schema: object({}),
  defaults: () => ({}),
  geometry: {
    shape: (element): Shape => {
      const points = [
        { x: element.w / 2, y: 0 },
        { x: element.w, y: element.h / 2 },
        { x: element.w / 2, y: element.h },
        { x: 0, y: element.h / 2 },
      ];
      // Excalidraw sizes diamond corners from the half width and height.
      const radius = cornerRadiusFor(element, Math.min(element.w, element.h) / 2);
      return radius > 0
        ? { kind: 'path', segments: roundedPolygonSegments(points, radius) }
        : { kind: 'polygon', points };
    },
    anchors: compassAnchors,
  },
  style: { keys: [...SHAPE_STYLE_KEYS, 'cornerRadius'], defaults: ROUNDED_SHAPE_DEFAULTS },
  label: boxLabelHooks(0.5, 0.5),
});
