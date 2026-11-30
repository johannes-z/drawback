import { ValidationError } from '../errors.js';
import { roundedPolygonSegments } from '../geometry/curves.js';
import type { Shape } from '../geometry/types.js';
import type { ElementRecord } from '../model/types.js';

export type BuiltinMask = 'rect' | 'ellipse' | 'diamond';
/** Built-in mask or a namespaced mask id registered with `defineMask`. */
export type MaskId = BuiltinMask | (string & {});

export interface MaskDefinition {
  readonly id: MaskId;
  /** Mask outline in element-local space for an element of size `width` × `height`. */
  shape(width: number, height: number, element: ElementRecord): Shape;
}

const NAMESPACED_ID = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/;

export function isMaskId(value: unknown): value is MaskId {
  return (
    value === 'rect' ||
    value === 'ellipse' ||
    value === 'diamond' ||
    (typeof value === 'string' && value.length <= 128 && NAMESPACED_ID.test(value))
  );
}

export function defineMask(
  id: string,
  definition: {
    shape(width: number, height: number, element: ElementRecord): Shape;
  },
): MaskDefinition {
  if (!NAMESPACED_ID.test(id)) {
    throw new ValidationError(`Mask id "${id}" must be namespaced, e.g. "app.hexagon".`);
  }

  return Object.freeze({ id, shape: definition.shape });
}

function cornerRadius(element: ElementRecord, width: number, height: number): number {
  const value: unknown = element.style?.cornerRadius;
  const radius = typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
  return Math.min(radius, width / 2, height / 2);
}

export const builtinMasks: readonly MaskDefinition[] = Object.freeze([
  Object.freeze({
    id: 'rect',
    shape: (width: number, height: number, element: ElementRecord): Shape => {
      const radius = cornerRadius(element, width, height);
      return {
        kind: 'rect',
        x: 0,
        y: 0,
        width,
        height,
        ...(radius > 0 ? { cornerRadius: radius } : {}),
      };
    },
  }),
  Object.freeze({
    id: 'ellipse',
    shape: (width: number, height: number): Shape => ({
      kind: 'ellipse',
      cx: width / 2,
      cy: height / 2,
      rx: width / 2,
      ry: height / 2,
    }),
  }),
  Object.freeze({
    id: 'diamond',
    shape: (width: number, height: number, element: ElementRecord): Shape => {
      const points = [
        { x: width / 2, y: 0 },
        { x: width, y: height / 2 },
        { x: width / 2, y: height },
        { x: 0, y: height / 2 },
      ];
      const radius = cornerRadius(element, width, height);
      return radius > 0
        ? { kind: 'path', segments: roundedPolygonSegments(points, radius) }
        : { kind: 'polygon', points };
    },
  }),
]);

/** Per-editor mask registry; unknown ids fall back to `rect` and are reported once. */
export class MaskRegistry {
  readonly #masks = new Map<string, MaskDefinition>();
  readonly #reported = new Set<string>();

  readonly #report: (error: unknown, context: string) => void = () => undefined;

  constructor(
    masks: readonly MaskDefinition[] = [],
    report: (error: unknown, context: string) => void = () => undefined,
  ) {
    this.#report = report;
    for (const mask of builtinMasks) {
      this.#masks.set(mask.id, mask);
    }

    for (const mask of masks) {
      this.register(mask);
    }
  }

  register(mask: MaskDefinition, options: { readonly replace?: boolean } = {}): void {
    if (builtinMasks.some((entry) => entry.id === mask.id)) {
      throw new ValidationError(`Mask "${mask.id}" is built in and cannot be replaced.`);
    }

    if (!isMaskId(mask.id)) {
      throw new ValidationError(`Mask id "${mask.id}" must be namespaced.`);
    }

    if (this.#masks.has(mask.id) && options.replace !== true) {
      throw new ValidationError(`Mask "${mask.id}" is already registered.`);
    }

    this.#masks.set(mask.id, mask);
  }

  has(id: string): boolean {
    return this.#masks.has(id);
  }

  list(): readonly MaskId[] {
    return [...this.#masks.keys()];
  }

  shape(id: string | undefined, element: ElementRecord): Shape {
    const mask = this.#masks.get(id ?? 'rect');
    const fallback = this.#masks.get('rect') as MaskDefinition;

    if (mask === undefined && id !== undefined && !this.#reported.has(id)) {
      this.#reported.add(id);
      this.#report(new ValidationError(`Mask "${id}" is not registered; using "rect".`), 'masks');
    }

    try {
      return (mask ?? fallback).shape(element.w, element.h, element);
    } catch (error) {
      this.#report(error, `mask:${id ?? 'rect'}`);
      return fallback.shape(element.w, element.h, element);
    }
  }
}
