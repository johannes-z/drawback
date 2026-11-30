import type { CommitDerivation } from '../tx/derivation.js';
import type { BindingsController } from './bindings.js';

/** Re-derives connectors bound to changed elements and unbinds ends whose target went away. */
export function bindingDerivation(bindings: BindingsController): CommitDerivation {
  return {
    id: 'bindings',
    derive: (context) =>
      bindings.deriveCommit(
        { get: (key) => context.record(key) },
        context.operations,
        (id, patch) => context.updateElement(id, patch),
      ),
  };
}
