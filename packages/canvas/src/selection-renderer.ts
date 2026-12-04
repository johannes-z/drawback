import {
  expandOrientedBox,
  type Box,
  type OrientedBox,
  type Point,
  type SelectionHandle,
  type ViewportState,
} from '@drawback/core';

export interface SelectionRenderModel {
  readonly outline: OrientedBox | undefined;
  readonly outlines: readonly OrientedBox[];
  readonly handles: readonly SelectionHandle[];
  /** Id of the handle under the mouse or pen. */
  readonly hoveredHandle?: string | undefined;
  readonly marquee: Box | undefined;
  readonly handleSize: number;
  /** Screen pixels between the shapes and their selection outline (`selection.options().padding`). */
  readonly padding: number;
  readonly interacting: boolean;
  readonly viewport: ViewportState;
}

export interface SelectionRenderer {
  draw(context: CanvasRenderingContext2D, model: SelectionRenderModel): void;
}

/** Excalidraw's selection lavender. */
const SELECTION_COLOR = '#6965db';
const MARQUEE_FILL = 'rgb(105 101 219 / 8%)';
/** Excalidraw's line points: ring, fill, middle dot and hover halo. */
export const POINT_STROKE = '#5e5ad8';
const POINT_FILL = 'rgb(255 255 255 / 90%)';
const MIDPOINT_FILL = 'rgb(177 151 252 / 70%)';
const HOVER_FILL = 'rgb(105 101 219 / 40%)';
/** Drawn knobs are a little smaller than their hit area (`handleSize`). */
const KNOB_RATIO = 0.8;

/** A round point of a line (`size` in world units), with a halo while hovered. */
export function drawPoint(
  context: CanvasRenderingContext2D,
  { x, y }: Point,
  size: number,
  pixel: number,
  hovered: boolean,
  fill = POINT_FILL,
): void {
  if (hovered) {
    context.beginPath();
    context.arc(x, y, size, 0, Math.PI * 2);
    context.fillStyle = HOVER_FILL;
    context.fill();
  }

  context.beginPath();
  context.arc(x, y, (size * KNOB_RATIO) / 2 + pixel, 0, Math.PI * 2);
  context.fillStyle = fill;
  context.fill();
}

function traceBox(context: CanvasRenderingContext2D, box: OrientedBox): void {
  const [first, ...rest] = box.corners;
  context.beginPath();
  context.moveTo(first.x, first.y);

  for (const corner of rest) {
    context.lineTo(corner.x, corner.y);
  }

  context.closePath();
}

/** Excalidraw-style selection; sides resize along their whole length, so they get no knob. */
export const defaultSelectionRenderer: SelectionRenderer = Object.freeze({
  draw(context: CanvasRenderingContext2D, model: SelectionRenderModel): void {
    const zoom = model.viewport.zoom;
    const pixel = 1 / zoom;
    const padding = model.padding * pixel;
    context.save();
    context.lineWidth = pixel;
    context.strokeStyle = SELECTION_COLOR;

    if (model.marquee !== undefined) {
      const box = model.marquee;
      context.fillStyle = MARQUEE_FILL;
      context.fillRect(box.minX, box.minY, box.maxX - box.minX, box.maxY - box.minY);
      context.strokeRect(box.minX, box.minY, box.maxX - box.minX, box.maxY - box.minY);
    }

    const multiple = model.outlines.length > 1;

    if (multiple) {
      context.setLineDash([]);

      for (const outline of model.outlines) {
        traceBox(context, expandOrientedBox(outline, padding));
        context.stroke();
      }
    }

    if (model.outline !== undefined) {
      context.setLineDash(multiple ? [4 * pixel, 3 * pixel] : []);
      traceBox(context, expandOrientedBox(model.outline, padding));
      context.stroke();
      context.setLineDash([]);
    }

    if (!model.interacting) {
      const size = model.handleSize * KNOB_RATIO * pixel;

      for (const handle of model.handles) {
        // Side resize handles cover their whole side; there is nothing to draw.
        if (handle.span !== undefined) {
          continue;
        }

        if (handle.kind === 'point' || handle.kind === 'midpoint') {
          drawPoint(
            context,
            handle.position,
            model.handleSize * pixel,
            pixel,
            handle.id === model.hoveredHandle,
            handle.selected === true
              ? SELECTION_COLOR
              : handle.kind === 'midpoint'
                ? MIDPOINT_FILL
                : POINT_FILL,
          );

          if (handle.kind === 'point') {
            context.strokeStyle = POINT_STROKE;
            context.stroke();
            context.strokeStyle = SELECTION_COLOR;
          }

          continue;
        }

        context.beginPath();

        if (handle.kind === 'rotate') {
          context.arc(handle.position.x, handle.position.y, size / 2, 0, Math.PI * 2);
        } else if (handle.kind === 'custom') {
          context.arc(handle.position.x, handle.position.y, size / 2, 0, Math.PI * 2);
        } else {
          context.save();
          context.translate(handle.position.x, handle.position.y);
          context.rotate(model.outline?.rotation ?? 0);
          context.roundRect(-size / 2, -size / 2, size, size, 2 * pixel);
          context.restore();
        }

        context.fillStyle = handle.kind === 'custom' ? SELECTION_COLOR : '#ffffff';
        context.fill();
        context.stroke();
      }
    }

    context.restore();
  },
});
