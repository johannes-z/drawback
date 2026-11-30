import type { AbortSignalLike } from './types.js';

export interface AbortControllerLike {
  readonly signal: AbortSignalLike;
  abort(): void;
}

class SimpleSignal implements AbortSignalLike {
  aborted = false;
  readonly #listeners = new Set<() => void>();

  addEventListener(_type: 'abort', listener: () => void): void {
    this.#listeners.add(listener);
  }

  removeEventListener(_type: 'abort', listener: () => void): void {
    this.#listeners.delete(listener);
  }

  fire(): void {
    if (this.aborted) {
      return;
    }

    this.aborted = true;

    for (const listener of [...this.#listeners]) {
      listener();
    }
  }
}

export function createAbortController(): AbortControllerLike {
  const Native = (globalThis as { AbortController?: new () => AbortControllerLike })
    .AbortController;

  if (Native !== undefined) {
    return new Native();
  }

  const signal = new SimpleSignal();
  return { signal, abort: () => signal.fire() };
}
