import { recordKey } from '../model/records.js';
import type { CommitDerivation } from '../tx/derivation.js';
import type { FramesController } from './frames.js';

/** Moves and deletes frame children with their frame, and keeps membership up to date. */
export function frameDerivation(frames: FramesController): CommitDerivation {
  return {
    id: 'frames',
    derive: (context) =>
      frames
        .deriveCommit(context.operations, {
          get: (id) => context.element(id),
          update: (id, patch) => context.updateElement(id, patch),
          remove: (id) => context.deleteElement(id),
        })
        .map((id) => recordKey('element', id)),
  };
}
