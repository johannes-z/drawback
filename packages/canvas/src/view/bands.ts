import { boxIntersects, type Box, type ElementId, type ElementRecord } from '@drawback/core';

/** Stacking of one frame: which scene canvas draws each element and the z-index of each layer. */
export interface BandPlan {
  /** Scene canvas per element; elements not listed draw on canvas 0. */
  readonly canvasBand: ReadonlyMap<ElementId, number>;
  readonly canvasZ: readonly number[];
  readonly htmlZ: ReadonlyMap<ElementId, number>;
  /** z-index for HTML views outside the plan (kept mounted off screen). */
  readonly nextZ: number;
  /** Changes whenever the stacking changes; equal keys mean equal plans. */
  readonly key: string;
}

export const SINGLE_BAND: BandPlan = {
  canvasBand: new Map(),
  canvasZ: [1],
  htmlZ: new Map(),
  nextZ: 2,
  key: '',
};

export interface BandPlanInput {
  /** Whether the element mounts an HTML view at the current zoom. */
  isHtml(element: ElementRecord): boolean;
  boundsOf(element: ElementRecord): Box;
  /** Most scene canvases to use (at least 1). */
  readonly maximumBands: number;
  /** Element drawn right over the grid: it starts a band above every earlier HTML view. */
  readonly aboveGrid?: ElementId | undefined;
}

/** Splits render order into canvas bands, starting a new band above overlapped HTML views. */
export function planHtmlBands(elements: readonly ElementRecord[], input: BandPlanInput): BandPlan {
  const canvasBand = new Map<ElementId, number>();
  const htmlZ = new Map<ElementId, number>();
  const canvasZ = [1];
  const keyParts: string[] = [];
  let band = 0;
  let z = 1;
  let viewsAbove: Box[] = [];

  for (const element of elements) {
    const html = input.isHtml(element);

    if (viewsAbove.length > 0 && band < input.maximumBands - 1) {
      const bounds = input.boundsOf(element);

      if (
        element.id === input.aboveGrid ||
        viewsAbove.some((view) => boxIntersects(view, bounds))
      ) {
        band += 1;
        z += 1;
        canvasZ.push(z);
        viewsAbove = [];
        keyParts.push(`|${element.id}`);
      }
    }

    if (band > 0) {
      canvasBand.set(element.id, band);
    }

    if (html) {
      z += 1;
      htmlZ.set(element.id, z);
      viewsAbove.push(input.boundsOf(element));
      keyParts.push(element.id);
    }
  }

  return { canvasBand, canvasZ, htmlZ, nextZ: z + 1, key: keyParts.join(',') };
}
