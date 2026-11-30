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
  sloppinessArchitect: svg(
    <path
      d="M3 14.5c3.5-1 6-5 8-9m-6 10c3.5-1 6.5-5 10-8"
      strokeWidth={1.25}
    />,
  ),
  sloppinessArtist: svg(
    <path
      d="M3 14.5c2.5-.5 3.5-3.5 5-5.5s2.5-3 3.5-3.5M5 15.5c2-.5 3.5-2.5 5-4.5s3-3 5.5-3.5"
      strokeWidth={1.25}
    />,
  ),
  sloppinessCartoonist: svg(
    <path
      d="M3 14c1.5 0 2-3 3.5-3s1 3 2.5 2.5 1-4.5 2.5-5 1.5 3 3 2.5 1-4 2.5-4.5"
      strokeWidth={1.25}
    />,
  ),
  edgeSharp: svg(
    <path
      d="M4 16V4h12"
      strokeWidth={1.5}
      strokeLinejoin="miter"
      strokeLinecap="butt"
    />,
  ),
  edgeRound: svg(
    <path
      d="M4 16V9a5 5 0 0 1 5-5h7"
      strokeWidth={1.5}
    />,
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
