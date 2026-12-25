import { EventEmitter } from 'events';
import Redis from 'ioredis';
import type { WsServerMessage } from '../shared/types.ts';

type MatchEventListener = (matchId: string, payload: WsServerMessage) => void;

const CHANNEL_PREFIX = 'krikbuzz:match:';

/**
 * PubSubHub supports horizontal scaling across multiple WebSocket server instances
 * using Redis pub/sub when REDIS_URL is configured (G1), with an automatic
 * zero-config in-process EventEmitter fallback for single-instance deployments.
 */
export class PubSubHub {
  private emitter = new EventEmitter();
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;
  private mode: 'redis' | 'memory' = 'memory';

  constructor() {
    this.emitter.setMaxListeners(500);
    const redisUrl = (process.env.REDIS_URL || '').trim();
    if (redisUrl) {
      this.initRedis(redisUrl);
    }
  }

  private initRedis(redisUrl: string): void {
    try {
      this.pubClient = new Redis(redisUrl, {
        maxRetriesPerRequest: 2,
        enableOfflineQueue: false,
        lazyConnect: true,
      });
      this.subClient = new Redis(redisUrl, {
        maxRetriesPerRequest: 2,
        enableOfflineQueue: false,
        lazyConnect: true,
      });

      this.pubClient.on('error', (err) => {
        console.warn('[PubSub] Redis publisher error, using local fallback:', err.message);
      });
      this.subClient.on('error', (err) => {
        console.warn('[PubSub] Redis subscriber error, using local fallback:', err.message);
      });

      Promise.all([this.pubClient.connect(), this.subClient.connect()])
        .then(() => {
          this.mode = 'redis';
          this.subClient?.psubscribe(`${CHANNEL_PREFIX}*`);
          this.subClient?.on('pmessage', (_pattern, channel, message) => {
            try {
              const matchId = channel.slice(CHANNEL_PREFIX.length);
              const parsed = JSON.parse(message) as WsServerMessage;
              this.emitter.emit('event', matchId, parsed);
            } catch {
              // Ignore malformed pubsub frames
            }
          });
          console.log('[PubSub] Connected to Redis pub/sub for multi-instance fan-out');
        })
        .catch((err) => {
          console.warn('[PubSub] Redis connection failed, falling back to in-memory hub:', err.message);
          this.mode = 'memory';
        });
    } catch {
      this.mode = 'memory';
    }
  }

  public getMode(): 'redis' | 'memory' {
    return this.mode;
  }

  public publish(matchId: string, payload: WsServerMessage): void {
    if (this.mode === 'redis' && this.pubClient && this.pubClient.status === 'ready') {
      this.pubClient.publish(`${CHANNEL_PREFIX}${matchId}`, JSON.stringify(payload)).catch(() => {
        this.emitter.emit('event', matchId, payload);
      });
      return;
    }
    this.emitter.emit('event', matchId, payload);
  }

  public subscribe(listener: MatchEventListener): () => void {
    this.emitter.on('event', listener);
    return () => {
      this.emitter.off('event', listener);
    };
  }
}

export const pubSubHub = new PubSubHub();
