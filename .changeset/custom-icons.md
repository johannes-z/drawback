---
'@drawback/ui': minor
---

The built-in icons are drawn in-house instead of coming from `lucide-react`, which is no longer a dependency. Every icon (tools, menus, actions, style and arrowhead choices) shares one 20-unit grid, one 1.25px stroke and the same round caps and corners, so the set reads as one family. `Icon`'s default `strokeWidth` is now 1.25. Icon overrides through the registry are unchanged, and Lucide components can still be registered.
