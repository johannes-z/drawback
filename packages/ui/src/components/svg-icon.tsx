import { createElement, type ReactNode } from 'react';
import type { IconComponent } from '../lib/registry.js';
import type { IconNode } from './lucide-icons.js';

/**
 * Icons are drawn on Lucide's 24×24 grid in Lucide's style: outlines in `currentColor`, round caps
 * and joins, 2-unit corner radii, content within about 2–22. At the 16px they render at, the
 * default stroke is 1px, and even coordinates land on whole pixels (1x screens get a half-pixel
 * nudge in styles.css to keep 1px lines crisp).
 */
export const ICON_GRID = 24;

/** Stroke width on the grid when none is passed (1px at 16px). */
const DEFAULT_STROKE = 1.5;

/**
 * Turns SVG content on the 24-unit grid into an icon component. Every built-in icon goes through
 * here, so they share one look; shapes whose weight is the point (stroke width samples) set their
 * own `strokeWidth`.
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
        strokeWidth={strokeWidth ?? DEFAULT_STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden={hidden}
      >
        {children}
      </svg>
    );
  };
}

/** SVG elements from an icon node list (`lucide-icons.ts`). */
export function nodeContent(node: IconNode): ReactNode {
  return node.map(([tag, attributes], index) => createElement(tag, { key: index, ...attributes }));
}

/** An icon from an icon node list. */
export function nodeIcon(node: IconNode): IconComponent {
  return svgIcon(nodeContent(node));
}
