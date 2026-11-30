# VTT integration (the Fumble case study)

The Fumble virtual tabletop runs its board on drawback with an authoritative server. This guide walks through the pieces, in the order a host builds them. The code lives in `excali-vtt/packages/{shared,server,client}/src/board`.

## 1. Shared model

Client and server import one module that defines the board's rules:

```ts
export const tokenElement = defineElement({
  type: 'fumble.token',
  version: 1,
  schema: tokenPropsSchema, // valibot: templateId, appearance { name, assetId?, crop, ringColor, ringWidth }
  defaults: () => ({ templateId: null, appearance: { … } }),
  geometry: { shape: (t) => ({ kind: 'ellipse', cx: t.w / 2, cy: t.h / 2, rx: t.w / 2, ry: t.h / 2 }), filled: () => true },
  style: { keys: [] },
  capabilities: () => ({ resize: 'uniform', rotate: false, flip: false, bindable: false }),
  describe: (token) => ({ label: token.props.appearance.name, icon: 'token' }),
  assets: (token) => (token.props.appearance.assetId ? [token.props.appearance.assetId] : []),
});
```

- **Fixed layers.** Every scene document is created with the layer records `background`, `gm` and `token` (`layers.create({ id })` in one transaction, then the default layer deleted). The resolver denies `core.manage-layers`, so nobody adds, removes or reorders them.
- **Ownership** is element data: `data['fumble.owner'] = userId`. Players' editors stamp it on everything they create with `elements.setCreateData({ 'fumble.owner': userId })`.
- **Actor.** `{ userId, role, canDraw }`, a plain JSON value.

## 2. One permission resolver

```ts
export const fumblePermissionResolver: PermissionResolver = (target, computed, context) => {
  const actor = readBoardActor(context.actor);
  if (target.record?.kind === 'layer') {
    /* admins: view + create; players: not the gm layer */
  }
  if (isRoomAdmin(actor?.role))
    return computed.without('core.manage-layers', 'core.manage-permissions');
  if (target.record?.kind === 'element') {
    if (target.record.layerId === 'gm') return none; // invisible
    if (owner !== actor.userId) return only('core.view'); // visible, not selectable
    if (isToken(target.record) || !actor.canDraw)
      return only('core.view', 'core.select', 'core.move');
    return computed.without('core.edit.data', 'core.move-layer', 'core.lock');
  }
  /* editor target: grid, canvas, assets and layers are admin only */
};
```

- Read related records with `context.get(kind, id)`, not `editor.document`: during projection the resolver evaluates the state _before_ a change as well as after it.
- Rules that are not capabilities go into a commit hook that runs on both sides: `transactions.onBeforeCommit(fumbleCommitRules, { trusted: true })` rejects tokens and images created by players and elements whose owner is someone else.
- The client runs the same resolver with its own actor. That only shapes the UI (hidden tools, unselectable elements); the server decides.

## 3. Server authority

The server keeps one headless editor per loaded scene (`createEditor` with the same definitions, resolver and hook, history limit 0). For every client change set:

```ts
const result = editor.sync.applyChanges(changeSet, {
  trust: 'checked',
  actor: senderActor, // permissions and trusted hooks are evaluated for the sender
  origin: { kind: 'remote', peerId: socket.id },
});
if (result.status === 'rejected') {
  socket.emit('board:rejected', { id, reason: result.error.message, correction });
}
```

The correction is a change set with the current, projected version of each touched record (or a delete), which the client applies to undo its optimistic state.

Every committed change, whatever its origin, goes out per viewer from one `document.onChange` listener:

```ts
editor.document.onChange((changeSet) => {
  for (const socket of socketsInScene) {
    if (socket.id === sender) continue; // the sender got an ack
    const projected = editor.sync.project(changeSet, actorOf(socket), {
      transform: hideLinks(actorOf(socket)),
    });
    if (projected.ops.length > 0)
      socket.emit('board:changes', editor.sync.stripPreviousValues(projected));
  }
});
```

`project` turns visibility changes into `put` and `delete` operations: a token moved from the GM layer to the token layer arrives at players as a new record, with its portrait asset; moved back, it is deleted for them. Previews go through `interactions.project(preview, actor)`, initial state and resyncs through `document.snapshotFor(actor, options)`.

Projection must run inside `onChange` (or right after `applyChanges`, which returns the committed `changeSet`): it reconstructs the previous state from the change set's previous values and the current document.

## 4. Assets

- Uploads go to `POST /api/rooms/:id/board-assets`; the server sniffs the image type, stores the file under its SHA-256 and returns `{ src }`. The client wires this as `assets.configure({ uploader })`.
- `GET /api/rooms/:id/board-assets/:file` serves a file to admins, and to others only when `assets.referencedBy({ visibleTo: actor, includeHidden: true })` of a scene they show contains an asset with that `src`. GM-layer images are therefore never downloadable by players.
- Token portraits from the token library are stored the same way by the server and referenced from the token's `appearance.assetId`.

## 5. Client

- One editor per recently shown scene, kept in a small MRU cache; only the shown one is mounted (`<DefaultEditor key={sceneId}>`), so history and viewport survive tab switches.
- Local change sets (`local-user`, `local-api`, `plugin`, `history` origins) go to the server; server change sets are applied with origin `remote`. Previews, presence (cursor, laser) and pings use their own events. On every (re)join the client asks for `board:resync` and loads the snapshot with `{ keepHistory: true }`.
- `tools.setAvailable` hides drawing tools without Draw and the image tool for players; `clipboard.onBeforePaste` drops tokens and images from players' pastes.
- `<DefaultEditor>` gets the token renderer, a ping overlay renderer, Fluent-mapped `--nx-*` tokens, `hidden: ['menu:open', 'menu:save', …, 'layers:add']`, an owner property editor and a "Copy element link" context item through the UI registry.
- `links.registerScheme('fumble', …)` opens scenes, notes, audio and characters; an `https` handler routes same-origin element links to the scene and `viewport.centerOn(elementId)`.

## Measured cost

On the development machine, 1,000 checked changes on a 10,000-element scene, each projected for 10 viewers, take about 0.2 ms per change (see [benchmarks](../benchmarks.md#m12-baseline-and-v10-pass-2026-11-29)).
