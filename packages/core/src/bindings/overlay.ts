import type { EditorSlice } from '../editing-host.js';
import type { Modifiers } from '../input/types.js';
import type { BindingCandidate, BindingCandidateOptions } from './bindings.js';

export const BINDING_CANDIDATE_OVERLAY = 'core.binding-candidate';

/** Shows (or clears, with `undefined`) the binding candidate highlight and the target's anchors. */
export function showBindingCandidate(
  editor: EditorSlice<{ overlays: 'add' | 'get' | 'remove' | 'update' }>,
  candidate: BindingCandidate | undefined,
): void {
  if (candidate === undefined) {
    editor.overlays.remove(BINDING_CANDIDATE_OVERLAY);
    return;
  }

  const data = {
    elementId: candidate.binding.elementId,
    mode: candidate.binding.mode,
    point: { x: candidate.point.x, y: candidate.point.y },
    anchors: candidate.anchors.map((anchor) => ({
      id: anchor.id,
      x: anchor.point.x,
      y: anchor.point.y,
    })),
    ...(candidate.binding.mode === 'anchor' ? { anchor: candidate.binding.anchor } : {}),
  };

  if (editor.overlays.get(BINDING_CANDIDATE_OVERLAY) === undefined) {
    editor.overlays.add({
      id: BINDING_CANDIDATE_OVERLAY,
      kind: BINDING_CANDIDATE_OVERLAY,
      band: 'above',
      owner: 'core.bindings',
      data,
    });
  } else {
    editor.overlays.update(BINDING_CANDIDATE_OVERLAY, { data });
  }
}

/** Elbow arrows end at outlines; Alt binds any arrow to the exact point under the pointer. */
export function gestureBindingOptions(
  elbowed: boolean,
  modifiers: Modifiers,
): BindingCandidateOptions {
  return { exact: modifiers.alt, ...(elbowed ? { modes: ['anchor', 'boundary'] } : {}) };
}

export function bindingDisabled(
  editor: EditorSlice<{ bindings: 'options' }>,
  modifiers: Modifiers,
): boolean {
  const options = editor.bindings.options();

  if (!options.enabled) {
    return true;
  }

  switch (options.disableModifier) {
    case 'mod':
      return modifiers.mod;
    case 'alt':
      return modifiers.alt;
    case 'shift':
      return modifiers.shift;
    case 'none':
      return false;
  }
}
