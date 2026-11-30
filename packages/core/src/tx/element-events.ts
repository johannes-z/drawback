import { createInternalEvent } from '../events.js';
import { recordKey } from '../model/records.js';

import { type ChangeSet } from '../tx/change-set.js';
import { type RecordMap } from './staging.js';

export type ElementEventName = 'element.create' | 'element.update' | 'element.delete';

export function makeElementEvents(
  changeSet: ChangeSet,
  previous: RecordMap,
  next: RecordMap,
  revision: number,
  listeners: ReadonlySet<ElementEventName>,
): ReturnType<typeof createInternalEvent>[] {
  const events: ReturnType<typeof createInternalEvent>[] = [];

  for (const operation of changeSet.ops) {
    const kind = operation.op === 'put' ? operation.record.kind : operation.kind;

    if (kind !== 'element') {
      continue;
    }

    const id = operation.op === 'put' ? operation.record.id : operation.id;
    const key = recordKey('element', id);
    const before = previous.get(key);
    const after = next.get(key);

    if (after?.kind === 'element' && before === undefined && listeners.has('element.create')) {
      events.push(
        createInternalEvent('element.create', {
          element: after,
          changeSet,
          revision,
        }),
      );
    } else if (
      after?.kind === 'element' &&
      before?.kind === 'element' &&
      listeners.has('element.update')
    ) {
      events.push(
        createInternalEvent('element.update', {
          element: after,
          previous: before,
          changeSet,
          revision,
        }),
      );
    } else if (
      before?.kind === 'element' &&
      after === undefined &&
      listeners.has('element.delete')
    ) {
      events.push(
        createInternalEvent('element.delete', {
          element: before,
          changeSet,
          revision,
        }),
      );
    }
  }

  return events;
}
