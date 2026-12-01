import type { ReactNode } from 'react';
import type { IconComponent } from '../lib/registry.js';

/** Icons are drawn on a 20×20 grid, content kept within about 2.5–17.5. */
export const ICON_GRID = 20;

/** Stroke width, in grid units, when no `strokeWidth` is passed (1.25px at 16px). */
const DEFAULT_STROKE = 1.5625;

/**
 * Turns SVG content on the 20-unit grid into an icon component. Every built-in icon goes through
 * here, so they share one look: `currentColor` outlines with round caps and joins, a single stroke
 * width (shapes that need another weight set their own), and filled dots via `<Dot>`.
 *
 * `strokeWidth` arrives on Lucide's 24-unit grid (the `IconComponent` contract, so hosts can
 * register Lucide icons next to these) and is converted to this grid.
 */
export function svgIcon(children: ReactNode): IconComponent {
  return function SvgIcon({ size = 16, strokeWidth, 'aria-hidden': hidden }): ReactNode {
    return (
      <svg
        className="db-icon"
        width={size}
        height={size}
        viewBox={`0 0 ${ICON_GRID} ${ICON_GRID}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth === undefined ? DEFAULT_STROKE : (strokeWidth * ICON_GRID) / 24}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden={hidden}
      >
        {children}
      </svg>
    );
  };
}

/** A filled dot (keyboard keys, ellipsis, grips). */
export function Dot({ x, y, r = 1 }: { x: number; y: number; r?: number }): ReactNode {
  return (
    <circle
      cx={x}
      cy={y}
      r={r}
      fill="currentColor"
      stroke="none"
    />
  );
}
