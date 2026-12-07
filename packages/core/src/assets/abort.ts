import type { AbortSignalLike } from './types.js';

export interface AbortControllerLike {
  readonly signal: AbortSignalLike;
  abort(): void;
}

export function createAbortController(): AbortControllerLike {
  // core's lib has no DOM types; every supported runtime provides AbortController.
  const Native = (globalThis as unknown as { AbortController: new () => AbortControllerLike })
    .AbortController;
  return new Native();
}
