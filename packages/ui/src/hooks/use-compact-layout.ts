import { useLayoutEffect, useState } from 'react';
import { isCompactLayout } from '../lib/compact-layout.js';

const COARSE = '(pointer: coarse)';

function coarsePointer(): boolean {
  return typeof matchMedia === 'function' && matchMedia(COARSE).matches;
}

/** Whether `element` should use the compact layout (also below `minRegularWidth`); follows resizes. */
export function useCompactLayout(element: HTMLElement | null, minRegularWidth = 0): boolean {
  const [compact, setCompact] = useState(false);

  // Layout effect: the first measurement lands before paint, so phones never flash the desktop UI.
  useLayoutEffect(() => {
    if (element === null) {
      return undefined;
    }

    const update = (): void => {
      const box = element.getBoundingClientRect();
      setCompact(
        isCompactLayout({ width: box.width, height: box.height, coarsePointer: coarsePointer() }) ||
          box.width < minRegularWidth,
      );
    };
    update();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : undefined;
    observer?.observe(element);
    const query = typeof matchMedia === 'function' ? matchMedia(COARSE) : undefined;
    query?.addEventListener('change', update);
    return () => {
      observer?.disconnect();
      query?.removeEventListener('change', update);
    };
  }, [element, minRegularWidth]);

  return compact;
}
