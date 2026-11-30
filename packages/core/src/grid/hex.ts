/** Axial hex coordinates (`q` column axis, `r` row axis). */
export interface Axial {
  readonly q: number;
  readonly r: number;
}

/** Cube hex coordinates with `q + r + s = 0`. */
export interface Cube {
  readonly q: number;
  readonly r: number;
  readonly s: number;
}

/** Offset layouts: `-r` shifts rows (pointy-top), `-q` shifts columns (flat-top). */
export type OffsetLayout = 'odd-r' | 'even-r' | 'odd-q' | 'even-q';

export interface Offset {
  readonly col: number;
  readonly row: number;
}

export const HEX_DIRECTIONS: readonly Axial[] = Object.freeze([
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
]);

function clean(value: number): number {
  return value === 0 ? 0 : value;
}

export function axialToCube(axial: Axial): Cube {
  return { q: axial.q, r: axial.r, s: clean(-axial.q - axial.r) };
}

export function cubeToAxial(cube: Cube): Axial {
  return { q: cube.q, r: cube.r };
}

/** Rounds fractional cube coordinates to the containing hex, keeping `q + r + s = 0`. */
export function cubeRound(cube: Cube): Cube {
  let q = Math.round(cube.q);
  let r = Math.round(cube.r);
  let s = Math.round(cube.s);
  const dq = Math.abs(q - cube.q);
  const dr = Math.abs(r - cube.r);
  const ds = Math.abs(s - cube.s);

  if (dq > dr && dq > ds) {
    q = -r - s;
  } else if (dr > ds) {
    r = -q - s;
  } else {
    s = -q - r;
  }

  return { q: clean(q), r: clean(r), s: clean(s) };
}

export function axialRound(axial: Axial): Axial {
  return cubeToAxial(cubeRound(axialToCube(axial)));
}

export function axialToOffset(axial: Axial, layout: OffsetLayout): Offset {
  const { q, r } = axial;

  switch (layout) {
    case 'odd-r':
      return { col: clean(q + (r - (r & 1)) / 2), row: r };
    case 'even-r':
      return { col: clean(q + (r + (r & 1)) / 2), row: r };
    case 'odd-q':
      return { col: q, row: clean(r + (q - (q & 1)) / 2) };
    case 'even-q':
      return { col: q, row: clean(r + (q + (q & 1)) / 2) };
  }
}

export function offsetToAxial(offset: Offset, layout: OffsetLayout): Axial {
  const { col, row } = offset;

  switch (layout) {
    case 'odd-r':
      return { q: clean(col - (row - (row & 1)) / 2), r: row };
    case 'even-r':
      return { q: clean(col - (row + (row & 1)) / 2), r: row };
    case 'odd-q':
      return { q: col, r: clean(row - (col - (col & 1)) / 2) };
    case 'even-q':
      return { q: col, r: clean(row - (col + (col & 1)) / 2) };
  }
}

/** Cube-space step count between two hexes (coordinate math, not a movement rule). */
export function cubeSteps(left: Axial, right: Axial): number {
  const a = axialToCube(left);
  const b = axialToCube(right);
  return (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.s - b.s)) / 2;
}
