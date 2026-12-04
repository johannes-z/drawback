# Custom Canvas and HTML renderers

`@drawback/canvas` renders public core editor state. Element definitions describe document data and geometry; renderers describe browser presentation. Register a renderer when mounting a view or later through its renderer registry.

```ts
import { createEditor, defineElement, type ElementRecord } from '@drawback/core';
import { defineRenderer, mountCanvas } from '@drawback/canvas';
import { object, string } from 'valibot';

declare module '@drawback/core' {
  interface ElementTypes {
    'example.card': { readonly title: string };
  }
}

const card = defineElement({
  type: 'example.card',
  version: 1,
  schema: object({ title: string() }),
  defaults: () => ({ title: 'Untitled' }),
  geometry: {
    shape: (element) => ({
      kind: 'rect',
      x: 0,
      y: 0,
      width: element.w,
      height: element.h,
      cornerRadius: 8,
    }),
  },
});

type CardRecord = ElementRecord<'example.card', { readonly title: string }>;
const cardRenderer = defineRenderer<CardRecord>('example.card', {
  draw(context, _element, renderContext) {
    context.fillStyle = renderContext.style.fillColor;
    context.strokeStyle = renderContext.style.strokeColor;
    context.fill(renderContext.geometry.path);
    context.stroke(renderContext.geometry.path);
  },
});

const editor = createEditor({ elements: [card] });
const host = document.querySelector('#canvas');
if (!(host instanceof HTMLElement)) throw new Error('Canvas host not found.');
const view = mountCanvas(editor, host, { renderers: [cardRenderer] });
```

`draw` receives a `CanvasRenderingContext2D`, the immutable element record, and a `RenderContext`. The view has already applied the element and viewport transforms, layer/element opacity, and pixel ratio. Draw in local coordinates; `renderContext.geometry` contains the definition's local `shape` and cached `Path2D`. `renderContext.style` is the tolerant result of `resolveStyle`; `renderContext.runtime` is the current local runtime value.

In crowded scenes the view repaints only the areas of changed elements, and everything once the editor is quiet. If `draw` depends on other elements or outside state, call `view.invalidate()` when those change. Keep drawing within 100 screen pixels of the element's bounds.

`renderContext.editor` is a read-only rendering context with document revision, element lookup/bounds/runtime, layer queries, and viewport APIs. Use it for reading current state, not for mutating persistent document data during rendering.

## Optional HTML view

An HTML renderer may be registered alongside `draw`:

```ts
const cardRendererWithView = defineRenderer<CardRecord>('example.card', {
  draw(context, _element, renderContext) {
    context.fill(renderContext.geometry.path);
    context.stroke(renderContext.geometry.path);
  },
  html: {
    interactive: 'always',
    minZoom: 0.4,
    mount(host, element, renderContext) {
      const button = host.ownerDocument.createElement('button');
      button.textContent = element.props.title;
      host.append(button);
      return {
        update(nextElement) {
          button.textContent = nextElement.props.title;
        },
        unmount() {
          button.remove();
        },
      };
    },
  },
});
```

The view mounts HTML wrappers only for visible elements (plus a small culling margin) and above `minZoom`. `keepMounted` opts out of zoom/culling unmounts. `interactive` defaults to `never`; `always` enables pointer events on the wrapper. HTML views stack with canvas elements in render order: a canvas element that overlaps an HTML view below it is drawn on a separate scene canvas above that view (`mountCanvas({ htmlBands })` caps the canvases, default 8; `1` keeps every HTML view above the scene). HTML views always paint below the overlay canvas, are clipped by their frame, and are not included in export. Keep the required canvas `draw` fallback even when an HTML view is present.

Elements smaller than `mountCanvas({ detailThreshold })` screen pixels (default 2) are drawn as a box in their stroke color without calling the renderer; pass `0` to always render. Renderers can also come from plugins (`plugin.canvas`, see the [plugins guide](./plugins.md)).

Use the returned handle's `update` method to refresh DOM when the element or render context changes, and remove listeners/resources in `unmount`. The view calls `unmount` when a view is culled, the element is deleted, its renderer changes, or the canvas view is disposed.

## Registry and lifecycle

```ts
view.renderers.register(cardRendererWithView, { replace: true });
view.renderers.unregister('example.card');
view.invalidate();
view.dispose();
```

HTML views support `interactive: 'never' | 'always' | 'when-selected'`. Pointer events inside interactive views are not dispatched to the editor, so controls behave like normal DOM; `'when-selected'` keeps the canvas in charge until the element is selected.

The overlay canvas draws selection chrome through `mountCanvas(editor, container, { selectionRenderer })`. The default renderer draws outlines, screen-constant handles and the marquee from `editor.selection.outline/outlines/handles` and `editor.interactions.marquee`, in Excalidraw's style: the outline sits `selection.options().padding` screen pixels (default 4) outside the shapes, corners get small rounded knobs, and side resize handles (those with a `span`) are not drawn because they resize from anywhere along their side. Pass a custom `{ draw(context, model) }` to restyle it, or `null` to draw nothing (for hosts with their own chrome). The scene draws effective records, so interaction previews and transient creations appear without document changes.

The view culls elements by their visual bounds (`intersecting(..., { test: 'bounds' })`), so drawing outside the geometric shape is safe when the definition declares `visualPadding`. Geometry callbacks that throw or return non-finite bounds are reported with context `geometry:<type>` and fall back to the element box. The default fallback renderer draws an outline and type label for unknown or unrendered elements. Renderer exceptions are reported through the editor error event and fall back for that element. `dispose()` removes the browser view's DOM and listeners but leaves the editor document, viewport, and runtime state available for remounting. The layer stack and navigation lifecycle are described in [ADR 0002](../adr/0002-m2-view-architecture.md).
