---
'@drawback/core': minor
'@drawback/ui': minor
---

New context menu items, as in Excalidraw:

- **Wrap selection in frame** puts the selected elements in a new frame with 16px padding, just below them (command `core.frame.wrap`, API `editor.frames.wrap(ids)`). It is shown when no frame is selected.
- **Select all elements in frame** and **Remove all elements from frame** show when one frame is selected (commands `core.frame.selectChildren` and `core.frame.removeChildren`). Selecting leaves locked elements out, like select all.
- **Copy to clipboard as text** copies the text of the selected text elements and labels, one per line (command `ui.copyAsText`, constant `COPY_AS_TEXT_COMMAND`). It is shown when the selection has text.
- **Unbind text** turns the labels of the selected shapes and arrows into text elements at the same place (command `core.text.unbind`, API `editor.text.unbindLabels(ids)` and `editor.text.canUnbindLabel(id)`).

The lock item reads "Lock" or "Unlock" depending on the selection instead of "Lock or unlock".
