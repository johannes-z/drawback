import { ValidationError } from '../errors.js';
import {
  cloneJson,
  cloneJsonObject,
  cloneJsonPatchObject,
  consumeJsonCloneBudget,
  createJsonCloneBudget,
  freezeJson,
  type JsonCloneBudget,
} from '../model/json.js';
import { asElementId, hasControlCharacter, type ElementId } from '../model/ids.js';
import type { DocumentRecord, JsonValue, RecordKind } from '../model/types.js';

export const CHANGE_SET_FORMAT = 'drawback/changes';
export const CHANGE_SET_FORMAT_VERSION = 1;
const MAX_CHANGE_SET_OPS = 100_000;
const MAX_PATH_DEPTH = 32;

export type ChangeOriginKind =
  'local-user' | 'local-api' | 'plugin' | 'remote' | 'history' | 'load' | 'migration';

export interface ChangeOrigin {
  readonly kind: ChangeOriginKind;
  readonly source?: string;
  readonly peerId?: string;
  readonly meta?: JsonValue;
}

export interface PutOperation {
  readonly op: 'put';
  readonly record: DocumentRecord;
}

export interface PatchOperation {
  readonly op: 'patch';
  readonly kind: RecordKind;
  readonly id: string;
  readonly set: Readonly<Record<string, JsonValue | undefined>>;
  readonly unset?: readonly string[];
  readonly prev?: Readonly<Record<string, JsonValue | undefined>>;
}

export interface DeleteOperation {
  readonly op: 'delete';
  readonly kind: RecordKind;
  readonly id: string;
  readonly prev?: DocumentRecord;
}

export type ChangeOperation = PutOperation | PatchOperation | DeleteOperation;

export interface ChangeSet {
  readonly format: typeof CHANGE_SET_FORMAT;
  readonly formatVersion: typeof CHANGE_SET_FORMAT_VERSION;
  readonly id: string;
  readonly origin: ChangeOrigin;
  readonly ops: readonly ChangeOperation[];
  readonly previewId?: string;
}

const RECORD_KINDS = new Set<RecordKind>(['element', 'layer', 'group', 'asset', 'settings']);
const ORIGIN_KINDS = new Set<ChangeOriginKind>([
  'local-user',
  'local-api',
  'plugin',
  'remote',
  'history',
  'load',
  'migration',
]);
const UNSAFE_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const CHANGE_SET_KEYS = new Set(['format', 'formatVersion', 'id', 'origin', 'ops', 'previewId']);
const OPERATION_KEYS = new Set(['op', 'record', 'kind', 'id', 'set', 'unset', 'prev']);
const ORIGIN_KEYS = new Set(['kind', 'source', 'peerId', 'meta']);

function isArrayValue(value: unknown, context: string): value is unknown[] {
  try {
    return Array.isArray(value);
  } catch (error) {
    throw new ValidationError(`Unable to inspect ${context}.`, error);
  }
}

function readPlainObject(
  value: unknown,
  context: string,
  budget: JsonCloneBudget,
): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || isArrayValue(value, context)) {
    throw new ValidationError(`${context} must be an object.`);
  }

  let prototype: object | null;
  let keys: (string | symbol)[];

  try {
    prototype = Object.getPrototypeOf(value) as object | null;
    keys = Reflect.ownKeys(value);
  } catch (error) {
    throw new ValidationError(`Unable to inspect ${context}.`, error);
  }

  if (prototype !== Object.prototype && prototype !== null) {
    throw new ValidationError(`${context} must be a plain object.`);
  }

  consumeJsonCloneBudget(budget, keys.length + 1, context);
  const result = Object.create(null) as Record<string, unknown>;

  for (const key of keys) {
    if (typeof key !== 'string' || UNSAFE_PATH_SEGMENTS.has(key)) {
      throw new ValidationError(`Invalid property name in ${context}.`);
    }

    let descriptor: PropertyDescriptor | undefined;

    try {
      descriptor = Object.getOwnPropertyDescriptor(value, key);
    } catch (error) {
      throw new ValidationError(`Unable to inspect ${context}.${key}.`, error);
    }

    if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) {
      throw new ValidationError(`Non-JSON property in ${context}.`);
    }

    result[key] = descriptor.value;
  }

  return result;
}

function readPlainArray(value: unknown, context: string, budget: JsonCloneBudget): unknown[] {
  if (!isArrayValue(value, context)) {
    throw new ValidationError(`${context} must be an array.`);
  }

  let prototype: object | null;
  let length: number;
  let keys: (string | symbol)[];

  try {
    prototype = Object.getPrototypeOf(value) as object | null;
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');

    if (
      lengthDescriptor === undefined ||
      typeof lengthDescriptor.value !== 'number' ||
      !Number.isInteger(lengthDescriptor.value) ||
      lengthDescriptor.value < 0
    ) {
      throw new ValidationError(`Invalid array length at ${context}.`);
    }

    length = lengthDescriptor.value;
    keys = Reflect.ownKeys(value);
  } catch (error) {
    if (error instanceof ValidationError) {
      throw error;
    }

    throw new ValidationError(`Unable to inspect ${context}.`, error);
  }

  if (prototype !== Array.prototype) {
    throw new ValidationError(`${context} must be a standard array.`);
  }

  if (length > MAX_CHANGE_SET_OPS) {
    throw new ValidationError(`Change set exceeds the ${MAX_CHANGE_SET_OPS} operation limit.`);
  }

  consumeJsonCloneBudget(budget, length + 1, context);

  for (const key of keys) {
    if (
      key !== 'length' &&
      (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= length)
    ) {
      throw new ValidationError(`Non-index property in ${context}.`);
    }
  }

  const items: unknown[] = [];

  for (let index = 0; index < length; index += 1) {
    let descriptor: PropertyDescriptor | undefined;

    try {
      descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    } catch (error) {
      throw new ValidationError(`Unable to inspect ${context}[${index}].`, error);
    }

    if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) {
      throw new ValidationError(`Sparse or accessor array entry at ${context}[${index}].`);
    }

    items.push(descriptor.value);
  }

  return items;
}

function requireString(
  object: Readonly<Record<string, unknown>>,
  key: string,
  context: string,
): string {
  const value = object[key];

  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 256 ||
    hasControlCharacter(value)
  ) {
    throw new ValidationError(`${context}.${key} must be a non-empty string.`);
  }

  return value;
}

export function normalizeOrigin(
  value: unknown,
  budget: JsonCloneBudget = createJsonCloneBudget(),
): ChangeOrigin {
  const origin = cloneJsonObject(value, 'changeSet.origin', budget);

  for (const key of Object.keys(origin)) {
    if (!ORIGIN_KEYS.has(key)) {
      throw new ValidationError(`Unknown change origin property "${key}".`);
    }
  }

  const kind = requireString(origin, 'kind', 'changeSet.origin');

  if (!ORIGIN_KINDS.has(kind as ChangeOriginKind)) {
    throw new ValidationError(`Invalid change origin "${kind}".`);
  }

  const result: {
    kind: ChangeOriginKind;
    source?: string;
    peerId?: string;
    meta?: JsonValue;
  } = { kind: kind as ChangeOriginKind };

  for (const key of ['source', 'peerId'] as const) {
    const field = origin[key];

    if (field !== undefined) {
      if (typeof field !== 'string') {
        throw new ValidationError(`changeSet.origin.${key} must be a string.`);
      }

      requireString({ [key]: field }, key, 'changeSet.origin');
      result[key] = field;
    }
  }

  if (origin.meta !== undefined) {
    result.meta = cloneJson(origin.meta, 'changeSet.origin.meta', budget);
  }

  return freezeJson(result);
}

function normalizePatchValues(
  value: unknown,
  context: string,
  budget: JsonCloneBudget,
  allowEmpty = false,
): Readonly<Record<string, JsonValue | undefined>> {
  const values = cloneJsonPatchObject(value, context, budget);
  const result = Object.create(null) as Record<string, JsonValue | undefined>;

  for (const [path, entry] of Object.entries(values)) {
    const segments = path.split('.');

    assertPatchPath(path, segments, context);
    result[path] = entry;
  }

  if (!allowEmpty && Object.keys(result).length === 0) {
    throw new ValidationError(`${context} must contain at least one path.`);
  }

  return freezeJson(result);
}

function assertPatchPath(path: string, segments: readonly string[], context: string): void {
  if (
    path.length > 1_024 ||
    segments.length === 0 ||
    segments.length > MAX_PATH_DEPTH ||
    segments.some(
      (segment) =>
        segment.length === 0 || UNSAFE_PATH_SEGMENTS.has(segment) || /^\d+$/.test(segment),
    )
  ) {
    throw new ValidationError(`Invalid property path "${path}" in ${context}.`);
  }
}

function normalizeUnsetPaths(value: unknown, context: string): readonly string[] {
  if (!Array.isArray(value) || value.length > MAX_CHANGE_SET_OPS) {
    throw new ValidationError(`${context} must be an array of property paths.`);
  }

  const paths: string[] = [];

  for (const entry of value) {
    if (typeof entry !== 'string') {
      throw new ValidationError(`${context} must only contain strings.`);
    }

    assertPatchPath(entry, entry.split('.'), context);

    if (!paths.includes(entry)) {
      paths.push(entry);
    }
  }

  return paths;
}

function normalizeOperation(
  value: unknown,
  index: number,
  budget: JsonCloneBudget,
): ChangeOperation {
  const context = `changeSet.ops[${index}]`;
  const operation = readPlainObject(value, context, budget);

  for (const key of Object.keys(operation)) {
    if (!OPERATION_KEYS.has(key)) {
      throw new ValidationError(`Unknown property "${key}" in ${context}.`);
    }
  }

  const op = requireString(operation, 'op', context);

  if (op === 'put') {
    assertOperationKeys(operation, new Set(['op', 'record']), context);
    const record = cloneJson(operation.record, `${context}.record`, budget);

    if (record === null || typeof record !== 'object' || Array.isArray(record)) {
      throw new ValidationError(`changeSet.ops[${index}].record must be an object.`);
    }

    return freezeJson({ op, record: record as unknown as DocumentRecord });
  }

  if (op === 'patch' || op === 'delete') {
    assertOperationKeys(
      operation,
      op === 'patch'
        ? new Set(['op', 'kind', 'id', 'set', 'unset', 'prev'])
        : new Set(['op', 'kind', 'id', 'prev']),
      context,
    );
    const kind = requireString(operation, 'kind', context);

    if (!RECORD_KINDS.has(kind as RecordKind)) {
      throw new ValidationError(`Invalid record kind "${kind}" in changeSet.ops[${index}].`);
    }

    const id = requireString(operation, 'id', context);

    if (op === 'patch') {
      const patch: {
        op: 'patch';
        kind: RecordKind;
        id: string;
        set: Readonly<Record<string, JsonValue | undefined>>;
        unset?: readonly string[];
        prev?: Readonly<Record<string, JsonValue | undefined>>;
      } = { op, kind: kind as RecordKind, id, set: {} };
      const unset =
        operation.unset === undefined
          ? []
          : normalizeUnsetPaths(operation.unset, `changeSet.ops[${index}].unset`);
      const set =
        operation.set === undefined && unset.length > 0
          ? {}
          : normalizePatchValues(
              operation.set,
              `changeSet.ops[${index}].set`,
              budget,
              unset.length > 0,
            );
      const merged = Object.create(null) as Record<string, JsonValue | undefined>;

      for (const [path, value] of Object.entries(set)) {
        merged[path] = value;
      }

      for (const path of unset) {
        if (merged[path] !== undefined) {
          throw new ValidationError(
            `Property path "${path}" cannot be both set and unset in changeSet.ops[${index}].`,
          );
        }

        merged[path] = undefined;
      }

      const removed = Object.keys(merged).filter((path) => merged[path] === undefined);
      patch.set = freezeJson(merged);

      if (removed.length > 0) {
        patch.unset = Object.freeze(removed);
      }

      if (operation.prev !== undefined) {
        patch.prev = normalizePatchValues(
          operation.prev,
          `changeSet.ops[${index}].prev`,
          budget,
          true,
        );
      }

      return freezeJson(patch);
    }

    const deletion: {
      op: 'delete';
      kind: RecordKind;
      id: string;
      prev?: DocumentRecord;
    } = { op, kind: kind as RecordKind, id };

    if (operation.prev !== undefined) {
      const prev = cloneJson(operation.prev, `changeSet.ops[${index}].prev`, budget);

      if (prev === null || typeof prev !== 'object' || Array.isArray(prev)) {
        throw new ValidationError(`changeSet.ops[${index}].prev must be a record.`);
      }

      deletion.prev = prev as unknown as DocumentRecord;
    }

    return freezeJson(deletion);
  }

  throw new ValidationError(`Unknown operation "${op}" in changeSet.ops[${index}].`);
}

function assertOperationKeys(
  operation: Readonly<Record<string, unknown>>,
  allowed: ReadonlySet<string>,
  context: string,
): void {
  for (const key of Object.keys(operation)) {
    if (!allowed.has(key)) {
      throw new ValidationError(`Unexpected property "${key}" in ${context}.`);
    }
  }
}

export function normalizeChangeSet(input: unknown): ChangeSet {
  const budget = createJsonCloneBudget();
  const value = readPlainObject(input, 'changeSet', budget);

  for (const key of Object.keys(value)) {
    if (!CHANGE_SET_KEYS.has(key)) {
      throw new ValidationError(`Unknown property "${key}" in changeSet.`);
    }
  }

  if (value.format !== CHANGE_SET_FORMAT) {
    throw new ValidationError(`Unsupported change-set format "${String(value.format)}".`);
  }

  if (value.formatVersion !== CHANGE_SET_FORMAT_VERSION) {
    throw new ValidationError(
      `Unsupported change-set format version "${String(value.formatVersion)}".`,
    );
  }

  const id = requireString(value, 'id', 'changeSet');
  const origin = normalizeOrigin(value.origin, budget);
  const operations = readPlainArray(value.ops, 'changeSet.ops', budget);
  const ops = operations.map((operation, index) => normalizeOperation(operation, index, budget));
  const previewId =
    value.previewId === undefined
      ? undefined
      : requireString({ previewId: value.previewId }, 'previewId', 'changeSet');

  return createDerivedChangeSet(id, origin, ops, previewId);
}

/** A frozen change set from operations that are already normalized. */
export function createDerivedChangeSet(
  id: string,
  origin: ChangeOrigin,
  ops: readonly ChangeOperation[],
  previewId?: string,
): ChangeSet {
  const changeSet: { -readonly [Key in keyof ChangeSet]: ChangeSet[Key] } = {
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

export function createChangeSet(
  id: string,
  origin: ChangeOrigin,
  ops: readonly ChangeOperation[],
  previewId?: string,
): ChangeSet {
  return normalizeChangeSet(createDerivedChangeSet(id, origin, ops, previewId));
}

export function stripPreviousValues(changeSet: ChangeSet): ChangeSet {
  const ops: ChangeOperation[] = changeSet.ops.map((operation) => {
    if (operation.op === 'patch') {
      return {
        op: 'patch',
        kind: operation.kind,
        id: operation.id,
        set: operation.set,
        ...(operation.unset === undefined ? {} : { unset: operation.unset }),
      };
    }

    if (operation.op === 'delete') {
      return { op: 'delete', kind: operation.kind, id: operation.id };
    }

    return operation;
  });

  return createChangeSet(changeSet.id, changeSet.origin, ops, changeSet.previewId);
}

export function operationKind(operation: ChangeOperation): RecordKind {
  return operation.op === 'put' ? operation.record.kind : operation.kind;
}

export function operationId(operation: ChangeOperation): string {
  return operation.op === 'put' ? operation.record.id : operation.id;
}

export function operationElementId(operation: ChangeOperation): ElementId | undefined {
  return operationKind(operation) === 'element' ? asElementId(operationId(operation)) : undefined;
}
