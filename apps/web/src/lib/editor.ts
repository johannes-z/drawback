import { createEditor } from '@drawback/core';
import { registerDefaultFonts, registerExtraFonts } from '@drawback/fonts';
import { fontFiles } from '@drawback/fonts/assets';

/** The app's single editor, with the bundled fonts. */
export const editor = createEditor();

registerDefaultFonts(editor, { files: fontFiles });
registerExtraFonts(editor, { files: fontFiles });
