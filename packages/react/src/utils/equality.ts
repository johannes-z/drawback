/** `Object.is` for primitives; arrays and plain objects compare their entries with `Object.is`. */
export function shallowEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }

  if (
    left === null ||
    right === null ||
    typeof left !== 'object' ||
    typeof right !== 'object' ||
    Array.isArray(left) !== Array.isArray(right)
  ) {
    return false;
  }

  if (Array.isArray(left)) {
    const other = right as unknown[];
    return (
      left.length === other.length && left.every((value, index) => Object.is(value, other[index]))
    );
  }

  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(right, key) &&
        Object.is(Reflect.get(left, key), Reflect.get(right, key)),
    )
  );
}

/** Structural equality for JSON-like values (arrays, plain objects, primitives). */
export function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }

  if (
    left === null ||
    right === null ||
    typeof left !== 'object' ||
    typeof right !== 'object' ||
    Array.isArray(left) !== Array.isArray(right)
  ) {
    return false;
  }

  if (Array.isArray(left)) {
    const other = right as unknown[];
    return (
      left.length === other.length && left.every((value, index) => deepEqual(value, other[index]))
    );
  }

  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(right, key) &&
        deepEqual(Reflect.get(left, key), Reflect.get(right, key)),
    )
  );
}
