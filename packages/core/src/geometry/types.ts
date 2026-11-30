export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Box {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface Matrix2D {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

export type BoundsKind = 'geometric' | 'visual' | 'interaction' | 'selection';

export type PathSegment =
  | { readonly kind: 'move'; readonly to: Point }
  | { readonly kind: 'line'; readonly to: Point }
  | { readonly kind: 'quadratic'; readonly control: Point; readonly to: Point }
  | {
      readonly kind: 'cubic';
      readonly control1: Point;
      readonly control2: Point;
      readonly to: Point;
    }
  | { readonly kind: 'close' };

export type Shape =
  | {
      readonly kind: 'rect';
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly cornerRadius?: number;
    }
  | {
      readonly kind: 'ellipse';
      readonly cx: number;
      readonly cy: number;
      readonly rx: number;
      readonly ry: number;
    }
  | { readonly kind: 'polygon'; readonly points: readonly Point[] }
  | {
      readonly kind: 'polyline';
      readonly points: readonly Point[];
      readonly closed?: boolean;
    }
  | {
      readonly kind: 'path';
      readonly segments: readonly PathSegment[];
      readonly fillRule?: 'nonzero' | 'evenodd';
    }
  | { readonly kind: 'compound'; readonly shapes: readonly Shape[] };

export interface PathSubpath {
  readonly points: readonly Point[];
  readonly closed: boolean;
}
