import type { DocumentLoadEvent } from '../events.js';
import type { ChangeSet } from './change-set.js';

/** One step that keeps an index or controller in step with committed changes. */
export interface DocumentChangeStep {
  readonly id: string;
  run(changeSet: ChangeSet): void;
}

/** One step that resets an index or controller after a document load. */
export interface DocumentLoadStep {
  readonly id: string;
  run(event: DocumentLoadEvent): void;
}

/**
 * Runs the editor's internal reactions to document changes and loads, in the order they are
 * listed, before any public listener. A failing step is reported and the others still run.
 */
export class DocumentSteps {
  readonly #change: readonly DocumentChangeStep[];
  readonly #load: readonly DocumentLoadStep[];
  readonly #report: (error: unknown, context: string) => void;

  constructor(
    steps: {
      readonly change: readonly DocumentChangeStep[];
      readonly load: readonly DocumentLoadStep[];
    },
    report: (error: unknown, context: string) => void,
  ) {
    this.#change = steps.change;
    this.#load = steps.load;
    this.#report = report;
  }

  change(changeSet: ChangeSet): void {
    for (const step of this.#change) {
      try {
        step.run(changeSet);
      } catch (error) {
        this.#report(error, `document.change:${step.id}`);
      }
    }
  }

  load(event: DocumentLoadEvent): void {
    for (const step of this.#load) {
      try {
        step.run(event);
      } catch (error) {
        this.#report(error, `document.load:${step.id}`);
      }
    }
  }
}
