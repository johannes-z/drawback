import type { LayerId } from '../model/ids.js';
import type { DocumentRecord, LayerRecord } from '../model/types.js';
import type { OrderKey } from '../model/types.js';

export interface EffectiveLayerState {
  readonly hidden: boolean;
  readonly locked: boolean;
  readonly opacity: number;
}

export interface LayerTreeNode {
  readonly layer: LayerRecord;
  readonly children: readonly LayerTreeNode[];
}

function compareOrder(left: OrderKey, right: OrderKey): number {
  if (left < right) {
    return -1;
  }

  if (left > right) {
    return 1;
  }

  return 0;
}

function compareLayer(left: LayerRecord, right: LayerRecord): number {
  return (
    compareOrder(left.order, right.order) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  );
}

export class LayerOrder {
  readonly #layers = new Map<LayerId, LayerRecord>();
  readonly #ranks = new Map<LayerId, number>();
  readonly #effectiveStates = new Map<LayerId, EffectiveLayerState>();
  #roots: readonly LayerTreeNode[] = [];

  clear(): void {
    this.#layers.clear();
    this.#ranks.clear();
    this.#effectiveStates.clear();
    this.#roots = [];
  }

  rebuild(records: Iterable<DocumentRecord>): void {
    this.#layers.clear();
    this.#ranks.clear();
    this.#effectiveStates.clear();

    for (const record of records) {
      if (record.kind === 'layer') {
        this.#layers.set(record.id, record);
      }
    }

    const children = new Map<LayerId | undefined, LayerRecord[]>();

    for (const layer of this.#layers.values()) {
      const siblings = children.get(layer.parentId) ?? [];
      siblings.push(layer);
      children.set(layer.parentId, siblings);
    }

    for (const siblings of children.values()) {
      siblings.sort(compareLayer);
    }

    const roots: LayerTreeNode[] = [];
    let rank = 0;

    const build = (layer: LayerRecord): LayerTreeNode => {
      this.#ranks.set(layer.id, rank);
      rank += 1;
      const state = this.effective(layer.id);
      this.#effectiveStates.set(layer.id, state);
      const sublayers = (children.get(layer.id) ?? []).map(build);
      return Object.freeze({ layer, children: Object.freeze(sublayers) });
    };

    for (const layer of children.get(undefined) ?? []) {
      roots.push(build(layer));
    }

    this.#roots = Object.freeze(roots);
  }

  get(id: LayerId): LayerRecord | undefined {
    return this.#layers.get(id);
  }

  list(): readonly LayerRecord[] {
    return [...this.#layers.values()].sort((left, right) => {
      const leftRank = this.rank(left.id);
      const rightRank = this.rank(right.id);
      return leftRank - rightRank;
    });
  }

  tree(): readonly LayerTreeNode[] {
    return this.#roots;
  }

  rank(id: LayerId): number {
    return this.#ranks.get(id) ?? Number.MAX_SAFE_INTEGER;
  }

  effective(id: LayerId): EffectiveLayerState {
    const cached = this.#effectiveStates.get(id);

    if (cached !== undefined) {
      return cached;
    }

    const layer = this.#layers.get(id);

    if (layer === undefined) {
      return { hidden: false, locked: false, opacity: 1 };
    }

    const parent =
      layer.parentId === undefined
        ? { hidden: false, locked: false, opacity: 1 }
        : this.effective(layer.parentId);
    const effective = Object.freeze({
      hidden: parent.hidden || layer.hidden,
      locked: parent.locked || layer.locked,
      opacity: parent.opacity * layer.opacity,
    });
    this.#effectiveStates.set(id, effective);
    return effective;
  }

  compareElements(
    left: {
      readonly layerId: LayerId;
      readonly order: OrderKey;
      readonly id: string;
    },
    right: {
      readonly layerId: LayerId;
      readonly order: OrderKey;
      readonly id: string;
    },
  ): number {
    const layer = this.rank(left.layerId) - this.rank(right.layerId);

    if (layer !== 0) {
      return layer;
    }

    return (
      compareOrder(left.order, right.order) ||
      (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
    );
  }
}
