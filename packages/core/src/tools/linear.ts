import { pinSharedEnds } from '../bindings/derive.js';
import {
  bindingDisabled,
  gestureBindingOptions,
  showBindingCandidate,
} from '../bindings/overlay.js';
import type { Binding } from '../bindings/types.js';
import type { BindingCandidate } from '../bindings/bindings.js';
import type { AnyEditor } from '../editor.js';
import type { Point } from '../geometry/types.js';
import type { Modifiers, ToolPointerEvent } from '../input/types.js';
import type { Gesture } from '../interactions/interactions.js';
import { snapToAngle } from '../linear/linear.js';
import { asElementId, type ElementId } from '../model/ids.js';
import {
  ARROW_TYPE,
  LINE_TYPE,
  MAX_LINEAR_POINTS,
  linearFromWorldPoints,
} from '../model/linear.js';
import type { ElementRecord, JsonObject } from '../model/types.js';
import { defineTool, type ToolContext, type ToolDefinition } from './tools.js';

interface Draft {
  readonly gesture: Gesture;
  readonly id: ElementId;
  readonly points: Point[];
  cursor: Point;
  mode: 'pending' | 'drag' | 'click';
  start: Binding | null;
  modifiers: Modifiers;
  readonly elbow: boolean;
}

const CLOSE_DISTANCE = 8;
const UNROTATED = { rotation: 0, flipX: false, flipY: false };

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Creation tool for `core.line` / `core.arrow`: drag for two points, click-click for more. */
export function createLinearTool(options: {
  readonly id: string;
  readonly type: string;
  readonly label: string;
  readonly shortcuts?: readonly string[];
  readonly bind: boolean;
  readonly closable: boolean;
}): ToolDefinition {
  let draft: Draft | undefined;

  const feedback = (
    editor: AnyEditor,
    context: ToolContext | undefined,
    candidate?: BindingCandidate,
  ): void => {
    showBindingCandidate(editor, candidate);
    context?.setCursor(candidate === undefined ? undefined : 'copy');
  };

  const reset = (editor: AnyEditor, context?: ToolContext): void => {
    draft = undefined;
    feedback(editor, context);
  };

  const near = (editor: AnyEditor, left: Point, right: Point): boolean =>
    Math.hypot(left.x - right.x, left.y - right.y) <= CLOSE_DISTANCE / editor.viewport.get().zoom;

  const snapped = (
    current: Draft,
    world: Point,
    modifiers: Modifiers,
    editor: AnyEditor,
  ): Point => {
    const anchor = current.mode === 'click' ? current.points.at(-1) : current.points[0];

    if (modifiers.shift && anchor !== undefined) {
      return snapToAngle(anchor, world, editor.linear.options().angleStep);
    }

    if (options.bind && candidateAt(editor, { ...current, modifiers }, world) !== undefined) {
      editor.snapping.clearGuides();
      return world;
    }

    const result = editor.snapping.snapPoint(world, {
      exclude: [current.id],
      modifiers,
      purpose: 'point',
    });
    editor.snapping.showGuides(result.guides);
    return result.point;
  };

  const candidateAt = (editor: AnyEditor, current: Draft, world: Point) =>
    options.bind && !bindingDisabled(editor, current.modifiers)
      ? editor.bindings.candidate(world, {
          connectorId: current.id,
          ...gestureBindingOptions(current.elbow, current.modifiers),
        })
      : undefined;

  const elbowDefault = (editor: AnyEditor, toolId: string): boolean => {
    const props = editor.tools.getDefaults(toolId).props;
    return options.type === ARROW_TYPE && isObject(props) && props.elbowed === true;
  };

  const worldPoints = (current: Draft): Point[] => {
    const points = current.mode === 'click' ? [...current.points] : current.points.slice(0, 1);
    const last = points.at(-1);

    if (last === undefined || last.x !== current.cursor.x || last.y !== current.cursor.y) {
      points.push(current.cursor);
    }

    return points.length < 2 ? [...points, ...points] : points;
  };

  const render = (
    editor: AnyEditor,
    context: ToolContext,
    current: Draft,
    world: readonly Point[],
    extra: { readonly end?: Binding | null; readonly closed?: boolean } = {},
  ): ElementRecord => {
    const defaults = editor.tools.getDefaults(context.toolId);
    const placement = linearFromWorldPoints(UNROTATED, world, 0.01);
    const props: Record<string, unknown> = {
      ...(options.type === LINE_TYPE ? { curved: true } : {}),
      ...(isObject(defaults.props) ? defaults.props : {}),
      points: placement.points.map(([x, y]) => [x, y]),
    };

    if (options.type === ARROW_TYPE) {
      const ends = pinSharedEnds(
        (id) => editor.elements.get(id),
        { start: current.start, end: extra.end ?? null },
        world,
      );
      props.start = { binding: ends.start };
      props.end = { binding: ends.end };
    }

    if (options.type === LINE_TYPE) {
      props.closed = extra.closed === true;
    }

    const input = {
      id: current.id,
      type: options.type,
      x: placement.x,
      y: placement.y,
      w: placement.w,
      h: placement.h,
      props: props as JsonObject,
      ...(defaults.style === undefined ? {} : { style: defaults.style }),
    };
    const record = current.gesture.previewCreate(input);
    const snap = options.bind ? editor.bindings.derive(record) : undefined;
    return snap === undefined
      ? record
      : current.gesture.previewCreate({
          ...input,
          x: snap.x ?? input.x,
          y: snap.y ?? input.y,
          w: snap.w ?? input.w,
          h: snap.h ?? input.h,
          props: (snap.props ?? props) as JsonObject,
        });
  };

  const update = (editor: AnyEditor, context: ToolContext, current: Draft): void => {
    const candidate = candidateAt(editor, current, current.cursor);
    feedback(editor, context, candidate);
    render(editor, context, current, worldPoints(current), { end: candidate?.binding ?? null });
  };

  const finish = (editor: AnyEditor, context: ToolContext, closed = false): void => {
    const current = draft;

    if (current === undefined || !current.gesture.isActive()) {
      reset(editor, context);
      return;
    }

    const world = current.mode === 'click' ? [...current.points] : worldPoints(current);
    const first = world[0];
    const moved = world.some((point) => first !== undefined && !near(editor, point, first));

    if (world.length < 2 || !moved) {
      current.gesture.cancel();
      reset(editor, context);
      return;
    }

    const last = world.at(-1) ?? current.cursor;
    const end = closed ? null : (candidateAt(editor, current, last)?.binding ?? null);
    render(editor, context, current, world, { end, closed });
    current.gesture.commit({ label: `Create ${options.label.toLowerCase()}` });
    reset(editor, context);

    if (editor.elements.get(current.id) !== undefined) {
      editor.selection.set([current.id]);
    }

    context.finish();
  };

  return defineTool({
    id: options.id,
    label: options.label,
    cursor: 'crosshair',
    ...(options.shortcuts === undefined ? {} : { shortcuts: options.shortcuts }),
    onPointerDown(event, context) {
      if (event.button !== 0) {
        return 'pass';
      }

      const editor = context.editor;

      if (draft === undefined || !draft.gesture.isActive()) {
        const id = asElementId(context.createId());
        const gesture = editor.interactions.begin({
          kind: 'create',
          toolId: context.toolId,
          pointerId: event.pointerId,
          onCancel: () => reset(editor, context),
        });
        const bindsAtStart =
          options.bind &&
          !bindingDisabled(editor, event.modifiers) &&
          editor.bindings.candidate(event.world, { connectorId: id }) !== undefined;
        const startPoint = bindsAtStart
          ? event.world
          : editor.snapping.snapPoint(event.world, {
              exclude: [id],
              modifiers: event.modifiers,
              purpose: 'point',
            }).point;
        const current: Draft = {
          gesture,
          id,
          points: [startPoint],
          cursor: startPoint,
          mode: 'pending',
          start: null,
          modifiers: event.modifiers,
          elbow: elbowDefault(editor, context.toolId),
        };
        current.start = candidateAt(editor, current, event.world)?.binding ?? null;
        draft = current;
        update(editor, context, current);
        return 'consume';
      }

      const current = draft;
      current.modifiers = event.modifiers;
      const point = snapped(current, event.world, event.modifiers, editor);
      const last = current.points.at(-1);
      const first = current.points[0];

      if (last !== undefined && near(editor, point, last)) {
        finish(editor, context);
      } else if (
        options.closable &&
        first !== undefined &&
        current.points.length >= 3 &&
        near(editor, point, first)
      ) {
        finish(editor, context, true);
      } else {
        current.points.push(point);
        current.cursor = point;

        if (current.points.length >= MAX_LINEAR_POINTS) {
          finish(editor, context);
        } else {
          update(editor, context, current);
        }
      }

      return 'consume';
    },
    onPointerMove(event, context) {
      const current = draft;

      if (current === undefined || !current.gesture.isActive()) {
        return;
      }

      if (current.mode === 'pending' && event.dragging) {
        current.mode = 'drag';
      }

      current.modifiers = event.modifiers;
      current.cursor = snapped(current, event.world, event.modifiers, context.editor);
      update(context.editor, context, current);
    },
    onHover(event, context) {
      const current = draft;

      if (current === undefined || !current.gesture.isActive()) {
        const editor = context.editor;
        feedback(
          editor,
          context,
          options.bind && !bindingDisabled(editor, event.modifiers)
            ? editor.bindings.candidate(
                event.world,
                gestureBindingOptions(elbowDefault(editor, context.toolId), event.modifiers),
              )
            : undefined,
        );
        return;
      }

      if (current.mode !== 'click') {
        return;
      }

      current.modifiers = event.modifiers;
      current.cursor = snapped(current, event.world, event.modifiers, context.editor);
      update(context.editor, context, current);
    },
    onPointerUp(event: ToolPointerEvent, context) {
      const current = draft;

      if (current === undefined) {
        return;
      }

      if (current.mode === 'drag') {
        current.modifiers = event.modifiers;
        current.cursor = snapped(current, event.world, event.modifiers, context.editor);
        finish(context.editor, context);
      } else if (current.mode === 'pending') {
        if (current.elbow) {
          current.gesture.cancel();
          reset(context.editor, context);
        } else {
          current.mode = 'click';
        }
      }
    },
    onDoubleClick(_event, context) {
      if (draft?.mode === 'click') {
        finish(context.editor, context);
      }
    },
    onKeyDown(event, context) {
      if (draft === undefined || event.type !== 'keydown') {
        return 'pass';
      }

      if (event.key === 'Enter' || event.key === 'Escape') {
        finish(context.editor, context);
        return 'consume';
      }

      return 'pass';
    },
    onCancel(context) {
      draft?.gesture.cancel();
      reset(context.editor, context);
    },
    onDeactivate(context) {
      draft?.gesture.cancel();
      reset(context.editor, context);
    },
  });
}
