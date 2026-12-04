import { rayOutlineIntersections, closestPointOnOutline } from '../geometry/curves.js';
import { applyMatrix, elementMatrix, invertMatrix } from '../geometry/matrix.js';
import { shapeBounds } from '../geometry/shapes.js';
import type { Box, Matrix2D, Point, Shape } from '../geometry/types.js';
import type { ElementUpdate } from '../editor.js';
import { elementCenter } from '../transform/math.js';
import type { ConnectorHooks, ElementAnchor, ElementDefinition } from '../model/elements.js';
import type { ElementId } from '../model/ids.js';
import type { ElementRecord } from '../model/types.js';
import type { Binding, BoundaryBinding, ConnectorBindings, ConnectorEnd } from './types.js';

export interface ResolvedAnchor {
  readonly id: string;
  /** World position. */
  readonly point: Point;
  /** World unit direction, when the anchor declares one. */
  readonly direction?: Point;
}

/** Read access used by binding resolution; shared by commits, previews and verification. */
export interface BindingContext {
  element(id: ElementId): ElementRecord | undefined;
  definition(element: ElementRecord): ElementDefinition | undefined;
  /** Targets whose geometry is frozen (hidden, hidden layer, not viewable). */
  frozen(element: ElementRecord): boolean;
  report(error: unknown, context: string): void;
}

function guard<Value>(context: BindingContext, label: string, run: () => Value): Value | undefined {
  try {
    return run();
  } catch (error) {
    context.report(error, label);
    return undefined;
  }
}

function normalize(vector: Point): Point | undefined {
  const length = Math.hypot(vector.x, vector.y);
  return length < 1e-9 ? undefined : { x: vector.x / length, y: vector.y / length };
}

function transformDirection(matrix: Matrix2D, origin: Point, direction: Point): Point | undefined {
  const a = applyMatrix(matrix, origin);
  const b = applyMatrix(matrix, { x: origin.x + direction.x, y: origin.y + direction.y });
  return normalize({ x: b.x - a.x, y: b.y - a.y });
}

function offset(point: Point, direction: Point | undefined, gap: number): Point {
  return direction === undefined || gap === 0
    ? point
    : { x: point.x + direction.x * gap, y: point.y + direction.y * gap };
}

export function connectorHooks(
  context: BindingContext,
  element: ElementRecord,
): ConnectorHooks | undefined {
  return context.definition(element)?.connector;
}

export function connectorBindings(
  context: BindingContext,
  element: ElementRecord,
): ConnectorBindings | undefined {
  const hooks = connectorHooks(context, element);
  return hooks === undefined
    ? undefined
    : guard(context, `connector endpoints:${element.type}`, () => hooks.endpoints(element));
}

export function connectorWorldPath(
  context: BindingContext,
  element: ElementRecord,
): Point[] | undefined {
  const hooks = connectorHooks(context, element);

  if (hooks === undefined) {
    return undefined;
  }

  const local = guard(context, `connector path:${element.type}`, () => hooks.path(element));

  if (local === undefined || local.length < 2) {
    return undefined;
  }

  const matrix = elementMatrix(element);
  return local.map((point) => applyMatrix(matrix, point));
}

export function targetShape(context: BindingContext, target: ElementRecord): Shape | undefined {
  const definition = context.definition(target);
  return definition?.geometry === undefined
    ? { kind: 'rect', x: 0, y: 0, width: target.w, height: target.h }
    : guard(context, `geometry:${target.type}`, () => definition.geometry?.shape(target));
}

export function elementAnchors(
  context: BindingContext,
  target: ElementRecord,
): readonly ResolvedAnchor[] {
  const hook = context.definition(target)?.geometry?.anchors;

  if (hook === undefined) {
    return [];
  }

  const anchors: readonly ElementAnchor[] =
    guard(context, `anchors:${target.type}`, () => hook(target)) ?? [];
  const matrix = elementMatrix(target);
  return anchors.map((anchor) => {
    const local = { x: anchor.x, y: anchor.y };
    const direction =
      anchor.direction === undefined
        ? undefined
        : transformDirection(matrix, local, anchor.direction);
    return {
      id: anchor.id,
      point: applyMatrix(matrix, local),
      ...(direction === undefined ? {} : { direction }),
    };
  });
}

/** Binding to a point in the target's local box. */
export function focusBinding(target: ElementRecord, local: Point, gap: number): BoundaryBinding {
  const unit = (value: number, size: number): number =>
    size === 0 ? 0.5 : Math.min(1, Math.max(0, value / size));
  return {
    elementId: target.id,
    mode: 'boundary',
    focus: { x: unit(local.x, target.w), y: unit(local.y, target.h) },
    gap,
  };
}

/** Binding that keeps an end at exactly this world point of the target. */
export function pointBinding(target: ElementRecord, world: Point): BoundaryBinding {
  return focusBinding(target, applyMatrix(invertMatrix(elementMatrix(target)), world), 0);
}

/** Ends on the same target keep their points; aiming both at its center would flip the arrow. */
export function pinSharedEnds(
  element: (id: ElementId) => ElementRecord | undefined,
  bindings: ConnectorBindings,
  points: readonly Point[],
): ConnectorBindings {
  const { start, end } = bindings;
  const target = start === null ? undefined : element(start.elementId);

  if (target === undefined || start?.elementId !== end?.elementId) {
    return bindings;
  }

  const pin = (binding: Binding | null, point: Point | undefined): Binding | null =>
    binding?.mode === 'element' && point !== undefined ? pointBinding(target, point) : binding;
  return { start: pin(start, points[0]), end: pin(end, points.at(-1)) };
}

/** True when the binding resolves to a point independent of the connector's other points. */
export function isFixedBinding(binding: Binding): boolean {
  return binding.mode !== 'element';
}

/** Binding as a world point; `element` mode aims from `reference`, the connector's source. */
export function resolveBindingPoint(
  context: BindingContext,
  binding: Binding,
  reference: Point,
): Point | undefined {
  const target = context.element(binding.elementId);

  if (target === undefined) {
    return undefined;
  }

  const matrix = elementMatrix(target);
  const centerLocal = { x: target.w / 2, y: target.h / 2 };
  const centerWorld = applyMatrix(matrix, centerLocal);

  if (binding.mode === 'anchor') {
    const anchor = elementAnchors(context, target).find(
      (candidate) => candidate.id === binding.anchor,
    );

    if (anchor !== undefined) {
      const direction =
        anchor.direction ??
        normalize({ x: anchor.point.x - centerWorld.x, y: anchor.point.y - centerWorld.y });
      return offset(anchor.point, direction, binding.gap);
    }

    context.report(
      new Error(`Anchor "${binding.anchor}" is missing on element "${target.id}".`),
      'bindings:anchor',
    );
  }

  const shape = targetShape(context, target);

  if (binding.mode === 'boundary') {
    const local = { x: binding.focus.x * target.w, y: binding.focus.y * target.h };
    const world = applyMatrix(matrix, local);
    let direction = normalize({ x: world.x - centerWorld.x, y: world.y - centerWorld.y });

    if (shape !== undefined && binding.gap > 0) {
      const closest = closestPointOnOutline(shape, local);
      const outward = normalize({ x: local.x - centerLocal.x, y: local.y - centerLocal.y });

      if (closest !== undefined && outward !== undefined) {
        const sign = closest.normal.x * outward.x + closest.normal.y * outward.y < 0 ? -1 : 1;
        direction =
          transformDirection(matrix, local, {
            x: closest.normal.x * sign,
            y: closest.normal.y * sign,
          }) ?? direction;
      }
    }

    return offset(world, direction, binding.gap);
  }

  const referenceLocal = applyMatrix(invertMatrix(matrix), reference);
  const direction = normalize({
    x: referenceLocal.x - centerLocal.x,
    y: referenceLocal.y - centerLocal.y,
  }) ?? { x: 1, y: 0 };
  const hits = shape === undefined ? [] : rayOutlineIntersections(shape, centerLocal, direction);
  const t = hits.length === 0 ? 0 : (hits[hits.length - 1] ?? 0);
  const local = { x: centerLocal.x + direction.x * t, y: centerLocal.y + direction.y * t };
  const world = applyMatrix(matrix, local);
  return offset(
    world,
    normalize({ x: world.x - centerWorld.x, y: world.y - centerWorld.y }),
    binding.gap,
  );
}

function bindingTarget(
  context: BindingContext,
  binding: Binding | null,
): ElementRecord | undefined {
  return binding === null ? undefined : context.element(binding.elementId);
}

/** World positions of the bound, non-frozen ends of a connector. */
export interface ResolvedConnectorEnds {
  start?: Point;
  end?: Point;
  startTarget?: Box;
  endTarget?: Box;
}

function targetBounds(context: BindingContext, binding: Binding): Box | undefined {
  const target = context.element(binding.elementId);
  const shape = target === undefined ? undefined : targetShape(context, target);
  return target === undefined || shape === undefined
    ? undefined
    : shapeBounds(shape, elementMatrix(target));
}

export function resolveConnectorEnds(
  context: BindingContext,
  connector: ElementRecord,
): ResolvedConnectorEnds | undefined {
  const bindings = connectorBindings(context, connector);
  const path = connectorWorldPath(context, connector);

  if (bindings === undefined || path === undefined) {
    return undefined;
  }

  const result: ResolvedConnectorEnds = {};
  const active = (end: ConnectorEnd): Binding | undefined => {
    const binding = bindings[end];
    const target = bindingTarget(context, binding);
    return binding !== null && target !== undefined && !context.frozen(target)
      ? binding
      : undefined;
  };
  const start = active('start');
  const end = active('end');
  const first = path[0] as Point;
  const last = path[path.length - 1] as Point;
  const fixed: { start?: Point; end?: Point } = {};

  if (start !== undefined && isFixedBinding(start)) {
    const point = resolveBindingPoint(context, start, first);

    if (point !== undefined) {
      fixed.start = point;
    }
  }

  if (end !== undefined && isFixedBinding(end)) {
    const point = resolveBindingPoint(context, end, last);

    if (point !== undefined) {
      fixed.end = point;
    }
  }

  const referenceFor = (which: ConnectorEnd): Point => {
    if (path.length > 2) {
      return (which === 'start' ? path[1] : path[path.length - 2]) as Point;
    }

    const other: ConnectorEnd = which === 'start' ? 'end' : 'start';
    const otherBinding = other === 'start' ? start : end;
    const otherFixed = fixed[other];

    if (otherFixed !== undefined) {
      return otherFixed;
    }

    if (otherBinding !== undefined) {
      const target = context.element(otherBinding.elementId);

      if (target !== undefined) {
        return elementCenter(target);
      }
    }

    return other === 'start' ? first : last;
  };

  if (start !== undefined) {
    const point = fixed.start ?? resolveBindingPoint(context, start, referenceFor('start'));
    const box = targetBounds(context, start);

    if (point !== undefined) {
      result.start = point;
    }

    if (box !== undefined) {
      result.startTarget = box;
    }
  }

  if (end !== undefined) {
    const point = fixed.end ?? resolveBindingPoint(context, end, referenceFor('end'));
    const box = targetBounds(context, end);

    if (point !== undefined) {
      result.end = point;
    }

    if (box !== undefined) {
      result.endTarget = box;
    }
  }

  return result;
}

const EPSILON = 1e-3;
const ROUTE_EPSILON = 0.02;

function near(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) < ROUTE_EPSILON && Math.abs(a.y - b.y) < ROUTE_EPSILON;
}

function close(a: Point | undefined, b: Point | undefined): boolean {
  return (
    a === undefined ||
    b === undefined ||
    (Math.abs(a.x - b.x) < EPSILON && Math.abs(a.y - b.y) < EPSILON)
  );
}

/** Update that moves a connector's bound ends onto their targets, or `undefined` if unchanged. */
export function deriveConnectorUpdate(
  context: BindingContext,
  connector: ElementRecord,
): ElementUpdate | undefined {
  const hooks = connectorHooks(context, connector);
  const resolved = resolveConnectorEnds(context, connector);
  const path = connectorWorldPath(context, connector);

  if (hooks === undefined || resolved === undefined || path === undefined) {
    return undefined;
  }

  if (guard(context, `connector routed:${connector.type}`, () => hooks.routed?.(connector))) {
    const update = guard(context, `connector withEndpoints:${connector.type}`, () =>
      hooks.withEndpoints(connector, resolved),
    );
    const next =
      update === undefined
        ? undefined
        : connectorWorldPath(context, { ...connector, ...update } as ElementRecord);
    return next !== undefined &&
      next.length === path.length &&
      next.every((point, index) => near(point, path[index] as Point))
      ? undefined
      : update;
  }

  if (resolved.start === undefined && resolved.end === undefined) {
    return undefined;
  }

  if (close(resolved.start, path[0]) && close(resolved.end, path[path.length - 1])) {
    return undefined;
  }

  return guard(context, `connector withEndpoints:${connector.type}`, () =>
    hooks.withEndpoints(connector, resolved),
  );
}

/** Update replacing one or both bindings of a connector. */
export function connectorBindingUpdate(
  context: BindingContext,
  connector: ElementRecord,
  bindings: { readonly start?: Binding | null; readonly end?: Binding | null },
): ElementUpdate | undefined {
  const hooks = connectorHooks(context, connector);
  return hooks === undefined
    ? undefined
    : guard(context, `connector withBindings:${connector.type}`, () =>
        hooks.withBindings(connector, bindings),
      );
}
