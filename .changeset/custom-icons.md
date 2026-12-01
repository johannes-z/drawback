---
'@drawback/ui': minor
---

The built-in icons no longer come from the `lucide-react` package, which is no longer a dependency: general icons keep Lucide's outlines (vendored as data, ISC, see `THIRD_PARTY_NOTICES.md`), and drawback's own icons (arrowheads, stroke width and style, sloppiness, edges, arrow types, polygon, polyline, fonts) are redrawn on Lucide's 24-unit grid in Lucide's style. All icons render through one component with the same stroke, caps and corners, so the set reads as one family. Icon overrides through the registry are unchanged, and Lucide components can still be registered.
