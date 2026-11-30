export class CanvasError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
  }
}

export class ValidationError extends CanvasError {
  constructor(message: string, cause?: unknown) {
    super('VALIDATION_ERROR', message, cause === undefined ? undefined : { cause });
  }
}

export class NotFoundError extends CanvasError {
  constructor(message: string) {
    super('NOT_FOUND', message);
  }
}

export class DuplicateIdError extends CanvasError {
  constructor(message: string) {
    super('DUPLICATE_ID', message);
  }
}

export class UnknownTypeError extends CanvasError {
  constructor(message: string) {
    super('UNKNOWN_TYPE', message);
  }
}

export class DisposedError extends CanvasError {
  constructor() {
    super('DISPOSED', 'The editor has been disposed.');
  }
}

export class RevisionUnavailableError extends CanvasError {
  constructor(message: string) {
    super('REVISION_UNAVAILABLE', message);
  }
}

export class AnimationCancelledError extends CanvasError {
  constructor(message = 'The viewport animation was superseded.') {
    super('ANIMATION_CANCELLED', message);
  }
}

export class CapabilityError extends CanvasError {
  constructor(message: string) {
    super('CAPABILITY_DENIED', message);
  }
}

export class UnavailableToolError extends CanvasError {
  constructor(message: string) {
    super('TOOL_UNAVAILABLE', message);
  }
}

export class PermissionDeniedError extends CanvasError {
  readonly capability: string;
  readonly target: string;

  constructor(capability: string, target: string, message?: string) {
    super('PERMISSION_DENIED', message ?? `Permission "${capability}" is denied for ${target}.`);
    this.capability = capability;
    this.target = target;
  }
}

export class PendingAssetsError extends CanvasError {
  readonly assetIds: readonly string[];

  constructor(assetIds: readonly string[]) {
    super(
      'PENDING_ASSETS',
      `Assets are still pending upload: ${assetIds.join(', ')}. Await assets.flush() or pass { pendingAssets: 'omit' | 'keep' }.`,
    );
    this.assetIds = Object.freeze([...assetIds]);
  }
}

/** A `transactions.onBeforeCommit` hook vetoed the change; `message` is the hook's reason. */
export class CommitRejectedError extends CanvasError {
  constructor(reason: string, cause?: unknown) {
    super('COMMIT_REJECTED', reason, cause === undefined ? undefined : { cause });
  }
}

/** `error` as an `Error` (non-errors are wrapped with their string form). */
export function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
