import {
  defineRenderer,
  type CanvasRenderer,
  type HtmlRenderer,
  type HtmlViewHandle,
  type MinimapRenderInfo,
  type RenderContext,
} from '@drawback/canvas';
import type { ElementRecord } from '@drawback/core';
import type { ComponentType, ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { findPortalRegistry, type PortalRegistry } from './portals.js';

export interface ReactViewProps<Record extends ElementRecord = ElementRecord> {
  readonly element: Record;
  readonly renderContext: RenderContext;
}

export interface ReactHtmlViewOptions {
  readonly interactive?: HtmlRenderer['interactive'];
  readonly minZoom?: number;
  readonly keepMounted?: boolean;
}

export interface ReactRendererDefinition<
  Record extends ElementRecord = ElementRecord,
> extends ReactHtmlViewOptions {
  /** Canvas drawing, still used for export, the minimap and thumbnails. */
  draw(context: CanvasRenderingContext2D, element: Record, renderContext: RenderContext): void;
  /** React component shown as the element's HTML view. */
  readonly view: ComponentType<ReactViewProps<Record>>;
  exportSvg?(element: Record, renderContext: RenderContext): string;
  minimap?(context: CanvasRenderingContext2D, element: Record, info: MinimapRenderInfo): void;
}

/**
 * HTML view backed by a React component. Inside an `<EditorView>` the component renders as a
 * portal of the provider tree, so host context reaches it; elsewhere it gets its own root.
 */
export function reactHtmlView<Record extends ElementRecord = ElementRecord>(
  View: ComponentType<ReactViewProps<Record>>,
  options: ReactHtmlViewOptions = {},
): HtmlRenderer<Record> {
  return {
    mount(host, element, renderContext): HtmlViewHandle<Record> {
      const key = {};
      let current = { element, renderContext };
      let registry: PortalRegistry | undefined;
      let root: Root | undefined;
      let disposed = false;
      let resolved = false;
      const node = (): ReactNode => (
        <View
          element={current.element}
          renderContext={current.renderContext}
        />
      );
      const render = (): void => {
        if (registry !== undefined) {
          registry.set(key, host, node());
        } else {
          root?.render(node());
        }
      };

      queueMicrotask(() => {
        if (disposed) {
          return;
        }

        resolved = true;
        registry = findPortalRegistry(host);

        if (registry === undefined) {
          root = createRoot(host);
        }

        render();
      });

      return {
        update(nextElement, nextContext) {
          current = { element: nextElement, renderContext: nextContext };

          if (resolved) {
            render();
          }
        },
        unmount() {
          disposed = true;
          registry?.delete(key);
          const owned = root;

          if (owned !== undefined) {
            queueMicrotask(() => owned.unmount());
          }
        },
      };
    },
    ...(options.interactive === undefined ? {} : { interactive: options.interactive }),
    ...(options.minZoom === undefined ? {} : { minZoom: options.minZoom }),
    ...(options.keepMounted === undefined ? {} : { keepMounted: options.keepMounted }),
  };
}

/** `defineRenderer` with a React component as the HTML view. */
export function defineReactRenderer<Record extends ElementRecord = ElementRecord>(
  type: string,
  definition: ReactRendererDefinition<Record>,
): CanvasRenderer {
  const { view, interactive, minZoom, keepMounted, draw, exportSvg, minimap } = definition;
  return defineRenderer<Record>(type, {
    draw,
    html: reactHtmlView(view, {
      ...(interactive === undefined ? {} : { interactive }),
      ...(minZoom === undefined ? {} : { minZoom }),
      ...(keepMounted === undefined ? {} : { keepMounted }),
    }),
    ...(exportSvg === undefined ? {} : { exportSvg }),
    ...(minimap === undefined ? {} : { minimap }),
  });
}
