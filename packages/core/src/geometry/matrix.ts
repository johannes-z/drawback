import { ValidationError } from '../errors.js';
import type { ElementRecord } from '../model/types.js';
import type { Matrix2D, Point } from './types.js';

export const IDENTITY_MATRIX: Matrix2D = Object.freeze({
  a: 1,
  b: 0,
  c: 0,
  d: 1,
  e: 0,
  f: 0,
});

export function applyMatrix(matrix: Matrix2D, point: Point): Point {
  return {
    x: matrix.a * point.x + matrix.c * point.y + matrix.e,
    y: matrix.b * point.x + matrix.d * point.y + matrix.f,
  };
}

export function multiplyMatrix(left: Matrix2D, right: Matrix2D): Matrix2D {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
    e: left.a * right.e + left.c * right.f + left.e,
    f: left.b * right.e + left.d * right.f + left.f,
  };
}

export function invertMatrix(matrix: Matrix2D): Matrix2D {
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c;

  if (!Number.isFinite(determinant) || determinant === 0) {
    throw new ValidationError('Cannot invert a singular matrix.');
  }

  const inverseDeterminant = 1 / determinant;

  return {
    a: matrix.d * inverseDeterminant,
    b: -matrix.b * inverseDeterminant,
    c: -matrix.c * inverseDeterminant,
    d: matrix.a * inverseDeterminant,
    e: (matrix.c * matrix.f - matrix.d * matrix.e) * inverseDeterminant,
    f: (matrix.b * matrix.e - matrix.a * matrix.f) * inverseDeterminant,
  };
}

export function translationMatrix(x: number, y: number): Matrix2D {
  return { a: 1, b: 0, c: 0, d: 1, e: x, f: y };
}

export function scaleMatrix(x: number, y: number): Matrix2D {
  return { a: x, b: 0, c: 0, d: y, e: 0, f: 0 };
}

export function rotationMatrix(radians: number): Matrix2D {
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return { a: cosine, b: sine, c: -sine, d: cosine, e: 0, f: 0 };
}

export function elementMatrix(element: ElementRecord): Matrix2D {
  const centerX = element.w / 2;
  const centerY = element.h / 2;
  const flip = scaleMatrix(element.flipX ? -1 : 1, element.flipY ? -1 : 1);
  const flipAroundCenter = multiplyMatrix(
    translationMatrix(centerX, centerY),
    multiplyMatrix(flip, translationMatrix(-centerX, -centerY)),
  );
  const rotateAroundCenter = multiplyMatrix(
    translationMatrix(centerX, centerY),
    multiplyMatrix(rotationMatrix(element.rotation), translationMatrix(-centerX, -centerY)),
  );
  const localToWorld = multiplyMatrix(rotateAroundCenter, flipAroundCenter);

  return multiplyMatrix(translationMatrix(element.x, element.y), localToWorld);
}

export function viewportMatrix(viewport: {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}): Matrix2D {
  return {
    a: viewport.zoom,
    b: 0,
    c: 0,
    d: viewport.zoom,
    e: -viewport.x * viewport.zoom,
    f: -viewport.y * viewport.zoom,
  };
}
