# Layers and groups

## Layers

Layers form a tree. Render order is the depth-first layer order, then element `order` within each layer.

```ts
const map = editor.layers.create({ name: 'Map' });
const gm = editor.layers.create({
  name: 'GM only',
  after: map,
  permissions: { deny: ['core.view'] },
});
editor.layers.move(gm, { parentId: map });
editor.layers.setVisible(map, false);
editor.layers.setOpacity(map, 0.5);
editor.layers.setActive(map); // new elements go here
editor.layers.moveElements(editor.selection.get(), gm);
editor.layers.duplicate(map, { withElements: true });
editor.layers.delete(gm, { elements: 'move', to: map });
```

- `delete` requires `{ elements: 'delete' }` or `{ elements: 'move', to }` when the layer subtree contains elements; the last layer cannot be deleted.
- The active layer is local, not persisted, and falls back to the first visible, unlocked layer the actor may create in. `layer.active` reports changes.
- Hosts can define their own layer semantics through `data` and a permission resolver (e.g., a `gmOnly` flag that hides layers from players).
- `editor.transact((tx) => { tx.layers.create(...); tx.elements.create(...); })` changes layers and elements atomically.

### Recipe: a fixed set of host layers

Create the layers with known ids when a document is made, and deny `core.manage-layers` in the resolver so nobody adds, removes, renames or reorders them:

```ts
const editor = createEditor();
const initial = editor.layers.list().map((layer) => layer.id);
editor.transact((tx) => {
  for (const id of ['background', 'gm', 'token']) tx.layers.create({ id: asLayerId(id), name: id });
  for (const id of initial) tx.layers.delete(id);
});
const document = editor.document.serialize(); // the template for new scenes
```

Hide a layer from some actors by denying `core.view` on its layer target in the resolver; its elements and their assets then never appear in `sync.project` or `document.snapshotFor` for them. The default UI's add button hides with `hidden={['layers:add']}`.

## Groups

Groups are a membership relation that may span layers. Members keep their own layer and order; groups have no z-order.

```ts
const group = editor.groups.group([a, b]); // wraps the outermost groups of the inputs
editor.groups.members(group, { deep: true });
editor.groups.ancestors(a); // innermost first
editor.groups.setLocked(group, true); // members become locked
editor.groups.ungroup(group); // removes one level
editor.groups.delete(group, { members: 'delete' });
```

- Clicking a grouped element selects its outermost group; double-click enters the group (`selection.editingGroup()`), Escape exits one level. Marquee selects a group only when all of its members are inside (contain mode).
- Group `locked` and group `deny` permissions apply to every member.
- Empty groups are removed automatically in the transaction that removes their last member.
- Duplicating a whole group duplicates the group records with new ids.
- Shortcuts: Mod+G group, Mod+Shift+G ungroup.

## Ordering

`editor.order.bringForward/sendBackward/bringToFront/sendToBack(ids)` and `order.place(id, { before | after })` reorder within each element's layer (Mod+], Mod+[, Mod+Shift+], Mod+Shift+[). Group members in different layers are reordered within their own layers. Reordering requires `core.reorder`.

See the [permissions spec](../spec/permissions.md) for capability checks and the security note.
