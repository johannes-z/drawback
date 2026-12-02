---
"@drawback/ui": minor
---

`registry.propertyEditors.register(type, component, { placement: 'start' })` shows a property editor above the style sections instead of below them; `registry.propertyEditors.placement(type)` reads it back. A component registered for several element types now shows once, with every selected element of those types, instead of once per type.
