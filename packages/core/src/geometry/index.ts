export {
  boxArea,
  boxContains,
  boxContainsPoint,
  boxCorners,
  boxFromPoints,
  boxIntersects,
  boxUnion,
  boxesEqual,
  expandBox,
  transformBox,
} from './boxes.js';
export {
  applyMatrix,
  elementMatrix,
  IDENTITY_MATRIX,
  invertMatrix,
  multiplyMatrix,
  rotationMatrix,
  scaleMatrix,
  translationMatrix,
  viewportMatrix,
} from './matrix.js';
export {
  containedInBox,
  containsPoint,
  distanceToOutline,
  flattenPath,
  intersectsBox,
  shapeBounds,
  shapeSubpaths,
} from './shapes.js';
export {
  catmullRomSegments,
  closestPointOnOutline,
  distanceToPolyline,
  polylineSegments,
  projectOnPolyline,
  rayOutlineIntersections,
  roundedPolygonSegments,
  type Projection,
} from './curves.js';
export { simplifyPoints } from './simplify.js';
export type { BoundsKind, Box, Matrix2D, PathSegment, PathSubpath, Point, Shape } from './types.js';
