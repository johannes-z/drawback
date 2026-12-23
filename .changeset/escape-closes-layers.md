---
'@drawback/ui': patch
---

Escape closes the default editor's open layers panel before it cancels anything on the canvas, from the canvas or from inside the panel, and returns focus to the canvas. It still only ends a rename while one is in progress, and leaves open dialogs and popovers to handle it themselves.
