---
'@drawback/core': minor
'@drawback/canvas': minor
---

The serialized formats are named `drawback/<kind>`: documents are `drawback/document`, change sets `drawback/changes`, clipboard payloads `drawback/clipboard`, files `drawback/file` and bundles `drawback/bundle` (the exported constants such as `DOCUMENT_FORMAT` and `FILE_FORMAT` hold the new names). The HTML clipboard marker is `data-drawback-clipboard`.

Breaking: data written with the old `interactive-canvas-*` names is rejected. Hosts that store documents, change sets or files must rewrite the `format` field to the new name before loading them.
