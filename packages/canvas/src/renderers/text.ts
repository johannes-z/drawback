import { expandTabs, type ElementRecord, type ElementTextLayout } from '@drawback/core';
import type { RenderContext } from '../renderer.js';

/** Draws a text layout in the current (element-local) coordinate space. */
export function drawTextLayout(
  context: CanvasRenderingContext2D,
  text: ElementTextLayout,
  element?: Pick<ElementRecord, 'flipX' | 'flipY'>,
): void {
  const { box, layout } = text;
  context.save();

  if (element?.flipX === true || element?.flipY === true) {
    const centerX = (box.minX + box.maxX) / 2;
    const centerY = (box.minY + box.maxY) / 2;
    context.translate(centerX, centerY);
    context.scale(element.flipX ? -1 : 1, element.flipY ? -1 : 1);
    context.translate(-centerX, -centerY);
  }

  context.font = text.css;
  context.fillStyle = text.color;
  context.textAlign = 'left';
  context.textBaseline = 'alphabetic';

  for (const line of layout.lines) {
    if (line.text === '') {
      continue;
    }

    if ('direction' in context) {
      context.direction = line.direction;
    }

    context.fillText(expandTabs(line.text), box.minX + line.x, box.minY + line.baseline);
  }

  context.restore();
}

/** Renderer for `core.text`; hidden while the local user edits the element. */
export function drawText(
  context: CanvasRenderingContext2D,
  element: ElementRecord,
  renderContext: RenderContext,
): void {
  const text = renderContext.text;

  if (text === undefined || renderContext.editingText) {
    return;
  }

  drawTextLayout(context, text, element);
}
