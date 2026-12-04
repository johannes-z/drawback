---
'@drawback/ui': minor
---

Right-clicking a layer row in the layers panel opens a layer menu instead of the canvas menu for the current selection: cut, copy and paste (whole layers; paste puts copied elements into the layer and a copied layer above it), duplicate, lock or unlock, hide or show, and delete layer. Their shortcuts (Mod+X/C/V, Mod+D, Mod+Shift+L, Mod+Shift+H, Delete) show in the menu and work while a layer row has focus, as do those of registered layer items. Context menu items choose their menu with `target: 'canvas' | 'layer'` (default `'canvas'`); layer items get the layer as `context.layer`.

Layer rows also get a delete button. Deleting removes the layer with its nested layers and all their elements in one undoable step, asks first when the layer is not empty, and is offered only where `core.delete` allows it and at least one layer would remain. Hide the button and menu item with `layers:delete`.
