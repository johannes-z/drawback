import { asElementId, type ElementId } from '../model/ids.js';
import type { DocumentRecord } from '../model/types.js';
import { recordKey } from '../model/records.js';

export type RuntimeInvalidation = readonly ElementId[] | { readonly type: string };

function isElementIdArray(value: RuntimeInvalidation): value is readonly ElementId[] {
  return Array.isArray(value);
}

export class ElementRuntimeStore {
  readonly #values = new Map<ElementId, unknown>();

  get<Value = unknown>(id: ElementId): Value | undefined {
    return this.#values.get(id) as Value | undefined;
  }

  has(id: ElementId): boolean {
    return this.#values.has(id);
  }

  set(id: ElementId, value: unknown): void {
    this.#values.set(asElementId(id), value);
  }

  delete(id: ElementId): boolean {
    return this.#values.delete(id);
  }

  invalidate(
    target: RuntimeInvalidation,
    records: ReadonlyMap<string, DocumentRecord>,
  ): readonly ElementId[] {
    if (isElementIdArray(target)) {
      return [...new Set(target.map((id) => asElementId(id)))].filter((id) =>
        records.has(recordKey('element', id)),
      );
    }

    return [...records.values()]
      .filter(
        (record): record is Extract<DocumentRecord, { readonly kind: 'element' }> =>
          record.kind === 'element' && record.type === target.type,
      )
      .map((element) => element.id);
  }

  clearRemoved(records: ReadonlyMap<string, DocumentRecord>): readonly ElementId[] {
    const removed: ElementId[] = [];

    for (const id of this.#values.keys()) {
      if (!records.has(recordKey('element', id))) {
        this.#values.delete(id);
        removed.push(id);
      }
    }

    return removed;
  }

  clear(): readonly ElementId[] {
    const removed = [...this.#values.keys()];
    this.#values.clear();
    return removed;
  }
}
