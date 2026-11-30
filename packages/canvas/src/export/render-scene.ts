import {
  applyMatrix,
  expandBox,
  isFrame,
  type AnyEditor,
  type ElementGeometryResult,
  type ElementId,
  type ElementRecord,
} from '@drawback/core';
import {
  drawFallback,
  type CanvasRenderer,
  type FallbackRenderer,
  type RenderContext,
  type RenderEditor,
} from '../renderer.js';
import { drawTextLayout } from '../renderers/text.js';

const LABEL_GAP = 4;

/** The read-only editor surface renderers see; `still` hides editing and cropping state. */
export function createRenderEditor(editor: AnyEditor, still = false): RenderEditor {
  return {
    document: {
      get revision() {
        return editor.document.revision;
      },
    },
    elements: {
      get: (id) => editor.elements.get(id),
      bounds: (id, kind) => editor.elements.bounds(id, kind),
      runtime: editor.elements.runtime,
    },
    layers: editor.layers,
    viewport: editor.viewport,
    text: still
      ? { layoutOf: (element) => editor.text.layoutOf(element), editing: () => undefined }
      : editor.text,
    fonts: editor.fonts,
    images: still ? { cropping: () => undefined } : editor.images,
    frames: still
      ? { showNames: false, editingName: () => undefined }
      : { showNames: true, editingName: () => editor.frames.editingName() },
  };
}

/** The frame that clips `element`, if it belongs to one that exists. */
export function frameOfElement(
  editor: AnyEditor,
  element: ElementRecord,
  lookup: (id: ElementId) => ElementRecord | undefined = (id) => editor.elements.get(id),
): ElementRecord | undefined {
  if (element.frameId === undefined) {
    return undefined;
  }

  const frame = lookup(element.frameId);
  return frame !== undefined && isFrame(frame) ? frame : undefined;
}

/** Restricts later drawing to `frame`'s box; the caller saves and restores the context. */
export function clipToFrame(
  context: CanvasRenderingContext2D,
  editor: AnyEditor,
  frame: ElementRecord,
): void {
  const matrix = editor.elements.geometryFor(frame).matrix;
  const previous = context.getTransform();
  context.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
  context.beginPath();
  context.rect(0, 0, frame.w, frame.h);
  context.clip();
  context.setTransform(previous);
}

export interface DrawElementDependencies {
  readonly editor: AnyEditor;
  readonly renderers: ReadonlyMap<string, CanvasRenderer>;
  readonly renderContext: (
    element: ElementRecord,
    geometry: ElementGeometryResult,
  ) => RenderContext | undefined;
  readonly fallbackRenderer?: FallbackRenderer | undefined;
  readonly reportError: (error: unknown, context: string) => void;
  readonly requestFont?: (family: string) => void;
  /** Extra opacity factor (e.g. elements marked for erasing). */
  readonly opacity?: (element: ElementRecord) => number;
  /** The frame clipping an element (default: its committed frame); `null` disables clipping. */
  readonly frameOf?: ((element: ElementRecord) => ElementRecord | undefined) | null;
}

/**
 * Draws one element in world space (the context carries the camera or export transform):
 * the renderer, its box label, and a horizontal connector label with a gap in the line.
 * Shared by the live view and image export so both draw identically.
 */
export function drawElement(
  context: CanvasRenderingContext2D,
  element: ElementRecord,
  dependencies: DrawElementDependencies,
): boolean {
  const { editor } = dependencies;
  const geometry = editor.elements.geometryFor(element);
  const layerState = editor.layers.effective(element.layerId);

  if (geometry === undefined || layerState.hidden) {
    return false;
  }

  const renderer = dependencies.renderers.get(element.type);
  const transform = geometry.matrix;
  const opacity = layerState.opacity * element.opacity * (dependencies.opacity?.(element) ?? 1);
  const frame =
    dependencies.frameOf === null
      ? undefined
      : (dependencies.frameOf ?? ((record) => frameOfElement(editor, record)))(element);

  if (frame !== undefined) {
    // Covers the element and its connector label; lifted before returning.
    context.save();
    clipToFrame(context, editor, frame);
  }

  context.save();
  context.transform(transform.a, transform.b, transform.c, transform.d, transform.e, transform.f);
  context.globalAlpha *= opacity;
  let pathLabel: RenderContext | undefined;

  try {
    const renderContext = dependencies.renderContext(element, geometry);
    const text = renderContext?.text;

    if (text !== undefined) {
      dependencies.requestFont?.(text.font.family);
    }

    if (text?.placement === 'path' && text.text !== '' && renderContext !== undefined) {
      pathLabel = renderContext;
      const gap = expandBox(text.box, LABEL_GAP);
      context.beginPath();
      context.rect(-1e7, -1e7, 2e7, 2e7);
      context.rect(gap.minX, gap.minY, gap.maxX - gap.minX, gap.maxY - gap.minY);
      context.clip('evenodd');
    }

    if (renderer === undefined || renderContext === undefined) {
      if (dependencies.fallbackRenderer !== undefined && renderContext !== undefined) {
        dependencies.fallbackRenderer.draw(context, element, renderContext);
      } else {
        drawFallback(context, element);
      }
    } else {
      renderer.draw(context, element, renderContext);
    }

    if (
      text !== undefined &&
      text.target === 'label' &&
      text.placement === 'box' &&
      !renderContext?.editingText
    ) {
      drawTextLayout(context, text, element);
    }
  } catch (error) {
    dependencies.reportError(error, `render:${element.type}`);
    drawFallback(context, element);
  } finally {
    context.restore();
  }

  if (pathLabel?.text !== undefined && !pathLabel.editingText) {
    const label = pathLabel.text;
    const center = applyMatrix(transform, {
      x: (label.box.minX + label.box.maxX) / 2,
      y: (label.box.minY + label.box.maxY) / 2,
    });
    const width = label.box.maxX - label.box.minX;
    const height = label.box.maxY - label.box.minY;
    context.save();
    context.globalAlpha *= opacity;
    context.translate(
      center.x - width / 2 - label.box.minX,
      center.y - height / 2 - label.box.minY,
    );
    drawTextLayout(context, label);
    context.restore();
  }

  if (frame !== undefined) {
    context.restore();
  }

  return true;
}
