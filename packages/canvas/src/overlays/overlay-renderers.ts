import {
  applyMatrix,
  cursorAt,
  type AnyEditor,
  type ElementId,
  type JsonValue,
  type Overlay,
  type Point,
  type ViewportState,
} from '@drawback/core';

import { createPath2D } from '../renderer.js';

export interface OverlayRenderContext {
  readonly editor: AnyEditor;
  readonly viewport: ViewportState;
  readonly pixelRatio: number;
  readonly now: number;
}

export interface OverlayRendererDefinition {
  draw(
    context: CanvasRenderingContext2D,
    overlay: Overlay,
    renderContext: OverlayRenderContext,
  ): void;
  animated?(overlay: Overlay, renderContext: OverlayRenderContext): boolean;
}

export interface OverlayRenderer extends OverlayRendererDefinition {
  readonly kind: string;
}

export function defineOverlayRenderer(
  kind: string,
  definition: OverlayRendererDefinition,
): OverlayRenderer {
  if (kind.length === 0 || kind.length > 256) {
    throw new TypeError(
      'Overlay renderer kind must be a non-empty string of at most 256 characters.',
    );
  }

  return Object.freeze({ kind, ...definition });
}

function numberOf(value: JsonValue | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringOf(value: JsonValue | undefined, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function pointsOf(value: JsonValue | undefined): readonly { x: number; y: number; t: number }[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const result: { x: number; y: number; t: number }[] = [];

  for (const entry of value) {
    if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) {
      const x = entry.x;
      const y = entry.y;
      const t = entry.t;

      if (typeof x === 'number' && typeof y === 'number' && typeof t === 'number') {
        result.push({ x, y, t });
      }
    }
  }

  return result;
}

function idsOf(value: JsonValue | undefined): readonly ElementId[] {
  return Array.isArray(value)
    ? value
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry as ElementId)
    : [];
}

function elementCorners(editor: AnyEditor, id: ElementId): readonly Point[] | undefined {
  const element = editor.interactions.effective(id);

  if (element === undefined || !editor.permissions.can('core.view', id)) {
    return undefined;
  }

  const { matrix } = editor.elements.geometryFor(element);
  return [
    { x: 0, y: 0 },
    { x: element.w, y: 0 },
    { x: element.w, y: element.h },
    { x: 0, y: element.h },
  ].map((point) => applyMatrix(matrix, point));
}

function strokeCorners(context: CanvasRenderingContext2D, corners: readonly Point[]): void {
  const [first, ...rest] = corners;

  if (first === undefined) {
    return;
  }

  context.beginPath();
  context.moveTo(first.x, first.y);

  for (const corner of rest) {
    context.lineTo(corner.x, corner.y);
  }

  context.closePath();
  context.stroke();
}

function laserAlive(overlay: Overlay, now: number): boolean {
  const points = pointsOf(overlay.data.points);
  const trail = numberOf(overlay.data.trailDuration, 1_000);
  const last = points.at(-1);
  return overlay.data.done !== true || (last !== undefined && now - last.t < trail);
}

interface TrailPoint {
  readonly x: number;
  readonly y: number;
  /** Remaining life in [0, 1]; 1 is the fresh head. */
  readonly life: number;
}

/** One Chaikin corner-cutting pass; keeps both endpoints so the head stays under the pointer. */
function chaikin(points: readonly TrailPoint[]): TrailPoint[] {
  if (points.length < 3) {
    return [...points];
  }

  const first = points[0] as TrailPoint;
  const result: TrailPoint[] = [first];

  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index] as TrailPoint;
    const b = points[index + 1] as TrailPoint;
    const mix = (t: number): TrailPoint => ({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      life: a.life + (b.life - a.life) * t,
    });
    result.push(mix(0.25), mix(0.75));
  }

  result.push(points.at(-1) as TrailPoint);
  return result;
}

/**
 * Gaussian low-pass along arc length. Pointer input arrives in whole pixels, so a shallow line is
 * a staircase of flat runs and 1px jumps; averaging over several pixels of path turns those jumps
 * into a straight slope. The window shrinks towards both ends so the head stays under the pointer.
 */
function smoothAlongPath(points: readonly TrailPoint[], sigma: number): TrailPoint[] {
  const count = points.length;

  if (count < 3 || sigma <= 0) {
    return [...points];
  }

  const distance: number[] = [0];

  for (let index = 1; index < count; index += 1) {
    const a = points[index - 1] as TrailPoint;
    const b = points[index] as TrailPoint;
    distance.push((distance[index - 1] as number) + Math.hypot(b.x - a.x, b.y - a.y));
  }

  const total = distance[count - 1] as number;

  return points.map((point, index) => {
    const at = distance[index] as number;
    const reach = Math.min(3 * sigma, at, total - at);

    if (reach <= 0) {
      return point;
    }

    const local = reach / 3;
    let sumX = 0;
    let sumY = 0;
    let sumWeight = 0;
    const add = (other: TrailPoint, offset: number): void => {
      const weight = Math.exp(-(offset * offset) / (2 * local * local));
      sumX += other.x * weight;
      sumY += other.y * weight;
      sumWeight += weight;
    };

    for (let other = index; other >= 0 && at - (distance[other] as number) <= reach; other -= 1) {
      add(points[other] as TrailPoint, at - (distance[other] as number));
    }

    for (
      let other = index + 1;
      other < count && (distance[other] as number) - at <= reach;
      other += 1
    ) {
      add(points[other] as TrailPoint, (distance[other] as number) - at);
    }

    return { x: sumX / sumWeight, y: sumY / sumWeight, life: point.life };
  });
}

/** Live trail points, de-duplicated and smoothed, oldest first. */
function laserTrail(
  points: readonly { x: number; y: number; t: number }[],
  now: number,
  trail: number,
  minDistance: number,
  sigma: number,
): TrailPoint[] {
  const firstAlive = points.findIndex((point) => now - point.t < trail);

  if (firstAlive < 0) {
    return [];
  }

  const raw: TrailPoint[] = [];

  // Include the last dead point (life 0) so the tail tapers to a point instead of being cut off.
  for (const point of points.slice(Math.max(0, firstAlive - 1))) {
    const life = Math.max(0, Math.min(1, 1 - (now - point.t) / trail));
    const last = raw.at(-1);

    if (last !== undefined && Math.hypot(point.x - last.x, point.y - last.y) < minDistance) {
      raw[raw.length - 1] = { x: point.x, y: point.y, life: Math.max(life, last.life) };
      continue;
    }

    raw.push({ x: point.x, y: point.y, life });
  }

  return chaikin(chaikin(smoothAlongPath(raw, sigma)));
}

/** Adds a circle subpath; all subpaths share one winding so a single nonzero fill unions them. */
function addDisc(context: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  context.moveTo(x + radius, y);
  context.arc(x, y, radius, 0, Math.PI * 2);
}

interface FadingTrailStyle {
  readonly color: string;
  readonly width: number;
  readonly opacity: number;
  /** Radius of the dot under a live pointer, relative to the trail width; 0 draws none. */
  readonly headScale: number;
}

/**
 * Draws a `{ points: [{x, y, t}], trailDuration, done }` overlay as a smoothed trail that tapers
 * away with age. Shared by the laser and the eraser trail.
 */
function drawFadingTrail(
  context: CanvasRenderingContext2D,
  overlay: Overlay,
  renderContext: OverlayRenderContext,
  defaults: FadingTrailStyle,
): void {
  const zoom = renderContext.viewport.zoom;
  const trail = numberOf(overlay.data.trailDuration, 1_000);
  const opacity = numberOf(overlay.data.opacity, defaults.opacity);
  const halfWidth = numberOf(overlay.data.width, defaults.width) / zoom / 2;
  const points = pointsOf(overlay.data.points);
  // Smooth over ~4 screen pixels of path so whole-pixel pointer input reads as a clean curve.
  const smoothed = laserTrail(points, renderContext.now, trail, 0.75 / zoom, 4 / zoom);
  const radius = (point: TrailPoint): number => {
    // Ease-out taper: stays thick near the head, narrows to nothing at the tail.
    const eased = 1 - (1 - point.life) ** 2;
    return halfWidth * eased;
  };

  // The whole trail is built as one path (quads between samples + discs at joints) and filled
  // once, so overlapping segments never double up alpha and edges stay anti-aliased.
  context.save();
  context.globalAlpha = opacity;
  context.fillStyle = stringOf(overlay.data.color, defaults.color);
  context.beginPath();

  for (let index = 0; index < smoothed.length; index += 1) {
    const to = smoothed[index] as TrailPoint;
    const toRadius = radius(to);

    if (toRadius > 0) {
      addDisc(context, to.x, to.y, toRadius);
    }

    const from = smoothed[index - 1];

    if (from === undefined) {
      continue;
    }

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);

    if (length === 0) {
      continue;
    }

    const nx = -dy / length;
    const ny = dx / length;
    const fromRadius = radius(from);
    // Same orientation as `arc(..., 0, 2π)` so the union fills without holes.
    context.moveTo(from.x - nx * fromRadius, from.y - ny * fromRadius);
    context.lineTo(to.x - nx * toRadius, to.y - ny * toRadius);
    context.lineTo(to.x + nx * toRadius, to.y + ny * toRadius);
    context.lineTo(from.x + nx * fromRadius, from.y + ny * fromRadius);
    context.closePath();
  }

  const head = points.at(-1);

  if (head !== undefined && overlay.data.done !== true && defaults.headScale > 0) {
    addDisc(context, head.x, head.y, halfWidth * 2 * defaults.headScale);
  }

  context.fill('nonzero');
  context.restore();
}

export const laserOverlayRenderer = defineOverlayRenderer('core.laser', {
  draw(context, overlay, renderContext) {
    drawFadingTrail(context, overlay, renderContext, {
      color: '#ff2d55',
      width: 4,
      opacity: 0.9,
      headScale: 1.2,
    });
  },
  animated: (overlay, renderContext) => laserAlive(overlay, renderContext.now),
});

/** The grey trail behind the eraser while it sweeps (`core.eraser-trail`). */
export const eraserTrailOverlayRenderer = defineOverlayRenderer('core.eraser-trail', {
  draw(context, overlay, renderContext) {
    drawFadingTrail(context, overlay, renderContext, {
      color: '#868e96',
      width: 10,
      opacity: 0.5,
      headScale: 0,
    });
  },
  animated: (overlay, renderContext) => laserAlive(overlay, renderContext.now),
});

const CURSOR_NAME_COLOR = '#868e96';

export const cursorOverlayRenderer = defineOverlayRenderer('core.cursor', {
  draw(context, overlay, renderContext) {
    const { x, y } = cursorAt(overlay.data, renderContext.now) ?? { x: 0, y: 0 };
    const color = stringOf(overlay.data.color, '#4a6ee0');
    const name = stringOf(overlay.data.name, '');
    const scale = 1 / renderContext.viewport.zoom;
    context.save();
    context.translate(x, y);
    context.scale(scale, scale);
    context.fillStyle = color;
    context.strokeStyle = '#ffffff';
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(0, 16);
    context.lineTo(4.5, 12);
    context.lineTo(12.5, 11);
    context.closePath();
    context.fill();
    context.stroke();

    if (name.length > 0) {
      // A subtle neutral name above and right of the tip; mid gray reads on light and dark.
      context.font = '600 10px system-ui, sans-serif';
      context.textBaseline = 'alphabetic';
      context.fillStyle = CURSOR_NAME_COLOR;
      context.fillText(name, 12, -4);
    }

    context.restore();
  },
  animated: (overlay, renderContext) => {
    const start = numberOf(overlay.data.start, 0);
    const duration = numberOf(overlay.data.duration, 0);
    return duration > 0 && renderContext.now < start + duration;
  },
});

export const remoteSelectionOverlayRenderer = defineOverlayRenderer('core.remote-selection', {
  draw(context, overlay, renderContext) {
    context.save();
    context.strokeStyle = stringOf(overlay.data.color, '#4a6ee0');
    context.lineWidth = 2 / renderContext.viewport.zoom;

    for (const id of idsOf(overlay.data.ids)) {
      const corners = elementCorners(renderContext.editor, id);

      if (corners !== undefined) {
        strokeCorners(context, corners);
      }
    }

    context.restore();
  },
});

export const highlightOverlayRenderer = defineOverlayRenderer('core.highlight', {
  draw(context, overlay, renderContext) {
    context.save();
    context.strokeStyle = stringOf(overlay.data.color, '#f59f00');
    context.lineWidth = 3 / renderContext.viewport.zoom;

    for (const id of idsOf(overlay.data.ids)) {
      const corners = elementCorners(renderContext.editor, id);

      if (corners !== undefined) {
        strokeCorners(context, corners);
      }
    }

    context.restore();
  },
});

export const previewOutlineOverlayRenderer = defineOverlayRenderer('core.preview-outline', {
  draw(context, overlay, renderContext) {
    const zoom = renderContext.viewport.zoom;
    context.save();
    context.strokeStyle = stringOf(overlay.data.color, '#868e96');
    context.lineWidth = 1 / zoom;
    context.setLineDash([4 / zoom, 3 / zoom]);

    for (const id of idsOf(overlay.data.ids)) {
      const corners = elementCorners(renderContext.editor, id);

      if (corners !== undefined) {
        strokeCorners(context, corners);
      }
    }

    context.restore();
  },
});

export const remoteViewportOverlayRenderer = defineOverlayRenderer('core.remote-viewport', {
  draw(context, overlay, renderContext) {
    const zoom = numberOf(overlay.data.zoom, 1);
    const x = numberOf(overlay.data.x, 0);
    const y = numberOf(overlay.data.y, 0);
    const width = numberOf(overlay.data.width, 0) / zoom;
    const height = numberOf(overlay.data.height, 0) / zoom;
    context.save();
    context.strokeStyle = stringOf(overlay.data.color, '#4a6ee0');
    context.lineWidth = 1.5 / renderContext.viewport.zoom;
    context.setLineDash([6 / renderContext.viewport.zoom, 4 / renderContext.viewport.zoom]);
    context.strokeRect(x, y, width, height);
    context.restore();
  },
});

function pointOf(value: JsonValue | undefined): Point | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }

  const x = Reflect.get(value, 'x');
  const y = Reflect.get(value, 'y');
  return typeof x === 'number' && typeof y === 'number' ? { x, y } : undefined;
}

const BINDING_COLOR = '#4a6ee0';

/** Highlights the binding target's outline, its anchors and the focus point. */
export const bindingCandidateOverlayRenderer = defineOverlayRenderer('core.binding-candidate', {
  draw(context, overlay, renderContext) {
    const editor = renderContext.editor;
    const zoom = renderContext.viewport.zoom;
    const id =
      typeof overlay.data.elementId === 'string'
        ? (overlay.data.elementId as ElementId)
        : undefined;
    const target = id === undefined ? undefined : editor.interactions.effective(id);

    if (target === undefined || !editor.permissions.can('core.view', target.id)) {
      return;
    }

    const { shape, matrix } = editor.elements.geometryFor(target);
    context.save();
    context.strokeStyle = BINDING_COLOR;
    context.fillStyle = BINDING_COLOR;
    context.lineWidth = 2 / zoom;
    context.save();
    context.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
    context.globalAlpha = 0.6;
    context.stroke(createPath2D(shape));
    context.restore();
    const active = typeof overlay.data.anchor === 'string' ? overlay.data.anchor : undefined;
    const anchors = Array.isArray(overlay.data.anchors) ? overlay.data.anchors : [];

    for (const entry of anchors) {
      const point = pointOf(entry);

      if (point === undefined) {
        continue;
      }

      const anchorId =
        entry !== null && typeof entry === 'object' && !Array.isArray(entry) ? entry.id : undefined;
      context.beginPath();
      context.arc(point.x, point.y, 4 / zoom, 0, Math.PI * 2);
      context.fillStyle = anchorId === active ? BINDING_COLOR : '#ffffff';
      context.fill();
      context.stroke();
    }

    const focus = pointOf(overlay.data.point);

    if (focus !== undefined) {
      context.beginPath();
      context.arc(focus.x, focus.y, 3 / zoom, 0, Math.PI * 2);
      context.fillStyle = BINDING_COLOR;
      context.fill();
    }

    context.restore();
  },
});

/** Snapping guides: lines across matched items and crosses at snapped points. */
export const snapGuideOverlayRenderer = defineOverlayRenderer('core.snap-guide', {
  draw(context, overlay, renderContext) {
    const guides = overlay.data.guides;

    if (!Array.isArray(guides)) {
      return;
    }

    const zoom = renderContext.viewport.zoom;
    context.save();
    context.strokeStyle = '#e64980';
    context.lineWidth = 1 / zoom;
    const cross = 4 / zoom;

    for (const guide of guides) {
      if (guide === null || typeof guide !== 'object' || Array.isArray(guide)) {
        continue;
      }

      const type = guide.type;

      if (type === 'line') {
        const from = guide.from as { x?: unknown; y?: unknown } | undefined;
        const to = guide.to as { x?: unknown; y?: unknown } | undefined;
        context.beginPath();
        context.moveTo(numberOf(from?.x as JsonValue, 0), numberOf(from?.y as JsonValue, 0));
        context.lineTo(numberOf(to?.x as JsonValue, 0), numberOf(to?.y as JsonValue, 0));
        context.stroke();
      } else if (type === 'point') {
        const point = guide.point as { x?: unknown; y?: unknown } | undefined;
        const x = numberOf(point?.x as JsonValue, 0);
        const y = numberOf(point?.y as JsonValue, 0);
        context.beginPath();
        context.moveTo(x - cross, y - cross);
        context.lineTo(x + cross, y + cross);
        context.moveTo(x + cross, y - cross);
        context.lineTo(x - cross, y + cross);
        context.stroke();
      }
    }

    context.restore();
  },
});

export const builtinOverlayRenderers: readonly OverlayRenderer[] = Object.freeze([
  snapGuideOverlayRenderer,
  bindingCandidateOverlayRenderer,
  laserOverlayRenderer,
  eraserTrailOverlayRenderer,
  cursorOverlayRenderer,
  remoteSelectionOverlayRenderer,
  highlightOverlayRenderer,
  previewOutlineOverlayRenderer,
  remoteViewportOverlayRenderer,
]);
