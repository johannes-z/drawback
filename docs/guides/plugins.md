# Plugins

A plugin packages a feature as one unit: everything it registers is installed and removed together.

```ts
import { definePlugin } from '@drawback/core';

export const tokens = definePlugin({
  id: 'fumble.tokens',
  elements: [tokenElement],
  tools: [tokenTool],
  commands: [{ id: 'fumble.tokens.reset', run: () => resetTokens() }],
  keymap: [{ shortcut: 'Shift+T', command: 'fumble.tokens.reset' }],
  capabilities: [{ id: 'fumble.tokens.move', options: { targets: ['element'] } }],
  fonts: [],
  linkSchemes: { fumble: openFumbleLink },
  commitHooks: [tokenRules],
  pasteHooks: [stripTokenOwners],
  setup(editor) {
    const off = editor.events.on('selection.change', track);
    return off; // runs first on uninstall
  },
  // Picked up by every canvas view and default UI of the editor:
  canvas: { renderers: [tokenRenderer], overlayRenderers: [] },
  ui: {
    toolbar: [tokenToolbarItem],
    propertyEditors: { 'fumble.token': TokenProperties },
    icons: {},
  },
});

const editor = createEditor({ plugins: [tokens] });
// or later:
const uninstall = editor.plugins.install(tokens);
```

- Ids are namespaced. Installing the same id twice throws.
- Parts install in order: elements, capabilities, fonts, tools, commands, key bindings, link schemes, commit hooks, paste hooks, then `setup`. If any part throws, everything installed so far is removed again.
- `uninstall()` (or `editor.plugins.uninstall(id)`) removes the parts in reverse order. Capabilities stay registered, because permissions stored in documents may refer to them. Disposing the editor uninstalls every plugin.
- `canvas` and `ui` are facets added by `@drawback/canvas` and `@drawback/ui` through declaration merging (`PluginFacets`). Canvas views and `<DefaultEditor>` install them from `editor.plugins.list()` and follow `plugin.change` events. Custom React layouts render `<UiPlugins />` inside their UI provider.
