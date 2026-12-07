/** Shortens `text` with an ellipsis to fit `maxWidth` in the context's current font. */
export function fitText(
  context: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  whenNothingFits: string,
): string {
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

  return low === 0 ? whenNothingFits : `${text.slice(0, low)}…`;
}
