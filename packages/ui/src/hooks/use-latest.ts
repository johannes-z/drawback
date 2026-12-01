import { useInsertionEffect, useRef, type RefObject } from 'react';

/** Ref to the latest `value`, safe to read during render (unlike `useEffectEvent`). */
export function useLatest<Value>(value: Value): RefObject<Value> {
  const ref = useRef(value);

  useInsertionEffect(() => {
    ref.current = value;
  });

  return ref;
}
