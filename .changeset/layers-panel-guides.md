---
'@drawback/ui': patch
---

Layers panel: 1px gap between rows, indent guides (shown on hover, the active one always), a clearer drop indicator (a line with a start marker at the target's indent, a filled outline for dropping inside, steady while moving across rows and the gaps between them, no longer clipped above the first row) and a small drag badge with the item name or count instead of the full row snapshot. Expanded layers stay pinned at the top while their contents scroll past, and take drops. The whole panel height accepts drops: a layer dropped below the rows moves to the bottom of the root, which makes unnesting easy. Dropping elements next to an element of another layer no longer fails with "The reference element must be in the same layer", and dropping several elements keeps their order.
