import type { Box, Point } from '../geometry/types.js';
import type { ElementUpdate } from '../editor.js';
import type { ElementId } from '../model/ids.js';
import type { ElementRecord } from '../model/types.js';

export type ResizeHandle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';
export type AlignEdge = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type DistributeAxis = 'horizontal' | 'vertical';
export type FlipAxis = 'horizontal' | 'vertical';

export interface OrientedBox {
  readonly center: Point;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly corners: readonly [Point, Point, Point, Point];
}

export interface ResizeOptions {
  readonly keepAspect?: boolean;
  readonly fromCenter?: boolean;
}

export type TransformPatches = ReadonlyMap<ElementId, ElementUpdate>;

const HANDLE_SIGNS: Readonly<Record<ResizeHandle, readonly [number, number]>> = {
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
  nw: [-1, -1],
};

export const RESIZE_HANDLES: readonly ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
export const CORNER_HANDLES: readonly ResizeHandle[] = ['nw', 'ne', 'se', 'sw'];

export function handleSigns(handle: ResizeHandle): readonly [number, number] {
  return HANDLE_SIGNS[handle];
}

export function elementCenter(element: ElementRecord): Point {
  return { x: element.x + element.w / 2, y: element.y + element.h / 2 };
}

export function rotatePoint(point: Point, origin: Point, angle: number): Point {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  return { x: origin.x + dx * cosine - dy * sine, y: origin.y + dx * sine + dy * cosine };
}

export function normalizeAngle(angle: number): number {
  const full = Math.PI * 2;
  const normalized = ((angle % full) + full) % full;
  return Math.abs(normalized - full) < 1e-12 ? 0 : normalized;
}

export function orientedBox(
  center: Point,
  width: number,
  height: number,
  rotation: number,
): OrientedBox {
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const corner = (x: number, y: number): Point =>
    rotatePoint({ x: center.x + x, y: center.y + y }, center, rotation);
  return {
    center,
    width,
    height,
    rotation,
    corners: [
      corner(-halfWidth, -halfHeight),
      corner(halfWidth, -halfHeight),
      corner(halfWidth, halfHeight),
      corner(-halfWidth, halfHeight),
    ],
  };
}

/** The same box grown by `amount` on every side (e.g. selection padding in world units). */
export function expandOrientedBox(box: OrientedBox, amount: number): OrientedBox {
  return orientedBox(box.center, box.width + amount * 2, box.height + amount * 2, box.rotation);
}

export function elementOrientedBox(element: ElementRecord): OrientedBox {
  return orientedBox(elementCenter(element), element.w, element.h, element.rotation);
}

export function boxOrientedBox(box: Box): OrientedBox {
  return orientedBox(
    { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 },
    box.maxX - box.minX,
    box.maxY - box.minY,
    0,
  );
}

export function orientedBoxContains(box: OrientedBox, point: Point, tolerance = 0): boolean {
  const local = rotatePoint(point, box.center, -box.rotation);
  return (
    Math.abs(local.x - box.center.x) <= box.width / 2 + tolerance &&
    Math.abs(local.y - box.center.y) <= box.height / 2 + tolerance
  );
}

export function handlePosition(box: OrientedBox, handle: ResizeHandle): Point {
  const [signX, signY] = HANDLE_SIGNS[handle];
  return rotatePoint(
    {
      x: box.center.x + (signX * box.width) / 2,
      y: box.center.y + (signY * box.height) / 2,
    },
    box.center,
    box.rotation,
  );
}

export function moveElements(
  elements: readonly ElementRecord[],
  delta: Point,
): Map<ElementId, ElementUpdate> {
  const patches = new Map<ElementId, ElementUpdate>();

  for (const element of elements) {
    patches.set(element.id, { x: element.x + delta.x, y: element.y + delta.y });
  }

  return patches;
}

export function lockAxis(delta: Point): Point {
  return Math.abs(delta.x) >= Math.abs(delta.y) ? { x: delta.x, y: 0 } : { x: 0, y: delta.y };
}

export function resizeElement(
  element: ElementRecord,
  handle: ResizeHandle,
  pointer: Point,
  options: ResizeOptions = {},
): ElementUpdate {
  const [signX, signY] = HANDLE_SIGNS[handle];
  const center = elementCenter(element);
  const local = rotatePoint(pointer, center, -element.rotation);
  const pointerX = local.x - center.x;
  const pointerY = local.y - center.y;
  const anchorX = options.fromCenter ? 0 : (-signX * element.w) / 2;
  const anchorY = options.fromCenter ? 0 : (-signY * element.h) / 2;
  const factor = options.fromCenter ? 2 : 1;
  let width = signX === 0 ? element.w : (pointerX - anchorX) * signX * factor;
  let height = signY === 0 ? element.h : (pointerY - anchorY) * signY * factor;

  if (options.keepAspect && element.w > 0 && element.h > 0) {
    const scaleX = width / element.w;
    const scaleY = height / element.h;

    if (signX === 0) {
      width = element.w * Math.abs(scaleY);
      height = element.h * scaleY;
    } else if (signY === 0) {
      width = element.w * scaleX;
      height = element.h * Math.abs(scaleX);
    } else {
      const scale = Math.max(Math.abs(scaleX), Math.abs(scaleY));
      width = element.w * scale * (scaleX < 0 ? -1 : 1);
      height = element.h * scale * (scaleY < 0 ? -1 : 1);
    }
  }

  const centerX = options.fromCenter || signX === 0 ? 0 : anchorX + (signX * width) / 2;
  const centerY = options.fromCenter || signY === 0 ? 0 : anchorY + (signY * height) / 2;
  const worldCenter = rotatePoint(
    { x: center.x + centerX, y: center.y + centerY },
    center,
    element.rotation,
  );
  const absoluteWidth = Math.abs(width);
  const absoluteHeight = Math.abs(height);

  return {
    x: worldCenter.x - absoluteWidth / 2,
    y: worldCenter.y - absoluteHeight / 2,
    w: absoluteWidth,
    h: absoluteHeight,
    flipX: width < 0 ? !element.flipX : element.flipX,
    flipY: height < 0 ? !element.flipY : element.flipY,
  };
}

export function scaleElements(
  elements: readonly ElementRecord[],
  bounds: Box,
  handle: ResizeHandle,
  pointer: Point,
  options: ResizeOptions = {},
): Map<ElementId, ElementUpdate> {
  const [signX, signY] = HANDLE_SIGNS[handle];
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  const center = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
  const anchor = options.fromCenter
    ? center
    : { x: center.x - (signX * width) / 2, y: center.y - (signY * height) / 2 };
  const corner = { x: center.x + (signX * width) / 2, y: center.y + (signY * height) / 2 };
  const scaleX =
    signX === 0 || corner.x === anchor.x ? 0 : (pointer.x - anchor.x) / (corner.x - anchor.x);
  const scaleY =
    signY === 0 || corner.y === anchor.y ? 0 : (pointer.y - anchor.y) / (corner.y - anchor.y);
  const scale = Math.max(0.0001, Math.max(Math.abs(scaleX), Math.abs(scaleY)));
  const patches = new Map<ElementId, ElementUpdate>();

  for (const element of elements) {
    const elementCenterPoint = elementCenter(element);
    const nextCenter = {
      x: anchor.x + (elementCenterPoint.x - anchor.x) * scale,
      y: anchor.y + (elementCenterPoint.y - anchor.y) * scale,
    };
    const nextWidth = element.w * scale;
    const nextHeight = element.h * scale;
    patches.set(element.id, {
      x: nextCenter.x - nextWidth / 2,
      y: nextCenter.y - nextHeight / 2,
      w: nextWidth,
      h: nextHeight,
    });
  }

  return patches;
}

export function snapAngle(angle: number, step: number): number {
  return Math.round(angle / step) * step;
}

export function rotateElements(
  elements: readonly ElementRecord[],
  angle: number,
  origin: Point,
): Map<ElementId, ElementUpdate> {
  const patches = new Map<ElementId, ElementUpdate>();

  for (const element of elements) {
    const center = rotatePoint(elementCenter(element), origin, angle);
    patches.set(element.id, {
      x: center.x - element.w / 2,
      y: center.y - element.h / 2,
      rotation: normalizeAngle(element.rotation + angle),
    });
  }

  return patches;
}

export function flipElements(
  elements: readonly ElementRecord[],
  axis: FlipAxis,
  bounds: Box,
): Map<ElementId, ElementUpdate> {
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  const patches = new Map<ElementId, ElementUpdate>();

  for (const element of elements) {
    const center = elementCenter(element);
    const nextCenter =
      axis === 'horizontal'
        ? { x: 2 * centerX - center.x, y: center.y }
        : { x: center.x, y: 2 * centerY - center.y };
    patches.set(element.id, {
      x: nextCenter.x - element.w / 2,
      y: nextCenter.y - element.h / 2,
      rotation: normalizeAngle(-element.rotation),
      ...(axis === 'horizontal' ? { flipX: !element.flipX } : { flipY: !element.flipY }),
    });
  }

  return patches;
}

export function alignElements(
  items: readonly { readonly element: ElementRecord; readonly bounds: Box }[],
  edge: AlignEdge,
): Map<ElementId, ElementUpdate> {
  const patches = new Map<ElementId, ElementUpdate>();

  if (items.length < 2) {
    return patches;
  }

  const minX = Math.min(...items.map((item) => item.bounds.minX));
  const minY = Math.min(...items.map((item) => item.bounds.minY));
  const maxX = Math.max(...items.map((item) => item.bounds.maxX));
  const maxY = Math.max(...items.map((item) => item.bounds.maxY));

  for (const { element, bounds } of items) {
    let dx = 0;
    let dy = 0;

    switch (edge) {
      case 'left':
        dx = minX - bounds.minX;
        break;
      case 'right':
        dx = maxX - bounds.maxX;
        break;
      case 'center':
        dx = (minX + maxX) / 2 - (bounds.minX + bounds.maxX) / 2;
        break;
      case 'top':
        dy = minY - bounds.minY;
        break;
      case 'bottom':
        dy = maxY - bounds.maxY;
        break;
      case 'middle':
        dy = (minY + maxY) / 2 - (bounds.minY + bounds.maxY) / 2;
        break;
    }

    if (dx !== 0 || dy !== 0) {
      patches.set(element.id, { x: element.x + dx, y: element.y + dy });
    }
  }

  return patches;
}

export function distributeElements(
  items: readonly { readonly element: ElementRecord; readonly bounds: Box }[],
  axis: DistributeAxis,
): Map<ElementId, ElementUpdate> {
  const patches = new Map<ElementId, ElementUpdate>();

  if (items.length < 3) {
    return patches;
  }

  const horizontal = axis === 'horizontal';
  const sorted = [...items].sort((left, right) =>
    horizontal
      ? left.bounds.minX + left.bounds.maxX - (right.bounds.minX + right.bounds.maxX)
      : left.bounds.minY + left.bounds.maxY - (right.bounds.minY + right.bounds.maxY),
  );
  const start = Math.min(
    ...sorted.map((item) => (horizontal ? item.bounds.minX : item.bounds.minY)),
  );
  const end = Math.max(...sorted.map((item) => (horizontal ? item.bounds.maxX : item.bounds.maxY)));
  const total = sorted.reduce(
    (sum, item) =>
      sum +
      (horizontal ? item.bounds.maxX - item.bounds.minX : item.bounds.maxY - item.bounds.minY),
    0,
  );
  const gap = (end - start - total) / (sorted.length - 1);
  let cursor = start;

  for (const { element, bounds } of sorted) {
    const offset = cursor - (horizontal ? bounds.minX : bounds.minY);

    if (Math.abs(offset) > 1e-9) {
      patches.set(element.id, horizontal ? { x: element.x + offset } : { y: element.y + offset });
    }

    cursor += (horizontal ? bounds.maxX - bounds.minX : bounds.maxY - bounds.minY) + gap;
  }

  return patches;
}
