---
'@drawback/core': minor
'@drawback/ui': minor
---

Merge imports take `into`, a layer the file's layers nest inside (and its loose elements go into), and `reuseLayers`, which puts content into the document's layers of the same id instead of adding them again.

`DefaultEditor` and `MainMenu` take `onOpenFile`, so a host decides what opening a file does; its errors show in the menu's toast. The main menu's Save now uses `DefaultEditor`'s `fileName`.

The close button on error toasts keeps its icon visible on hover.
