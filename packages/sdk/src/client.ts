import {
  evaluate,
  flagFor,
  isSnapshot,
  type Context,
  type Evaluation,
  type JsonValue,
  type Snapshot,
} from '@switchyard/evaluator';

export type ClientStatus = 'initializing' | 'ready' | 'stale' | 'failed';

export type ChangeEvent = { version: number; changed: string[] };

export type ClientOptions = {
  /** Base URL of the Switchyard server, e.g. https://flags.internal.example. */
  baseUrl: string;
  /** A server key (`sy_server_…`). Server keys can read rules; never ship one to a browser. */
  serverKey: string;
  pollIntervalMs?: number;
  requestTimeoutMs?: number;
  /** A snapshot to evaluate against before (or instead of) the first fetch, e.g. one written to disk at deploy time. */
  bootstrap?: Snapshot;
  /** Set to false to fetch once and never poll (serverless functions, scripts). */
  poll?: boolean;
  fetch?: typeof fetch;
  onError?: (error: Error) => void;
};

const MAX_BACKOFF_MS = 5 * 60_000;

function changedFlags(previous: Snapshot | null, next: Snapshot): string[] {
  const keys = new Set([...Object.keys(previous?.flags ?? {}), ...Object.keys(next.flags)]);
  const segmentsChanged = JSON.stringify(previous?.segments ?? {}) !== JSON.stringify(next.segments);
  return [...keys].filter((key) => {
    const before = previous?.flags[key];
    const after = next.flags[key];
    if (before?.version !== after?.version || !before || !after) return true;
    return (
      segmentsChanged && after.environment.rules.some((rule) => rule.clauses.some((clause) => 'segment' in clause))
    );
  });
}

/**
 * Evaluates flags locally against a snapshot that it keeps fresh by polling with If-None-Match.
 * Evaluation never throws and never waits for the network: until a snapshot exists, and for unknown flags,
 * it returns the fallback the caller passed. A failed refresh keeps the last good snapshot.
 */
export class SwitchyardClient {
  private snapshot: Snapshot | null;
  private etag: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  /** A delay the server asked for with Retry-After, used for the next poll only. */
  private retryAfterMs: number | null = null;
  private inFlight: Promise<void> | null = null;
  private closed = false;
  private currentStatus: ClientStatus;
  private readonly listeners = new Set<(event: ChangeEvent) => void>();
  private readonly readyPromise: Promise<ClientStatus>;
  private readonly options: Required<Pick<ClientOptions, 'pollIntervalMs' | 'requestTimeoutMs' | 'poll'>> &
    ClientOptions;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ClientOptions) {
    this.options = { pollIntervalMs: 30_000, requestTimeoutMs: 5_000, poll: true, ...options };
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.snapshot = options.bootstrap ?? null;
    this.currentStatus = this.snapshot ? 'stale' : 'initializing';
    this.readyPromise = this.refresh().then(() => {
      this.schedule();
      return this.currentStatus;
    });
  }

  /** Resolves after the first fetch attempt, successful or not. Never rejects. */
  ready(): Promise<ClientStatus> {
    return this.readyPromise;
  }

  status(): ClientStatus {
    return this.currentStatus;
  }

  /** The version of the snapshot in use, or null before the first one. */
  version(): number | null {
    return this.snapshot?.version ?? null;
  }

  variation<T extends JsonValue>(flagKey: string, context: Context, fallback: T): T {
    return this.detail(flagKey, context, fallback).value;
  }

  /** The value plus why it was chosen. A value whose JSON type differs from the fallback's is replaced by the fallback. */
  detail<T extends JsonValue>(flagKey: string, context: Context, fallback: T): Evaluation & { value: T } {
    const result = evaluate(
      this.snapshot ? flagFor(this.snapshot, flagKey) : undefined,
      context,
      this.snapshot?.segments ?? {},
      fallback,
    );
    if (result.reason.kind !== 'ERROR' && !sameJsonType(result.value, fallback)) {
      return {
        value: fallback,
        variation: null,
        reason: { kind: 'ERROR', errorKind: 'MALFORMED_FLAG' },
        flagVersion: result.flagVersion,
      };
    }
    return result as Evaluation & { value: T };
  }

  allFlags(context: Context): Record<string, JsonValue> {
    const flags = this.snapshot?.flags ?? {};
    return Object.fromEntries(
      Object.keys(flags).map((key) => [key, evaluate(flags[key], context, this.snapshot?.segments ?? {}, null).value]),
    );
  }

  onChange(listener: (event: ChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.listeners.clear();
  }

  /**
   * Fetches now. Safe to call at any time: calls made while a fetch is running share it, and a response older
   * than the snapshot in use is ignored. Errors are reported through `onError`, not thrown.
   */
  refresh(): Promise<void> {
    this.inFlight ??= this.fetchSnapshot().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async fetchSnapshot(): Promise<void> {
    try {
      const response = await this.fetchImpl(new URL('/sdk/v1/config', this.options.baseUrl), {
        headers: {
          authorization: `Bearer ${this.options.serverKey}`,
          accept: 'application/json',
          ...(this.etag ? { 'if-none-match': this.etag } : {}),
        },
        signal: AbortSignal.timeout(this.options.requestTimeoutMs),
      });
      if (response.status === 304) {
        this.succeeded();
        return;
      }
      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after'));
        this.retryAfterMs = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
      }
      if (!response.ok) throw new Error(`Switchyard config request failed with ${String(response.status)}`);
      const body: unknown = await response.json();
      if (!isSnapshot(body)) throw new Error('Switchyard returned a malformed snapshot');
      if (this.snapshot && body.version < this.snapshot.version) {
        this.succeeded();
        return;
      }

      const previous = this.snapshot;
      this.snapshot = body;
      this.etag = response.headers.get('etag');
      this.succeeded();
      if (previous?.version !== body.version) {
        const changed = changedFlags(previous, body);
        if (changed.length > 0) this.emit({ version: body.version, changed });
      }
    } catch (error) {
      this.failures += 1;
      this.currentStatus = this.snapshot ? 'stale' : 'failed';
      this.options.onError?.(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private succeeded() {
    this.failures = 0;
    this.currentStatus = 'ready';
  }

  private emit(event: ChangeEvent) {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        this.options.onError?.(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  /** Normal interval while healthy; exponential backoff with jitter while the server is failing. */
  private schedule() {
    if (this.closed || !this.options.poll) return;
    const base = this.options.pollIntervalMs;
    const requested = this.retryAfterMs;
    this.retryAfterMs = null;
    const delay = requested
      ? Math.max(requested, base)
      : this.failures === 0
        ? base
        : Math.min(MAX_BACKOFF_MS, base * 2 ** Math.min(this.failures, 10)) * (0.5 + Math.random() / 2);
    this.timer = setTimeout(() => {
      void this.refresh().then(() => this.schedule());
    }, delay);
    // Polling must not keep a Node process alive on its own.
    (this.timer as { unref?: () => void }).unref?.();
  }
}

function sameJsonType(value: JsonValue, fallback: JsonValue): boolean {
  const kind = (input: JsonValue) => (input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input);
  return fallback === null || kind(value) === kind(fallback);
}

export function createClient(options: ClientOptions): SwitchyardClient {
  return new SwitchyardClient(options);
}
