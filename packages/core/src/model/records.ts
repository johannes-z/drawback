import { validateLabel } from './label.js';
import { validateSettingsFields } from './settings.js';
import {
  IMAGE_MIME_TYPES,
  MAX_ASSET_BYTES,
  MAX_ASSET_DIMENSION,
  validateAssetSource,
} from '../assets/url.js';
import { DuplicateIdError, ValidationError } from '../errors.js';
import { asAssetId, asDocumentId, asElementId, asGroupId, asLayerId } from './ids.js';
import { cloneJson, cloneJsonObject, deepEqualJson, freezeJson } from './json.js';
import { isNamespacedStyleKey, isStyleKey, validateStyle } from './style.js';
import type { ElementDefinition } from './elements.js';
import { parseStandardSchema } from './schema.js';
import { asOrderKey } from './order.js';
import type {
  AssetRecord,
  SettingsRecord,
  DocumentRecord,
  DocumentSnapshot,
  ElementRecord,
  GroupRecord,
  JsonObject,
  JsonValue,
  LayerRecord,
  RecordKind,
} from './types.js';

export const DOCUMENT_FORMAT = 'interactive-canvas-document';
export const DOCUMENT_FORMAT_VERSION = 1;
export const DEFAULT_LAYER_NAME = 'Layer 1';
const SNAPSHOT_KEYS = new Set(['format', 'formatVersion', 'id', 'meta', 'records', 'types']);

export function recordKey(kind: RecordKind, id: string): string {
  return `${kind}\u0000${id}`;
}

function isObject(value: JsonValue): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isJsonArray(value: JsonValue): value is readonly JsonValue[] {
  return Array.isArray(value);
}

function requireObject(value: JsonValue, context: string): JsonObject {
  if (!isObject(value)) {
    throw new ValidationError(`Expected ${context} to be an object.`);
  }

  return value;
}

function optionalObject(object: JsonObject, key: string, context: string): JsonObject | undefined {
  const value = object[key];

  if (value !== undefined && !isObject(value)) {
    throw new ValidationError(`Expected an object at ${context}.${key}.`);
  }

  return value;
}

function optionalArray(
  object: JsonObject,
  key: string,
  context: string,
): readonly JsonValue[] | undefined {
  const value = object[key];

  if (value === undefined) {
    return undefined;
  }

  if (!isJsonArray(value)) {
    throw new ValidationError(`${context}.${key} must be an array.`);
  }

  return value;
}

function requireString(object: JsonObject, key: string, context: string): string {
  const value = object[key];

  if (typeof value !== 'string') {
    throw new ValidationError(`Expected ${context}.${key} to be a string.`);
  }

  return value;
}

function requireNumber(object: JsonObject, key: string, context: string): number {
  const value = object[key];

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ValidationError(`Expected ${context}.${key} to be a finite number.`);
  }

  return value;
}

function requireBoolean(object: JsonObject, key: string, context: string): boolean {
  const value = object[key];

  if (typeof value !== 'boolean') {
    throw new ValidationError(`Expected ${context}.${key} to be a boolean.`);
  }

  return value;
}

function validateOpacity(value: number, context: string): void {
  if (value < 0 || value > 1) {
    throw new ValidationError(`${context}.opacity must be between 0 and 1.`);
  }
}

function validateElementProps(
  record: JsonObject,
  definitions: ReadonlyMap<string, ElementDefinition>,
  type: string,
  version: number,
  context: string,
  base: ElementRecord | undefined,
): { readonly version: number; readonly props: JsonValue } | undefined {
  const definition = definitions.get(type);

  if (definition === undefined || version > definition.version) {
    return undefined;
  }

  if (
    base !== undefined &&
    version === definition.version &&
    base.props === record.props &&
    base.type === type &&
    base.typeVersion === version
  ) {
    return { version, props: base.props };
  }

  let currentVersion = version;
  let props: unknown = record.props;

  while (currentVersion < definition.version) {
    const nextVersion = currentVersion + 1;
    const migration = definition.migrations?.[nextVersion];

    if (migration === undefined) {
      throw new ValidationError(
        `Missing migration for element type "${type}" to version ${nextVersion}.`,
      );
    }

    try {
      props = migration(props);
    } catch (error) {
      throw new ValidationError(
        `Migration for element type "${type}" to version ${nextVersion} failed.`,
        error,
      );
    }

    currentVersion = nextVersion;
  }

  return {
    version: currentVersion,
    props: parseStandardSchema(definition.schema, props, `${context}.props`) as JsonValue,
  };
}

function normalizeElement(
  record: JsonObject,
  definitions: ReadonlyMap<string, ElementDefinition>,
  base: ElementRecord | undefined,
): ElementRecord {
  const context = `element "${String(record.id)}"`;
  const type = requireString(record, 'type', context);
  const typeVersion = requireNumber(record, 'typeVersion', context);

  if (!Number.isInteger(typeVersion) || typeVersion < 1) {
    throw new ValidationError(`${context}.typeVersion must be a positive integer.`);
  }

  const normalizedProps = validateElementProps(
    record,
    definitions,
    type,
    typeVersion,
    context,
    base,
  );
  const opacity = requireNumber(record, 'opacity', context);
  validateOpacity(opacity, context);

  const x = requireNumber(record, 'x', context);
  const y = requireNumber(record, 'y', context);
  const w = requireNumber(record, 'w', context);
  const h = requireNumber(record, 'h', context);

  if (w < 0 || h < 0) {
    throw new ValidationError(`${context} width and height must not be negative.`);
  }

  const result: Record<string, JsonValue> = {
    ...record,
    kind: 'element',
    id: asElementId(requireString(record, 'id', context)),
    type,
    typeVersion: normalizedProps?.version ?? typeVersion,
    layerId: asLayerId(requireString(record, 'layerId', context)),
    order: asOrderKey(requireString(record, 'order', context)),
    x,
    y,
    w,
    h,
    rotation: requireNumber(record, 'rotation', context),
    flipX: requireBoolean(record, 'flipX', context),
    flipY: requireBoolean(record, 'flipY', context),
    hidden: requireBoolean(record, 'hidden', context),
    locked: requireBoolean(record, 'locked', context),
    opacity,
    props: normalizedProps === undefined ? (record.props ?? null) : normalizedProps.props,
  };

  if (record.groupId !== undefined) {
    result.groupId = asGroupId(requireString(record, 'groupId', context));
  }

  if (record.frameId !== undefined) {
    result.frameId = asElementId(requireString(record, 'frameId', context));
  }

  if (record.name !== undefined && typeof record.name !== 'string') {
    throw new ValidationError(`${context}.name must be a string.`);
  }

  const style = optionalObject(record, 'style', context);

  if (style !== undefined && style !== base?.style) {
    validateStyle(style, context, { allowUnknown: true });
  }

  optionalObject(record, 'data', context);

  if (record.aspectLocked !== undefined) {
    result.aspectLocked = requireBoolean(record, 'aspectLocked', context);
  }

  if (
    record.label !== undefined &&
    record.label !== base?.label &&
    normalizedProps !== undefined &&
    definitions.get(type)?.label !== undefined
  ) {
    result.label = validateLabel(record.label, context);
  }

  const refs = optionalArray(record, 'refs', context);

  if (refs !== undefined) {
    result.refs = refs;
  }

  const permissions = normalizePermissions(record.permissions, context);

  if (permissions !== undefined) {
    result.permissions = permissions;
  }

  return freezeJson(result) as unknown as ElementRecord;
}

const CAPABILITY_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/;
const MAX_PERMISSION_ENTRIES = 256;

function normalizeCapabilityList(
  value: JsonValue | undefined,
  context: string,
): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!Array.isArray(value) || value.length > MAX_PERMISSION_ENTRIES) {
    throw new ValidationError(
      `${context} must be an array of at most ${MAX_PERMISSION_ENTRIES} capability strings.`,
    );
  }

  const result: string[] = [];

  for (const entry of value) {
    if (typeof entry !== 'string' || !CAPABILITY_PATTERN.test(entry)) {
      throw new ValidationError(`${context} contains an invalid capability "${String(entry)}".`);
    }

    if (!result.includes(entry)) {
      result.push(entry);
    }
  }

  return result;
}

export function normalizePermissions(
  value: JsonValue | undefined,
  context: string,
): JsonObject | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError(`${context}.permissions must be an object.`);
  }

  const result: Record<string, JsonValue> = {};

  for (const [key, entry] of Object.entries(value)) {
    if (key !== 'allow' && key !== 'deny') {
      throw new ValidationError(`${context}.permissions has unknown property "${key}".`);
    }

    const list = normalizeCapabilityList(entry, `${context}.permissions.${key}`);

    if (list !== undefined) {
      result[key] = list;
    }
  }

  return result;
}

function normalizeLayer(record: JsonObject): LayerRecord {
  const context = `layer "${String(record.id)}"`;
  const opacity = requireNumber(record, 'opacity', context);
  validateOpacity(opacity, context);

  const result: Record<string, JsonValue> = {
    ...record,
    kind: 'layer',
    id: asLayerId(requireString(record, 'id', context)),
    order: asOrderKey(requireString(record, 'order', context)),
    name: requireString(record, 'name', context),
    hidden: requireBoolean(record, 'hidden', context),
    locked: requireBoolean(record, 'locked', context),
    opacity,
  };

  if (record.parentId !== undefined) {
    result.parentId = asLayerId(requireString(record, 'parentId', context));
  }

  for (const key of ['data'] as const) {
    const value = optionalObject(record, key, context);

    if (value !== undefined) {
      result[key] = value;
    }
  }

  const permissions = normalizePermissions(record.permissions, context);

  if (permissions !== undefined) {
    result.permissions = permissions;
  }

  return freezeJson(result) as unknown as LayerRecord;
}

function normalizeGroup(record: JsonObject): GroupRecord {
  const context = `group "${String(record.id)}"`;
  const result: Record<string, JsonValue> = {
    ...record,
    kind: 'group',
    id: asGroupId(requireString(record, 'id', context)),
    locked: requireBoolean(record, 'locked', context),
  };

  if (record.parentId !== undefined) {
    result.parentId = asGroupId(requireString(record, 'parentId', context));
  }

  if (record.name !== undefined && typeof record.name !== 'string') {
    throw new ValidationError(`${context}.name must be a string.`);
  }

  for (const key of ['data'] as const) {
    const value = optionalObject(record, key, context);

    if (value !== undefined) {
      result[key] = value;
    }
  }

  const permissions = normalizePermissions(record.permissions, context);

  if (permissions !== undefined) {
    result.permissions = permissions;
  }

  return freezeJson(result) as unknown as GroupRecord;
}

function normalizeAsset(record: JsonObject): AssetRecord {
  const context = `asset "${String(record.id)}"`;
  const status = requireString(record, 'status', context);

  if (status !== 'ready' && status !== 'pending') {
    throw new ValidationError(`${context}.status must be "ready" or "pending".`);
  }

  const type = requireString(record, 'type', context);
  const source = record.src;

  if (status === 'pending' && source !== undefined) {
    throw new ValidationError(`${context}.pending assets must not have a source URL.`);
  }

  if (source !== undefined) {
    validateAssetSource(source, context);
  }

  const mime = record.mime;

  if (
    type === 'image' &&
    mime !== undefined &&
    (typeof mime !== 'string' || !IMAGE_MIME_TYPES.includes(mime))
  ) {
    throw new ValidationError(`${context}.mime is not a supported image type.`);
  }

  const result: Record<string, JsonValue> = {
    ...record,
    kind: 'asset',
    id: asAssetId(requireString(record, 'id', context)),
    type,
    status,
  };

  for (const key of ['src', 'mime', 'hash'] as const) {
    if (record[key] !== undefined && typeof record[key] !== 'string') {
      throw new ValidationError(`${context}.${key} must be a string.`);
    }
  }

  for (const key of ['width', 'height', 'bytes'] as const) {
    if (record[key] !== undefined) {
      const value = requireNumber(record, key, context);
      const max = key === 'bytes' ? MAX_ASSET_BYTES : MAX_ASSET_DIMENSION;

      if (value < 0 || value > max) {
        throw new ValidationError(`${context}.${key} must be between 0 and ${max}.`);
      }
    }
  }

  const data = optionalObject(record, 'data', context);

  if (data !== undefined) {
    result.data = data;
  }

  return freezeJson(result) as unknown as AssetRecord;
}

export function normalizeRecord(
  input: unknown,
  definitions: ReadonlyMap<string, ElementDefinition>,
): DocumentRecord {
  return normalizeClonedRecord(requireObject(cloneJson(input, 'record'), 'record'), definitions);
}

/**
 * Normalizes a record whose values are clones already. Values it shares with `base`, the
 * normalized record it replaces, are not validated again.
 */
export function normalizeClonedRecord(
  record: JsonObject,
  definitions: ReadonlyMap<string, ElementDefinition>,
  base?: DocumentRecord,
): DocumentRecord {
  const kind = requireString(record, 'kind', 'record');

  switch (kind) {
    case 'element':
      return normalizeElement(record, definitions, base?.kind === 'element' ? base : undefined);
    case 'layer':
      return normalizeLayer(record);
    case 'group':
      return normalizeGroup(record);
    case 'asset':
      return normalizeAsset(record);
    case 'settings':
      validateSettingsFields(record, 'settings record');
      return freezeJson({ ...record }) as unknown as SettingsRecord;
    default:
      throw new ValidationError(`Unknown record kind "${kind}".`);
  }
}

function validateParentAcyclic<Id extends string>(
  records: ReadonlyMap<string, { readonly id: Id; readonly parentId?: Id }>,
  kind: string,
): void {
  const complete = new Set<Id>();

  for (const start of records.values()) {
    const path = new Set<Id>();
    let current: { readonly id: Id; readonly parentId?: Id } | undefined = start;

    while (current !== undefined) {
      if (complete.has(current.id)) {
        break;
      }

      if (path.has(current.id)) {
        throw new ValidationError(`${kind} hierarchy contains a cycle at "${current.id}".`);
      }

      path.add(current.id);

      if (current.parentId === undefined) {
        current = undefined;
      } else {
        const parent = records.get(current.parentId);

        if (parent === undefined) {
          throw new ValidationError(`${kind} "${current.id}" references a missing parent.`);
        }

        current = parent;
      }
    }

    for (const id of path) {
      complete.add(id);
    }
  }
}

export function validateRecordCollection(
  records: Iterable<DocumentRecord>,
): Map<string, DocumentRecord> {
  const byKey = new Map<string, DocumentRecord>();
  const layers = new Map<string, LayerRecord>();
  const groups = new Map<string, GroupRecord>();

  for (const record of records) {
    const key = recordKey(record.kind, record.id);

    if (byKey.has(key)) {
      throw new DuplicateIdError(`Duplicate ${record.kind} id "${record.id}".`);
    }

    byKey.set(key, record);

    if (record.kind === 'layer') {
      layers.set(record.id, record);
    } else if (record.kind === 'group') {
      groups.set(record.id, record);
    }
  }

  for (const record of byKey.values()) {
    if (record.kind === 'element') {
      if (!layers.has(record.layerId)) {
        throw new ValidationError(
          `Element "${record.id}" references missing layer "${record.layerId}".`,
        );
      }

      if (record.groupId !== undefined && !groups.has(record.groupId)) {
        throw new ValidationError(
          `Element "${record.id}" references missing group "${record.groupId}".`,
        );
      }
    }
  }

  validateParentAcyclic(layers, 'Layer');
  validateParentAcyclic(groups, 'Group');
  return byKey;
}

/** Unknown style keys survive load, but writes must not add or change them. */
function rejectNewUnknownStyleKeys(before: DocumentRecord | undefined, after: ElementRecord): void {
  const style = after.style;

  if (style === undefined) {
    return;
  }

  const previous = before?.kind === 'element' ? before.style : undefined;

  if (previous === style) {
    return;
  }

  for (const key of Object.keys(style)) {
    if (isStyleKey(key) || isNamespacedStyleKey(key)) {
      continue;
    }

    if (previous === undefined || !deepEqualJson(previous[key], style[key])) {
      throw new ValidationError(
        `element "${after.id}".style.${key} is not a known style key; extension keys must be namespaced.`,
      );
    }
  }
}

export function validateRecordChanges(
  previous: { get(key: string): DocumentRecord | undefined },
  next: {
    get(key: string): DocumentRecord | undefined;
    values(): Iterable<DocumentRecord>;
  },
  changedKeys: Iterable<string>,
): void {
  const keys = [...changedKeys];
  // Layer and group changes can break references anywhere, so check the whole collection.
  const structural = keys.some((key) => {
    const before = previous.get(key);
    const after = next.get(key);
    return (
      before?.kind === 'layer' ||
      before?.kind === 'group' ||
      after?.kind === 'layer' ||
      after?.kind === 'group'
    );
  });

  if (structural) {
    validateRecordCollection(next.values());
  }

  for (const key of keys) {
    const record = next.get(key);

    if (record?.kind !== 'element') {
      continue;
    }

    rejectNewUnknownStyleKeys(previous.get(key), record);

    if (structural) {
      continue;
    }

    if (next.get(recordKey('layer', record.layerId))?.kind !== 'layer') {
      throw new ValidationError(
        `Element "${record.id}" references missing layer "${record.layerId}".`,
      );
    }

    if (
      record.groupId !== undefined &&
      next.get(recordKey('group', record.groupId))?.kind !== 'group'
    ) {
      throw new ValidationError(
        `Element "${record.id}" references missing group "${record.groupId}".`,
      );
    }
  }
}

export function normalizeSnapshot(
  input: unknown,
  definitions: ReadonlyMap<string, ElementDefinition>,
): DocumentSnapshot {
  const snapshot = requireObject(cloneJson(input, 'document'), 'document');

  for (const key of Object.keys(snapshot)) {
    if (!SNAPSHOT_KEYS.has(key)) {
      throw new ValidationError(`Unknown document property "${key}".`);
    }
  }

  if (snapshot.format !== DOCUMENT_FORMAT) {
    throw new ValidationError(`Unsupported document format "${String(snapshot.format)}".`);
  }

  if (snapshot.formatVersion !== DOCUMENT_FORMAT_VERSION) {
    throw new ValidationError(
      `Unsupported document format version "${String(snapshot.formatVersion)}".`,
    );
  }

  const id = asDocumentId(requireString(snapshot, 'id', 'document'));
  const rawRecords = snapshot.records;

  if (!Array.isArray(rawRecords)) {
    throw new ValidationError('Document records must be an array.');
  }

  if (rawRecords.length > 100_000) {
    throw new ValidationError('Document exceeds the 100000 record limit.');
  }

  const records = rawRecords.map((record) =>
    normalizeClonedRecord(requireObject(record, 'record'), definitions),
  );
  validateRecordCollection(records);

  const result: {
    format: typeof DOCUMENT_FORMAT;
    formatVersion: typeof DOCUMENT_FORMAT_VERSION;
    id: typeof id;
    meta?: JsonObject;
    records: readonly DocumentRecord[];
    types?: Readonly<Record<string, number>>;
  } = {
    format: DOCUMENT_FORMAT,
    formatVersion: DOCUMENT_FORMAT_VERSION,
    id,
    records: freezeJson(records),
  };

  if (snapshot.meta !== undefined) {
    result.meta = cloneJsonObject(snapshot.meta, 'document.meta');
  }

  if (snapshot.types !== undefined) {
    const types = cloneJsonObject(snapshot.types, 'document.types');
    const normalizedTypes: Record<string, number> = {};

    for (const [type, version] of Object.entries(types)) {
      if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
        throw new ValidationError(`Invalid version for element type "${type}".`);
      }

      normalizedTypes[type] = version;
    }

    result.types = freezeJson(normalizedTypes);
  }

  return freezeJson(result);
}

export function createDefaultLayer(id: string): LayerRecord {
  const record: LayerRecord = {
    kind: 'layer',
    id: asLayerId(id),
    order: asOrderKey('a0'),
    name: DEFAULT_LAYER_NAME,
    hidden: false,
    locked: false,
    opacity: 1,
  };

  return freezeJson(record);
}

export function asElementRecord(record: DocumentRecord): ElementRecord {
  if (record.kind !== 'element') {
    throw new ValidationError(`Expected an element record, received "${record.kind}".`);
  }

  return record;
}
