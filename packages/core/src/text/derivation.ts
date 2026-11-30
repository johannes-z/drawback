import { recordKey } from '../model/records.js';
import { elementIdsOf, type CommitDerivation } from '../tx/derivation.js';
import type { TextController } from './text.js';

/** Refits text boxes and labelled shapes whose text, font or size changed in a local commit. */
export function textDerivation(text: TextController): CommitDerivation {
  return {
    id: 'text',
    derive: (context) =>
      text
        .deriveCommit(
          elementIdsOf(context.operations),
          (id) => {
            const element = context.element(id);
            return element !== undefined && context.isKnown(element) ? element : undefined;
          },
          (id, patch) => context.updateElement(id, patch),
        )
        .map((id) => recordKey('element', id)),
  };
}
