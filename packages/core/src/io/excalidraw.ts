import { rotatePoint } from '../transform/math.js';
import type { Point } from '../geometry/types.js';
import { MAX_FREEDRAW_POINTS } from '../model/freedraw.js';
import { MAX_LINEAR_POINTS, linearFromWorldPoints } from '../model/linear.js';
import { orderKeysBetween } from '../model/order.js';
import { createDefaultLayer } from '../model/records.js';
import { ROUND_CORNER_RADIUS, isColor } from '../model/style.js';

type Source = Readonly<Record<string, unknown>>;

const LAYER_ID = 'layer';
/** Open ends this close (in world units) count as a closed shape. */
const LOOP_DISTANCE = 8;
const SHAPES: Readonly<Record<string, string>> = {
  ellipse: 'core.ellipse',
  diamond: 'core.diamond',
  frame: 'core.frame',
  magicframe: 'core.frame',
};
const FILLS: Readonly<Record<string, string>> = {
  solid: 'solid',
  'cross-hatch': 'cross-hatch',
};
const FONTS: Readonly<Record<number, string>> = {
  1: 'core.hand',
  3: 'core.mono',
  5: 'core.hand',
  8: 'core.mono',
};
const ARROWHEADS: Readonly<Record<string, string>> = {
  bar: 'bar',
  dot: 'circle',
  circle: 'circle',
  circle_outline: 'circle-outline',
  triangle: 'triangle',
  triangle_outline: 'triangle-outline',
  diamond: 'diamond',
  diamond_outline: 'diamond-outline',
};

const isSource = (value: unknown): value is Source =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;
const number = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));
const color = (value: unknown): string | undefined => (isColor(value) ? value : undefined);
const arrowhead = (value: unknown): string =>
  typeof value === 'string' ? (ARROWHEADS[value] ?? 'arrow') : 'none';

function pointsOf(element: Source, limit: number): Point[] {
  return list(element.points)
    .slice(0, limit)
    .map((point) => {
      const [x, y] = list(point);
      return { x: number(element.x) + number(x), y: number(element.y) + number(y) };
    });
}

function boundsOf(points: readonly Point[]) {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];

  for (const { x, y } of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }

  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function textStyle(source: Source) {
  return {
    textColor: color(source.strokeColor) ?? '#1e1e1e',
    fontFamily: FONTS[number(source.fontFamily)] ?? 'core.sans',
    fontSize: clamp(number(source.fontSize, 20), 1, 1000),
    lineHeight: clamp(number(source.lineHeight, 1.25), 0.5, 4),
    textAlign: ['center', 'right'].includes(source.textAlign as string) ? source.textAlign : 'left',
  };
}

function shapeStyle(source: Source) {
  const fill = color(source.backgroundColor);
  const filled = fill !== undefined && fill !== 'transparent';
  const side = Math.min(Math.abs(number(source.width)), Math.abs(number(source.height)));
  const round = isSource(source.roundness) ? source.roundness.type : undefined;
  return {
    strokeColor: color(source.strokeColor) ?? '#1e1e1e',
    strokeWidth: clamp(number(source.strokeWidth, 2), 0, 100),
    strokeStyle: ['dashed', 'dotted'].includes(source.strokeStyle as string)
      ? source.strokeStyle
      : 'solid',
    roughness: clamp(number(source.roughness, 1), 0, 2),
    seed: Math.trunc(clamp(number(source.seed), 0, 0xffff_ffff)),
    fillStyle: filled ? (FILLS[source.fillStyle as string] ?? 'hachure') : 'none',
    ...(filled ? { fillColor: fill } : {}),
    // Type 3 is the adaptive radius drawback draws too; the older types keep their current size.
    cornerRadius: round === undefined ? 0 : round === 3 ? ROUND_CORNER_RADIUS : side / 4,
  };
}

/** Ends inside a shape and elbow ends keep their exact point; others aim at the shape. */
function bindingOf(value: unknown, targets: ReadonlySet<string>, elbowed: boolean) {
  if (!isSource(value) || typeof value.elementId !== 'string' || !targets.has(value.elementId)) {
    return { binding: null };
  }

  const inside = value.mode === 'inside';
  const gap = inside ? 0 : clamp(number(value.gap, 4), 0, 100);
  const { elementId } = value;
  const [x, y] = list(value.fixedPoint);
  return {
    binding:
      (inside || elbowed) && typeof x === 'number' && typeof y === 'number'
        ? { elementId, mode: 'boundary', focus: { x: clamp(x, 0, 1), y: clamp(y, 0, 1) }, gap }
        : { elementId, mode: 'element', gap },
  };
}

/** The type-specific part of an element; `undefined` when it cannot be shown. */
function shapeOf(source: Source, files: Source, bindable: ReadonlySet<string>) {
  const rotation = number(source.angle);
  const box = {
    x: number(source.x),
    y: number(source.y),
    w: Math.abs(number(source.width)),
    h: Math.abs(number(source.height)),
    rotation,
  };
  const style = shapeStyle(source);

  switch (source.type) {
    case 'selection':
      return undefined;
    case 'text':
      return {
        ...box,
        type: 'core.text',
        style: textStyle(source),
        props: {
          text: text(source.originalText) ?? text(source.text) ?? '',
          sizing: source.autoResize === false ? 'fixed' : 'auto',
        },
      };
    case 'image': {
      const { fileId } = source;

      if (typeof fileId !== 'string' || files[fileId] === undefined) {
        return undefined;
      }

      const crop = isSource(source.crop) ? source.crop : undefined;
      const [scaleX, scaleY] = list(source.scale);
      return {
        ...box,
        type: 'core.image',
        flipX: scaleX === -1,
        flipY: scaleY === -1,
        style: { cornerRadius: style.cornerRadius, strokeWidth: 0 },
        props: {
          assetId: fileId,
          naturalWidth: number(crop?.naturalWidth, box.w),
          naturalHeight: number(crop?.naturalHeight, box.h),
          ...(crop === undefined
            ? {}
            : {
                crop: {
                  x: Math.max(0, number(crop.x)),
                  y: Math.max(0, number(crop.y)),
                  width: Math.max(1, number(crop.width, 1)),
                  height: Math.max(1, number(crop.height, 1)),
                },
              }),
        },
      };
    }
    case 'freedraw': {
      const points = pointsOf(source, MAX_FREEDRAW_POINTS);

      if (points.length === 0) {
        return undefined;
      }

      const bounds = boundsOf(points);
      const pressures = list(source.pressures);
      return {
        ...bounds,
        rotation,
        type: 'core.freedraw',
        // Excalidraw stores freedraw widths at half the preset widths.
        style: { ...style, strokeWidth: style.strokeWidth * 2 },
        props: {
          points: points.flatMap((point, index) => [
            point.x - bounds.x,
            point.y - bounds.y,
            clamp(number(pressures[index], 0.5), 0, 1),
          ]),
          simulatePressure: source.simulatePressure !== false,
          ...(isSource(source.strokeOptions) && source.strokeOptions.variability === 'constant'
            ? { options: { thinning: 0 } }
            : {}),
        },
      };
    }
    case 'line':
    case 'arrow': {
      const raw = pointsOf(source, MAX_LINEAR_POINTS);
      const first = raw[0];
      const last = raw.at(-1);

      if (first === undefined || last === undefined || raw.length < 2) {
        return undefined;
      }

      const { x, y, w, h } = boundsOf(raw);
      const center = { x: x + w / 2, y: y + h / 2 };
      const loops =
        raw.length > 3 && Math.hypot(last.x - first.x, last.y - first.y) <= LOOP_DISTANCE;
      const closed =
        source.type === 'line' && loops && (source.polygon === true || style.fillStyle !== 'none');
      const world = (closed ? raw.slice(0, -1) : raw).map((point) =>
        rotatePoint(point, center, rotation),
      );
      const { points, ...placement } = linearFromWorldPoints(
        { rotation: 0, flipX: false, flipY: false },
        world,
      );
      const curved = isSource(source.roundness);
      return {
        ...placement,
        rotation: 0,
        type: source.type === 'line' ? 'core.line' : 'core.arrow',
        style: {
          ...style,
          cornerRadius: 0,
          startArrowhead: arrowhead(source.startArrowhead),
          endArrowhead: arrowhead(source.endArrowhead),
        },
        props:
          source.type === 'line'
            ? { points, curved, closed }
            : {
                points,
                curved: curved && source.elbowed !== true,
                elbowed: source.elbowed === true,
                start: bindingOf(source.startBinding, bindable, source.elbowed === true),
                end: bindingOf(source.endBinding, bindable, source.elbowed === true),
              },
      };
    }
    default: {
      const type = SHAPES[source.type as string] ?? 'core.rectangle';
      return type === 'core.frame'
        ? { ...box, type, props: {} }
        : { ...box, type, style, props: {} };
    }
  }
}

const EXCALIDRAW_TYPES = new Set(['excalidraw', 'excalidraw/clipboard']);

/** Whether pasted text looks like what Excalidraw puts on the clipboard. */
export function isExcalidrawClipboardText(text: string): boolean {
  const trimmed = text.trimStart();
  return trimmed.startsWith('{') && trimmed.includes('"excalidraw/clipboard"');
}

/**
 * Turns the content of an Excalidraw file or clipboard into a bundle for `io.importBundle`.
 * Anything else is returned as it is, so every opened file can pass through here.
 */
export function convertExcalidraw(value: unknown): unknown {
  if (
    !isSource(value) ||
    !EXCALIDRAW_TYPES.has(value.type as string) ||
    !Array.isArray(value.elements)
  ) {
    return value;
  }

  const sources = value.elements.filter(
    (element): element is Source =>
      isSource(element) && typeof element.id === 'string' && element.isDeleted !== true,
  );
  // SVG is left out: editors turn it down by default, and with it the whole file.
  const files = Object.fromEntries(
    Object.entries(isSource(value.files) ? value.files : {}).flatMap(([id, file]) => {
      const match = /^data:(image\/(?!svg)[\w.+-]+);base64,(.+)$/s.exec(
        isSource(file) && typeof file.dataURL === 'string' ? file.dataURL : '',
      );
      return match === null ? [] : [[id, { mime: match[1], data: match[2] }]];
    }),
  );
  const byId = new Map(sources.map((source) => [source.id, source]));
  const bindable = new Set(
    sources.flatMap((source) =>
      ['line', 'arrow', 'freedraw'].includes(source.type as string) ? [] : [source.id as string],
    ),
  );
  /** Text inside a shape or on an arrow is a label of that element. */
  const labels = new Map(
    sources.flatMap((source) =>
      source.type === 'text' && byId.has(source.containerId) ? [[source.containerId, source]] : [],
    ),
  );
  const groups = new Map<string, string | undefined>();
  const shown = sources.flatMap((source) => {
    const shape =
      labels.get(source.containerId) === source ? undefined : shapeOf(source, files, bindable);
    return shape === undefined ? [] : [{ source, shape }];
  });
  const shownIds = new Set(shown.map(({ source }) => source.id));
  const orders = orderKeysBetween(null, null, shown.length);
  const elements = shown.map(({ source, shape }, index) => {
    const label = labels.get(source.id);
    const groupIds = list(source.groupIds).filter((id) => typeof id === 'string');
    groupIds.forEach((id, depth) => groups.set(id, groupIds[depth + 1]));
    return {
      kind: 'element',
      id: source.id,
      typeVersion: 1,
      layerId: LAYER_ID,
      order: orders[index],
      flipX: false,
      flipY: false,
      hidden: false,
      locked: source.locked === true,
      opacity: clamp(number(source.opacity, 100) / 100, 0, 1),
      ...shape,
      ...(groupIds[0] === undefined ? {} : { groupId: groupIds[0] }),
      ...(shownIds.has(source.frameId) ? { frameId: source.frameId } : {}),
      ...(text(source.name) === undefined ? {} : { name: source.name }),
      ...(text(source.link) === undefined ? {} : { link: source.link }),
      ...(label === undefined
        ? {}
        : {
            label: { text: text(label.originalText) ?? text(label.text) ?? '' },
            style: {
              ...('style' in shape ? shape.style : {}),
              ...textStyle(label),
              verticalAlign: ['top', 'bottom'].includes(label.verticalAlign as string)
                ? label.verticalAlign
                : 'middle',
            },
          }),
    };
  });
  const background = isSource(value.appState)
    ? color(value.appState.viewBackgroundColor)
    : undefined;
  const used = new Set(elements.map((element) => (element.props as Source).assetId));
  const assets = Object.entries(files).filter(([id]) => used.has(id));
  return {
    format: 'drawback/bundle',
    formatVersion: 1,
    file: {
      format: 'drawback/file',
      formatVersion: 1,
      document: {
        format: 'drawback/document',
        formatVersion: 1,
        id: 'excalidraw',
        records: [
          createDefaultLayer(LAYER_ID),
          // White is the default here too, and dark mode needs it unset.
          ...(background === undefined || background === '#ffffff'
            ? []
            : [{ kind: 'settings', id: 'document', background }]),
          ...[...groups].map(([id, parentId]) => ({
            kind: 'group',
            id,
            locked: false,
            ...(parentId === undefined ? {} : { parentId }),
          })),
          ...assets.map(([id]) => ({ kind: 'asset', id, type: 'image', status: 'pending' })),
          ...elements,
        ],
      },
    },
    assets: Object.fromEntries(assets),
  };
}
