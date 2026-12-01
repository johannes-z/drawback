# Permissions

> Client-side permissions are **not a security boundary**. They control the local editor experience. Hosts must authorize changes on the server and must not send data to clients that are not allowed to see it.

## Capabilities

| Capability                | Targets                | Guards                                                                                                  |
| ------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------- |
| `core.view`               | element, layer, group  | rendering, hit testing, selection, marquee, content bounds                                              |
| `core.select`             | element                | selection by pointer and API                                                                            |
| `core.create`             | layer, editor          | creating elements in a layer (incl. duplicates and moves into the layer)                                |
| `core.move`               | element                | `x`, `y`, `frameId`                                                                                     |
| `core.resize`             | element                | `w`, `h`                                                                                                |
| `core.rotate`             | element                | `rotation`                                                                                              |
| `core.flip`               | element                | `flipX`, `flipY`                                                                                        |
| `core.edit.style`         | element                | `style`, `opacity`                                                                                      |
| `core.edit.content`       | element                | `props`, `label`, `name`, `link`, `refs`, `type`                                                        |
| `core.edit.data`          | element, layer, group  | `data`                                                                                                  |
| `core.delete`             | element, layer, group  | deletion                                                                                                |
| `core.duplicate`          | element                | duplicate, Alt-drag                                                                                     |
| `core.reorder`            | element, layer         | `order`                                                                                                 |
| `core.move-layer`         | element                | `layerId` (plus `core.create` on the target layer)                                                      |
| `core.group`              | element, group, editor | `groupId`, group `name`/`parentId`, group creation                                                      |
| `core.lock`               | element, layer, group  | `locked`, `hidden`                                                                                      |
| `core.manage-layers`      | layer, editor          | layer creation, `name`, `parentId`, `opacity`                                                           |
| `core.rename`             | layer                  | layer `name` (plus `core.manage-layers`)                                                                |
| `core.manage-permissions` | all                    | `permissions`                                                                                           |
| `core.interact`           | element                | custom element interaction hooks and custom handles                                                     |
| `core.bind`               | element                | connector `props.start`/`props.end` bindings; required on the connector and on every newly bound target |
| `core.transient.laser`    | editor                 | laser pointer tool                                                                                      |
| `core.edit.assets`        | editor                 | creating, uploading, replacing and deleting asset records (M8)                                          |
| `core.manage-grid`        | editor                 | changing the document grid (settings record, M9)                                                        |
| `core.manage-canvas`      | editor                 | changing the shared canvas background (settings record, M11)                                            |
| `core.export`             | element, layer         | reserved for M10                                                                                        |

Custom capabilities are registered with `editor.permissions.registerCapability('app.name', { targets, label })`. Strings must be namespaced and lowercase; `core.*` is reserved. Unregistered strings in documents are preserved and ignored.

Composite operations need every capability they write: `transform.eligible` requires `resize` + `move` for resizing, `rotate` + `move` for rotating, `flip` + `move` + `rotate` for flipping, and `duplicate` + `core.create` on the layer for duplicating.

## Stored overrides

Elements, layers and groups may store `permissions: { allow?: string[]; deny?: string[] }`. Entries are capability strings (≤ 256 per list, de-duplicated). Other shapes are rejected.

## Resolution

```
computed  = (defaults − ⋃ deny(layers root→leaf, groups outer→inner, element)) ∪ (⋃ allow − defaults)
effective = resolver(target, computed, { editor, actor, get }) ?? computed
final     = effective − mode restrictions
```

- Defaults are all built-in capabilities unless changed with `permissions.setDefaults()`.
- Layer targets use their layer ancestry; group targets their group ancestry; the editor target only uses defaults.
- The resolver is called once per target per cache generation. Cache generations reset on `setDefaults`, `setResolver`, `setActor`, `registerCapability`, `invalidate()`, any layer/group change, and per element on changes to `permissions`, `layerId`, `groupId`, `data`, type, `locked` or `hidden`. Resolvers that read other fields must call `permissions.invalidate(targets)`.
- `permissions.explain(capability, target)` returns the reason (`denied-by-layer`, `denied-by-group`, `denied-by-element`, `not-granted`, `denied-by-resolver`, `restricted-by-mode`, `not-registered`, `allowed`) and the denying record.

## Enforcement

- Every committed local change set (origins `local-user`, `local-api`, `plugin`, `history`) is checked before it applies. Each operation maps to the capabilities above: creates need `core.create` on the target layer (or `core.manage-layers` / `core.group` for layers and groups), patches need the capability of every changed top-level field, deletes need `core.delete`.
- Checks use the target's permissions **before** the change, and the post-change target layer for creates and layer moves.
- A denied change throws `PermissionDeniedError { capability, target }`, rolls back atomically and emits `transaction.rejected`. Undo/redo steps that are denied are reported through `history.conflict` with the error.
- Linear geometry props (`points`, `curved`, `closed` on `core.line` / `core.arrow`) need `core.resize`; other prop keys need `core.edit.content`.
- Image props: `crop` needs `core.resize`, `mask` needs `core.edit.style`, `assetId` and natural sizes need `core.edit.content` (M8). Derived natural-size updates after an asset change are not checked separately.
- `permissions.canAs(actor, capability, target)` evaluates another actor through the defaults, overrides and resolver, without local mode restrictions or caches; `assets.referencedBy({ visibleTo })` uses it.
- Derived updates (empty-group cleanup, bound connectors following a permitted target edit) are not checked separately. Hosts that must prevent connectors from following can call `bindings.configure({ enabled: false })` or deny `core.bind`.
- `sync.applyChanges` trusts `remote`, `load` and `migration` origins unless `{ trust: 'checked' }` is passed. With `{ trust: 'checked', actor }` the change is checked for that actor (as `canAs`), ignoring local mode restrictions: the server-side pattern in the [VTT integration guide](../guides/vtt-integration.md).
- `context.get(kind, id)` reads records in the state being evaluated (the committed document, a staged commit, or the state before a projected change). Resolvers should read related records (layers, groups) through it.
- `transactions.onBeforeCommit(hook, { trusted? })` runs after the capability checks with the final change set and `{ origin, actor, previous, next }`. Returning `{ reject: reason }` (or throwing) aborts the commit with `CommitRejectedError` and emits `transaction.rejected`. Hooks run for local origins; `trusted` hooks also run for checked remote changes.
- `sync.project(changeSet, actor, { transform })`, `document.snapshotFor(actor)` and `interactions.project(preview, actor)` drop what an actor may not `core.view`; assets follow the elements that reference them.

## Modes and restrictions

`editor.modes.set('view')` restricts every mutating capability and limits tools to `core.select` and `core.hand`; leaving the mode restores tool availability. Custom modes (`modes.register`) and composable restrictions (`modes.restrictions.add(id, capabilities)`) subtract further capabilities. Restrictions only apply to local origins. `modes.setPresentation({ zen })` is a UI hint and never affects permissions.
