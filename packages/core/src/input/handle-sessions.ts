import type { AnyEditor } from '../editor.js';
import { applyMatrix, invertMatrix, elementMatrix } from '../geometry/matrix.js';
import type { Box } from '../geometry/types.js';
import type { InteractionsApi } from '../interactions/interactions.js';
import type { PointerSession } from '../model/elements.js';
import type { ElementRecord } from '../model/types.js';
import type { SelectionApi, SelectionHandle } from '../selection/selection.js';
import {
  elementCenter,
  handlePosition,
  normalizeAngle,
  resizeElement,
  rotateElements,
  scaleElements,
  snapAngle,
} from '../transform/math.js';
import { boxUnion } from '../geometry/boxes.js';
import type { ToolPointerEvent } from './types.js';

/** What resize, rotate and custom handle drags need from the input router. */
export interface HandleSessionDependencies {
  readonly editor: AnyEditor;
  readonly selection: SelectionApi;
  readonly interactions: InteractionsApi;
  /** The active tool, recorded on the gesture. */
  toolId(): string;
  /** Sessions for point handles (line points, crop), installed by the editor. */
  readonly pointSessions?:
    ((handle: SelectionHandle, down: ToolPointerEvent) => PointerSession | undefined) | undefined;
  report(error: unknown, context: string): void;
}

/**
 * Starts the pointer session for a selection handle: resize, rotate, a point handle or a
 * definition's custom handle. Returns `undefined` when nothing is selected or the handle has
 * no session.
 */
export function startHandleSession(
  deps: HandleSessionDependencies,
  handle: SelectionHandle,
  down: ToolPointerEvent,
): PointerSession | undefined {
  const editor = deps.editor;
  const records = deps.selection.elements();

  if (records.length === 0) {
    return undefined;
  }

  const ids = records.map((element) => element.id);

  if (handle.kind === 'custom') {
    return customHandleSession(deps, handle, down, records[0]);
  }

  if (handle.kind === 'point' || handle.kind === 'midpoint') {
    return deps.pointSessions?.(handle, down);
  }

  const gesture = deps.interactions.begin({
    kind: handle.kind === 'rotate' ? 'rotate' : 'resize',
    elementIds: ids,
    toolId: deps.toolId(),
    pointerId: down.pointerId,
  });
  let bounds: Box | undefined;

  for (const element of records) {
    bounds = boxUnion(bounds, editor.elements.boundsFor(element, 'geometric'));
  }

  const single = records.length === 1 ? records[0] : undefined;
  const uniform = records.some(
    (element) => editor.elements.capabilities(element.id).resize === 'uniform',
  );
  const outline = deps.selection.outline();
  const center = outline?.center ?? (single !== undefined ? elementCenter(single) : { x: 0, y: 0 });
  const startAngle = Math.atan2(down.world.y - center.y, down.world.x - center.x);
  // Handles sit on the padded outline and sides can be grabbed anywhere along them: resize as
  // if the shape's own corner or side was grabbed, keeping that offset, so nothing jumps.
  const anchor =
    handle.kind === 'resize' && handle.handle !== undefined && outline !== undefined
      ? handlePosition(outline, handle.handle)
      : down.world;
  const grab = { x: down.world.x - anchor.x, y: down.world.y - anchor.y };

  const update = (event: ToolPointerEvent): void => {
    if (!gesture.isActive()) {
      return;
    }

    if (handle.kind === 'rotate') {
      let angle = Math.atan2(event.world.y - center.y, event.world.x - center.x) - startAngle;

      if (event.modifiers.shift) {
        const step = (editor.snapping.settings().angleStep * Math.PI) / 180;
        angle =
          single !== undefined
            ? snapAngle(single.rotation + angle, step) - single.rotation
            : snapAngle(angle, step);
      }

      for (const [id, patch] of rotateElements(records, angle, center)) {
        gesture.preview(
          id,
          single !== undefined
            ? { ...patch, rotation: normalizeAngle(single.rotation + angle) }
            : patch,
        );
      }

      return;
    }

    const resizeHandle = handle.handle;

    if (resizeHandle === undefined) {
      return;
    }

    const snap = editor.snapping.snapPoint(
      { x: event.world.x - grab.x, y: event.world.y - grab.y },
      {
        exclude: ids,
        modifiers: event.modifiers,
        purpose: 'resize',
        ...(records.some((element) => element.rotation !== 0)
          ? { kinds: ['grid-intersection', 'grid-center'] }
          : {}),
      },
    );
    editor.snapping.showGuides(snap.guides);
    const pointer = snap.point;
    const patches =
      single !== undefined
        ? new Map([
            [
              single.id,
              resizeElement(single, resizeHandle, pointer, {
                keepAspect: event.modifiers.shift || uniform,
                fromCenter: event.modifiers.alt,
              }),
            ],
          ])
        : scaleElements(
            records,
            bounds ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 },
            resizeHandle,
            pointer,
            {
              fromCenter: event.modifiers.alt,
            },
          );

    for (const [id, patch] of patches) {
      gesture.preview(id, patch);
    }
  };

  return {
    onPointerMove: (event) => {
      if (event.dragging) {
        update(event);
      }
    },
    onPointerUp: (event) => {
      if (!gesture.isActive()) {
        return;
      }

      if (event.dragging) {
        update(event);
        gesture.commit({
          label: handle.kind === 'rotate' ? 'Rotate' : 'Resize',
        });
      } else {
        gesture.cancel();
      }
    },
    onCancel: () => undefined,
  };
}

function customHandleSession(
  deps: HandleSessionDependencies,
  handle: SelectionHandle,
  down: ToolPointerEvent,
  element: ElementRecord | undefined,
): PointerSession | undefined {
  const editor = deps.editor;

  if (element === undefined) {
    return undefined;
  }

  const definition = editor.elements.definitionOf(element.type);
  const custom = definition?.handles?.(element).find((candidate) => candidate.id === handle.id);

  if (custom === undefined) {
    return undefined;
  }

  const gesture = deps.interactions.begin({
    kind: 'custom',
    elementIds: [element.id],
    toolId: deps.toolId(),
    pointerId: down.pointerId,
  });
  const inverse = invertMatrix(elementMatrix(element));
  const startLocal = applyMatrix(inverse, down.world);

  const update = (event: ToolPointerEvent): void => {
    if (!gesture.isActive()) {
      return;
    }

    try {
      const patch = custom.drag({
        element,
        start: down.world,
        current: event.world,
        startLocal,
        currentLocal: applyMatrix(inverse, event.world),
        modifiers: event.modifiers,
      });

      if (patch !== undefined) {
        gesture.preview(element.id, patch);
      }
    } catch (error) {
      deps.report(error, `custom handle:${element.type}`);
    }
  };

  return {
    onPointerMove: (event) => {
      if (event.dragging) {
        update(event);
      }
    },
    onPointerUp: (event) => {
      if (!gesture.isActive()) {
        return;
      }

      if (event.dragging) {
        update(event);
        gesture.commit({ label: 'Edit handle' });
      } else {
        gesture.cancel();
      }
    },
  };
}
