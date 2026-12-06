import {
  boxIntersects,
  type AnyEditor,
  type Box,
  type ElementId,
  type ElementRecord,
  type Point,
  type ViewportState,
} from '@drawback/core';
import type { MountCanvasOptions } from '../renderer.js';

/** Hit box of a link badge in screen pixels; the icon is drawn centered inside it. */
const LINK_BADGE_SIZE = 18;
const LINK_ICON_SIZE = 14;
const LINK_COLOR = '#1971c2';
/** Lucide "external-link" (24×24 grid), drawn bare like Excalidraw's link icon. */
const EXTERNAL_LINK_PATHS = [
  'M15 3h6v6',
  'M10 14 21 3',
  'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
];
let externalLinkPaths: Path2D[] | undefined;

function drawLinkBadge(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
): void {
  externalLinkPaths ??= EXTERNAL_LINK_PATHS.map((data) => new Path2D(data));
  const scale = LINK_ICON_SIZE / 24;
  const inset = (size - LINK_ICON_SIZE) / 2;
  context.save();
  context.translate(x + inset, y + inset);
  context.scale(scale, scale);
  context.strokeStyle = LINK_COLOR;
  context.lineWidth = 2;
  context.lineCap = 'round';
  context.lineJoin = 'round';

  for (const path of externalLinkPaths) {
    context.stroke(path);
  }

  context.restore();
}

const TOOLTIP_FONT = '12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const TOOLTIP_MAX_TEXT = 320;

/** Shortens `text` with an ellipsis until it fits `maxWidth` in the context's current font. */
function fitText(context: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (context.measureText(text).width <= maxWidth) {
    return text;
  }

  let low = 0;
  let high = text.length;

  while (low < high) {
    const middle = Math.ceil((low + high) / 2);

    if (context.measureText(`${text.slice(0, middle)}…`).width <= maxWidth) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }

  return `${text.slice(0, low)}…`;
}

/** Dark rounded tooltip with the link's URL, above the badge and kept inside the view. */
function drawLinkTooltip(
  context: CanvasRenderingContext2D,
  url: string,
  badge: Box,
  viewWidth: number,
): void {
  context.save();
  context.font = TOOLTIP_FONT;
  const text = fitText(context, url, TOOLTIP_MAX_TEXT);
  const paddingX = 10;
  const height = 28;
  const width = context.measureText(text).width + paddingX * 2;
  const center = (badge.minX + badge.maxX) / 2;
  const left = Math.max(4, Math.min(center - width / 2, viewWidth - width - 4));
  const below = badge.minY - height - 6 < 4;
  const top = below ? badge.maxY + 6 : badge.minY - height - 6;
  context.beginPath();
  context.roundRect(left, top, width, height, 6);
  context.fillStyle = '#1e1e1e';
  context.fill();
  context.fillStyle = '#ffffff';
  context.textBaseline = 'middle';
  context.fillText(text, left + paddingX, top + height / 2);
  context.restore();
}

export interface LinkBadgesDependencies {
  readonly editor: AnyEditor;
  readonly root: HTMLElement;
  readonly mode: MountCanvasOptions['linkBadges'];
  clientToScreen(clientX: number, clientY: number): Point;
  repaint(): void;
}

export interface LinkBadges {
  draw(context: CanvasRenderingContext2D, camera: ViewportState): void;
  drawTooltip(context: CanvasRenderingContext2D, viewWidth: number): void;
  /** Looks for linked elements again on the next draw. */
  refresh(): void;
  dispose(): void;
}

/** Badges next to linked elements: drawing, hovering and opening them. */
export function createLinkBadges(deps: LinkBadgesDependencies): LinkBadges {
  const { editor, root } = deps;
  let linkBadges: { readonly id: ElementId; readonly url: string; readonly box: Box }[] = [];
  let linkedElements: readonly ElementRecord[] | undefined;
  let hoveredBadge: ElementId | undefined;

  const draw = (context: CanvasRenderingContext2D, camera: ViewportState): void => {
    linkBadges = [];

    if (deps.mode === false || editor.interactions.active() !== undefined) {
      return;
    }

    const selection = editor.selection.get();
    const skip = deps.mode === 'unselected' && selection.length === 1 ? selection[0] : undefined;

    linkedElements ??= editor.elements
      .query()
      .filter((element) => typeof element.link === 'string');

    if (linkedElements.length === 0) {
      return;
    }

    const size = LINK_BADGE_SIZE;
    const visible = editor.viewport.visibleBounds();

    for (const committed of linkedElements) {
      // Follow remote drag previews so the badge moves with the shape a peer is dragging.
      const element = editor.interactions.effective(committed.id) ?? committed;
      const url = element.link;
      const bounds = editor.elements.boundsFor(element, 'visual');

      // Hosts decide `canOpen`, so it is only asked for badges that would show.
      if (
        typeof url !== 'string' ||
        element.id === skip ||
        !boxIntersects(bounds, visible) ||
        editor.layers.effective(element.layerId).hidden ||
        !editor.links.canOpen(url, { elementId: element.id })
      ) {
        continue;
      }

      const x = (bounds.maxX - camera.x) * camera.zoom + 4;
      const y = (bounds.minY - camera.y) * camera.zoom - size - 4;
      linkBadges.push({
        id: element.id,
        url,
        box: { minX: x, minY: y, maxX: x + size, maxY: y + size },
      });
      drawLinkBadge(context, x, y, size);
    }
  };

  /** The hovered badge's URL in a dark tooltip above it, drawn last so nothing covers it. */
  const drawTooltip = (context: CanvasRenderingContext2D, viewWidth: number): void => {
    const badge =
      hoveredBadge === undefined
        ? undefined
        : linkBadges.find((entry) => entry.id === hoveredBadge);

    if (badge !== undefined) {
      drawLinkTooltip(context, badge.url, badge.box, viewWidth);
    }
  };

  const badgeAt = (screen: Point): (typeof linkBadges)[number] | undefined =>
    linkBadges.find(
      (entry) =>
        screen.x >= entry.box.minX &&
        screen.x <= entry.box.maxX &&
        screen.y >= entry.box.minY &&
        screen.y <= entry.box.maxY,
    );

  const onBadgePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || linkBadges.length === 0) {
      return;
    }

    const badge = badgeAt(deps.clientToScreen(event.clientX, event.clientY));

    if (badge !== undefined && editor.links.open(badge.id, { source: 'badge' })) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  root.addEventListener('pointerdown', onBadgePointerDown, { capture: true });
  const setHoveredBadge = (id: ElementId | undefined): void => {
    if (id === hoveredBadge) {
      return;
    }

    hoveredBadge = id;
    root.style.cursor = id === undefined ? editor.input.cursor() : 'pointer';
    deps.repaint();
  };
  const onBadgeHover = (event: PointerEvent): void => {
    setHoveredBadge(
      event.buttons === 0
        ? badgeAt(deps.clientToScreen(event.clientX, event.clientY))?.id
        : undefined,
    );
  };
  const onBadgeLeave = (): void => setHoveredBadge(undefined);
  root.addEventListener('pointermove', onBadgeHover);
  root.addEventListener('pointerleave', onBadgeLeave);

  return {
    draw,
    drawTooltip,
    refresh: () => {
      linkedElements = undefined;
    },
    dispose: () => {
      root.removeEventListener('pointerdown', onBadgePointerDown, { capture: true });
      root.removeEventListener('pointermove', onBadgeHover);
      root.removeEventListener('pointerleave', onBadgeLeave);
    },
  };
}
