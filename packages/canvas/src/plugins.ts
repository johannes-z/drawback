import type { CanvasRenderer } from './renderer.js';
import type { OverlayRenderer } from './overlays/overlay-renderers.js';

/** What a plugin adds to canvas views: element and overlay renderers. */
export interface CanvasPluginFacet {
  readonly renderers?: readonly CanvasRenderer[];
  readonly overlayRenderers?: readonly OverlayRenderer[];
}

declare module '@drawback/core' {
  interface PluginFacets {
    /** Installed by every canvas view of an editor with this plugin. */
    readonly canvas: CanvasPluginFacet;
  }
}
