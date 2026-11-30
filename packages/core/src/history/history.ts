import { ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { TransactionCommitEvent } from '../events.js';
import { asElementId, type ElementId } from '../model/ids.js';
import { deepEqualJson, deepFreeze } from '../model/json.js';
import type { DocumentRecord, JsonValue, RecordKind } from '../model/types.js';
import {
  createChangeSet,
  type ChangeOperation,
  type ChangeOrigin,
  type ChangeSet,
} from '../tx/change-set.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  document: 'get';
  elements: 'get';
  events: 'on';
  sync: 'applyChanges';
}>;

export interface HistoryEntry {
  readonly id: string;
  readonly label?: string;
  readonly origin: ChangeOrigin;
  readonly changeSet: ChangeSet;
  readonly selectionBefore: readonly ElementId[];
  readonly mergeKey?: string;
  readonly timestamp: number;
}

export interface HistoryChangeEvent {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoSize: number;
  readonly redoSize: number;
}

export interface HistoryConflictEvent {
  readonly entryId: string;
  readonly direction: 'undo' | 'redo';
  readonly skipped: readonly string[];
  readonly error?: Error;
}

export type HistoryDirection = 'undo' | 'redo';

export interface HistoryPolicy {
  record?(event: TransactionCommitEvent): 'record' | 'skip' | 'merge' | 'amend' | undefined;
  invert?(
    entry: HistoryEntry,
    direction: HistoryDirection,
  ):
    | {
        readonly ops: readonly ChangeOperation[];
        readonly skipped: readonly string[];
      }
    | undefined;
}

export interface HistoryApi {
  undo(): boolean;
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  clear(): void;
  setLimit(limit: number): void;
  limit(): number;
  setMergeWindow(milliseconds: number): void;
  entries(): readonly HistoryEntry[];
  redoEntries(): readonly HistoryEntry[];
  setPolicy(policy: HistoryPolicy | undefined): void;
  subscribe(listener: (event: HistoryChangeEvent) => void): () => void;
}

interface SelectionAccess {
  get(): readonly ElementId[];
  restore(ids: readonly ElementId[]): void;
}

const RECORDING_ORIGINS = new Set(['local-user', 'local-api', 'plugin']);

function readPath(record: DocumentRecord | undefined, path: string): JsonValue | undefined {
  let value: unknown = record;

  for (const segment of path.split('.')) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }

    value = Object.hasOwn(value, segment) ? Reflect.get(value, segment) : undefined;
  }

  return value as JsonValue | undefined;
}

function writePaths(
  record: DocumentRecord,
  set: Readonly<Record<string, JsonValue | undefined>>,
): DocumentRecord {
  const root = JSON.parse(JSON.stringify(record)) as Record<string, unknown>;

  for (const [path, value] of Object.entries(set)) {
    const segments = path.split('.');
    let target: Record<string, unknown> = root;

    for (const segment of segments.slice(0, -1)) {
      const next = target[segment];

      if (next === null || typeof next !== 'object' || Array.isArray(next)) {
        target[segment] = {};
      }

      target = target[segment] as Record<string, unknown>;
    }

    const last = segments.at(-1) as string;

    if (value === undefined) {
      delete target[last];
    } else {
      target[last] = value;
    }
  }

  return deepFreeze(root) as unknown as DocumentRecord;
}

function operationTarget(operation: ChangeOperation): {
  kind: RecordKind;
  id: string;
} {
  return operation.op === 'put'
    ? { kind: operation.record.kind, id: operation.record.id }
    : { kind: operation.kind, id: operation.id };
}

function patchOnly(changeSet: ChangeSet): boolean {
  return changeSet.ops.every((operation) => operation.op === 'patch');
}

function mergePatchSets(first: ChangeSet, second: ChangeSet): readonly ChangeOperation[] {
  const merged = new Map<
    string,
    {
      kind: RecordKind;
      id: string;
      set: Record<string, JsonValue | undefined>;
      prev: Record<string, JsonValue | undefined>;
    }
  >();

  for (const changeSet of [first, second]) {
    for (const operation of changeSet.ops) {
      if (operation.op !== 'patch') {
        continue;
      }

      const key = `${operation.kind}:${operation.id}`;
      const entry = merged.get(key) ?? {
        kind: operation.kind,
        id: operation.id,
        set: {},
        prev: {},
      };

      for (const [path, value] of Object.entries(operation.set)) {
        if (!Object.hasOwn(entry.set, path)) {
          entry.prev[path] = operation.prev?.[path];
        }

        entry.set[path] = value;
      }

      merged.set(key, entry);
    }
  }

  return [...merged.values()].map((entry) => {
    const unset = Object.keys(entry.set).filter((path) => entry.set[path] === undefined);
    return {
      op: 'patch' as const,
      kind: entry.kind,
      id: entry.id,
      set: entry.set,
      ...(unset.length === 0 ? {} : { unset }),
      prev: entry.prev,
    };
  });
}

export class HistoryController {
  readonly api: HistoryApi;
  #undoStack: HistoryEntry[] = [];
  #redoStack: HistoryEntry[] = [];
  #maximum = 100;
  #mergeWindow = 1_000;
  #policy: HistoryPolicy | undefined;

  readonly #host: EditingHost<HostEditor>;
  readonly #selection: SelectionAccess;

  constructor(host: EditingHost<HostEditor>, selection: SelectionAccess) {
    this.#host = host;
    this.#selection = selection;
    this.api = {
      undo: () => this.#step('undo'),
      redo: () => this.#step('redo'),
      canUndo: () => this.#undoStack.length > 0,
      canRedo: () => this.#redoStack.length > 0,
      clear: () => {
        this.#undoStack = [];
        this.#redoStack = [];
        this.#publish();
      },
      setLimit: (limit) => {
        if (!Number.isInteger(limit) || limit < 0) {
          throw new ValidationError('History limit must be a non-negative integer.');
        }

        this.#maximum = limit;
        this.#trim();
        this.#publish();
      },
      limit: () => this.#maximum,
      setMergeWindow: (milliseconds) => {
        if (!Number.isFinite(milliseconds) || milliseconds < 0) {
          throw new ValidationError('History merge window must be a non-negative number.');
        }

        this.#mergeWindow = milliseconds;
      },
      entries: () => Object.freeze([...this.#undoStack]),
      redoEntries: () => Object.freeze([...this.#redoStack]),
      setPolicy: (policy) => {
        this.#policy = policy;
      },
      subscribe: (listener) => this.#host.editor.events.on('history.change', listener),
    };
  }

  handleCommit(event: TransactionCommitEvent): void {
    const origin = event.changeSet.origin;

    if (origin.kind === 'history') {
      return;
    }

    const mode =
      this.#policy?.record?.(event) ??
      event.history ??
      (RECORDING_ORIGINS.has(origin.kind) ? 'record' : 'skip');

    if (mode === 'amend') {
      this.#amend(event.changeSet);
      return;
    }

    if (mode === 'skip' || this.#maximum === 0) {
      return;
    }

    const now = this.#host.scheduler.now();
    const last = this.#undoStack.at(-1);

    if (
      mode === 'merge' &&
      last !== undefined &&
      event.mergeKey !== undefined &&
      last.mergeKey === event.mergeKey &&
      now - last.timestamp <= this.#mergeWindow &&
      patchOnly(last.changeSet) &&
      patchOnly(event.changeSet)
    ) {
      this.#undoStack[this.#undoStack.length - 1] = Object.freeze({
        ...last,
        changeSet: createChangeSet(
          last.changeSet.id,
          last.changeSet.origin,
          mergePatchSets(last.changeSet, event.changeSet),
        ),
        timestamp: now,
      });
      this.#redoStack = [];
      this.#publish();
      return;
    }

    this.#undoStack.push(
      Object.freeze({
        id: event.changeSet.id,
        origin,
        changeSet: event.changeSet,
        selectionBefore: this.#selection.get(),
        timestamp: now,
        ...(event.label === undefined ? {} : { label: event.label }),
        ...(event.mergeKey === undefined ? {} : { mergeKey: event.mergeKey }),
      }),
    );
    this.#redoStack = [];
    this.#trim();
    this.#publish();
  }

  clear(): void {
    this.#undoStack = [];
    this.#redoStack = [];
    this.#publish();
  }

  #trim(): void {
    if (this.#undoStack.length > this.#maximum) {
      this.#undoStack.splice(0, this.#undoStack.length - this.#maximum);
    }
  }

  #step(direction: HistoryDirection): boolean {
    const source = direction === 'undo' ? this.#undoStack : this.#redoStack;
    const target = direction === 'undo' ? this.#redoStack : this.#undoStack;
    const entry = source.pop();

    if (entry === undefined) {
      return false;
    }

    const inverted = this.#policy?.invert?.(entry, direction) ?? this.#invert(entry, direction);
    target.push(entry);

    if (inverted.ops.length > 0) {
      const result = this.#host.editor.sync.applyChanges(
        createChangeSet(this.#host.nextId(), { kind: 'history' }, inverted.ops),
        { origin: { kind: 'history' }, onMissing: 'skip' },
      );

      if (result.status === 'rejected') {
        this.#host.emit('history.conflict', {
          entryId: entry.id,
          direction,
          skipped: inverted.ops.map((operation) => {
            const { kind, id } = operationTarget(operation);
            return `${kind}:${id}`;
          }),
          error: result.error,
        });
        this.#publish();
        return true;
      }
    }

    if (inverted.skipped.length > 0) {
      this.#host.emit('history.conflict', {
        entryId: entry.id,
        direction,
        skipped: inverted.skipped,
      });
    }

    this.#restoreSelection(entry, direction);
    this.#publish();
    return true;
  }

  #restoreSelection(entry: HistoryEntry, direction: HistoryDirection): void {
    const editor = this.#host.editor;
    const ids =
      direction === 'undo'
        ? entry.selectionBefore
        : entry.changeSet.ops
            .filter((operation) => operationTarget(operation).kind === 'element')
            .filter((operation) => operation.op !== 'delete')
            .map((operation) => asElementId(operationTarget(operation).id));
    this.#selection.restore(ids.filter((id) => editor.elements.get(id) !== undefined));
  }

  #invert(
    entry: HistoryEntry,
    direction: HistoryDirection,
  ): {
    readonly ops: readonly ChangeOperation[];
    readonly skipped: readonly string[];
  } {
    const editor = this.#host.editor;
    const ops: ChangeOperation[] = [];
    const skipped: string[] = [];
    const source = direction === 'undo' ? [...entry.changeSet.ops].reverse() : entry.changeSet.ops;

    for (const operation of source) {
      const { kind, id } = operationTarget(operation);
      const current = editor.document.get(kind, id);
      const label = `${kind}:${id}`;

      if (operation.op === 'put') {
        if (direction === 'undo') {
          if (current !== undefined && deepEqualJson(current, operation.record)) {
            ops.push({ op: 'delete', kind, id });
          } else if (current !== undefined) {
            skipped.push(label);
          }
        } else if (current === undefined) {
          ops.push({ op: 'put', record: operation.record });
        } else {
          skipped.push(label);
        }

        continue;
      }

      if (operation.op === 'delete') {
        if (operation.prev === undefined) {
          skipped.push(label);
        } else if (direction === 'undo') {
          if (current === undefined) {
            ops.push({ op: 'put', record: operation.prev });
          } else {
            skipped.push(label);
          }
        } else if (current !== undefined && deepEqualJson(current, operation.prev)) {
          ops.push({ op: 'delete', kind, id });
        } else if (current !== undefined) {
          skipped.push(label);
        }

        continue;
      }

      if (current === undefined) {
        skipped.push(label);
        continue;
      }

      const set: Record<string, JsonValue | undefined> = {};
      const unset: string[] = [];

      for (const path of Object.keys(operation.set)) {
        const applied = operation.set[path];
        const previous = operation.prev?.[path];
        const expected = direction === 'undo' ? applied : previous;
        const next = direction === 'undo' ? previous : applied;

        if (!deepEqualJson(readPath(current, path), expected)) {
          skipped.push(`${label}.${path}`);
          continue;
        }

        set[path] = next;

        if (next === undefined) {
          unset.push(path);
        }
      }

      if (Object.keys(set).length > 0) {
        ops.push({
          op: 'patch',
          kind,
          id,
          set,
          ...(unset.length === 0 ? {} : { unset }),
        });
      }
    }

    return { ops, skipped };
  }

  /** Applies patches to the `put` records of the newest entries that created them. */
  #amend(changeSet: ChangeSet): void {
    for (const operation of changeSet.ops) {
      if (operation.op !== 'patch') {
        continue;
      }

      for (const stack of [this.#undoStack, this.#redoStack]) {
        for (let index = stack.length - 1; index >= 0; index -= 1) {
          const entry = stack[index] as HistoryEntry;
          const position = entry.changeSet.ops.findIndex(
            (candidate) =>
              candidate.op === 'put' &&
              candidate.record.kind === operation.kind &&
              candidate.record.id === operation.id,
          );

          if (position < 0) {
            continue;
          }

          const put = entry.changeSet.ops[position] as Extract<ChangeOperation, { op: 'put' }>;
          const record = writePaths(put.record, operation.set);
          const ops = [...entry.changeSet.ops];
          ops[position] = { op: 'put', record };
          stack[index] = Object.freeze({
            ...entry,
            changeSet: createChangeSet(entry.changeSet.id, entry.changeSet.origin, ops),
          });
          break;
        }
      }
    }
  }

  #publish(): void {
    this.#host.emit('history.change', {
      canUndo: this.#undoStack.length > 0,
      canRedo: this.#redoStack.length > 0,
      undoSize: this.#undoStack.length,
      redoSize: this.#redoStack.length,
    });
  }
}
