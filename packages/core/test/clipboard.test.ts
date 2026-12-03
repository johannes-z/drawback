import { describe, expect, test } from 'bun:test';
import { object } from 'valibot';
import {
  ValidationError,
  defineElement,
  linearWorldPoints,
  type AnyEditor,
  type ClipboardFallbackEvent,
  type ElementId,
  type ElementRecord,
  type GroupId,
} from '../src/index.js';
import { idGenerator, setupEditor } from './helpers.js';

function rect(editor: AnyEditor, x: number, y: number, extra: object = {}): ElementId {
  return editor.elements.create({ type: 'core.rectangle', x, y, w: 40, h: 40, ...extra });
}

function all(editor: AnyEditor): readonly ElementRecord[] {
  return editor.elements.query({ includeHidden: true });
}

describe('clipboard', () => {
  test('pastes an internal copy larger than the outside clipboard limit', () => {
    const { editor } = setupEditor();
    const ids = Array.from({ length: 6 }, (_, index) =>
      rect(editor, index * 50, 0, { data: { blob: 'x'.repeat(1024 * 1024) } }),
    );
    editor.selection.set(ids);
    editor.clipboard.copy();

    expect(editor.clipboard.paste().elementIds).toHaveLength(6);
  });

  test('copy and paste regenerate ids and cascade repeated pastes', () => {
    const { editor } = setupEditor();
    const a = rect(editor, 0, 0);
    editor.selection.set([a]);
    const payload = editor.clipboard.copy();
    expect(payload.elements).toHaveLength(1);
    expect(payload.format).toBe('interactive-canvas-clipboard');

    const first = editor.clipboard.paste();
    const second = editor.clipboard.paste();
    const ids = new Set(all(editor).map((element) => element.id));
    expect(ids.size).toBe(3);
    expect(first.elementIds[0]).not.toBe(a);
    expect(editor.elements.get(first.elementIds[0]!)).toMatchObject({ x: 10, y: 10 });
    expect(editor.elements.get(second.elementIds[0]!)).toMatchObject({ x: 20, y: 20 });
    expect(editor.selection.get()).toEqual(second.elementIds);
    expect(editor.history.entries().at(-1)?.label).toBe('Paste');

    const at = editor.clipboard.paste(undefined, { at: { x: 500, y: 500 } });
    expect(editor.elements.get(at.elementIds[0]!)).toMatchObject({ x: 480, y: 480 });
  });

  test('groups are recreated and partial selections expand to whole groups', () => {
    const { editor } = setupEditor();
    const a = rect(editor, 0, 0);
    const b = rect(editor, 60, 0);
    const outer = editor.groups.group([a, b]);
    const result = editor.clipboard.paste(editor.clipboard.serialize([a]));
    expect(result.elementIds).toHaveLength(2);
    const pasted = result.elementIds.map((id) => editor.elements.get(id)!);
    const groupIds = new Set(pasted.map((element) => element.groupId));
    expect(groupIds.size).toBe(1);
    expect([...groupIds][0]).not.toBe(outer as GroupId);
    expect(editor.groups.get([...groupIds][0]!)).toBeDefined();
  });

  test('connectors keep internal bindings and drop external ones', () => {
    const { editor } = setupEditor();
    const a = rect(editor, 0, 0);
    const b = rect(editor, 200, 0);
    const arrow = editor.elements.create({
      type: 'core.arrow',
      x: 50,
      y: 20,
      w: 140,
      h: 0,
      props: {
        points: [
          [0, 0],
          [140, 0],
        ],
      },
    });
    editor.bindings.bind(arrow, 'start', { elementId: a, mode: 'element', gap: 4 });
    editor.bindings.bind(arrow, 'end', { elementId: b, mode: 'element', gap: 4 });

    const internal = editor.clipboard.paste(editor.clipboard.serialize([a, b, arrow]));
    const copies = internal.elementIds.map((id) => editor.elements.get(id)!);
    const copiedArrow = copies.find((element) => element.type === 'core.arrow')!;
    const props = copiedArrow.props as { start: { binding: { elementId: string } | null } };
    expect(internal.elementIds).toContain(props.start.binding?.elementId as ElementId);

    const before = linearWorldPoints(editor.elements.get(arrow)!);
    const external = editor.clipboard.paste(editor.clipboard.serialize([arrow]), {
      at: { x: 120, y: 20 },
    });
    const lone = editor.elements.get(external.elementIds[0]!)!;
    expect((lone.props as { end: { binding: unknown } }).end.binding).toBeNull();
    const after = linearWorldPoints(lone);
    expect(after.at(-1)!.x - after[0]!.x).toBeCloseTo(before.at(-1)!.x - before[0]!.x);
  });

  test('assets are reused by id or source instead of duplicated', () => {
    const { editor: source } = setupEditor();
    const { editor: target } = setupEditor({ idGenerator: idGenerator('target') });
    const assetId = source.assets.register({
      src: 'https://cdn.example.com/a.png',
      width: 10,
      height: 10,
    });
    const image = source.elements.create({
      type: 'core.image',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      props: { assetId, naturalWidth: 10, naturalHeight: 10 },
    } as never);
    const payload = source.clipboard.serialize([image]);
    expect(payload.assets).toHaveLength(1);

    source.clipboard.paste(payload);
    expect(source.assets.list()).toHaveLength(1);

    const pasted = target.clipboard.paste(payload);
    target.clipboard.paste(payload);
    expect(target.assets.list()).toHaveLength(1);
    expect((target.elements.get(pasted.elementIds[0]!)!.props as { assetId: string }).assetId).toBe(
      assetId,
    );

    const other = target.assets.register({ src: 'https://cdn.example.com/a.png' });
    expect(other).not.toBe(assetId);
  });

  test('layers: same document keeps layers, other documents use the active layer', () => {
    const { editor } = setupEditor();
    const notes = editor.layers.create({ name: 'Notes' });
    const id = rect(editor, 0, 0, { layerId: notes });
    const same = editor.clipboard.paste(editor.clipboard.serialize([id]));
    expect(editor.elements.get(same.elementIds[0]!)?.layerId).toBe(notes);

    const { editor: other } = setupEditor({ idGenerator: idGenerator('other') });
    const pasted = other.clipboard.paste(editor.clipboard.serialize([id]));
    expect(other.elements.get(pasted.elementIds[0]!)?.layerId).toBe(other.layers.active());

    const forced = editor.clipboard.paste(editor.clipboard.serialize([id]), {
      layerId: editor.layers.list()[0]!.id,
    });
    expect(editor.elements.get(forced.elementIds[0]!)?.layerId).toBe(editor.layers.list()[0]!.id);
  });

  test('a copied layer pastes as new layers with its nested layers and elements', () => {
    const { editor } = setupEditor();
    const base = editor.layers.list()[0]!.id;
    const top = editor.layers.create({ name: 'Top' });
    const map = editor.layers.create({ name: 'Map', after: base });
    const fog = editor.layers.create({ name: 'Fog', parentId: map, hidden: true });
    const wall = rect(editor, 10, 20, { layerId: map });
    rect(editor, 30, 40, { layerId: fog });
    editor.selection.set([wall]);

    const payload = editor.clipboard.copyLayer(map);
    expect(payload.copiedLayers?.map((layer) => layer.name)).toEqual(['Map', 'Fog']);
    expect(payload.elements).toHaveLength(2);

    const result = editor.clipboard.paste(undefined, { layerId: map });
    const [newMap, newFog] = result.layerIds ?? [];
    expect(editor.layers.get(newMap!)).toMatchObject({ name: 'Map' });
    expect(editor.layers.get(newMap!)?.parentId).toBeUndefined();
    expect(editor.layers.get(newFog!)).toMatchObject({
      name: 'Fog',
      parentId: newMap,
      hidden: true,
    });
    // Directly above the copied layer, below the one that was above it.
    const order = (id: string) => editor.layers.get(id as never)!.order;
    expect(order(newMap!) > order(map)).toBe(true);
    expect(order(newMap!) < order(top)).toBe(true);
    const pasted = result.elementIds.map((id) => editor.elements.get(id)!);
    expect(pasted.map((element) => `${element.layerId}@${element.x},${element.y}`)).toEqual([
      `${newMap}@10,20`,
      `${newFog}@30,40`,
    ]);
    expect(editor.selection.get()).toEqual([wall]);
  });

  test('cutting a layer deletes it and pasting brings it back', () => {
    const { editor } = setupEditor();
    const map = editor.layers.create({ name: 'Map' });
    rect(editor, 0, 0, { layerId: map });

    editor.clipboard.cutLayer(map);
    expect(editor.layers.get(map)).toBeUndefined();
    expect(all(editor)).toHaveLength(0);

    const result = editor.clipboard.paste();
    expect(editor.layers.get(result.layerIds![0]!)?.name).toBe('Map');
    expect(all(editor).map((element) => element.layerId as string)).toEqual([result.layerIds![0]!]);

    editor.clipboard.cutLayer(result.layerIds![0]!);
    const last = editor.layers.list()[0]!.id;
    expect(() => editor.clipboard.cutLayer(last)).toThrow();
    expect(editor.clipboard.current()?.copiedLayers?.[0]?.name).toBe('Map');
  });

  test('permissions, hooks and cut', () => {
    const { editor } = setupEditor();
    const a = rect(editor, 0, 0);
    const locked = rect(editor, 100, 0, { locked: true });
    const payload = editor.clipboard.serialize([a]);
    editor.modes.set('view');
    const count = all(editor).length;
    expect(() => editor.clipboard.paste(payload)).toThrow();
    expect(all(editor)).toHaveLength(count);
    editor.modes.set('edit');

    const stop = editor.clipboard.onBeforePaste(() => false);
    expect(editor.clipboard.paste(payload).elementIds).toEqual([]);
    stop();
    editor.clipboard.onBeforePaste((current) => ({ ...current, elements: [] }));
    expect(editor.clipboard.paste(payload).elementIds).toEqual([]);

    const cut = setupEditor().editor;
    const keep = rect(cut, 0, 0, { locked: true });
    const gone = rect(cut, 100, 0);
    const result = cut.clipboard.cut([keep, gone]);
    expect(result.deleted).toEqual([gone]);
    expect(result.kept).toEqual([keep]);
    expect(cut.elements.get(gone)).toBeUndefined();
    expect(locked).toBeDefined();
  });

  test('custom element hooks sanitize copies and adjust pastes', () => {
    const secret = defineElement({
      type: 'example.secret',
      version: 1,
      schema: object({}),
      defaults: () => ({}),
      clipboard: {
        copy: (element) => (element.data?.['example.hidden'] === true ? undefined : element),
        paste: (record) => ({ ...record, name: 'pasted' }),
      },
    });
    const { editor } = setupEditor({ elements: [secret] });
    const visible = editor.elements.create({ type: 'example.secret', x: 0, y: 0, w: 10, h: 10 });
    const hidden = editor.elements.create({
      type: 'example.secret',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      data: { 'example.hidden': true },
    });
    const payload = editor.clipboard.serialize([visible, hidden]);
    expect(payload.elements.map((element) => element.id)).toEqual([visible]);
    const pasted = editor.clipboard.paste(payload);
    expect(editor.elements.get(pasted.elementIds[0]!)?.name).toBe('pasted');
  });

  test('plain text paste and payload validation', async () => {
    const { editor } = setupEditor();
    const result = await editor.clipboard.pasteText('Hello from the clipboard', {
      at: { x: 100, y: 100 },
    });
    expect(result.kind).toBe('text');
    const text = editor.elements.query({ type: 'core.text' })[0]!;
    expect((text.props as { text: string }).text).toBe('Hello from the clipboard');

    const id = rect(editor, 0, 0);
    const json = JSON.stringify(editor.clipboard.serialize([id]));
    const viaText = await editor.clipboard.pasteText(json);
    expect(viaText.kind).toBe('elements');

    expect(() =>
      editor.clipboard.deserialize('{"format":"interactive-canvas-clipboard","formatVersion":2}'),
    ).toThrow(ValidationError);
    expect(() =>
      editor.clipboard.deserialize({
        format: 'interactive-canvas-clipboard',
        formatVersion: 1,
        elements: [{ kind: 'element', id: 'x', type: 'core.rectangle' }],
      }),
    ).toThrow(ValidationError);
    expect(() => editor.clipboard.deserialize('x'.repeat(6 * 1024 * 1024))).toThrow(
      ValidationError,
    );
    expect(() => editor.clipboard.deserialize('{"__proto__":{}}')).toThrow(ValidationError);
  });

  test('system clipboard falls back to the internal buffer', async () => {
    const { editor } = setupEditor();
    const fallbacks: ClipboardFallbackEvent[] = [];
    editor.events.on('clipboard.fallback', (event) => fallbacks.push(event));
    const id = rect(editor, 0, 0);
    editor.selection.set([id]);
    await editor.clipboard.copyToSystem();
    const pasted = await editor.clipboard.pasteFromSystem();
    expect('elementIds' in pasted ? pasted.elementIds : []).toHaveLength(1);
    expect(fallbacks.map((event) => event.operation)).toEqual(['copy', 'paste']);

    editor.clipboard.setSystemBridge({
      write: async () => {
        throw new Error('denied');
      },
      read: async () => ({ text: 'from system' }),
    });
    await editor.clipboard.copyToSystem();
    expect(fallbacks.at(-1)).toEqual({ operation: 'copy', reason: 'denied' });
    const text = await editor.clipboard.pasteFromSystem();
    expect('kind' in text ? text.kind : '').toBe('text');
  });
});
