import { ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { ElementUpdate } from '../editor.js';
import { asElementId, type ElementId } from '../model/ids.js';
import { cloneJson, freezeJson } from '../model/json.js';
import type { ElementRecord, JsonObject, JsonValue } from '../model/types.js';
import type { ChangeSet } from '../tx/change-set.js';

/** The part of the editor this module uses. */
export type RemotePreviewEditor = EditorSlice<{
  elements: 'definitionOf' | 'get';
  layers: 'get';
  permissions: 'can';
}>;
type HostEditor = RemotePreviewEditor;

export interface RemotePreviewInput {
  readonly previewId: string;
  readonly kind: string;
  readonly patches: Readonly<Record<string, ElementUpdate>>;
  readonly creations: readonly ElementRecord[];
  readonly done: boolean;
}

export interface RemotePreview {
  readonly peerId: string;
  readonly previewId: string;
  readonly kind: string;
  readonly records: readonly ElementRecord[];
}

export interface RemotePreviewOptions {
  readonly timeout: number;
  readonly commitWindow: number;
  readonly interpolate: boolean;
  readonly interpolationDuration: number;
}

export interface RemotePreviewEvent {
  readonly peerId: string;
  readonly previewId: string;
  readonly state: 'update' | 'end' | 'expired' | 'committed' | 'cleared';
}

interface PeerPreview {
  readonly previewId: string;
  readonly kind: string;
  /** Records at their positions in the current frame, so their bounds stay cached. */
  readonly shown: Map<ElementId, ElementRecord>;
  targets: Map<ElementId, ElementRecord>;
  from: Map<ElementId, ElementRecord>;
  updatedAt: number;
  animationStart: number;
  endedAt: number | undefined;
}

const PATCH_FIELDS = new Set([
  'x',
  'y',
  'w',
  'h',
  'rotation',
  'flipX',
  'flipY',
  'opacity',
  'style',
  'props',
  'label',
  'name',
]);
const NUMERIC_FIELDS = ['x', 'y', 'w', 'h', 'rotation'] as const;
const MAX_PREVIEW_ELEMENTS = 5_000;

function isObject(value: JsonValue): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export class RemotePreviewStore {
  readonly #peers = new Map<string, PeerPreview>();
  #options: RemotePreviewOptions = Object.freeze({
    timeout: 5_000,
    commitWindow: 2_000,
    interpolate: true,
    interpolationDuration: 80,
  });
  #frame: unknown;
  /** Time of the current frame; every read within it sees the same positions. */
  #frameTime = 0;

  readonly #host: EditingHost<HostEditor>;

  constructor(host: EditingHost<HostEditor>) {
    this.#host = host;
  }

  configure(options: Partial<RemotePreviewOptions>): RemotePreviewOptions {
    const next = { ...this.#options, ...options };

    if (
      ![next.timeout, next.commitWindow, next.interpolationDuration].every(
        (value) => finite(value) && value >= 0,
      )
    ) {
      throw new ValidationError('Remote preview options are invalid.');
    }

    this.#options = Object.freeze(next);
    return this.#options;
  }

  dispose(): void {
    if (this.#frame !== undefined) {
      this.#host.scheduler.cancel(this.#frame);
      this.#frame = undefined;
    }

    this.#peers.clear();
  }

  apply(peerId: string, input: unknown): void {
    let preview: RemotePreviewInput;

    try {
      preview = this.#validate(input);
    } catch (error) {
      this.#host.report(error, `remote preview:${peerId}`);
      return;
    }

    const now = this.#host.scheduler.now();
    const existing = this.#peers.get(peerId);

    if (preview.done) {
      if (existing !== undefined && existing.previewId === preview.previewId) {
        existing.endedAt = now;
        this.#emit(peerId, existing.previewId, 'end');
        this.#schedule();
      }

      return;
    }

    const targets = this.#buildTargets(preview);
    const from = new Map<ElementId, ElementRecord>();

    if (
      existing !== undefined &&
      existing.previewId === preview.previewId &&
      this.#options.interpolate
    ) {
      for (const [id, target] of targets) {
        const current = this.#displayed(existing, id);

        if (current !== undefined && current.type === target.type) {
          from.set(id, current);
        }
      }
    }

    this.#peers.set(peerId, {
      previewId: preview.previewId,
      kind: preview.kind,
      shown: new Map(),
      targets,
      from,
      updatedAt: now,
      animationStart: now,
      endedAt: undefined,
    });
    this.#emit(peerId, preview.previewId, 'update');
    this.#schedule();
  }

  clear(peerId?: string): void {
    const ids = peerId === undefined ? [...this.#peers.keys()] : [peerId];

    for (const id of ids) {
      const entry = this.#peers.get(id);

      if (entry !== undefined) {
        this.#peers.delete(id);
        this.#emit(id, entry.previewId, 'cleared');
      }
    }
  }

  handleDocumentChange(changeSet: ChangeSet): void {
    for (const [peerId, entry] of [...this.#peers]) {
      if (changeSet.previewId !== undefined && changeSet.previewId === entry.previewId) {
        this.#peers.delete(peerId);
        this.#emit(peerId, entry.previewId, 'committed');
        continue;
      }

      for (const id of [...entry.targets.keys()]) {
        if (this.#host.editor.elements.get(id) === undefined && !this.#isCreation(entry, id)) {
          entry.shown.delete(id);
          entry.targets.delete(id);
          entry.from.delete(id);
        }
      }
    }
  }

  list(): readonly {
    readonly peerId: string;
    readonly previewId: string;
    readonly kind: string;
    readonly records: readonly ElementRecord[];
  }[] {
    return [...this.#peers].map(([peerId, entry]) => ({
      peerId,
      previewId: entry.previewId,
      kind: entry.kind,
      records: [...entry.targets.keys()]
        .map((id) => this.#shown(entry, id))
        .filter((record): record is ElementRecord => record !== undefined),
    }));
  }

  record(id: ElementId): ElementRecord | undefined {
    for (const entry of this.#peers.values()) {
      if (entry.targets.has(id)) {
        return this.#shown(entry, id);
      }
    }

    return undefined;
  }

  #isCreation(entry: PeerPreview, id: ElementId): boolean {
    return entry.targets.get(id)?.order === '￿';
  }

  #viewable(record: ElementRecord): boolean {
    const editor = this.#host.editor;

    if (editor.elements.get(record.id) !== undefined) {
      return editor.permissions.can('core.view', record.id);
    }

    return (
      editor.layers.get(record.layerId) !== undefined &&
      editor.permissions.can('core.view', { layer: record.layerId })
    );
  }

  #shown(entry: PeerPreview, id: ElementId): ElementRecord | undefined {
    let record = entry.shown.get(id);

    if (record === undefined) {
      record = this.#displayed(entry, id);

      if (record === undefined) {
        return undefined;
      }

      entry.shown.set(id, record);
    }

    return this.#viewable(record) ? record : undefined;
  }

  #displayed(entry: PeerPreview, id: ElementId): ElementRecord | undefined {
    const target = entry.targets.get(id);
    const from = entry.from.get(id);

    if (target === undefined || from === undefined || this.#options.interpolationDuration === 0) {
      return target;
    }

    const progress = Math.max(
      0,
      Math.min(1, (this.#frameTime - entry.animationStart) / this.#options.interpolationDuration),
    );

    if (progress >= 1) {
      return target;
    }

    const blended: Record<string, unknown> = { ...target };

    for (const field of NUMERIC_FIELDS) {
      blended[field] = from[field] + (target[field] - from[field]) * progress;
    }

    return Object.freeze(blended) as unknown as ElementRecord;
  }

  #buildTargets(preview: RemotePreviewInput): Map<ElementId, ElementRecord> {
    const editor = this.#host.editor;
    const targets = new Map<ElementId, ElementRecord>();

    for (const [rawId, patch] of Object.entries(preview.patches)) {
      const id = asElementId(rawId);
      const committed = editor.elements.get(id);

      if (committed === undefined) {
        continue;
      }

      const next: Record<string, unknown> = { ...committed };

      for (const [field, value] of Object.entries(patch)) {
        if (PATCH_FIELDS.has(field) && value !== undefined) {
          next[field] = value;
        }
      }

      targets.set(id, freezeJson(next) as unknown as ElementRecord);
    }

    for (const creation of preview.creations) {
      if (
        editor.elements.get(creation.id) === undefined &&
        editor.elements.definitionOf(creation.type) !== undefined
      ) {
        targets.set(
          creation.id,
          freezeJson({ ...creation, order: '￿' }) as unknown as ElementRecord,
        );
      }
    }

    return targets;
  }

  #validate(input: unknown): RemotePreviewInput {
    const value = cloneJson(input, 'preview');

    if (!isObject(value)) {
      throw new ValidationError('Remote previews must be objects.');
    }

    const { previewId, kind, patches, creations, done } = value;

    if (typeof previewId !== 'string' || previewId.length === 0 || previewId.length > 256) {
      throw new ValidationError('Remote preview id is invalid.');
    }

    if (typeof kind !== 'string' || kind.length > 64) {
      throw new ValidationError('Remote preview kind is invalid.');
    }

    if (typeof done !== 'boolean') {
      throw new ValidationError('Remote preview done flag is invalid.');
    }

    if (patches === undefined || !isObject(patches)) {
      throw new ValidationError('Remote preview patches must be an object.');
    }

    if (!Array.isArray(creations)) {
      throw new ValidationError('Remote preview creations must be an array.');
    }

    const creationList: readonly JsonValue[] = creations;

    if (Object.keys(patches).length + creationList.length > MAX_PREVIEW_ELEMENTS) {
      throw new ValidationError(
        `Remote previews may contain at most ${MAX_PREVIEW_ELEMENTS} elements.`,
      );
    }

    const validatedPatches: Record<string, ElementUpdate> = {};

    for (const [id, patch] of Object.entries(patches)) {
      if (!isObject(patch)) {
        throw new ValidationError('Remote preview patches must be objects.');
      }

      for (const field of NUMERIC_FIELDS) {
        if (patch[field] !== undefined && !finite(patch[field])) {
          throw new ValidationError(`Remote preview field "${field}" must be finite.`);
        }
      }

      validatedPatches[id] = patch as ElementUpdate;
    }

    const validatedCreations = creationList.map((creation) => {
      if (
        !isObject(creation) ||
        creation.kind !== 'element' ||
        typeof creation.id !== 'string' ||
        typeof creation.type !== 'string' ||
        typeof creation.layerId !== 'string' ||
        !NUMERIC_FIELDS.every((field) => finite(creation[field]))
      ) {
        throw new ValidationError('Remote preview creations must be element records.');
      }

      return creation as unknown as ElementRecord;
    });

    return {
      previewId,
      kind,
      patches: validatedPatches,
      creations: validatedCreations,
      done,
    };
  }

  #emit(peerId: string, previewId: string, state: RemotePreviewEvent['state']): void {
    this.#host.emit('interaction.remote', { peerId, previewId, state });
  }

  #schedule(): void {
    if (this.#frame !== undefined || this.#peers.size === 0) {
      return;
    }

    this.#frame = this.#host.scheduler.request(() => {
      this.#frame = undefined;
      const now = this.#host.scheduler.now();
      this.#frameTime = now;
      let animating = false;

      for (const [peerId, entry] of [...this.#peers]) {
        const ended =
          entry.endedAt !== undefined && now - entry.endedAt > this.#options.commitWindow;
        const stale = now - entry.updatedAt > this.#options.timeout;

        if (ended || stale) {
          this.#peers.delete(peerId);
          this.#emit(peerId, entry.previewId, 'expired');
          continue;
        }

        if (
          entry.from.size > 0 &&
          now - entry.animationStart < this.#options.interpolationDuration
        ) {
          animating = true;
          entry.shown.clear();
        } else if (entry.from.size > 0) {
          // Arrived: one more update shows the target records, which later frames keep.
          animating = true;
          entry.from.clear();
          entry.shown.clear();
        }
      }

      if (animating) {
        for (const [peerId, entry] of this.#peers) {
          this.#emit(peerId, entry.previewId, 'update');
        }
      }

      this.#schedule();
    });
  }
}
