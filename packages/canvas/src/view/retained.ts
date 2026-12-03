import type { Box, ElementRecord, ViewportState } from '@drawback/core';

/** Rectangle in device pixels. */
export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** How a painted frame maps onto the canvas for the next camera, in device pixels. */
export interface FrameShift {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

/** Zoom range within which a scaled frame stands in for a redrawn one. */
const MIN_SCALE = 0.7;
const MAX_SCALE = 2;

/** Moves the frame painted for `from` to `to`; `undefined` when it must be drawn anew. */
export function shiftFrame(
  from: ViewportState,
  to: ViewportState,
  pixelRatio: number,
  size: { readonly width: number; readonly height: number },
): FrameShift | undefined {
  const scale = to.zoom / from.zoom;

  if (scale < MIN_SCALE || scale > MAX_SCALE) {
    return undefined;
  }

  const x = (from.x - to.x) * to.zoom * pixelRatio;
  const y = (from.y - to.y) * to.zoom * pixelRatio;
  // Whole pixels keep an unscaled frame sharp.
  const shift = scale === 1 ? { scale, x: Math.round(x), y: Math.round(y) } : { scale, x, y };
  const visible =
    shift.x < size.width &&
    shift.y < size.height &&
    shift.x + size.width * scale > 0 &&
    shift.y + size.height * scale > 0;
  return visible ? shift : undefined;
}

/** The parts of the canvas that a shifted frame does not cover. */
export function exposedRects(
  shift: FrameShift,
  size: { readonly width: number; readonly height: number },
): readonly PixelRect[] {
  const { width, height } = size;
  // A scaled frame's edge pixels are blended with nothing; redraw them too.
  const edge = shift.scale === 1 ? 0 : 1;
  const left = Math.min(width, Math.max(0, Math.ceil(shift.x) + (shift.x > 0 ? edge : 0)));
  const top = Math.min(height, Math.max(0, Math.ceil(shift.y) + (shift.y > 0 ? edge : 0)));
  const frameRight = shift.x + width * shift.scale;
  const frameBottom = shift.y + height * shift.scale;
  const right = Math.max(
    0,
    Math.min(width, Math.floor(frameRight) - (frameRight < width ? edge : 0)),
  );
  const bottom = Math.max(
    0,
    Math.min(height, Math.floor(frameBottom) - (frameBottom < height ? edge : 0)),
  );
  return [
    { x: 0, y: 0, width, height: top },
    { x: 0, y: bottom, width, height: height - bottom },
    { x: 0, y: top, width: left, height: bottom - top },
    { x: right, y: top, width: width - right, height: bottom - top },
  ].filter((rect) => rect.width > 0 && rect.height > 0);
}

/** The canvas pixels `box` covers for `camera`; `undefined` when it is off screen. */
export function boxToPixels(
  box: Box,
  camera: ViewportState,
  pixelRatio: number,
  size: { readonly width: number; readonly height: number },
): PixelRect | undefined {
  const scale = camera.zoom * pixelRatio;
  const x = Math.max(0, Math.floor((box.minX - camera.x) * scale));
  const y = Math.max(0, Math.floor((box.minY - camera.y) * scale));
  const right = Math.min(size.width, Math.ceil((box.maxX - camera.x) * scale));
  const bottom = Math.min(size.height, Math.ceil((box.maxY - camera.y) * scale));
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : undefined;
}

export function pixelsToBox(rect: PixelRect, camera: ViewportState, pixelRatio: number): Box {
  const scale = camera.zoom * pixelRatio;
  return {
    minX: camera.x + rect.x / scale,
    minY: camera.y + rect.y / scale,
    maxX: camera.x + (rect.x + rect.width) / scale,
    maxY: camera.y + (rect.y + rect.height) / scale,
  };
}

/**
 * World units an element may draw beyond its visual bounds: sketchy outlines overshoot with their
 * size, custom renderers and frame names by up to `margin` screen pixels.
 */
export function inkMargin(element: ElementRecord, zoom: number, margin: number): number {
  const roughness = element.style?.roughness;
  const sketchy =
    (typeof roughness === 'number' ? roughness : 1) *
    (8 + 0.03 * Math.max(Math.abs(element.w), Math.abs(element.h)));
  const fontSize = element.style?.fontSize;
  const glyphs = typeof fontSize === 'number' ? fontSize / 4 : 0;
  const custom = !element.type.startsWith('core.') || element.type === 'core.frame';
  return Math.max(sketchy + 2 / zoom, glyphs, custom ? margin / zoom : 0);
}

function joinRects(left: PixelRect, right: PixelRect): PixelRect {
  const x = Math.min(left.x, right.x);
  const y = Math.min(left.y, right.y);
  return {
    x,
    y,
    width: Math.max(left.x + left.width, right.x + right.width) - x,
    height: Math.max(left.y + left.height, right.y + right.height) - y,
  };
}

export function rectArea(rect: PixelRect): number {
  return rect.width * rect.height;
}

const MAX_RECTS = 8;

/** Few rectangles covering all of `rects`; nearby ones are joined, distant ones stay apart. */
export function mergeRects(rects: readonly PixelRect[]): readonly PixelRect[] {
  const merged: PixelRect[] = [];

  for (const rect of rects) {
    const index = merged.findIndex(
      (other) => rectArea(joinRects(other, rect)) <= (rectArea(other) + rectArea(rect)) * 1.3,
    );
    const target = index === -1 && merged.length >= MAX_RECTS ? 0 : index;
    const other = merged[target];

    if (other === undefined) {
      merged.push(rect);
    } else {
      merged[target] = joinRects(other, rect);
    }
  }

  return merged;
}
