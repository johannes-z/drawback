import type { Matrix2D, ViewportState } from '@drawback/core';

/** Size of the mounted view in CSS pixels; updated in place when it resizes. */
export interface Display {
  readonly width: number;
  readonly height: number;
  readonly pixelRatio: number;
}

/** Switches a context from CSS pixels to world units. */
export function toWorld(context: CanvasRenderingContext2D, camera: ViewportState): void {
  const { x, y, zoom } = camera;
  context.transform(zoom, 0, 0, zoom, -x * zoom, -y * zoom);
}

export function setCanvasStyle(canvas: HTMLCanvasElement, zIndex: number): void {
  canvas.style.position = 'absolute';
  canvas.style.left = '0';
  canvas.style.top = '0';
  canvas.style.display = 'block';
  canvas.style.zIndex = String(zIndex);
  canvas.style.pointerEvents = 'none';
}

export function matrixCss(matrix: Matrix2D): string {
  return `matrix(${matrix.a},${matrix.b},${matrix.c},${matrix.d},${matrix.e},${matrix.f})`;
}
