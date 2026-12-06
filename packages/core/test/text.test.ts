import { describe, expect, test } from 'bun:test';
import { object } from 'valibot';
import {
  LABEL_STYLE_DEFAULTS,
  PermissionDeniedError,
  TEXT_STYLE_KEYS,
  defineElement,
  ValidationError,
  createApproximateMeasurer,
  linearWorldPoints,
  readTextProps,
  type AnyEditor,
  type ChangeSet,
  type ElementId,
  type ElementRecord,
  type FontLoader,
  type FontStatusEvent,
  type InteractionPreviewEvent,
  type TextEditingEvent,
} from '../src/index.js';
import { Pointer, key, setupEditor } from './helpers.js';

const measurer = createApproximateMeasurer();
const sans = { family: 'core.sans', size: 20, weight: 400, style: 'normal' } as const;
const width = (text: string) => measurer.measure(text, sans).width;

function element(editor: AnyEditor, id: ElementId): ElementRecord {
  const record = editor.elements.get(id);

  if (record === undefined) {
    throw new Error(`Missing ${id}`);
  }

  return record;
}

function textOf(record: ElementRecord): string {
  return (record.props as { text: string }).text;
}

describe('text element', () => {
  test('auto boxes fit their text and keep the alignment anchor', () => {
    const { editor } = setupEditor();
    const id = editor.text.create({ text: 'Hello', x: 100, y: 50 });
    const created = element(editor, id);
    expect(created.w).toBeCloseTo(width('Hello'));
    expect(created.h).toBeCloseTo(25);
    expect(created.style).toMatchObject({ fontFamily: 'core.sans', textAlign: 'left' });

    editor.elements.update(id, { props: { text: 'Hello\nworld!!', sizing: 'auto' } });
    expect(element(editor, id)).toMatchObject({ x: 100, h: 50 });

    editor.styles.apply([id], { textAlign: 'center' });
    const before = element(editor, id);
    const center = before.x + before.w / 2;
    editor.elements.update(id, { props: { text: 'Hi', sizing: 'auto' } });
    const after = element(editor, id);
    expect(after.x + after.w / 2).toBeCloseTo(center);

    editor.styles.apply([id], { textAlign: 'right' });
    const right = element(editor, id).x + element(editor, id).w;
    editor.elements.update(id, { props: { text: 'Hi there', sizing: 'auto' } });
    expect(element(editor, id).x + element(editor, id).w).toBeCloseTo(right);
  });

  test('fixed boxes wrap at their width and grow in height', () => {
    const { editor } = setupEditor();
    const id = editor.text.create({ text: 'one two three four', x: 0, y: 0, width: 80 });
    const record = element(editor, id);
    expect(record.w).toBe(80);
    expect(record.h).toBeGreaterThan(25);
    expect(editor.text.layout(id)?.layout.lines.length).toBe(Math.round(record.h / 25));
  });

  test('normalizes line endings and control characters', () => {
    const { editor } = setupEditor();
    const id = editor.text.create({ text: 'a\r\nb\rc\u0007d\te', x: 0, y: 0 });
    expect(textOf(element(editor, id))).toBe('a\nb\ncd\te');
  });

  test('styles.apply refits every auto text in one change set', () => {
    const { editor } = setupEditor();
    const ids = ['a', 'bb', 'ccc'].map((text, index) =>
      editor.text.create({ text, x: 0, y: index * 40 }),
    );
    const commits: ChangeSet[] = [];
    editor.events.on('transaction.commit', (event) => commits.push(event.changeSet));
    editor.styles.apply(ids, { fontSize: 40 });
    expect(commits).toHaveLength(1);
    expect(element(editor, ids[2]!).w).toBeCloseTo(
      measurer.measure('ccc', { ...sans, size: 40 }).width,
    );
    expect(element(editor, ids[2]!).h).toBeCloseTo(50);
  });

  test('side resize switches to fixed width and corner resize scales the font', () => {
    const { editor } = setupEditor();
    const id = editor.text.create({ text: 'scale me', x: 0, y: 0 });
    const record = element(editor, id);
    editor.elements.update(id, { w: record.w * 2, h: record.h * 2 });
    expect(element(editor, id).style?.fontSize).toBeCloseTo(40);
    expect((element(editor, id).props as { sizing: string }).sizing).toBe('auto');

    editor.elements.update(id, { w: 40 });
    const narrowed = element(editor, id);
    expect((narrowed.props as { sizing: string }).sizing).toBe('fixed');
    expect(narrowed.w).toBe(40);
    expect(narrowed.h).toBeGreaterThan(50);
  });

  test('remote change sets are applied as-is without re-measuring', () => {
    const { editor } = setupEditor();
    const id = editor.text.create({ text: 'short', x: 0, y: 0 });
    editor.sync.applyChanges(
      {
        format: 'drawback/changes',
        formatVersion: 1,
        id: 'remote-1',
        origin: { kind: 'remote' },
        ops: [
          { op: 'patch', kind: 'element', id, set: { 'props.text': 'much longer text', w: 5 } },
        ],
      },
      { origin: { kind: 'remote', peerId: 'peer' } },
    );
    expect(element(editor, id).w).toBe(5);
  });

  test('checked trust accepts derived sizes for content edits without resize rights', () => {
    const sender = setupEditor().editor;
    const receiver = setupEditor().editor;
    const id = sender.text.create({ text: 'a', x: 0, y: 0, id: 'text-1' });
    receiver.document.load(sender.document.serialize());
    receiver.permissions.setResolver((target, computed) =>
      target.kind === 'element' ? computed.without('core.resize') : computed,
    );
    const changes: ChangeSet[] = [];
    sender.events.on('transaction.commit', (event) => changes.push(event.changeSet));
    sender.elements.update(id, { props: { text: 'a much longer text', sizing: 'auto' } });

    const result = receiver.sync.applyChanges(JSON.parse(JSON.stringify(changes[0])), {
      origin: { kind: 'remote', peerId: 'sender' },
      trust: 'checked',
    });
    expect(result.status).toBe('applied');
    expect(element(receiver, id).w).toBeCloseTo(element(sender, id).w);

    const resize = receiver.sync.applyChanges(
      {
        format: 'drawback/changes',
        formatVersion: 1,
        id: 'resize-only',
        origin: { kind: 'remote' },
        ops: [{ op: 'patch', kind: 'element', id, set: { w: 500 } }],
      },
      { origin: { kind: 'remote', peerId: 'sender' }, trust: 'checked' },
    );
    expect(resize.status).toBe('rejected');
  });
});

describe('labels', () => {
  test('labels grow their shape and never shrink it', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 100, h: 40 });
    expect(element(editor, id).style).toMatchObject({
      textAlign: 'center',
      verticalAlign: 'middle',
    });
    editor.elements.update(id, { label: { text: 'one\ntwo\nthree\nfour' } });
    expect(element(editor, id).h).toBeCloseTo(4 * 25 + 16);
    expect(element(editor, id).y).toBe(0);
    editor.elements.update(id, { label: { text: 'one' } });
    expect(element(editor, id).h).toBeCloseTo(4 * 25 + 16);

    const ellipse = editor.elements.create({
      type: 'core.ellipse',
      x: 0,
      y: 0,
      w: 200,
      h: 20,
      label: { text: 'x' },
    });
    expect(element(editor, ellipse).h).toBeCloseTo((25 + 16) / Math.SQRT1_2);
    const diamond = editor.elements.create({
      type: 'core.diamond',
      x: 0,
      y: 0,
      w: 200,
      h: 20,
      label: { text: 'x' },
    });
    expect(element(editor, diamond).h).toBeCloseTo((25 + 16) * 2);
  });

  test('bound arrows follow label growth in the same transaction', () => {
    const { editor } = setupEditor();
    const box = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 100, h: 40 });
    const arrow = editor.elements.create({
      type: 'core.arrow',
      x: 50,
      y: 200,
      w: 0,
      h: 100,
      props: {
        points: [
          [0, 0],
          [0, -100],
        ],
      },
    });
    editor.bindings.bind(arrow, 'end', { elementId: box, mode: 'element', gap: 4 });
    const commits: ChangeSet[] = [];
    editor.events.on('transaction.commit', (event) => commits.push(event.changeSet));
    editor.elements.update(box, { label: { text: 'a\nb\nc\nd\ne\nf' } });
    expect(commits).toHaveLength(1);
    const end = linearWorldPoints(element(editor, arrow)).at(-1);
    expect(end?.y).toBeCloseTo(element(editor, box).h + 4, 0);
  });

  test('validates labels only for labelable types', () => {
    const { editor } = setupEditor();
    expect(() =>
      editor.elements.create({
        type: 'core.rectangle',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        label: 'plain' as never,
      }),
    ).toThrow(ValidationError);
    expect(() =>
      editor.elements.create({
        type: 'core.rectangle',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        label: { text: 'x', unknown: 1 } as never,
      }),
    ).toThrow(ValidationError);
    const freedraw = editor.elements.create({
      type: 'core.freedraw',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      label: 'anything' as never,
    });
    expect(element(editor, freedraw).label).toBe('anything');
  });

  test('custom elements opt in through the label hook', () => {
    const token = defineElement({
      type: 'example.token',
      version: 1,
      schema: object({}),
      defaults: () => ({}),
      style: { keys: TEXT_STYLE_KEYS, defaults: LABEL_STYLE_DEFAULTS },
      label: {
        textBox: (element) => ({
          minX: -40,
          minY: element.h + 4,
          maxX: element.w + 40,
          maxY: element.h + 30,
        }),
      },
    });
    const { editor } = setupEditor({ elements: [token] });
    const id = editor.elements.create({
      type: 'example.token',
      x: 0,
      y: 0,
      w: 40,
      h: 40,
      label: { text: 'Goblin' },
    });
    const layout = editor.text.layout(id);
    expect(layout?.target).toBe('label');
    expect(layout?.box.minY).toBeGreaterThan(40);
    expect(element(editor, id).h).toBe(40);
    expect(editor.text.canEdit(id)).toBe(true);
    expect(() => editor.elements.update(id, { label: { text: 'x', bad: true } as never })).toThrow(
      ValidationError,
    );
  });

  test('records without text style keys lay out with the defaults chain', () => {
    const { editor } = setupEditor();
    editor.document.load({
      format: 'drawback/document',
      formatVersion: 1,
      id: 'old',
      records: [
        {
          kind: 'layer',
          id: 'l',
          order: 'a0',
          name: 'L',
          hidden: false,
          locked: false,
          opacity: 1,
        },
        {
          kind: 'element',
          id: 'old-box',
          type: 'core.rectangle',
          typeVersion: 1,
          layerId: 'l',
          order: 'a0',
          x: 0,
          y: 0,
          w: 100,
          h: 60,
          rotation: 0,
          flipX: false,
          flipY: false,
          hidden: false,
          locked: false,
          opacity: 1,
          props: {},
          style: { strokeColor: '#000000' },
          label: { text: 'old' },
        },
      ],
    } as never);
    const layout = editor.text.layout('old-box' as ElementId);
    expect(layout?.font).toEqual({ family: 'core.sans', size: 20, weight: 400, style: 'normal' });
    expect(layout?.align).toBe('center');
  });

  test('connector labels extend bounds and hit testing', () => {
    const { editor } = setupEditor();
    const arrow = editor.elements.create({
      type: 'core.arrow',
      x: 0,
      y: 100,
      w: 200,
      h: 0,
      props: {
        points: [
          [0, 0],
          [200, 0],
        ],
      },
    });
    const plain = editor.elements.bounds(arrow, 'geometric');
    editor.elements.update(arrow, { label: { text: 'label\nsecond' } });
    const labelled = editor.elements.bounds(arrow, 'geometric');
    expect(labelled!.maxY - labelled!.minY).toBeGreaterThan(plain!.maxY - plain!.minY + 40);
    expect(editor.elements.hitTest({ x: 100, y: 120 })).toContain(arrow);
    expect(editor.text.labelHit(arrow, { x: 100, y: 100 })).toBe(true);
    expect(editor.text.labelHit(arrow, { x: 5, y: 100 })).toBe(false);
  });
});

describe('unbinding labels', () => {
  test('moves a shape label into a text element at the same place', () => {
    const { editor } = setupEditor();
    const below = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 100,
      y: 100,
      w: 200,
      h: 100,
      style: { textColor: '#ff0000', fontSize: 30 },
      label: { text: 'Hello' },
    });
    const above = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 10, h: 10 });
    const before = editor.text.layout(id);
    editor.selection.set([id]);
    expect(editor.commands.canExecute('core.text.unbind')).toBe(true);

    const [textId] = editor.text.unbindLabels([id]);

    if (textId === undefined) {
      throw new Error('No text element was created.');
    }

    const text = element(editor, textId);
    expect(element(editor, id).label).toBeUndefined();
    expect(textOf(text)).toBe('Hello');
    // Cropped to the text and centered where the label was.
    expect(text.w).toBeCloseTo(width('Hello') * 1.5);
    expect(text.x + text.w / 2).toBeCloseTo(200);
    expect(text.y).toBeCloseTo(100 + (before?.box.minY ?? Number.NaN));
    expect(readTextProps(text).sizing).toBe('auto');
    expect(text.style).toMatchObject({ textColor: '#ff0000', fontSize: 30, textAlign: 'center' });
    expect(editor.elements.inRenderOrder().map((record) => record.id)).toEqual([
      below,
      id,
      textId,
      above,
    ]);
    expect(editor.commands.canExecute('core.text.unbind')).toBe(false);

    editor.history.undo();
    expect(element(editor, id).label).toEqual({ text: 'Hello' });
    expect(editor.elements.get(textId)).toBeUndefined();
  });

  test('a wrapped label becomes one unwrapped line, like Excalidraw', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 60,
      h: 60,
      label: { text: 'one two three' },
    });
    expect(editor.text.layout(id)?.layout.lines.length).toBeGreaterThan(1);

    const [textId] = editor.text.unbindLabels([id]);
    const layout = textId === undefined ? undefined : editor.text.layout(textId);

    expect(layout?.layout.lines).toHaveLength(1);
    expect(layout?.layout.width).toBeCloseTo(width('one two three'));
  });

  test('skips elements without a label and returns nothing', () => {
    const { editor } = setupEditor();
    const plain = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 50, h: 50 });
    const text = editor.text.create({ text: 'free', x: 0, y: 0 });

    expect(editor.text.canUnbindLabel(plain)).toBe(false);
    expect(editor.text.canUnbindLabel(text)).toBe(false);
    expect(editor.text.unbindLabels([plain, text])).toEqual([]);
  });
});

describe('editing sessions', () => {
  test('one session is one undo entry and cancel restores the text', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 120, h: 60 });
    const undoBefore = editor.history.entries().length;
    const events: TextEditingEvent[] = [];
    editor.events.on('text.editing', (event) => events.push(event));

    const session = editor.text.startEditing(id, { selection: 'all' });
    expect(session.target).toBe('label');
    editor.text.update('H');
    editor.text.update('Hi');
    expect(editor.interactions.preview(id)?.label).toEqual({ text: 'Hi' });
    editor.text.stopEditing();
    expect(element(editor, id).label).toEqual({ text: 'Hi' });
    expect(events.map((event) => event.state)).toEqual(['start', 'change', 'change', 'end']);
    expect(events.at(-1)?.reason).toBe('commit');
    editor.history.undo();
    expect(element(editor, id).label).toBeUndefined();
    editor.history.redo();

    editor.text.startEditing(id);
    editor.text.update('changed');
    editor.text.stopEditing({ commit: false });
    expect(element(editor, id).label).toEqual({ text: 'Hi' });
    expect(editor.text.editing()).toBeUndefined();
    expect(editor.history.entries().length).toBe(undoBefore + 1);
  });

  test('empty sessions leave no element, delete text or unset labels', () => {
    const { editor } = setupEditor();
    const commits: ChangeSet[] = [];
    editor.events.on('transaction.commit', (event) => commits.push(event.changeSet));
    editor.text.startCreating({ x: 0, y: 0 });
    editor.text.update('   ');
    editor.text.stopEditing();
    expect(commits).toHaveLength(0);
    expect(editor.elements.query({ type: 'core.text' })).toHaveLength(0);

    const session = editor.text.startCreating({ x: 10, y: 10 });
    editor.text.update('new text');
    editor.text.stopEditing();
    expect(textOf(element(editor, session.elementId))).toBe('new text');
    expect(commits[0]?.previewId).toBe(session.id);

    editor.text.startEditing(session.elementId);
    editor.text.update('');
    editor.text.stopEditing();
    expect(editor.elements.get(session.elementId)).toBeUndefined();

    const box = editor.elements.create({
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 50,
      h: 50,
      label: { text: 'x' },
    });
    editor.text.startEditing(box);
    editor.text.update(' ');
    editor.text.stopEditing();
    expect(element(editor, box).label).toBeUndefined();
  });

  test('composition pauses previews until it ends', () => {
    const { editor, scheduler } = setupEditor();
    const previews: InteractionPreviewEvent[] = [];
    editor.events.on('interaction.preview', (event) => previews.push(event));
    const session = editor.text.startCreating({ x: 0, y: 0 });
    scheduler.advance(20);
    const count = previews.length;
    editor.text.update('に', { composing: true });
    editor.text.update('にほ', { composing: true });
    scheduler.advance(20);
    expect(previews.length).toBe(count);
    editor.text.update('日本', { composing: false });
    scheduler.advance(20);
    expect(previews.at(-1)?.creations[0]?.props).toMatchObject({ text: '日本' });
    editor.text.stopEditing();
    expect(textOf(element(editor, session.elementId))).toBe('日本');
  });

  test('editing requires content rights and is blocked in view mode', () => {
    const { editor } = setupEditor();
    const id = editor.text.create({ text: 'x', x: 0, y: 0 });
    editor.modes.set('view');
    expect(editor.text.canEdit(id)).toBe(false);
    expect(() => editor.text.startEditing(id)).toThrow(PermissionDeniedError);
    editor.modes.set('edit');
    editor.permissions.setResolver((target, computed) =>
      target.kind === 'element' ? computed.without('core.edit.content') : computed,
    );
    expect(() => editor.text.startEditing(id)).toThrow(PermissionDeniedError);
  });

  test('a remote delete ends the session without committing', () => {
    const { editor } = setupEditor();
    const id = editor.text.create({ text: 'x', x: 0, y: 0 });
    const events: TextEditingEvent[] = [];
    editor.events.on('text.editing', (event) => events.push(event));
    editor.text.startEditing(id);
    editor.text.update('xy');
    editor.sync.applyChanges(
      {
        format: 'drawback/changes',
        formatVersion: 1,
        id: 'remote-delete',
        origin: { kind: 'remote' },
        ops: [{ op: 'delete', kind: 'element', id }],
      },
      { origin: { kind: 'remote', peerId: 'peer' } },
    );
    expect(editor.text.editing()).toBeUndefined();
    expect(events.at(-1)?.reason).toBe('deleted');
  });

  test('starting another interaction commits the pending text', () => {
    const { editor } = setupEditor();
    const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 120, h: 60 });
    editor.text.startEditing(id);
    editor.text.update('kept');
    editor.interactions.begin({ kind: 'translate' }).cancel();
    expect(element(editor, id).label).toEqual({ text: 'kept' });
  });

  test('text tool clicks create text and double-click edits labels', () => {
    const { editor } = setupEditor();
    const pointer = new Pointer(editor);
    key(editor, 't');
    expect(editor.tools.active()).toBe('core.text');
    pointer.click(300, 300);
    expect(editor.text.editing()?.isNew).toBe(true);
    editor.text.update('typed');
    editor.text.stopEditing();
    expect(editor.elements.query({ type: 'core.text' }).map(textOf)).toEqual(['typed']);
    expect(editor.tools.active()).toBe('core.select');

    const box = editor.elements.create({ type: 'core.rectangle', x: 100, y: 100, w: 100, h: 50 });
    pointer.wait(1000);
    pointer.click(150, 125);
    pointer.click(150, 125);
    expect(editor.text.editing()).toMatchObject({ elementId: box, target: 'label' });
    editor.text.stopEditing();

    pointer.wait(1000);
    pointer.click(600, 600);
    pointer.click(600, 600);
    expect(editor.text.editing()?.isNew).toBe(true);
    editor.text.stopEditing();

    editor.selection.set([box]);
    key(editor, 'Enter');
    expect(editor.text.editing()?.elementId).toBe(box);
    editor.text.stopEditing();
  });

  test('live previews reach a remote editor and are cleared by the commit', () => {
    const { editor: a, scheduler: aScheduler } = setupEditor();
    const b = setupEditor().editor;
    const id = a.elements.create({
      id: 'box' as ElementId,
      type: 'core.rectangle',
      x: 0,
      y: 0,
      w: 100,
      h: 40,
    });
    b.document.load(a.document.serialize());
    a.events.on('interaction.preview', (preview) =>
      b.interactions.applyRemotePreview('a', JSON.parse(JSON.stringify(preview))),
    );
    a.events.on('document.change', (event) =>
      b.sync.applyChanges(JSON.parse(JSON.stringify(event.changeSet)), {
        origin: { kind: 'remote', peerId: 'a' },
      }),
    );
    a.text.startEditing(id);
    a.text.update('remote typing');
    aScheduler.advance(20);
    expect(b.interactions.effective(id)?.label).toEqual({ text: 'remote typing' });
    a.text.stopEditing();
    expect(b.elements.get(id)?.label).toEqual({ text: 'remote typing' });
    expect(b.interactions.remotePreviews()).toHaveLength(0);
  });
});

describe('fonts', () => {
  test('validates descriptors and falls back for unknown ids', () => {
    const { editor } = setupEditor();
    const errors: string[] = [];
    editor.events.on('error', (event) => errors.push(event.context));
    expect(() => editor.fonts.register({ id: 'nope', family: 'X' })).toThrow(ValidationError);
    expect(() =>
      editor.fonts.register({
        id: 'app.bad',
        family: 'Bad',
        sources: [{ url: 'javascript:alert(1)' }],
      }),
    ).toThrow(ValidationError);
    expect(() =>
      editor.fonts.register({
        id: 'app.data',
        family: 'Data',
        sources: [{ url: 'data:font/woff2;base64,AA' }],
      }),
    ).toThrow(ValidationError);
    editor.fonts.register(
      { id: 'app.data', family: 'Data', sources: [{ url: 'data:font/woff2;base64,AA' }] },
      { allowDataUrls: true },
    );
    expect(editor.fonts.resolve('app.missing').id).toBe('core.sans');
    editor.fonts.resolve('app.missing');
    expect(errors).toEqual(['fonts']);
    expect(editor.fonts.css({ family: 'core.mono', size: 12, weight: 700, style: 'italic' })).toBe(
      'italic 700 12px ui-monospace, "SFMono-Regular", "Menlo", "Consolas", monospace',
    );
  });

  test('loads through the installed loader and bumps the version', async () => {
    const { editor } = setupEditor();
    const errors: string[] = [];
    editor.events.on('error', (event) => errors.push(event.context));
    const statuses: FontStatusEvent[] = [];
    editor.events.on('font.status', (event) => statuses.push(event));
    editor.fonts.register({
      id: 'app.serif',
      family: 'Serif Test',
      sources: [{ url: '/serif.woff2' }],
    });
    editor.fonts.register({
      id: 'app.broken',
      family: 'Broken',
      sources: [{ url: '/broken.woff2' }],
    });
    const loaded: string[] = [];
    const loader: FontLoader = {
      load: async (font) => {
        loaded.push(font.id);

        if (font.id === 'app.broken') {
          throw new Error('404');
        }
      },
    };
    const restore = editor.fonts.setLoader(loader);
    const version = editor.fonts.version();
    await editor.fonts.load(['app.serif', 'app.broken', 'app.serif']);
    expect(loaded).toEqual(['app.serif', 'app.broken']);
    expect(editor.fonts.status('app.serif')).toBe('loaded');
    expect(editor.fonts.status('app.broken')).toBe('failed');
    expect(editor.fonts.version()).toBeGreaterThan(version);
    expect(statuses.map((event) => event.status)).toContain('loading');
    expect(errors).toEqual(['font load:app.broken']);
    restore();
  });

  test('font loads re-layout without document changes and refit is explicit', async () => {
    const { editor } = setupEditor();
    editor.fonts.register({
      id: 'app.wide',
      family: 'Wide',
      sources: [{ url: '/wide.woff2' }],
      metrics: { ascent: 0.9, descent: 0.2, avgAdvance: 0.55 },
    });
    const id = editor.text.create({ text: 'wide', x: 0, y: 0, style: { fontFamily: 'app.wide' } });
    const revision = editor.document.revision;
    editor.fonts.register(
      {
        id: 'app.wide',
        family: 'Wide',
        sources: [{ url: '/wide.woff2' }],
        metrics: { ascent: 0.9, descent: 0.2, avgAdvance: 1.1 },
      },
      { replace: true },
    );
    expect(editor.document.revision).toBe(revision);
    expect(editor.text.layout(id)?.layout.width).toBeGreaterThan(element(editor, id).w * 1.5);
    editor.text.refit();
    expect(element(editor, id).w).toBeCloseTo(editor.text.layout(id)?.layout.width ?? 0);
    expect(editor.history.canUndo()).toBe(true);
  });
});
