import { decode, encode, type Channel, type Message, type Transport } from '../transport.js';

export function createBroadcastTransport(
  peerId: string,
  name = 'drawback-multiplayer',
): Transport | undefined {
  if (typeof BroadcastChannel !== 'function') {
    return undefined;
  }

  const channel = new BroadcastChannel(name);
  const listeners = new Set<(message: Message) => void>();
  channel.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (typeof event.data !== 'string') {
      return;
    }

    const message = decode(event.data);

    if (
      message === undefined ||
      message.from === peerId ||
      (message.to !== undefined && message.to !== peerId)
    ) {
      return;
    }

    for (const listener of listeners) {
      listener(message);
    }
  });

  return {
    peerId,
    send(kind: Channel, payload: unknown, to?: string) {
      channel.postMessage(
        encode({ channel: kind, from: peerId, payload, ...(to === undefined ? {} : { to }) }),
      );
    },
    onMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      channel.close();
      listeners.clear();
    },
  };
}
