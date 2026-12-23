import type { ElementRecord, LayerId } from '@drawback/core';

export interface GridLayering {
  /** Call before drawing each element, in render order. */
  before(element: ElementRecord): void;
  /** Call after the last element. */
  end(): void;
}

/**
 * Draws the grid once between elements in render order: right under the first element whose
 * layer is not in `below`, or after the last element. `below` is `undefined` when there is no grid.
 */
export function layerGrid(
  below: ReadonlySet<LayerId> | undefined,
  draw: (above: ElementRecord | undefined) => void,
): GridLayering {
  let pending = below !== undefined;
  const flush = (above: ElementRecord | undefined): void => {
    if (pending) {
      pending = false;
      draw(above);
    }
  };
  return {
    before: (element) => {
      if (below?.has(element.layerId) === false) {
        flush(element);
      }
    },
    end: () => flush(undefined),
  };
}

/** The first element drawn over the grid, or `undefined` when the grid is drawn over all of them. */
export function firstAboveGrid(
  elements: readonly ElementRecord[],
  below: ReadonlySet<LayerId> | undefined,
): ElementRecord | undefined {
  return below === undefined ? undefined : elements.find((element) => !below.has(element.layerId));
}
