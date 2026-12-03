import { NotFoundError } from '../errors.js';
import { recordKey, validateRecordChanges } from '../model/records.js';

import type { DocumentRecord, ElementRecord, JsonObject } from '../model/types.js';

import { type ChangeOperation, type ChangeSet } from '../tx/change-set.js';
import { type MutableRecordMap, RecordOverlay } from '../tx/staging.js';
import { applyPatchToRecord } from '../tx/record-patch.js';

import type { ApplyChangesOptions, OperationResult } from '../editor.js';
import { toError } from '../errors.js';

/** How staged records are normalized (the editor's registered definitions). */
export interface StageNormalizers {
  /** Normalizes cloned values; `base` is the record they replace. */
  existing(record: JsonObject, base?: DocumentRecord): DocumentRecord;
  isKnown(record: ElementRecord): boolean;
}

export interface StagedOperations {
  readonly records: RecordOverlay;
  readonly changedKeys: ReadonlySet<string>;
  readonly results: readonly OperationResult[];
  readonly acceptedCount: number;
}

export class OperationFailure extends Error {
  readonly results: readonly OperationResult[];

  constructor(message: string, results: readonly OperationResult[], cause: Error) {
    super(message, { cause });
    this.name = 'OperationFailure';
    this.results = results;
  }
}

export function stageOperations(
  committed: ReadonlyMap<string, DocumentRecord>,
  changeSet: ChangeSet,
  options: ApplyChangesOptions,
  normalize: StageNormalizers,
): StagedOperations {
  const records = new RecordOverlay(committed);
  const results: OperationResult[] = [];
  const changedKeys = new Set<string>();
  const partial = options.partial ?? false;
  const effectiveOrigin = options.origin?.kind ?? changeSet.origin.kind;
  const onMissing = options.onMissing ?? (effectiveOrigin === 'remote' ? 'skip' : 'reject');
  let acceptedCount = 0;

  for (const [index, operation] of changeSet.ops.entries()) {
    try {
      const status = applyOperation(records, operation, onMissing, normalize);
      results.push({ index, status });

      if (status === 'applied') {
        acceptedCount += 1;
        changedKeys.add(
          operation.op === 'put'
            ? recordKey(operation.record.kind, operation.record.id)
            : recordKey(operation.kind, operation.id),
        );
      }
    } catch (error) {
      const normalizedError = toError(error);
      const failed: OperationResult = {
        index,
        status: 'rejected',
        message: normalizedError.message,
      };

      if (partial) {
        results.push(failed);
        continue;
      }

      const aborted: OperationResult[] = results.map((result) =>
        result.status === 'applied'
          ? {
              index: result.index,
              status: 'aborted',
              message: 'The transaction was rolled back atomically.',
            }
          : result,
      );
      aborted.push(failed);
      throw new OperationFailure(normalizedError.message, aborted, normalizedError);
    }
  }

  try {
    validateRecordChanges(committed, records, changedKeys);
  } catch (error) {
    const normalizedError = toError(error);
    const aborted = results.map((result) =>
      result.status === 'applied'
        ? {
            index: result.index,
            status: 'aborted' as const,
            message: 'The transaction was rolled back atomically.',
          }
        : result,
    );

    const failedIndex = changeSet.ops.findIndex((operation) =>
      normalizedError.message.includes(
        `"${operation.op === 'put' ? operation.record.id : operation.id}"`,
      ),
    );
    const rejected = aborted.map((result) =>
      result.index === failedIndex
        ? {
            index: result.index,
            status: 'rejected' as const,
            message: normalizedError.message,
          }
        : result,
    );

    throw new OperationFailure(normalizedError.message, rejected, normalizedError);
  }

  return { records, changedKeys, results, acceptedCount };
}

export function applyOperation(
  records: MutableRecordMap,
  operation: ChangeOperation,
  onMissing: 'skip' | 'reject',
  normalize: StageNormalizers,
): 'applied' | 'missing' {
  if (operation.op === 'put') {
    const record = normalize.existing(operation.record as unknown as JsonObject);
    records.set(recordKey(record.kind, record.id), record);
    return 'applied';
  }

  const key = recordKey(operation.kind, operation.id);
  const current = records.get(key);

  if (current === undefined) {
    if (onMissing === 'skip') {
      return 'missing';
    }

    throw new NotFoundError(
      `${operation.kind} "${operation.id}" does not exist in the current document.`,
    );
  }

  if (operation.op === 'delete') {
    records.delete(key);
    return 'applied';
  }

  const updated = applyPatchToRecord(
    current,
    operation,
    (record) => normalize.isKnown(record),
    (record, base) => normalize.existing(record, base),
  );
  records.set(key, updated);
  return 'applied';
}
