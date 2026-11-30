# ADR 0015: Core structure: derivation pipeline, editor slices, smaller modules

- Status: accepted
- Date: 2026-11-30

## Context

`@drawback/core` keeps long-lived state in controller classes behind plain-object APIs. The classes were fine. Two structural problems were not:

- `EditorInstance` was a 3,600-line module that hand-ordered the commit derivations (images, text, frames, bindings, group cleanup) and fed them inconsistent inputs.
- Controllers reached into the whole editor (`this.host.editor…`, 204 places in 27 files), so the dependency graph was implicit and no controller could be tested without a full editor.

## Decisions

1. **Commit derivations are an ordered list of plain steps** (`tx/derivation.ts`). Each `CommitDerivation` gets a context with the transaction's operations and staged records, and returns the record keys it changed. Every step sees the intended changes plus earlier steps' changes. The editor lists the steps in one place:
   1. images (size from the asset)
   2. text (refit boxes and labels)
   3. frames (move and delete children, membership)
   4. bindings (connectors follow)
   5. empty groups

   Each step lives next to its domain (`image/derivation.ts`, `text/derivation.ts`, `frames/derivation.ts`, `bindings/derivation.ts`, `groups/cleanup.ts`). Remote changes are still never derived.

2. **Controllers declare the editor API they use.**
   - `EditingHost<Editor>` is generic. `EditorSlice<{ elements: 'get' | 'boundsFor'; transact: true }>` picks namespaces and members, and the compiler rejects anything outside the slice.
   - Controllers that hand the editor to public extension points keep the full editor, with the reason documented: the input router (element hooks), links, permissions, tools, snapping, clipboard and io.
   - Tests can construct a controller from a stub (see `frames.test.ts`).
3. **Pure code and types moved out of the largest modules:**
   - `editor.ts`: record staging, diffing, patching and element events moved to `tx/staging.ts`, `tx/record-diff.ts`, `tx/record-patch.ts` and `tx/element-events.ts`.
   - `assets.ts`: `assets/types.ts`, `assets/references.ts`, `assets/sniff.ts` and `assets/abort.ts`.
   - `text.ts`: `text/types.ts` and `text/label-geometry.ts`.
   - `router.ts`: `input/handle-sessions.ts`.

   Modules re-export their public types, so import paths are unchanged.

4. **Private members are `#private`.** Privacy now also holds at runtime and in plain JavaScript. A `private constructor` stays, since there is no `#constructor`.

## Consequences

- Adding a derivation (as frames did) means writing one step and adding it to the list.
- `editor.ts` shrank from 3,635 to about 2,900 lines, `assets.ts` from 1,278 to 983, `text.ts` from 1,037 to 881 and `router.ts` from 1,171 to 961.
- The public API and API reports are unchanged. Benchmarks are within run-to-run noise.
