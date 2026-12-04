import { ValidationError } from '../errors.js';

import type {
  DocumentRecord,
  ElementRecord,
  JsonObject,
  JsonValue,
  RecordKind,
} from '../model/types.js';

import { type ChangeOperation } from '../tx/change-set.js';
import { isJsonObjectValue } from './record-diff.js';

export const ELEMENT_PATCH_KEYS = new Set([
  'layerId',
  'order',
  'groupId',
  'frameId',
  'x',
  'y',
  'w',
  'h',
  'rotation',
  'flipX',
  'flipY',
  'hidden',
  'locked',
  'aspectLocked',
  'opacity',
  'name',
  'style',
  'label',
  'link',
  'refs',
  'permissions',
  'props',
  'data',
]);

export const UNKNOWN_ELEMENT_PATCH_KEYS = new Set([
  'layerId',
  'order',
  'groupId',
  'frameId',
  'x',
  'y',
  'w',
  'h',
  'rotation',
  'flipX',
  'flipY',
  'hidden',
  'locked',
  'opacity',
  'name',
]);

export const RECORD_PATCH_KEYS: Readonly<Record<RecordKind, ReadonlySet<string>>> = {
  element: ELEMENT_PATCH_KEYS,
  layer: new Set([
    'parentId',
    'order',
    'name',
    'hidden',
    'locked',
    'opacity',
    'permissions',
    'data',
  ]),
  group: new Set(['parentId', 'name', 'locked', 'permissions', 'data']),
  asset: new Set(['type', 'status', 'src', 'mime', 'width', 'height', 'bytes', 'hash', 'data']),
  settings: new Set(['grid', 'background', 'data']),
};

export const RESERVED_PATCH_KEYS = new Set(['kind', 'id', 'typeVersion']);

export function applyPathValue(
  current: JsonValue,
  segments: readonly string[],
  value: JsonValue | undefined,
): JsonValue {
  const [head, ...tail] = segments;

  if (head === undefined) {
    throw new ValidationError('Property path must not be empty.');
  }

  if (!isJsonObjectValue(current)) {
    throw new ValidationError(`Cannot apply a property path through "${head}".`);
  }

  const result: Record<string, JsonValue> = { ...current };

  if (tail.length === 0) {
    if (value === undefined) {
      delete result[head];
    } else {
      result[head] = value;
    }

    return result;
  }

  const child = current[head];

  if (child === undefined && value === undefined) {
    return current;
  }

  result[head] = applyPathValue(child === undefined ? {} : child, tail, value);
  return result;
}

export type GeometryPatchField = 'x' | 'y' | 'w' | 'h' | 'rotation';

export function isGeometryPatchField(path: string): path is GeometryPatchField {
  return path === 'x' || path === 'y' || path === 'w' || path === 'h' || path === 'rotation';
}

export function applyPatchToRecord(
  record: DocumentRecord,
  operation: Extract<ChangeOperation, { readonly op: 'patch' }>,
  isKnownElement: (record: ElementRecord) => boolean,
  normalize: (record: JsonObject, base?: DocumentRecord) => DocumentRecord,
): DocumentRecord {
  const allowed =
    record.kind === 'element' && !isKnownElement(record)
      ? UNKNOWN_ELEMENT_PATCH_KEYS
      : RECORD_PATCH_KEYS[record.kind];

  if (record.kind === 'element') {
    const values: Partial<Record<GeometryPatchField, number>> = {};
    let geometryOnly = true;
    const entries = Object.entries(operation.set);

    for (const [path, value] of entries) {
      if (
        !allowed.has(path) ||
        !isGeometryPatchField(path) ||
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        ((path === 'w' || path === 'h') && value < 0)
      ) {
        geometryOnly = false;
        break;
      }

      values[path] = value;
    }

    if (geometryOnly && entries.length > 0) {
      return Object.freeze({ ...record, ...values });
    }
  }

  let patched: JsonValue = record as unknown as JsonValue;

  for (const [path, value] of Object.entries(operation.set)) {
    const segments = path.split('.');
    const topLevel = segments[0];

    if (topLevel === undefined || RESERVED_PATCH_KEYS.has(topLevel) || !allowed.has(topLevel)) {
      throw new ValidationError(`Property "${path}" cannot be patched on ${record.kind} records.`);
    }

    patched = applyPathValue(patched, segments, value);
  }

  return normalize(patched as JsonObject, record);
}
