# Multiplayer integration

The library never opens connections. A host connects editors through its own transport (WebSocket, WebRTC, BroadcastChannel, …) using three channels. `apps/multiplayer/src/sync.ts` is a complete working example.

## 1. Persistent changes

```ts
const LOCAL = new Set(['local-user', 'local-api', 'plugin', 'history']);

editor.document.onChange((changeSet) => {
  if (LOCAL.has(changeSet.origin.kind)) {
    transport.send('changes', editor.sync.stripPreviousValues(changeSet));
  }
});

transport.on('changes', (changeSet, peerId) => {
  const result = editor.sync.applyChanges(changeSet, { origin: { kind: 'remote', peerId } });
  // result.status: 'applied' | 'duplicate' | 'rejected' | 'queued'
});
```

- Only send local origins; remote, load and migration changes are never re-sent, which prevents feedback loops. Remote changes still emit every event, so local UI stays current.
- Change sets carry leaf paths (`props.hp`) so concurrent edits to different keys merge. Same-key conflicts are last-writer-wins in delivery order — ordering, deduplication across reconnects and authorization are host responsibilities.
- Remote changes are trusted by default (M4); pass `{ trust: 'checked' }` for untrusted peers, and `actor` to check them as the sending user. An authoritative server then sends each viewer `sync.project(applied.changeSet, viewer)`; see the [VTT integration guide](./vtt-integration.md).
- Remote changes are not recorded in local history; undo only reverts local changes and skips fields others changed since.
- `queued` means the change was applied after the current event dispatch; the outcome arrives as `document.change` or `transaction.rejected` with the same id.

## 2. Interaction previews

```ts
editor.events.on('interaction.preview', (preview) => transport.send('previews', preview));
transport.on('previews', (preview, peerId) =>
  editor.interactions.applyRemotePreview(peerId, preview),
);
```

Previews are emitted at most once per animation frame; throttle further if needed. Receivers render them (optionally interpolated) but never commit, hit-test or record them. The final commit carries `previewId` and clears the preview automatically; abandoned previews expire (`interactions.configureRemote({ timeout, commitWindow, interpolate })`).

## 3. Presence

```ts
editor.presence.setLocal({ name: 'Alice', color: '#e8590c' });
editor.presence.onLocalChange(({ state, changed }) =>
  transport.send('presence', pick(state, changed)),
);
transport.on('presence', (partial, peerId) => editor.presence.update(peerId, partial));
transport.onDisconnect((peerId) => editor.presence.remove(peerId));
```

Cursor (world coordinates), selection, viewport and laser are tracked automatically (`presence.configure({ track, throttle })`). `presence.remove(peerId)` clears the peer's cursor, selection, laser and previews. Payloads are validated and size-limited; invalid updates are reported through `events.onError` and dropped.

## Joining and resyncing

- New peers request a snapshot (`document.serialize()` from an authoritative peer or server) and apply it with `document.load(snapshot)`.
- After lost messages or reconnects, reload a snapshot. `sync.changesSince(revision)` can replay recent local changes while they are retained; it throws `RevisionUnavailableError` across a load or beyond `maxChangeLogEntries`.
- Editors are fully usable offline; reconnecting should start with a snapshot exchange.

## Concurrency

- If a remote change touches an element the local user is dragging, the local gesture wins on release (`interactions.onConflict` can return `cancel` or `rebase`).
- Remote deletion removes the element from the local gesture.
- Permissions that change mid-gesture are enforced at commit.
- Bound connectors follow their targets through ops in the target's change set (M6); receivers apply them as-is and never re-derive. A remote drag preview of a target includes previews of its bound arrows. Concurrent edits to a connector's points and its target's position resolve last-writer-wins per leaf (`props.points` is one atomic array); call `bindings.repair()` if `bindings.stale()` reports drift.
- Freedraw previews carry the full stroke so far; remote preview downsampling is not implemented yet.

Client-side permissions are not a security boundary: filter data and authorize changes on the server.
