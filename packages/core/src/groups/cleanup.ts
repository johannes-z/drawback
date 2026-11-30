import { recordKey } from '../model/records.js';
import type { CommitDerivation } from '../tx/derivation.js';

/**
 * Removes groups a local transaction left empty (and their parents, if they became empty in
 * turn), in the same change set.
 */
export const emptyGroupDerivation: CommitDerivation = {
  id: 'groups',
  derive: ({ operations, committed, record, records, deleteRecord }) => {
    const candidates: string[] = [];

    for (const operation of operations) {
      const kind = operation.op === 'put' ? operation.record.kind : operation.kind;
      const id = operation.op === 'put' ? operation.record.id : operation.id;

      if (kind !== 'element' && kind !== 'group') {
        continue;
      }

      const before = committed.get(recordKey(kind, id));
      const after = record(recordKey(kind, id));
      const previousGroup =
        before?.kind === 'element'
          ? before.groupId
          : before?.kind === 'group'
            ? before.parentId
            : undefined;
      const nextGroup =
        after?.kind === 'element'
          ? after.groupId
          : after?.kind === 'group'
            ? after.parentId
            : undefined;

      if (previousGroup !== undefined && previousGroup !== nextGroup) {
        candidates.push(previousGroup);
      }
    }

    if (candidates.length === 0) {
      return [];
    }

    const children = new Map<string, number>();
    const parents = new Map<string, string | undefined>();

    for (const entry of records()) {
      if (entry.kind === 'element' && entry.groupId !== undefined) {
        children.set(entry.groupId, (children.get(entry.groupId) ?? 0) + 1);
      } else if (entry.kind === 'group') {
        parents.set(entry.id, entry.parentId);

        if (entry.parentId !== undefined) {
          children.set(entry.parentId, (children.get(entry.parentId) ?? 0) + 1);
        }
      }
    }

    const removed: string[] = [];
    const queue = [...new Set(candidates)];

    while (queue.length > 0) {
      const groupId = queue.shift();

      if (groupId === undefined || !parents.has(groupId) || (children.get(groupId) ?? 0) > 0) {
        continue;
      }

      const key = recordKey('group', groupId);

      if (record(key) === undefined) {
        continue;
      }

      deleteRecord(key);
      removed.push(key);
      const parent = parents.get(groupId);
      parents.delete(groupId);

      if (parent !== undefined) {
        children.set(parent, (children.get(parent) ?? 1) - 1);
        queue.push(parent);
      }
    }

    return removed;
  },
};
