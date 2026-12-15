import { describe, expect, test } from 'bun:test';
import {
  COMPACT_MAX_HEIGHT,
  COMPACT_MAX_WIDTH,
  groupFace,
  isCompactLayout,
  nextOpenPanels,
  splitToolbar,
  withoutSheets,
} from '../src/lib/compact-layout.js';

type Panel = 'layers' | 'properties' | 'shortcuts' | 'export';

const set = (...panels: Panel[]): ReadonlySet<Panel> => new Set(panels);

describe('isCompactLayout', () => {
  test('phones in portrait are compact with any pointer', () => {
    expect(isCompactLayout({ width: 390, height: 844, coarsePointer: true })).toBe(true);
    expect(isCompactLayout({ width: 390, height: 844, coarsePointer: false })).toBe(true);
  });

  test('the width threshold is inclusive', () => {
    expect(isCompactLayout({ width: COMPACT_MAX_WIDTH, height: 900, coarsePointer: false })).toBe(
      true,
    );
    expect(
      isCompactLayout({ width: COMPACT_MAX_WIDTH + 1, height: 900, coarsePointer: false }),
    ).toBe(false);
  });

  test('short editors are compact only on touch devices (phones in landscape)', () => {
    const landscape = { width: 844, height: 390 };
    expect(isCompactLayout({ ...landscape, coarsePointer: true })).toBe(true);
    // A short embed in a desktop page keeps the regular layout.
    expect(isCompactLayout({ ...landscape, coarsePointer: false })).toBe(false);
    expect(isCompactLayout({ width: 900, height: COMPACT_MAX_HEIGHT, coarsePointer: true })).toBe(
      true,
    );
    expect(
      isCompactLayout({ width: 900, height: COMPACT_MAX_HEIGHT + 1, coarsePointer: true }),
    ).toBe(false);
  });

  test('tablets and desktops are regular', () => {
    expect(isCompactLayout({ width: 768, height: 1024, coarsePointer: true })).toBe(false);
    expect(isCompactLayout({ width: 1280, height: 720, coarsePointer: false })).toBe(false);
  });

  test('an editor without a layout box (hidden, detached) is regular', () => {
    expect(isCompactLayout({ width: 0, height: 0, coarsePointer: true })).toBe(false);
    expect(isCompactLayout({ width: 300, height: 0, coarsePointer: false })).toBe(false);
  });
});

describe('nextOpenPanels', () => {
  test('regular layout: panels open and close independently', () => {
    const both = nextOpenPanels(set('layers'), 'properties', true, false);
    expect([...both].sort()).toEqual(['layers', 'properties']);
    expect([...nextOpenPanels(both, 'layers', false, false)]).toEqual(['properties']);
  });

  test('compact layout: opening a sheet panel closes the other one', () => {
    expect([...nextOpenPanels(set('layers'), 'properties', true, true)]).toEqual(['properties']);
    expect([...nextOpenPanels(set('properties'), 'layers', true, true)]).toEqual(['layers']);
  });

  test('compact layout: other panels are left alone', () => {
    const next = nextOpenPanels(set('layers', 'shortcuts'), 'properties', true, true);
    expect([...next].sort()).toEqual(['properties', 'shortcuts']);
    // Dialogs are not sheets: opening one keeps the sheet open.
    expect([...nextOpenPanels(set('layers'), 'export', true, true)].sort()).toEqual([
      'export',
      'layers',
    ]);
  });

  test('compact layout: closing a sheet panel only closes that panel', () => {
    expect([...nextOpenPanels(set('layers', 'shortcuts'), 'layers', false, true)]).toEqual([
      'shortcuts',
    ]);
  });

  test('returns the same set when nothing changes', () => {
    const current = set('layers');
    expect(nextOpenPanels(current, 'layers', true, false)).toBe(current);
    expect(nextOpenPanels(current, 'layers', true, true)).toBe(current);
    expect(nextOpenPanels(current, 'properties', false, true)).toBe(current);
  });

  test('re-opening an open sheet still closes a second one left over from the regular layout', () => {
    const next = nextOpenPanels(set('layers', 'properties'), 'layers', true, true);
    expect([...next]).toEqual(['layers']);
  });

  test('never mutates the current set', () => {
    const current = set('layers');
    nextOpenPanels(current, 'properties', true, true);
    expect([...current]).toEqual(['layers']);
  });
});

describe('withoutSheets', () => {
  test('closes the sheet panels and keeps the rest', () => {
    expect([...withoutSheets(set('layers', 'properties', 'shortcuts'))]).toEqual(['shortcuts']);
  });

  test('returns the same set when no sheet is open', () => {
    const current = set('shortcuts');
    expect(withoutSheets(current)).toBe(current);
  });
});

describe('splitToolbar', () => {
  // The default toolbar's order (see TOOL_ORDER in the toolbar) plus a host tool.
  const tools = [
    { id: 'core.hand', order: 100 },
    { id: 'core.select', order: 200 },
    { id: 'core.rectangle', order: 300 },
    { id: 'core.diamond', order: 310 },
    { id: 'core.ellipse', order: 320 },
    { id: 'core.arrow', order: 400 },
    { id: 'core.line', order: 410 },
    { id: 'core.freedraw', order: 500 },
    { id: 'core.text', order: 510 },
    { id: 'core.eraser', order: 600 },
    { id: 'app.pin', order: 800 },
    { id: 'core.image', order: 900 },
    { id: 'core.frame', order: 910 },
    { id: 'core.laser', order: 920 },
  ];
  type Tool = (typeof tools)[number];
  const ids = (list: readonly { readonly id: string }[]): string[] => list.map((tool) => tool.id);
  const describeSlots = (
    slots: ReturnType<typeof splitToolbar<Tool>>['slots'],
  ): (string | string[])[] =>
    slots.map((slot) => (slot.kind === 'tool' ? slot.tool.id : ids(slot.tools)));

  test('regular: every tool before the overflow order gets its own button', () => {
    const { slots, overflow } = splitToolbar(tools, false);
    expect(describeSlots(slots)).toEqual(ids(tools.slice(0, 11)));
    expect(ids(overflow)).toEqual(['core.image', 'core.frame', 'core.laser']);
  });

  test('regular, too narrow: the last tools lead the menu, the fixed menu tools stay after them', () => {
    const { slots, overflow, collapsible } = splitToolbar(tools, false, 2);
    expect(describeSlots(slots)).toEqual(ids(tools.slice(0, 9)));
    expect(ids(overflow)).toEqual([
      'core.eraser',
      'app.pin',
      'core.image',
      'core.frame',
      'core.laser',
    ]);
    expect(collapsible).toBe(6);
  });

  test('regular: the toolbar keeps its first three tools however narrow the row', () => {
    const { slots, collapsible } = splitToolbar(tools, false, 50);
    expect(describeSlots(slots)).toEqual(['core.hand', 'core.select', 'core.rectangle']);
    expect(collapsible).toBe(0);
    expect(splitToolbar(tools, false).collapsible).toBe(8);
  });

  test('compact: essential tools in phone order, shapes and lines grouped, the rest in the menu', () => {
    const { slots, overflow } = splitToolbar(tools, true);
    expect(describeSlots(slots)).toEqual([
      'core.hand',
      'core.select',
      'core.freedraw',
      'core.eraser',
      ['core.rectangle', 'core.diamond', 'core.ellipse'],
      ['core.arrow', 'core.line'],
    ]);
    expect(
      slots.filter((slot) => slot.kind === 'group').map((slot) => slot.kind === 'group' && slot.id),
    ).toEqual(['shapes', 'linear']);
    expect(ids(overflow)).toEqual([
      'core.text',
      'app.pin',
      'core.image',
      'core.frame',
      'core.laser',
    ]);
  });

  test('compact: every tool lands in exactly one place', () => {
    const { slots, overflow } = splitToolbar(tools, true);
    const placed = slots.flatMap((slot) =>
      slot.kind === 'tool' ? [slot.tool.id] : ids(slot.tools),
    );
    expect([...placed, ...ids(overflow)].sort()).toEqual(ids(tools).sort());
  });

  test('compact: hidden tools drop out; a group left with one tool becomes a plain button', () => {
    const without = tools.filter(
      (tool) =>
        ![
          'core.eraser',
          'core.hand',
          'core.line',
          'core.diamond',
          'core.ellipse',
          'core.rectangle',
        ].includes(tool.id),
    );
    const { slots } = splitToolbar(without, true);
    expect(describeSlots(slots)).toEqual(['core.select', 'core.freedraw', 'core.arrow']);
  });

  test('does not reorder its input', () => {
    const copy = [...tools];
    splitToolbar(tools, true);
    expect(tools).toEqual(copy);
  });
});

describe('groupFace', () => {
  const shapes = ['core.rectangle', 'core.diamond', 'core.ellipse'];

  test('shows the active tool while it belongs to the group', () => {
    expect(groupFace(shapes, 'core.ellipse', 'core.diamond')).toBe('core.ellipse');
  });

  test('keeps showing the last used tool once another tool is active', () => {
    expect(groupFace(shapes, 'core.select', 'core.diamond')).toBe('core.diamond');
  });

  test('falls back to the first tool', () => {
    expect(groupFace(shapes, 'core.select', undefined)).toBe('core.rectangle');
    // A remembered tool the host has since removed is ignored.
    expect(groupFace(shapes, 'core.select', 'core.line')).toBe('core.rectangle');
    expect(groupFace([], 'core.select', undefined)).toBeUndefined();
  });
});
