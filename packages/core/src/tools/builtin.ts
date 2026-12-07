import type { Box, Point } from '../geometry/types.js';
import type { Gesture } from '../interactions/interactions.js';
import type { ToolPointerEvent } from '../input/types.js';
import { asElementId, type ElementId } from '../model/ids.js';
import type { ElementRecord } from '../model/types.js';
import { lockAxis, orientedBoxContains } from '../transform/math.js';
import { boxUnion } from '../geometry/boxes.js';
import { defineTool, SELECT_TOOL_ID, type ToolContext, type ToolDefinition } from './tools.js';
import type { AnyEditor } from '../editor.js';
import { createLaserTool } from './laser.js';
import { createEraserTool } from './eraser.js';
import { createFreedrawTool } from './freedraw.js';
import { createLinearTool } from './linear.js';
import { createTextTool, TEXT_TOOL_ID } from './text.js';
import { createImageTool } from './image.js';
import { TEXT_TYPE } from '../model/text.js';
import { ARROW_TYPE, LINE_TYPE } from '../model/linear.js';
import type { GroupCreateInput } from '../model/record-inputs.js';

function boxFrom(start: Point, end: Point): Box {
  return {
    minX: Math.min(start.x, end.x),
    minY: Math.min(start.y, end.y),
    maxX: Math.max(start.x, end.x),
    maxY: Math.max(start.y, end.y),
  };
}

interface SelectState {
  mode: 'idle' | 'pending' | 'translate' | 'marquee';
  toggleOnClick?: readonly ElementId[];
  base: readonly ElementId[];
  gesture?: Gesture;
  start: readonly ElementRecord[];
  duplicates: readonly ElementId[];
  duplicateGroups: readonly GroupCreateInput[];
}

function selectable(editor: AnyEditor, id: ElementId): boolean {
  return editor.selection.isSelectable(id) && !editor.elements.isLocked(id);
}

export function selectionTargets(editor: AnyEditor, hit: ElementId): readonly ElementId[] {
  const chain = editor.groups.ancestors(hit);
  const editing = editor.selection.editingGroup();
  const index = editing === undefined ? -1 : chain.indexOf(editing);
  const level = index >= 0 ? chain[index - 1] : chain.at(-1);

  if (level === undefined) {
    return [hit];
  }

  const members = editor.groups
    .members(level, { deep: true })
    .filter((id) => selectable(editor, id));
  return members.length === 0 ? [hit] : members;
}

function createSelectTool(): ToolDefinition {
  let state: SelectState = {
    mode: 'idle',
    base: [],
    start: [],
    duplicates: [],
    duplicateGroups: [],
  };
  const reset = (): void => {
    state = { mode: 'idle', base: [], start: [], duplicates: [], duplicateGroups: [] };
  };

  const startTranslate = (event: ToolPointerEvent, context: ToolContext): void => {
    const editor = context.editor;
    const movable = editor.transform.eligible(editor.selection.get(), 'move');

    if (movable.length === 0) {
      state.mode = 'idle';
      return;
    }

    const gesture = editor.interactions.begin({
      kind: 'translate',
      elementIds: movable.map((element) => element.id),
      toolId: context.toolId,
      pointerId: event.pointerId,
    });

    if (event.modifiers.alt) {
      const duplicable = editor.transform.eligible(
        movable.map((element) => element.id),
        'duplicate',
      );
      const plan = editor.transform.plan.duplicates(duplicable, { x: 0, y: 0 }, () =>
        context.createId(),
      );
      const created = plan.elements.map((input) => gesture.previewCreate(input));
      state = {
        ...state,
        mode: 'translate',
        gesture,
        start: created,
        duplicates: created.map((record) => record.id),
        duplicateGroups: plan.groups,
      };
      return;
    }

    state = { ...state, mode: 'translate', gesture, start: movable, duplicates: [] };
  };

  return defineTool({
    id: SELECT_TOOL_ID,
    label: 'Selection',
    shortcuts: ['V', '1'],
    cursor: 'default',
    selection: true,
    onPointerDown(event, context) {
      if (event.button !== 0) {
        return 'pass';
      }

      const editor = context.editor;

      if (event.modifiers.mod && !event.modifiers.shift) {
        const linked = editor.elements
          .hitTest(event.world, { includeLocked: true })
          .find((id) => editor.links.get(id) !== undefined);

        if (linked !== undefined && editor.links.open(linked, { source: 'pointer' })) {
          return 'consume';
        }
      }

      const selection = editor.selection.get();
      const hit = editor.elements.hitTest(event.world, {
        includeLocked: false,
        selectedIds: selection,
        filter: (element) => selectable(editor, element.id),
      })[0];
      const outline = editor.selection.outline();
      const insideSelection =
        outline !== undefined &&
        selection.length > 0 &&
        !event.modifiers.shift &&
        orientedBoxContains(outline, event.world);
      reset();

      if (hit !== undefined) {
        const editing = editor.selection.editingGroup();

        if (editing !== undefined && !editor.groups.ancestors(hit).includes(editing)) {
          editor.selection.clear();
        }

        const targets = selectionTargets(editor, hit);

        if (targets.every((id) => editor.selection.has(id))) {
          if (event.modifiers.shift) {
            state.toggleOnClick = targets;
          }
        } else if (event.modifiers.shift) {
          editor.selection.add(targets);
        } else {
          editor.selection.set(targets);
        }

        state.mode = 'pending';
        return 'consume';
      }

      if (insideSelection) {
        state.mode = 'pending';
        return 'consume';
      }

      if (!event.modifiers.shift) {
        editor.selection.clear();
      }

      state = { ...state, mode: 'marquee', base: editor.selection.get() };
      return 'consume';
    },
    onPointerMove(event, context) {
      if (!event.dragging) {
        return;
      }

      const editor = context.editor;

      if (state.mode === 'pending') {
        startTranslate(event, context);
      }

      if (state.mode === 'translate' && state.gesture?.isActive() === true) {
        const raw = {
          x: event.world.x - event.origin.world.x,
          y: event.world.y - event.origin.world.y,
        };
        const locked = event.modifiers.shift ? lockAxis(raw) : raw;
        const delta = snapMove(editor, state.start, locked, event.modifiers, event.modifiers.shift);

        for (const element of state.start) {
          const next = { x: element.x + delta.x, y: element.y + delta.y };

          if (state.duplicates.includes(element.id)) {
            state.gesture.previewCreate({ ...element, ...next, id: element.id });
          } else {
            state.gesture.preview(element.id, next);
          }
        }

        return;
      }

      if (state.mode === 'marquee') {
        if (state.gesture === undefined) {
          state.gesture = editor.interactions.begin({
            kind: 'marquee',
            toolId: context.toolId,
            pointerId: event.pointerId,
          });
        }

        if (!state.gesture.isActive()) {
          return;
        }

        const box = boxFrom(event.origin.world, event.world);
        state.gesture.setMarquee(box);
        const mode = editor.selection.options().marquee;
        const inside = new Set(
          editor.elements
            .intersecting(box, { mode })
            .filter((element) => selectable(editor, element.id))
            .map((element) => element.id),
        );
        const picked = new Set<ElementId>();

        for (const id of inside) {
          const targets = selectionTargets(editor, id);

          if (mode === 'intersect' || targets.every((target) => inside.has(target))) {
            targets.forEach((target) => picked.add(target));
          }
        }

        editor.selection.set([...state.base, ...picked]);
      }
    },
    onPointerUp(event, context) {
      const editor = context.editor;

      if (state.mode === 'translate' && state.gesture?.isActive() === true) {
        const duplicates = state.duplicates;
        const groups = state.duplicateGroups;
        state.gesture.commit({
          label: duplicates.length > 0 ? 'Duplicate' : 'Move',
          before: (transaction) => {
            for (const group of groups) {
              transaction.groups.create(group);
            }
          },
        });

        if (duplicates.length > 0) {
          editor.selection.set(duplicates.filter((id) => editor.elements.get(id) !== undefined));
        }
      } else if (state.mode === 'marquee' && state.gesture?.isActive() === true) {
        state.gesture.commit();
      } else if (!event.dragging && state.toggleOnClick !== undefined) {
        editor.selection.remove(state.toggleOnClick);
      }

      reset();
    },
    onDoubleClick(event, context) {
      const editor = context.editor;
      const hit = editor.elements.hitTest(event.world, {
        includeLocked: false,
        selectedIds: editor.selection.get(),
        filter: (element) => selectable(editor, element.id),
      })[0];

      if (hit === undefined) {
        createTextAt(editor, event.world);
        return;
      }

      const chain = editor.groups.ancestors(hit);
      const editing = editor.selection.editingGroup();
      const index = editing === undefined ? chain.length : chain.indexOf(editing);
      const next = chain[index - 1];

      if (next === undefined) {
        if (editor.text.canEdit(hit)) {
          editor.selection.set([hit]);
          editor.text.startEditing(hit, { selection: 'all' });
        }

        return;
      }

      editor.selection.enterGroup(next);
      editor.selection.set(selectionTargets(editor, hit));
    },
    onCancel() {
      reset();
    },
  });
}

/** Labelable shapes are double-click targets inside their outline even when unfilled. */
function labelTargetAt(editor: AnyEditor, point: Point): ElementId | undefined {
  const candidates = editor.elements
    .intersecting(
      { minX: point.x, minY: point.y, maxX: point.x, maxY: point.y },
      { test: 'bounds' },
    )
    .filter(
      (element) =>
        editor.elements.definitionOf(element.type)?.label !== undefined &&
        selectable(editor, element.id),
    )
    .map((element) => element.id);

  if (candidates.length === 0) {
    return undefined;
  }

  return editor.elements.hitTest(point, {
    includeLocked: false,
    selectedIds: candidates,
    filter: (element) => candidates.includes(element.id),
  })[0];
}

/** Snaps a translate delta for the moving elements; with an axis lock only the moving axis snaps. */
function snapMove(
  editor: AnyEditor,
  start: readonly ElementRecord[],
  delta: Point,
  modifiers: ToolPointerEvent['modifiers'],
  axisLocked: boolean,
): Point {
  let bounds: Box | undefined;

  for (const element of start) {
    bounds = boxUnion(
      bounds,
      element.rotation === 0
        ? {
            minX: element.x,
            minY: element.y,
            maxX: element.x + element.w,
            maxY: element.y + element.h,
          }
        : editor.elements.boundsFor(element, 'geometric'),
    );
  }

  if (bounds === undefined || !editor.snapping.active(modifiers)) {
    editor.snapping.clearGuides();
    return delta;
  }

  const moved = {
    minX: bounds.minX + delta.x,
    minY: bounds.minY + delta.y,
    maxX: bounds.maxX + delta.x,
    maxY: bounds.maxY + delta.y,
  };
  const result = editor.snapping.snapBox(moved, {
    exclude: start.map((element) => element.id),
    modifiers,
    purpose: 'move',
  });
  editor.snapping.showGuides(result.guides);
  return {
    x: delta.x + (axisLocked && delta.x === 0 ? 0 : result.delta.x),
    y: delta.y + (axisLocked && delta.y === 0 ? 0 : result.delta.y),
  };
}

function createTextAt(editor: AnyEditor, point: Point): void {
  const target = labelTargetAt(editor, point);

  if (target !== undefined) {
    if (editor.groups.ancestors(target).length === 0 && editor.text.canEdit(target)) {
      editor.selection.set([target]);
      editor.text.startEditing(target, { selection: 'all' });
    }

    return;
  }

  const layerId = editor.layers.active();

  if (
    !editor.text.settings().doubleClickCreatesText ||
    layerId === undefined ||
    !editor.permissions.can('core.create', { layer: layerId }) ||
    !editor.tools.isAvailable(TEXT_TOOL_ID)
  ) {
    return;
  }

  const style = editor.styles.defaults({ type: TEXT_TYPE });
  editor.selection.set([]);
  editor.text.startCreating({
    x: point.x,
    y: point.y - (style.fontSize * style.lineHeight) / 2,
    sizing: 'auto',
    layerId,
  });
}

function createHandTool(): ToolDefinition {
  let last: Point | undefined;

  return defineTool({
    id: 'core.hand',
    label: 'Hand',
    shortcuts: ['H'],
    cursor: 'grab',
    onPointerDown(event, context) {
      last = event.screen;
      context.setCursor('grabbing');
      return 'consume';
    },
    onPointerMove(event, context) {
      if (last === undefined) {
        return;
      }

      context.editor.viewport.panBy(event.screen.x - last.x, event.screen.y - last.y, {
        reason: 'gesture',
      });
      last = event.screen;
    },
    onPointerUp(_event, context) {
      last = undefined;
      context.setCursor(undefined);
    },
    onCancel(context) {
      last = undefined;
      context.setCursor(undefined);
    },
  });
}

export function createShapeTool(options: {
  readonly id: string;
  readonly type: string;
  readonly label: string;
  readonly shortcuts?: readonly string[];
}): ToolDefinition {
  let gesture: Gesture | undefined;
  let elementId: ElementId | undefined;

  const box = (event: ToolPointerEvent, editor: AnyEditor): Box => {
    const snapOptions = { modifiers: event.modifiers, purpose: 'create' as const };
    const start = editor.snapping.snapPoint(event.origin.world, snapOptions).point;
    const end = editor.snapping.snapPoint(event.world, snapOptions);
    editor.snapping.showGuides(end.guides);
    let dx = end.point.x - start.x;
    let dy = end.point.y - start.y;

    if (event.modifiers.shift) {
      const size = Math.max(Math.abs(dx), Math.abs(dy));
      dx = Math.sign(dx || 1) * size;
      dy = Math.sign(dy || 1) * size;
    }

    if (event.modifiers.alt) {
      return {
        minX: start.x - Math.abs(dx),
        minY: start.y - Math.abs(dy),
        maxX: start.x + Math.abs(dx),
        maxY: start.y + Math.abs(dy),
      };
    }

    return boxFrom(start, { x: start.x + dx, y: start.y + dy });
  };

  return defineTool({
    id: options.id,
    label: options.label,
    cursor: 'crosshair',
    ...(options.shortcuts === undefined ? {} : { shortcuts: options.shortcuts }),
    onPointerDown(event) {
      return event.button === 0 ? 'consume' : 'pass';
    },
    onPointerMove(event, context) {
      if (!event.dragging) {
        return;
      }

      const editor = context.editor;

      if (gesture === undefined || !gesture.isActive()) {
        gesture = editor.interactions.begin({
          kind: 'create',
          toolId: context.toolId,
          pointerId: event.pointerId,
        });
        elementId = asElementId(context.createId());
      }

      if (elementId === undefined) {
        return;
      }

      const bounds = box(event, editor);
      const defaults = editor.tools.getDefaults(context.toolId);
      gesture.previewCreate({
        id: elementId,
        type: options.type,
        x: bounds.minX,
        y: bounds.minY,
        w: bounds.maxX - bounds.minX,
        h: bounds.maxY - bounds.minY,
        ...(defaults.style === undefined ? {} : { style: defaults.style }),
        ...(defaults.props === undefined ? {} : { props: defaults.props }),
        ...(defaults.opacity === undefined ? {} : { opacity: defaults.opacity }),
      });
    },
    onPointerUp(_event, context) {
      const editor = context.editor;
      const created = elementId;

      if (gesture?.isActive() === true && created !== undefined) {
        const preview = editor.interactions.preview(created);

        if (preview !== undefined && preview.w > 0 && preview.h > 0) {
          gesture.commit({ label: `Create ${options.label.toLowerCase()}` });

          if (editor.elements.get(created) !== undefined) {
            editor.selection.set([created]);
          }

          gesture = undefined;
          elementId = undefined;
          context.finish();
          return;
        }

        gesture.cancel();
      }

      gesture = undefined;
      elementId = undefined;
    },
    onCancel() {
      gesture = undefined;
      elementId = undefined;
    },
  });
}

export function builtinTools(): readonly ToolDefinition[] {
  return [
    createSelectTool(),
    createHandTool(),
    createShapeTool({
      id: 'core.rectangle',
      type: 'core.rectangle',
      label: 'Rectangle',
      shortcuts: ['R', '2'],
    }),
    createShapeTool({
      id: 'core.diamond',
      type: 'core.diamond',
      label: 'Diamond',
      shortcuts: ['D', '3'],
    }),
    createShapeTool({
      id: 'core.ellipse',
      type: 'core.ellipse',
      label: 'Ellipse',
      shortcuts: ['O', '4'],
    }),
    createLinearTool({
      id: 'core.arrow',
      type: ARROW_TYPE,
      label: 'Arrow',
      shortcuts: ['A', '5'],
      bind: true,
      closable: false,
    }),
    createLinearTool({
      id: 'core.line',
      type: LINE_TYPE,
      label: 'Line',
      shortcuts: ['L', '6'],
      bind: false,
      closable: true,
    }),
    createFreedrawTool(),
    createTextTool(),
    createImageTool(),
    createEraserTool(),
    createLaserTool(),
    createShapeTool({
      id: 'core.frame',
      type: 'core.frame',
      label: 'Frame',
      shortcuts: ['F'],
    }),
  ];
}
