---
'@drawback/core': minor
---

`SystemClipboardBridge.read()` now types pasted files as `readonly AssetBlob[]` instead of `readonly unknown[]`. Browser `File` objects already fit; a custom bridge that returned other values gets a type error instead of failing when the image is inserted.
