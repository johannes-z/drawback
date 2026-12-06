// Ids of the commands the default UI registers; keymaps and context menus refer to them.

/** Edits the link of the single selected element (Mod+K). */
export const LINK_COMMAND = 'ui.link.edit';
/** Copies the selection (or the whole drawing) to the system clipboard as a PNG image. */
export const COPY_AS_PNG_COMMAND = 'ui.copyAsPng';
/** Copies the selection (or the whole drawing) to the system clipboard as SVG markup. */
export const COPY_AS_SVG_COMMAND = 'ui.copyAsSvg';
/** Copies the text of the selected text elements and labels as plain text. */
export const COPY_AS_TEXT_COMMAND = 'ui.copyAsText';
/** Copies a URL that points at the single selected element (`links.elementUrl`). */
export const COPY_ELEMENT_LINK_COMMAND = 'ui.copyElementLink';
/** Shows or hides the minimap. */
export const MINIMAP_COMMAND = 'ui.minimap.toggle';
/** Opens or closes the main menu, which holds the canvas settings. */
export const CANVAS_PROPERTIES_COMMAND = 'ui.canvasProperties.toggle';
