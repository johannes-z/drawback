import RBush from 'rbush';
import type { ElementId } from '../model/ids.js';
import type { Box } from '../geometry/types.js';

interface SpatialEntry extends Box {
  readonly id: ElementId;
}

export class SpatialIndex {
  readonly #tree = new RBush<SpatialEntry>();
  readonly #entries = new Map<ElementId, SpatialEntry>();

  clear(): void {
    this.#tree.clear();
    this.#entries.clear();
  }

  rebuild(items: Iterable<readonly [ElementId, Box | undefined]>): void {
    this.clear();
    const entries: SpatialEntry[] = [];

    for (const [id, bounds] of items) {
      if (bounds === undefined) {
        continue;
      }

      const entry: SpatialEntry = { ...bounds, id };
      this.#entries.set(id, entry);
      entries.push(entry);
    }

    this.#tree.load(entries);
  }

  set(id: ElementId, bounds: Box | undefined): void {
    const previous = this.#entries.get(id);

    if (
      previous !== undefined &&
      bounds !== undefined &&
      previous.minX === bounds.minX &&
      previous.minY === bounds.minY &&
      previous.maxX === bounds.maxX &&
      previous.maxY === bounds.maxY
    ) {
      return;
    }

    if (previous !== undefined) {
      this.#tree.remove(previous);
      this.#entries.delete(id);
    }

    if (bounds === undefined) {
      return;
    }

    const entry: SpatialEntry = { ...bounds, id };
    this.#entries.set(id, entry);
    this.#tree.insert(entry);
  }

  search(bounds: Box): readonly ElementId[] {
    return this.#tree.search(bounds).map((entry) => entry.id);
  }
}
