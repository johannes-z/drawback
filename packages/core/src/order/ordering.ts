import { CapabilityError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { ElementId, LayerId } from '../model/ids.js';
import { orderKeyBetween, orderKeysBetween } from '../model/order.js';
import type { ElementRecord, OrderKey } from '../model/types.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  elements: true;
  permissions: 'can';
  transact: true;
}>;

export type OrderDirection = 'forward' | 'backward' | 'front' | 'back';

export interface OrderApi {
  bringForward(ids: readonly ElementId[]): void;
  sendBackward(ids: readonly ElementId[]): void;
  bringToFront(ids: readonly ElementId[]): void;
  sendToBack(ids: readonly ElementId[]): void;
  place(id: ElementId, position: { readonly before?: ElementId; readonly after?: ElementId }): void;
  eligible(ids: readonly ElementId[]): readonly ElementId[];
}

function reorder(
  list: readonly ElementId[],
  selected: ReadonlySet<ElementId>,
  direction: OrderDirection,
): ElementId[] {
  const result = [...list];

  switch (direction) {
    case 'front':
      return [
        ...result.filter((id) => !selected.has(id)),
        ...result.filter((id) => selected.has(id)),
      ];
    case 'back':
      return [
        ...result.filter((id) => selected.has(id)),
        ...result.filter((id) => !selected.has(id)),
      ];
    case 'forward':
      for (let index = result.length - 2; index >= 0; index -= 1) {
        const current = result[index];
        const next = result[index + 1];

        if (
          current !== undefined &&
          next !== undefined &&
          selected.has(current) &&
          !selected.has(next)
        ) {
          result[index] = next;
          result[index + 1] = current;
        }
      }

      return result;
    case 'backward':
      for (let index = 1; index < result.length; index += 1) {
        const current = result[index];
        const previous = result[index - 1];

        if (
          current !== undefined &&
          previous !== undefined &&
          selected.has(current) &&
          !selected.has(previous)
        ) {
          result[index] = previous;
          result[index - 1] = current;
        }
      }

      return result;
  }
}

export class OrderController {
  readonly api: OrderApi;

  readonly #host: EditingHost<HostEditor>;

  constructor(host: EditingHost<HostEditor>) {
    this.#host = host;
    this.api = {
      bringForward: (ids) => this.#apply(ids, 'forward', 'Bring forward'),
      sendBackward: (ids) => this.#apply(ids, 'backward', 'Send backward'),
      bringToFront: (ids) => this.#apply(ids, 'front', 'Bring to front'),
      sendToBack: (ids) => this.#apply(ids, 'back', 'Send to back'),
      place: (id, position) => this.#place(id, position),
      eligible: (ids) => this.#eligible(ids),
    };
  }

  #eligible(ids: readonly ElementId[]): readonly ElementId[] {
    const editor = this.#host.editor;
    return [...new Set(ids)].filter(
      (id) =>
        editor.elements.get(id) !== undefined &&
        !editor.elements.isLocked(id) &&
        editor.permissions.can('core.reorder', id),
    );
  }

  #apply(ids: readonly ElementId[], direction: OrderDirection, label: string): void {
    const editor = this.#host.editor;
    const eligible = this.#eligible(ids);

    if (ids.length > 0 && eligible.length === 0) {
      throw new CapabilityError('No element can be reordered.');
    }

    const selected = new Set(eligible);
    const byLayer = new Map<LayerId, ElementRecord[]>();

    for (const id of eligible) {
      const element = editor.elements.get(id);

      if (element !== undefined && !byLayer.has(element.layerId)) {
        byLayer.set(element.layerId, [
          ...editor.elements.inRenderOrder({
            layerId: element.layerId,
            includeHidden: true,
            includeRestricted: true,
          }),
        ]);
      }
    }

    const updates = new Map<ElementId, OrderKey>();

    for (const siblings of byLayer.values()) {
      const records = new Map(siblings.map((element) => [element.id, element]));
      const finalOrder = reorder(
        siblings.map((element) => element.id),
        selected,
        direction,
      );

      for (const [id, order] of this.#assignKeys(finalOrder, selected, records)) {
        if (records.get(id)?.order !== order) {
          updates.set(id, order);
        }
      }
    }

    if (updates.size === 0) {
      return;
    }

    editor.transact(
      (transaction) => {
        for (const [id, order] of updates) {
          transaction.elements.update(id, { order });
        }
      },
      { label },
    );
  }

  #assignKeys(
    finalOrder: readonly ElementId[],
    selected: ReadonlySet<ElementId>,
    records: ReadonlyMap<ElementId, ElementRecord>,
  ): Map<ElementId, OrderKey> {
    const result = new Map<ElementId, OrderKey>();

    try {
      let index = 0;

      while (index < finalOrder.length) {
        const id = finalOrder[index];

        if (id === undefined || !selected.has(id)) {
          index += 1;
          continue;
        }

        const start = index;

        while (index < finalOrder.length) {
          const current = finalOrder[index];

          if (current === undefined || !selected.has(current)) {
            break;
          }

          index += 1;
        }

        const lowerId = finalOrder[start - 1];
        const upperId = finalOrder[index];
        const keys = orderKeysBetween(
          lowerId === undefined ? null : (records.get(lowerId)?.order ?? null),
          upperId === undefined ? null : (records.get(upperId)?.order ?? null),
          index - start,
        );
        finalOrder.slice(start, index).forEach((runId, offset) => {
          const key = keys[offset];

          if (key !== undefined) {
            result.set(runId, key);
          }
        });
      }

      return result;
    } catch {
      result.clear();
      orderKeysBetween(null, null, finalOrder.length).forEach((key, offset) => {
        const id = finalOrder[offset];

        if (id !== undefined) {
          result.set(id, key);
        }
      });
      return result;
    }
  }

  #place(
    id: ElementId,
    position: { readonly before?: ElementId; readonly after?: ElementId },
  ): void {
    const editor = this.#host.editor;
    const element = editor.elements.get(id);

    if (element === undefined || this.#eligible([id]).length === 0) {
      throw new CapabilityError(`Element "${id}" cannot be reordered.`);
    }

    const siblings = editor.elements
      .inRenderOrder({
        layerId: element.layerId,
        includeHidden: true,
        includeRestricted: true,
      })
      .filter((sibling) => sibling.id !== id);
    const referenceId = position.before ?? position.after;
    const index = siblings.findIndex((sibling) => sibling.id === referenceId);

    if (index < 0) {
      throw new CapabilityError('The reference element must be in the same layer.');
    }

    const lower = position.before !== undefined ? siblings[index - 1] : siblings[index];
    const upper = position.before !== undefined ? siblings[index] : siblings[index + 1];
    const order = orderKeyBetween(lower?.order ?? null, upper?.order ?? null);
    editor.elements.update(id, { order }, { label: 'Reorder' });
  }
}
