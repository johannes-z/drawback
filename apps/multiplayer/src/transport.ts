export type Channel = 'changes' | 'previews' | 'presence' | 'hello' | 'snapshot' | 'bye';

export interface Message {
  readonly channel: Channel;
  readonly from: string;
  readonly to?: string;
  readonly payload: unknown;
}

export interface Transport {
  readonly peerId: string;
  send(channel: Channel, payload: unknown, to?: string): void;
  onMessage(listener: (message: Message) => void): () => void;
  close(): void;
}

export function encode(message: Message): string {
  return JSON.stringify(message);
}

export function decode(raw: string): Message | undefined {
  try {
    const value: unknown = JSON.parse(raw);

    if (value === null || typeof value !== 'object') {
      return undefined;
    }

    const channel: unknown = Reflect.get(value, 'channel');
    const from: unknown = Reflect.get(value, 'from');
    const to: unknown = Reflect.get(value, 'to');

    if (typeof channel !== 'string' || typeof from !== 'string') {
      return undefined;
    }

    return {
      channel: channel as Channel,
      from,
      payload: Reflect.get(value, 'payload'),
      ...(typeof to === 'string' ? { to } : {}),
    };
  } catch {
    return undefined;
  }
}
