import { deepEqualJson, freezeJson } from '../model/json.js';

import type { DocumentRecord, JsonObject, JsonValue } from '../model/types.js';

import {
  CHANGE_SET_FORMAT,
  CHANGE_SET_FORMAT_VERSION,
  type ChangeOrigin,
  type ChangeOperation,
  type ChangeSet,
} from '../tx/change-set.js';
import { type RecordCollectionView } from './staging.js';

export interface DiffResult {
  readonly operations: readonly ChangeOperation[];
}

export function compareStrings(left: string, right: string): number {
  if (left < right) {
    return -1;
  }

  if (left > right) {
    return 1;
  }

  return 0;
}

export function isJsonObjectValue(value: JsonValue): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function compareRecords(left: DocumentRecord, right: DocumentRecord): number {
  const kindOrder = compareStrings(left.kind, right.kind);

  if (kindOrder !== 0) {
    return kindOrder;
  }

  if (left.kind === 'element' && right.kind === 'element') {
    const layerOrder = compareStrings(left.layerId, right.layerId);

    if (layerOrder !== 0) {
      return layerOrder;
    }
  }

  if ('order' in left && 'order' in right) {
    const order = compareStrings(left.order, right.order);

    if (order !== 0) {
      return order;
    }
  }

  return compareStrings(left.id, right.id);
}

export function sortRecords<RecordType extends DocumentRecord>(
  records: readonly RecordType[],
): RecordType[] {
  return [...records].sort(compareRecords);
}

export const LEAF_DIFF_FIELDS = new Set(['props', 'style', 'data', 'label', 'permissions']);

export const MAX_LEAF_DEPTH = 6;

export const UNSAFE_LEAF_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isLeafSafeKey(key: string): boolean {
  return key.length > 0 && !key.includes('.') && !/^\d+$/.test(key) && !UNSAFE_LEAF_KEYS.has(key);
}

export function diffObjectLeaves(
  path: string,
  before: JsonObject,
  after: JsonObject,
  set: Record<string, JsonValue | undefined>,
  prev: Record<string, JsonValue | undefined>,
  depth: number,
): void {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort(compareStrings);

  if (depth > MAX_LEAF_DEPTH || !keys.every(isLeafSafeKey)) {
    set[path] = after;
    prev[path] = before;
    return;
  }

  for (const key of keys) {
    const beforeHas = Object.hasOwn(before, key);
    const afterHas = Object.hasOwn(after, key);
    const beforeValue = before[key];
    const afterValue = after[key];

    if (beforeHas === afterHas && deepEqualJson(beforeValue, afterValue)) {
      continue;
    }

    const childPath = `${path}.${key}`;

    if (
      beforeValue !== undefined &&
      afterValue !== undefined &&
      isJsonObjectValue(beforeValue) &&
      isJsonObjectValue(afterValue)
    ) {
      diffObjectLeaves(childPath, beforeValue, afterValue, set, prev, depth + 1);
      continue;
    }

    set[childPath] = afterHas ? afterValue : undefined;
    prev[childPath] = beforeHas ? beforeValue : undefined;
  }
}

export function makeRecordDiff(
  previous: RecordCollectionView,
  next: RecordCollectionView,
  changedKeys?: Iterable<string>,
): DiffResult {
  const keys =
    changedKeys === undefined
      ? [...new Set([...previous.keys(), ...next.keys()])]
      : [...new Set(changedKeys)];
  keys.sort(compareStrings);
  const operations: ChangeOperation[] = [];

  for (const key of keys) {
    const before = previous.get(key);
    const after = next.get(key);

    if (before === undefined && after !== undefined) {
      operations.push({ op: 'put', record: after });
      continue;
    }

    if (before !== undefined && after === undefined) {
      operations.push({
        op: 'delete',
        kind: before.kind,
        id: before.id,
        prev: before,
      });
      continue;
    }

    if (before === undefined || after === undefined || before === after) {
      continue;
    }

    const beforeObject = before as unknown as Readonly<Record<string, JsonValue>>;
    const afterObject = after as unknown as Readonly<Record<string, JsonValue>>;
    // Unchanged fields usually keep their value's identity.
    const fields = Object.keys(afterObject).filter(
      (field) => afterObject[field] !== beforeObject[field] || !Object.hasOwn(beforeObject, field),
    );

    for (const field of Object.keys(beforeObject)) {
      if (!Object.hasOwn(afterObject, field)) {
        fields.push(field);
      }
    }

    fields.sort(compareStrings);
    const set: Record<string, JsonValue | undefined> = {};
    const prev: Record<string, JsonValue | undefined> = {};

    for (const field of fields) {
      const beforeHasField = Object.hasOwn(beforeObject, field);
      const afterHasField = Object.hasOwn(afterObject, field);
      const beforeValue = beforeObject[field];
      const afterValue = afterObject[field];

      if (beforeHasField === afterHasField && deepEqualJson(beforeValue, afterValue)) {
        continue;
      }

      if (
        LEAF_DIFF_FIELDS.has(field) &&
        beforeValue !== undefined &&
        afterValue !== undefined &&
        isJsonObjectValue(beforeValue) &&
        isJsonObjectValue(afterValue)
      ) {
        diffObjectLeaves(field, beforeValue, afterValue, set, prev, 1);
        continue;
      }

      set[field] = afterHasField ? afterValue : undefined;
      prev[field] = beforeHasField ? beforeValue : undefined;
    }

    if (Object.keys(set).length > 0) {
      const unset = Object.keys(set).filter((field) => set[field] === undefined);
      operations.push({
        op: 'patch',
        kind: before.kind,
        id: before.id,
        set,
        ...(unset.length === 0 ? {} : { unset }),
        prev,
      });
    }
  }

  return { operations };
}

export function createDerivedChangeSet(
  id: string,
  origin: ChangeOrigin,
  ops: readonly ChangeOperation[],
  previewId?: string,
): ChangeSet {
  const changeSet: {
    format: typeof CHANGE_SET_FORMAT;
    formatVersion: typeof CHANGE_SET_FORMAT_VERSION;
    id: string;
    origin: ChangeOrigin;
    ops: readonly ChangeOperation[];
    previewId?: string;
  } = {
    format: CHANGE_SET_FORMAT,
    formatVersion: CHANGE_SET_FORMAT_VERSION,
    id,
    origin,
    ops: freezeJson([...ops]),
  };

  if (previewId !== undefined) {
    changeSet.previewId = previewId;
  }

  return freezeJson(changeSet);
}
