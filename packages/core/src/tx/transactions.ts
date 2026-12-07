import type {
  ApplyChangesOptions,
  ApplyChangesResult,
  ChangeSetValidationResult,
  CommitContext,
  CommitHook,
  CommitHookResult,
  TransactionApi,
  TransactionOptions,
  TransactionsApi,
} from '../editor.js';
import {
  CommitRejectedError,
  DisposedError,
  DuplicateIdError,
  ValidationError,
  toError,
} from '../errors.js';
import { type EventHub, createInternalEvent } from '../events.js';
import type { ElementDefinition } from '../model/elements.js';
import { recordKey, validateRecordChanges } from '../model/records.js';
import { SETTINGS_ID } from '../model/settings.js';
import type { TypeRegistry } from '../model/type-registry.js';
import type { DocumentRecord } from '../model/types.js';
import { type PermissionController, lookupFromMap } from '../permissions/permissions.js';
import type { TextController } from '../text/text.js';
import {
  createDerivedChangeSet,
  normalizeOrigin,
  type ChangeOperation,
  type ChangeSet,
  normalizeChangeSet,
} from './change-set.js';
import {
  type CommitDerivation,
  type CommitDerivationContext,
  runCommitDerivations,
} from './derivation.js';
import type { DocumentStore } from './document-store.js';
import { makeRecordDiff } from './record-diff.js';
import type { RecordWriter } from './record-writer.js';
import {
  OperationFailure,
  type StagedOperations,
  type StageNormalizers,
  applyOperation,
  stageOperations,
} from './stage.js';
import { DraftRecordMap, type RecordCollectionView, RecordOverlay } from './staging.js';

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    'then' in value &&
    typeof value.then === 'function'
  );
}

/** Records written inside `transact`, before they are committed. */
class TransactionDraft<Definitions extends readonly ElementDefinition[]> {
  readonly records: DraftRecordMap;
  readonly api: TransactionApi<Definitions>;

  constructor(initialRecords: ReadonlyMap<string, DocumentRecord>, writer: RecordWriter) {
    const records = new DraftRecordMap(initialRecords);
    this.records = records;
    const get = <Kind extends DocumentRecord['kind']>(kind: Kind, id: string) => {
      const record = records.get(recordKey(kind, id));
      return record?.kind === kind
        ? (record as Extract<DocumentRecord, { kind: Kind }>)
        : undefined;
    };

    this.api = {
      elements: {
        create: (input) => writer.createElement(input, records),
        createMany: (inputs) => inputs.map((input) => writer.createElement(input, records)),
        update: (id, patch) => writer.updateElement(id, patch, records),
        delete: (id) => writer.deleteElement(id, records),
        get: (id) => get('element', id),
      },
      layers: {
        create: (input) => writer.createLayer(input, records),
        update: (id, patch) => writer.updateFields('layer', id, patch, records),
        delete: (id) => writer.deleteRecord('layer', id, records),
        get: (id) => get('layer', id),
      },
      groups: {
        create: (input = {}) => writer.createGroup(input, records),
        update: (id, patch) => writer.updateFields('group', id, patch, records),
        delete: (id) => writer.deleteRecord('group', id, records),
        get: (id) => get('group', id),
      },
      assets: {
        create: (input) => writer.createAsset(input, records),
        update: (id, patch) => writer.updateFields('asset', id, patch, records),
        delete: (id) => writer.deleteRecord('asset', id, records),
        get: (id) => get('asset', id),
      },
      settings: {
        get: () => get('settings', SETTINGS_ID),
        update: (patch) => writer.updateFields('settings', SETTINGS_ID, patch, records),
      },
    };
  }
}

/** Origins whose changes need permission and run the derivations. */
const ENFORCED_ORIGINS = new Set(['local-user', 'local-api', 'plugin', 'history']);

function nothingApplied({ acceptedCount, results }: StagedOperations): boolean {
  return acceptedCount === 0 && results.some((result) => result.status === 'rejected');
}

export interface TransactionDependencies {
  readonly store: DocumentStore;
  readonly types: TypeRegistry;
  readonly events: EventHub;
  readonly writer: RecordWriter;
  /** Steps run on every local commit, in order (see `tx/derivation.ts`). */
  derivations(): readonly CommitDerivation[];
  readonly permissions: PermissionController;
  readonly text: TextController;
  nextId(): string;
}

/** Decides what reaches the document: drafts, permissions, derivations and commit hooks. */
export class TransactionController<Definitions extends readonly ElementDefinition[]> {
  readonly api: TransactionsApi;
  readonly #deps: TransactionDependencies;
  readonly #store: DocumentStore;
  readonly #types: TypeRegistry;
  readonly #events: EventHub;
  readonly #writer: RecordWriter;
  readonly #normalizers: StageNormalizers;
  readonly #hooks = new Set<{ readonly hook: CommitHook; readonly trusted: boolean }>();
  #activeDraft: TransactionDraft<Definitions> | undefined;

  constructor(dependencies: TransactionDependencies) {
    this.#deps = dependencies;
    this.#store = dependencies.store;
    this.#types = dependencies.types;
    this.#events = dependencies.events;
    this.#writer = dependencies.writer;
    this.#normalizers = {
      existing: (record, base) => this.#writer.normalizeExisting(record, base),
      isKnown: (record) => this.#types.isKnown(record),
    };
    this.api = {
      onBeforeCommit: (hook, options = {}) => {
        const entry = { hook, trusted: options.trusted === true };
        this.#hooks.add(entry);
        return () => {
          this.#hooks.delete(entry);
        };
      },
    };
  }

  /** Throws `message` while a transaction callback runs. */
  assertIdle(message: string): void {
    if (this.#activeDraft !== undefined) {
      throw new ValidationError(message);
    }
  }

  transact<Result>(
    operation: (transaction: TransactionApi<Definitions>) => Result,
    options: TransactionOptions = {},
  ): Result {
    this.#store.assertActive();

    if (this.#activeDraft !== undefined) {
      const checkpoint = this.#activeDraft.records.checkpoint();

      try {
        return this.#runTransactionCallback(operation, this.#activeDraft.api);
      } catch (error) {
        this.#activeDraft.records.restore(checkpoint);
        throw error;
      }
    }

    const draft = new TransactionDraft<Definitions>(this.#store.records, this.#writer);
    this.#activeDraft = draft;
    let result: Result;

    try {
      result = this.#runTransactionCallback(operation, draft.api);
    } catch (error) {
      this.#activeDraft = undefined;
      const id = options.id ?? this.#deps.nextId();
      this.#publishRejected(id, toError(error));
      throw error;
    }

    this.#activeDraft = undefined;

    if (this.#events.isDispatching) {
      this.#events.afterDispatch(() => this.#commitDeferredDraft(draft, options));
      return result;
    }

    try {
      this.#commitDraft(draft, options);
    } catch (error) {
      const id = options.id ?? this.#deps.nextId();
      this.#publishRejected(id, toError(error));
      throw error;
    }

    return result;
  }

  applyChanges(input: unknown, options: ApplyChangesOptions): ApplyChangesResult {
    this.#store.assertActive();
    this.assertIdle('External changes cannot be applied inside a transaction.');

    let changeSet: ChangeSet | undefined;

    try {
      changeSet = normalizeChangeSet(input);

      if (this.#store.log.has(changeSet.id)) {
        return {
          status: 'duplicate',
          results: [],
          revision: this.#store.revision,
        };
      }

      const origin = normalizeOrigin(options.origin ?? changeSet.origin);
      const staged = stageOperations(this.#store.records, changeSet, options, this.#normalizers);
      const diff = makeRecordDiff(this.#store.records, staged.records, staged.changedKeys);

      const appliedChangeSet = createDerivedChangeSet(
        changeSet.id,
        origin,
        diff.operations,
        changeSet.previewId,
      );

      if (options.trust === 'checked' || ENFORCED_ORIGINS.has(origin.kind)) {
        const as = 'actor' in options ? { actor: options.actor } : undefined;
        const previous = lookupFromMap(this.#store.records);
        const next = lookupFromMap(staged.records);
        this.#deps.permissions.enforce(
          ENFORCED_ORIGINS.has(origin.kind)
            ? diff.operations
            : this.#withoutDerivedText(diff.operations, staged.records),
          previous,
          next,
          as,
        );
        // A queued change set comes back through here, so its hooks run once, when it commits.
        if (!this.#events.isDispatching) {
          this.#runCommitHooks(
            appliedChangeSet,
            {
              origin,
              actor: as === undefined ? this.#deps.permissions.api.actor() : as.actor,
              previous,
              next,
            },
            !ENFORCED_ORIGINS.has(origin.kind),
          );
        }
      }

      if (nothingApplied(staged)) {
        const error = new ValidationError('No operations in the partial change set were applied.');
        this.#publishRejected(changeSet.id, error);
        return {
          status: 'rejected',
          results: staged.results,
          error,
          revision: this.#store.revision,
        };
      }

      if (this.#events.isDispatching) {
        this.#events.afterDispatch(() => {
          const deferredResult = this.applyChanges(appliedChangeSet, {
            ...options,
            origin,
          });

          if (deferredResult.status === 'rejected') {
            this.#events.report(deferredResult.error, 'deferred change-set application');
          }
        });

        return {
          status: 'queued',
          id: changeSet.id,
          results: staged.results,
          revision: this.#store.revision,
        };
      }

      this.#store.commit(staged.records, appliedChangeSet);

      return {
        status: 'applied',
        results: staged.results,
        revision: this.#store.revision,
        changeSet: appliedChangeSet,
      };
    } catch (error) {
      const normalizedError = toError(error);
      const results = error instanceof OperationFailure ? error.results : [];
      const id = changeSet?.id ?? this.#deps.nextId();
      this.#publishRejected(id, normalizedError);

      return {
        status: 'rejected',
        results,
        error: normalizedError,
        revision: this.#store.revision,
      };
    }
  }

  validate(input: unknown, options: ApplyChangesOptions): ChangeSetValidationResult {
    this.#store.assertActive();

    try {
      const changeSet = normalizeChangeSet(input);
      normalizeOrigin(options.origin ?? changeSet.origin);

      if (this.#store.log.has(changeSet.id)) {
        return { valid: true, results: [] };
      }

      const staged = stageOperations(this.#store.records, changeSet, options, this.#normalizers);

      if (nothingApplied(staged)) {
        throw new ValidationError('No operations in the partial change set were applied.');
      }

      return { valid: true, results: staged.results };
    } catch (error) {
      return {
        valid: false,
        results: error instanceof OperationFailure ? error.results : [],
        error: toError(error),
      };
    }
  }

  #runCommitHooks(changeSet: ChangeSet, context: CommitContext, remote: boolean): void {
    for (const entry of [...this.#hooks]) {
      if (remote && !entry.trusted) {
        continue;
      }

      let result: CommitHookResult;

      try {
        result = entry.hook(changeSet, context);
      } catch (error) {
        this.#events.report(error, 'commit hook');
        throw new CommitRejectedError('A commit hook failed.', error);
      }

      if (result !== undefined) {
        throw new CommitRejectedError(result.reject);
      }
    }
  }

  #derivationContext(
    staged: RecordOverlay,
    operations: readonly ChangeOperation[],
  ): CommitDerivationContext {
    return {
      operations,
      committed: this.#store.records,
      record: (key) => staged.get(key),
      records: () => staged.values(),
      element: (id) => {
        const record = staged.get(recordKey('element', id));
        return record?.kind === 'element' ? record : undefined;
      },
      isKnown: (element) => this.#types.isKnown(element),
      updateElement: (id, patch) => this.#writer.updateElement(id, patch, staged),
      deleteElement: (id) => this.#writer.deleteElement(id, staged),
      deleteRecord: (key) => {
        staged.delete(key);
      },
    };
  }

  #commitDraft(draft: TransactionDraft<Definitions>, options: TransactionOptions): void {
    const changedKeys = draft.records.changedKeys();
    const before = draft.records.before;
    const staged = new RecordOverlay(this.#store.records);
    // Unchanged since the draft captured its records: stage as-is, else rebase as patches.
    const unchangedBase = [...changedKeys].every(
      (key) => before.get(key) === this.#store.records.get(key),
    );

    if (unchangedBase) {
      for (const key of changedKeys) {
        const value = draft.records.get(key);

        if (value !== undefined) {
          staged.set(key, value);
        } else if (this.#store.records.has(key)) {
          staged.delete(key);
        }
      }
    } else {
      const draftDiff = makeRecordDiff(before, draft.records, changedKeys);

      for (const operation of draftDiff.operations) {
        if (operation.op === 'put') {
          const key = recordKey(operation.record.kind, operation.record.id);

          if (before.get(key) === undefined && staged.has(key)) {
            throw new DuplicateIdError(
              `${operation.record.kind} id "${operation.record.id}" was created by another transaction.`,
            );
          }
        }

        applyOperation(staged, operation, 'reject', this.#normalizers);
      }
    }

    const origin = normalizeOrigin(options.origin ?? { kind: 'local-api' });
    const enforced = ENFORCED_ORIGINS.has(origin.kind);
    const intended = makeRecordDiff(this.#store.records, staged, changedKeys);

    if (enforced) {
      this.#deps.permissions.enforce(
        intended.operations,
        lookupFromMap(this.#store.records),
        lookupFromMap(staged),
      );
    }

    const derivedKeys = enforced
      ? runCommitDerivations(this.#deps.derivations(), {
          intended: intended.operations,
          changedKeys,
          diff: (keys) => makeRecordDiff(this.#store.records, staged, keys).operations,
          context: (operations) => this.#derivationContext(staged, operations),
        })
      : [];
    const allKeys = derivedKeys.length === 0 ? changedKeys : [...changedKeys, ...derivedKeys];
    validateRecordChanges(this.#store.records, staged, allKeys);
    const diff =
      derivedKeys.length === 0 ? intended : makeRecordDiff(this.#store.records, staged, allKeys);

    if (diff.operations.length === 0) {
      return;
    }

    const id = options.id ?? this.#deps.nextId();

    if (this.#store.log.has(id)) {
      throw new ValidationError(`Transaction id "${id}" has already been used.`);
    }

    const changeSet = createDerivedChangeSet(id, origin, diff.operations, options.previewId);

    if (enforced && this.#hooks.size > 0) {
      this.#runCommitHooks(
        changeSet,
        {
          origin,
          actor: this.#deps.permissions.api.actor(),
          previous: lookupFromMap(this.#store.records),
          next: lookupFromMap(staged),
        },
        false,
      );
    }

    this.#store.commit(staged, changeSet, {
      ...(options.label === undefined ? {} : { label: options.label }),
      ...(options.history === undefined ? {} : { history: options.history }),
      ...(options.mergeKey === undefined ? {} : { mergeKey: options.mergeKey }),
    });
  }

  /** Drops text box fields that equal the local recomputation, so content edits need no resize. */
  #withoutDerivedText(
    operations: readonly ChangeOperation[],
    staged: RecordCollectionView,
  ): readonly ChangeOperation[] {
    return operations.map((operation) => {
      if (operation.op !== 'patch' || operation.kind !== 'element') {
        return operation;
      }

      const before = this.#store.records.get(recordKey('element', operation.id));
      const after = staged.get(recordKey('element', operation.id));

      if (before?.kind !== 'element' || after?.kind !== 'element' || !this.#types.isKnown(after)) {
        return operation;
      }

      const derived = this.#deps.text.derivedFields(before, after);

      if (derived.length === 0) {
        return operation;
      }

      const set = { ...operation.set };

      for (const field of derived) {
        delete set[field];
      }

      return { ...operation, set };
    });
  }

  #commitDeferredDraft(draft: TransactionDraft<Definitions>, options: TransactionOptions): void {
    if (this.#store.disposed) {
      this.#events.report(new DisposedError(), 'deferred transaction');
      return;
    }

    try {
      this.#commitDraft(draft, options);
    } catch (error) {
      const normalizedError = toError(error);
      const id = options.id ?? this.#deps.nextId();
      this.#publishRejected(id, normalizedError);
      this.#events.report(normalizedError, 'deferred transaction');
    }
  }

  #runTransactionCallback<Result>(
    operation: (transaction: TransactionApi<Definitions>) => Result,
    transaction: TransactionApi<Definitions>,
  ): Result {
    const result = operation(transaction);

    if (isPromiseLike(result)) {
      throw new ValidationError('Transactions must complete synchronously.');
    }

    return result;
  }

  #publishRejected(id: string, error: Error): void {
    this.#events.afterDispatch(() =>
      this.#events.dispatchBatch([createInternalEvent('transaction.rejected', { id, error })]),
    );
  }
}
