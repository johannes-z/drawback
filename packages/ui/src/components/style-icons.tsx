import type { ReactNode } from 'react';
import type { IconComponent } from '../lib/registry.js';
import { lucideIcons as l } from './lucide-icons.js';
import { nodeIcon, svgIcon as svg } from './svg-icon.js';

/*
 * drawback's own icons (style choices), drawn on Lucide's 24-unit grid in Lucide's style so they
 * sit next to the general icons without standing out: the default stroke, round caps and joins,
 * 2-unit corner radii, content within about 3–21.
 */

/** Arrowhead shapes at the right end of a horizontal line (the end arrowhead). */
const ARROWHEADS: Readonly<Record<string, ReactNode>> = {
  // The plain line and the open arrow are Lucide's arrow-right without and with its head.
  None: <path d="M5 12h14" />,
  Arrow: <path d="M5 12h14m-7-7 7 7-7 7" />,
  Triangle: (
    <>
      <path d="M5 12h8" />
      <path
        d="M13 7.5 19 12l-6 4.5z"
        fill="currentColor"
      />
    </>
  ),
  Bar: <path d="M5 12h14m0-6v12" />,
  Circle: (
    <>
      <path d="M5 12h9" />
      <circle
        cx={16.5}
        cy={12}
        r={2.5}
        fill="currentColor"
      />
    </>
  ),
};

/** `arrowheadEnd<Shape>` and its mirror image `arrowheadStart<Shape>` for every arrowhead. */
const arrowheadIcons: Readonly<Record<string, IconComponent>> = Object.fromEntries(
  Object.entries(ARROWHEADS).flatMap(([name, shape]) => [
    [`arrowheadEnd${name}`, svg(shape)],
    [`arrowheadStart${name}`, svg(<g transform="matrix(-1 0 0 1 24 0)">{shape}</g>)],
  ]),
);

/** A horizontal sample line; its weight is the point, so it sets its own stroke. */
function sample(strokeWidth: number, extra: Readonly<Record<string, string>> = {}): IconComponent {
  return svg(
    <path
      d="M5 12h14"
      strokeWidth={strokeWidth}
      {...extra}
    />,
  );
}

const architect = 'M3 15.2c3-1.2 5.4-6 8.4-6s3 3.6 4.8 3.6 3-1.8 4.8-3.6';
const cartoonist =
  'M3 14.6c1.2-.6 1.8-2.4 3-3.6s1.8.6 3-1.2 1.8-2.4 3-1.8 1.2 3 2.4 3 1.8-1.2 3-1.8 1.8-1.2 3.6-2.4';
const dashed = { strokeDasharray: '2 3' };
const square = (
  <rect
    x={4}
    y={4}
    width={16}
    height={16}
    rx={2}
  />
);
const hatch = 'M4 10l6-6M4 16l12-12M6 20l14-14M12 20l8-8';
const wave = 'M4 15c2-5 4-7 6-5s3 5 6 4 3-5 4-6';

/** Grid lines at 6, 12 and 18 and a disc over them (solid, hiding the grid) or under them. */
const GRID_LINES = 'M6 3v18M12 3v18M18 3v18M3 6h18M3 12h18M3 18h18';
const gridBelow = svg(
  <>
    <path
      d={GRID_LINES}
      strokeWidth={1.5}
    />
    <circle
      cx={12}
      cy={12}
      r={6.5}
      fill="currentColor"
    />
  </>,
);
const gridAbove = svg(
  <>
    <circle
      cx={12}
      cy={12}
      r={6.5}
      fill="currentColor"
      fillOpacity={0.3}
      stroke="none"
    />
    <path
      d={GRID_LINES}
      strokeWidth={1.5}
    />
  </>,
);

export const styleIcons: Readonly<Record<string, IconComponent>> = {
  ...arrowheadIcons,
  gridBelow,
  gridAbove,
  strokeThin: sample(1.5),
  strokeMedium: sample(3),
  strokeBold: sample(4.5),
  strokeSolid: sample(2.5),
  strokeDashed: sample(2.5, { strokeDasharray: '5 4', strokeLinecap: 'butt' }),
  strokeDotted: sample(2.5, { strokeDasharray: '0 4.67' }),
  // Sloppiness after Excalidraw's: clean, offset double, and wobbly double stroke.
  sloppinessArchitect: svg(<path d={architect} />),
  sloppinessArtist: svg(
    <>
      <path d={architect} />
      <path
        d="M3.6 17c3-1.8 5.4-6 7.8-6.6s3.6 3 5.4 3 3-1.8 4.2-3"
        strokeWidth={1}
      />
    </>,
  ),
  sloppinessCartoonist: svg(
    <>
      <path d={cartoonist} />
      <path
        d="M3.6 17.6c1.8-1.2 2.4-3.6 4.2-4.2s1.2 1.2 3-.6 2.4-3 3.6-1.8.6 2.4 2.4 1.8 1.8-1.8 4.2-2.4"
        strokeWidth={1}
      />
    </>,
  ),
  // Fill styles, like Excalidraw's: a square hatched one way, both ways, or filled.
  fillHachure: svg(
    <>
      {square}
      <path
        d={hatch}
        strokeWidth={1.5}
      />
    </>,
  ),
  fillCrossHatch: svg(
    <>
      {square}
      <path
        d={`${hatch}M4 10l10 10M4 4l16 16M10 4l10 10`}
        strokeWidth={1.5}
      />
    </>,
  ),
  fillSolid: svg(
    <rect
      x={4}
      y={4}
      width={16}
      height={16}
      rx={2}
      fill="currentColor"
    />,
  ),
  // Pressure: an even wave, and one that swells in the middle like a pen stroke.
  pressureConstant: svg(<path d={wave} />),
  pressureVariable: svg(
    <>
      <path
        d={wave}
        strokeWidth={1.5}
      />
      <path
        d="M8 10c1.2-.6 1.8-.2 2.6.8s1.6 3 3.4 3.4"
        strokeWidth={3.5}
      />
    </>,
  ),
  // Edges: a dashed square with a solid top-left corner, sharp or rounded.
  edgeSharp: svg(
    <>
      <path
        d="M15 4h5v16H4v-5"
        {...dashed}
      />
      <path
        d="M4 12V4h8"
        strokeLinejoin="miter"
      />
    </>,
  ),
  edgeRound: svg(
    <>
      <path
        d="M15 4h5v16H4v-5"
        {...dashed}
      />
      <path d="M4 12V9a5 5 0 0 1 5-5h3" />
    </>,
  ),
  // Arrow types: straight (Lucide's arrow-up-right), curved, elbow.
  arrowSharp: svg(<path d="M7 17 17 7M7 7h10v10" />),
  arrowCurved: svg(<path d="M5 19C5 11 11 5 19 5m-4-4 4 4-4 4" />),
  arrowElbow: svg(<path d="M5 20v-8h12V5m-4 4 4-4 4 4" />),
  polygon: nodeIcon(l.pentagon),
  polyline: svg(<path d="M3 17 8.5 7l5.5 9L21 5" />),
  /** A sans-serif capital A (Excalidraw's "normal" font icon). */
  fontSans: svg(<path d="M6 20 12 4l6 16M8.25 14h7.5" />),
  fontSerif: svg(<path d="M6.5 20 12 4l5.5 16M8.5 14.5h7M4 20h5M15 20h5" />),
};
