# @drawback/ui

## 0.1.0

Initial release.

### Patch Changes

- 4637130: Layers panel: 1px gap between rows, indent guides (shown on hover, the active one always), a clearer drop indicator (a line with a start marker at the target's indent, a filled outline for dropping inside, steady while moving across rows and the gaps between them, no longer clipped above the first row) and a small drag badge with the item name or count instead of the full row snapshot. Expanded layers stay pinned at the top while their contents scroll past, and take drops. The whole panel height accepts drops: a layer dropped below the rows moves to the bottom of the root, which makes unnesting easy. Dropping elements next to an element of another layer no longer fails with "The reference element must be in the same layer", and dropping several elements keeps their order.
- 0e15afb: Separators no longer collapse when a context menu is taller than the viewport and scrolls.
- dbc62ef: Dragging an arrow end onto a shape no longer leaves the shape's binding anchors on screen after the drag. "Copy link to object" shows a short "Link copied" confirmation (`toast.linkCopied`); `CanvasCommands` now renders it.
- dbc62ef: New sloppiness icons (a clean stroke, a stroke with a second pass, a wobbly double stroke) and edge icons (a dotted square with a sharp or rounded solid corner). The shape "Edges" control now shows icons instead of text, like the line edges control.
