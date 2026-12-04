---
'@drawback/core': minor
'@drawback/ui': minor
---

"Save to file" in the main menu saves `.drawback` files and always includes the images. The separate "Save with images" entry and its `menu.exportBundle` text are gone. Images that could not be opened again are no longer embedded; they keep their URL.

The main menu also opens drawings from another popular whiteboard app, including their images. Opening a file asks before it replaces the current drawing.
