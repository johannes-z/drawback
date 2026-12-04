import { NotFoundError, ValidationError } from '../errors.js';
import { applyMatrix, elementMatrix } from '../geometry/matrix.js';
import { boxUnion } from '../geometry/boxes.js';
import type { BoundsKind, Box, Point } from '../geometry/types.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { InteractionsApi } from '../interactions/interactions.js';
import type { ElementId, GroupId } from '../model/ids.js';
import type { ElementRecord } from '../model/types.js';
import {
  CORNER_HANDLES,
  RESIZE_HANDLES,
  boxOrientedBox,
  elementOrientedBox,
  expandOrientedBox,
  handlePosition,
  rotatePoint,
  type OrientedBox,
  type ResizeHandle,
} from '../transform/math.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  elements: true;
  events: 'on';
  groups: true;
  layers: 'effective';
  permissions: 'can';
  transform: 'eligible';
  viewport: 'get';
}>;

export interface SelectionHandle {
  readonly id: string;
  readonly kind: 'resize' | 'rotate' | 'custom' | 'point' | 'midpoint';
  readonly position: Point;
  readonly cursor: string;
  readonly handle?: ResizeHandle;
  readonly elementId?: ElementId;
  /** Point index for `point` handles; segment start index for `midpoint` handles. */
  readonly index?: number;
  /** Set on `point` handles whose point is selected in edit mode. */
  readonly selected?: boolean;
  /** Side handles cover the whole side; `position` is its midpoint and no knob is drawn. */
  readonly span?: readonly [Point, Point];
}

/** Replaces the box handles; `boxHandles(gap)` returns them, with the knobs `gap` pixels further out. */
export type SelectionHandleOverride = (
  records: readonly ElementRecord[],
  boxHandles: (gap: number) => readonly SelectionHandle[],
) => readonly SelectionHandle[] | undefined;

export interface SelectionOptions {
  readonly marquee: 'contain' | 'intersect';
  readonly handleSize: number;
  readonly rotateHandleOffset: number;
  /** Screen pixels between the selected shapes and their outline and handles (default 4). */
  readonly padding: number;
}

export interface SelectionChangeEvent {
  readonly selection: readonly ElementId[];
  readonly previous: readonly ElementId[];
  readonly editingGroup?: GroupId;
}

export interface SelectionApi {
  get(): readonly ElementId[];
  has(id: ElementId): boolean;
  isSelectable(id: ElementId): boolean;
  editingGroup(): GroupId | undefined;
  enterGroup(id: GroupId): void;
  exitGroup(): GroupId | undefined;
  set(ids: readonly ElementId[]): void;
  add(ids: readonly ElementId[]): void;
  remove(ids: readonly ElementId[]): void;
  toggle(ids: readonly ElementId[]): void;
  selectAll(): void;
  clear(): void;
  elements(): readonly ElementRecord[];
  bounds(kind?: BoundsKind): Box | undefined;
  outline(): OrientedBox | undefined;
  outlines(): readonly OrientedBox[];
  handles(): readonly SelectionHandle[];
  configure(options: Partial<SelectionOptions>): SelectionOptions;
  options(): SelectionOptions;
  subscribe(listener: (event: SelectionChangeEvent) => void): () => void;
}

const RESIZE_CURSORS: Readonly<Record<ResizeHandle, number>> = {
  e: 0,
  se: 45,
  s: 90,
  sw: 135,
  w: 180,
  nw: 225,
  n: 270,
  ne: 315,
};

const CURSOR_NAMES = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];

function resizeCursor(handle: ResizeHandle, rotation: number): string {
  const degrees = (RESIZE_CURSORS[handle] + (rotation * 180) / Math.PI + 360 * 4) % 180;
  const index = Math.round(degrees / 45) % 4;
  return CURSOR_NAMES[index] ?? 'move';
}

export class SelectionController {
  readonly api: SelectionApi;
  #ids: readonly ElementId[] = Object.freeze([]);
  /** The same ids, for O(1) membership checks. */
  #idSet: ReadonlySet<ElementId> = new Set();
  #editing: GroupId | undefined;
  #handleOverride: SelectionHandleOverride | undefined;
  #lastEditing: GroupId | undefined;
  #settings: SelectionOptions = Object.freeze({
    marquee: 'contain',
    handleSize: 10,
    rotateHandleOffset: 20,
    padding: 4,
  });

  readonly #host: EditingHost<HostEditor>;
  readonly #interactions: InteractionsApi;

  constructor(host: EditingHost<HostEditor>, interactions: InteractionsApi) {
    this.#host = host;
    this.#interactions = interactions;
    this.api = {
      get: () => this.#ids,
      has: (id) => this.#idSet.has(id),
      isSelectable: (id) => this.isSelectable(id),
      editingGroup: () => this.#editing,
      enterGroup: (id) => {
        if (this.#host.editor.groups.get(id) === undefined) {
          throw new NotFoundError(`Group "${id}" does not exist.`);
        }

        this.#editing = id;
        this.#publish(this.#ids);
      },
      exitGroup: () => this.#exitGroup(),
      set: (ids) => this.#replace(this.#validated(ids)),
      add: (ids) => this.#replace([...this.#ids, ...this.#validated(ids)]),
      remove: (ids) => {
        const removed = new Set(ids);
        this.#replace(this.#ids.filter((id) => !removed.has(id)));
      },
      toggle: (ids) => {
        const toggled = this.#validated(ids);
        const removed = new Set(toggled.filter((id) => this.#idSet.has(id)));
        this.#replace([
          ...this.#ids.filter((id) => !removed.has(id)),
          ...toggled.filter((id) => !removed.has(id)),
        ]);
      },
      selectAll: () => {
        const editor = this.#host.editor;
        this.#editing = undefined;
        this.#replace(
          editor.elements
            .inRenderOrder()
            .filter(
              (element) => !editor.elements.isLocked(element.id) && this.isSelectable(element.id),
            )
            .map((element) => element.id),
          true,
        );
      },
      clear: () => {
        this.#editing = undefined;
        this.#replace([], true);
      },
      elements: () => this.#records(),
      bounds: (kind = 'geometric') => this.#bounds(kind),
      outline: () => this.#outline(),
      outlines: () => this.#records().map((element) => elementOrientedBox(element)),
      handles: () => this.#handles(),
      configure: (options) => this.#configure(options),
      options: () => this.#settings,
      subscribe: (listener) => this.#host.editor.events.on('selection.change', listener),
    };
  }

  prune(): void {
    const editingMissing =
      this.#editing !== undefined && this.#host.editor.groups.get(this.#editing) === undefined;

    if (editingMissing) {
      this.#editing = undefined;
    }

    const next = this.#ids.filter((id) => this.isSelectable(id));

    if (next.length !== this.#ids.length || editingMissing) {
      this.#replace(next, true);
    }
  }

  isSelectable(id: ElementId): boolean {
    const editor = this.#host.editor;
    const element = editor.elements.get(id);
    return (
      element !== undefined &&
      !element.hidden &&
      !editor.layers.effective(element.layerId).hidden &&
      editor.elements.capabilities(id).select &&
      editor.permissions.can('core.view', id) &&
      editor.permissions.can('core.select', id)
    );
  }

  clearSilently(): void {
    this.#editing = undefined;
    this.#replace([], true);
  }

  #exitGroup(): GroupId | undefined {
    const current = this.#editing;

    if (current === undefined) {
      return undefined;
    }

    const editor = this.#host.editor;
    this.#editing = editor.groups.get(current)?.parentId;
    const members = editor.groups
      .members(current, { deep: true })
      .filter((id) => this.isSelectable(id));
    this.#replace(members, true);
    return this.#editing;
  }

  #validated(ids: readonly ElementId[]): readonly ElementId[] {
    const editor = this.#host.editor;
    const result: ElementId[] = [];

    for (const id of ids) {
      const element = editor.elements.get(id);

      if (element === undefined) {
        throw new NotFoundError(`Element "${id}" does not exist.`);
      }

      if (this.isSelectable(id)) {
        result.push(id);
      }
    }

    return result;
  }

  #replace(ids: readonly ElementId[], force = false): void {
    const next = Object.freeze([...new Set(ids)]);
    const same =
      next.length === this.#ids.length && next.every((id, index) => this.#ids[index] === id);

    if (same && (!force || this.#lastEditing === this.#editing)) {
      return;
    }

    this.#publish(next);
  }

  #publish(next: readonly ElementId[]): void {
    const previous = this.#ids;
    this.#ids = next;
    this.#idSet = new Set(next);
    this.#lastEditing = this.#editing;
    this.#host.emit(
      'selection.change',
      Object.freeze({
        selection: next,
        previous,
        ...(this.#editing === undefined ? {} : { editingGroup: this.#editing }),
      }),
    );
  }

  #records(): readonly ElementRecord[] {
    return this.#ids
      .map((id) => this.#interactions.effective(id))
      .filter((element): element is ElementRecord => element !== undefined);
  }

  #isLocked(element: ElementRecord): boolean {
    return this.#host.editor.elements.isLocked(element.id);
  }

  #bounds(kind: BoundsKind): Box | undefined {
    let bounds: Box | undefined;

    for (const element of this.#records()) {
      bounds = boxUnion(bounds, this.#host.editor.elements.boundsFor(element, kind));
    }

    return bounds;
  }

  #outline(): OrientedBox | undefined {
    const records = this.#records();

    if (records.length === 0) {
      return undefined;
    }

    const single = records[0];

    if (records.length === 1 && single !== undefined) {
      return elementOrientedBox(single);
    }

    const bounds = this.#bounds('geometric');
    return bounds === undefined ? undefined : boxOrientedBox(bounds);
  }

  setHandleOverride(override: SelectionHandleOverride | undefined): void {
    this.#handleOverride = override;
  }

  #handles(): readonly SelectionHandle[] {
    const records = this.#records().filter((element) => !this.#isLocked(element));

    if (records.length === 0 || records.length !== this.#ids.length) {
      return [];
    }

    return (
      this.#handleOverride?.(records, (gap) => this.#boxHandles(records, gap)) ??
      this.#boxHandles(records, 0)
    );
  }

  #boxHandles(records: readonly ElementRecord[], gap: number): readonly SelectionHandle[] {
    const editor = this.#host.editor;
    const outline = this.#outline();

    if (outline === undefined) {
      return [];
    }

    const ids = records.map((element) => element.id);
    const capabilities = records.map((element) => editor.elements.capabilities(element.id));
    const zoom = editor.viewport.get().zoom;
    const handles: SelectionHandle[] = [];
    const single = records.length === 1 ? records[0] : undefined;
    const resizeModes = capabilities.map((capability) => capability.resize);
    const canResize = editor.transform.eligible(ids, 'resize').length === ids.length;
    const canRotate = editor.transform.eligible(ids, 'rotate').length === ids.length;
    const resizeHandles: readonly ResizeHandle[] =
      resizeModes.includes('none') || !canResize
        ? []
        : single !== undefined && resizeModes[0] === 'free'
          ? RESIZE_HANDLES
          : CORNER_HANDLES;

    // Handles sit on the padded outline, like Excalidraw's selection box around the shape.
    const padded = expandOrientedBox(outline, this.#settings.padding / zoom);
    const knobs = expandOrientedBox(outline, (this.#settings.padding + gap) / zoom);
    const [nw, ne, se, sw] = padded.corners;
    const sides: Partial<Record<ResizeHandle, readonly [Point, Point]>> = {
      n: [nw, ne],
      e: [ne, se],
      s: [se, sw],
      w: [sw, nw],
    };

    for (const handle of resizeHandles) {
      const span = sides[handle];
      handles.push({
        id: handle,
        kind: 'resize',
        handle,
        position: handlePosition(span === undefined ? knobs : padded, handle),
        cursor: resizeCursor(handle, outline.rotation),
        ...(span === undefined ? {} : { span }),
      });
    }

    if (canRotate && capabilities.every((capability) => capability.rotate)) {
      const top = {
        x: padded.center.x,
        y: padded.center.y - padded.height / 2,
      };
      handles.push({
        id: 'rotate',
        kind: 'rotate',
        position: rotatePoint(
          { x: top.x, y: top.y - this.#settings.rotateHandleOffset / zoom },
          padded.center,
          padded.rotation,
        ),
        cursor: 'grab',
      });
    }

    if (single !== undefined) {
      const definition = editor.elements.definitionOf(single.type);

      if (
        definition?.handles !== undefined &&
        editor.elements.isKnown(single.type) &&
        editor.permissions.can('core.interact', single.id)
      ) {
        try {
          const matrix = elementMatrix(single);

          for (const custom of definition.handles(single)) {
            handles.push({
              id: custom.id,
              kind: 'custom',
              position: applyMatrix(matrix, custom.position),
              cursor: custom.cursor ?? 'pointer',
              elementId: single.id,
            });
          }
        } catch (error) {
          this.#host.report(error, `handles:${single.type}`);
        }
      }
    }

    return handles;
  }

  #configure(options: Partial<SelectionOptions>): SelectionOptions {
    const next = { ...this.#settings, ...options };

    if (
      (next.marquee !== 'contain' && next.marquee !== 'intersect') ||
      !Number.isFinite(next.handleSize) ||
      next.handleSize <= 0 ||
      !Number.isFinite(next.rotateHandleOffset) ||
      next.rotateHandleOffset < 0 ||
      !Number.isFinite(next.padding) ||
      next.padding < 0
    ) {
      throw new ValidationError('Selection options are invalid.');
    }

    this.#settings = Object.freeze(next);
    return this.#settings;
  }
}
