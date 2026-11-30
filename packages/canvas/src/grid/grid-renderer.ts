import {
  cellSpacing,
  cellsInBox,
  cellVertices,
  isHexGrid,
  type Box,
  type GridConfig,
  type GridGeometry,
} from '@drawback/core';

const MIN_CELL_PIXELS = 8;
const MINOR_DASH_PIXELS = 6;
const MIN_MAJOR_PIXELS = 4;
const MAX_LINES = 4_000;
const MAX_DOTS = 20_000;
const MAX_HEX_CELLS = 20_000;
/** Minor lines and dots are drawn in the grid color at this share of its opacity. */
const MINOR_ALPHA = 0.45;

export interface GridDrawStats {
  readonly drawn: 'all' | 'major' | 'none';
  readonly items: number;
}

function localRange(grid: GridGeometry, visible: Box): Box {
  const cos = Math.cos(grid.rotation);
  const sin = Math.sin(grid.rotation);
  const corners = [
    { x: visible.minX, y: visible.minY },
    { x: visible.maxX, y: visible.minY },
    { x: visible.maxX, y: visible.maxY },
    { x: visible.minX, y: visible.maxY },
  ].map((point) => {
    const dx = point.x - grid.origin.x;
    const dy = point.y - grid.origin.y;
    return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
  });
  return {
    minX: Math.min(...corners.map((point) => point.x)),
    minY: Math.min(...corners.map((point) => point.y)),
    maxX: Math.max(...corners.map((point) => point.x)),
    maxY: Math.max(...corners.map((point) => point.y)),
  };
}

function drawSquare(
  context: CanvasRenderingContext2D,
  grid: GridGeometry,
  config: GridConfig,
  visible: Box,
  zoom: number,
): GridDrawStats {
  const pixels = grid.size * zoom;
  // Like Excalidraw's grid step: 1 means every line is a regular (dashed) line.
  const major =
    config.majorEvery !== undefined && config.majorEvery > 1 ? config.majorEvery : undefined;
  const majorOnly = pixels < MIN_CELL_PIXELS;

  if (majorOnly && (major === undefined || pixels * major < MIN_MAJOR_PIXELS * 2)) {
    return { drawn: 'none', items: 0 };
  }

  const range = localRange(grid, visible);
  const step = majorOnly ? grid.size * (major as number) : grid.size;
  const q0 = Math.floor(range.minX / step);
  const q1 = Math.ceil(range.maxX / step);
  const r0 = Math.floor(range.minY / step);
  const r1 = Math.ceil(range.maxY / step);

  if (config.type === 'dot') {
    const count = (q1 - q0 + 1) * (r1 - r0 + 1);

    if (count > MAX_DOTS) {
      return { drawn: 'none', items: 0 };
    }

    context.save();
    context.translate(grid.origin.x, grid.origin.y);
    context.rotate(grid.rotation);
    const alpha = context.globalAlpha;
    const radius = (config.lineWidth * 1.2) / zoom;

    for (let q = q0; q <= q1; q += 1) {
      for (let r = r0; r <= r1; r += 1) {
        const isMajor =
          major !== undefined &&
          (majorOnly ||
            (((q % major) + major) % major === 0 && ((r % major) + major) % major === 0));
        context.fillStyle = isMajor ? (config.majorColor ?? config.color) : config.color;
        context.globalAlpha = isMajor || major === undefined ? alpha : alpha * MINOR_ALPHA;
        const size = isMajor ? radius * 1.6 : radius;
        context.fillRect(q * step - size, r * step - size, size * 2, size * 2);
      }
    }

    context.restore();
    return { drawn: majorOnly ? 'major' : 'all', items: count };
  }

  const lines = q1 - q0 + 1 + (r1 - r0 + 1);

  if (lines > MAX_LINES) {
    return { drawn: 'none', items: 0 };
  }

  context.save();
  context.translate(grid.origin.x, grid.origin.y);
  context.rotate(grid.rotation);
  const minor = new Path2D();
  const majors = new Path2D();
  const isMajorIndex = (index: number) =>
    major !== undefined && (majorOnly || ((index % major) + major) % major === 0);

  for (let q = q0; q <= q1; q += 1) {
    const path = isMajorIndex(q) ? majors : minor;
    path.moveTo(q * step, r0 * step);
    path.lineTo(q * step, r1 * step);
  }

  for (let r = r0; r <= r1; r += 1) {
    const path = isMajorIndex(r) ? majors : minor;
    path.moveTo(q0 * step, r * step);
    path.lineTo(q1 * step, r * step);
  }

  context.lineWidth = config.lineWidth / zoom;
  context.strokeStyle = config.color;

  const alpha = context.globalAlpha;

  if (!majorOnly) {
    if (major !== undefined) {
      context.globalAlpha = alpha * MINOR_ALPHA;
    }

    const dashes = Math.max(1, Math.round(pixels / MINOR_DASH_PIXELS));
    const period = step / dashes;
    context.setLineDash([period / 2, period / 2]);
    context.lineDashOffset = -period / 4;
  }

  context.stroke(minor);
  context.setLineDash([]);
  context.lineDashOffset = 0;

  if (major !== undefined) {
    context.globalAlpha = alpha;
    context.strokeStyle = config.majorColor ?? config.color;
    context.lineWidth = config.lineWidth / zoom;
    context.stroke(majors);
  }

  context.restore();
  return { drawn: majorOnly ? 'major' : 'all', items: lines };
}

function drawHex(
  context: CanvasRenderingContext2D,
  grid: GridGeometry,
  config: GridConfig,
  visible: Box,
  zoom: number,
): GridDrawStats {
  if (cellSpacing(grid) * zoom < MIN_CELL_PIXELS) {
    return { drawn: 'none', items: 0 };
  }

  const cells = cellsInBox(grid, visible, MAX_HEX_CELLS + 1);

  if (cells.length > MAX_HEX_CELLS) {
    return { drawn: 'none', items: 0 };
  }

  const path = new Path2D();

  for (const cell of cells) {
    const vertices = cellVertices(grid, cell);
    const first = vertices[0];

    if (first === undefined) {
      continue;
    }

    path.moveTo(first.x, first.y);

    for (let index = 1; index <= 3; index += 1) {
      const vertex = vertices[index] as { x: number; y: number };
      path.lineTo(vertex.x, vertex.y);
    }
  }

  context.lineWidth = config.lineWidth / zoom;
  context.strokeStyle = config.color;
  context.stroke(path);
  return { drawn: 'all', items: cells.length };
}

/** Draws the document grid in world space (the context carries the camera transform). */
export function drawGrid(
  context: CanvasRenderingContext2D,
  config: GridConfig,
  visible: Box,
  zoom: number,
): GridDrawStats {
  if (config.type === 'none' || config.opacity <= 0) {
    return { drawn: 'none', items: 0 };
  }

  const grid: GridGeometry = {
    type: config.type,
    size: config.size,
    origin: config.origin,
    rotation: config.rotation,
  };
  context.save();
  context.globalAlpha *= config.opacity;
  context.lineCap = 'butt';

  try {
    return isHexGrid(grid)
      ? drawHex(context, grid, config, visible, zoom)
      : drawSquare(context, grid, config, visible, zoom);
  } finally {
    context.restore();
  }
}
