import { createEditor, type AnyEditor, type LayerRecord } from '@drawback/core';
import { detectPlatform, mountCanvas, type CanvasView } from '@drawback/canvas';
import { registerDefaultFonts } from '@drawback/fonts';
import { fontFiles } from '@drawback/fonts/assets';
import { createBroadcastTransport } from './adapters/broadcast.js';
import { createMemoryHub, type MemoryHub } from './adapters/memory.js';
import { connectEditor, type SyncConnection } from './sync.js';
import type { Transport } from './transport.js';

interface Peer {
  readonly id: string;
  readonly editor: AnyEditor;
  readonly view: CanvasView;
  readonly transport: Transport;
  readonly connection: SyncConnection;
  readonly statsElement: HTMLElement;
}

function required<ElementType extends Element>(selector: string): ElementType {
  const element = document.querySelector<ElementType>(selector);

  if (element === null) {
    throw new Error(`Missing element "${selector}".`);
  }

  return element;
}

function gmOnly(editor: AnyEditor, layerId: LayerRecord['id'] | undefined): boolean {
  const visited = new Set<string>();
  let layer = layerId === undefined ? undefined : editor.layers.get(layerId);

  while (layer !== undefined && !visited.has(layer.id)) {
    visited.add(layer.id);

    if (layer.data?.['example.gmOnly'] === true) {
      return true;
    }

    layer = layer.parentId === undefined ? undefined : editor.layers.get(layer.parentId);
  }

  return false;
}

function installRoleResolver(editor: AnyEditor): void {
  editor.permissions.setResolver((target, computed, context) => {
    const role =
      context.actor !== null && typeof context.actor === 'object'
        ? Reflect.get(context.actor, 'role')
        : 'gm';

    if (role !== 'player' || target.record === undefined) {
      return computed;
    }

    if (target.record.kind === 'layer') {
      return gmOnly(editor, target.record.id)
        ? computed.without('core.view', 'core.create')
        : computed;
    }

    if (target.record.kind === 'element' && gmOnly(editor, target.record.layerId)) {
      return computed.without('core.view', 'core.select');
    }

    return computed;
  });
}

function hashDocument(editor: AnyEditor): string {
  const text = JSON.stringify(editor.document.serialize({ pendingAssets: 'keep' }).records);
  let hash = 2166136261;

  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return (hash >>> 0).toString(16);
}

function seed(editor: AnyEditor): void {
  editor.transact(
    (transaction) => {
      const map = editor.layers.list()[0]?.id;
      const gm = transaction.layers.create({ name: 'GM only', data: { 'example.gmOnly': true } });

      if (map === undefined) {
        return;
      }

      transaction.elements.create({
        type: 'core.rectangle',
        layerId: map,
        x: 60,
        y: 80,
        w: 120,
        h: 80,
        style: { fillStyle: 'solid', fillColor: '#a5d8ff', strokeColor: '#1971c2' },
      });
      transaction.elements.create({
        type: 'core.ellipse',
        layerId: map,
        x: 240,
        y: 90,
        w: 90,
        h: 90,
        style: { fillStyle: 'solid', fillColor: '#b2f2bb', strokeColor: '#2f9e44' },
      });
      transaction.elements.create({
        type: 'core.diamond',
        layerId: gm,
        x: 380,
        y: 80,
        w: 100,
        h: 100,
        style: { fillStyle: 'solid', fillColor: '#ffc9c9', strokeColor: '#c92a2a' },
      });
    },
    { history: 'skip' },
  );
}

const COLORS = ['#e8590c', '#1971c2', '#2f9e44', '#9c36b5'];

function createPeerPanel(
  id: string,
  name: string,
  color: string,
  transport: Transport,
  hub: MemoryHub | undefined,
  isSource: () => boolean,
): Peer {
  const container = required<HTMLElement>('#peers');
  const panel = document.createElement('section');
  panel.className = 'peer';
  panel.dataset.testid = `peer-${id}`;
  const bar = document.createElement('div');
  bar.className = 'peer-bar';
  const host = document.createElement('div');
  host.className = 'canvas-host';
  host.dataset.testid = `canvas-${id}`;
  const statsElement = document.createElement('div');
  statsElement.className = 'stats';
  statsElement.dataset.testid = `stats-${id}`;
  panel.append(bar, host, statsElement);
  container.append(panel);

  const editor = createEditor({ platform: detectPlatform() });
  registerDefaultFonts(editor, { files: fontFiles });
  editor.assets.configure({
    uploader: {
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
    },
  });
  installRoleResolver(editor);
  editor.presence.setLocal({ name, color });
  const view = mountCanvas(editor, host, { fonts: { preload: ['core.sans'] } });
  const connection = connectEditor(editor, transport, { isSnapshotSource: isSource });

  const label = document.createElement('strong');
  label.textContent = name;
  label.style.color = color;
  bar.append(label);

  const toolButtons = [
    'core.select',
    'core.rectangle',
    'core.ellipse',
    'core.text',
    'core.image',
    'core.hand',
    'core.laser',
  ].map((toolId) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = toolId.replace('core.', '');
    button.dataset.testid = `${id}-tool-${toolId}`;
    button.addEventListener('click', () => editor.tools.activate(toolId));
    bar.append(button);
    return { toolId, button };
  });
  const refreshTools = (): void => {
    for (const { toolId, button } of toolButtons) {
      button.setAttribute('aria-pressed', String(editor.tools.active() === toolId));
    }
  };
  editor.events.on('tool.change', refreshTools);
  refreshTools();

  for (const [command, text] of [
    ['core.undo', 'Undo'],
    ['core.redo', 'Redo'],
    ['core.delete', 'Delete'],
  ] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.dataset.testid = `${id}-${command}`;
    button.addEventListener('click', () => {
      if (editor.commands.canExecute(command)) {
        editor.commands.execute(command);
      }
    });
    bar.append(button);
  }

  const role = document.createElement('select');
  role.dataset.testid = `${id}-role`;
  role.append(new Option('GM', 'gm'), new Option('Player', 'player'));
  role.addEventListener('change', () => editor.permissions.setActor({ role: role.value }));
  bar.append(role);

  if (hub !== undefined) {
    const online = document.createElement('button');
    online.type = 'button';
    online.dataset.testid = `${id}-online`;
    const refresh = (): void => {
      online.textContent = hub.isOnline(id) ? 'Disconnect' : 'Reconnect';
    };
    online.addEventListener('click', () => {
      if (hub.isOnline(id)) {
        connection.disconnect();
        hub.setOnline(id, false);
      } else {
        hub.setOnline(id, true);
        reconnect(id);
      }

      refresh();
    });
    refresh();
    bar.append(online);
  }

  return { id, editor, view, transport, connection, statsElement };
}

const params = new URLSearchParams(window.location.search);
const tabPeer = params.get('peer');
const peers: Peer[] = [];
let hub: MemoryHub | undefined;

function reconnect(id: string): void {
  const index = peers.findIndex((peer) => peer.id === id);
  const previous = peers[index];

  if (previous === undefined || hub === undefined) {
    return;
  }

  const connection = connectEditor(previous.editor, previous.transport, {
    isSnapshotSource: () => index === 0,
  });
  peers[index] = { ...previous, connection };
  connection.hello();
}

if (tabPeer !== null) {
  const transport = createBroadcastTransport(tabPeer);

  if (transport === undefined) {
    throw new Error('BroadcastChannel is not available in this browser.');
  }

  const source = params.get('source') === '1';
  const peer = createPeerPanel(
    tabPeer,
    `Tab ${tabPeer}`,
    COLORS[tabPeer.length % COLORS.length] ?? '#4a6ee0',
    transport,
    undefined,
    () => source,
  );

  if (source) {
    seed(peer.editor);
  }

  peers.push(peer);
  peer.connection.hello();
} else {
  hub = createMemoryHub();
  const memory = hub;
  const peerA = createPeerPanel(
    'a',
    'Alice',
    COLORS[0] ?? '#e8590c',
    memory.connect('a'),
    memory,
    () => true,
  );
  seed(peerA.editor);
  const peerB = createPeerPanel(
    'b',
    'Bob',
    COLORS[1] ?? '#1971c2',
    memory.connect('b'),
    memory,
    () => false,
  );
  peers.push(peerA, peerB);
  peerB.connection.hello();

  const conditions = required<HTMLElement>('#conditions');
  const sync = (): void => {
    const next = memory.setConditions({
      latency: Number(required<HTMLInputElement>('#latency').value),
      jitter: Number(required<HTMLInputElement>('#jitter').value),
      dropRate: Number(required<HTMLInputElement>('#drop').value) / 100,
    });
    conditions.textContent = `${next.latency} ms ± ${next.jitter} · drop ${Math.round(next.dropRate * 100)}%`;
  };

  for (const selector of ['#latency', '#jitter', '#drop']) {
    required<HTMLInputElement>(selector).addEventListener('input', sync);
  }

  sync();
}

const tabLink = required<HTMLAnchorElement>('#tab-link');
tabLink.href = `?peer=tab-${Math.random().toString(36).slice(2, 7)}${tabPeer === null ? '&source=1' : ''}`;

window.setInterval(() => {
  const hashes = peers.map((peer) => hashDocument(peer.editor));
  const converged = required<HTMLElement>('#converged');
  const equal = hashes.every((hash) => hash === hashes[0]);
  converged.dataset.state = String(equal);
  converged.textContent =
    peers.length > 1 ? (equal ? 'Documents converged' : 'Documents diverged') : '';

  for (const peer of peers) {
    const stats = peer.connection.stats;
    peer.statsElement.textContent = `sent ${JSON.stringify(stats.sent)} · recv ${JSON.stringify(stats.received)} · ${stats.bytesSent} B · dup ${stats.duplicates} · rejected ${stats.rejected} · snapshots ${stats.snapshotsApplied} · rev ${peer.editor.document.revision} · peers ${peer.editor.presence.list().length}`;
  }
}, 250);

window.__multiplayer = {
  peers: () => peers.map((peer) => ({ id: peer.id, editor: peer.editor })),
  hub: () => hub,
  hash: (index: number) => {
    const peer = peers[index];
    return peer === undefined ? '' : hashDocument(peer.editor);
  },
};

declare global {
  interface Window {
    __multiplayer?: {
      peers(): readonly { readonly id: string; readonly editor: AnyEditor }[];
      hub(): MemoryHub | undefined;
      hash(index: number): string;
    };
  }
}
