export type { CanvasPluginFacet } from './plugins.js';
export { mountCanvas } from './view.js';
export {
  builtinRenderers,
  createPath2D,
  defineRenderer,
  drawStyledPath,
  type CanvasRenderer,
  type CanvasStats,
  type CanvasView,
  type FallbackRenderer,
  type HtmlRenderer,
  type HtmlViewHandle,
  type MountCanvasOptions,
  type RenderContext,
  type RenderEditor,
  type RendererDefinition,
  type RendererRegistryApi,
} from './renderer.js';
export { attachInput } from './input/dom-input.js';
export { detectPlatform } from '@drawback/core';
export {
  defaultSelectionRenderer,
  type SelectionRenderModel,
  type SelectionRenderer,
} from './selection-renderer.js';
export {
  bindingCandidateOverlayRenderer,
  builtinOverlayRenderers,
  cursorOverlayRenderer,
  defineOverlayRenderer,
  eraserTrailOverlayRenderer,
  highlightOverlayRenderer,
  laserOverlayRenderer,
  previewOutlineOverlayRenderer,
  remoteSelectionOverlayRenderer,
  remoteViewportOverlayRenderer,
  snapGuideOverlayRenderer,
  type OverlayRenderContext,
  type OverlayRenderer,
  type OverlayRendererDefinition,
} from './overlays/overlay-renderers.js';
export {
  applyStroke,
  builtinArrowheads,
  builtinFillPatterns,
  dashArray,
  defineArrowhead,
  defineFillPattern,
  fillPath,
  hatchLines,
  isFillableShape,
  paintShape,
  type ArrowheadDefinition,
  type ArrowheadRenderer,
  type FillPattern,
  type FillPatternDefinition,
  type PaintContext,
  type PaintResources,
} from './style/paint.js';
export { drawLinear, endTangent, shortenShape } from './renderers/linear.js';
export { drawFreedraw, freedrawOutline } from './renderers/freedraw.js';
export { drawText, drawTextLayout } from './renderers/text.js';
export { createCanvasMeasurer } from './text/measurer.js';
export { createFontFaceLoader } from './text/font-loader.js';
export { drawImageElement } from './renderers/image.js';
export {
  createImageCache,
  type DrawableImage,
  type ImageCache,
  type ImageCacheOptions,
} from './assets/image-cache.js';
export { attachImageTransfer, createFilePicker } from './input/transfer.js';
export type { RenderAssets, RenderImage } from './renderer.js';
export { drawGrid, type GridDrawStats } from './grid/grid-renderer.js';
export {
  attachClipboard,
  clipboardRepresentations,
  payloadTextFrom,
} from './clipboard/system-clipboard.js';
export {
  MAX_EXPORT_PIXELS,
  MAX_EXPORT_SIDE,
  exportImage,
  type ExportImageOptions,
  type ExportImageResult,
  type ExportWarning,
  type ExportWarningReason,
} from './export/export-image.js';
export {
  createRenderEditor,
  drawElement,
  type DrawElementDependencies,
} from './export/render-scene.js';
export {
  RecordingPath,
  SvgRecordingContext,
  UnsupportedSvgOperation,
  withRecordingPaths,
  type SvgImageSource,
} from './export/svg-context.js';
export {
  mountMinimap,
  type MinimapColors,
  type MinimapOptions,
  type MinimapView,
} from './minimap/minimap.js';
export type { CanvasContextMenuInfo, CanvasLiveOptions, MinimapRenderInfo } from './renderer.js';
