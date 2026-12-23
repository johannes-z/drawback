import { object, string } from 'valibot';
import {
  createEditor,
  defineElement,
  type AssetUploader,
  type ElementRecord,
} from '@drawback/core';
import { defineRenderer } from '@drawback/canvas';
import { defineReactRenderer, useEditor, useEditorValue } from '@drawback/react';
import { registerDefaultFonts, registerExtraFonts } from '@drawback/fonts';
import { fontFiles } from '@drawback/fonts/assets';
import type { PropertyEditorProps } from '@drawback/ui';
import { createContext, use, type ReactNode } from 'react';

export type CardRecord = ElementRecord<'example.card', { readonly label: string }>;
export type PinRecord = ElementRecord<'example.pin', { readonly label: string }>;

export const cardElement = defineElement({
  type: 'example.card',
  version: 1,
  schema: object({ label: string() }),
  defaults: () => ({ label: 'Counter' }),
  geometry: {
    shape: (element) => ({
      kind: 'rect',
      x: 0,
      y: 0,
      width: element.w,
      height: element.h,
      cornerRadius: 8,
    }),
    filled: () => true,
  },
  describe: (element) => ({
    label: `Card: ${(element.props as { label: string }).label}`,
    icon: 'element',
  }),
});

export const pinElement = defineElement({
  type: 'example.pin',
  version: 1,
  schema: object({ label: string() }),
  defaults: () => ({ label: 'Pin' }),
  geometry: {
    shape: (element) => ({
      kind: 'ellipse',
      cx: element.w / 2,
      cy: element.h / 2,
      rx: element.w / 2,
      ry: element.h / 2,
    }),
    filled: () => true,
  },
  capabilities: () => ({ rotate: false, resize: 'none', flip: false }),
  describe: (element) => ({ label: (element.props as { label: string }).label, icon: 'pin' }),
});

/** Host context that React HTML views read (demonstrates portal rendering). */
export const HostContext = createContext('no host context');

function CardView({ element }: { readonly element: CardRecord }): ReactNode {
  const editor = useEditor();
  const host = use(HostContext);
  const count = useEditorValue(
    (current) => current.elements.runtime.get<{ readonly count: number }>(element.id)?.count ?? 0,
    { events: ['element.runtime'] },
  );
  return (
    <button
      type="button"
      data-testid="card-view"
      data-host={host}
      style={{
        width: '100%',
        height: '100%',
        border: '1px solid #5b6dcb',
        borderRadius: 8,
        background: 'rgb(225 230 255 / 90%)',
        cursor: 'pointer',
        font: '13px system-ui, sans-serif',
      }}
      onClick={() => editor.elements.runtime.set(element.id, { count: count + 1 })}
    >
      {element.props.label} · {count}
    </button>
  );
}

export const cardRenderer = defineReactRenderer<CardRecord>('example.card', {
  draw(context, element, renderContext) {
    context.fillStyle = '#e1e6ff';
    context.strokeStyle = '#5b6dcb';
    context.lineWidth = 1;
    context.fill(renderContext.geometry.path);
    context.stroke(renderContext.geometry.path);
    context.fillStyle = '#242424';
    context.font = '13px system-ui, sans-serif';
    context.fillText(element.props.label, 10, 22);
  },
  view: CardView,
  interactive: 'when-selected',
  minZoom: 0.4,
});

export const pinRenderer = defineRenderer<PinRecord>('example.pin', {
  draw(context, _element, renderContext) {
    context.fillStyle = '#e8590c';
    context.fill(renderContext.geometry.path);
    context.strokeStyle = '#7a2e05';
    context.lineWidth = 2;
    context.stroke(renderContext.geometry.path);
  },
  minimap(context, element) {
    context.fillStyle = '#e8590c';
    context.beginPath();
    context.arc(element.w / 2, element.h / 2, Math.max(element.w, 60) / 2, 0, Math.PI * 2);
    context.fill();
  },
});

export const renderers = [cardRenderer, pinRenderer];

/** Property editor for cards: edits the label. */
export function CardProperties({ editor, elements }: PropertyEditorProps): ReactNode {
  const first = elements[0] as CardRecord | undefined;
  return (
    <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      <span>Label</span>
      <input
        data-testid="card-label"
        style={{ flex: 1, minWidth: 0 }}
        defaultValue={first?.props.label ?? ''}
        key={first?.id}
        onChange={(event) => {
          const label = event.target.value;
          editor.transact(
            (transaction) => {
              for (const element of elements) {
                transaction.elements.update(element.id, { props: { label } });
              }
            },
            { label: 'Rename card', mergeKey: 'example.card.label' },
          );
        }}
      />
    </label>
  );
}

const uploader: AssetUploader = {
  async upload(file, context) {
    const response = await fetch('/uploads', {
      method: 'POST',
      body: await file.arrayBuffer(),
      headers: { 'Content-Type': context.mime },
      signal: context.signal as AbortSignal,
    });

    if (!response.ok) {
      throw new Error(`Upload failed with HTTP ${response.status}`);
    }

    return (await response.json()) as { src: string };
  },
};

export function createExampleEditor() {
  const editor = createEditor({ elements: [cardElement, pinElement] });
  editor.assets.configure({ uploader });
  registerDefaultFonts(editor, { files: fontFiles });
  registerExtraFonts(editor, { files: fontFiles });
  return editor;
}

export function addSampleContent(editor: ReturnType<typeof createExampleEditor>): void {
  editor.transact(
    (transaction) => {
      transaction.elements.create({
        type: 'core.rectangle',
        x: 80,
        y: 80,
        w: 180,
        h: 110,
        style: { fillStyle: 'hachure', fillColor: '#a5d8ff', strokeColor: '#1971c2' },
      });
      transaction.elements.create({
        type: 'core.ellipse',
        x: 380,
        y: 100,
        w: 140,
        h: 100,
        style: { fillStyle: 'solid', fillColor: '#ffec99', strokeColor: '#f08c00' },
      });
      transaction.elements.create({
        type: 'core.arrow',
        x: 260,
        y: 135,
        w: 120,
        h: 15,
        props: {
          points: [
            [0, 0],
            [120, 15],
          ],
        },
      });
      transaction.elements.create({
        type: 'example.card',
        x: 120,
        y: 260,
        w: 160,
        h: 60,
        props: { label: 'Initiative' },
      });
      transaction.elements.create({
        type: 'example.pin',
        x: 420,
        y: 280,
        w: 28,
        h: 28,
        props: { label: 'Camp' },
      });
    },
    { history: 'skip' },
  );
}
