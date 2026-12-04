import {
  finite,
  literal,
  maxLength,
  maxValue,
  minLength,
  minValue,
  nullable,
  number,
  object,
  pipe,
  string,
  transform,
  variant,
} from 'valibot';
import { asElementId, type ElementId } from '../model/ids.js';

export type BindingMode = 'element' | 'boundary' | 'anchor';

/** Aim at the target center and clip to its outline. */
export interface ElementBinding {
  readonly elementId: ElementId;
  readonly mode: 'element';
  readonly gap: number;
}

/** A fixed point on or inside the target, normalized to the target's local box (0–1). */
export interface BoundaryBinding {
  readonly elementId: ElementId;
  readonly mode: 'boundary';
  readonly focus: { readonly x: number; readonly y: number };
  readonly gap: number;
}

/** A named connection point exposed by the target's `geometry.anchors` hook. */
export interface AnchorBinding {
  readonly elementId: ElementId;
  readonly mode: 'anchor';
  readonly anchor: string;
  readonly gap: number;
}

export type Binding = ElementBinding | BoundaryBinding | AnchorBinding;
export type ConnectorEnd = 'start' | 'end';

export interface ConnectorBindings {
  readonly start: Binding | null;
  readonly end: Binding | null;
}

export const MAX_BINDING_GAP = 1_000;

const elementIdSchema = pipe(string(), minLength(1), maxLength(256), transform(asElementId));
const gapSchema = pipe(number(), finite(), minValue(0), maxValue(MAX_BINDING_GAP));
const unitSchema = pipe(number(), finite(), minValue(0), maxValue(1));

export const bindingSchema = nullable(
  variant('mode', [
    object({ elementId: elementIdSchema, mode: literal('element'), gap: gapSchema }),
    object({
      elementId: elementIdSchema,
      mode: literal('boundary'),
      focus: object({ x: unitSchema, y: unitSchema }),
      gap: gapSchema,
    }),
    object({
      elementId: elementIdSchema,
      mode: literal('anchor'),
      anchor: pipe(string(), minLength(1), maxLength(128)),
      gap: gapSchema,
    }),
  ]),
);

export const connectorEndSchema = object({ binding: bindingSchema });
