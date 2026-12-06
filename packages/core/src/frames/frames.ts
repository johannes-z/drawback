import { ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { ElementUpdate, TransactionOptions } from '../editor.js';
import { boxUnion, expandBox } from '../geometry/boxes.js';
import type { Box } from '../geometry/types.js';
import { FRAME_TYPE, isFrame } from '../model/frame.js';
import type { ElementId } from '../model/ids.js';
import { orderKeyBetween } from '../model/order.js';
import type { DocumentRecord, ElementRecord } from '../model/types.js';
import type { ChangeOperation, ChangeSet } from '../tx/change-set.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  elements: 'boundsFor' | 'get' | 'inRenderOrder' | 'intersecting';
  transact: true;
}>;

export interface FrameSettings {
  /** Auto-assign elements to the smallest containing frame on local edits (default true). */
  readonly autoAssign: boolean;
}

export interface FrameEditingEvent {
  readonly state: 'start' | 'end';
  readonly frameId: ElementId;
}

export interface FramesApi {
  configure(settings: Partial<FrameSettings>): FrameSettings;
  settings(): FrameSettings;
  /** Frame ids in no particular order. */
  list(): readonly ElementId[];
  isFrame(id: ElementId): boolean;
  /** Elements whose `frameId` is this frame. */
  children(frameId: ElementId): readonly ElementId[];
  /** The frame an element belongs to, when that frame exists. */
  frameOf(id: ElementId): ElementId | undefined;
  /** Puts elements into a frame, or takes them out of any frame with `undefined`. */
  assign(
    ids: readonly ElementId[],
    frameId: ElementId | undefined,
    options?: TransactionOptions,
  ): void;
  /**
   * Creates a frame around the elements (frames among them are skipped) and puts them in it.
   * The frame goes just below the bottom-most element, in its layer.
   */
  wrap(ids: readonly ElementId[], options?: TransactionOptions): ElementId;
  /** Starts editing a frame's name (the canvas view shows an input over the label). */
  startEditingName(frameId: ElementId): void;
  /** Commits `name` (when given) and stops editing. An empty name resets to the default. */
  stopEditingName(name?: string): void;
  editingName(): ElementId | undefined;
}

/** Read and write access to the records of a transaction being committed. */
export interface FrameCommitAccess {
  get(id: ElementId): ElementRecord | undefined;
  update(id: ElementId, patch: ElementUpdate): void;
  remove(id: ElementId): void;
}

interface Box4 {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const GEOMETRY_FIELDS = ['x', 'y', 'w', 'h', 'rotation', 'props'] as const;
/** Gap between wrapped elements and the frame border, as in Excalidraw. */
const WRAP_PADDING = 16;

function operationElementId(operation: ChangeOperation): ElementId | undefined {
  if (operation.op === 'put') {
    return operation.record.kind === 'element' ? operation.record.id : undefined;
  }

  return operation.kind === 'element' ? (operation.id as ElementId) : undefined;
}

/** Moved without being resized or rotated. */
function translation(before: Box4 & { rotation: number }, after: Box4 & { rotation: number }) {
  if (
    before.w !== after.w ||
    before.h !== after.h ||
    before.rotation !== after.rotation ||
    (before.x === after.x && before.y === after.y)
  ) {
    return undefined;
  }

  return { dx: after.x - before.x, dy: after.y - before.y };
}

function frameBox(frame: Box4): Box {
  return {
    minX: frame.x,
    minY: frame.y,
    maxX: frame.x + frame.w,
    maxY: frame.y + frame.h,
  };
}

function contains(outer: Box, inner: Box): boolean {
  return (
    inner.minX >= outer.minX &&
    inner.minY >= outer.minY &&
    inner.maxX <= outer.maxX &&
    inner.maxY <= outer.maxY
  );
}

function overlaps(left: Box, right: Box): boolean {
  return (
    left.minX < right.maxX &&
    left.maxX > right.minX &&
    left.minY < right.maxY &&
    left.maxY > right.minY
  );
}

function geometryChanged(before: ElementRecord, after: ElementRecord): boolean {
  return GEOMETRY_FIELDS.some((field) =>
    field === 'props' ? before.props !== after.props : before[field] !== after[field],
  );
}

export class FramesController {
  readonly api: FramesApi;
  readonly #frames = new Set<ElementId>();
  readonly #childrenOf = new Map<ElementId, Set<ElementId>>();
  readonly #parentOf = new Map<ElementId, ElementId>();
  #settingsValue: FrameSettings = Object.freeze({ autoAssign: true });
  #editing: ElementId | undefined;

  readonly #host: EditingHost<HostEditor>;

  constructor(host: EditingHost<HostEditor>) {
    this.#host = host;
    this.api = {
      configure: (settings) => this.#configure(settings),
      settings: () => this.#settingsValue,
      list: () => Object.freeze([...this.#frames]),
      isFrame: (id) => this.#frames.has(id),
      children: (frameId) => Object.freeze([...(this.#childrenOf.get(frameId) ?? [])]),
      frameOf: (id) => {
        const frameId = this.#parentOf.get(id);
        return frameId !== undefined && this.#frames.has(frameId) ? frameId : undefined;
      },
      assign: (ids, frameId, options) => this.#assign(ids, frameId, options),
      wrap: (ids, options) => this.#wrap(ids, options),
      startEditingName: (frameId) => this.#startEditingName(frameId),
      stopEditingName: (name) => this.#stopEditingName(name),
      editingName: () => this.#editing,
    };
  }

  #configure(settings: Partial<FrameSettings>): FrameSettings {
    if (settings.autoAssign !== undefined && typeof settings.autoAssign !== 'boolean') {
      throw new ValidationError('frames.autoAssign must be a boolean.');
    }

    this.#settingsValue = Object.freeze({
      ...this.#settingsValue,
      ...settings,
    });
    return this.#settingsValue;
  }

  rebuild(records: Iterable<DocumentRecord>): void {
    this.#frames.clear();
    this.#childrenOf.clear();
    this.#parentOf.clear();

    for (const record of records) {
      if (record.kind === 'element') {
        this.#index(record.id, record);
      }
    }

    this.#stopEditingIfGone();
  }

  handleDocumentChange(changeSet: ChangeSet): void {
    const editor = this.#host.editor;

    for (const operation of changeSet.ops) {
      const id = operationElementId(operation);

      if (id !== undefined) {
        this.#index(id, editor.elements.get(id));
      }
    }

    this.#stopEditingIfGone();
  }

  #index(id: ElementId, element: ElementRecord | undefined): void {
    const previous = this.#parentOf.get(id);

    if (previous !== undefined) {
      this.#childrenOf.get(previous)?.delete(id);
      this.#parentOf.delete(id);
    }

    if (element !== undefined && isFrame(element)) {
      this.#frames.add(id);
    } else {
      this.#frames.delete(id);
    }

    if (element?.frameId !== undefined && !isFrame(element)) {
      let children = this.#childrenOf.get(element.frameId);

      if (children === undefined) {
        children = new Set();
        this.#childrenOf.set(element.frameId, children);
      }

      children.add(id);
      this.#parentOf.set(id, element.frameId);
    }
  }

  /** Local commit step: frames carry children on delete and move; `autoAssign` joins and leaves. */
  deriveCommit(operations: readonly ChangeOperation[], staged: FrameCommitAccess): ElementId[] {
    const editor = this.#host.editor;
    const changed = new Set<ElementId>();
    const touched = new Set<ElementId>();

    for (const operation of operations) {
      const id = operationElementId(operation);

      if (id !== undefined) {
        changed.add(id);
      }
    }

    const frameIds = new Set(this.#frames);
    const resizedFrames: { before?: ElementRecord; after?: ElementRecord }[] = [];
    const movedByFrame = new Set<ElementId>();

    for (const id of changed) {
      const before = editor.elements.get(id);
      const after = staged.get(id);

      if (!isFrame(before) && !isFrame(after)) {
        continue;
      }

      if (after === undefined || !isFrame(after)) {
        frameIds.delete(id);
      } else {
        frameIds.add(id);
      }

      if (before !== undefined && isFrame(before) && after === undefined) {
        for (const childId of this.#childrenOf.get(id) ?? []) {
          if (staged.get(childId) !== undefined) {
            staged.remove(childId);
            touched.add(childId);
          }
        }

        continue;
      }

      if (after === undefined || !isFrame(after)) {
        continue;
      }

      if (after.frameId !== undefined) {
        // Frames do not nest.
        staged.update(id, { frameId: undefined });
        touched.add(id);
      }

      const moved = before === undefined ? undefined : translation(before, after);

      if (moved !== undefined) {
        for (const childId of this.#childrenOf.get(id) ?? []) {
          const child = staged.get(childId);
          const committed = editor.elements.get(childId);

          if (
            child === undefined ||
            committed === undefined ||
            child.frameId !== id ||
            child.x !== committed.x ||
            child.y !== committed.y
          ) {
            continue;
          }

          staged.update(childId, {
            x: child.x + moved.dx,
            y: child.y + moved.dy,
          });
          touched.add(childId);
          movedByFrame.add(childId);
        }
      } else if (before === undefined || geometryChanged(before, after)) {
        resizedFrames.push({
          ...(before === undefined ? {} : { before }),
          after,
        });
      }
    }

    if (!this.#settingsValue.autoAssign) {
      return [...touched];
    }

    const candidates = new Set<ElementId>();

    for (const id of changed) {
      const before = editor.elements.get(id);
      const after = staged.get(id);

      if (
        after !== undefined &&
        !isFrame(after) &&
        !movedByFrame.has(id) &&
        (before === undefined || geometryChanged(before, after) || before.frameId !== after.frameId)
      ) {
        candidates.add(id);
      }
    }

    for (const { before, after } of resizedFrames) {
      for (const frame of [before, after]) {
        if (frame === undefined) {
          continue;
        }

        for (const element of editor.elements.intersecting(frameBox(frame), {
          test: 'bounds',
          includeHidden: true,
          includeRestricted: true,
        })) {
          if (!isFrame(element)) {
            candidates.add(element.id);
          }
        }
      }

      if (after !== undefined) {
        for (const childId of this.#childrenOf.get(after.id) ?? []) {
          candidates.add(childId);
        }
      }
    }

    const frames = [...frameIds]
      .map((id) => staged.get(id))
      .filter((frame): frame is ElementRecord => frame !== undefined && isFrame(frame));

    for (const id of candidates) {
      const element = staged.get(id);

      if (element === undefined || isFrame(element)) {
        continue;
      }

      // An explicit frameId in this transaction (an assignment, a paste) wins over containment.
      if (changed.has(id) && editor.elements.get(id)?.frameId !== element.frameId) {
        continue;
      }

      if (frames.length === 0 && element.frameId === undefined) {
        continue;
      }

      const bounds = editor.elements.boundsFor(element, 'geometric');
      let target: ElementRecord | undefined;

      for (const frame of frames) {
        if (
          contains(frameBox(frame), bounds) &&
          (target === undefined ||
            frame.w * frame.h < target.w * target.h ||
            (frame.w * frame.h === target.w * target.h && frame.id < target.id))
        ) {
          target = frame;
        }
      }

      const current =
        element.frameId === undefined ? undefined : frames.find((f) => f.id === element.frameId);

      if (target !== undefined && target.id !== element.frameId) {
        if (current !== undefined && overlaps(frameBox(current), bounds)) {
          // Still partly in its frame: keep it there rather than jumping to another one.
          continue;
        }

        staged.update(id, { frameId: target.id });
        touched.add(id);
      } else if (
        target === undefined &&
        element.frameId !== undefined &&
        (current === undefined || !overlaps(frameBox(current), bounds))
      ) {
        staged.update(id, { frameId: undefined });
        touched.add(id);
      }
    }

    return [...touched];
  }

  /** Children follow a frame that a gesture is moving. */
  derivePreviews(previews: ReadonlyMap<ElementId, ElementRecord>): Map<ElementId, ElementUpdate> {
    const result = new Map<ElementId, ElementUpdate>();
    const editor = this.#host.editor;

    for (const [id, preview] of previews) {
      if (!isFrame(preview)) {
        continue;
      }

      const committed = editor.elements.get(id);
      const moved = committed === undefined ? undefined : translation(committed, preview);

      if (moved === undefined) {
        continue;
      }

      for (const childId of this.#childrenOf.get(id) ?? []) {
        const child = editor.elements.get(childId);

        if (child !== undefined && !previews.has(childId)) {
          result.set(childId, { x: child.x + moved.dx, y: child.y + moved.dy });
        }
      }
    }

    return result;
  }

  #assign(
    ids: readonly ElementId[],
    frameId: ElementId | undefined,
    options: TransactionOptions = {},
  ): void {
    const editor = this.#host.editor;

    if (frameId !== undefined && !isFrame(editor.elements.get(frameId))) {
      throw new ValidationError(`Element "${frameId}" is not a frame.`);
    }

    editor.transact(
      (transaction) => {
        for (const id of ids) {
          const element = editor.elements.get(id);

          if (element !== undefined && !isFrame(element) && element.frameId !== frameId) {
            transaction.elements.update(id, { frameId });
          }
        }
      },
      {
        label: frameId === undefined ? 'Remove from frame' : 'Add to frame',
        ...options,
      },
    );
  }

  #wrap(ids: readonly ElementId[], options: TransactionOptions = {}): ElementId {
    const editor = this.#host.editor;
    const wanted = new Set(ids);
    const elements = editor.elements
      .inRenderOrder({ includeHidden: true })
      .filter((element) => wanted.has(element.id) && !isFrame(element));
    const bottom = elements[0];

    if (bottom === undefined) {
      throw new ValidationError(
        'Wrapping in a frame needs at least one element that is not a frame.',
      );
    }

    let bounds: Box | undefined;

    for (const element of elements) {
      bounds = boxUnion(bounds, editor.elements.boundsFor(element, 'geometric'));
    }

    const box = expandBox(bounds ?? editor.elements.boundsFor(bottom, 'geometric'), WRAP_PADDING);
    const siblings = editor.elements.inRenderOrder({
      layerId: bottom.layerId,
      includeHidden: true,
    });
    const below = siblings[siblings.findIndex((element) => element.id === bottom.id) - 1];

    return editor.transact(
      (transaction) => {
        const frameId = transaction.elements.create({
          type: FRAME_TYPE,
          layerId: bottom.layerId,
          order: orderKeyBetween(below?.order ?? null, bottom.order),
          x: box.minX,
          y: box.minY,
          w: box.maxX - box.minX,
          h: box.maxY - box.minY,
        });

        for (const element of elements) {
          transaction.elements.update(element.id, { frameId });
        }

        return frameId;
      },
      { label: 'Wrap in frame', ...options },
    );
  }

  #startEditingName(frameId: ElementId): void {
    const editor = this.#host.editor;

    if (!isFrame(editor.elements.get(frameId))) {
      throw new ValidationError(`Element "${frameId}" is not a frame.`);
    }

    if (this.#editing === frameId) {
      return;
    }

    if (this.#editing !== undefined) {
      this.#stopEditingName();
    }

    this.#editing = frameId;
    this.#host.emit('frame.editing', Object.freeze({ state: 'start', frameId }));
  }

  #stopEditingName(name?: string): void {
    const frameId = this.#editing;

    if (frameId === undefined) {
      return;
    }

    this.#editing = undefined;
    const editor = this.#host.editor;
    const frame = editor.elements.get(frameId);

    if (name !== undefined && frame !== undefined) {
      const trimmed = name.trim().slice(0, 256);
      const next = trimmed === '' ? undefined : trimmed;

      if (next !== frame.name) {
        editor.transact((transaction) => transaction.elements.update(frameId, { name: next }), {
          label: 'Rename frame',
        });
      }
    }

    this.#host.emit('frame.editing', Object.freeze({ state: 'end', frameId }));
  }

  #stopEditingIfGone(): void {
    if (this.#editing !== undefined && !this.#frames.has(this.#editing)) {
      const frameId = this.#editing;
      this.#editing = undefined;
      this.#host.emit('frame.editing', Object.freeze({ state: 'end', frameId }));
    }
  }
}

export { FRAME_TYPE };
