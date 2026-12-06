---
'@drawback/core': minor
'@drawback/react': minor
---

`commands.execute()` returns a promise when the command's `run` returns one, so `await editor.commands.execute('core.paste')` now waits until the paste is applied; synchronous commands still return `true` or `false`. `core.copy`, `core.cut` and `core.paste` return their clipboard promises and report failures through `events.onError`. `useCommand().run` has the same return type. Keyboard shortcuts and the context menu report rejected async commands instead of leaving them unhandled.
