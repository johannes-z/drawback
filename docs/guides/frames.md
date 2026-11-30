# Frames

A frame (`core.frame`) is a named rectangle that holds other elements:

- it clips them;
- moving the frame moves them;
- deleting, duplicating, copying or exporting the frame includes them.

Children point to their frame through the element field `frameId`.

```ts
const frame = editor.elements.create({
  type: 'core.frame',
  x: 0,
  y: 0,
  w: 800,
  h: 600,
  name: 'Floor plan',
});
editor.frames.children(frame); // elements fully inside when the frame was created
editor.frames.frameOf(childId); // the frame, if it exists
editor.frames.assign([id], frame); // explicit membership (undefined removes it)
```

In the default UI, the frame tool is in the toolbar's "more tools" menu (shortcut **F**). Double-click a frame's name to rename it, or call `frames.startEditingName(id)`.

## Membership

Local transactions keep membership up to date:

| Change                         | Effect                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------- |
| Element created or moved       | Joins the smallest frame that fully contains it                              |
| Element moved fully outside    | Leaves its frame; while it still overlaps its frame, it stays and is clipped |
| Frame created or resized       | Adopts elements now fully inside; releases children it no longer overlaps    |
| Frame moved (not resized)      | Children move by the same offset in the same change set                      |
| Frame deleted                  | Children are deleted in the same change set                                  |
| `frameId` set in a transaction | Kept as given                                                                |

`frames.configure({ autoAssign: false })` turns off joining and leaving. Moving and deleting with the frame still apply.

Remote changes (`sync.applyChanges`) are never adjusted: the sender's change set already contains the derived operations. Frames do not nest. A `frameId` that points to a missing element is ignored.

## Rendering and hit testing

- Frames are hit on their border and their name label, not inside, so clicks inside reach the children and the canvas.
- Children are drawn and hit only inside their frame. This covers HTML views (through `clip-path`) and SVG and PNG export.
- The name keeps its screen size at every zoom (`FRAME_LABEL`). Exports leave it out.
- Frames cannot be rotated or flipped, and connectors do not bind to them.

## Permissions

Changing `frameId` needs `core.move` on the element. The derived moves and deletions belong to the local transaction that caused them. Servers that apply change sets with `trust: 'checked'` check those operations like any other.
