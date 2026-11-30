import { decode, encode, type Channel, type Message, type Transport } from '../transport.js';

export interface NetworkConditions {
  readonly latency: number;
  readonly jitter: number;
  readonly dropRate: number;
}

export interface MemoryHub {
  connect(peerId: string): Transport;
  setConditions(conditions: Partial<NetworkConditions>): NetworkConditions;
  conditions(): NetworkConditions;
  setOnline(peerId: string, online: boolean): void;
  isOnline(peerId: string): boolean;
  pending(): number;
}

interface Peer {
  online: boolean;
  readonly listeners: Set<(message: Message) => void>;
}

export function createMemoryHub(initial: Partial<NetworkConditions> = {}): MemoryHub {
  const peers = new Map<string, Peer>();
  let conditions: NetworkConditions = { latency: 0, jitter: 0, dropRate: 0, ...initial };
  let inFlight = 0;

  const deliver = (to: string, raw: string): void => {
    const peer = peers.get(to);
    const message = decode(raw);

    if (peer === undefined || !peer.online || message === undefined) {
      return;
    }

    for (const listener of peer.listeners) {
      listener(message);
    }
  };

  const schedule = (to: string, raw: string, reliable: boolean): void => {
    if (!reliable && Math.random() < conditions.dropRate) {
      return;
    }

    const delay = Math.max(0, conditions.latency + (Math.random() * 2 - 1) * conditions.jitter);

    if (delay === 0) {
      deliver(to, raw);
      return;
    }

    inFlight += 1;
    setTimeout(() => {
      inFlight -= 1;
      deliver(to, raw);
    }, delay);
  };

  return {
    connect(peerId) {
      const peer: Peer = { online: true, listeners: new Set() };
      peers.set(peerId, peer);
      return {
        peerId,
        send(channel: Channel, payload: unknown, to?: string) {
          if (!peer.online) {
            return;
          }

          const raw = encode({
            channel,
            from: peerId,
            payload,
            ...(to === undefined ? {} : { to }),
          });
          const reliable = channel === 'hello' || channel === 'snapshot' || channel === 'bye';

          for (const [otherId, other] of peers) {
            if (otherId !== peerId && other.online && (to === undefined || to === otherId)) {
              schedule(otherId, raw, reliable);
            }
          }
        },
        onMessage(listener) {
          peer.listeners.add(listener);
          return () => peer.listeners.delete(listener);
        },
        close() {
          peers.delete(peerId);
        },
      };
    },
    setConditions(next) {
      conditions = { ...conditions, ...next };
      return conditions;
    },
    conditions: () => conditions,
    setOnline(peerId, online) {
      const peer = peers.get(peerId);

      if (peer !== undefined) {
        peer.online = online;
      }
    },
    isOnline: (peerId) => peers.get(peerId)?.online ?? false,
    pending: () => inFlight,
  };
}
