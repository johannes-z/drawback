import type { FontDescriptor, FontLoader } from '@drawback/core';

const loadedFaces = new WeakMap<Document, Map<string, Promise<unknown>>>();

/**
 * Loads registered fonts with the CSS Font Loading API. Faces are shared per document,
 * so several mounted editors load each source once.
 */
export function createFontFaceLoader(document: Document): FontLoader {
  return {
    async load(font: FontDescriptor) {
      const fontSet = document.fonts;

      if (typeof FontFace !== 'function' || fontSet === undefined) {
        throw new Error('The CSS Font Loading API is unavailable.');
      }

      let cache = loadedFaces.get(document);

      if (cache === undefined) {
        cache = new Map();
        loadedFaces.set(document, cache);
      }

      const tasks = (font.sources ?? []).map((source) => {
        const url = new URL(source.url, document.baseURI).href;
        const key = JSON.stringify([
          font.family,
          url,
          source.weight,
          source.style,
          source.unicodeRange,
        ]);
        let task = cache.get(key);

        if (task === undefined) {
          const face = new FontFace(font.family, `url(${JSON.stringify(url)})`, {
            ...(source.weight === undefined ? {} : { weight: source.weight }),
            ...(source.style === undefined ? {} : { style: source.style }),
            ...(source.unicodeRange === undefined ? {} : { unicodeRange: source.unicodeRange }),
            display: 'swap',
          });
          fontSet.add(face);
          task = face.load().catch((error: unknown) => {
            fontSet.delete(face);
            cache.delete(key);
            throw error;
          });
          cache.set(key, task);
        }

        return task;
      });

      await Promise.all(tasks);
    },
  };
}
