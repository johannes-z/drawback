import { pinSharedEnds } from '../bindings/derive.js';
import {
  bindingDisabled,
  gestureBindingOptions,
  showBindingCandidate,
} from '../bindings/overlay.js';
import type { Binding, ConnectorEnd } from '../bindings/types.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { ElementUpdate, TransactionOptions } from '../editor.js';
import { CapabilityError, NotFoundError, ValidationError } from '../errors.js';
import { distance } from '../geometry/shapes.js';
import type { Point } from '../geometry/types.js';
import type { ToolPointerEvent } from '../input/types.js';
import type { PointerSession } from '../model/elements.js';
import type { ElementId } from '../model/ids.js';
import {
  ARROW_TYPE,
  LINE_TYPE,
  MAX_LINEAR_POINTS,
  elbowArrowUpdate,
  elbowFixedSegmentsWorld,
  isArrowElbowed,
  isLinearClosed,
  isLinearCurved,
  isLinearElement,
  linearUpdateFromWorld,
  linearWorldPoints,
} from '../model/linear.js';
import type { ElbowSegment } from './elbow.js';
import type { ElementRecord, JsonObject } from '../model/types.js';
import type { SelectionHandle } from '../selection/selection.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  bindings: 'candidate' | 'derive' | 'options';
  elements: 'definitionOf' | 'get' | 'isKnown' | 'isLocked';
  interactions: 'begin';
  overlays: 'add' | 'get' | 'remove' | 'update';
  permissions: 'can';
  selection: true;
  snapping: 'showGuides' | 'snapPoint';
  tools: 'active';
  transact: true;
  viewport: 'get';
}>;

export interface LinearOptions {
  /** Angle step in degrees used while Shift is held. */
  readonly angleStep: number;
  readonly midpointHandles: boolean;
}

export interface LinearEditState {
  readonly id: ElementId;
  readonly selectedPoints: readonly number[];
}

export interface LinearEditEvent {
  readonly editing: LinearEditState | undefined;
  readonly previous: LinearEditState | undefined;
}

export interface LinearMoveOptions extends TransactionOptions {
  /** Keep bindings on moved connector endpoints instead of detaching them. */
  readonly keepBindings?: boolean;
}

export interface LinearApi {
  edit(id: ElementId): void;
  exit(): void;
  editing(): LinearEditState | undefined;
  selectPoints(indices: readonly number[]): void;
  insertPoint(id: ElementId, index: number, world: Point, options?: TransactionOptions): void;
  removePoints(id: ElementId, indices: readonly number[], options?: TransactionOptions): void;
  movePoints(
    id: ElementId,
    indices: readonly number[],
    delta: Point,
    options?: LinearMoveOptions,
  ): void;
  setCurved(
    ids: ElementId | readonly ElementId[],
    curved: boolean,
    options?: TransactionOptions,
  ): void;
  /** Sets the arrow type; resets pinned elbow segments, and leaving elbow keeps only the ends. */
  setArrowType(
    ids: ElementId | readonly ElementId[],
    type: ArrowType,
    options?: TransactionOptions,
  ): void;
  /** Closes lines into polygons (or opens them); lines with fewer than three points are skipped. */
  setClosed(
    ids: ElementId | readonly ElementId[],
    closed: boolean,
    options?: TransactionOptions,
  ): void;
  configure(options: Partial<LinearOptions>): LinearOptions;
  options(): LinearOptions;
}

export type ArrowType = 'sharp' | 'curved' | 'elbow';

function samePoint(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) < 0.05 && Math.abs(a.y - b.y) < 0.05;
}

const DEFAULT_OPTIONS: LinearOptions = Object.freeze({
  angleStep: 15,
  midpointHandles: true,
});
const QUANTUM = 0.01;
/** Screen pixels a straight line needs for a bend handle, so short ones can still be moved. */
const MIN_BEND_LENGTH = 40;
/** Screen pixels that keep the resize knobs clear of the points in the corners. */
const BOX_HANDLE_GAP = 8;

/** Snaps `to` so the segment from `from` is a multiple of `stepDegrees`. */
export function snapToAngle(from: Point, to: Point, stepDegrees: number): Point {
  const length = Math.hypot(to.x - from.x, to.y - from.y);

  if (length === 0 || !(stepDegrees > 0)) {
    return to;
  }

  const step = (stepDegrees * Math.PI) / 180;
  const angle = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / step) * step;
  return {
    x: from.x + Math.cos(angle) * length,
    y: from.y + Math.sin(angle) * length,
  };
}

/** The middle of a segment, on the curve (Catmull-Rom at its center) for curved lines. */
function segmentMidpoint(element: ElementRecord, points: readonly Point[], index: number): Point {
  const count = points.length;
  const at = (position: number): Point =>
    points[
      isLinearClosed(element)
        ? (position + count) % count
        : Math.max(0, Math.min(count - 1, position))
    ] as Point;
  const [before, start, end, after] = [at(index - 1), at(index), at(index + 1), at(index + 2)];
  const bulge = isLinearCurved(element) && count > 2 ? 1 / 16 : 0;
  return {
    x: (start.x + end.x) / 2 + (start.x + end.x - before.x - after.x) * bulge,
    y: (start.y + end.y) / 2 + (start.y + end.y - before.y - after.y) * bulge,
  };
}

function sameIndices(left: readonly number[], right: readonly number[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export class LinearController {
  readonly api: LinearApi;
  #settings: LinearOptions = DEFAULT_OPTIONS;
  #state: LinearEditState | undefined;

  readonly #host: EditingHost<HostEditor>;

  constructor(host: EditingHost<HostEditor>) {
    this.#host = host;
    this.api = {
      edit: (id) => this.#edit(id),
      exit: () => this.#setState(undefined),
      editing: () => this.#state,
      selectPoints: (indices) => this.#selectPoints(indices),
      insertPoint: (id, index, world, options) => this.#insertPoint(id, index, world, options),
      removePoints: (id, indices, options) => this.#removePoints(id, indices, options),
      movePoints: (id, indices, delta, options) => this.#movePoints(id, indices, delta, options),
      setCurved: (ids, curved, options) => this.#setCurved(ids, curved, options),
      setClosed: (ids, closed, options) => this.#setClosed(ids, closed, options),
      setArrowType: (ids, type, options) => this.#setArrowType(ids, type, options),
      configure: (options) => this.#configure(options),
      options: () => this.#settings,
    };
  }

  /** Exits edit mode when the edited element is deleted, locked or no longer resizable. */
  revalidate(): void {
    const state = this.#state;

    if (state === undefined) {
      return;
    }

    const element = this.#host.editor.elements.get(state.id);

    if (element === undefined || !this.#canEdit(element)) {
      this.#setState(undefined);
      return;
    }

    const count = linearWorldPoints(element).length;
    const selected = state.selectedPoints.filter((index) => index < count);

    if (selected.length !== state.selectedPoints.length) {
      this.#setState({ id: state.id, selectedPoints: selected });
    }
  }

  handleSelectionChange(selection: readonly ElementId[]): void {
    if (this.#state !== undefined && (selection.length !== 1 || selection[0] !== this.#state.id)) {
      this.#setState(undefined);
    }
  }

  /** Point and midpoint handles; `undefined` keeps the default box handles. */
  handles(
    records: readonly ElementRecord[],
    boxHandles: (gap: number) => readonly SelectionHandle[],
  ): readonly SelectionHandle[] | undefined {
    const element = records.length === 1 ? records[0] : undefined;

    if (element === undefined || !isLinearElement(element) || !this.#canEdit(element)) {
      return undefined;
    }

    const points = linearWorldPoints(element);
    const editing = this.#state?.id === element.id;

    if (isArrowElbowed(element)) {
      return this.#elbowHandles(element, points);
    }

    const handles: SelectionHandle[] = points.map((position, index) => ({
      id: `point:${index}`,
      kind: 'point',
      index,
      position,
      ...(editing && this.#state?.selectedPoints.includes(index) === true
        ? { selected: true }
        : {}),
      cursor: 'move',
      elementId: element.id,
    }));

    // Like Excalidraw, bent lines only show segment handles in point editing.
    if (this.#settings.midpointHandles && (editing || points.length === 2)) {
      const zoom = this.#host.editor.viewport.get().zoom;
      const segments = isLinearClosed(element) ? points.length : points.length - 1;

      for (let index = 0; index < segments; index += 1) {
        const start = points[index] as Point;
        const end = points[(index + 1) % points.length] as Point;

        if (editing || distance(start, end) * zoom >= MIN_BEND_LENGTH) {
          handles.push({
            id: `midpoint:${index}`,
            kind: 'midpoint',
            index,
            position: segmentMidpoint(element, points, index),
            cursor: 'copy',
            elementId: element.id,
          });
        }
      }
    }

    // Straight lines have no box: their two points already resize and rotate them.
    if (!editing && points.length > 2) {
      handles.push(...boxHandles(BOX_HANDLE_GAP));
    }

    return handles;
  }

  #elbowHandles(element: ElementRecord, points: readonly Point[]): SelectionHandle[] {
    const last = points.length - 1;
    const handles: SelectionHandle[] = [0, last].map((index) => ({
      id: `point:${index}`,
      kind: 'point',
      index,
      position: points[index] as Point,
      cursor: 'move',
      elementId: element.id,
    }));

    for (let index = 1; index < last - 1; index += 1) {
      const start = points[index] as Point;
      const end = points[index + 1] as Point;
      handles.push({
        id: `segment:${index}`,
        kind: 'midpoint',
        index,
        position: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
        cursor: Math.abs(start.y - end.y) < 1e-6 ? 'ns-resize' : 'ew-resize',
        elementId: element.id,
      });
    }

    return handles;
  }

  #elbowSegmentSession(
    element: ElementRecord,
    index: number,
    down: ToolPointerEvent,
  ): PointerSession | undefined {
    const editor = this.#host.editor;
    const points = linearWorldPoints(element);
    const start = points[index];
    const end = points[index + 1];
    const first = points[0];
    const final = points.at(-1);

    if (start === undefined || end === undefined || first === undefined || final === undefined) {
      return undefined;
    }

    const horizontal = Math.abs(start.y - end.y) < 1e-6;
    const segmentIndexOf = (segment: ElbowSegment): number =>
      points.findIndex((point, position) => {
        const next = points[position + 1];
        return (
          next !== undefined && samePoint(point, segment.start) && samePoint(next, segment.end)
        );
      });
    const kept = elbowFixedSegmentsWorld(element).filter(
      (segment) => !(samePoint(segment.start, start) && samePoint(segment.end, end)),
    );
    const gesture = editor.interactions.begin({
      kind: 'linear-edit',
      elementIds: [element.id],
      toolId: editor.tools.active(),
      pointerId: down.pointerId,
    });

    const update = (event: ToolPointerEvent): void => {
      if (!gesture.isActive()) {
        return;
      }

      const offset = horizontal ? event.world.y - down.world.y : event.world.x - down.world.x;
      const moved: ElbowSegment = horizontal
        ? {
            start: { x: start.x, y: start.y + offset },
            end: { x: end.x, y: end.y + offset },
          }
        : {
            start: { x: start.x + offset, y: start.y },
            end: { x: end.x + offset, y: end.y },
          };
      const fixed = [
        ...kept.map((segment) => ({ segment, at: segmentIndexOf(segment) })),
        {
          segment: moved,
          at: index,
        },
      ]
        .sort((left, right) => left.at - right.at)
        .map((entry) => entry.segment);
      const patch = elbowArrowUpdate(element, { start: first, end: final }, {}, fixed);
      const next = { ...element, ...patch } as ElementRecord;
      const routed = editor.bindings.derive(next);
      gesture.preview(element.id, routed === undefined ? patch : { ...patch, ...routed });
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
          gesture.commit({ label: 'Move segment' });
          return;
        }

        gesture.cancel();
      },
    };
  }

  /** Drag session for a point or midpoint handle. */
  session(handle: SelectionHandle, down: ToolPointerEvent): PointerSession | undefined {
    const editor = this.#host.editor;
    const element =
      handle.elementId === undefined ? undefined : editor.elements.get(handle.elementId);
    const index = handle.index;

    if (element === undefined || index === undefined || !this.#canEdit(element)) {
      return undefined;
    }

    const elbowed = isArrowElbowed(element);

    if (elbowed && handle.id.startsWith('segment:')) {
      return this.#elbowSegmentSession(element, index, down);
    }

    const original = linearWorldPoints(element);
    const inserting = handle.kind === 'midpoint' && !elbowed;
    // Outside point editing, the middle handle bends a straight line into a curve.
    const bending = inserting && this.#state?.id !== element.id;

    if (elbowed && handle.kind !== 'point') {
      return undefined;
    }

    let base = original;
    let indices: readonly number[];

    if (inserting) {
      if (original[index] === undefined || original.length >= MAX_LINEAR_POINTS) {
        return undefined;
      }

      base = [...original];
      base.splice(index + 1, 0, segmentMidpoint(element, original, index));
      indices = [index + 1];
    } else {
      const selected = this.#state?.id === element.id ? this.#state.selectedPoints : [];
      indices = selected.includes(index) && !down.modifiers.shift ? selected : [index];
    }

    const last = base.length - 1;
    const connector = editor.elements.definitionOf(element.type)?.connector;
    const candidateAt = (tip: Point, { modifiers }: ToolPointerEvent) =>
      bindingDisabled(editor, modifiers)
        ? undefined
        : editor.bindings.candidate(tip, {
            connectorId: element.id,
            ...gestureBindingOptions(elbowed, modifiers),
          });
    const draggedEnd: ConnectorEnd | undefined =
      connector === undefined || indices.length !== 1
        ? undefined
        : indices[0] === 0
          ? 'start'
          : indices[0] === last
            ? 'end'
            : undefined;
    const gesture = editor.interactions.begin({
      kind: 'linear-edit',
      elementIds: [element.id],
      toolId: editor.tools.active(),
      pointerId: down.pointerId,
    });

    const update = (event: ToolPointerEvent): void => {
      if (!gesture.isActive()) {
        return;
      }

      let delta = {
        x: event.world.x - down.world.x,
        y: event.world.y - down.world.y,
      };
      const single = indices.length === 1 ? indices[0] : undefined;

      if (event.modifiers.shift && single !== undefined) {
        const point = base[single];
        const neighbor = base[single === 0 ? 1 : single - 1];

        if (point !== undefined && neighbor !== undefined) {
          const target = snapToAngle(
            neighbor,
            { x: point.x + delta.x, y: point.y + delta.y },
            this.#settings.angleStep,
          );
          delta = { x: target.x - point.x, y: target.y - point.y };
        }
      }

      if (!event.modifiers.shift && single !== undefined) {
        const point = base[single];
        const tip =
          point === undefined ? undefined : { x: point.x + delta.x, y: point.y + delta.y };
        const bound =
          tip !== undefined &&
          draggedEnd !== undefined &&
          connector !== undefined &&
          candidateAt(tip, event) !== undefined;

        if (tip !== undefined && point !== undefined && !bound) {
          const snap = editor.snapping.snapPoint(tip, {
            exclude: [element.id],
            modifiers: event.modifiers,
            purpose: 'point',
          });
          editor.snapping.showGuides(snap.guides);
          delta = { x: snap.point.x - point.x, y: snap.point.y - point.y };
        }
      }

      const moved = base.map((point, position) =>
        indices.includes(position) ? { x: point.x + delta.x, y: point.y + delta.y } : point,
      );
      let patch: ElementUpdate = linearUpdateFromWorld(element, moved, QUANTUM);

      if (bending) {
        patch = { ...patch, props: { ...(patch.props as JsonObject), curved: true } };
      }

      if (draggedEnd !== undefined && connector !== undefined) {
        const tip = moved[draggedEnd === 'start' ? 0 : last] ?? event.world;
        const candidate = candidateAt(tip, event);
        showBindingCandidate(editor, candidate);
        patch = this.#withBinding(element, patch, draggedEnd, candidate?.binding ?? null);
      }

      // Bound ends re-aim when inner points move: preview what the commit will derive.
      if (elbowed || draggedEnd === undefined) {
        const routed = editor.bindings.derive({
          ...element,
          ...patch,
        } as ElementRecord);
        patch = routed === undefined ? patch : { ...patch, ...routed };
      }

      gesture.preview(element.id, patch);
    };

    return {
      onPointerMove: (event) => {
        if (event.dragging) {
          update(event);
        }
      },
      onPointerUp: (event) => {
        if (gesture.isActive() && event.dragging) {
          update(event);
          // After the final update, which shows the candidate again.
          showBindingCandidate(editor, undefined);
          gesture.commit({ label: bending ? 'Bend' : inserting ? 'Add point' : 'Move points' });
          return;
        }

        showBindingCandidate(editor, undefined);

        if (!gesture.isActive()) {
          return;
        }

        gesture.cancel();

        if (!inserting && this.#state?.id === element.id) {
          const selected = this.#state.selectedPoints;
          this.#selectPoints(
            event.modifiers.shift
              ? selected.includes(index)
                ? selected.filter((value) => value !== index)
                : [...selected, index]
              : [index],
          );
        }
      },
      onCancel: () => showBindingCandidate(editor, undefined),
    };
  }

  #withBinding(
    element: ElementRecord,
    patch: ElementUpdate,
    end: ConnectorEnd,
    binding: Binding | null,
  ): ElementUpdate {
    const editor = this.#host.editor;
    const connector = editor.elements.definitionOf(element.type)?.connector;

    if (connector === undefined) {
      return patch;
    }

    const next = { ...element, ...patch } as ElementRecord;
    const ends = pinSharedEnds(
      (id) => editor.elements.get(id),
      { ...connector.endpoints(next), [end]: binding },
      linearWorldPoints(next),
    );
    const bound = { ...patch, ...connector.withBindings(next, ends) };
    const snapped =
      binding === null ? undefined : editor.bindings.derive({ ...next, ...bound } as ElementRecord);
    return snapped === undefined ? bound : { ...bound, ...snapped };
  }

  #canEdit(element: ElementRecord): boolean {
    const editor = this.#host.editor;
    return (
      isLinearElement(element) &&
      editor.elements.isKnown(element.type) &&
      !editor.elements.isLocked(element.id) &&
      editor.permissions.can('core.resize', element.id)
    );
  }

  #requireLinear(id: ElementId): ElementRecord {
    const element = this.#host.editor.elements.get(id);

    if (element === undefined) {
      throw new NotFoundError(`Element "${id}" does not exist.`);
    }

    if (!isLinearElement(element)) {
      throw new ValidationError(`Element "${id}" is not a line or arrow.`);
    }

    if (!this.#canEdit(element)) {
      throw new CapabilityError(`Element "${id}" cannot be point-edited.`);
    }

    return element;
  }

  #edit(id: ElementId): void {
    this.#requireLinear(id);
    const selection = this.#host.editor.selection;

    if (selection.get().length !== 1 || selection.get()[0] !== id) {
      selection.set([id]);
    }

    if (this.#state?.id !== id) {
      this.#setState({ id, selectedPoints: [] });
    }
  }

  #selectPoints(indices: readonly number[]): void {
    const state = this.#state;

    if (state === undefined) {
      throw new ValidationError('No line or arrow is being edited.');
    }

    const count = linearWorldPoints(this.#requireLinear(state.id)).length;
    const selected = [...new Set(indices)].sort((left, right) => left - right);

    if (selected.some((index) => !Number.isInteger(index) || index < 0 || index >= count)) {
      throw new ValidationError('Point index out of range.');
    }

    if (!sameIndices(selected, state.selectedPoints)) {
      this.#setState({ id: state.id, selectedPoints: selected });
    }
  }

  #insertPoint(id: ElementId, index: number, world: Point, options: TransactionOptions = {}): void {
    const element = this.#requireLinear(id);
    const points = linearWorldPoints(element);

    if (!Number.isInteger(index) || index < 0 || index > points.length) {
      throw new ValidationError('Point index out of range.');
    }

    if (points.length >= MAX_LINEAR_POINTS) {
      throw new ValidationError(`Lines are limited to ${MAX_LINEAR_POINTS} points.`);
    }

    points.splice(index, 0, world);
    this.#write(element, linearUpdateFromWorld(element, points, QUANTUM), {
      label: 'Add point',
      ...options,
    });
  }

  #removePoints(id: ElementId, indices: readonly number[], options: TransactionOptions = {}): void {
    const element = this.#requireLinear(id);
    const points = linearWorldPoints(element);
    const removed = new Set(indices);

    if (
      [...removed].some((index) => !Number.isInteger(index) || index < 0 || index >= points.length)
    ) {
      throw new ValidationError('Point index out of range.');
    }

    const kept = points.filter((_point, index) => !removed.has(index));

    if (kept.length < 2) {
      throw new ValidationError('Lines need at least two points.');
    }

    if (removed.size === 0) {
      return;
    }

    let patch = linearUpdateFromWorld(element, kept, QUANTUM);

    if (isLinearClosed(element) && kept.length < 3) {
      patch = {
        ...patch,
        props: { ...(patch.props as JsonObject), closed: false },
      };
    }

    this.#write(element, patch, { label: 'Remove points', ...options });

    if (this.#state?.id === id) {
      this.#setState({ id, selectedPoints: [] });
    }
  }

  #movePoints(
    id: ElementId,
    indices: readonly number[],
    delta: Point,
    options: LinearMoveOptions = {},
  ): void {
    const element = this.#requireLinear(id);
    const points = linearWorldPoints(element);
    const moved = new Set(indices);

    if (
      [...moved].some((index) => !Number.isInteger(index) || index < 0 || index >= points.length)
    ) {
      throw new ValidationError('Point index out of range.');
    }

    if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y)) {
      throw new ValidationError('Point delta must be finite.');
    }

    if (moved.size === 0 || (delta.x === 0 && delta.y === 0)) {
      return;
    }

    const next = points.map((point, index) =>
      moved.has(index) ? { x: point.x + delta.x, y: point.y + delta.y } : point,
    );
    let patch = linearUpdateFromWorld(element, next, QUANTUM);
    const { keepBindings, ...transaction } = options;

    if (keepBindings !== true && element.type === ARROW_TYPE) {
      const ends: Partial<Record<ConnectorEnd, null>> = {};

      if (moved.has(0)) {
        ends.start = null;
      }

      if (moved.has(points.length - 1)) {
        ends.end = null;
      }

      const connector = this.#host.editor.elements.definitionOf(element.type)?.connector;

      if (connector !== undefined && Object.keys(ends).length > 0) {
        patch = {
          ...patch,
          ...connector.withBindings({ ...element, ...patch } as ElementRecord, ends),
        };
      }
    }

    this.#write(element, patch, { label: 'Move points', ...transaction });
  }

  #setCurved(
    ids: ElementId | readonly ElementId[],
    curved: boolean,
    options: TransactionOptions = {},
  ): void {
    const list = typeof ids === 'string' ? [ids] : ids;
    const elements = list.map((id) => this.#requireLinear(id));
    this.#host.editor.transact(
      (transaction) => {
        for (const element of elements) {
          transaction.elements.update(element.id, {
            props: { ...(element.props as JsonObject), curved },
          });
        }
      },
      { label: curved ? 'Curve lines' : 'Straighten lines', ...options },
    );
  }

  #setArrowType(
    ids: ElementId | readonly ElementId[],
    type: ArrowType,
    options: TransactionOptions = {},
  ): void {
    const list = typeof ids === 'string' ? [ids] : ids;
    const elements = list
      .map((id) => this.#requireLinear(id))
      .filter((element) => element.type === ARROW_TYPE);

    if (elements.length === 0) {
      return;
    }

    this.#host.editor.transact(
      (transaction) => {
        for (const element of elements) {
          const wasElbowed = isArrowElbowed(element);
          const world = linearWorldPoints(element);
          const ends =
            wasElbowed && type !== 'elbow' && world.length > 2
              ? linearUpdateFromWorld(element, [world[0] as Point, world.at(-1) as Point], QUANTUM)
              : { props: element.props };
          transaction.elements.update(element.id, {
            ...ends,
            props: {
              ...(ends.props as JsonObject),
              curved: type === 'curved',
              elbowed: type === 'elbow',
              fixedSegments: [],
            },
          });
        }
      },
      { label: 'Change arrow type', ...options },
    );
  }

  #setClosed(
    ids: ElementId | readonly ElementId[],
    closed: boolean,
    options: TransactionOptions = {},
  ): void {
    const list = typeof ids === 'string' ? [ids] : ids;
    const elements = list
      .map((id) => this.#requireLinear(id))
      .filter(
        (element) =>
          element.type === LINE_TYPE &&
          isLinearClosed(element) !== closed &&
          (!closed || linearWorldPoints(element).length >= 3),
      );

    if (elements.length === 0) {
      return;
    }

    this.#host.editor.transact(
      (transaction) => {
        for (const element of elements) {
          transaction.elements.update(element.id, {
            props: { ...(element.props as JsonObject), closed },
          });
        }
      },
      { label: closed ? 'Close lines' : 'Open lines', ...options },
    );
  }

  #write(element: ElementRecord, patch: ElementUpdate, options: TransactionOptions): void {
    this.#host.editor.transact(
      (transaction) => transaction.elements.update(element.id, patch),
      options,
    );
  }

  #configure(options: Partial<LinearOptions>): LinearOptions {
    const next = { ...this.#settings, ...options };

    if (!Number.isFinite(next.angleStep) || next.angleStep <= 0 || next.angleStep > 90) {
      throw new ValidationError('angleStep must be in (0, 90].');
    }

    if (typeof next.midpointHandles !== 'boolean') {
      throw new ValidationError('midpointHandles must be a boolean.');
    }

    this.#settings = Object.freeze(next);
    return this.#settings;
  }

  #setState(state: LinearEditState | undefined): void {
    const previous = this.#state;

    if (previous === state) {
      return;
    }

    this.#state = state === undefined ? undefined : Object.freeze({ ...state });
    this.#host.emit('linear.edit', { editing: this.#state, previous });
  }
}
