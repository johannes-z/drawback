---
'@drawback/ui': major
---

The CSS prefix changed from `nx` to `db`: classes are now `.db-*` (for example `.db-editor`, `.db-island`, `.db-layers`) and design tokens are `--db-*` (for example `--db-color-primary`). Rename both in host stylesheets and theme overrides.
