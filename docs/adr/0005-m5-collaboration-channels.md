# ADR 0005: M5 collaboration channels, overlays and laser pointer

- Status: accepted
- Date: 2026-11-29
- Milestone: M5 ([architecture](../architecture.md))

## Context

M1–M4 produced committed change sets, local history and permission enforcement. Collaboration additionally needs transient channels (live gesture previews, cursors, selections, laser pointers), a way to draw them, change sets precise enough not to clobber concurrent edits, and proof that two editors converge through public APIs only — without the library owning any transport.

## Decisions

1. **Three channels, no transport.** Persistent change sets (`document.onChange` / `sync.applyChanges`), transient interaction previews (`interaction.preview` / `interactions.applyRemotePreview`) and presence (`presence.onLocalChange` / `presence.update`) are separate APIs with plain JSON payloads. Hosts choose transport, throttling and delivery guarantees.
2. **Leaf paths.** Change sets patch `props`, `style`, `data`, `label` and `permissions` at leaf level (up to 6 levels) so concurrent edits to different keys merge. Objects whose keys contain dots, are numeric, empty or unsafe are replaced as a whole (namespaced `data` keys keep working). Arrays stay atomic.
3. **Preview linkage and honest results.** Gesture commits carry `previewId`; receivers drop the matching remote preview when the commit arrives. `applyChanges` during event dispatch returns `queued` instead of a predicted result. Local commits reuse the already-validated diff instead of renormalizing it.
4. **Loads reset the change log.** `document.load` is exempt from the change-set operation limit and resets the change log; `changesSince` before a load throws `RevisionUnavailableError`, so hosts resync via snapshots.
5. **Local gesture wins** by default when a remote change touches an element in an active gesture; `interactions.onConflict` can return `cancel` or `rebase` (translate gestures). Remote deletes always remove the element from the gesture.
6. **Remote previews and presence are render-only.** They never enter documents, history, change logs, hit testing or selection, and respect local `core.view` filtering. Payloads are validated with size limits.
7. **Overlays** are core state (`editor.overlays`: kind, world/screen space, band, data, owner, expiry) rendered by kind renderers in the canvas package. Remote cursors, selections, viewports and laser trails are overlays owned by `presence:<peerId>`, so `presence.remove(peerId)` clears everything a peer left behind.
8. **Laser pointer** is a built-in tool (`core.laser`, K) built on overlays and presence, gated by `core.transient.laser`, available in view mode, and never mutates the document.
9. The **multiplayer demo** (`apps/multiplayer`) contains both an in-memory adapter (latency, jitter, drop simulation) and a `BroadcastChannel` adapter; neither is part of a library package.

## Consequences

Hosts integrate collaboration with three small subscriptions and three apply calls, and replace Fumble's JSON-diffing, per-frame tweening and DOM cursor workarounds. Conflicts are last-writer-wins per leaf; no CRDT guarantees are claimed. Lost messages require host-level resync (snapshot), which the demo performs on reconnect.
