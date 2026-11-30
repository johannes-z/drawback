import type { AnyEditor } from '../editor.js';
import type { Point } from '../geometry/types.js';
import type { Gesture } from '../interactions/interactions.js';
import type { ElementId } from '../model/ids.js';
import type { JsonObject } from '../model/types.js';
import { selectionTargets } from './builtin.js';
import { defineTool, type ToolDefinition } from './tools.js';

export const ERASER_TOOL_ID = 'core.eraser';
/** Overlay kind of the fading trail drawn behind the eraser while it sweeps (local only). */
export const ERASER_TRAIL_OVERLAY_KIND = 'core.eraser-trail';
/** CSS cursor for the eraser: a small white disc with a dark outline, hotspot at its center. */
export const ERASER_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20'>" +
    "<circle cx='10' cy='10' r='5' fill='white' stroke='#1e1e1e' stroke-width='1.25'/></svg>",
)}") 10 10, crosshair`;

const DEFAULT_TOLERANCE = 6;
/** Upper bound on hit-test probes per pointer move, so huge jumps stay cheap. */
const MAX_PROBES = 64;
const TRAIL_DURATION = 200;
const TRAIL_MAX_POINTS = 256;

interface TrailPoint {
  readonly x: number;
  readonly y: number;
  readonly t: number;
}

interface Sweep {
  readonly gesture: Gesture;
  last: Point;
  readonly marked: Set<ElementId>;
  readonly trailId: string;
  trail: TrailPoint[];
}

function trailData(points: readonly TrailPoint[], done: boolean): JsonObject {
  return {
    points: points.map((point) => ({ x: point.x, y: point.y, t: point.t })),
    color: '#868e96',
    // Excalidraw's eraser uses a 5px radius (laser-pointer `size`), i.e. a ~10px wide trail.
    width: 10,
    opacity: 0.5,
    trailDuration: TRAIL_DURATION,
    done,
  };
}

function extendTrail(editor: AnyEditor, current: Sweep, points: readonly Point[]): void {
  const now = editor.overlays.now();
  current.trail = [
    ...current.trail.filter((point) => now - point.t <= TRAIL_DURATION),
    ...points.map((point) => ({ x: point.x, y: point.y, t: now })),
  ].slice(-TRAIL_MAX_POINTS);

  if (editor.overlays.get(current.trailId) !== undefined) {
    editor.overlays.update(current.trailId, { data: trailData(current.trail, false) });
  }
}

/** Lets the trail fade out on its own, then expire. */
function endTrail(editor: AnyEditor, current: Sweep): void {
  if (editor.overlays.get(current.trailId) !== undefined) {
    editor.overlays.update(current.trailId, {
      data: trailData(current.trail, true),
      expiresAt: editor.overlays.now() + TRAIL_DURATION,
    });
  }
}

function toleranceOf(editor: AnyEditor): number {
  const props = editor.tools.getDefaults(ERASER_TOOL_ID).props;
  const value: unknown =
    props !== null && typeof props === 'object' && !Array.isArray(props)
      ? Reflect.get(props, 'tolerance')
      : undefined;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : DEFAULT_TOLERANCE;
}

function erasable(editor: AnyEditor, ids: readonly ElementId[]): readonly ElementId[] {
  return editor.transform.eligible(ids, 'delete').map((element) => element.id);
}

/** Elements under the segment `from`→`to`, probed at intervals of the hit tolerance. */
function sweptTargets(editor: AnyEditor, from: Point, to: Point, topmost: boolean): ElementId[] {
  const screenTolerance = toleranceOf(editor);
  const step = Math.max(screenTolerance, 1) / editor.viewport.get().zoom;
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const probes = Math.min(MAX_PROBES, Math.max(1, Math.ceil(length / step)));
  const hits = new Set<ElementId>();

  for (let index = 0; index <= probes; index += 1) {
    const t = index / probes;
    const point = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
    const found = editor.elements.hitTest(point, { screenTolerance, includeLocked: false });

    for (const id of topmost ? found.slice(0, 1) : found) {
      for (const target of selectionTargets(editor, id)) {
        hits.add(target);
      }
    }
  }

  return [...erasable(editor, [...hits])];
}

export function createEraserTool(): ToolDefinition {
  let sweep: Sweep | undefined;

  const extend = (editor: AnyEditor, current: Sweep, to: Point, unmark: boolean): void => {
    const hits = sweptTargets(editor, current.last, to, false);
    current.last = to;
    let changed = false;

    for (const id of hits) {
      if (unmark ? current.marked.delete(id) : !current.marked.has(id)) {
        changed = true;

        if (!unmark) {
          current.marked.add(id);
        }
      }
    }

    if (changed) {
      current.gesture.setMarked([...current.marked]);
    }
  };

  return defineTool({
    id: ERASER_TOOL_ID,
    label: 'Eraser',
    shortcuts: ['E', '0'],
    cursor: ERASER_CURSOR,
    onPointerDown(event, context) {
      if (event.button !== 0) {
        return 'pass';
      }

      const editor = context.editor;
      const now = editor.overlays.now();
      const trailId = `eraser-trail:${context.createId()}`;
      const trail = [{ x: event.world.x, y: event.world.y, t: now }];
      editor.overlays.add({
        id: trailId,
        kind: ERASER_TRAIL_OVERLAY_KIND,
        owner: 'local',
        band: 'top',
        data: trailData(trail, false),
      });
      const current: Sweep = {
        gesture: editor.interactions.begin({
          kind: 'erase',
          toolId: context.toolId,
          pointerId: event.pointerId,
          onCancel: () => {
            endTrail(editor, current);

            if (sweep === current) {
              sweep = undefined;
            }
          },
        }),
        last: event.world,
        marked: new Set(sweptTargets(editor, event.world, event.world, true)),
        trailId,
        trail,
      };
      sweep = current;
      current.gesture.setMarked([...current.marked]);
      return 'consume';
    },
    onPointerMove(event, context) {
      if (sweep?.gesture.isActive() !== true) {
        return;
      }

      const viewport = context.editor.viewport;
      extendTrail(
        context.editor,
        sweep,
        event.samples === undefined || event.samples.length === 0
          ? [event.world]
          : event.samples.map((sample) => viewport.screenToWorld(sample.screen)),
      );

      if (event.dragging) {
        extend(context.editor, sweep, event.world, event.modifiers.alt);
      }
    },
    onPointerUp(event, context) {
      const current = sweep;
      sweep = undefined;

      if (current === undefined || !current.gesture.isActive()) {
        return;
      }

      endTrail(context.editor, current);

      if (event.dragging) {
        extend(context.editor, current, event.world, event.modifiers.alt);
      }

      const editor = context.editor;
      const ids = erasable(editor, [...current.marked]);

      if (ids.length === 0) {
        current.gesture.cancel();
        return;
      }

      current.gesture.commit({
        label: 'Erase',
        apply: (transaction) => {
          for (const id of ids) {
            if (transaction.elements.get(id) !== undefined) {
              transaction.elements.delete(id);
            }
          }
        },
      });
    },
    onCancel() {
      sweep?.gesture.cancel();
      sweep = undefined;
    },
    onDeactivate() {
      sweep?.gesture.cancel();
      sweep = undefined;
    },
  });
}
