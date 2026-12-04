import { mountMinimap, type CanvasRenderer, type MinimapView } from '@drawback/canvas';
import { useEditor } from '@drawback/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useUi } from '../../stores/ui-context.js';
import { Island } from '../../components/primitives.js';

const COLOR_TOKENS = {
  background: '--db-color-minimap-background',
  element: '--db-color-minimap-element',
  viewport: '--db-color-minimap-viewport',
  viewportFill: '--db-color-minimap-viewport-fill',
} as const;

/**
 * The minimap colors from the theme's custom properties, as plain colors the canvas can draw with:
 * a probe element resolves `var()` and `color-mix()`.
 */
function readColors(host: HTMLElement): Record<keyof typeof COLOR_TOKENS, string> {
  const probe = document.createElement('span');
  probe.style.display = 'none';
  host.append(probe);
  try {
    const resolve = (token: string) => {
      probe.style.color = `var(${token})`;
      return getComputedStyle(probe).color;
    };
    return {
      background: resolve(COLOR_TOKENS.background),
      element: resolve(COLOR_TOKENS.element),
      viewport: resolve(COLOR_TOKENS.viewport),
      viewportFill: resolve(COLOR_TOKENS.viewportFill),
    };
  } finally {
    probe.remove();
  }
}

export interface MinimapProps {
  readonly width?: number;
  readonly height?: number;
  /** Renderers whose `minimap` hook draws custom representations. */
  readonly renderers?: readonly CanvasRenderer[] | undefined;
}

/** Overview of the document; click or drag to navigate. */
export function Minimap({ width = 200, height = 140, renderers }: MinimapProps): ReactNode {
  const editor = useEditor();
  const { t, theme } = useUi();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<MinimapView | undefined>(undefined);

  useEffect(() => {
    if (host.current === null) {
      return undefined;
    }

    const minimap = mountMinimap(editor, host.current, { width, height });
    view.current = minimap;
    return () => {
      minimap.dispose();
      view.current = undefined;
    };
  }, [editor, width, height]);

  useEffect(() => {
    if (host.current === null) {
      return;
    }
    // Read again when the theme changes, as the tokens differ per theme.
    view.current?.setOptions({
      colors: readColors(host.current),
      ...(renderers === undefined ? {} : { renderers }),
    });
  }, [theme, renderers]);

  return (
    <Island
      className="db-minimap"
      label={t('minimap.label')}
      testId="minimap-island"
    >
      <div
        ref={host}
        role="img"
        aria-label={t('minimap.label')}
      />
    </Island>
  );
}
