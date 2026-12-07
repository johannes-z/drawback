import { describe, expect, test } from 'bun:test';
import { asElementId, asLayerId, asOrderKey } from '../src/index.js';
import type { ChangeOperation } from '../src/tx/change-set.js';
import {
  runCommitDerivations,
  type CommitDerivation,
  type CommitDerivationContext,
} from '../src/tx/derivation.js';

const put = (id: string): ChangeOperation => ({
  op: 'put',
  record: {
    kind: 'element',
    id: asElementId(id),
    type: 'core.rectangle',
    typeVersion: 1,
    layerId: asLayerId('layer'),
    order: asOrderKey('a0'),
    x: 0,
    y: 0,
    w: 1,
    h: 1,
    rotation: 0,
    flipX: false,
    flipY: false,
    hidden: false,
    locked: false,
    opacity: 1,
    props: {},
  },
});

function harness(intended: readonly string[]) {
  const diffs: string[][] = [];
  return {
    diffs,
    run: {
      intended: intended.map(put),
      changedKeys: intended.map((id) => `element:${id}`),
      diff: (keys: readonly string[]) => {
        diffs.push([...keys]);
        return keys.map((key) => put(key.slice('element:'.length)));
      },
      // shortcut: the steps under test only read `operations`, a full context needs a live transaction, upgrade if steps read more
      context: (operations: readonly ChangeOperation[]) =>
        ({ operations }) as unknown as CommitDerivationContext,
    },
  };
}

const seen = (context: CommitDerivationContext): string[] =>
  context.operations.map((operation) => (operation.op === 'put' ? operation.record.id : ''));

describe('commit derivations', () => {
  test('each step sees the intended changes plus earlier steps’ changes', () => {
    const log: string[][] = [];
    const steps: CommitDerivation[] = [
      {
        id: 'a',
        derive: (context) => (log.push(seen(context)), ['element:x']),
      },
      { id: 'b', derive: (context) => (log.push(seen(context)), []) },
      {
        id: 'c',
        derive: (context) => (log.push(seen(context)), ['element:y']),
      },
    ];
    const { run } = harness(['p']);
    expect(runCommitDerivations(steps, run)).toEqual(['element:x', 'element:y']);
    expect(log).toEqual([['p'], ['p', 'x'], ['p', 'x']]);
  });

  test('operations are only recomputed after a step changed something', () => {
    const steps: CommitDerivation[] = [
      { id: 'a', derive: () => [] },
      { id: 'b', derive: () => [] },
    ];
    const { run, diffs } = harness(['p']);
    expect(runCommitDerivations(steps, run)).toEqual([]);
    expect(diffs).toEqual([]);
  });
});
