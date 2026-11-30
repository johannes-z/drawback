import type { FontSpec, FontsApi, TextMeasurer } from '@drawback/core';

type MeasureContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function createMeasureContext(document: Document): MeasureContext | null {
  if (typeof OffscreenCanvas === 'function') {
    const context = new OffscreenCanvas(1, 1).getContext('2d');

    if (context !== null) {
      return context;
    }
  }

  return document.createElement('canvas').getContext('2d');
}

/**
 * Canvas 2D measurer: widths from `measureText`, line metrics from the font bounding box
 * so the canvas and a CSS line box agree.
 */
export function createCanvasMeasurer(
  fonts: Pick<FontsApi, 'css'>,
  document: Document,
): TextMeasurer | undefined {
  const context = createMeasureContext(document);

  if (context === null) {
    return undefined;
  }

  let currentFont = '';
  return {
    measure(text: string, font: FontSpec) {
      const css = fonts.css(font);

      if (css !== currentFont) {
        context.font = css;
        currentFont = css;
      }

      const metrics = context.measureText(text);
      const ascent =
        metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent ?? font.size * 0.9;
      const descent =
        metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent ?? font.size * 0.22;
      return { width: metrics.width, ascent, descent };
    },
  };
}
