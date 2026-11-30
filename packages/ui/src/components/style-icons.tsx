import type { ReactNode } from 'react';
import type { IconComponent } from '../lib/registry.js';

interface SvgProps {
  readonly size?: number;
  readonly 'aria-hidden'?: boolean;
}

function svg(children: ReactNode, fill = false): IconComponent {
  return function StyleIcon({ size = 18, 'aria-hidden': hidden }: SvgProps): ReactNode {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 20 20"
        fill={fill ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden={hidden}
      >
        {children}
      </svg>
    );
  };
}

export const styleIcons: Readonly<Record<string, IconComponent>> = {
  strokeThin: svg(
    <path
      d="M4 10h12"
      strokeWidth={1.25}
    />,
  ),
  strokeMedium: svg(
    <path
      d="M4 10h12"
      strokeWidth={2.5}
    />,
  ),
  strokeBold: svg(
    <path
      d="M4 10h12"
      strokeWidth={4}
    />,
  ),
  strokeSolid: svg(
    <path
      d="M4 10h12"
      strokeWidth={2}
    />,
  ),
  strokeDashed: svg(
    <path
      d="M4 10h12"
      strokeWidth={2}
      strokeDasharray="4 3"
      strokeLinecap="butt"
    />,
  ),
  strokeDotted: svg(
    <path
      d="M4 10h12"
      strokeWidth={2}
      strokeDasharray="0 4"
    />,
  ),
  // Sloppiness: one clean stroke, a stroke with a slightly offset second pass, and a wobbly
  // double stroke (after Excalidraw's icons).
  sloppinessArchitect: svg(
    <path
      d="M2.5 13.5c2.5-1 4.5-5 7-5s2.5 3 4 3 2.5-1.5 4-3"
      strokeWidth={1.25}
    />,
  ),
  sloppinessArtist: svg(
    <>
      <path
        d="M2.5 13.5c2.5-1 4.5-5 7-5s2.5 3 4 3 2.5-1.5 4-3"
        strokeWidth={1.25}
      />
      <path
        d="M3 15c2.5-1.5 4.5-5 6.5-5.5s3 2.5 4.5 2.5 2.5-1.5 3.5-2.5"
        strokeWidth={1}
      />
    </>,
  ),
  sloppinessCartoonist: svg(
    <>
      <path
        d="M2.5 13c1-.5 1.5-2 2.5-3s1.5.5 2.5-1 1.5-2 2.5-1.5 1 2.5 2 2.5 1.5-1 2.5-1.5 1.5-1 3-2"
        strokeWidth={1.25}
      />
      <path
        d="M3 15.5c1.5-1 2-3 3.5-3.5s1 1 2.5-.5 2-2.5 3-1.5.5 2 2 1.5 1.5-1.5 3.5-2"
        strokeWidth={1}
      />
    </>,
  ),
  // Edges: a dotted square with a solid top-left corner, sharp or rounded.
  edgeSharp: svg(
    <>
      <path
        d="M12.5 4H16v12H4v-3.5"
        strokeWidth={1.25}
        strokeDasharray="1.5 2.5"
      />
      <path
        d="M4 11V4h7"
        strokeWidth={1.5}
        strokeLinejoin="miter"
        strokeLinecap="butt"
      />
    </>,
  ),
  edgeRound: svg(
    <>
      <path
        d="M12.5 4H16v12H4v-3.5"
        strokeWidth={1.25}
        strokeDasharray="1.5 2.5"
      />
      <path
        d="M4 11V8.5A4.5 4.5 0 0 1 8.5 4H11"
        strokeWidth={1.5}
      />
    </>,
  ),
  arrowSharp: svg(
    <path
      d="M4 16 16 4m-5 0h5v5"
      strokeWidth={1.5}
    />,
  ),
  arrowCurved: svg(
    <path
      d="M4 16C4 9 9 4 16 4m-4-3 4 3-3 4"
      strokeWidth={1.5}
    />,
  ),
  arrowElbow: svg(
    <path
      d="M4 16v-6h12V4m-3 3 3-3 3 3"
      strokeWidth={1.5}
    />,
  ),
  polygon: svg(
    <path
      d="M10 3 17 8l-2.5 8h-9L3 8z"
      strokeWidth={1.5}
    />,
  ),
  polyline: svg(
    <path
      d="M3 15 8 5l4 8 5-9"
      strokeWidth={1.5}
    />,
  ),
  /** A sans-serif capital A (Excalidraw's "normal" font icon). */
  fontSans: svg(
    <path
      d="M5 16.5 10 3.5l5 13M6.9 11.5h6.2"
      strokeWidth={1.5}
    />,
  ),
  fontSerif: svg(
    <path
      d="M5.5 16.5 10 3.5l4.5 13M7.2 11.5h5.6M3.5 16.5h4M12.5 16.5h4"
      strokeWidth={1.25}
    />,
  ),
};
