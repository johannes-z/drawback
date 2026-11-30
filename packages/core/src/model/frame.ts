import { object } from 'valibot';
import type { Box } from '../geometry/types.js';
import { defineElement } from './elements.js';
import type { ElementRecord } from './types.js';

export const FRAME_TYPE = 'core.frame';

/** Frame name label, in screen pixels: drawn above the frame's top-left corner at any zoom. */
export const FRAME_LABEL = Object.freeze({
  fontSize: 14,
  height: 20,
  gap: 4,
  /** Approximate advance per character, for hit testing without a text measurer. */
  charWidth: 7.5,
  padding: 4,
});

export const DEFAULT_FRAME_NAME = 'Frame';

export function isFrame(element: Pick<ElementRecord, 'type'> | undefined): boolean {
  return element?.type === FRAME_TYPE;
}

export function frameName(element: Pick<ElementRecord, 'name'>): string {
  return typeof element.name === 'string' && element.name.trim() !== ''
    ? element.name
    : DEFAULT_FRAME_NAME;
}

/**
 * Frame-local box of the name label at `zoom` (the label keeps its screen size). The width is
 * estimated from the name length and never exceeds the frame width.
 */
export function frameLabelBox(element: ElementRecord, zoom: number): Box {
  const scale = 1 / Math.max(zoom, 1e-6);
  const width = Math.min(
    element.w,
    (frameName(element).length * FRAME_LABEL.charWidth + FRAME_LABEL.padding * 2) * scale,
  );
  const maxY = -FRAME_LABEL.gap * scale;
  return { minX: 0, minY: maxY - FRAME_LABEL.height * scale, maxX: width, maxY };
}

/**
 * A frame groups the elements inside it: it clips them, moves them along and is deleted and
 * duplicated with them. Children store the frame in `frameId`. Frames are hit on their border
 * and name label only, so clicks inside reach the canvas and the children.
 */
export const frameElement = defineElement({
  type: FRAME_TYPE,
  version: 1,
  schema: object({}),
  defaults: () => ({}),
  geometry: {
    shape: (element) => ({ kind: 'rect', x: 0, y: 0, width: element.w, height: element.h }),
    filled: () => false,
    hitTest: (element, local, context) => {
      const label = frameLabelBox(element, context.zoom);

      if (
        local.x >= label.minX - context.tolerance &&
        local.x <= label.maxX + context.tolerance &&
        local.y >= label.minY - context.tolerance &&
        local.y <= label.maxY + context.tolerance
      ) {
        return true;
      }

      const t = context.tolerance;
      const inOuter =
        local.x >= -t && local.x <= element.w + t && local.y >= -t && local.y <= element.h + t;
      const inInner =
        local.x > t && local.x < element.w - t && local.y > t && local.y < element.h - t;
      return inOuter && !inInner;
    },
  },
  interactions: {
    onDoubleClick: (element, event, { editor }) => {
      const label = frameLabelBox(element, editor.viewport.get().zoom);
      const local = { x: event.world.x - element.x, y: event.world.y - element.y };

      if (
        local.x < label.minX ||
        local.x > label.maxX ||
        local.y < label.minY ||
        local.y > label.maxY ||
        !editor.permissions.can('core.edit.content', element.id)
      ) {
        return 'pass';
      }

      editor.selection.set([element.id]);
      editor.frames.startEditingName(element.id);
      return 'consume';
    },
  },
  capabilities: () => ({ rotate: false, flip: false, bindable: false }),
  style: { keys: [] },
  describe: () => ({ icon: 'frame' }),
});
