import { toError } from '../errors.js';
import type { AnyEditor } from '../editor.js';
import { isFrame } from '../model/frame.js';
import { asLayerId, type ElementId, type GroupId } from '../model/ids.js';
import {
  isArrowElbowed,
  isLinearCurved,
  isLinearElement,
  linearWorldPoints,
} from '../model/linear.js';
import type { ElementRecord } from '../model/types.js';
import type { StyleApplyPatch } from '../styles/styles.js';
import type { KeymapApi } from '../input/types.js';
import type { AlignEdge } from '../transform/math.js';
import { SELECT_TOOL_ID } from '../tools/tools.js';
import { cellSpacing, type GridType } from '../grid/math.js';
import type { CommandDefinition, CommandsApi } from './commands.js';

interface NudgeArgs {
  readonly x: number;
  readonly y: number;
  readonly large?: boolean;
}

function isNudgeArgs(value: unknown): value is NudgeArgs {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof Reflect.get(value, 'x') === 'number' &&
    typeof Reflect.get(value, 'y') === 'number'
  );
}

function readString(value: unknown, key: string): string | undefined {
  if (value === null || typeof value !== 'object') {
    return undefined;
  }

  const entry: unknown = Reflect.get(value, key);
  return typeof entry === 'string' ? entry : undefined;
}

const ALIGN_EDGES: ReadonlySet<string> = new Set<AlignEdge>([
  'left',
  'center',
  'right',
  'top',
  'middle',
  'bottom',
]);

function isAlignEdge(value: string | undefined): value is AlignEdge {
  return value !== undefined && ALIGN_EDGES.has(value);
}

function isStylePatch(value: unknown): value is StyleApplyPatch {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function editedPoints(editor: AnyEditor) {
  const editing = editor.linear.editing();
  return editing === undefined || editing.selectedPoints.length === 0 ? undefined : editing;
}

function selectedConnectors(editor: AnyEditor): readonly ElementId[] {
  return editor.selection
    .get()
    .filter(
      (id) =>
        editor.bindings.isConnector(id) &&
        editor.permissions.can('core.bind', id) &&
        !editor.elements.isLocked(id),
    );
}

function curvable(editor: AnyEditor): ElementRecord[] {
  return selectedLinear(editor).filter((element) => !isArrowElbowed(element));
}

function selectedLinear(editor: AnyEditor): ElementRecord[] {
  return editor.selection
    .get()
    .flatMap((id) => editor.elements.get(id) ?? [])
    .filter(
      (element) =>
        isLinearElement(element) &&
        !editor.elements.isLocked(element.id) &&
        editor.permissions.can('core.resize', element.id),
    );
}

function hasSelection(editor: AnyEditor): boolean {
  return editor.selection.get().length > 0;
}

function eligibleSelection(
  editor: AnyEditor,
  capability: 'move' | 'flip' | 'duplicate' | 'delete',
  count = 1,
): boolean {
  let left = count;

  // Checked after every document change, so stop at the first matches.
  for (const id of editor.selection.get()) {
    if (editor.transform.eligible([id], capability).length > 0) {
      left -= 1;

      if (left <= 0) {
        return true;
      }
    }
  }

  return false;
}

function groupTargets(editor: AnyEditor): readonly string[] {
  const editing = editor.selection.editingGroup();
  const targets = new Set<string>();

  for (const id of editor.selection.get()) {
    if (!editor.permissions.can('core.group', id) || editor.elements.isLocked(id)) {
      continue;
    }

    const chain = editor.groups.ancestors(id);
    const index = editing === undefined ? chain.length : chain.indexOf(editing);
    targets.add(chain[index - 1] ?? id);
  }

  return [...targets];
}

function selectedGroups(editor: AnyEditor): readonly GroupId[] {
  const editing = editor.selection.editingGroup();
  const groups = new Set<GroupId>();
  const checked = new Set<GroupId>();

  for (const id of editor.selection.get()) {
    const chain = editor.groups.ancestors(id);
    const index = editing === undefined ? chain.length : chain.indexOf(editing);
    const group = chain[index - 1];

    // Each group is checked once, not once per selected member.
    if (group === undefined || checked.has(group)) {
      continue;
    }

    checked.add(group);

    if (
      editor.groups.members(group, { deep: true }).every((member) => editor.selection.has(member))
    ) {
      groups.add(group);
    }
  }

  return [...groups];
}

/** Children of the single selected frame, if exactly one frame is selected. */
function selectedFrameChildren(editor: AnyEditor): readonly ElementId[] | undefined {
  const [id, ...rest] = editor.selection.get();
  return id === undefined || rest.length > 0 || !editor.frames.isFrame(id)
    ? undefined
    : editor.frames.children(id);
}

function lockTargets(editor: AnyEditor): readonly ElementId[] {
  return editor.selection.get().filter((id) => editor.permissions.can('core.lock', id));
}

function orderCommand(
  id: string,
  label: string,
  run: (editor: AnyEditor, ids: readonly ElementId[]) => void,
): CommandDefinition {
  return {
    id,
    label,
    run: (_args, { editor }) => run(editor, editor.selection.get()),
    canRun: (_args, { editor }) =>
      editor.selection.get().some((id) => editor.order.eligible([id]).length > 0),
  };
}

/** Two Escapes within this window leave zen mode, like VS Code. */
const ZEN_EXIT_WINDOW = 500;

export function builtinCommands(): readonly CommandDefinition[] {
  let lastCancel = Number.NEGATIVE_INFINITY;
  return [
    {
      id: 'core.undo',
      label: 'Undo',
      run: (_args, { editor }) => editor.history.undo(),
      canRun: (_args, { editor }) => editor.history.canUndo(),
    },
    {
      id: 'core.redo',
      label: 'Redo',
      run: (_args, { editor }) => editor.history.redo(),
      canRun: (_args, { editor }) => editor.history.canRedo(),
    },
    {
      id: 'core.selectAll',
      label: 'Select all',
      run: (_args, { editor }) => editor.selection.selectAll(),
    },
    {
      id: 'core.clearSelection',
      label: 'Clear selection',
      run: (_args, { editor }) => editor.selection.clear(),
      canRun: (_args, { editor }) => hasSelection(editor),
    },
    {
      id: 'core.delete',
      label: 'Delete',
      run: (_args, { editor }) => {
        const editing = editedPoints(editor);
        const element = editing === undefined ? undefined : editor.elements.get(editing.id);

        // Removing points that would leave fewer than two deletes the whole line instead.
        if (
          editing !== undefined &&
          element !== undefined &&
          linearWorldPoints(element).length - editing.selectedPoints.length >= 2
        ) {
          editor.linear.removePoints(editing.id, editing.selectedPoints);
          return;
        }

        editor.transform.delete(editor.selection.get());
      },
      canRun: (_args, { editor }) => eligibleSelection(editor, 'delete'),
    },
    {
      id: 'core.duplicate',
      label: 'Duplicate',
      run: (_args, { editor }) => {
        const ids = editor.transform.duplicate(editor.selection.get());
        editor.selection.set(ids);
      },
      canRun: (_args, { editor }) => eligibleSelection(editor, 'duplicate'),
    },
    {
      id: 'core.flipHorizontal',
      label: 'Flip horizontal',
      run: (_args, { editor }) => editor.transform.flip(editor.selection.get(), 'horizontal'),
      canRun: (_args, { editor }) => eligibleSelection(editor, 'flip'),
    },
    {
      id: 'core.flipVertical',
      label: 'Flip vertical',
      run: (_args, { editor }) => editor.transform.flip(editor.selection.get(), 'vertical'),
      canRun: (_args, { editor }) => eligibleSelection(editor, 'flip'),
    },
    {
      id: 'core.lock.toggle',
      label: 'Lock or unlock',
      run: (_args, { editor }) => {
        const ids = lockTargets(editor);
        const lock = !ids.every((id) => editor.elements.get(id)?.locked === true);
        editor.transact(
          (transaction) => {
            for (const id of ids) {
              transaction.elements.update(id, { locked: lock });
            }
          },
          { label: lock ? 'Lock' : 'Unlock' },
        );
      },
      canRun: (_args, { editor }) => lockTargets(editor).length > 0,
    },
    {
      id: 'core.zen.toggle',
      label: 'Zen mode',
      run: (_args, { editor }) =>
        editor.modes.setPresentation({ zen: !editor.modes.presentation().zen }),
    },
    {
      id: 'core.nudge',
      label: 'Nudge',
      run: (args, { editor }) => {
        if (!isNudgeArgs(args)) {
          return;
        }

        const settings = editor.input.settings();
        const grid = editor.grid.geometry();
        const cell =
          grid !== undefined && editor.snapping.gridActive() ? cellSpacing(grid) : undefined;
        const step =
          cell !== undefined
            ? cell * (args.large === true ? 5 : 1)
            : args.large === true
              ? settings.nudgeLarge
              : settings.nudge;
        const editing = editedPoints(editor);

        if (editing !== undefined) {
          editor.linear.movePoints(
            editing.id,
            editing.selectedPoints,
            { x: args.x * step, y: args.y * step },
            { history: 'merge', mergeKey: 'core.nudge', label: 'Nudge points' },
          );
          return;
        }

        editor.transform.move(
          editor.selection.get(),
          { x: args.x * step, y: args.y * step },
          { history: 'merge', mergeKey: 'core.nudge', label: 'Nudge' },
        );
      },
      canRun: (args, { editor }) => isNudgeArgs(args) && eligibleSelection(editor, 'move'),
    },
    {
      id: 'core.align',
      label: 'Align',
      run: (args, { editor }) => {
        const edge = readString(args, 'edge');

        if (isAlignEdge(edge)) {
          editor.transform.align(editor.selection.get(), edge);
        }
      },
      canRun: (_args, { editor }) => eligibleSelection(editor, 'move', 2),
    },
    {
      id: 'core.distribute',
      label: 'Distribute',
      run: (args, { editor }) => {
        const axis = readString(args, 'axis');

        if (axis === 'horizontal' || axis === 'vertical') {
          editor.transform.distribute(editor.selection.get(), axis);
        }
      },
      canRun: (_args, { editor }) => eligibleSelection(editor, 'move', 3),
    },
    {
      id: 'core.cancel',
      label: 'Cancel',
      run: (_args, { editor }) => {
        const now = Date.now();
        const twice = now - lastCancel < ZEN_EXIT_WINDOW;
        lastCancel = twice ? Number.NEGATIVE_INFINITY : now;

        if (twice && editor.modes.presentation().zen) {
          editor.modes.setPresentation({ zen: false });
          return;
        }

        if (editor.interactions.cancel()) {
          return;
        }

        if (editor.linear.editing() !== undefined) {
          editor.linear.exit();
          return;
        }

        if (editor.images.cropping() !== undefined) {
          editor.images.stopCrop();
          return;
        }

        if (editor.selection.editingGroup() !== undefined) {
          editor.selection.exitGroup();
          return;
        }

        if (editor.tools.active() !== SELECT_TOOL_ID && !editor.tools.locked()) {
          editor.tools.activate(SELECT_TOOL_ID);
          return;
        }

        editor.selection.clear();
      },
    },
    {
      id: 'core.tool.activate',
      label: 'Activate tool',
      run: (args, { editor }) => {
        const id = readString(args, 'id');

        if (id !== undefined) {
          editor.tools.activate(id);
        }
      },
      canRun: (args, { editor }) => {
        const id = readString(args, 'id');
        return id !== undefined && editor.tools.isAvailable(id);
      },
    },
    {
      id: 'core.tool.toggleLock',
      label: 'Toggle tool lock',
      run: (_args, { editor }) => editor.tools.setLocked(!editor.tools.locked()),
    },
    {
      id: 'core.group',
      label: 'Group',
      run: (_args, { editor }) => {
        const editing = editor.selection.editingGroup();
        const groupId = editor.groups.group(
          editor.selection.get(),
          editing === undefined ? {} : { parentId: editing },
        );
        editor.selection.set(editor.groups.members(groupId, { deep: true }));
      },
      canRun: (_args, { editor }) => groupTargets(editor).length >= 2,
    },
    {
      id: 'core.ungroup',
      label: 'Ungroup',
      run: (_args, { editor }) => {
        const members = new Set<ElementId>();

        for (const groupId of selectedGroups(editor)) {
          editor.groups.ungroup(groupId).forEach((id) => members.add(id));
        }

        editor.selection.set([...members]);
      },
      canRun: (_args, { editor }) => selectedGroups(editor).length > 0,
    },
    orderCommand('core.bringForward', 'Bring forward', (editor, ids) =>
      editor.order.bringForward(ids),
    ),
    orderCommand('core.sendBackward', 'Send backward', (editor, ids) =>
      editor.order.sendBackward(ids),
    ),
    orderCommand('core.bringToFront', 'Bring to front', (editor, ids) =>
      editor.order.bringToFront(ids),
    ),
    orderCommand('core.sendToBack', 'Send to back', (editor, ids) => editor.order.sendToBack(ids)),
    {
      id: 'core.moveToLayer',
      label: 'Move to layer',
      run: (args, { editor }) => {
        const layerId = readString(args, 'layerId');

        if (layerId !== undefined) {
          editor.layers.moveElements(editor.selection.get(), asLayerId(layerId));
        }
      },
      canRun: (args, { editor }) => {
        const layerId = readString(args, 'layerId');
        return (
          layerId !== undefined &&
          editor.layers.get(asLayerId(layerId)) !== undefined &&
          editor.permissions.can('core.create', { layer: asLayerId(layerId) }) &&
          editor.selection.get().some((id) => editor.permissions.can('core.move-layer', id))
        );
      },
    },
    {
      id: 'core.zoomIn',
      label: 'Zoom in',
      run: (_args, { editor }) => void editor.viewport.zoomIn(),
    },
    {
      id: 'core.zoomOut',
      label: 'Zoom out',
      run: (_args, { editor }) => void editor.viewport.zoomOut(),
    },
    {
      id: 'core.resetZoom',
      label: 'Reset zoom',
      run: (_args, { editor }) => void editor.viewport.resetZoom(),
    },
    {
      id: 'core.zoomToFit',
      label: 'Zoom to fit',
      run: (_args, { editor }) => void editor.viewport.zoomToFit(),
    },
    {
      id: 'core.style.apply',
      label: 'Apply style',
      run: (args, { editor }) => {
        if (isStylePatch(args)) {
          editor.styles.apply(editor.selection.get(), args);
        }
      },
      canRun: (args, { editor }) => hasSelection(editor) && isStylePatch(args),
    },
    {
      id: 'core.style.copy',
      label: 'Copy style',
      run: (_args, { editor }) => {
        const id = editor.selection.get()[0];

        if (id !== undefined) {
          editor.styles.copy(id);
        }
      },
      canRun: (_args, { editor }) => editor.selection.get().length === 1,
    },
    {
      id: 'core.style.paste',
      label: 'Paste style',
      run: (_args, { editor }) => void editor.styles.paste(editor.selection.get()),
      canRun: (_args, { editor }) =>
        hasSelection(editor) && editor.styles.clipboard() !== undefined,
    },
    {
      id: 'core.text.edit',
      label: 'Edit text',
      run: (_args, { editor }) => {
        const id = editor.selection.get()[0];

        if (id === undefined) {
          return;
        }

        if (selectedLinear(editor).length === 1 && editor.linear.editing() === undefined) {
          editor.linear.edit(id);
          return;
        }

        if (editor.images.canCrop(id)) {
          if (editor.images.cropping() === undefined) {
            editor.images.startCrop(id);
          } else {
            editor.images.stopCrop();
          }

          return;
        }

        editor.text.startEditing(id, { selection: 'all' });
      },
      canRun: (_args, { editor }) => {
        const selected = editor.selection.get();
        const id = selected[0];
        return (
          editor.tools.active() === SELECT_TOOL_ID &&
          selected.length === 1 &&
          id !== undefined &&
          editor.text.editing() === undefined &&
          ((selectedLinear(editor).length === 1 && editor.linear.editing() === undefined) ||
            editor.images.canCrop(id) ||
            editor.text.canEdit(id))
        );
      },
    },
    {
      id: 'core.image.crop',
      label: 'Crop image',
      run: (_args, { editor }) => {
        const id = editor.selection.get()[0];

        if (id !== undefined) {
          editor.images.startCrop(id);
        }
      },
      canRun: (_args, { editor }) => {
        const selected = editor.selection.get();
        return (
          selected.length === 1 && selected[0] !== undefined && editor.images.canCrop(selected[0])
        );
      },
    },
    {
      id: 'core.image.resetCrop',
      label: 'Reset crop',
      run: (_args, { editor }) => editor.images.resetCrop(editor.selection.get()),
      canRun: (_args, { editor }) => editor.selection.get().some((id) => editor.images.canCrop(id)),
    },
    {
      id: 'core.image.replace',
      label: 'Replace image',
      run: (_args, { editor }) => {
        const id = editor.selection.get()[0];
        const pick = editor.assets.settings().pickFiles;

        if (id === undefined || pick === undefined) {
          return;
        }

        void pick({ multiple: false })
          .then(([file]) => (file === undefined ? undefined : editor.images.replace(id, file)))
          .catch((error: unknown) =>
            editor.events.reportError(toError(error), 'core.image.replace'),
          );
      },
      canRun: (_args, { editor }) => {
        const selected = editor.selection.get();
        const element =
          selected.length === 1 && selected[0] !== undefined
            ? editor.elements.get(selected[0])
            : undefined;
        return (
          element?.type === 'core.image' &&
          editor.assets.settings().pickFiles !== undefined &&
          editor.permissions.can('core.edit.content', element.id)
        );
      },
    },
    {
      id: 'core.image.setMask',
      label: 'Set image mask',
      run: (args, { editor }) => {
        const mask = readString(args, 'mask');

        if (mask !== undefined) {
          editor.images.setMask(editor.selection.get(), mask);
        }
      },
    },
    {
      id: 'core.copy',
      label: 'Copy',
      run: (_args, { editor }) =>
        editor.clipboard
          .copyToSystem()
          .catch((error: unknown) => editor.events.reportError(toError(error), 'core.copy')),
      canRun: (_args, { editor }) => hasSelection(editor),
    },
    {
      id: 'core.cut',
      label: 'Cut',
      run: (_args, { editor }) =>
        editor.clipboard
          .cutToSystem()
          .catch((error: unknown) => editor.events.reportError(toError(error), 'core.cut')),
      canRun: (_args, { editor }) => eligibleSelection(editor, 'delete'),
    },
    {
      id: 'core.paste',
      label: 'Paste',
      run: (_args, { editor }) =>
        editor.clipboard
          .pasteFromSystem()
          .catch((error: unknown) => editor.events.reportError(toError(error), 'core.paste')),
    },
    {
      id: 'core.grid.toggle',
      label: 'Toggle grid',
      run: (_args, { editor }) => {
        const grid = editor.grid.get();

        if (grid.type === 'none') {
          editor.grid.set({ type: 'square', visible: true });
        } else {
          editor.grid.set({ visible: !grid.visible });
        }
      },
      canRun: (_args, { editor }) => editor.permissions.can('core.manage-grid'),
    },
    {
      id: 'core.grid.setType',
      label: 'Set grid type',
      run: (args, { editor }) => {
        const type = readString(args, 'type');

        if (type === 'none') {
          editor.grid.clear();
        } else if (type !== undefined) {
          editor.grid.set({ type: type as GridType });
        }
      },
      canRun: (_args, { editor }) => editor.permissions.can('core.manage-grid'),
    },
    {
      id: 'core.snapping.toggle',
      label: 'Toggle snapping',
      run: (_args, { editor }) => {
        editor.snapping.configure({ enabled: !editor.snapping.settings().enabled });
      },
    },
    {
      id: 'core.snapping.objects.toggle',
      label: 'Snap to objects',
      run: (_args, { editor }) => {
        const { enabled, objects } = editor.snapping.settings();
        editor.snapping.configure({ enabled: true, objects: !(enabled && objects) });
      },
    },
    {
      id: 'core.snapping.midpoints.toggle',
      label: 'Snap to midpoints',
      run: (_args, { editor }) => {
        const { enabled, connectionPoints } = editor.snapping.settings();
        editor.snapping.configure({
          enabled: true,
          connectionPoints: !(enabled && connectionPoints),
        });
      },
    },
    {
      id: 'core.bindings.toggle',
      label: 'Arrow binding',
      run: (_args, { editor }) => {
        editor.bindings.configure({ enabled: !editor.bindings.options().enabled });
      },
    },
    {
      id: 'core.view.toggle',
      label: 'View mode',
      run: (_args, { editor }) =>
        editor.modes.set(editor.modes.current() === 'view' ? 'edit' : 'view'),
    },
    {
      id: 'core.text.commit',
      label: 'Finish editing text',
      run: (_args, { editor }) => editor.text.stopEditing({ commit: true }),
      canRun: (_args, { editor }) => editor.text.editing() !== undefined,
    },
    {
      id: 'core.text.cancel',
      label: 'Cancel editing text',
      run: (_args, { editor }) => editor.text.stopEditing({ commit: false }),
      canRun: (_args, { editor }) => editor.text.editing() !== undefined,
    },
    {
      id: 'core.text.unbind',
      label: 'Unbind text',
      run: (_args, { editor }) => void editor.text.unbindLabels(editor.selection.get()),
      canRun: (_args, { editor }) =>
        editor.selection.get().some((id) => editor.text.canUnbindLabel(id)),
    },
    {
      id: 'core.frame.selectChildren',
      label: 'Select all elements in frame',
      // Like select all, locked elements are left out.
      run: (_args, { editor }) =>
        editor.selection.set(
          (selectedFrameChildren(editor) ?? []).filter((id) => !editor.elements.isLocked(id)),
        ),
      canRun: (_args, { editor }) => (selectedFrameChildren(editor)?.length ?? 0) > 0,
    },
    {
      id: 'core.frame.removeChildren',
      label: 'Remove all elements from frame',
      run: (_args, { editor }) =>
        editor.frames.assign(selectedFrameChildren(editor) ?? [], undefined, {
          label: 'Remove all elements from frame',
        }),
      canRun: (_args, { editor }) => (selectedFrameChildren(editor)?.length ?? 0) > 0,
    },
    {
      id: 'core.frame.wrap',
      label: 'Wrap selection in frame',
      run: (_args, { editor }) =>
        editor.selection.set([editor.frames.wrap(editor.selection.get())]),
      // Frames do not nest, so a selection with a frame cannot be wrapped (as in Excalidraw).
      canRun: (_args, { editor }) =>
        hasSelection(editor) &&
        editor.selection.get().every((id) => {
          const element = editor.elements.get(id);
          return (
            element !== undefined &&
            !isFrame(element) &&
            editor.permissions.can('core.create', { layer: element.layerId })
          );
        }),
    },
    {
      id: 'core.text.refit',
      label: 'Refit text',
      run: (_args, { editor }) => {
        const selected = editor.selection.get();
        editor.text.refit(selected.length === 0 ? undefined : selected);
      },
    },
    {
      id: 'core.linear.edit',
      label: 'Edit line or arrow points',
      run: (_args, { editor }) => {
        const id = editor.selection.get()[0];

        if (id !== undefined) {
          editor.linear.edit(id);
        }
      },
      canRun: (_args, { editor }) =>
        editor.tools.active() === SELECT_TOOL_ID &&
        editor.selection.get().length === 1 &&
        selectedLinear(editor).length === 1 &&
        editor.linear.editing() === undefined,
    },
    {
      id: 'core.linear.toggleCurved',
      label: 'Toggle curved',
      run: (_args, { editor }) => {
        const elements = curvable(editor);
        const curved = elements.every((element) => isLinearCurved(element));
        editor.linear.setCurved(
          elements.map((element) => element.id),
          !curved,
        );
      },
      canRun: (_args, { editor }) => curvable(editor).length > 0,
    },
    {
      id: 'core.bindings.unbind',
      label: 'Unbind',
      run: (_args, { editor }) =>
        editor.transact(
          () => {
            for (const id of selectedConnectors(editor)) {
              editor.bindings.unbind(id);
            }
          },
          { label: 'Unbind' },
        ),
      canRun: (_args, { editor }) =>
        selectedConnectors(editor).some((id) => {
          const bindings = editor.bindings.get(id);
          return bindings.start !== null || bindings.end !== null;
        }),
    },
    {
      id: 'core.arrowheads.swap',
      label: 'Swap arrowheads',
      run: (_args, { editor }) => {
        const summary = editor.styles.get(editor.selection.get());
        const start = summary.keys.startArrowhead;
        const end = summary.keys.endArrowhead;

        if (start?.state === 'uniform' && end?.state === 'uniform') {
          editor.styles.apply(editor.selection.get(), {
            startArrowhead: end.value,
            endArrowhead: start.value,
          });
          return;
        }

        editor.transact(
          () => {
            for (const id of editor.selection.get()) {
              const style = editor.styles.get([id]).keys;
              const head = style.startArrowhead;
              const tail = style.endArrowhead;

              if (head?.state === 'uniform' && tail?.state === 'uniform') {
                editor.styles.apply([id], {
                  startArrowhead: tail.value,
                  endArrowhead: head.value,
                });
              }
            }
          },
          { label: 'Swap arrowheads' },
        );
      },
      canRun: (_args, { editor }) => {
        const state = editor.styles.get(editor.selection.get()).keys.endArrowhead?.state;
        return state !== undefined && state !== 'unsupported';
      },
    },
    {
      id: 'core.zoomToSelection',
      label: 'Zoom to selection',
      run: (_args, { editor }) => void editor.viewport.zoomToElements(editor.selection.get()),
      canRun: (_args, { editor }) => hasSelection(editor),
    },
  ];
}

export function registerBuiltinCommands(commands: CommandsApi): void {
  for (const command of builtinCommands()) {
    commands.register(command);
  }
}

export function bindDefaultShortcuts(keymap: KeymapApi): void {
  const bindings: readonly [string, string, unknown?, boolean?][] = [
    ['Escape', 'core.cancel'],
    ['Delete', 'core.delete'],
    ['Backspace', 'core.delete'],
    ['Mod+A', 'core.selectAll'],
    ['Mod+D', 'core.duplicate'],
    ['Shift+H', 'core.flipHorizontal'],
    ['Shift+V', 'core.flipVertical'],
    ['Mod+Z', 'core.undo', undefined, true],
    ['Mod+Shift+Z', 'core.redo', undefined, true],
    ['Ctrl+Y', 'core.redo', undefined, true],
    ['Mod++', 'core.zoomIn', undefined, true],
    ['Mod+=', 'core.zoomIn', undefined, true],
    ['Mod+Shift+=', 'core.zoomIn', undefined, true],
    ['Mod+-', 'core.zoomOut', undefined, true],
    ['Shift+0', 'core.resetZoom'],
    ['Mod+0', 'core.resetZoom'],
    ['Shift+1', 'core.zoomToFit'],
    ['Shift+2', 'core.zoomToSelection'],
    ['Q', 'core.tool.toggleLock'],
    ['Mod+G', 'core.group'],
    ['Mod+Shift+G', 'core.ungroup'],
    ['Mod+]', 'core.bringForward', undefined, true],
    ['Mod+[', 'core.sendBackward', undefined, true],
    ['Mod+ArrowUp', 'core.bringForward', undefined, true],
    ['Mod+ArrowDown', 'core.sendBackward', undefined, true],
    ['Mod+Shift+]', 'core.bringToFront'],
    ['Mod+Shift+[', 'core.sendToBack'],
    ['Mod+Shift+L', 'core.lock.toggle'],
    ['Alt+Z', 'core.zen.toggle'],
    ['ArrowLeft', 'core.nudge', { x: -1, y: 0 }, true],
    ['ArrowRight', 'core.nudge', { x: 1, y: 0 }, true],
    ['ArrowUp', 'core.nudge', { x: 0, y: -1 }, true],
    ['ArrowDown', 'core.nudge', { x: 0, y: 1 }, true],
    ['Shift+ArrowLeft', 'core.nudge', { x: -1, y: 0, large: true }, true],
    ['Shift+ArrowRight', 'core.nudge', { x: 1, y: 0, large: true }, true],
    ['Shift+ArrowUp', 'core.nudge', { x: 0, y: -1, large: true }, true],
    ['Shift+ArrowDown', 'core.nudge', { x: 0, y: 1, large: true }, true],
    ['Enter', 'core.text.edit'],
    ['Mod+Enter', 'core.linear.edit'],
    ["Mod+'", 'core.grid.toggle'],
    ["Mod+Shift+'", 'core.snapping.toggle'],
    ['Alt+S', 'core.snapping.objects.toggle'],
    ['Alt+R', 'core.view.toggle'],
    ['Mod+Alt+C', 'core.style.copy'],
    ['Mod+Alt+V', 'core.style.paste'],
  ];

  for (const [shortcut, commandId, args, repeat] of bindings) {
    keymap.bind(shortcut, commandId, {
      ...(args === undefined ? {} : { args }),
      ...(repeat === undefined ? {} : { repeat }),
    });
  }
}
