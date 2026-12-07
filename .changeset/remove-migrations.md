---
'@drawback/core': minor
'@drawback/ui': minor
---

Migrations and legacy fallbacks are removed:

- Element types no longer take `migrations`. A record whose `typeVersion` is older than its registered type is rejected on load (and reported, staying uninterpreted, when its type is registered later); newer versions are still carried along unchanged.
- `io.registerDocumentMigration()` and the `DocumentMigration` type are removed: `io.parse()` and the imports accept only the current file `formatVersion`.
- `document.migrate()` is removed.
- Custom element types that declare no `style` support no style keys, instead of the stroke and fill keys.
- `ElementQuery.includeRestricted` is removed (it had no effect on `query`); `inRenderOrder` takes a `RenderOrderQuery`, which keeps it.
- The `LinkDialog` alias of `LinkEditor` is removed.
