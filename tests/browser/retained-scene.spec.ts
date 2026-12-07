import { expect, test } from './fixtures.js';
import { openEditor } from './ui-helpers.js';

/**
 * Crowded scenes repaint only what changed, then everything once the editor is quiet. Both frames
 * must look the same: a difference is a stale or missing part.
 */
for (const step of [
  'pan',
  'pan far',
  'drag preview',
  'commit',
  'delete and undo',
  'create',
  'restyle',
  'pan while dragging',
  'erase marks',
] as const) {
  test(`partly repainted scene matches a full repaint: ${step}`, async ({ page }) => {
    await openEditor(page);
    const result = await page.evaluate(async (name) => {
      const editor = window.__defaultEditor.editor;
      const canvas = document.querySelector('[data-testid="canvas-scene"]');

      if (!(canvas instanceof HTMLCanvasElement)) {
        throw new Error('Scene canvas missing.');
      }

      const frames = async (count: number) => {
        for (let index = 0; index < count; index += 1) {
          await new Promise((done) => requestAnimationFrame(done));
        }
      };
      const pixels = (): Uint8ClampedArray => {
        const copy = document.createElement('canvas');
        copy.width = canvas.width;
        copy.height = canvas.height;
        const context = copy.getContext('2d', { willReadFrequently: true });

        if (context === null) {
          throw new Error('2D context unavailable.');
        }

        context.drawImage(canvas, 0, 0);
        return context.getImageData(0, 0, copy.width, copy.height).data;
      };
      const differing = (a: Uint8ClampedArray, b: Uint8ClampedArray): number => {
        let count = 0;

        for (let index = 0; index < a.length; index += 4) {
          const delta = Math.max(
            Math.abs((a[index] ?? 0) - (b[index] ?? 0)),
            Math.abs((a[index + 1] ?? 0) - (b[index + 1] ?? 0)),
            Math.abs((a[index + 2] ?? 0) - (b[index + 2] ?? 0)),
          );

          // Curve edges are antialiased slightly differently inside a clip.
          if (delta > 100) {
            count += 1;
          }
        }

        return count;
      };
      const required = <T>(value: T | undefined): T => {
        if (value === undefined) {
          throw new Error('missing value');
        }

        return value;
      };
      const kinds = ['core.rectangle', 'core.ellipse', 'core.diamond', 'core.text'];
      const ids = editor.elements.createMany(
        Array.from({ length: 900 }, (_, index) => ({
          type: required(kinds[index % 4]),
          x: (index % 30) * 50,
          y: Math.floor(index / 30) * 50,
          w: 70,
          h: 40,
          ...(index % 4 === 3 ? { props: { text: `T${index}` } } : {}),
          style: { fillStyle: index % 3 === 0 ? 'solid' : 'hachure', fillColor: '#a5d8ff' },
        })),
      );
      await editor.viewport.set({ x: -10, y: -10, zoom: 1 });
      await document.fonts.ready;
      await new Promise((done) => setTimeout(done, 600));
      const before = pixels();
      const target = required(ids[30 * 8 + 14]);
      const record = required(editor.elements.get(target));
      const begin = () => editor.interactions.begin({ kind: 'translate', elementIds: [target] });

      switch (name) {
        case 'pan':
          for (let index = 0; index < 5; index += 1) {
            editor.viewport.panBy(13, 7);
            await frames(1);
          }
          break;
        case 'pan far':
          editor.viewport.panBy(-300, 220);
          break;
        case 'drag preview': {
          const gesture = begin();

          for (let index = 1; index < 8; index += 1) {
            gesture.preview(target, { x: record.x + index * 15, y: record.y + index * 9 });
            await frames(1);
          }
          break;
        }
        case 'commit': {
          const gesture = begin();
          gesture.preview(target, { x: record.x + 90, y: record.y + 60 });
          await frames(2);
          gesture.commit();
          break;
        }
        case 'delete and undo':
          editor.elements.delete(target);
          await frames(2);
          editor.history.undo();
          editor.elements.delete(required(ids[30 * 7 + 12]));
          break;
        case 'create':
          editor.elements.create({ type: 'core.ellipse', x: 600, y: 300, w: 160, h: 120 });
          break;
        case 'restyle':
          editor.styles.apply([target], { strokeWidth: 12, strokeColor: '#e03131' });
          break;
        case 'pan while dragging': {
          const gesture = begin();

          for (let index = 1; index < 6; index += 1) {
            gesture.preview(target, { x: record.x + index * 20, y: record.y });
            editor.viewport.panBy(11, -6);
            await frames(1);
          }
          break;
        }
        case 'erase marks':
          begin().setMarked([target, required(ids[30 * 8 + 15])]);
          break;
      }

      await frames(2);
      const partial = pixels();
      await new Promise((done) => setTimeout(done, 600));
      return { changed: differing(before, partial), stale: differing(partial, pixels()) };
    }, step);
    // Guards against comparing two frames in which nothing happened.
    expect(result.changed).toBeGreaterThan(50);
    // A few edge pixels may differ; anything stale or missing covers hundreds.
    expect(result.stale).toBeLessThan(15);
  });
}
