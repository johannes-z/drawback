import type { AnyEditor, ChangeSet, PresenceState } from '@drawback/core';
import type { Message, Transport } from './transport.js';

export interface SyncStats {
  sent: Record<string, number>;
  received: Record<string, number>;
  bytesSent: number;
  duplicates: number;
  rejected: number;
  snapshotsApplied: number;
}

export interface SyncConnection {
  readonly stats: SyncStats;
  hello(): void;
  disconnect(): void;
}

const LOCAL_ORIGINS = new Set(['local-user', 'local-api', 'plugin', 'history']);

export function connectEditor(
  editor: AnyEditor,
  transport: Transport,
  options: { readonly isSnapshotSource: () => boolean },
): SyncConnection {
  const stats: SyncStats = {
    sent: {},
    received: {},
    bytesSent: 0,
    duplicates: 0,
    rejected: 0,
    snapshotsApplied: 0,
  };

  const send = (channel: Message['channel'], payload: unknown, to?: string): void => {
    stats.sent[channel] = (stats.sent[channel] ?? 0) + 1;
    stats.bytesSent += JSON.stringify(payload).length;
    transport.send(channel, payload, to);
  };

  const stops = [
    editor.document.onChange((changeSet: ChangeSet) => {
      if (LOCAL_ORIGINS.has(changeSet.origin.kind)) {
        send('changes', editor.sync.stripPreviousValues(changeSet));
      }
    }),
    editor.events.on('interaction.preview', (preview) => send('previews', preview)),
    editor.presence.onLocalChange(({ state, changed }) => {
      const partial: Record<string, unknown> = {};

      for (const key of changed) {
        partial[key] = state[key] ?? null;
      }

      send('presence', partial);
    }),
    transport.onMessage((message) => {
      stats.received[message.channel] = (stats.received[message.channel] ?? 0) + 1;

      switch (message.channel) {
        case 'changes': {
          const result = editor.sync.applyChanges(message.payload, {
            origin: { kind: 'remote', peerId: message.from },
          });

          if (result.status === 'duplicate') {
            stats.duplicates += 1;
          } else if (result.status === 'rejected') {
            stats.rejected += 1;
          }

          break;
        }
        case 'previews':
          editor.interactions.applyRemotePreview(message.from, message.payload);
          break;
        case 'presence':
          editor.presence.update(message.from, sanitizePresence(message.payload));
          break;
        case 'hello':
          if (options.isSnapshotSource()) {
            send('snapshot', editor.document.serialize({ pendingAssets: 'keep' }), message.from);
          }

          send('presence', fullPresence(editor.presence.local()), message.from);
          break;
        case 'snapshot':
          editor.document.load(message.payload, { origin: { kind: 'load', peerId: message.from } });
          stats.snapshotsApplied += 1;
          break;
        case 'bye':
          editor.presence.remove(message.from);
          break;
      }
    }),
  ];

  return {
    stats,
    hello: () => {
      send('hello', {});
      send('presence', fullPresence(editor.presence.local()));
    },
    disconnect: () => {
      send('bye', {});
      stops.forEach((stop) => stop());
    },
  };
}

function fullPresence(state: PresenceState): Record<string, unknown> {
  return {
    ...(state.name === undefined ? {} : { name: state.name }),
    ...(state.color === undefined ? {} : { color: state.color }),
    cursor: state.cursor ?? null,
    selection: state.selection ?? [],
  };
}

function sanitizePresence(payload: unknown): Partial<PresenceState> {
  if (payload === null || typeof payload !== 'object') {
    return {};
  }

  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(payload)) {
    if (
      value === null &&
      (key === 'name' || key === 'color' || key === 'data' || key === 'selection')
    ) {
      continue;
    }

    result[key] = value;
  }

  return result as Partial<PresenceState>;
}
