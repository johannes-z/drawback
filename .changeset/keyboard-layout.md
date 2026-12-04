---
'@drawback/core': patch
'@drawback/ui': patch
---

Shortcuts are shown with the keys of the user's keyboard layout, for example `Ctrl+Ä` instead of `Ctrl+'` on a German keyboard. Shortcuts with `/`, `\`, `;`, `,`, `.` or a backtick also work by physical key, so `Alt+/` can be pressed where `/` needs Shift.

`Mod++` zooms in on every layout, and `Mod+ArrowUp` and `Mod+ArrowDown` bring the selection forward and send it backward. Shortcuts keep working after clicking buttons, menus and dialogs: the canvas gets the focus back.

Editors created in a browser detect the platform when `createEditor` gets no `platform`, so Cmd shortcuts work on Macs without setting it.
