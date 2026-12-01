# ADR 0012: M12 Fumble pilot and v1.0

- Status: accepted
- Date: 2026-11-29
- Milestone: M12 ([architecture](../architecture.md))

## Context

The Fumble VTT (`excali-vtt`) ran on a vendored Excalidraw with three source patches and the workarounds listed in the architecture document Appendix A. Its server re-implemented a permission policy on Excalidraw element JSON, re-banded layers with fractional indexes and leaked GM-layer images to players. M12 replaces that board with drawback and fixes what the pilot shows is missing before freezing the API at 1.0.0.

## Decisions

1. **Server authority with `core`.** The server runs one headless editor per loaded scene and applies client change sets with `sync.applyChanges(cs, { trust: 'checked', actor })`. Enforcement evaluates the given actor through the resolver (`canAs` semantics) and ignores local mode restrictions. Applied results return the committed `changeSet`.
2. **Projection is stateless.** `sync.project(changeSet, actor, { transform })` derives what a viewer may see from the committed change set (its previous values give the state before) and the current document. Visibility changes become `put`/`delete`; assets follow the visibility of the elements that reference them; a `transform` can rewrite or hide records (Fumble hides links). It must run inside `document.onChange` or right after `applyChanges`. `document.snapshotFor` and `interactions.project` use the same rules.
3. **Resolvers read the evaluated state** through `PermissionResolverContext.get`, so a resolver gives the right answer for the "before" state of a projection and for staged commits.
4. **Commit hooks** (`transactions.onBeforeCommit`) veto commits with a reason (`CommitRejectedError`, `transaction.rejected`). They run for local origins; hooks registered with `{ trusted: true }` also run for checked remote changes, with the remote actor in the context.
5. **Links are document data plus a scheme registry** (`editor.links`). `javascript:`, `data:`, `vbscript:` and `file:` can never be allowed. The canvas opens links on Mod+click and through a badge. Spec: [links](../spec/links.md).
6. **`elements.setCreateData`** stamps host data (Fumble's owner) on every element an editor creates, including paste and duplicate, so ownership exists from the first local commit.
7. **The default UI hides individual main menu items** (`menu:<id>`) and the layers add button (`layers:add`).
8. **Fumble consumes the packages with `bun link`** and builds them before its own dev and binary builds. Its compiler checks the linked sources (`customConditions: ["source"]`) without errors.
9. **1.0.0.** All five packages move to 1.0.0 through a changeset. The API reports in `etc/` are the frozen surface; additive changes are minor, removals or signature changes major.
   _Superseded: the packages went back to 0.x while the API still changes often, and 1.0.0 was never kept on npm ([releasing](../releasing.md))._

## Appendix A verification (excali-vtt, `git grep` over `packages/`)

| Workaround                                         | Check                                | Result                                                           |
| -------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------- |
| Vendored Excalidraw and its patches                | `@excalidraw`, `vendor/excalidraw`   | 0                                                                |
| `customData` layers, `updateScene` tweening        | `customData`, `updateScene`          | 0                                                                |
| Base64 files map                                   | `BinaryFiles`                        | 0                                                                |
| Fractional-index layer re-banding                  | `fractional-indexing`, `layerOrder`  | 0                                                                |
| Hidden mounted editors                             | `hiddenScene`, `MAX_MOUNTED_SCENES`  | 0                                                                |
| Font and Preact globals                            | `EXCALIDRAW_ASSET_PATH`, `IS_PREACT` | 0                                                                |
| Capture-phase paste/drop interception on the board | `onPasteCapture`, `onDropCapture`    | 1: the audio-track drop target over the scene, not board input   |
| `!important` board CSS                             | `!important`                         | 3: side drawer background and note editor padding, not board CSS |

Where each workaround went:

- Rollback patch and move-only patches → resolver capabilities (`core.move` without `core.resize`) plus `fumbleCommitRules` on client and server.
- Link-edit patch → `editor.links`.
- Hidden Excalidraw UI → `<DefaultEditor hidden>` and registries.
- Capture-phase paste/drop and forced selection tool → `clipboard.onBeforePaste`, `tools.setAvailable`.
- `BinaryFiles` diffing and base64 images → asset records with an uploader; files under `<room>/board-assets`.
- JSON diffs of drag increments, per-frame tweening and fake laser collaborators → `interaction.preview` / `applyRemotePreview` and `presence`.
- Hidden mounted editors → an MRU cache of editors, one mounted view.
- Fractional-index re-banding → three real layer records.
- GM-layer image leak → `assets.referencedBy({ visibleTo })` gating `GET board-assets`, plus projection.

## Consequences

Fumble's board code shrank to a shared rule module, a scene host and a thin client. GM-only elements, their images and hidden links never leave the server; this is covered by server tests and a two-browser Playwright suite in excali-vtt. The server cost is about 0.2 ms per change for 10 viewers on a 10,000-element scene.

Limitations: Fumble uses fixed layers only; there is no migration from the Excalidraw-era storage (it was deleted); the packages are versioned 1.0.0 locally and not published to npm; the `definePlugin` lifecycle of the architecture document §9 remains backlog (registries exist individually); links pointing at elements whose visibility changes are not re-sent until the linking element changes or the viewer resyncs.
