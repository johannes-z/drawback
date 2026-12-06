import { ValidationError } from '../errors.js';
import type { JsonObject, JsonValue } from './types.js';

const MAX_JSON_DEPTH = 64;
// 100,000 records (the snapshot limit) with fully materialized styles need ~4.5M values.
const MAX_JSON_NODES = 10_000_000;
const MAX_JSON_STRING_LENGTH = 10_000_000;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface JsonCloneBudget {
  nodes: number;
}

export function createJsonCloneBudget(): JsonCloneBudget {
  return { nodes: 0 };
}

export function consumeJsonCloneBudget(budget: JsonCloneBudget, count: number, path: string): void {
  budget.nodes += count;

  if (budget.nodes > MAX_JSON_NODES) {
    throw new ValidationError(`JSON value exceeds the ${MAX_JSON_NODES} node limit at ${path}.`);
  }
}

export function isJsonArray(value: JsonValue): value is readonly JsonValue[] {
  return Array.isArray(value);
}

export function isJsonObject(value: JsonValue): value is JsonObject;
export function isJsonObject(value: unknown): value is Readonly<Record<string, unknown>>;
export function isJsonObject(value: unknown): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isArrayValue(value: unknown, path: string): value is unknown[] {
  try {
    return Array.isArray(value);
  } catch (error) {
    throw new ValidationError(`Unable to inspect value at ${path}.`, error);
  }
}

function cloneArray(
  value: unknown[],
  path: string,
  depth: number,
  state: JsonCloneBudget,
): readonly JsonValue[] {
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
      throw new ValidationError(`Invalid array length at ${path}.`);
    }

    length = lengthDescriptor.value;
    keys = Reflect.ownKeys(value);
  } catch (error) {
    if (error instanceof ValidationError) {
      throw error;
    }

    throw new ValidationError(`Unable to inspect array at ${path}.`, error);
  }

  if (prototype !== Array.prototype) {
    throw new ValidationError(`Non-standard array at ${path}.`);
  }

  if (length > MAX_JSON_NODES) {
    throw new ValidationError(`Array at ${path} exceeds the maximum length.`);
  }

  // Every index is checked below, so any further key is not an index.
  if (keys.length > length + 1) {
    throw new ValidationError(`Non-index property in array at ${path}.`);
  }

  const result: JsonValue[] = [];

  for (let index = 0; index < length; index += 1) {
    let descriptor: PropertyDescriptor | undefined;

    try {
      descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    } catch (error) {
      throw new ValidationError(`Unable to inspect array at ${path}[${index}].`, error);
    }

    if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) {
      throw new ValidationError(`Sparse or accessor array entry at ${path}[${index}].`);
    }

    const entry: unknown = descriptor.value;

    // Long lists of points: no path or call per number.
    if (typeof entry === 'number' && Number.isFinite(entry) && depth < MAX_JSON_DEPTH) {
      consumeJsonCloneBudget(state, 1, path);
      result.push(entry);
    } else {
      result.push(cloneValue(entry, `${path}[${index}]`, depth + 1, state));
    }
  }

  return result;
}

function cloneValue(
  value: unknown,
  path: string,
  depth: number,
  state: JsonCloneBudget,
): JsonValue {
  consumeJsonCloneBudget(state, 1, path);

  if (depth > MAX_JSON_DEPTH) {
    throw new ValidationError(`JSON value exceeds the maximum depth at ${path}.`);
  }

  if (value === null || typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'string') {
    if (value.length > MAX_JSON_STRING_LENGTH) {
      throw new ValidationError(`String at ${path} exceeds the maximum length.`);
    }

    return value;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new ValidationError(`Non-finite number at ${path}.`);
    }

    return value;
  }

  if (isArrayValue(value, path)) {
    return cloneArray(value, path, depth, state);
  }

  if (typeof value !== 'object') {
    throw new ValidationError(`Non-JSON value at ${path}.`);
  }

  let prototype: object | null;
  let keys: (string | symbol)[];

  try {
    prototype = Object.getPrototypeOf(value) as object | null;
    keys = Reflect.ownKeys(value);
  } catch (error) {
    throw new ValidationError(`Unable to inspect object at ${path}.`, error);
  }

  if (prototype !== Object.prototype && prototype !== null) {
    throw new ValidationError(`Non-plain object at ${path}.`);
  }

  // Unsafe keys are rejected below, so a plain (faster) object is fine.
  const result: Record<string, JsonValue> = {};

  for (const key of keys) {
    if (typeof key !== 'string') {
      throw new ValidationError(`Symbol key at ${path}.`);
    }

    if (key.length > MAX_JSON_STRING_LENGTH) {
      throw new ValidationError(`Property name at ${path} exceeds the maximum length.`);
    }

    if (UNSAFE_KEYS.has(key)) {
      throw new ValidationError(`Unsafe property "${key}" at ${path}.`);
    }

    let descriptor: PropertyDescriptor | undefined;

    try {
      descriptor = Object.getOwnPropertyDescriptor(value, key);
    } catch (error) {
      throw new ValidationError(`Unable to inspect property "${key}" at ${path}.`, error);
    }

    if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) {
      throw new ValidationError(`Non-JSON property "${key}" at ${path}.`);
    }

    result[key] = cloneValue(descriptor.value, `${path}.${key}`, depth + 1, state);
  }

  return result;
}

export function cloneJson(value: unknown, path = '$', budget = createJsonCloneBudget()): JsonValue {
  return cloneValue(value, path, 0, budget);
}

export function cloneJsonObject(
  value: unknown,
  path = '$',
  budget = createJsonCloneBudget(),
): JsonObject {
  const cloned = cloneJson(value, path, budget);

  if (cloned === null || typeof cloned !== 'object' || isJsonArray(cloned)) {
    throw new ValidationError(`Expected an object at ${path}.`);
  }

  return cloned;
}

export function cloneJsonPatchObject(
  value: unknown,
  path = '$',
  budget = createJsonCloneBudget(),
): Readonly<Record<string, JsonValue | undefined>> {
  if (value === null || typeof value !== 'object' || isArrayValue(value, path)) {
    throw new ValidationError(`Expected an object at ${path}.`);
  }

  let prototype: object | null;
  let keys: (string | symbol)[];

  try {
    prototype = Object.getPrototypeOf(value) as object | null;
    keys = Reflect.ownKeys(value);
  } catch (error) {
    throw new ValidationError(`Unable to inspect object at ${path}.`, error);
  }

  if (prototype !== Object.prototype && prototype !== null) {
    throw new ValidationError(`Non-plain object at ${path}.`);
  }

  consumeJsonCloneBudget(budget, keys.length + 1, path);
  const result = Object.create(null) as Record<string, JsonValue | undefined>;

  for (const key of keys) {
    if (typeof key !== 'string' || UNSAFE_KEYS.has(key)) {
      throw new ValidationError(`Invalid property name at ${path}.`);
    }

    if (key.length > MAX_JSON_STRING_LENGTH) {
      throw new ValidationError(`Property name at ${path} exceeds the maximum length.`);
    }

    let descriptor: PropertyDescriptor | undefined;

    try {
      descriptor = Object.getOwnPropertyDescriptor(value, key);
    } catch (error) {
      throw new ValidationError(`Unable to inspect property "${key}" at ${path}.`, error);
    }

    if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) {
      throw new ValidationError(`Non-JSON property "${key}" at ${path}.`);
    }

    result[key] =
      descriptor.value === undefined
        ? undefined
        : // Nested as deep as the path, which is where the value ends up in its record.
          cloneValue(descriptor.value, `${path}.${key}`, key.split('.').length, budget);
  }

  return freezeJson(result);
}

/**
 * {@link deepFreeze} for values built from fresh clones and parts that are already deeply frozen:
 * stops at frozen parts.
 */
export function freezeJson<T>(value: T): T {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }

  for (const child of Array.isArray(value) ? value : Object.values(value)) {
    if (typeof child === 'object') {
      freezeJson(child);
    }
  }

  return Object.freeze(value);
}

export function deepFreeze<T>(value: T, visited = new WeakSet<object>()): T {
  if (value === null || typeof value !== 'object' || visited.has(value)) {
    return value;
  }

  visited.add(value);

  for (const child of Object.values(value)) {
    deepFreeze(child, visited);
  }

  return Object.freeze(value);
}

export function deepEqualJson(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }

  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }

    return left.every((value, index) => deepEqualJson(value, right[index]));
  }

  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);

  if (leftKeys.length !== rightKeys.length) {
    return false;
  }

  return leftKeys.every(
    (key) =>
      Object.hasOwn(right, key) &&
      deepEqualJson(
        (left as Readonly<Record<string, unknown>>)[key],
        (right as Readonly<Record<string, unknown>>)[key],
      ),
  );
}
