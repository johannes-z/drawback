import type { HistoryMode, LoadOptions } from '../editor.js';
import { DisposedError } from '../errors.js';
import { createInternalEvent, type EventHub } from '../events.js';
import { asDocumentId, asGroupId, asLayerId, type ElementId } from '../model/ids.js';
import { deepFreeze, freezeJson } from '../model/json.js';
import {
  createDefaultLayer,
  DOCUMENT_FORMAT,
  DOCUMENT_FORMAT_VERSION,
  normalizeSnapshot,
  recordKey,
  validateRecordChanges,
  validateRecordCollection,
} from '../model/records.js';
import type { TypeRegistry } from '../model/type-registry.js';
import type { DocumentRecord, DocumentSnapshot, ElementRecord } from '../model/types.js';
import type { ElementRuntimeStore } from '../runtime/element-runtime.js';
import { ChangeLog } from './change-log.js';
import {
  createDerivedChangeSet,
  normalizeOrigin,
  operationId,
  operationKind,
  type ChangeSet,
} from './change-set.js';
import { makeElementEvents } from './element-events.js';
import { makeRecordDiff, sortRecords } from './record-diff.js';
import { RecordOverlay, type RecordMap } from './staging.js';

/** How history records a commit. */
export interface CommitInfo {
  readonly label?: string;
  readonly history?: HistoryMode;
  readonly mergeKey?: string;
}

export interface DocumentStoreDependencies {
  readonly types: TypeRegistry;
  readonly events: EventHub;
  readonly runtime: ElementRuntimeStore;
  nextId(): string;
  /** Updates derived state after a change, before its events. */
  onChange(changeSet: ChangeSet, previous: RecordMap, records: RecordMap): void;
  /** Rebuilds derived state for a loaded document, before its events. */
  onLoad(records: RecordMap): void;
}

function metadataOf({ meta, types }: DocumentSnapshot): Pick<DocumentSnapshot, 'meta' | 'types'> {
  return deepFreeze({
    ...(meta === undefined ? {} : { meta }),
    ...(types === undefined ? {} : { types }),
  });
}

function changedIds(changeSet: ChangeSet, kind: 'layer' | 'group'): Set<string> {
  return new Set(
    changeSet.ops.filter((operation) => operationKind(operation) === kind).map(operationId),
  );
}

/** The committed document: its records, revision and change log. Every change goes through here. */
export class DocumentStore {
  readonly log: ChangeLog;
  #records: RecordMap;
  #id: DocumentSnapshot['id'];
  #metadata: Pick<DocumentSnapshot, 'meta' | 'types'> = {};
  #disposed = false;
  readonly #deps: DocumentStoreDependencies;

  constructor(
    snapshotInput: unknown,
    maxChangeLogEntries: number | undefined,
    dependencies: DocumentStoreDependencies,
  ) {
    this.log = new ChangeLog(maxChangeLogEntries);
    this.#deps = dependencies;

    if (snapshotInput === undefined) {
      this.#id = asDocumentId(dependencies.nextId());
      const layer = createDefaultLayer(dependencies.nextId());
      this.#records = validateRecordCollection([layer]);
    } else {
      const snapshot = normalizeSnapshot(snapshotInput, dependencies.types.definitions);
      this.#id = snapshot.id;
      this.#metadata = metadataOf(snapshot);
      this.#records = validateRecordCollection(snapshot.records);
    }
  }

  /** The committed records by key (`element:<id>`). Replaced on load, so do not keep it. */
  get records(): ReadonlyMap<string, DocumentRecord> {
    return this.#records;
  }

  get id(): string {
    return this.#id;
  }

  get revision(): number {
    return this.log.revision;
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  assertActive(): void {
    if (this.#disposed) {
      throw new DisposedError();
    }
  }

  element(id: string): ElementRecord | undefined {
    const record = this.#records.get(recordKey('element', id));
    return record?.kind === 'element' ? record : undefined;
  }

  snapshot(
    records: Iterable<DocumentRecord> = this.#records.values(),
    freeze: <T>(value: T) => T = freezeJson,
  ): DocumentSnapshot {
    this.assertActive();
    // Stored records are already deeply frozen, and freezeJson stops at them.
    return freeze({
      format: DOCUMENT_FORMAT,
      formatVersion: DOCUMENT_FORMAT_VERSION,
      id: this.#id,
      records: sortRecords([...records]),
      ...this.#metadata,
    });
  }

  /** Commits the staged records that `changeSet` touches. */
  commit(staged: RecordOverlay, changeSet: ChangeSet, info: CommitInfo = {}): void {
    if (changeSet.ops.length === 0) {
      this.log.remember(changeSet.id);
      return;
    }

    const previous: RecordMap = new Map();

    for (const operation of changeSet.ops) {
      const key = recordKey(operationKind(operation), operationId(operation));
      const before = this.#records.get(key);
      const after = staged.get(key);

      if (before !== undefined) {
        previous.set(key, before);
      }

      if (after === undefined) {
        this.#records.delete(key);
      } else {
        this.#records.set(key, after);
      }
    }

    this.#deps.types.handleChange(changeSet, previous, this.#records);
    this.#deps.onChange(changeSet, previous, this.#records);
    const runtimeIds = this.#deps.runtime.clearRemoved(this.#records);
    this.log.append(changeSet);
    this.#deps.events.dispatchBatch(this.#changeEvents(changeSet, previous, info, runtimeIds));
  }

  load(snapshotInput: unknown, options: LoadOptions = {}): void {
    this.assertActive();
    const { events, types, runtime } = this.#deps;
    const snapshot = normalizeSnapshot(snapshotInput, types.definitions);
    const origin = normalizeOrigin(options.origin ?? { kind: 'load' });

    events.afterDispatch(() => {
      if (this.#disposed) {
        events.report(new DisposedError(), 'deferred document load');
        return;
      }

      const previous = this.#records;
      const next = validateRecordCollection(snapshot.records);
      const diff = makeRecordDiff(previous, next);
      const changeSet = createDerivedChangeSet(this.#deps.nextId(), origin, diff.operations);
      const runtimeIds = runtime.clear();
      types.clearUnresolved();
      this.#records = next;
      this.#id = snapshot.id;
      this.#metadata = metadataOf(snapshot);
      this.#deps.onLoad(next);

      if (changeSet.ops.length === 0) {
        this.log.remember(changeSet.id);
      } else {
        this.log.append(changeSet);
      }

      const revision = this.log.revision;
      events.dispatchBatch([
        ...(changeSet.ops.length === 0 ? [] : this.#changeEvents(changeSet, previous, {})),
        ...(runtimeIds.length === 0
          ? []
          : [createInternalEvent('element.runtime', { ids: runtimeIds })]),
        createInternalEvent('document.load', {
          snapshot,
          ...(options.keepHistory === true ? { keepHistory: true } : {}),
        }),
      ]);
      // Listeners may have committed changes since; those stay available.
      this.log.dropUntil(revision);
    });
  }

  /** Commits records that a newly registered element type normalized. */
  migrate(replacements: ReadonlyMap<string, DocumentRecord>): void {
    const staged = new RecordOverlay(this.#records);

    for (const [key, record] of replacements) {
      staged.set(key, record);
    }

    validateRecordChanges(this.#records, staged, replacements.keys());
    const diff = makeRecordDiff(this.#records, staged, replacements.keys());
    this.commit(
      staged,
      createDerivedChangeSet(this.#deps.nextId(), { kind: 'migration' }, diff.operations),
    );
  }

  dispose(): void {
    this.#disposed = true;
    this.#records.clear();
    this.log.dispose();
  }

  #changeEvents(
    changeSet: ChangeSet,
    previous: RecordMap,
    info: CommitInfo,
    runtimeIds: readonly ElementId[] = [],
  ): readonly ReturnType<typeof createInternalEvent>[] {
    const revision = this.log.revision;
    const listeners = new Set(
      (['element.create', 'element.update', 'element.delete'] as const).filter((name) =>
        this.#deps.events.hasListeners(name),
      ),
    );
    const layerIds = [...changedIds(changeSet, 'layer')].map((id) => asLayerId(id));
    const groupIds = [...changedIds(changeSet, 'group')].map((id) => asGroupId(id));
    const event = Object.freeze({ changeSet, revision });
    return [
      ...(listeners.size === 0
        ? []
        : makeElementEvents(changeSet, previous, this.#records, revision, listeners)),
      ...(runtimeIds.length === 0
        ? []
        : [createInternalEvent('element.runtime', { ids: runtimeIds })]),
      ...(layerIds.length === 0
        ? []
        : [createInternalEvent('layer.change', { ids: layerIds, changeSet })]),
      ...(groupIds.length === 0
        ? []
        : [createInternalEvent('group.change', { ids: groupIds, changeSet })]),
      createInternalEvent('document.change', event),
      createInternalEvent('transaction.commit', Object.freeze({ ...event, ...info })),
    ];
  }
}
