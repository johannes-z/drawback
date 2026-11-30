import { type LayerId } from '../model/ids.js';
import { recordKey } from '../model/records.js';

import type { DocumentRecord, OrderKey } from '../model/types.js';

export type RecordMap = Map<string, DocumentRecord>;

export interface RecordCollectionView {
  get(key: string): DocumentRecord | undefined;
  keys(): IterableIterator<string>;
}

export interface MutableRecordMap {
  get(key: string): DocumentRecord | undefined;
  set(key: string, value: DocumentRecord): unknown;
  delete(key: string): boolean;
}

export const deletedRecord = Symbol('deleted-record');

export type RecordDraftValue = DocumentRecord | typeof deletedRecord;

export class RecordOverlay implements RecordCollectionView, MutableRecordMap {
  readonly #changes = new Map<string, RecordDraftValue>();

  readonly #base: ReadonlyMap<string, DocumentRecord>;

  constructor(base: ReadonlyMap<string, DocumentRecord>) {
    this.#base = base;
  }

  get(key: string): DocumentRecord | undefined {
    const changed = this.#changes.get(key);

    if (changed === undefined) {
      return this.#base.get(key);
    }

    return changed === deletedRecord ? undefined : changed;
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  set(key: string, value: DocumentRecord): this {
    this.#changes.set(key, value);
    return this;
  }

  delete(key: string): boolean {
    if (!this.has(key)) {
      return false;
    }

    this.#changes.set(key, deletedRecord);
    return true;
  }

  *keys(): IterableIterator<string> {
    const keys = new Set(this.#base.keys());

    for (const [key, value] of this.#changes) {
      if (value === deletedRecord) {
        keys.delete(key);
      } else {
        keys.add(key);
      }
    }

    yield* keys;
  }

  *values(): IterableIterator<DocumentRecord> {
    for (const key of this.keys()) {
      const value = this.get(key);

      if (value !== undefined) {
        yield value;
      }
    }
  }
}

export interface DraftCheckpoint {
  readonly changes: ReadonlyMap<string, DocumentRecord | undefined>;
  readonly before: ReadonlyMap<string, DocumentRecord | undefined>;
  readonly lastOrders: ReadonlyMap<string, OrderKey>;
  readonly defaultLayer: LayerId | undefined;
}

export class DraftRecordMap implements RecordCollectionView, MutableRecordMap {
  readonly before = new Map<string, DocumentRecord | undefined>();
  readonly lastOrders = new Map<string, OrderKey>();
  defaultLayer: LayerId | undefined;
  #changes = new Map<string, DocumentRecord | undefined>();

  readonly #base: ReadonlyMap<string, DocumentRecord>;

  constructor(base: ReadonlyMap<string, DocumentRecord>) {
    this.#base = base;
  }

  get(key: string): DocumentRecord | undefined {
    return this.#changes.has(key) ? this.#changes.get(key) : this.#base.get(key);
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  set(key: string, value: DocumentRecord): this {
    this.#capture(key);
    this.#changes.set(key, value);

    if (value.kind === 'element') {
      const last = this.lastOrders.get(value.layerId);

      if (last !== undefined && value.order > last) {
        this.lastOrders.set(value.layerId, value.order);
      }
    }

    return this;
  }

  delete(key: string): boolean {
    if (!this.has(key)) {
      return false;
    }

    this.#capture(key);
    this.#changes.set(key, undefined);
    return true;
  }

  *keys(): IterableIterator<string> {
    for (const record of this.values()) {
      yield recordKey(record.kind, record.id);
    }
  }

  *values(): IterableIterator<DocumentRecord> {
    for (const [key, record] of this.#base) {
      if (!this.#changes.has(key)) {
        yield record;
      }
    }

    for (const record of this.#changes.values()) {
      if (record !== undefined) {
        yield record;
      }
    }
  }

  changedKeys(): readonly string[] {
    return [...this.before.keys()];
  }

  checkpoint(): DraftCheckpoint {
    return {
      changes: new Map(this.#changes),
      before: new Map(this.before),
      lastOrders: new Map(this.lastOrders),
      defaultLayer: this.defaultLayer,
    };
  }

  restore(checkpoint: DraftCheckpoint): void {
    this.#changes = new Map(checkpoint.changes);
    this.before.clear();
    this.lastOrders.clear();

    for (const [key, value] of checkpoint.before) {
      this.before.set(key, value);
    }

    for (const [key, value] of checkpoint.lastOrders) {
      this.lastOrders.set(key, value);
    }

    this.defaultLayer = checkpoint.defaultLayer;
  }

  #capture(key: string): void {
    if (!this.before.has(key)) {
      this.before.set(key, this.get(key));
    }
  }
}

export interface ElementRecordStore extends MutableRecordMap {
  has(key: string): boolean;
  values(): IterableIterator<DocumentRecord>;
}
