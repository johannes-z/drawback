---
'@drawback/core': minor
'@drawback/ui': patch
---

`tools.setDefaults()` emits a new `tool.defaults.change` event (`{ tool, defaults }`), so UIs can follow tool defaults without polling. The line and arrow properties re-render from it instead of forcing a re-render after each change, so they also follow defaults set elsewhere.
