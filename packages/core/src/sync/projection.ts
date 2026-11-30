import { deepEqualJson } from '../model/json.js';
import { recordKey } from '../model/records.js';
import type {
  DocumentRecord,
  ElementRecord,
  JsonValue,
  LayerRecord,
  RecordKind,
} from '../model/types.js';
import type { RecordLookup } from '../permissions/permissions.js';
import type { ChangeOperation, ChangeSet, PatchOperation } from '../tx/change-set.js';
import type { InteractionPreviewEvent } from '../interactions/interactions.js';

/**
 * Rewrites a record before it reaches a viewer. Returning `undefined` hides the record from
 * that viewer as if it lacked `core.view`.
 */
export type ProjectionTransform = (
  record: DocumentRecord,
  actor: JsonValue | undefined,
) => DocumentRecord | undefined;

export interface ProjectionOptions {
  readonly transform?: ProjectionTransform;
}

export interface ProjectionHost {
  readonly get: RecordLookup;
  records(): Iterable<DocumentRecord>;
  viewable(
    actor: JsonValue | undefined,
    record: ElementRecord | LayerRecord,
    lookup: RecordLookup,
  ): boolean;
  assetsOf(element: ElementRecord): readonly string[];
  references(assetId: string): readonly string[];
}

type Mutable = Record<string, JsonValue>;

function setPath(target: Mutable, segments: readonly string[], value: JsonValue | undefined): void {
  const [head, ...tail] = segments;

  if (head === undefined) {
    return;
  }

  if (tail.length === 0) {
    if (value === undefined) {
      delete target[head];
    } else {
      target[head] = value;
    }

    return;
  }

  const child = target[head];
  const next: Mutable =
    child !== null && typeof child === 'object' && !Array.isArray(child)
      ? { ...(child as Mutable) }
      : {};
  setPath(next, tail, value);
  target[head] = next;
}

function revertPatch(record: DocumentRecord, operation: PatchOperation): DocumentRecord {
  const result: Mutable = { ...(record as unknown as Mutable) };
  const prev = operation.prev ?? {};

  for (const path of Object.keys(operation.set)) {
    setPath(result, path.split('.'), prev[path]);
  }

  return result as unknown as DocumentRecord;
}

function keyOf(operation: ChangeOperation): string {
  return operation.op === 'put'
    ? recordKey(operation.record.kind, operation.record.id)
    : recordKey(operation.kind, operation.id);
}

function kindOf(operation: ChangeOperation): RecordKind {
  return operation.op === 'put' ? operation.record.kind : operation.kind;
}

function diffRecords(
  before: DocumentRecord,
  after: DocumentRecord,
): Pick<PatchOperation, 'set' | 'unset'> | undefined {
  const left = before as unknown as Readonly<Record<string, JsonValue>>;
  const right = after as unknown as Readonly<Record<string, JsonValue>>;
  const set: Record<string, JsonValue | undefined> = {};
  const unset: string[] = [];

  for (const field of new Set([...Object.keys(left), ...Object.keys(right)])) {
    if (field === 'kind' || field === 'id') {
      continue;
    }

    const value = right[field];

    if (!Object.hasOwn(right, field)) {
      set[field] = undefined;
      unset.push(field);
    } else if (!Object.hasOwn(left, field) || !deepEqualJson(left[field], value)) {
      set[field] = value;
    }
  }

  if (Object.keys(set).length === 0) {
    return undefined;
  }

  return unset.length === 0 ? { set } : { set, unset };
}

class Projector {
  readonly #before = new Map<string, DocumentRecord | undefined>();
  readonly #beforeLookup: RecordLookup;

  readonly #host: ProjectionHost;
  readonly #actor: JsonValue | undefined;
  readonly #options: ProjectionOptions;

  constructor(
    host: ProjectionHost,
    actor: JsonValue | undefined,
    options: ProjectionOptions,
    changeSet: ChangeSet,
  ) {
    this.#host = host;
    this.#actor = actor;
    this.#options = options;
    for (const operation of changeSet.ops) {
      const key = keyOf(operation);

      if (this.#before.has(key)) {
        continue;
      }

      if (operation.op === 'put') {
        this.#before.set(key, undefined);
      } else if (operation.op === 'delete') {
        this.#before.set(key, operation.prev);
      } else {
        const current = host.get(operation.kind, operation.id);
        this.#before.set(key, current === undefined ? undefined : revertPatch(current, operation));
      }
    }

    this.#beforeLookup = (kind, id) => {
      const key = recordKey(kind, id);
      return this.#before.has(key) ? this.#before.get(key) : host.get(kind, id);
    };
  }

  visible(record: DocumentRecord | undefined, lookup: RecordLookup): DocumentRecord | undefined {
    if (record === undefined) {
      return undefined;
    }

    if (record.kind === 'element' || record.kind === 'layer') {
      if (!this.#host.viewable(this.#actor, record, lookup)) {
        return undefined;
      }
    } else if (record.kind === 'asset') {
      const referencing =
        lookup === this.#host.get
          ? this.#host.references(record.id)
          : this.#referencesBefore(record.id);
      const shown = referencing.some((id) => {
        const element = lookup('element', id);
        return element?.kind === 'element' && this.#host.viewable(this.#actor, element, lookup);
      });

      if (!shown) {
        return undefined;
      }
    }

    return this.#options.transform === undefined
      ? record
      : this.#options.transform(record, this.#actor);
  }

  project(changeSet: ChangeSet): ChangeSet {
    const operations = new Map<string, ChangeOperation>();

    for (const operation of changeSet.ops) {
      operations.set(keyOf(operation), operation);
    }

    const candidates = new Set(operations.keys());
    const structural = changeSet.ops.some((operation) => {
      const kind = kindOf(operation);
      return kind === 'layer' || kind === 'group';
    });

    if (structural) {
      for (const record of this.#host.records()) {
        if (record.kind === 'element') {
          candidates.add(recordKey('element', record.id));
        }
      }
    }

    for (const key of [...candidates]) {
      for (const record of [this.#before.get(key), this.#current(key)]) {
        if (record?.kind === 'element') {
          for (const assetId of this.#host.assetsOf(record)) {
            candidates.add(recordKey('asset', assetId));
          }
        }
      }
    }

    const ops: ChangeOperation[] = [];

    for (const key of [...candidates].sort()) {
      const before = this.visible(this.#beforeOf(key), this.#beforeLookup);
      const after = this.visible(this.#current(key), this.#host.get);
      const operation = operations.get(key);

      if (after !== undefined && before === undefined) {
        ops.push({ op: 'put', record: after });
      } else if (after === undefined && before !== undefined) {
        ops.push({ op: 'delete', kind: before.kind, id: before.id });
      } else if (after !== undefined && before !== undefined && operation !== undefined) {
        if (this.#options.transform === undefined && operation.op === 'patch') {
          ops.push(operation);
          continue;
        }

        const patch = diffRecords(before, after);

        if (patch !== undefined) {
          ops.push({ op: 'patch', kind: after.kind, id: after.id, ...patch });
        }
      }
    }

    const projected: ChangeSet = {
      format: changeSet.format,
      formatVersion: changeSet.formatVersion,
      id: changeSet.id,
      origin: changeSet.origin,
      ops,
    };

    return changeSet.previewId === undefined
      ? projected
      : { ...projected, previewId: changeSet.previewId };
  }

  #beforeOf(key: string): DocumentRecord | undefined {
    if (this.#before.has(key)) {
      return this.#before.get(key);
    }

    return this.#current(key);
  }

  #current(key: string): DocumentRecord | undefined {
    const separator = key.indexOf('\u0000');
    return this.#host.get(key.slice(0, separator) as RecordKind, key.slice(separator + 1));
  }

  #referencesBefore(assetId: string): readonly string[] {
    const ids = new Set(this.#host.references(assetId));

    for (const [key, record] of this.#before) {
      if (!key.startsWith(recordKey('element', ''))) {
        continue;
      }

      const id = key.slice(recordKey('element', '').length);
      ids.delete(id);

      if (record?.kind === 'element' && this.#host.assetsOf(record).includes(assetId)) {
        ids.add(id);
      }
    }

    return [...ids];
  }
}

/** Projects a just-committed change set onto what `actor` may see. */
export function projectChangeSet(
  host: ProjectionHost,
  changeSet: ChangeSet,
  actor: JsonValue | undefined,
  options: ProjectionOptions = {},
): ChangeSet {
  return new Projector(host, actor, options, changeSet).project(changeSet);
}

/** Records of the current document that `actor` may see, after `transform`. */
export function projectRecords(
  host: ProjectionHost,
  actor: JsonValue | undefined,
  options: ProjectionOptions = {},
): DocumentRecord[] {
  const projector = new Projector(host, actor, options, {
    format: 'interactive-canvas-changes',
    formatVersion: 1,
    id: 'snapshot',
    origin: { kind: 'load' },
    ops: [],
  });
  const result: DocumentRecord[] = [];

  for (const record of host.records()) {
    const visible = projector.visible(record, host.get);

    if (visible !== undefined) {
      result.push(visible);
    }
  }

  return result;
}

/** Drops preview patches and creations of elements `actor` may not view. */
export function projectPreview(
  host: ProjectionHost,
  preview: InteractionPreviewEvent,
  actor: JsonValue | undefined,
  options: ProjectionOptions = {},
): InteractionPreviewEvent | undefined {
  const patches: Record<string, InteractionPreviewEvent['patches'][string]> = {};
  let patched = 0;

  for (const [id, patch] of Object.entries(preview.patches)) {
    const element = host.get('element', id);

    if (element?.kind === 'element' && host.viewable(actor, element, host.get)) {
      patches[id] = patch;
      patched += 1;
    }
  }

  const creations: ElementRecord[] = [];

  for (const record of preview.creations) {
    if (!host.viewable(actor, record, host.get)) {
      continue;
    }

    const transformed = options.transform === undefined ? record : options.transform(record, actor);

    if (transformed?.kind === 'element') {
      creations.push(transformed);
    }
  }

  if (patched === 0 && creations.length === 0 && !preview.done) {
    return undefined;
  }

  return { ...preview, patches, creations };
}
