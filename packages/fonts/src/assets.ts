// Font files as bundler asset URLs (Bun, Vite, webpack 5 and Rollup with an asset plugin turn
// these imports into URLs). Pass `fontFiles` as `files` to `registerDefaultFonts` and
// `registerExtraFonts`.
import type { FontFile } from './index.js';
import interLatinWghtNormal from '../files/inter-latin-wght-normal.woff2';
import interLatinExtWghtNormal from '../files/inter-latin-ext-wght-normal.woff2';
import interLatinWghtItalic from '../files/inter-latin-wght-italic.woff2';
import interLatinExtWghtItalic from '../files/inter-latin-ext-wght-italic.woff2';
import architectsDaughterLatin400Normal from '../files/architects-daughter-latin-400-normal.woff2';
import architectsDaughterLatinExt400Normal from '../files/architects-daughter-latin-ext-400-normal.woff2';
import inconsolataLatinWghtNormal from '../files/inconsolata-latin-wght-normal.woff2';
import inconsolataLatinExtWghtNormal from '../files/inconsolata-latin-ext-wght-normal.woff2';
import caveatLatinWghtNormal from '../files/caveat-latin-wght-normal.woff2';
import caveatLatinExtWghtNormal from '../files/caveat-latin-ext-wght-normal.woff2';
import loraLatinWghtNormal from '../files/lora-latin-wght-normal.woff2';
import loraLatinExtWghtNormal from '../files/lora-latin-ext-wght-normal.woff2';
import shantellSansLatinWghtNormal from '../files/shantell-sans-latin-wght-normal.woff2';
import shantellSansLatinExtWghtNormal from '../files/shantell-sans-latin-ext-wght-normal.woff2';

/** URL of every font file, as resolved by the host's bundler. */
export const fontFiles: Readonly<Record<FontFile, string>> = Object.freeze({
  'inter-latin-wght-normal.woff2': interLatinWghtNormal,
  'inter-latin-ext-wght-normal.woff2': interLatinExtWghtNormal,
  'inter-latin-wght-italic.woff2': interLatinWghtItalic,
  'inter-latin-ext-wght-italic.woff2': interLatinExtWghtItalic,
  'architects-daughter-latin-400-normal.woff2': architectsDaughterLatin400Normal,
  'architects-daughter-latin-ext-400-normal.woff2': architectsDaughterLatinExt400Normal,
  'inconsolata-latin-wght-normal.woff2': inconsolataLatinWghtNormal,
  'inconsolata-latin-ext-wght-normal.woff2': inconsolataLatinExtWghtNormal,
  'caveat-latin-wght-normal.woff2': caveatLatinWghtNormal,
  'caveat-latin-ext-wght-normal.woff2': caveatLatinExtWghtNormal,
  'lora-latin-wght-normal.woff2': loraLatinWghtNormal,
  'lora-latin-ext-wght-normal.woff2': loraLatinExtWghtNormal,
  'shantell-sans-latin-wght-normal.woff2': shantellSansLatinWghtNormal,
  'shantell-sans-latin-ext-wght-normal.woff2': shantellSansLatinExtWghtNormal,
});
