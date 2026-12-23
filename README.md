<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/logo-dark.png">
    <img alt="drawback" src=".github/assets/logo.png" width="520">
  </picture>
</p>

> [!NOTE]
> This project was developed with AI coding assistants under human direction. Every change was
> reviewed and tested by the maintainer before release. It still comes without warranty; see
> [License](#license).

drawback is an infinite canvas library in TypeScript. It's heavily inspired by [excalidraw](https://github.com/excalidraw/excalidraw), but is an API-first library enabling building apps on top of it.

The core is headless: documents, elements, tools, selection, history and permissions all live in plain objects with no DOM. You decide how to store and sync changes. On top of that sit a canvas renderer, React bindings and an optional editor UI that will feel familiar if you've used Excalidraw.

## Motivation

I love [excalidraw](https://github.com/excalidraw/excalidraw), but its public API is lacking when you want to build an application on top of it. I soon ran into roadblocks. This is why I created **drawback**.

## Packages

| Package            | What it does                                                         |
| ------------------ | -------------------------------------------------------------------- |
| `@drawback/core`   | Document model, editor, tools, history, change sets. No DOM.         |
| `@drawback/canvas` | Renders an editor into a `<canvas>` and handles input.               |
| `@drawback/react`  | Hooks and components for React hosts.                                |
| `@drawback/ui`     | Ready-made editor UI: toolbar, style panel, layers, menus.           |
| `@drawback/fonts`  | Inter, Architects Daughter, Inconsolata; extras (OFL 1.1). Optional. |

## Example

```ts
import { createEditor } from '@drawback/core';
import { detectPlatform, mountCanvas } from '@drawback/canvas';

const editor = createEditor({ platform: detectPlatform() });
mountCanvas(editor, document.querySelector('#board')!);

editor.document.onChange((changeSet) => {
  socket.send(JSON.stringify(changeSet));
});
```

Custom element types are defined with a schema and get the same selection, history and sync as built-in shapes. See the [custom element guide](docs/guides/custom-element.md).

Permissions in the editor only stop the local user from making a change. If several people edit one document, your server still has to check every change.

## Development

You need [Bun](https://bun.sh).

```sh
bun install
bun run dev          # http://localhost:3005
bun run check        # format, lint, types, build, tests, API reports
bun run test:browser # Playwright
```

There are also `dev:playground` (3000), `dev:multiplayer` (3001) and `dev:custom-ui` (3003). The dev servers bundle the packages from source, so edits reload without a build.

`bun run build:site` builds the web app for GitHub Pages; `bun run changeset` records a change for the next release. See [releasing](docs/releasing.md).

## Docs

- Guides: [React](docs/guides/react.md), [default UI](docs/guides/default-ui.md), [multiplayer](docs/guides/multiplayer-integration.md), [VTT integration](docs/guides/vtt-integration.md), [import and export](docs/guides/import-export.md)
- Formats: [document](docs/spec/document-format.md), [change sets](docs/spec/change-set.md), [files](docs/spec/file-format.md)
- Design decisions are in [docs/adr](docs/adr) and the [architecture](docs/architecture.md); status in the [roadmap](docs/roadmap.md)

## License

MIT
