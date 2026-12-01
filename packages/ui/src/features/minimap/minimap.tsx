import { mountMinimap, type CanvasRenderer, type MinimapView } from '@drawback/canvas';
import { useEditor } from '@drawback/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useUi } from '../../stores/ui-context.js';
import { Island } from '../../components/primitives.js';

const PALETTES = {
  light: {
    background: 'rgba(255, 255, 255, 0.9)',
    element: '#868e96',
    viewport: '#4263eb',
    viewportFill: 'rgba(66, 99, 235, 0.1)',
  },
  dark: {
    background: 'rgba(35, 35, 41, 0.9)',
    element: '#adb5bd',
    viewport: '#91a7ff',
    viewportFill: 'rgba(145, 167, 255, 0.15)',
  },
} as const;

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
    view.current?.setOptions({
      colors: PALETTES[theme],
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
