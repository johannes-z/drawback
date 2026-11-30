import type { ElementUpdate } from '../editor.js';
import { asElementId, type ElementId } from '../model/ids.js';
import { recordKey } from '../model/records.js';
import type { DocumentRecord, ElementRecord } from '../model/types.js';
import type { ChangeOperation } from './change-set.js';

/** The records of a local transaction while derivation steps adjust it. */
export interface CommitDerivationContext {
  /** The transaction so far: the intended changes plus what earlier steps derived. */
  readonly operations: readonly ChangeOperation[];
  /** The committed records before the transaction. */
  readonly committed: ReadonlyMap<string, DocumentRecord>;
  /** A record of the transaction by key (`element:<id>`), `undefined` once deleted. */
  record(key: string): DocumentRecord | undefined;
  /** Every record the transaction would leave. */
  records(): Iterable<DocumentRecord>;
  element(id: ElementId): ElementRecord | undefined;
  /** Whether the element's type is registered (unknown elements are only carried along). */
  isKnown(element: ElementRecord): boolean;
  updateElement(id: ElementId, patch: ElementUpdate): void;
  deleteElement(id: ElementId): void;
  /** Deletes any record by key. */
  deleteRecord(key: string): void;
}

/**
 * One step run on every local commit, after permissions are enforced and before the change
 * set is validated. Steps run in order; each sees the intended changes plus earlier steps'
 * changes, and returns the record keys it changed. Remote changes are never derived: their
 * change sets already contain the sender's derived operations.
 */
export interface CommitDerivation {
  readonly id: string;
  derive(context: CommitDerivationContext): readonly string[];
}

/** Element ids touched by `operations`. */
export function elementIdsOf(operations: readonly ChangeOperation[]): ElementId[] {
  const ids: ElementId[] = [];

  for (const operation of operations) {
    if (operation.op === 'put' && operation.record.kind === 'element') {
      ids.push(asElementId(operation.record.id));
    } else if (operation.op === 'patch' && operation.kind === 'element') {
      ids.push(asElementId(operation.id));
    }
  }

  return ids;
}

export interface DerivationRun {
  readonly intended: readonly ChangeOperation[];
  readonly changedKeys: readonly string[];
  /** Diffs the committed records against the staged ones for `keys`. */
  diff(keys: readonly string[]): readonly ChangeOperation[];
  context(operations: readonly ChangeOperation[]): CommitDerivationContext;
}

/**
 * Runs `steps` in order and returns every record key they changed. The operations a step sees
 * are recomputed only when an earlier step changed something.
 */
export function runCommitDerivations(
  steps: readonly CommitDerivation[],
  run: DerivationRun,
): string[] {
  const derived: string[] = [];
  let operations = run.intended;
  let stale = false;

  for (const step of steps) {
    if (stale) {
      operations = run.diff([...run.changedKeys, ...derived]);
      stale = false;
    }

    const keys = step.derive(run.context(operations));

    if (keys.length > 0) {
      derived.push(...keys);
      stale = true;
    }
  }

  return derived;
}

/** Record key of an element id. */
export const elementKey = (id: ElementId): string => recordKey('element', id);
