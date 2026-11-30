import { ValidationError } from '../errors.js';
import type { Box } from '../geometry/types.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { ElementCreateInput, ElementUpdate, TransactionApi } from '../editor.js';
import type { ElementDefinition } from '../model/elements.js';
import { asElementId, type ElementId } from '../model/ids.js';
import {
  RemotePreviewStore,
  type RemotePreviewEditor,
  type RemotePreviewOptions,
} from './remote.js';
import { asOrderKey } from '../model/order.js';
import type { ChangeSet } from '../tx/change-set.js';
import type { ProjectionOptions } from '../sync/projection.js';
import type { ElementRecord, JsonObject, JsonValue } from '../model/types.js';

/** The part of the editor this module uses. */
/** Includes what the remote preview store it owns uses. */
type HostEditor = EditorSlice<{
  elements: 'definitionOf' | 'get';
  events: 'on';
  layers: 'active';
  transact: true;
}> &
  RemotePreviewEditor;

export type InteractionKind =
  'translate' | 'resize' | 'rotate' | 'create' | 'marquee' | 'pan' | 'custom' | (string & {});

export interface InteractionState {
  readonly id: string;
  readonly kind: InteractionKind;
  readonly toolId?: string;
  readonly pointerId?: number;
  readonly elementIds: readonly ElementId[];
}

export interface InteractionBeginOptions {
  readonly kind: InteractionKind;
  readonly elementIds?: readonly ElementId[];
  readonly toolId?: string;
  readonly pointerId?: number;
  readonly onCancel?: () => void;
  /** Called instead of cancelling when another interaction begins (e.g. commit pending text). */
  readonly onSupersede?: () => void;
}

export interface GestureCommitOptions {
  readonly label?: string;
  /** Merges consecutive commits with the same key into one history entry. */
  readonly mergeKey?: string;
  readonly apply?: (transaction: TransactionApi<readonly ElementDefinition[]>) => void;
  readonly before?: (transaction: TransactionApi<readonly ElementDefinition[]>) => void;
}

export interface Gesture {
  readonly id: string;
  readonly state: InteractionState;
  isActive(): boolean;
  preview(id: ElementId, patch: ElementUpdate): void;
  previewCreate(input: ElementCreateInput & { readonly id: ElementId }): ElementRecord;
  clearPreviews(): void;
  setMarquee(box: Box | undefined): void;
  /** Render-only marks (e.g. elements about to be erased); never synced or committed. */
  setMarked(ids: readonly ElementId[]): void;
  commit(options?: GestureCommitOptions): ChangeSet | undefined;
  cancel(): void;
}

export interface InteractionEvent {
  readonly interaction: InteractionState;
}

export interface InteractionCommitEvent extends InteractionEvent {
  readonly changeSet?: ChangeSet;
}

export interface InteractionPreviewEvent {
  readonly previewId: string;
  readonly kind: InteractionKind;
  readonly patches: Readonly<Record<string, ElementUpdate>>;
  readonly creations: readonly ElementRecord[];
  readonly done: boolean;
}

export type ConflictResolution = 'keep' | 'cancel' | 'rebase';

export interface InteractionConflict {
  readonly interaction: InteractionState;
  readonly elementIds: readonly ElementId[];
  readonly changeSet: ChangeSet;
}

export interface InteractionConflictEvent extends InteractionConflict {
  readonly resolution: ConflictResolution;
}

export interface InteractionsApi {
  active(): InteractionState | undefined;
  begin(options: InteractionBeginOptions): Gesture;
  marquee(): Box | undefined;
  marked(): readonly ElementId[];
  preview(id: ElementId): ElementRecord | undefined;
  previewed(): readonly ElementRecord[];
  rendered(): readonly ElementRecord[];
  effective(id: ElementId): ElementRecord | undefined;
  cancel(): boolean;
  onConflict(handler: ((conflict: InteractionConflict) => ConflictResolution) | undefined): void;
  applyRemotePreview(peerId: string, preview: InteractionPreviewEvent | unknown): void;
  /**
   * What `actor` may see of a preview: patches and creations of elements the actor cannot view
   * are dropped. `undefined` when nothing is left to send (unless the preview is `done`).
   */
  project(
    preview: InteractionPreviewEvent,
    actor: JsonValue | undefined,
    options?: ProjectionOptions,
  ): InteractionPreviewEvent | undefined;
  clearRemote(peerId?: string): void;
  remotePreviews(): readonly {
    readonly peerId: string;
    readonly previewId: string;
    readonly kind: string;
    readonly records: readonly ElementRecord[];
  }[];
  configureRemote(options: Partial<RemotePreviewOptions>): RemotePreviewOptions;
}

interface ActiveGesture {
  readonly state: InteractionState;
  readonly patches: Map<ElementId, ElementUpdate>;
  readonly previews: Map<ElementId, ElementRecord>;
  readonly creations: Map<ElementId, ElementRecord>;
  readonly onCancel: (() => void) | undefined;
  readonly onSupersede: (() => void) | undefined;
  readonly offsets: Map<ElementId, { x: number; y: number }>;
  readonly bases: Map<ElementId, ElementRecord>;
  /** Connector previews derived from previewed bind targets; rendered and synced, never committed. */
  derived: Map<ElementId, { readonly patch: ElementUpdate; readonly record: ElementRecord }>;
  derivedDirty: boolean;
  marquee: Box | undefined;
  marked: readonly ElementId[];
}

/** Previews skip schema parsing, so fill omitted top-level props from the definition defaults. */
function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function previewProps(props: unknown, defaults: unknown): JsonValue {
  const isObject = isJsonObject;

  if (props === undefined) {
    return defaults as JsonValue;
  }

  return isObject(props) && isObject(defaults) ? { ...defaults, ...props } : (props as JsonValue);
}

export type StyleMaterializer = (
  type: string,
  style: JsonObject | undefined,
) => JsonObject | undefined;

/** Adjusts a previewed record itself (e.g. text box sizing); returns extra fields or undefined. */
export type PreviewNormalizer = (
  base: ElementRecord | undefined,
  record: ElementRecord,
) => ElementUpdate | undefined;

export type PreviewDeriver = (
  previews: ReadonlyMap<ElementId, ElementRecord>,
) => ReadonlyMap<ElementId, ElementUpdate>;

const PATCHABLE_FIELDS = new Set([
  'x',
  'y',
  'w',
  'h',
  'rotation',
  'flipX',
  'flipY',
  'opacity',
  'hidden',
  'locked',
  'aspectLocked',
  'name',
  'style',
  'label',
  'link',
  'refs',
  'props',
  'data',
  'layerId',
  'order',
  'groupId',
  'frameId',
  'permissions',
]);

function applyPatch(record: ElementRecord, patch: ElementUpdate): ElementRecord {
  const next: Record<string, unknown> = { ...record };

  for (const [key, value] of Object.entries(patch)) {
    if (!PATCHABLE_FIELDS.has(key)) {
      continue;
    }

    if (value === undefined) {
      delete next[key];
    } else {
      next[key] = value;
    }
  }

  return Object.freeze(next) as unknown as ElementRecord;
}

function diffFields(before: ElementRecord, after: ElementRecord): ElementUpdate | undefined {
  if (before === after) {
    return undefined;
  }

  const patch: Record<string, unknown> = {};

  for (const key of PATCHABLE_FIELDS) {
    const left: unknown = Reflect.get(before, key);
    const right: unknown = Reflect.get(after, key);

    if (left !== right) {
      patch[key] = right;
    }
  }

  return Object.keys(patch).length === 0 ? undefined : (patch as ElementUpdate);
}

export class InteractionController {
  readonly api: Omit<InteractionsApi, 'project'>;
  #gesture: ActiveGesture | undefined;
  readonly #remote: RemotePreviewStore;
  #conflictHandler: ((conflict: InteractionConflict) => ConflictResolution) | undefined;
  #frame: unknown;
  #pendingUpdate = false;
  #deriver: PreviewDeriver | undefined;
  #materializer: StyleMaterializer | undefined;
  #normalizer: PreviewNormalizer | undefined;

  readonly #host: EditingHost<HostEditor>;

  constructor(host: EditingHost<HostEditor>) {
    this.#host = host;
    this.#remote = new RemotePreviewStore(host);
    this.api = {
      active: () => this.#gesture?.state,
      begin: (options) => this.#begin(options),
      marquee: () => this.#gesture?.marquee,
      marked: () => this.#gesture?.marked ?? [],
      preview: (id) =>
        this.#gesture?.previews.get(id) ??
        this.#gesture?.creations.get(id) ??
        this.#derivedOf(this.#gesture)?.get(id)?.record,
      previewed: () => this.#localRecords(this.#gesture),
      rendered: () => {
        const local = this.#localRecords(this.#gesture);
        const localIds = new Set(local.map((record) => record.id));
        const remote = this.#remote
          .list()
          .flatMap((entry) => entry.records)
          .filter((record) => !localIds.has(record.id));
        return [...local, ...remote];
      },
      effective: (id) =>
        this.#gesture?.previews.get(id) ??
        this.#gesture?.creations.get(id) ??
        this.#derivedOf(this.#gesture)?.get(id)?.record ??
        this.#remote.record(id) ??
        this.#host.editor.elements.get(id),
      cancel: () => this.cancel(),
      onConflict: (handler) => {
        this.#conflictHandler = handler;
      },
      applyRemotePreview: (peerId, preview) => this.#remote.apply(peerId, preview),
      clearRemote: (peerId) => this.#remote.clear(peerId),
      remotePreviews: () => this.#remote.list(),
      configureRemote: (options) => this.#remote.configure(options),
    };
  }

  setDeriver(deriver: PreviewDeriver | undefined): void {
    this.#deriver = deriver;
  }

  setMaterializer(materializer: StyleMaterializer | undefined): void {
    this.#materializer = materializer;
  }

  setNormalizer(normalizer: PreviewNormalizer | undefined): void {
    this.#normalizer = normalizer;
  }

  #normalized(base: ElementRecord | undefined, record: ElementRecord): ElementRecord {
    if (this.#normalizer === undefined) {
      return record;
    }

    try {
      const extra = this.#normalizer(base, record);
      return extra === undefined ? record : applyPatch(record, extra);
    } catch (error) {
      this.#host.report(error, 'preview normalizer');
      return record;
    }
  }

  #localRecords(gesture: ActiveGesture | undefined): ElementRecord[] {
    if (gesture === undefined) {
      return [];
    }

    return [
      ...gesture.previews.values(),
      ...gesture.creations.values(),
      ...[...(this.#derivedOf(gesture)?.values() ?? [])].map((entry) => entry.record),
    ];
  }

  #derivedOf(gesture: ActiveGesture | undefined): ActiveGesture['derived'] | undefined {
    if (gesture === undefined) {
      return undefined;
    }

    if (gesture.derivedDirty) {
      gesture.derivedDirty = false;
      gesture.derived = new Map();

      if (this.#deriver !== undefined && gesture.previews.size > 0) {
        try {
          for (const [id, patch] of this.#deriver(gesture.previews)) {
            const committed = this.#host.editor.elements.get(id);

            if (committed !== undefined && !gesture.previews.has(id)) {
              gesture.derived.set(id, {
                patch,
                record: applyPatch(committed, patch),
              });
            }
          }
        } catch (error) {
          this.#host.report(error, 'derived previews');
        }
      }
    }

    return gesture.derived;
  }

  dispose(): void {
    this.#remote.dispose();

    if (this.#frame !== undefined) {
      this.#host.scheduler.cancel(this.#frame);
      this.#frame = undefined;
    }

    this.#gesture = undefined;
  }

  handleDocumentChange(changeSet: ChangeSet): void {
    this.#remote.handleDocumentChange(changeSet);
    const gesture = this.#gesture;

    if (gesture === undefined) {
      return;
    }

    const touched = changeSet.ops
      .filter(
        (operation) =>
          (operation.op === 'put' ? operation.record.kind : operation.kind) === 'element',
      )
      .map((operation) => asElementId(operation.op === 'put' ? operation.record.id : operation.id))
      .filter((id) => gesture.patches.has(id) && this.#host.editor.elements.get(id) !== undefined);

    if (touched.length > 0) {
      const conflict: InteractionConflict = {
        interaction: gesture.state,
        elementIds: touched,
        changeSet,
      };
      let resolution: ConflictResolution = 'keep';

      try {
        resolution = this.#conflictHandler?.(conflict) ?? 'keep';
      } catch (error) {
        this.#host.report(error, 'interaction conflict handler');
      }

      if (resolution === 'rebase' && gesture.state.kind !== 'translate') {
        resolution = 'keep';
      }

      this.#host.emit('interaction.conflict', { ...conflict, resolution });

      if (resolution === 'cancel') {
        this.cancel();
        return;
      }

      if (resolution === 'rebase') {
        for (const id of touched) {
          const before = gesture.bases.get(id);
          const after = this.#host.editor.elements.get(id);
          const patch = gesture.patches.get(id);

          if (before === undefined || after === undefined || patch === undefined) {
            continue;
          }

          const dx = after.x - before.x;
          const dy = after.y - before.y;
          const offset = gesture.offsets.get(id) ?? { x: 0, y: 0 };
          gesture.offsets.set(id, { x: offset.x + dx, y: offset.y + dy });
          gesture.patches.set(id, {
            ...patch,
            ...(patch.x === undefined ? {} : { x: patch.x + dx }),
            ...(patch.y === undefined ? {} : { y: patch.y + dy }),
          });
        }
      }
    }

    let changed = touched.length > 0;
    gesture.derivedDirty = true;

    for (const [id, patch] of gesture.patches) {
      const committed = this.#host.editor.elements.get(id);

      if (committed === undefined) {
        gesture.patches.delete(id);
        gesture.previews.delete(id);
        changed = true;
      } else {
        gesture.previews.set(id, applyPatch(committed, patch));
        gesture.bases.set(id, committed);
      }
    }

    if (changed) {
      this.#scheduleUpdate();
    }
  }

  cancel(): boolean {
    const gesture = this.#gesture;

    if (gesture === undefined) {
      return false;
    }

    this.#finish(gesture);
    this.#host.emit('interaction.preview', this.#previewEvent(gesture, true, true));
    this.#host.emit('interaction.cancel', { interaction: gesture.state });

    try {
      gesture.onCancel?.();
    } catch (error) {
      this.#host.report(error, 'interaction cancel handler');
    }

    return true;
  }

  #begin(options: InteractionBeginOptions): Gesture {
    const previous = this.#gesture;

    if (previous?.onSupersede !== undefined) {
      try {
        previous.onSupersede();
      } catch (error) {
        this.#host.report(error, 'interaction supersede');
      }
    }

    if (this.#gesture !== undefined) {
      this.cancel();
    }

    const state: InteractionState = Object.freeze({
      id: this.#host.nextId(),
      kind: options.kind,
      elementIds: Object.freeze([...(options.elementIds ?? [])]),
      ...(options.toolId === undefined ? {} : { toolId: options.toolId }),
      ...(options.pointerId === undefined ? {} : { pointerId: options.pointerId }),
    });
    const gesture: ActiveGesture = {
      state,
      patches: new Map(),
      previews: new Map(),
      creations: new Map(),
      onCancel: options.onCancel,
      onSupersede: options.onSupersede,
      offsets: new Map(),
      bases: new Map(),
      derived: new Map(),
      derivedDirty: false,
      marquee: undefined,
      marked: [],
    };
    this.#gesture = gesture;
    this.#host.emit('interaction.start', { interaction: state });

    const assertActive = (): void => {
      if (this.#gesture !== gesture) {
        throw new ValidationError(`Interaction "${state.id}" is no longer active.`);
      }
    };

    return {
      id: state.id,
      state,
      isActive: () => this.#gesture === gesture,
      preview: (id, rawPatch) => {
        assertActive();
        const committed = this.#host.editor.elements.get(id);

        if (committed === undefined) {
          return;
        }

        const offset = gesture.offsets.get(id);
        const patch =
          offset === undefined
            ? rawPatch
            : {
                ...rawPatch,
                ...(rawPatch.x === undefined ? {} : { x: rawPatch.x + offset.x }),
                ...(rawPatch.y === undefined ? {} : { y: rawPatch.y + offset.y }),
              };
        const previewed = this.#normalized(committed, applyPatch(committed, patch));
        const extra =
          this.#normalizer === undefined
            ? undefined
            : diffFields(applyPatch(committed, patch), previewed);
        gesture.patches.set(id, extra === undefined ? patch : { ...patch, ...extra });
        gesture.bases.set(id, committed);
        gesture.previews.set(id, previewed);
        gesture.derivedDirty = true;
        this.#scheduleUpdate();
      },
      previewCreate: (input) => {
        assertActive();
        const previous = gesture.creations.get(input.id);
        // Keep the rough seed stable across preview frames so the committed shape matches the preview.
        const seed = isJsonObject(previous?.style) ? previous.style.seed : undefined;
        const style =
          this.#materializer === undefined
            ? input.style
            : this.#materializer(
                input.type,
                seed === undefined || input.style?.seed !== undefined
                  ? input.style
                  : { ...input.style, seed },
              );
        const record = this.#normalized(
          undefined,
          this.#provisionalRecord(style === undefined ? input : { ...input, style }),
        );
        gesture.creations.set(record.id, record);
        this.#scheduleUpdate();
        return record;
      },
      clearPreviews: () => {
        assertActive();
        gesture.patches.clear();
        gesture.previews.clear();
        gesture.creations.clear();
        gesture.derivedDirty = true;
        this.#scheduleUpdate();
      },
      setMarquee: (box) => {
        assertActive();
        gesture.marquee = box;
        this.#scheduleUpdate();
      },
      setMarked: (ids) => {
        assertActive();
        gesture.marked = Object.freeze([...ids]);
        this.#scheduleUpdate();
      },
      commit: (commitOptions = {}) => {
        assertActive();
        return this.#commit(gesture, commitOptions);
      },
      cancel: () => {
        if (this.#gesture === gesture) {
          this.cancel();
        }
      },
    };
  }

  #commit(gesture: ActiveGesture, options: GestureCommitOptions): ChangeSet | undefined {
    const editor = this.#host.editor;
    const patches = [...gesture.patches];
    const creations = [...gesture.creations.values()];
    this.#finish(gesture);
    let changeSet: ChangeSet | undefined;
    const stop = editor.events.on('transaction.commit', (event) => {
      changeSet = event.changeSet;
    });

    try {
      if (options.apply !== undefined || patches.length > 0 || creations.length > 0) {
        editor.transact(
          (transaction) => {
            if (options.apply !== undefined) {
              options.apply(transaction);
              return;
            }

            options.before?.(transaction);

            for (const [id, patch] of patches) {
              if (transaction.elements.get(id) !== undefined) {
                transaction.elements.update(id, patch);
              }
            }

            for (const record of creations) {
              transaction.elements.create(this.#createInputFromRecord(record));
            }
          },
          {
            origin: { kind: 'local-user' },
            history: 'record',
            previewId: gesture.state.id,
            ...(options.label === undefined ? {} : { label: options.label }),
            ...(options.mergeKey === undefined
              ? {}
              : { history: 'merge', mergeKey: options.mergeKey }),
          },
        );
      }
    } finally {
      stop();
      this.#host.emit('interaction.preview', this.#previewEvent(gesture, true, true));
      this.#host.emit('interaction.commit', {
        interaction: gesture.state,
        ...(changeSet === undefined ? {} : { changeSet }),
      });
    }

    return changeSet;
  }

  #finish(gesture: ActiveGesture): void {
    if (this.#gesture === gesture) {
      this.#gesture = undefined;
    }

    if (this.#frame !== undefined) {
      this.#host.scheduler.cancel(this.#frame);
      this.#frame = undefined;
    }

    this.#pendingUpdate = false;
  }

  #scheduleUpdate(): void {
    this.#pendingUpdate = true;

    if (this.#frame !== undefined) {
      return;
    }

    this.#frame = this.#host.scheduler.request(() => {
      this.#frame = undefined;
      this.flush();
    });
  }

  flush(): void {
    const gesture = this.#gesture;

    if (!this.#pendingUpdate || gesture === undefined) {
      return;
    }

    this.#pendingUpdate = false;
    this.#host.emit('interaction.update', { interaction: gesture.state });
    this.#host.emit('interaction.preview', this.#previewEvent(gesture, false, false));
  }

  #previewEvent(gesture: ActiveGesture, done: boolean, empty: boolean): InteractionPreviewEvent {
    const patches: Record<string, ElementUpdate> = {};

    if (!empty) {
      for (const [id, entry] of this.#derivedOf(gesture) ?? []) {
        patches[id] = entry.patch;
      }

      for (const [id, patch] of gesture.patches) {
        patches[id] = patch;
      }
    }

    return Object.freeze({
      previewId: gesture.state.id,
      kind: gesture.state.kind,
      patches: Object.freeze(patches),
      creations: empty ? [] : Object.freeze([...gesture.creations.values()]),
      done,
    });
  }

  #provisionalRecord(input: ElementCreateInput & { readonly id: ElementId }): ElementRecord {
    const editor = this.#host.editor;
    const definition = editor.elements.definitionOf(input.type);

    if (definition === undefined) {
      throw new ValidationError(`Element type "${input.type}" is not registered.`);
    }

    const layerId = input.layerId ?? editor.layers.active();

    if (layerId === undefined) {
      throw new ValidationError('A preview element requires a layer.');
    }

    const record: Record<string, unknown> = {
      kind: 'element',
      id: asElementId(input.id),
      type: input.type,
      typeVersion: definition.version,
      layerId,
      order: input.order ?? asOrderKey('zzzzzzzz'),
      x: input.x,
      y: input.y,
      w: input.w,
      h: input.h,
      rotation: input.rotation ?? 0,
      flipX: input.flipX ?? false,
      flipY: input.flipY ?? false,
      hidden: input.hidden ?? false,
      locked: input.locked ?? false,
      opacity: input.opacity ?? 1,
      props: previewProps(input.props, definition.defaults()),
    };

    for (const key of [
      'groupId',
      'frameId',
      'aspectLocked',
      'name',
      'style',
      'label',
      'link',
      'refs',
      'permissions',
      'data',
    ] as const) {
      const value = input[key];

      if (value !== undefined) {
        record[key] = value;
      }
    }

    return Object.freeze(record) as unknown as ElementRecord;
  }

  #createInputFromRecord(record: ElementRecord): ElementCreateInput {
    const input: Record<string, unknown> = {
      id: record.id,
      type: record.type,
      layerId: record.layerId,
      x: record.x,
      y: record.y,
      w: record.w,
      h: record.h,
      rotation: record.rotation,
      flipX: record.flipX,
      flipY: record.flipY,
      hidden: record.hidden,
      locked: record.locked,
      opacity: record.opacity,
      props: record.props,
    };

    if (record.order !== asOrderKey('zzzzzzzz')) {
      input.order = record.order;
    }

    for (const key of [
      'groupId',
      'frameId',
      'aspectLocked',
      'name',
      'style',
      'label',
      'link',
      'refs',
      'permissions',
      'data',
    ] as const) {
      const value = record[key];

      if (value !== undefined) {
        input[key] = value as JsonValue | JsonObject;
      }
    }

    return input as unknown as ElementCreateInput;
  }
}
