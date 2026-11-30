import type { AssetId, ElementId } from '../model/ids.js';

/** Which elements reference which assets, in both directions. */
export class AssetReferenceIndex {
  readonly #byAsset = new Map<AssetId, Set<ElementId>>();
  readonly #byElement = new Map<ElementId, readonly AssetId[]>();

  /**
   * Replaces the assets `element` references. Returns the assets nobody references anymore
   * because of this change.
   */
  set(element: ElementId, assets: readonly AssetId[]): AssetId[] {
    const released: AssetId[] = [];

    for (const asset of this.#byElement.get(element) ?? []) {
      if (assets.includes(asset)) {
        continue;
      }

      const elements = this.#byAsset.get(asset);
      elements?.delete(element);

      if (elements !== undefined && elements.size === 0) {
        this.#byAsset.delete(asset);
        released.push(asset);
      }
    }

    for (const asset of assets) {
      let elements = this.#byAsset.get(asset);

      if (elements === undefined) {
        elements = new Set();
        this.#byAsset.set(asset, elements);
      }

      elements.add(element);
    }

    if (assets.length === 0) {
      this.#byElement.delete(element);
    } else {
      this.#byElement.set(element, assets);
    }

    return released;
  }

  clear(): void {
    this.#byAsset.clear();
    this.#byElement.clear();
  }

  /** Elements that reference `asset`. */
  elementsOf(asset: AssetId): readonly ElementId[] {
    return [...(this.#byAsset.get(asset) ?? [])];
  }

  referenced(asset: AssetId): boolean {
    return (this.#byAsset.get(asset)?.size ?? 0) > 0;
  }

  /** Every element with its referenced assets. */
  entries(): IterableIterator<[ElementId, readonly AssetId[]]> {
    return this.#byElement.entries();
  }
}
