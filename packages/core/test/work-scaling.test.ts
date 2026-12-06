import { describe, expect, test } from 'bun:test';
import { check, number, object, pipe } from 'valibot';
import { createEditor, defineElement, type AnyEditor, type ElementId } from '../src/index.js';
import { idGenerator } from './helpers.js';

// Counts work instead of timing it, so a change that makes edits scale with the document fails
// here deterministically, long before a benchmark could tell it from noise.
const calls = { shape: 0, validate: 0 };

const counted = defineElement({
  type: 'test.counted',
  version: 1,
  schema: pipe(
    object({ n: number() }),
    check(() => {
      calls.validate += 1;
      return true;
    }),
  ),
  defaults: () => ({ n: 0 }),
  geometry: {
    shape: (element) => {
      calls.shape += 1;
      return { kind: 'rect', x: 0, y: 0, width: element.w, height: element.h };
    },
  },
});

function work(run: () => void): typeof calls {
  calls.shape = 0;
  calls.validate = 0;
  run();
  return { ...calls };
}

function documentOf(size: number): { editor: AnyEditor; ids: readonly ElementId[] } {
  const editor = createEditor({ elements: [counted], idGenerator: idGenerator('work') });
  const ids = editor.elements.createMany(
    Array.from({ length: size }, (_, index) => ({
      type: 'test.counted',
      x: (index % 100) * 20,
      y: Math.floor(index / 100) * 20,
      w: 10,
      h: 10,
      props: { n: index },
    })),
  );
  return { editor, ids };
}

/** Prepares an edit and returns it; only the returned edit is counted. */
type Operation = (editor: AnyEditor, ids: readonly ElementId[]) => () => void;

function resize(editor: AnyEditor, id: ElementId | undefined): void {
  if (id === undefined) {
    throw new Error('Missing element.');
  }

  editor.elements.update(id, { w: 12, props: { n: -1 } });
}

const operations: Record<string, Operation> = {
  'update one element': (editor, ids) => () => resize(editor, ids[0]),
  'undo and redo one update': (editor, ids) => () => {
    resize(editor, ids[0]);
    editor.history.undo();
    editor.history.redo();
  },
  'update ten elements in one transaction': (editor, ids) => () =>
    editor.transact(() => ids.slice(0, 10).forEach((id) => resize(editor, id))),
  'apply one remote change': (editor, ids) => {
    const remote = createEditor({ elements: [counted], document: editor.document.serialize() });
    const changeSets: Parameters<AnyEditor['sync']['applyChanges']>[0][] = [];
    remote.document.onChange((changeSet) => changeSets.push(changeSet));
    resize(remote, ids[0]);
    remote.dispose();
    return () =>
      changeSets.forEach((changeSet) =>
        expect(editor.sync.applyChanges(changeSet).status).toBe('applied'),
      );
  },
};

describe('edit work does not grow with the document', () => {
  for (const [name, operation] of Object.entries(operations)) {
    test(name, () => {
      const [small, large] = [500, 5_000].map((size) => {
        const { editor, ids } = documentOf(size);
        const counts = work(operation(editor, ids));
        editor.dispose();
        return counts;
      });

      expect(large).toEqual(small);
      expect(large?.shape).toBeLessThanOrEqual(30);
      expect(large?.validate).toBeLessThanOrEqual(30);
    });
  }
});
