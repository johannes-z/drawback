import { FRAME_LABEL, frameName, type ElementRecord } from '@drawback/core';
import { fitText } from '../text/fit-text.js';
import type { MinimapRenderInfo, RenderContext } from '../renderer.js';

const FRAME_STROKE = '#adb5bd';
const FRAME_NAME_COLOR = '#6c727f';
const FRAME_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
/** Corner radius in screen pixels. */
const FRAME_RADIUS = 6;

/** Constant-screen-size border and name; the name is skipped in exports and while editing. */
export function drawFrame(
  context: CanvasRenderingContext2D,
  element: ElementRecord,
  renderContext: RenderContext,
): void {
  const scale = 1 / Math.max(renderContext.zoom, 1e-6);
  const radius = Math.min(FRAME_RADIUS * scale, element.w / 2, element.h / 2);
  context.save();
  context.lineWidth = scale;
  context.strokeStyle = FRAME_STROKE;
  context.beginPath();
  context.roundRect(0, 0, element.w, element.h, radius);
  context.stroke();

  const frames = renderContext.editor.frames;

  if (frames?.showNames === true && frames.editingName() !== element.id) {
    context.font = `${FRAME_LABEL.fontSize * scale}px ${FRAME_FONT}`;
    context.fillStyle = FRAME_NAME_COLOR;
    context.textBaseline = 'alphabetic';
    const text = fitText(context, frameName(element), element.w, '');
    const baseline = -(FRAME_LABEL.gap + FRAME_LABEL.height * 0.3) * scale;
    context.fillText(text, 0, baseline);
  }

  context.restore();
}

export function drawFrameMinimap(
  context: CanvasRenderingContext2D,
  element: ElementRecord,
  info: MinimapRenderInfo,
): void {
  context.save();
  context.lineWidth = 1 / Math.max(info.scale, 1e-6);
  context.strokeStyle = FRAME_STROKE;
  context.strokeRect(0, 0, element.w, element.h);
  context.restore();
}
