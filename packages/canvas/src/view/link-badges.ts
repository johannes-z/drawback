import type { Box } from '@drawback/core';

/** Hit box of a link badge in screen pixels; the icon is drawn centered inside it. */
export const LINK_BADGE_SIZE = 18;
const LINK_ICON_SIZE = 14;
const LINK_COLOR = '#1971c2';
/** Lucide "external-link" (24×24 grid), drawn bare like Excalidraw's link icon. */
const EXTERNAL_LINK_PATHS = [
  'M15 3h6v6',
  'M10 14 21 3',
  'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
];
let externalLinkPaths: Path2D[] | undefined;

export function drawLinkBadge(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
): void {
  externalLinkPaths ??= EXTERNAL_LINK_PATHS.map((data) => new Path2D(data));
  const scale = LINK_ICON_SIZE / 24;
  const inset = (size - LINK_ICON_SIZE) / 2;
  context.save();
  context.translate(x + inset, y + inset);
  context.scale(scale, scale);
  context.strokeStyle = LINK_COLOR;
  context.lineWidth = 2;
  context.lineCap = 'round';
  context.lineJoin = 'round';

  for (const path of externalLinkPaths) {
    context.stroke(path);
  }

  context.restore();
}

const TOOLTIP_FONT = '12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const TOOLTIP_MAX_TEXT = 320;

/** Shortens `text` with an ellipsis until it fits `maxWidth` in the context's current font. */
function fitText(context: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (context.measureText(text).width <= maxWidth) {
    return text;
  }

  let low = 0;
  let high = text.length;

  while (low < high) {
    const middle = Math.ceil((low + high) / 2);

    if (context.measureText(`${text.slice(0, middle)}…`).width <= maxWidth) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }

  return `${text.slice(0, low)}…`;
}

/** Dark rounded tooltip with the link's URL, above the badge and kept inside the view. */
export function drawLinkTooltip(
  context: CanvasRenderingContext2D,
  url: string,
  badge: Box,
  viewWidth: number,
): void {
  context.save();
  context.font = TOOLTIP_FONT;
  const text = fitText(context, url, TOOLTIP_MAX_TEXT);
  const paddingX = 10;
  const height = 28;
  const width = context.measureText(text).width + paddingX * 2;
  const center = (badge.minX + badge.maxX) / 2;
  const left = Math.max(4, Math.min(center - width / 2, viewWidth - width - 4));
  const below = badge.minY - height - 6 < 4;
  const top = below ? badge.maxY + 6 : badge.minY - height - 6;
  context.beginPath();
  context.roundRect(left, top, width, height, 6);
  context.fillStyle = '#1e1e1e';
  context.fill();
  context.fillStyle = '#ffffff';
  context.textBaseline = 'middle';
  context.fillText(text, left + paddingX, top + height / 2);
  context.restore();
}
