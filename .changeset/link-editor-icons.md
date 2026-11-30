---
'@drawback/canvas': minor
'@drawback/ui': minor
'@drawback/core': minor
---

Excalidraw-style link editing, thinner icons and a wider eraser trail.

- Links are edited in a popover above the selected element (`LinkEditor`) instead of a dialog. It has an input ("Type or paste your link here"; Enter or clicking away saves, Escape cancels). Once saved, it shows the clickable URL with edit and remove buttons. `LinkDialog` remains as a deprecated alias. Hide it with `hidden: ['linkEditor']`.
- "Copy link to object" in the element menu (command `ui.copyElementLink`) copies a link that points at the shape. It sits with "Edit link…" in its own group, separate from Duplicate and Lock, as in Excalidraw. In core, `links.elementUrl(id)`, `links.elementOf(url)` and `links.setElementLinks(format)` (default `pageElementLinks`: the current page with `?element=<id>`) build and recognize these links. Opening one centers the view on the element instead of opening a new tab. Like Excalidraw, it does not change the selection.
- Excalidraw-style selection:
  - The outline and handles sit 4 screen pixels outside the shapes (`selection.configure({ padding })`).
  - Lavender colour, small rounded corner knobs and a round rotation knob. With several shapes, each has a solid outline inside a dashed group box.
  - Side handles are no longer drawn. Instead, each side resizes from anywhere along its length (`SelectionHandle.span`).
  - Resizing keeps the offset to where you grabbed, so the shape doesn't jump by the padding.
  - `rotateHandleOffset` now defaults to 20 and is measured from the padded outline. `SelectionRenderModel` gained `padding`.
- The canvas link badge is now a bare blue external-link icon that shows the URL in a dark tooltip on hover, with a pointer cursor. `linkBadges: 'unselected'` (the default UI's setting) leaves the selected element to the popover.
- UI icons render at 16px with 1px strokes (was 18px and 2 units, about 1.5px). `Icon` takes `strokeWidth` in screen pixels, and registry icons receive the matching value on lucide's 24-unit grid. On 1x screens, icons shift by half a pixel so their straight lines land on pixel centers and stay sharp.
- Tooltips list every shortcut of a tool or command ("Rectangle — R or 2"); the toolbar hint still shows the first. `IconButton`'s `shortcut` also takes a list, and `ToolButton` takes `shortcuts`.
- The eraser trail is 10px wide (was 5px), matching Excalidraw's.
