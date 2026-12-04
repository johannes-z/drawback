import {
  isLinearElement,
  linearWorldPoints,
  type AnyEditor,
  type ViewportState,
} from '@drawback/core';
import type { OverlayRenderContext, OverlayRenderer } from '../overlays/overlay-renderers.js';
import type { MountCanvasOptions } from '../renderer.js';
import { defaultSelectionRenderer } from '../selection-renderer.js';
import { toWorld, type Display } from './display.js';
import type { LinkBadges } from './link-badges.js';

const OVERLAY_BANDS = ['below-selection', 'selection', 'above', 'top'] as const;

export interface OverlayPainterDependencies {
  readonly editor: AnyEditor;
  readonly display: Display;
  readonly context: CanvasRenderingContext2D;
  readonly renderers: ReadonlyMap<string, OverlayRenderer>;
  readonly selectionRenderer: MountCanvasOptions['selectionRenderer'];
  readonly linkBadges: LinkBadges;
  reportError(error: unknown, context: string): void;
}

/**
 * Paints everything above the scene: selection, link badges and overlays. The returned function
 * says whether an overlay is animated and needs another frame.
 */
export function createOverlayPainter(deps: OverlayPainterDependencies): () => boolean {
  const { editor, display, context, linkBadges, renderers: overlayRenderers, reportError } = deps;
  const reportedOverlayKinds = new Set<string>();

  /** A single straight line: its point handles show the selection, unless it can't be edited. */
  const isStraightSelection = (): boolean => {
    const [id, ...others] = editor.selection.get();
    const element =
      id === undefined || others.length > 0 ? undefined : editor.interactions.effective(id);
    return (
      element !== undefined &&
      isLinearElement(element) &&
      linearWorldPoints(element).length === 2 &&
      editor.selection.handles().length > 0
    );
  };

  const renderSelection = (camera: ViewportState): void => {
    const selectionRenderer = deps.selectionRenderer ?? defaultSelectionRenderer;

    if (deps.selectionRenderer === null) {
      return;
    }

    const showSelection = editor.tools.activeDefinition().selection === true;

    try {
      const interacting = editor.interactions.active() !== undefined;
      selectionRenderer.draw(context, {
        outline: isStraightSelection() ? undefined : editor.selection.outline(),
        outlines: editor.selection.outlines(),
        // Only computed when drawn: they are hidden during gestures and costly for many elements.
        get handles() {
          return showSelection ? editor.selection.handles() : [];
        },
        hoveredHandle: editor.input.hoveredHandle(),
        marquee: editor.interactions.marquee(),
        handleSize: editor.selection.options().handleSize,
        padding: editor.selection.options().padding,
        interacting,
        viewport: camera,
      });
    } catch (error) {
      reportError(error, 'render:selection');
    }
  };

  const paint = (): boolean => {
    context.setTransform(display.pixelRatio, 0, 0, display.pixelRatio, 0, 0);
    context.clearRect(0, 0, display.width, display.height);
    const camera = editor.viewport.get();
    const renderContext: OverlayRenderContext = {
      editor,
      viewport: camera,
      pixelRatio: display.pixelRatio,
      now: editor.overlays.now(),
    };
    const overlays = [...editor.overlays.list()].sort(
      (left, right) => left.sequence - right.sequence,
    );
    let animated = false;

    for (const band of OVERLAY_BANDS) {
      context.save();
      toWorld(context, camera);

      if (band === 'selection') {
        renderSelection(camera);
      }

      context.restore();

      // Badges sit with the selection chrome, below presence cursors and lasers ('above'/'top').
      if (band === 'selection') {
        linkBadges.draw(context, camera);
      }

      for (const overlay of overlays) {
        if (overlay.band !== band) {
          continue;
        }

        const renderer = overlayRenderers.get(overlay.kind);

        if (renderer === undefined) {
          if (!reportedOverlayKinds.has(overlay.kind)) {
            reportedOverlayKinds.add(overlay.kind);
            reportError(
              new Error(`No overlay renderer for "${overlay.kind}".`),
              `render:overlay:${overlay.kind}`,
            );
          }

          continue;
        }

        context.save();

        if (overlay.space === 'world') {
          toWorld(context, camera);
        }

        try {
          renderer.draw(context, overlay, renderContext);
          animated ||= renderer.animated?.(overlay, renderContext) === true;
        } catch (error) {
          reportError(error, `render:overlay:${overlay.kind}`);
        } finally {
          context.restore();
        }
      }
    }

    linkBadges.drawTooltip(context, display.width);
    return animated;
  };

  return paint;
}
