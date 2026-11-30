import { useInsertionEffect, useRef, type RefObject } from 'react';

/**
 * A ref that always holds the latest `value`, for callbacks that outlive a render and may also
 * run during one (where `useEffectEvent` would throw). Updated in an insertion effect, so it is
 * current before layout effects and event handlers run, and never written during render.
 */
export function useLatest<Value>(value: Value): RefObject<Value> {
  const ref = useRef(value);

  useInsertionEffect(() => {
    ref.current = value;
  });

  return ref;
}
