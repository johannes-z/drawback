import type { ReactNode } from 'react';
import { useUi } from '../stores/ui-context.js';
import type { IconComponent } from '../lib/registry.js';
import { styleIcons } from './style-icons.js';
import { Dot, svgIcon as svg } from './svg-icon.js';

/*
 * Built-in icon set: drawn for drawback on one 20-unit grid with one stroke (see `svgIcon`), so
 * tool, menu and style icons read as one family. Hosts override any id through the registry.
 */

// Shared shapes, reused where icons are variations of each other.
const pencil = <path d="M13.5 3.5a2.1 2.1 0 0 1 3 3L7 16H4v-3z M11.5 5.5l3 3" />;
const square = (
  <rect
    x={3.5}
    y={3.5}
    width={13}
    height={13}
    rx={2}
  />
);
const diamond = <path d="M10 2.5 17.5 10 10 17.5 2.5 10z" />;
const circle = (
  <circle
    cx={10}
    cy={10}
    r={7}
  />
);
const arrow = <path d="M3 10h13.5M12 5.5l4.5 4.5-4.5 4.5" />;
const line = <path d="M3.5 10h13" />;
const text = <path d="M4 5.5v-2h12v2M10 3.5v13M7.5 16.5h5" />;
const image = (
  <>
    <rect
      x={3}
      y={3.5}
      width={14}
      height={13}
      rx={2}
    />
    <circle
      cx={7.5}
      cy={8}
      r={1.5}
    />
    <path d="M3.5 14.5 8 10.5l3 2.5 2.5-2.5 3.5 3.5" />
  </>
);
const frame = <path d="M6.5 3v14M13.5 3v14M3 6.5h14M3 13.5h14" />;
const laser = (
  <>
    <path d="M10 2.5v3M10 14.5v3M2.5 10h3M14.5 10h3M4.7 4.7l2.1 2.1M13.2 13.2l2.1 2.1M4.7 15.3l2.1-2.1M13.2 6.8l2.1-2.1" />
    <Dot
      x={10}
      y={10}
      r={1.5}
    />
  </>
);
const shapes = (
  <>
    <path d="M10 2.5 13.5 8.5h-7z" />
    <rect
      x={3}
      y={11.5}
      width={5.5}
      height={5.5}
      rx={1}
    />
    <circle
      cx={14.25}
      cy={14.25}
      r={2.75}
    />
  </>
);
const magnifier = (
  <>
    <circle
      cx={8.5}
      cy={8.5}
      r={5.5}
    />
    <path d="M17 17l-4.1-4.1" />
  </>
);
const lockBody = (
  <rect
    x={4}
    y={9}
    width={12}
    height={8.5}
    rx={1.5}
  />
);
const grid3 = (
  <>
    <rect
      x={3}
      y={3}
      width={14}
      height={14}
      rx={1.5}
    />
    <path d="M7.7 3v14M12.3 3v14M3 7.7h14M3 12.3h14" />
  </>
);
/** Rounded corner brackets of a 14-unit square (fit, focus, scan). */
const corners = (
  <path d="M3 6.5v-2A1.5 1.5 0 0 1 4.5 3h2M13.5 3h2A1.5 1.5 0 0 1 17 4.5v2M17 13.5v2a1.5 1.5 0 0 1-1.5 1.5h-2M6.5 17h-2A1.5 1.5 0 0 1 3 15.5v-2" />
);

/** A rounded bar for the align and distribute icons. */
function bar(x: number, y: number, width: number, height: number): ReactNode {
  return (
    <rect
      x={x}
      y={y}
      width={width}
      height={height}
      rx={1}
    />
  );
}

function hexagon(points: string): ReactNode {
  return <path d={`M${points}z`} />;
}

const element = svg(shapes);

export const builtinIcons: Readonly<Record<string, IconComponent>> = {
  // Tools.
  'core.select': svg(<path d="M5 3.5v12.5l3.4-3.3 2.4 4.8 2.1-1-2.4-4.8H15z" />),
  'core.hand': svg(
    <path d="M7 10.5V4.75a1.25 1.25 0 0 1 2.5 0V9.5M9.5 8.5V3.75a1.25 1.25 0 0 1 2.5 0V9.5M12 9V5.25a1.25 1.25 0 0 1 2.5 0v6.25a6 6 0 0 1-6 6h-.6a5 5 0 0 1-4-2L2.8 11.9a1.25 1.25 0 0 1 2-1.5L7 12.5" />,
  ),
  'core.rectangle': svg(square),
  'core.diamond': svg(diamond),
  'core.ellipse': svg(circle),
  'core.arrow': svg(arrow),
  'core.line': svg(line),
  'core.freedraw': svg(pencil),
  'core.text': svg(text),
  'core.image': svg(image),
  'core.eraser': svg(
    <path d="M8 16.5h8.5M3.8 12.3l7.6-7.6a1.5 1.5 0 0 1 2.1 0l2.8 2.8a1.5 1.5 0 0 1 0 2.1l-6 6a2.4 2.4 0 0 1-1.7.7H7.3a2.4 2.4 0 0 1-1.7-.7l-1.8-1.8a1.5 1.5 0 0 1 0-2.1zM7.5 8.5l4.5 4.5" />,
  ),
  'core.laser': svg(laser),
  'core.frame': svg(frame),
  // Element kinds (layers panel, menus).
  rectangle: svg(square),
  diamond: svg(diamond),
  ellipse: svg(circle),
  arrow: svg(arrow),
  line: svg(line),
  freedraw: svg(pencil),
  text: svg(text),
  image: svg(image),
  frame: svg(frame),
  laser: svg(laser),
  element,
  unknown: svg(<path d="M10 2.5l1.8 5.7 5.7 1.8-5.7 1.8L10 17.5l-1.8-5.7L2.5 10l5.7-1.8z" />),
  pin: svg(
    <>
      <path d="M10 17.5s5.5-5 5.5-9.5a5.5 5.5 0 0 0-11 0c0 4.5 5.5 9.5 5.5 9.5z" />
      <circle
        cx={10}
        cy={8}
        r={2}
      />
    </>,
  ),
  // Actions.
  lock: svg(
    <>
      {lockBody}
      <path d="M6.5 9V6.5a3.5 3.5 0 0 1 7 0V9" />
    </>,
  ),
  unlock: svg(
    <>
      {lockBody}
      <path d="M6.5 9V6.5a3.5 3.5 0 0 1 6.8-1.2" />
    </>,
  ),
  link: svg(
    <path d="M8.5 11.5a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-.9.9M11.5 8.5a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l.9-.9" />,
  ),
  edit: svg(pencil),
  pipette: svg(
    <path d="M10.5 4.5l5 5M14.2 8.2l1.9-1.9a1.9 1.9 0 0 0-2.7-2.7l-1.9 1.9M12 7.5l-7 7-1.5 1 1-1.5 7-7" />,
  ),
  undo: svg(<path d="M7 4.5 3.5 8 7 11.5M3.5 8h8.5a4.5 4.5 0 0 1 0 9H9" />),
  redo: svg(<path d="M13 4.5 16.5 8 13 11.5M16.5 8H8a4.5 4.5 0 0 0 0 9h3" />),
  zoomIn: svg(
    <>
      {magnifier}
      <path d="M8.5 6v5M6 8.5h5" />
    </>,
  ),
  zoomOut: svg(
    <>
      {magnifier}
      <path d="M6 8.5h5" />
    </>,
  ),
  zoomFit: svg(
    <>
      {corners}
      <circle
        cx={9.5}
        cy={9.5}
        r={2.5}
      />
      <path d="M13 13l-1.7-1.7" />
    </>,
  ),
  zoomReset: svg(
    <>
      {magnifier}
      <path d="M6.75 6.75l3.5 3.5M10.25 6.75l-3.5 3.5" />
    </>,
  ),
  fit: svg(<path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" />),
  focus: svg(
    <>
      {corners}
      <circle
        cx={10}
        cy={10}
        r={2.5}
      />
    </>,
  ),
  menu: svg(<path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" />),
  eye: svg(
    <>
      <path d="M2 10s3-5.5 8-5.5 8 5.5 8 5.5-3 5.5-8 5.5S2 10 2 10z" />
      <circle
        cx={10}
        cy={10}
        r={2.5}
      />
    </>,
  ),
  eyeOff: svg(
    <path d="M3 3l14 14M8.2 4.7A8 8 0 0 1 10 4.5c5 0 8 5.5 8 5.5a14 14 0 0 1-2 2.6M12 12.3A2.5 2.5 0 0 1 7.7 8M5.4 6A14 14 0 0 0 2 10s3 5.5 8 5.5a8 8 0 0 0 4.1-1.1" />,
  ),
  expand: svg(<path d="M8 5l5 5-5 5" />),
  collapse: svg(<path d="M5 8l5 5 5-5" />),
  layers: svg(
    <path d="M10 2.5 2.5 6.5 10 10.5l7.5-4zM2.5 10 10 14l7.5-4M2.5 13.5 10 17.5l7.5-4" />,
  ),
  add: svg(<path d="M10 4v12M4 10h12" />),
  minus: svg(<path d="M4 10h12" />),
  delete: svg(
    <path d="M3.5 5.5h13M8 5.5V3.5h4v2M5 5.5l.8 10.6a1.5 1.5 0 0 0 1.5 1.4h5.4a1.5 1.5 0 0 0 1.5-1.4L15 5.5M8.5 9v5M11.5 9v5" />,
  ),
  copy: svg(
    <>
      <rect
        x={7}
        y={7}
        width={10}
        height={10}
        rx={1.5}
      />
      <path d="M13 7V4.5A1.5 1.5 0 0 0 11.5 3h-7A1.5 1.5 0 0 0 3 4.5v7A1.5 1.5 0 0 0 4.5 13H7" />
    </>,
  ),
  cut: svg(
    <>
      <circle
        cx={5.5}
        cy={5.5}
        r={2}
      />
      <circle
        cx={5.5}
        cy={14.5}
        r={2}
      />
      <path d="M7.2 6.6 16.5 15.5M7.2 13.4 16.5 4.5" />
    </>,
  ),
  paste: svg(
    <>
      <path d="M7 4H5.5A1.5 1.5 0 0 0 4 5.5v10.5a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5V5.5A1.5 1.5 0 0 0 14.5 4H13" />
      <rect
        x={7}
        y={2.5}
        width={6}
        height={3}
        rx={1}
      />
    </>,
  ),
  group: svg(
    <>
      <path d="M3 5.5v-1A1.5 1.5 0 0 1 4.5 3h1M14.5 3h1A1.5 1.5 0 0 1 17 4.5v1M17 14.5v1a1.5 1.5 0 0 1-1.5 1.5h-1M5.5 17h-1A1.5 1.5 0 0 1 3 15.5v-1" />
      {bar(6, 6, 4.5, 4)}
      {bar(9.5, 10, 4.5, 4)}
    </>,
  ),
  ungroup: svg(
    <>
      {bar(3, 3, 7, 5.5)}
      {bar(10, 11.5, 7, 5.5)}
    </>,
  ),
  flipHorizontal: svg(<path d="M3 10h14M6 7l-3 3 3 3M14 7l3 3-3 3" />),
  flipVertical: svg(<path d="M10 3v14M7 6l3-3 3 3M7 14l3 3 3-3" />),
  bringToFront: svg(<path d="M4.5 3.5h11M10 17V7M6.5 10.5 10 7l3.5 3.5" />),
  bringForward: svg(<path d="M10 16.5v-13M5.5 8 10 3.5 14.5 8" />),
  sendBackward: svg(<path d="M10 3.5v13M5.5 12 10 16.5 14.5 12" />),
  sendToBack: svg(<path d="M4.5 16.5h11M10 3v10M6.5 9.5 10 13l3.5-3.5" />),
  // Align: the guide line plus two bars of different lengths.
  alignLeft: svg(
    <>
      <path d="M3.5 3v14" />
      {bar(6, 5, 9, 3.5)}
      {bar(6, 11.5, 5.5, 3.5)}
    </>,
  ),
  alignCenter: svg(
    <>
      <path d="M10 3v2M10 8.5v3M10 15v2" />
      {bar(4.5, 5, 11, 3.5)}
      {bar(6.5, 11.5, 7, 3.5)}
    </>,
  ),
  alignRight: svg(
    <>
      <path d="M16.5 3v14" />
      {bar(5, 5, 9, 3.5)}
      {bar(8.5, 11.5, 5.5, 3.5)}
    </>,
  ),
  alignTop: svg(
    <>
      <path d="M3 3.5h14" />
      {bar(5, 6, 3.5, 9)}
      {bar(11.5, 6, 3.5, 5.5)}
    </>,
  ),
  alignMiddle: svg(
    <>
      <path d="M3 10h2M8.5 10h3M15 10h2" />
      {bar(5, 4.5, 3.5, 11)}
      {bar(11.5, 6.5, 3.5, 7)}
    </>,
  ),
  alignBottom: svg(
    <>
      <path d="M3 16.5h14" />
      {bar(5, 5, 3.5, 9)}
      {bar(11.5, 8.5, 3.5, 5.5)}
    </>,
  ),
  distributeHorizontal: svg(
    <>
      <path d="M3 3v14M17 3v14" />
      {bar(6, 6, 3, 8)}
      {bar(11, 4.5, 3, 11)}
    </>,
  ),
  distributeVertical: svg(
    <>
      <path d="M3 3h14M3 17h14" />
      {bar(6, 6, 8, 3)}
      {bar(4.5, 11, 11, 3)}
    </>,
  ),
  crop: svg(
    <path d="M5.5 2.5v10.5a1.5 1.5 0 0 0 1.5 1.5h10.5M2.5 5.5h10.5a1.5 1.5 0 0 1 1.5 1.5v10.5" />,
  ),
  // Files and app.
  download: svg(
    <path d="M10 3v10M6 9l4 4 4-4M3.5 14v1.5A1.5 1.5 0 0 0 5 17h10a1.5 1.5 0 0 0 1.5-1.5V14" />,
  ),
  open: svg(
    <path d="M3 15.5V5a1.5 1.5 0 0 1 1.5-1.5h3.2l1.6 2h5.2A1.5 1.5 0 0 1 16 7v1.5M3 15.5l2.2-6a1.5 1.5 0 0 1 1.4-1h10.1a1 1 0 0 1 .9 1.3L15.7 15a1.5 1.5 0 0 1-1.4 1H4.5A1.5 1.5 0 0 1 3 15.5z" />,
  ),
  save: svg(
    <path d="M4.5 3h8.8L17 6.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 15.5v-11A1.5 1.5 0 0 1 4.5 3zM6.5 3v4h6V3M6 17v-5h8v5" />,
  ),
  keyboard: svg(
    <>
      <rect
        x={2.5}
        y={5}
        width={15}
        height={10}
        rx={1.5}
      />
      {[5.5, 8.5, 11.5, 14.5].map((x) => (
        <Dot
          key={x}
          x={x}
          y={8}
          r={0.75}
        />
      ))}
      <Dot
        x={5.5}
        y={11}
        r={0.75}
      />
      <Dot
        x={14.5}
        y={11}
        r={0.75}
      />
      <path d="M8 11.5h4" />
    </>,
  ),
  help: svg(
    <>
      <circle
        cx={10}
        cy={10}
        r={7.5}
      />
      <path d="M7.8 7.8a2.3 2.3 0 0 1 4.4.9c0 1.5-2.2 2-2.2 3.3" />
      <Dot
        x={10}
        y={14.4}
        r={0.8}
      />
    </>,
  ),
  light: svg(
    <>
      <circle
        cx={10}
        cy={10}
        r={3.5}
      />
      <path d="M10 2v1.5M10 16.5V18M2 10h1.5M16.5 10H18M4.3 4.3l1.1 1.1M14.6 14.6l1.1 1.1M4.3 15.7l1.1-1.1M14.6 5.4l1.1-1.1" />
    </>,
  ),
  dark: svg(<path d="M16.5 11.5A6.5 6.5 0 1 1 8.5 3.5a5 5 0 0 0 8 8z" />),
  system: svg(
    <>
      <rect
        x={2.5}
        y={3.5}
        width={15}
        height={10}
        rx={1.5}
      />
      <path d="M7 17h6M10 13.5V17" />
    </>,
  ),
  // Grid and canvas.
  grid: svg(grid3),
  gridSquare: svg(grid3),
  gridNone: svg(
    <>
      <circle
        cx={10}
        cy={10}
        r={7}
      />
      <path d="M5 5l10 10" />
    </>,
  ),
  gridDot: svg(
    <>
      {[5, 10, 15].flatMap((y) =>
        [5, 10, 15].map((x) => (
          <Dot
            key={`${x},${y}`}
            x={x}
            y={y}
          />
        )),
      )}
    </>,
  ),
  gridHexPointy: svg(hexagon('10 2.5 16.5 6.25 16.5 13.75 10 17.5 3.5 13.75 3.5 6.25')),
  gridHexFlat: svg(hexagon('2.5 10 6.25 3.5 13.75 3.5 17.5 10 13.75 16.5 6.25 16.5')),
  magnet: svg(
    <path d="M4 3.5h3.5V10a2.5 2.5 0 0 0 5 0V3.5H16V10a6 6 0 0 1-12 0zM4 7h3.5M12.5 7H16" />,
  ),
  map: svg(<path d="M2.5 5.5 7 3.5l6 2 4.5-2v11l-4.5 2-6-2-4.5 2zM7 3.5v11M13 5.5v11" />),
  style: svg(
    <>
      <path d="M10 17.5a7.5 7.5 0 1 1 7.5-7.5c0 2-1.6 3-3.2 3h-1.6a1.6 1.6 0 0 0-1.2 2.7 1.6 1.6 0 0 1-1.5 1.8z" />
      <Dot
        x={6.5}
        y={9.5}
      />
      <Dot
        x={8.5}
        y={6}
      />
      <Dot
        x={12.5}
        y={6.5}
      />
    </>,
  ),
  // Generic controls.
  close: svg(<path d="M5 5l10 10M15 5 5 15" />),
  search: svg(magnifier),
  reset: svg(<path d="M3.5 10a6.5 6.5 0 1 0 1.9-4.6L3.5 7.3M3.5 3.5v3.8h3.8" />),
  settings: svg(
    <>
      <path d="M3 6h7M14 6h3M3 14h3M10 14h7" />
      <circle
        cx={12}
        cy={6}
        r={2}
      />
      <circle
        cx={8}
        cy={14}
        r={2}
      />
    </>,
  ),
  more: svg(
    <>
      {[4.5, 10, 15.5].map((x) => (
        <Dot
          key={x}
          x={x}
          y={10}
          r={1.1}
        />
      ))}
    </>,
  ),
  check: svg(<path d="M4 10.5l4 4 8-9" />),
  // Text.
  textLeft: svg(<path d="M3.5 5h13M3.5 10h8M3.5 15h11" />),
  textCenter: svg(<path d="M3.5 5h13M6 10h8M4.5 15h11" />),
  textRight: svg(<path d="M3.5 5h13M8.5 10h8M5.5 15h11" />),
  fontHand: svg(pencil),
  fontMono: svg(<path d="M7 6l-4 4 4 4M13 6l4 4-4 4M11 4.5l-2 11" />),
  fontDisplay: svg(<path d="M5 4v12M15 4v12M5 10h10" />),
  fontPicker: svg(
    <path d="M2.5 15.5 6.5 4.5l4 11M4 11.5h5M12.5 15.5 15 9l2.5 6.5M13.4 13.3h3.2" />,
  ),
  ...styleIcons,
};

export interface IconProps {
  readonly name: string;
  /** Pixel size (default 16). */
  readonly size?: number;
  /** Screen-pixel stroke width (default 1.25, the built-in set's weight). */
  readonly strokeWidth?: number;
}

/** Renders an icon by id: registry override, then built-in, then a generic shape. */
export function Icon({ name, size = 16, strokeWidth = 1.25 }: IconProps): ReactNode {
  const { registry } = useUi();
  const Component = registry.icons.get(name) ?? builtinIcons[name] ?? element;
  return (
    <Component
      size={size}
      strokeWidth={(strokeWidth * 24) / size}
      aria-hidden
    />
  );
}
