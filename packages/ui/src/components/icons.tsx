import type { ReactNode } from 'react';
import { useUi } from '../stores/ui-context.js';
import type { IconComponent } from '../lib/registry.js';
import { lucideIcons as l } from './lucide-icons.js';
import { styleIcons } from './style-icons.js';
import { nodeContent, nodeIcon as icon, svgIcon } from './svg-icon.js';

/*
 * Built-in icon set. General icons use Lucide's outlines (`lucide-icons.ts`); drawback's own
 * icons (`style-icons.tsx`) are drawn on the same grid in the same style, and everything renders
 * through `svgIcon`, so the whole set reads as one family. Hosts override any id through the
 * registry.
 */

/** Lucide's hexagon has a vertex on top; turned a quarter it has a flat top. */
const hexagonFlat = svgIcon(<g transform="rotate(90 12 12)">{nodeContent(l.hexagon)}</g>);

const element = icon(l.shapes);

export const builtinIcons: Readonly<Record<string, IconComponent>> = {
  'core.select': icon(l.mousePointer2),
  'core.hand': icon(l.hand),
  'core.rectangle': icon(l.square),
  'core.diamond': icon(l.diamond),
  'core.ellipse': icon(l.circle),
  'core.arrow': icon(l.moveRight),
  'core.line': icon(l.minus),
  'core.freedraw': icon(l.pencil),
  'core.text': icon(l.type),
  'core.image': icon(l.image),
  'core.eraser': icon(l.eraser),
  'core.laser': icon(l.laser),
  'core.frame': icon(l.frame),
  rectangle: icon(l.square),
  diamond: icon(l.diamond),
  ellipse: icon(l.circle),
  arrow: icon(l.moveRight),
  line: icon(l.minus),
  freedraw: icon(l.pencil),
  text: icon(l.type),
  image: icon(l.image),
  frame: icon(l.frame),
  laser: icon(l.laser),
  element,
  unknown: icon(l.sparkle),
  pin: icon(l.mapPin),
  lock: icon(l.lock),
  link: icon(l.link),
  edit: icon(l.pencil),
  pipette: icon(l.pipette),
  unlock: icon(l.lockOpen),
  undo: icon(l.undo2),
  redo: icon(l.redo2),
  zoomIn: icon(l.zoomIn),
  zoomOut: icon(l.zoomOut),
  fit: icon(l.maximize),
  focus: icon(l.focus),
  menu: icon(l.menu),
  eye: icon(l.eye),
  eyeOff: icon(l.eyeOff),
  expand: icon(l.chevronRight),
  collapse: icon(l.chevronDown),
  layers: icon(l.layers),
  add: icon(l.plus),
  delete: icon(l.trash),
  copy: icon(l.copy),
  cut: icon(l.scissors),
  paste: icon(l.clipboardPaste),
  group: icon(l.group),
  ungroup: icon(l.ungroup),
  flipHorizontal: icon(l.arrowLeftRight),
  flipVertical: icon(l.arrowUpDown),
  bringToFront: icon(l.arrowUpToLine),
  bringForward: icon(l.arrowUp),
  sendBackward: icon(l.arrowDown),
  sendToBack: icon(l.arrowDownToLine),
  alignLeft: icon(l.alignStartVertical),
  alignCenter: icon(l.alignCenterVertical),
  alignRight: icon(l.alignEndVertical),
  alignTop: icon(l.alignStartHorizontal),
  alignMiddle: icon(l.alignCenterHorizontal),
  alignBottom: icon(l.alignEndHorizontal),
  distributeHorizontal: icon(l.alignHorizontalDistributeCenter),
  distributeVertical: icon(l.alignVerticalDistributeCenter),
  crop: icon(l.crop),
  download: icon(l.download),
  open: icon(l.folderOpen),
  save: icon(l.save),
  keyboard: icon(l.keyboard),
  help: icon(l.circleQuestionMark),
  light: icon(l.sun),
  dark: icon(l.moon),
  system: icon(l.monitor),
  grid: icon(l.grid3x3),
  gridNone: icon(l.ban),
  gridSquare: icon(l.grid3x3),
  gridDot: icon(l.grip),
  gridHexPointy: icon(l.hexagon),
  gridHexFlat: hexagonFlat,
  magnet: icon(l.magnet),
  close: icon(l.x),
  search: icon(l.search),
  reset: icon(l.rotateCcw),
  settings: icon(l.slidersHorizontal),
  more: icon(l.ellipsis),
  check: icon(l.check),
  textLeft: icon(l.textAlignStart),
  textCenter: icon(l.textAlignCenter),
  textRight: icon(l.textAlignEnd),
  fontHand: icon(l.pencil),
  fontMono: icon(l.codeXml),
  fontDisplay: icon(l.letterH),
  fontPicker: icon(l.aLargeSmall),
  map: icon(l.map),
  style: icon(l.palette),
  minus: icon(l.minus),
  zoomFit: icon(l.scanSearch),
  zoomReset: icon(l.searchX),
  ...styleIcons,
};

export interface IconProps {
  readonly name: string;
  /** Pixel size (default 16). */
  readonly size?: number;
  /** Screen-pixel stroke width (default 1). */
  readonly strokeWidth?: number;
}

/** Renders an icon by id: registry override, then built-in, then a generic shape. */
export function Icon({ name, size = 16, strokeWidth = 1 }: IconProps): ReactNode {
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
