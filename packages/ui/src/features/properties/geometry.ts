import type { AnyEditor, ElementRecord, TransformOptions } from '@drawback/core';

/** History options for one change; a drag passes the same `mergeKey` for each step. */
export type GeometryChangeOptions = Pick<TransformOptions, 'history' | 'mergeKey'>;

export type GeometryField = 'x' | 'y' | 'w' | 'h' | 'angle';

/** Position and size of the selection: one element's own box, or the union of several. */
export interface Geometry {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Degrees in [0, 360); only for a single element. */
  readonly angle?: number;
  /** Fields every selected element allows changing (not locked, capability and permission). */
  readonly editable: ReadonlySet<GeometryField>;
}

const FULL_TURN = 360;

function toDegrees(radians: number): number {
  const degrees = ((radians * 180) / Math.PI) % FULL_TURN;
  return degrees < 0 ? degrees + FULL_TURN : degrees;
}

function allEligible(
  editor: AnyEditor,
  elements: readonly ElementRecord[],
  capability: 'move' | 'resize' | 'rotate',
): boolean {
  return (
    editor.transform.eligible(
      elements.map((element) => element.id),
      capability,
    ).length === elements.length
  );
}

function unionBox(editor: AnyEditor, elements: readonly ElementRecord[]) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const element of elements) {
    const box = editor.elements.boundsFor(element, 'geometric');
    minX = Math.min(minX, box.minX);
    minY = Math.min(minY, box.minY);
    maxX = Math.max(maxX, box.maxX);
    maxY = Math.max(maxY, box.maxY);
  }

  return { minX, minY, maxX, maxY };
}

export function geometryOf(
  editor: AnyEditor,
  elements: readonly ElementRecord[],
): Geometry | undefined {
  const [first] = elements;

  if (first === undefined) {
    return undefined;
  }

  const editable = new Set<GeometryField>();

  if (allEligible(editor, elements, 'move')) {
    editable.add('x').add('y');
  }

  if (allEligible(editor, elements, 'resize')) {
    editable.add('w').add('h');
  }

  if (elements.length === 1) {
    if (allEligible(editor, elements, 'rotate')) {
      editable.add('angle');
    }

    return {
      x: first.x,
      y: first.y,
      w: first.w,
      h: first.h,
      angle: toDegrees(first.rotation),
      editable,
    };
  }

  const box = unionBox(editor, elements);
  return {
    x: box.minX,
    y: box.minY,
    w: box.maxX - box.minX,
    h: box.maxY - box.minY,
    editable,
  };
}

const LABELS: Readonly<Record<GeometryField, string>> = {
  x: 'Move',
  y: 'Move',
  w: 'Resize',
  h: 'Resize',
  angle: 'Rotate',
};

/**
 * Sets one field through the transform API, so bindings, text and permissions behave as for
 * pointer edits. A single element keeps its opposite edge in place (rotation included); several
 * scale together from the top-left corner of their bounds, keeping their aspect ratio.
 */
export function applyGeometry(
  editor: AnyEditor,
  elements: readonly ElementRecord[],
  field: GeometryField,
  value: number,
  options: GeometryChangeOptions = {},
): void {
  const current = geometryOf(editor, elements);

  if (current === undefined || !Number.isFinite(value) || !current.editable.has(field)) {
    return;
  }

  const ids = elements.map((element) => element.id);
  const transformOptions = { label: LABELS[field], ...options };

  if (field === 'x' || field === 'y') {
    const delta = value - current[field];

    if (delta !== 0) {
      editor.transform.move(
        ids,
        { x: field === 'x' ? delta : 0, y: field === 'y' ? delta : 0 },
        transformOptions,
      );
    }

    return;
  }

  if (field === 'angle') {
    const element = elements[0];

    if (element !== undefined && current.angle !== undefined && value !== current.angle) {
      editor.transform.rotate(ids, (value * Math.PI) / 180 - element.rotation, transformOptions);
    }

    return;
  }

  if (value <= 0 || value === current[field]) {
    return;
  }

  const single = elements.length === 1 ? elements[0] : undefined;

  if (single !== undefined) {
    // Drag the right (or bottom) handle to the new size, in the element's rotated frame.
    const center = { x: single.x + single.w / 2, y: single.y + single.h / 2 };
    const local =
      field === 'w' ? { x: value - single.w / 2, y: 0 } : { x: 0, y: value - single.h / 2 };
    const cos = Math.cos(single.rotation);
    const sin = Math.sin(single.rotation);
    editor.transform.resize(
      ids,
      {
        handle: field === 'w' ? 'e' : 's',
        to: {
          x: center.x + local.x * cos - local.y * sin,
          y: center.y + local.x * sin + local.y * cos,
        },
      },
      transformOptions,
    );
    return;
  }

  const scale = value / Math.max(current[field], 1e-9);
  editor.transform.resize(
    ids,
    {
      bounds: {
        minX: current.x,
        minY: current.y,
        maxX: current.x + current.w * scale,
        maxY: current.y + current.h * scale,
      },
    },
    transformOptions,
  );
}
