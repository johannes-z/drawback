import { RevisionUnavailableError, ValidationError } from '../errors.js';
import type { ChangeSet } from './change-set.js';

/** Document revisions, the most recent change sets, and the transaction ids already used. */
export class ChangeLog {
  readonly #entries: { readonly revision: number; readonly changeSet: ChangeSet }[] = [];
  readonly #seen = new Set<string>();
  readonly #maxEntries: number;
  #revision = 0;
  #oldestRetained = 0;

  constructor(maxEntries = 1_000) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new ValidationError('maxChangeLogEntries must be a positive integer.');
    }

    this.#maxEntries = maxEntries;
  }

  get revision(): number {
    return this.#revision;
  }

  /** Whether a transaction with this id was already committed. */
  has(id: string): boolean {
    return this.#seen.has(id);
  }

  append(changeSet: ChangeSet): void {
    this.#revision += 1;
    this.remember(changeSet.id);
    this.#entries.push({ revision: this.#revision, changeSet });

    if (this.#entries.length > this.#maxEntries) {
      const removed = this.#entries.splice(0, this.#entries.length - this.#maxEntries);
      this.#oldestRetained = removed.at(-1)?.revision ?? this.#oldestRetained;
    }
  }

  remember(id: string): void {
    this.#seen.add(id);

    while (this.#seen.size > this.#maxEntries * 2) {
      const oldest = this.#seen.values().next().value as string | undefined;

      if (oldest === undefined) {
        break;
      }

      this.#seen.delete(oldest);
    }
  }

  since(revision: number): readonly ChangeSet[] {
    if (!Number.isInteger(revision) || revision < 0 || revision > this.#revision) {
      throw new ValidationError(`Invalid document revision "${revision}".`);
    }

    if (revision < this.#oldestRetained) {
      throw new RevisionUnavailableError(
        `Changes before revision ${this.#oldestRetained} are no longer retained.`,
      );
    }

    return this.#entries
      .filter((entry) => entry.revision > revision)
      .map((entry) => entry.changeSet);
  }

  /** Drops the changes up to `revision`. */
  dropUntil(revision: number): void {
    const kept = this.#entries.findIndex((entry) => entry.revision > revision);
    this.#entries.splice(0, kept < 0 ? this.#entries.length : kept);
    this.#oldestRetained = Math.max(this.#oldestRetained, revision);
  }

  dispose(): void {
    this.#entries.length = 0;
    this.#seen.clear();
  }
}
