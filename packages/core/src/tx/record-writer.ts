import { DuplicateIdError, NotFoundError, UnknownTypeError, ValidationError } from '../errors.js';
import {
  asElementId,
  asLayerId,
  type ElementId,
  type LayerId,
  asGroupId,
  asAssetId,
  type AssetId,
  type GroupId,
} from '../model/ids.js';
import { cloneJsonPatchObject } from '../model/json.js';
import {
  asElementRecord,
  createDefaultLayer,
  normalizeClonedRecord,
  normalizeRecord,
  recordKey,
} from '../model/records.js';
import { type ElementDefinition } from '../model/elements.js';

import { orderKeyBetween } from '../model/order.js';

import type {
  DocumentRecord,
  ElementRecord,
  JsonObject,
  JsonValue,
  LayerRecord,
  OrderKey,
} from '../model/types.js';

import type {
  AssetCreateInput,
  AssetPatch,
  GroupCreateInput,
  GroupPatch,
  LayerCreateInput,
  LayerPatch,
  SettingsPatch,
} from '../model/record-inputs.js';

import { DraftRecordMap, type ElementRecordStore } from '../tx/staging.js';
import { compareRecords } from '../tx/record-diff.js';
import {
  ELEMENT_PATCH_KEYS,
  RECORD_PATCH_KEYS,
  UNKNOWN_ELEMENT_PATCH_KEYS,
} from '../tx/record-patch.js';

import type { ElementCreateInput, ElementUpdate } from '../editor.js';

export const RECORD_LABELS = { layer: 'Layer', group: 'Group', asset: 'Asset' } as const;
export type RuntimeCreateInput = ElementCreateInput<string, unknown>;

/** What the record writer needs from the editor. */
export interface RecordWriterDependencies {
  /** Registered element definitions (a live view). */
  readonly definitions: ReadonlyMap<string, ElementDefinition>;
  /** Unknown elements whose type was registered but whose props did not validate. */
  readonly unresolvedUnknown: ReadonlySet<string>;
  nextId(): string;
  /** Extra `data` merged into every element created while set (`elements.setCreateData`). */
  createData(): JsonObject | undefined;
  materializeStyle(type: string, style: JsonObject | undefined): JsonObject | undefined;
  isKnownElement(record: ElementRecord): boolean;
  /** The layer new elements go to when none is given, if the layer controller has one. */
  creationLayer(): LayerId | undefined;
}

/** Writes normalized records in a transaction: ids, layer, order, styles, validation. */
export class RecordWriter {
  readonly #deps: RecordWriterDependencies;

  constructor(dependencies: RecordWriterDependencies) {
    this.#deps = dependencies;
  }

  createLayer(input: LayerCreateInput, records: DraftRecordMap): LayerId {
    const id = asLayerId(input.id ?? this.#deps.nextId());

    if (records.has(recordKey('layer', id))) {
      throw new DuplicateIdError(`Layer id "${id}" already exists.`);
    }

    if (
      input.parentId !== undefined &&
      records.get(recordKey('layer', input.parentId))?.kind !== 'layer'
    ) {
      throw new NotFoundError(`Layer "${input.parentId}" does not exist.`);
    }

    let order = input.order;

    if (order === undefined) {
      let last: OrderKey | undefined;

      for (const record of records.values()) {
        if (
          record.kind === 'layer' &&
          record.parentId === input.parentId &&
          (last === undefined || record.order > last)
        ) {
          last = record.order;
        }
      }

      order = orderKeyBetween(last ?? null, null);
    }

    const raw: Record<string, unknown> = {
      kind: 'layer',
      id,
      name: input.name,
      order,
      hidden: input.hidden ?? false,
      locked: input.locked ?? false,
      opacity: input.opacity ?? 1,
      ...(input.parentId === undefined ? {} : { parentId: input.parentId }),
      ...(input.permissions === undefined ? {} : { permissions: input.permissions }),
      ...(input.data === undefined ? {} : { data: input.data }),
    };
    records.set(recordKey('layer', id), normalizeRecord(raw, this.#deps.definitions));
    return id;
  }

  createGroup(input: GroupCreateInput, records: DraftRecordMap): GroupId {
    const id = asGroupId(input.id ?? this.#deps.nextId());

    if (records.has(recordKey('group', id))) {
      throw new DuplicateIdError(`Group id "${id}" already exists.`);
    }

    if (
      input.parentId !== undefined &&
      records.get(recordKey('group', input.parentId))?.kind !== 'group'
    ) {
      throw new NotFoundError(`Group "${input.parentId}" does not exist.`);
    }

    const raw: Record<string, unknown> = {
      kind: 'group',
      id,
      locked: input.locked ?? false,
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.parentId === undefined ? {} : { parentId: input.parentId }),
      ...(input.permissions === undefined ? {} : { permissions: input.permissions }),
      ...(input.data === undefined ? {} : { data: input.data }),
    };
    records.set(recordKey('group', id), normalizeRecord(raw, this.#deps.definitions));
    return id;
  }

  createAsset(input: AssetCreateInput, records: DraftRecordMap): AssetId {
    const id = asAssetId(input.id ?? this.#deps.nextId());

    if (records.has(recordKey('asset', id))) {
      throw new DuplicateIdError(`Asset id "${id}" already exists.`);
    }

    const raw: Record<string, unknown> = {
      kind: 'asset',
      id,
      type: input.type ?? 'image',
      status: input.status ?? (input.src === undefined ? 'pending' : 'ready'),
    };

    for (const key of ['src', 'mime', 'width', 'height', 'bytes', 'hash', 'data'] as const) {
      if (input[key] !== undefined) {
        raw[key] = input[key];
      }
    }

    records.set(recordKey('asset', id), normalizeRecord(raw, this.#deps.definitions));
    return id;
  }

  /** Patches a layer, group, asset or the settings record (which a first patch creates). */
  updateFields(
    kind: 'layer' | 'group' | 'asset' | 'settings',
    id: string,
    patch: LayerPatch | GroupPatch | AssetPatch | SettingsPatch,
    records: DraftRecordMap,
  ): void {
    const key = recordKey(kind, id);
    const current = records.get(key);

    if (current?.kind !== kind && kind !== 'settings') {
      throw new NotFoundError(`${RECORD_LABELS[kind]} "${id}" does not exist.`);
    }

    const next: Record<string, unknown> = current === undefined ? { kind, id } : { ...current };
    const allowed = RECORD_PATCH_KEYS[kind];

    for (const [field, value] of Object.entries(patch)) {
      if (!allowed.has(field)) {
        throw new ValidationError(`Property "${field}" cannot be patched on ${kind} records.`);
      }

      if (value === undefined) {
        delete next[field];
      } else {
        next[field] = value;
      }
    }

    records.set(key, normalizeRecord(next, this.#deps.definitions));
  }

  deleteRecord(kind: 'layer' | 'group' | 'asset', id: string, records: DraftRecordMap): void {
    if (!records.delete(recordKey(kind, id))) {
      throw new NotFoundError(`${RECORD_LABELS[kind]} "${id}" does not exist.`);
    }
  }

  createElement(input: RuntimeCreateInput, records: ElementRecordStore): ElementId {
    const definition = this.#deps.definitions.get(input.type);

    if (definition === undefined) {
      throw new UnknownTypeError(`Element type "${input.type}" is not registered.`);
    }

    const id = asElementId(input.id ?? this.#deps.nextId());

    if (records.has(recordKey('element', id))) {
      throw new DuplicateIdError(`Element id "${id}" already exists.`);
    }

    const layerId = asLayerId(input.layerId ?? this.defaultLayerId(records));

    if (!records.has(recordKey('layer', layerId))) {
      throw new NotFoundError(`Layer "${layerId}" does not exist.`);
    }

    const order = input.order ?? this.nextElementOrder(records, layerId);
    const props = input.props === undefined ? definition.defaults() : input.props;
    const style = this.#deps.materializeStyle(input.type, input.style);
    const rawRecord: Record<string, unknown> = {
      kind: 'element',
      id,
      type: input.type,
      typeVersion: definition.version,
      layerId,
      order,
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
      props,
      ...(style === undefined ? {} : { style }),
      ...(input.aspectLocked === undefined ? {} : { aspectLocked: input.aspectLocked }),
    };

    for (const key of [
      'groupId',
      'frameId',
      'name',
      'label',
      'link',
      'refs',
      'permissions',
      'data',
    ] as const) {
      const value = input[key];

      if (value !== undefined) {
        rawRecord[key] = value;
      }
    }

    if (this.#deps.createData() !== undefined) {
      const data: unknown = rawRecord.data;
      rawRecord.data =
        data !== null && typeof data === 'object' && !Array.isArray(data)
          ? { ...data, ...this.#deps.createData() }
          : this.#deps.createData();
    }

    const record = normalizeRecord(rawRecord, this.#deps.definitions);
    const element = asElementRecord(record);
    records.set(recordKey('element', element.id), element);
    return element.id;
  }

  updateElement(id: ElementId, patch: ElementUpdate, records: ElementRecordStore): void {
    const key = recordKey('element', id);
    const current = records.get(key);

    if (current?.kind !== 'element') {
      throw new NotFoundError(`Element "${id}" does not exist.`);
    }

    const patchValues = cloneJsonPatchObject(patch, `element "${id}" update`);
    const known = this.#deps.isKnownElement(current);
    const allowed = known ? ELEMENT_PATCH_KEYS : UNKNOWN_ELEMENT_PATCH_KEYS;
    const rawRecord: Record<string, JsonValue> = {
      ...(current as unknown as JsonObject),
    };

    for (const [field, value] of Object.entries(patchValues)) {
      if (!allowed.has(field)) {
        throw new ValidationError(`Property "${field}" cannot be updated on element "${id}".`);
      }

      if (value === undefined) {
        delete rawRecord[field];
      } else {
        rawRecord[field] = value;
      }
    }

    const updated = asElementRecord(this.normalizeExisting(rawRecord, current));
    records.set(key, updated);
  }

  deleteElement(id: ElementId, records: ElementRecordStore): void {
    const key = recordKey('element', id);

    if (!records.delete(key)) {
      throw new NotFoundError(`Element "${id}" does not exist.`);
    }
  }

  defaultLayerId(records: ElementRecordStore): LayerId {
    const hint = this.#deps.creationLayer();

    if (hint !== undefined && records.get(recordKey('layer', hint))?.kind === 'layer') {
      return hint;
    }

    const cached = records instanceof DraftRecordMap ? records.defaultLayer : undefined;

    if (cached !== undefined && records.get(recordKey('layer', cached))?.kind === 'layer') {
      return cached;
    }

    let first: LayerRecord | undefined;

    for (const record of records.values()) {
      if (record.kind === 'layer' && (first === undefined || compareRecords(record, first) < 0)) {
        first = record;
      }
    }

    if (first === undefined) {
      first = createDefaultLayer(this.#deps.nextId());
      records.set(recordKey('layer', first.id), first);
    }

    if (records instanceof DraftRecordMap) {
      records.defaultLayer = first.id;
    }

    return first.id;
  }

  nextElementOrder(records: ElementRecordStore, layerId: LayerId): OrderKey {
    const cache = records instanceof DraftRecordMap ? records.lastOrders : undefined;
    let last = cache?.get(layerId);

    if (last === undefined) {
      for (const record of records.values()) {
        if (
          record.kind === 'element' &&
          record.layerId === layerId &&
          (last === undefined || record.order > last)
        ) {
          last = record.order;
        }
      }
    }

    const next = orderKeyBetween(last ?? null, null);
    cache?.set(layerId, next);
    return next;
  }

  /** Normalizes cloned values; `base` is the record they replace. */
  normalizeExisting(record: JsonObject, base?: DocumentRecord): DocumentRecord {
    const { id, type } = record;

    if (
      record.kind === 'element' &&
      typeof id === 'string' &&
      typeof type === 'string' &&
      this.#deps.unresolvedUnknown.has(recordKey('element', id))
    ) {
      const definitions = new Map(this.#deps.definitions);
      definitions.delete(type);
      return normalizeClonedRecord(record, definitions, base);
    }

    return normalizeClonedRecord(record, this.#deps.definitions, base);
  }
}
